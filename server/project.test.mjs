import assert from "node:assert/strict";
import { test } from "node:test";
import { initialDraft, locate } from "../src/data.ts";
import { changedRanges, paragraphs, planSync } from "../src/paragraphs.ts";
import { defaults } from "../src/settings.ts";
import {
  maxSnapshots,
  packProject,
  parseProject,
  project,
  recoverProject,
  snapshot,
  unpackProject,
} from "../src/project.ts";

test("gzip round trip preserves bilingual drafts, all checkpoints, and writing preferences", async () => {
  const checkpoints = Array.from({ length: maxSnapshots }, (_, i) =>
    snapshot({ ...initialDraft, en: "測定 " + i }, "測定結果 " + i),
  );
  const value = project(
    { ...initialDraft, dirty: ["en"], base: { ja: initialDraft.ja, en: "Before the edit." } },
    { ...defaults, dialect: "UK", complexity: 4, instructions: "Use SI units." },
    checkpoints,
  );
  const file = await packProject(value);
  assert.equal(file.type, "application/gzip");
  assert.deepEqual([...new Uint8Array(await file.slice(0, 2).arrayBuffer())], [31, 139]);
  assert.deepEqual(await unpackProject(file), value);
});
test("rejects broken gzip, unsupported versions, malformed snapshots and style values", async () => {
  const p = project(initialDraft, defaults, []);
  await assert.rejects(unpackProject(new Blob(["incorrect"])));
  for (const bad of [
    { version: 99 },
    { draft: { ja: "unpaired" } },
    { draft: { ...initialDraft, base: { ja: "unpaired" } } },
    { snapshots: [{}] },
    { settings: { ...defaults, complexity: 9 } },
  ]) {
    await assert.rejects(unpackProject(await packProject({ ...p, ...bad })));
  }
});
test("a stored project with one bad field keeps its manuscript and valid checkpoints", () => {
  const draft = { ...initialDraft, ja: "保存済みの原稿", dirty: ["ja"] };
  const kept = snapshot(draft, "手動保存");
  const stored = project(draft, { ...defaults, model: "my model" }, [kept, kept, { id: "x" }]);
  assert.throws(() => parseProject(stored));
  assert.deepEqual(recoverProject(stored), project(draft, defaults, [kept]));
  assert.deepEqual(recoverProject(null), project(initialDraft, defaults, []));
});
test("paragraph sync translates only what changed and keeps the other translations", () => {
  assert.deepEqual(paragraphs("  一\n \n\n二\n続き \n"), ["一", "二\n続き"]);
  const ja = "一\n\n二\n\n三\n\n四";
  const en = "One\n\nTwo\n\nThree\n\nFour";
  const translated = (plan) => plan.merge(plan.changed.map((p) => "<" + p + ">"));

  const edited = planSync(ja, en, "一\n\n二改\n\n三\n\n四");
  assert.deepEqual(edited.changed, ["二改"]);
  assert.equal(translated(edited), "One\n\n<二改>\n\nThree\n\nFour");

  // Two separate edits, an insertion and a removal keep every untouched paragraph.
  const mixed = planSync(ja, en, "新\n\n一\n\n二改\n\n四改");
  assert.deepEqual(mixed.changed, ["新", "二改", "四改"]);
  assert.equal(translated(mixed), "<新>\n\nOne\n\n<二改>\n\n<四改>");
  assert.equal(translated(planSync(ja, en, "四\n\n一\n\n二")), "<四>\n\nOne\n\nTwo");

  // Nothing to translate when paragraphs were only removed or spacing changed.
  const removed = planSync(ja, en, "一\n\n\n四\n");
  assert.deepEqual(removed.changed, []);
  assert.equal(removed.merge([]), "One\n\nFour");

  // Fall back to a whole translation when the pair is not aligned or nothing can be reused.
  assert.equal(planSync(ja, "One\n\nTwo", "一\n\n二改"), null);
  assert.equal(planSync(ja, en, "全部\n\n書き直し"), null);
  assert.equal(planSync("", "", "新しい原稿"), null);
});
test("highlights mark the words and paragraphs that differ from the previous version", () => {
  const marked = (before, now, lang) =>
    changedRanges(before, now, lang).map(([a, b]) => now.slice(a, b));
  const en = "We propose a new method for predicting properties.\n\nThe second paragraph stays.";
  assert.deepEqual(
    marked(
      en,
      "We propose a novel approach for predicting properties.\n\nThe second paragraph stays.\n\nAn added paragraph.",
      "en",
    ),
    ["novel approach", "An added paragraph."],
  );
  assert.deepEqual(
    marked(
      "近年、機械学習は材料科学において重要な役割を果たしている。",
      "近年、深層学習は材料科学において中心的な役割を果たしている。",
      "ja",
    ),
    ["深層", "中心的"],
  );
  // A paragraph rewritten for the most part is marked whole; unchanged or first text is not.
  assert.deepEqual(
    marked("The results show higher accuracy.", "Our model generalizes well.", "en"),
    ["Our model generalizes well."],
  );
  assert.deepEqual(marked(en, en, "en"), []);
  assert.deepEqual(marked("", "First text.", "en"), []);

  // History keeps the comparison pair only for a draft that still has unsynced edits.
  const base = { ja: "前", en: "Before" };
  assert.equal(snapshot({ ...initialDraft, base }, "同期済み").draft.base, undefined);
  assert.deepEqual(snapshot({ ...initialDraft, dirty: ["ja"], base }, "編集中").draft.base, base);
});
test("a sentence is not cut at an abbreviation, and a dragged range is used as it is", () => {
  const en =
    "A cell was developed (Fig. 1). As shown by Smith et al. [3], it works. Other groups, e.g. Lee et al. The next one. See Eq. 2 and Refs. 4-6.";
  const sentence = (text, lang, at) => {
    const s = locate(text, lang, at, at);
    return text.slice(s.start, s.end);
  };
  assert.equal(sentence(en, "en", 3), "A cell was developed (Fig. 1).");
  assert.equal(sentence(en, "en", en.indexOf("[3]")), "As shown by Smith et al. [3], it works.");
  assert.equal(sentence(en, "en", en.indexOf("Lee")), "Other groups, e.g. Lee et al.");
  assert.equal(sentence(en, "en", en.indexOf("next")), "The next one.");
  assert.equal(sentence(en, "en", en.indexOf("Refs")), "See Eq. 2 and Refs. 4-6.");
  const ja = "本研究では手法を提案する（Fig. 1 参照）。次の文である。";
  assert.equal(sentence(ja, "ja", 3), "本研究では手法を提案する（Fig. 1 参照）。");
  assert.equal(sentence("第一段落 Fig.\n\n第二段落。", "ja", 1), "第一段落 Fig.");

  // Dragging most of a sentence keeps sentence mode; a short stretch asks for word candidates.
  const whole = locate(en, "en", 0, en.indexOf("As shown"));
  assert.deepEqual(
    [en.slice(whole.start, whole.end), whole.prefers],
    ["A cell was developed (Fig. 1).", "sentence"],
  );
  const part = locate(en, "en", 2, 6);
  assert.deepEqual([en.slice(part.wordStart, part.wordEnd), part.prefers], ["cell", "word"]);
  assert.equal(locate(en, "en", 1, 2), null);
});
