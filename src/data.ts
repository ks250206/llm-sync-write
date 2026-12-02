export type Lang = "ja" | "en";
export type Mode = "sentence" | "word";
// What the rewrite menu offers: the two above, a rewrite that follows a typed instruction,
// and new text written at the caret from a typed request.
export type Rewrite = Mode | "instruct" | "generate";
// `sources`: the reference materials a candidate relies on, when they were read for it.
export type Option = { label: string; text: string; sources?: string[] };
// The folder of reference materials on this machine; `count` is null when it does not exist.
export type Materials = { folder: string; count: number | null };
import { sentenceSpans } from "./paragraphs.ts";
import type { ModelChoice, Settings } from "./settings";
export type Pair = { ja: string; en: string };
// `base` is the pair as it was before the unsynced edits: the reference for translating
// only what changed. `mark` is the translated pane as it was when the author began the
// current visit to the other pane: what syncs have written since is highlighted against it.
export type Draft = Pair & {
  title: string;
  dirty: Lang[];
  base?: Pair;
  mark?: { lang: Lang; text: string };
  // Where applied candidates changed the pane being edited, as [start, end] positions.
  applied?: { lang: Lang; ranges: [number, number][] };
};
export const opposite = (lang: Lang): Lang => (lang === "ja" ? "en" : "ja");
const pairs = [
  [
    "近年、機械学習は材料科学において重要な役割を果たしている。",
    "In recent years, machine learning has played an important role in materials science.",
  ],
  [
    "本研究では、材料の特性を予測するための新しい手法を提案する。",
    "In this study, we propose a new method for predicting material properties.",
  ],
  [
    "実験結果は、提案手法が従来手法よりも高い予測精度を示すことを明らかにした。",
    "The experimental results show that the proposed method achieves higher predictive accuracy than conventional approaches.",
  ],
];
export const initialDraft: Draft = {
  title: "材料特性予測に関する研究",
  ja: pairs.map((p) => p[0]).join("\n\n"),
  en: pairs.map((p) => p[1]).join("\n\n"),
  dirty: [],
};
const variants = [
  [
    [
      "学術的",
      "近年の材料科学において、機械学習は重要な役割を担っている。",
      "In recent years, machine learning has served an important role in materials science.",
    ],
    [
      "簡潔",
      "近年、材料科学で機械学習が重要になっている。",
      "Machine learning has become important in materials science in recent years.",
    ],
    [
      "主語を変更",
      "近年の材料科学では、機械学習が重要な役割を果たしている。",
      "Materials science has seen machine learning play an important role in recent years.",
    ],
  ],
  [
    [
      "学術的",
      "本研究では、材料特性の予測を目的とした新規手法を提案する。",
      "This study proposes a novel method for predicting material properties.",
    ],
    [
      "簡潔",
      "本研究は、材料特性を予測する新手法を提案する。",
      "We propose a new method to predict material properties.",
    ],
    [
      "目的を強調",
      "材料の特性を予測するため、本研究では新たな手法を提案する。",
      "To predict material properties, we propose a new method in this study.",
    ],
  ],
  [
    [
      "学術的",
      "実験結果から、提案手法の予測精度は従来手法を上回ることが示された。",
      "The experimental results indicate that the proposed method surpasses conventional approaches in predictive accuracy.",
    ],
    [
      "簡潔",
      "実験では、提案手法の予測精度が従来手法を上回った。",
      "In experiments, the proposed method predicted more accurately than conventional approaches.",
    ],
    [
      "結果を強調",
      "提案手法の予測精度が従来手法より高いことが、実験により示された。",
      "Higher predictive accuracy for the proposed method than for conventional approaches was demonstrated experimentally.",
    ],
  ],
];
const sampleWord = ["手法", "method"];
const wordAlternatives = [
  ["方法", "approach"],
  ["アプローチ", "technique"],
  ["手立て", "means"],
];

export function sampleOptions(lang: Lang, mode: Mode, text: string): Option[] | undefined {
  const i = lang === "ja" ? 0 : 1;
  if (mode === "sentence") {
    const group = variants.findIndex(
      (list, n) => pairs[n][i] === text || list.some((v) => v[i + 1] === text),
    );
    if (group >= 0) {
      const list = [["原文", ...pairs[group]], ...variants[group]];
      return list.filter((v) => v[i + 1] !== text).map((v) => ({ label: v[0], text: v[i + 1] }));
    }
  }
  if (mode === "word" && text === sampleWord[i])
    return wordAlternatives.map((p, n) => ({
      label: ["一般的", "専門的", "別の表現"][n],
      text: p[i],
    }));
}

