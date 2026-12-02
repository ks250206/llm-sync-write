import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { cliArgs, generate, listMaterials, promptFor, validate, writingApi } from "./bridge.mjs";

import {
  claudeModels,
  codexModels,
  defaults as settings,
  efforts,
  readSettings,
  validModel,
} from "../src/settings.ts";
import { plainText } from "./plain.mjs";
const body = { operation: "translate", lang: "ja", text: "研究原稿", settings };

test("validates models, per-provider effort and selected text before invoking a CLI", () => {
  validate(body);
  for (const invalid of [
    { settings: { ...settings, model: "--help" } },
    { settings: { ...settings, provider: "constructor" } },
    { settings: { ...settings, provider: "claude", effort: "ultra" } },
    { text: "x".repeat(32001) },
    { operation: "word", selection: "missing" },
    { settings: { ...settings, timeout: 5 } },
    { settings: { ...settings, timeout: 90.5 } },
    { settings: { ...settings, idle: -1 } },
    { settings: { ...settings, idle: 61 } },
    { settings: { ...settings, idle: "2" } },
    {
      settings: {
        ...settings,
        translation: { provider: "claude", model: "", effort: "ultra", speed: "fast" },
      },
    },
    { settings: { ...settings, translation: {} } },
    { settings: { ...settings, translation: undefined } },
    { paragraphs: ["研究原稿"] },
    { paragraphs: ["別の段落"], reference: "" },
    { paragraphs: [], reference: "" },
    { operation: "word", selection: "研究", paragraphs: ["研究原稿"], reference: "" },
    { exclude: ["manuscript"] },
    { operation: "word", selection: "研究", exclude: [""] },
    { operation: "word", selection: "研究", offset: 1 },
    { operation: "word", selection: "研究", instruction: "短く" },
    { operation: "sentence", selection: "研究原稿", instruction: " " },
    { operation: "sentence", selection: "研究原稿", instruction: "x".repeat(1001) },
    { instruction: "短く" },
    { operation: "insert", offset: 2 },
    { operation: "insert", offset: 5, instruction: "結論を書く" },
    { operation: "insert", offset: -1, instruction: "結論を書く" },
    { operation: "insert", offset: 2, instruction: "" },
    { operation: "word", selection: "研究", exclude: Array(31).fill("原稿") },
  ])
    assert.throws(() => validate({ ...body, ...invalid }));
  for (const model of ["", "gpt-5.5", "org/model:tag_1"]) assert.ok(validModel(model));
  for (const model of ["my model", "-x", "a".repeat(101)]) assert.ok(!validModel(model));
  validate({ ...body, paragraphs: ["研究原稿"], reference: "manuscript" });
  validate({ ...body, settings: { ...settings, idle: 0 } });
  validate({ ...body, settings: { ...settings, idle: 1.5 } });
  validate({ ...body, settings: { ...settings, translation: fast } });
  const { timeout: _, idle: __, translation: ___, ...older } = settings;
  assert.deepEqual(readSettings({ ...older, dialect: "UK" }), { ...settings, dialect: "UK" });
  assert.equal(readSettings({ ...settings, timeout: 0 }), null);
});

test("all operations honour role, English variety, complexity and author instructions", () => {
  for (const operation of ["translate", "sentence", "word"]) {
    for (const dialect of ["US", "UK"]) {
      const prompts = Array.from({ length: 5 }, (_, i) =>
        promptFor({
          ...body,
          operation,
          settings: {
            ...settings,
            dialect,
            complexity: i + 1,
            instructions: "Keep XRD unchanged.",
          },
        }),
      );
      assert.equal(new Set(prompts).size, 5);
      for (const p of prompts) {
        assert.match(p, /academic manuscript writing agent/);
        assert.match(p, dialect === "UK" ? /British English/ : /American English/);
        assert.match(p, /Keep XRD unchanged/);
        assert.match(p, /no Markdown/i);
      }
    }
  }
});

