import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { cliArgs, promptFor, validate, writingApi } from "./bridge.mjs";

import { defaults as settings } from "../src/settings.ts";
import { plainText } from "./plain.mjs";
const body = { operation: "translate", lang: "ja", text: "研究原稿", settings };

test("validates models, per-provider effort and selected text before invoking a CLI", () => {
  validate(body);
  for (const invalid of [
    { settings: { ...settings, model: "--help" } },
    { settings: { ...settings, provider: "constructor" } },
    { settings: { ...settings, provider: "codex", effort: "max" } },
    { text: "x".repeat(32001) },
    { operation: "word", selection: "missing" },
  ])
    assert.throws(() => validate({ ...body, ...invalid }));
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

test("cleans model output while preserving scientific notation, ratios and paragraph breaks", () => {
  assert.equal(
    plainText("  **H₂O**  at\u00a010⁻³  mol L⁻¹.\n\n\n面積 は　2 m²。\u200b"),
    "H2O at 10^-3 mol L^-1.\n\n面積は 2 m^2。",
  );
  assert.equal(plainText("> 5 mg\n- 2 mV\nx**2 + y**2"), "> 5 mg\n- 2 mV\nx**2 + y**2");
  assert.equal(
    plainText("## Result\n_Both_ use x_i * y_i and [12]."),
    "Result\nBoth use x_i * y_i and [12].",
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
        "const input = fs.readFileSync(0,'utf8');",
        "if (!input.includes('研究原稿')) process.exit(1);",
        "const output = JSON.stringify(input.includes('selected word') ? {options:[{label:'簡潔',text:'原稿'}]} : {text:'manuscript'});",
        "const i=process.argv.indexOf('--output-last-message');",
        "if(i<0) process.stdout.write(output); else fs.writeFileSync(process.argv[i+1],output);",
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
  }
  assert.equal((await send(body, { origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await send(body, { "X-SyncWrite": "" })).status, 403);
});
