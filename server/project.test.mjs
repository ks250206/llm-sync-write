import assert from "node:assert/strict";
import { test } from "node:test";
import { initialDraft, locate } from "../src/data.ts";
import { carryRanges, changedRanges, paragraphs, planSync } from "../src/paragraphs.ts";
import { defaults } from "../src/settings.ts";
import {
  keepSnapshots,
  maxSnapshots,
  mergeSnapshots,
  packProject,
  parseProject,
  project,
  recoverProject,
  snapshot,
  unpackProject,
} from "../src/project.ts";

test("gzip round trip preserves bilingual drafts, all checkpoints, and writing preferences", async () => {
  // As many snapshots as history holds: the saved ones and the automatic ones.
  const checkpoints = Array.from({ length: maxSnapshots * 2 }, (_, i) =>
    i % 2
      ? snapshot({ ...initialDraft, en: "測定 " + i }, "編集前")
      : snapshot({ ...initialDraft, en: "測定 " + i }, "測定結果 " + i, true),
  );
  const value = project(
    {
      ...initialDraft,
      dirty: ["en"],
      base: { ja: initialDraft.ja, en: "Before the edit." },
      mark: { lang: "ja", text: "編集前の訳。" },
      applied: { lang: "en", ranges: [[0, 4]] },
    },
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
    { draft: { ...initialDraft, mark: { lang: "fr", text: "" } } },
    { draft: { ...initialDraft, applied: { lang: "ja", ranges: [[5, 2]] } } },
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
  // Stored before saved snapshots were marked: a label of the author's own marks one.
  assert.deepEqual(recoverProject(stored), project(draft, defaults, [{ ...kept, manual: true }]));
  assert.deepEqual(recoverProject(null), project(initialDraft, defaults, []));
});
test("automatic snapshots never push out one the author saved", () => {
  const saved = snapshot(initialDraft, "投稿版", true);
  let list = [saved];
  for (let i = 0; i < maxSnapshots * 3; i++)
    list = keepSnapshots([snapshot(initialDraft, "編集前"), ...list]);
  assert.equal(list.length, maxSnapshots + 1);
  assert.equal(list.at(-1), saved);
  // Saved ones have their own limit, and the oldest of them goes first.
  for (let i = 0; i < maxSnapshots; i++)
    list = keepSnapshots([snapshot(initialDraft, "版 " + i, true), ...list]);
  assert.equal(list.filter((s) => s.manual).length, maxSnapshots);
  assert.ok(!list.includes(saved));
  // Two tabs' histories become one: each snapshot once, newest first.
  const at = (minute, label, manual) => ({
    ...snapshot(initialDraft, label, manual),
    date: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
  });
  const [a, b, c] = [at(1, "編集前"), at(2, "別のタブの内容", true), at(3, "編集前")];
  assert.deepEqual(mergeSnapshots([b, a], [c, a]), [c, b, a]);
  const old = project(initialDraft, defaults, [
    snapshot(initialDraft, "編集前"),
    snapshot(initialDraft, "投稿版"),
  ]);
  assert.deepEqual(
    parseProject(old).snapshots.map((s) => s.manual),
    [undefined, true],
  );
});
test("sync translates only what changed and keeps every other translation to the letter", () => {
  assert.deepEqual(paragraphs("  一\n \n\n二\n続き \n"), ["一", "二\n続き"]);
  const ja = "一\n\n二\n\n三\n\n四";
  const en = "One\n\nTwo\n\nThree\n\nFour";
  const texts = (plan) => plan.jobs.map((j) => j.text);
  const translated = (plan) => plan.merge(plan.jobs.map((j) => "<" + j.text + ">"));

  const edited = planSync(ja, en, "一\n\n二改\n\n三\n\n四", "ja");
  assert.deepEqual(texts(edited), ["二改"]);
  assert.equal(translated(edited), "One\n\n<二改>\n\nThree\n\nFour");

  // Two separate edits, an insertion and a removal keep every untouched paragraph.
  const mixed = planSync(ja, en, "新\n\n一\n\n二改\n\n四改", "ja");
  assert.deepEqual(texts(mixed), ["新", "二改", "四改"]);
  assert.equal(translated(mixed), "<新>\n\nOne\n\n<二改>\n\n<四改>");
  assert.equal(translated(planSync(ja, en, "四\n\n一\n\n二", "ja")), "<四>\n\nOne\n\nTwo");

  // Nothing to translate when paragraphs were only removed or spacing changed.
  const removed = planSync(ja, en, "一\n\n\n四\n", "ja");
  assert.deepEqual(removed.jobs, []);
  assert.equal(removed.merge([]), "One\n\nFour");
  assert.equal(planSync("", "", "新しい原稿", "ja"), null);
});

test("inside a changed paragraph, only the changed sentences are translated again", () => {
  const ja = "近年、機械学習は重要である。本研究では新しい手法を提案する。実験で有効性を示した。";
  const en =
    "Machine learning matters (Fig. 1). We propose a new method. Experiments show it works.";
  const translated = (plan) => plan.merge(plan.jobs.map((j) => "<" + j.text + ">"));

  // One sentence edited: it is sent with its earlier text and translation, to be revised.
  const one = planSync(ja, en, ja.replace("新しい手法", "新規な手法"), "ja");
  assert.deepEqual(one.jobs, [
    {
      text: "本研究では新規な手法を提案する。",
      before: "本研究では新しい手法を提案する。",
      translation: "We propose a new method.",
    },
  ]);
  assert.equal(
    translated(one),
    "Machine learning matters (Fig. 1). <本研究では新規な手法を提案する。> Experiments show it works.",
  );

  // A sentence added in the middle is new text; the sentences around it stay.
  const added = planSync(ja, en, ja.replace("実験で", "データも公開する。実験で"), "ja");
  assert.deepEqual(added.jobs, [{ text: "データも公開する。" }]);
  assert.equal(
    translated(added),
    "Machine learning matters (Fig. 1). We propose a new method. <データも公開する。> Experiments show it works.",
  );

  // English to Japanese joins sentences without spaces.
  const back = planSync(en, ja, en.replace("a new method", "a novel method"), "en");
  assert.deepEqual(
    back.jobs.map((j) => j.text),
    ["We propose a novel method."],
  );
  assert.equal(
    translated(back),
    "近年、機械学習は重要である。<We propose a novel method.>実験で有効性を示した。",
  );

  // Paragraphs separated by single line breaks are matched line by line.
  const lines = planSync(
    "一。\n二。二続。\n三。",
    "One.\nTwo. More.\nThree.",
    "一。\n二。二改。\n三。",
    "ja",
  );
  assert.deepEqual(
    lines.jobs.map((j) => j.text),
    ["二改。"],
  );
  assert.equal(translated(lines), "One.\nTwo. <二改。>\nThree.");

  // Two sentences that the translation merged into one are revised together.
  const uneven = planSync("一。二。", "One and two.", "一。二改。", "ja");
  assert.deepEqual(uneven.jobs, [
    { text: "一。二改。", before: "一。二。", translation: "One and two." },
  ]);

  // The translation merged the first two sentences and split the fourth: sentences are
  // matched in groups, and only the group that changed is sent.
  const merged =
    "試料はパルスレーザー堆積法で作製した。基板温度は500 °Cとした。膜厚は約80 nmである。測定はSPring-8で行ったが、信号は弱く、積算に長い時間を要した。結果を図に示す。";
  const mergedEn =
    "The samples were prepared by pulsed laser deposition at a substrate temperature of 500 °C. The film thickness was about 80 nm. The measurements were performed at SPring-8. The signal was weak and required long accumulation times. The results are shown in the figure.";
  const inserted = planSync(
    merged,
    mergedEn,
    merged.replace("測定は", "新しい文を加えた。測定は"),
    "ja",
  );
  assert.deepEqual(inserted.jobs, [{ text: "新しい文を加えた。" }]);
  assert.equal(
    translated(inserted),
    mergedEn.replace("The measurements", "<新しい文を加えた。> The measurements"),
  );
  const within = planSync(merged, mergedEn, merged.replace("基板温度は", "追加。基板温度は"), "ja");
  assert.deepEqual(within.jobs, [
    {
      text: "試料はパルスレーザー堆積法で作製した。追加。基板温度は500 °Cとした。",
      before: "試料はパルスレーザー堆積法で作製した。基板温度は500 °Cとした。",
      translation:
        "The samples were prepared by pulsed laser deposition at a substrate temperature of 500 °C.",
    },
  ]);
  const split = planSync(merged, mergedEn, merged.replace("信号は弱く", "信号は微弱で"), "ja");
  assert.deepEqual(
    split.jobs.map((j) => j.translation),
    [
      "The measurements were performed at SPring-8. The signal was weak and required long accumulation times.",
    ],
  );
  // English to Japanese: the changed group replaces both sentences it was translated as.
  const reverse = planSync(mergedEn, merged, mergedEn.replace("500 °C", "600 °C"), "en");
  assert.deepEqual(
    reverse.jobs.map((j) => j.translation),
    ["試料はパルスレーザー堆積法で作製した。基板温度は500 °Cとした。"],
  );
  assert.equal(
    translated(reverse),
    merged.replace(
      /^.*?とした。/,
      "<" + mergedEn.replace("500", "600").split(". The film")[0] + ".>",
    ),
  );
  assert.equal(
    translated(planSync(merged, mergedEn, merged.replace("膜厚は約80 nmである。", ""), "ja")),
    mergedEn.replace("The film thickness was about 80 nm. ", ""),
  );

  // Text unrelated to what stood there is translated afresh, not as a revision.
  assert.deepEqual(planSync(ja, en, "全く別の話題について書き直した文章である。", "ja").jobs, [
    { text: "全く別の話題について書き直した文章である。" },
  ]);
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
  // A changed sentence is compared with its own earlier version: the sentence added after
  // it is new, and does not make the first one look rewritten.
  assert.deepEqual(marked("結果を示す。", "結果を以下に示す。新たな知見も得られた。", "ja"), [
    "以下に",
    "新たな知見も得られた。",
  ]);
  // Particles that survive between changed words join the marks around them.
  assert.deepEqual(
    marked(
      "この電池は化学賞の対象となり、長い研究開発の歴史を持つ。",
      "この電池は化学賞の焦点となり、研究開発の長い歴史がある。",
      "ja",
    ),
    ["焦点", "長い歴史がある"],
  );
  // A paragraph rewritten for the most part is marked whole; unchanged or first text is not.
  assert.deepEqual(
    marked("The results show higher accuracy.", "Our model generalizes well.", "en"),
    ["Our model generalizes well."],
  );
  assert.deepEqual(marked(en, en, "en"), []);
  assert.deepEqual(marked("", "First text.", "en"), []);

  // Marks of applied candidates follow later typing, which itself is not marked.
  const text = "AAA bbb CCC ddd";
  const at = (ranges, value) => ranges.map(([a, b]) => value.slice(a, b));
  const marks = [
    [0, 3],
    [8, 11],
  ];
  assert.deepEqual(at(carryRanges(marks, text, "AAA bbb xx CCC ddd"), "AAA bbb xx CCC ddd"), [
    "AAA",
    "CCC",
  ]);
  assert.deepEqual(at(carryRanges(marks, text, "AAA CCC ddd"), "AAA CCC ddd"), ["AAA", "CCC"]);
  assert.deepEqual(at(carryRanges(marks, text, "AAA bbb CzC ddd"), "AAA bbb CzC ddd"), [
    "AAA",
    "C",
    "C",
  ]);
  assert.deepEqual(carryRanges(marks, text, "new"), []);

  // History keeps the comparison pair only for unsynced edits, and never the highlight.
  const base = { ja: "前", en: "Before" };
  const mark = { lang: "en", text: "Before" };
  const applied = { lang: "ja", ranges: [[0, 2]] };
  const kept = { ...initialDraft, base, mark, applied };
  assert.deepEqual(snapshot(kept, "同期済み").draft, initialDraft);
  assert.deepEqual(snapshot({ ...kept, dirty: ["ja"] }, "編集中").draft, {
    ...initialDraft,
    dirty: ["ja"],
    base,
  });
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

  // Selecting most of a sentence, or across sentences, makes that range the one to rewrite.
  const whole = locate(en, "en", 0, en.indexOf("As shown"));
  assert.deepEqual(
    [en.slice(whole.start, whole.end), whole.prefers],
    ["A cell was developed (Fig. 1).", "sentence"],
  );
  const across = locate(en, "en", en.indexOf("(Fig"), en.indexOf("Smith"));
  assert.deepEqual(
    [en.slice(across.start, across.end), across.prefers],
    ["(Fig. 1). As shown by", "sentence"],
  );
  // A double-clicked word or a short drag leaves the sentence as it was detected, and the
  // word rewrite covers whole words.
  for (const [from, to, words] of [
    [2, 6, "cell"],
    [3, 5, "cell"],
    [3, 9, "cell was"],
  ]) {
    const part = locate(en, "en", from, to);
    assert.deepEqual(
      [en.slice(part.start, part.end), en.slice(part.wordStart, part.wordEnd), part.prefers],
      ["A cell was developed (Fig. 1).", words, "word"],
    );
  }
  // A blank selection, or an empty pane, selects nothing but still gives the caret position
  // for writing new text.
  assert.deepEqual(locate(en, "en", 1, 2), {
    lang: "en",
    start: 1,
    end: 1,
    wordStart: 1,
    wordEnd: 1,
    at: 1,
  });
  assert.equal(locate("", "ja", 0, 0).at, 0);
  assert.equal(locate(en, "en", 9, 9).at, 9);
});