test("a partial request lists only the changed pieces, with what each one revises", () => {
  const request = {
    ...body,
    text: "研究原稿\n\n第二段落を直した。",
    paragraphs: ["第二段落を直した。"],
    revisions: [{ before: "第二段落。", translation: "Second paragraph." }],
    reference: "Manuscript\n\nSecond paragraph.",
  };
  validate(request);
  const prompt = promptFor(request);
  assert.match(prompt, /each item of units into English.*exactly 1 items/);
  assert.deepEqual(JSON.parse(prompt.split("\n").pop()), {
    manuscript: request.text,
    existing_translation: request.reference,
    units: [
      {
        text: "第二段落を直した。",
        previous_text: "第二段落。",
        previous_translation: "Second paragraph.",
      },
    ],
  });
  for (const revisions of [[], [null, null], [{ before: "第二段落。" }]])
    assert.throws(() => validate({ ...request, revisions }));
});

const catalog = {
  models: [
    {
      slug: "gpt-a",
      display_name: "GPT-A",
      description: "Everyday model.",
      visibility: "list",
      default_reasoning_level: "low",
      supported_reasoning_levels: [{ effort: "low" }, { effort: "ultra" }, { effort: "hyper" }],
      service_tiers: [{ id: "priority", name: "Fast" }],
    },
    {
      slug: "gpt-b",
      visibility: "list",
      default_reasoning_level: "none",
      supported_reasoning_levels: [{ effort: "medium" }],
      service_tiers: [],
    },
    { slug: "gpt-hidden", visibility: "hide", supported_reasoning_levels: [] },
    { slug: "bad slug", visibility: "list" },
  ],
};
test("each model lists only the effort levels and speed that it accepts", () => {
  assert.deepEqual(codexModels(catalog), [
    {
      id: "gpt-a",
      name: "GPT-A",
      description: "Everyday model.",
      efforts: ["low", "ultra"],
      defaultEffort: "low",
      fast: true,
    },
    {
      id: "gpt-b",
      name: "gpt-b",
      description: "",
      efforts: ["medium"],
      defaultEffort: "",
      fast: false,
    },
  ]);
  assert.deepEqual(codexModels("not a catalog"), []);
  for (const m of claudeModels) {
    assert.ok(validModel(m.id));
    assert.ok(m.efforts.every((e) => efforts.claude.includes(e)));
    assert.ok(m.efforts.includes(m.defaultEffort));
  }
  // A repeated word is identified by its position, with the text around it.
  const twice = {
    ...body,
    text: "手法を比べ、別の手法を選ぶ。",
    operation: "word",
    selection: "手法",
  };
  validate({ ...twice, offset: 8 });
  assert.equal(
    JSON.parse(
      promptFor({ ...twice, offset: 8 })
        .split("\n")
        .pop(),
    ).selected_in_context,
    "手法を比べ、別の⟦手法⟧を選ぶ。",
  );
  // A rewrite on instruction carries the author's words as data beside the selection.
  const told = {
    ...body,
    operation: "sentence",
    selection: "研究原稿",
    instruction: "もっと簡潔に",
  };
  validate(told);
  assert.match(
    promptFor(told),
    /as the author asks in author_instruction.*three distinct Japanese/,
  );
  assert.equal(JSON.parse(promptFor(told).split("\n").pop()).author_instruction, "もっと簡潔に");
  assert.doesNotMatch(promptFor({ ...told, instruction: undefined }), /author_instruction/);
  // New text is asked for at a marked position, with nothing selected; also in an empty pane.
  const here = { ...body, operation: "insert", offset: 2, instruction: "結論を 1 文で書く" };
  validate(here);
  validate({ ...here, text: "", offset: 0 });
  assert.match(promptFor(here), /Write new Japanese text.*marked ⟦⟧ in insert_at/);
  assert.deepEqual(JSON.parse(promptFor(here).split("\n").pop()), {
    manuscript: "研究原稿",
    insert_at: "研究⟦⟧原稿",
    author_instruction: "結論を 1 文で書く",
  });
  // A further request names the candidates already shown.
  const again = promptFor({ ...body, operation: "word", selection: "研究", exclude: ["原稿"] });
  assert.match(again, /already_offered/);
  assert.deepEqual(JSON.parse(again.split("\n").pop()).already_offered, ["原稿"]);
});