export function sampleTranslation(lang: Lang, text: string) {
  const i = lang === "ja" ? 0 : 1;
  const dict = [
    ...pairs,
    ...variants.flat().map((a) => a.slice(1)),
    ...wordAlternatives.map((p) =>
      pairs[1].map((sentence, j) => sentence.replace(sampleWord[j], p[j])),
    ),
  ];
  const parts = text.split(/(\n+)/);
  for (let n = 0; n < parts.length; n += 2) {
    if (!parts[n]) continue;
    const pair = dict.find((p) => p[i] === parts[n]);
    if (!pair) return;
    parts[n] = pair[1 - i];
  }
  return parts.join("");
}
// A click selects the sentence and the word around it; `at` is where the caret went, for
// text to be written there. `prefers` marks a range the author selected: "word" for words
// inside a sentence, which stays the sentence to rewrite, and "sentence" for a longer range,
// which is then rewritten as it is by either choice. Where there is no text, the ranges are
// empty and only writing at the caret applies.
export type Selection = {
  lang: Lang;
  start: number;
  end: number;
  wordStart: number;
  wordEnd: number;
  at: number;
  prefers?: Mode;
};
function sentenceAt(text: string, lang: Lang, pos: number): [number, number] | null {
  const spans = sentenceSpans(text, lang);
  // The blank after a sentence belongs to it.
  return spans.findLast(([start]) => start <= pos) ?? spans[0] ?? null;
}
export function locate(text: string, lang: Lang, anchor: number, end: number): Selection {
  const nothing = { lang, start: anchor, end: anchor, wordStart: anchor, wordEnd: anchor };
  if (!text.trim()) return { ...nothing, at: anchor };
  const pos = Math.min(anchor, text.length - 1);
  const sentence = sentenceAt(text, lang, pos);
  const words = new Intl.Segmenter(lang, { granularity: "word" }).segment(text);
  if (end > anchor) {
    // A selected range, without the blanks at its edges.
    const picked = text.slice(anchor, end);
    const start = anchor + picked.length - picked.trimStart().length;
    const stop = start + picked.trim().length;
    if (stop === start) return { ...nothing, at: anchor };
    // A double-click or a short drag picks words inside a sentence: the sentence rewrite
    // still means the whole sentence. Only a range as long as a sentence, or reaching out
    // of one, replaces the detected sentence.
    const inside = sentence && start >= sentence[0] && stop <= sentence[1];
    if (inside && (stop - start) * 2 < sentence[1] - sentence[0]) {
      const last = words.containing(stop - 1);
      const wordEnd = last ? last.index + last.segment.length : stop;
      return {
        lang,
        start: sentence[0],
        end: sentence[1],
        // Whole words, also when the drag began or ended inside one.
        wordStart: words.containing(start)?.index ?? start,
        wordEnd,
        at: wordEnd,
        prefers: "word",
      };
    }
    return {
      lang,
      start,
      end: stop,
      wordStart: start,
      wordEnd: stop,
      at: stop,
      prefers: "sentence",
    };
  }
  if (!sentence) return { ...nothing, at: anchor };
  const word = words.containing(pos);
  const wordStart = word?.index ?? pos;
  return {
    lang,
    start: sentence[0],
    end: sentence[1],
    wordStart,
    wordEnd: wordStart + (word?.isWordLike ? word.segment.length : 0),
    at: anchor,
  };
}

export class AIError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}
async function call(path: string, init: RequestInit) {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { "X-SyncWrite": "1", ...init.headers } });
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new AIError(
      "AI 接続に到達できません。pnpm dev または pnpm preview で起動しているか確認してください。",
    );
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new AIError(data?.error || "AI に接続できませんでした。", data?.code);
  return data;
}
// The models the installed Codex CLI offers.
export async function requestModels(signal: AbortSignal) {
  return (await call("/api/models", { signal })).models as ModelChoice[];
}
export async function requestMaterials(signal: AbortSignal) {
  return (await call("/api/materials", { signal })) as Materials;
}
export async function requestAI(
  operation: "translate" | Mode | "insert",
  lang: Lang,
  text: string,
  selection: string,
  settings: Settings,
  signal: AbortSignal,
  // `paragraphs` and `reference`: translate only these pieces of `text`, consistent with the
  // existing translation; `revisions` gives the earlier text and translation of a piece that
  // was edited. `instruction`: the author's own direction, for a rewrite or for new text.
  // `offset`: where `selection` starts in `text`, or where new text goes. `exclude`:
  // candidates already shown, to get different ones. `materials`: read the reference
  // materials first.
  extra?: {
    instruction?: string;
    materials?: boolean;
    paragraphs?: string[];
    revisions?: ({ before: string; translation?: string } | null)[];
    reference?: string;
    offset?: number;
    exclude?: string[];
  },
) {
  const data = await call("/api/write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({ operation, lang, text, selection, settings, ...extra }),
  });
  return data as { text: string; options: Option[]; paragraphs: string[] };
}