test("cleans model output while preserving scientific notation, ratios and paragraph breaks", () => {
  assert.equal(
    plainText("  **H₂O**  at\u00a010⁻³  mol L⁻¹.\n\n\n面積 は　2 m²。\u200b"),
    "H2O at 10^-3 mol L^-1.\n\n面積は 2 m^2。",
  );
  assert.equal(plainText("> 5 mg\n- 2 mV\nx**2 + y**2"), "> 5 mg\n- 2 mV\nx**2 + y**2");
  // A sign that starts a line is not a list marker.
  for (const kept of [
    "F = U\n- T S",
    "y = a\n+ b\n- c",
    "- x + y = 0",
    "> LOD in all samples",
    "c\n> x holds",
    "* Corresponding author",
  ])
    assert.equal(plainText(kept), kept);
  assert.equal(plainText("10<sup>−3</sup> Pa, Co<sup>3+</sup>"), "10^−3 Pa, Co^3+");
  assert.equal(
    plainText("## Result\n_Both_ use x_i * y_i and [12]."),
    "Result\nBoth use x_i * y_i and [12].",
  );
  for (const kept of ["$a^*$ and $b^*$", "p < 0.05 (*) and p < 0.01 (*)", "a * b * c"])
    assert.equal(plainText(kept), kept);
  assert.equal(plainText("*in situ* と *重要* な 点"), "in situ と重要な点");
  assert.equal(
    plainText("サーバー 構成 と データ 解析。 次の 文"),
    "サーバー構成とデータ解析。次の文",
  );
});
test("forwards model, effort and speed in each CLI's syntax", () => {
  const s = { ...settings, model: "custom-model", effort: "high", speed: "fast" };
  const codex = cliArgs(s, "/tmp/output");
  assert.ok(codex.includes('service_tier="priority"'));
  assert.ok(codex.includes('model_reasoning_effort="high"'));
  assert.equal(codex[codex.indexOf("--model") + 1], s.model);
  assert.ok(cliArgs(settings, "output").includes('service_tier="default"'));
  const claude = cliArgs({ ...s, provider: "claude" }, "");
  assert.equal(claude[claude.indexOf("--effort") + 1], "high");
  assert.deepEqual(JSON.parse(claude[claude.indexOf("--settings") + 1]), { fastMode: true });
});

const fast = { provider: "claude", model: "haiku", effort: "low", speed: "standard" };
test("HTTP requests round trip through both CLI transports and reject foreign origins", async (t) => {
  const fixture = await mkdtemp(join(tmpdir(), "syncwrite-test-"));
  const envPath = process.env.PATH;
  t.after(async () => {
    process.env.PATH = envPath;
    await rm(fixture, { recursive: true, force: true });
  });
  for (const provider of ["codex", "claude"]) {
    const path = join(fixture, provider);
    await writeFile(
      path,
      [
        "#!/usr/bin/env node",
        "const fs = require('node:fs');",
        "if (process.argv[2] === 'debug') { process.stdout.write(" +
          JSON.stringify(JSON.stringify(catalog)) +
          "); process.exit(0); }",
        "const input = fs.readFileSync(0,'utf8');",
        "if (!input.includes('研究原稿')) process.exit(1);",
        "const data = JSON.parse(input.trim().split('\\n').pop());",
        "const me = require('node:path').basename(process.argv[1]);",
        "const parts = (data.units ?? []).map((u) => '訳:' + u.text + '\\n\\n続き').slice(input.includes('段落不足') ? 1 : 0);",
        "let output = JSON.stringify(data.units ? {paragraphs:parts} : input.includes('selected word') || data.insert_at ? {options:[{label:input.includes('担当') ? me : '簡潔',text:data.insert_at ? '生成文' : '原稿'}]} : {text:input.includes('長文') ? 'x'.repeat(32001) : input.includes('担当') ? me : 'manuscript'});",
        "if (input.includes('前置き')) output = 'Here is the JSON.\\n\\x60\\x60\\x60json\\n' + output + '\\n\\x60\\x60\\x60';",
        "const i=process.argv.indexOf('--output-last-message');",
        "const write=()=>i<0 ? process.stdout.write(output) : fs.writeFileSync(process.argv[i+1],output);",
        "if (input.includes('低速')) setTimeout(write, 5000); else write();",
      ].join("\n"),
    );
    await chmod(path, 0o755);
  }
  process.env.PATH = fixture + delimiter + envPath;
  const server = createServer((req, res) => writingApi(req, res, () => res.writeHead(404).end()));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const send = (payload, headers = {}) =>
    fetch(origin + "/api/write", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-SyncWrite": "1", origin, ...headers },
      body: JSON.stringify(payload),
    });
  for (const provider of ["codex", "claude"]) {
    const req = { ...body, settings: { ...settings, provider } };
    assert.deepEqual(await (await send(req)).json(), { text: "manuscript" });
    assert.deepEqual(await (await send({ ...req, operation: "word", selection: "研究" })).json(), {
      options: [{ label: "簡潔", text: "原稿" }],
    });
    // Candidates the author has already seen are not offered again.
    const word = { ...req, operation: "word", selection: "研究" };
    assert.equal((await (await send({ ...word, exclude: ["別の語"] })).json()).options.length, 1);
    assert.equal((await (await send({ ...word, exclude: ["原稿"] })).json()).code, "output");
    const inserted = { ...req, operation: "insert", offset: 4, instruction: "結論を書く" };
    assert.deepEqual(await (await send(inserted)).json(), {
      options: [{ label: "簡潔", text: "生成文" }],
    });
    const wrapped = await send({ ...req, text: "研究原稿 前置き" });
    assert.deepEqual(await wrapped.json(), { text: "manuscript" });
    const oversized = await send({ ...req, text: "研究原稿 長文" });
    assert.equal(oversized.status, 422);
    assert.match((await oversized.json()).error, /32,000 文字/);
    // Paragraph-level translation returns one cleaned paragraph per requested paragraph.
    const partial = { ...req, text: "研究原稿\n\n第二段落", reference: "manuscript" };
    assert.deepEqual(await (await send({ ...partial, paragraphs: ["第二段落"] })).json(), {
      paragraphs: ["訳:第二段落 続き"],
    });
    const short = await send({
      ...partial,
      text: "研究原稿\n\n段落不足",
      paragraphs: ["段落不足"],
    });
    assert.equal(short.status, 502);
    assert.equal((await short.json()).code, "output");
  }
  await assert.rejects(generate({ ...body, text: "研究原稿 低速" }, undefined, 300), {
    status: 504,
    message: /秒以内/,
  });
  // Translation goes to its own AI when one is set; rewrites stay with the main one.
  const split = {
    ...body,
    text: "研究原稿 担当",
    settings: { ...settings, provider: "codex", translation: { ...fast, model: "" } },
  };
  assert.deepEqual(await (await send(split)).json(), { text: "claude" });
  assert.deepEqual(await (await send({ ...split, operation: "word", selection: "研究" })).json(), {
    options: [{ label: "codex", text: "原稿" }],
  });
  assert.equal((await send(body, { origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await send(body, { "X-SyncWrite": "" })).status, 403);
  // The model list comes from the installed Codex CLI, for this page only.
  const list = (headers) => fetch(origin + "/api/models", { headers });
  assert.deepEqual(await (await list({ "X-SyncWrite": "1" })).json(), {
    models: codexModels(catalog),
  });
  assert.equal((await list({})).status, 403);
  assert.equal(
    (await list({ "X-SyncWrite": "1", origin: "https://elsewhere.example" })).status,
    403,
  );
});

test("reference materials are read from their folder, only for text written to an instruction", async (t) => {
  const asked = { ...body, operation: "insert", offset: 4, instruction: "結果を書く" };
  // Only an instruction may ask for them.
  validate({ ...asked, materials: true });
  validate({
    ...body,
    operation: "sentence",
    selection: "研究",
    instruction: "短く",
    materials: true,
  });
  validate({ ...body, materials: false });
  for (const bad of [
    { ...body, materials: true },
    { ...body, operation: "word", selection: "研究", materials: true },
    { ...body, operation: "sentence", selection: "研究", materials: true },
    { ...asked, materials: "notes" },
  ])
    assert.throws(() => validate(bad), { status: 400 });
  // The CLIs get tools for reading, and nothing else.
  const claude = cliArgs({ ...settings, provider: "claude" }, "", true);
  assert.equal(claude[claude.indexOf("--tools") + 1], "Read,Glob,Grep");
  assert.equal(cliArgs({ ...settings, provider: "claude" }, "")[claude.indexOf("--tools") + 1], "");
  const codex = cliArgs({ ...settings, provider: "codex" }, "out", true);
  assert.equal(codex[codex.indexOf("--sandbox") + 1], "read-only");
  assert.ok(!codex.includes("shell_tool"));
  assert.ok(cliArgs({ ...settings, provider: "codex" }, "out").includes("shell_tool"));
  const prompt = promptFor({ ...asked, materials: ["notes.md"] });
  assert.match(prompt, /Use tools only to read files in the working directory/);
  assert.match(prompt, /"sources":\["file name"\]/);
  assert.deepEqual(JSON.parse(prompt.split("\n").pop()).materials, ["notes.md"]);
  assert.match(promptFor(asked), /Never use tools/);
  assert.equal(JSON.parse(promptFor(asked).split("\n").pop()).materials, undefined);

  const fixture = await mkdtemp(join(tmpdir(), "syncwrite-materials-"));
  const folder = join(fixture, "materials");
  const { PATH: envPath, SYNCWRITE_MATERIALS: envFolder } = process.env;
  t.after(async () => {
    process.env.PATH = envPath;
    if (envFolder === undefined) delete process.env.SYNCWRITE_MATERIALS;
    else process.env.SYNCWRITE_MATERIALS = envFolder;
    await rm(fixture, { recursive: true, force: true });
  });
  process.env.SYNCWRITE_MATERIALS = folder;
  assert.equal(await listMaterials(), null);
  await assert.rejects(generate({ ...asked, materials: true }), {
    status: 400,
    message: /素材フォルダがありません/,
  });
  await mkdir(join(folder, "data"), { recursive: true });
  await assert.rejects(generate({ ...asked, materials: true }), {
    status: 400,
    message: /ファイルがありません/,
  });
  await writeFile(join(folder, "notes.md"), "容量は 42 mAh");
  await writeFile(join(folder, "data", "results.csv"), "v,q\n4.2,42");
  await writeFile(join(folder, ".secret"), "hidden");
  assert.deepEqual(await listMaterials(), ["data/results.csv", "notes.md"]);
  // A stand-in CLI that answers with what it finds in its working directory.
  for (const provider of ["codex", "claude"]) {
    const path = join(fixture, provider);
    await writeFile(
      path,
      [
        "#!/usr/bin/env node",
        "const fs = require('node:fs');",
        "const data = JSON.parse(fs.readFileSync(0,'utf8').trim().split('\\n').pop());",
        "const here = fs.existsSync('notes.md') ? fs.readFileSync('notes.md','utf8') : '素材なし';",
        "const output = JSON.stringify({options:[{label:'要約',text:here,sources:['notes.md','./data/results.csv','invented.txt','notes.md',7]}],listed:data.materials});",
        "const i=process.argv.indexOf('--output-last-message');",
        "i<0 ? process.stdout.write(output) : fs.writeFileSync(process.argv[i+1],output);",
      ].join("\n"),
    );
    await chmod(path, 0o755);
  }
  process.env.PATH = fixture + delimiter + envPath;
  for (const provider of ["codex", "claude"]) {
    const req = { ...asked, settings: { ...settings, provider } };
    // Sources are the files that exist, each once.
    assert.deepEqual(await generate({ ...req, materials: true }), {
      options: [
        { label: "要約", text: "容量は 42 mAh", sources: ["notes.md", "data/results.csv"] },
      ],
    });
    // Without the option, the CLI works in an empty folder and names no sources.
    assert.deepEqual(await generate(req), { options: [{ label: "要約", text: "素材なし" }] });
  }
  const server = createServer((req, res) => writingApi(req, res, () => res.writeHead(404).end()));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = "http://127.0.0.1:" + server.address().port + "/api/materials";
  assert.deepEqual(await (await fetch(url, { headers: { "X-SyncWrite": "1" } })).json(), {
    folder,
    count: 2,
  });
  assert.equal((await fetch(url)).status, 403);
  process.env.SYNCWRITE_MATERIALS = join(fixture, "nowhere");
  assert.equal((await (await fetch(url, { headers: { "X-SyncWrite": "1" } })).json()).count, null);
});
