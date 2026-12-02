export type Lang = "ja" | "en";
export type Mode = "sentence" | "word";
export type Option = { label: string; text: string };
import type { ModelChoice, Settings } from "./settings";
export type Pair = { ja: string; en: string };
// `base` is the pair as it was before the latest round of edits: the reference for
// translating only what changed. After a sync it keeps the earlier translation, to
// highlight what the sync wrote.
export type Draft = Pair & { title: string; dirty: Lang[]; base?: Pair };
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
export const initialRange: Selection = {
  lang: "ja" as Lang,
  start: initialDraft.ja.indexOf(pairs[1][0]),
  end: initialDraft.ja.indexOf(pairs[1][0]) + pairs[1][0].length,
  wordStart: initialDraft.ja.indexOf("手法"),
  wordEnd: initialDraft.ja.indexOf("手法") + 2,
};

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
// A range the author dragged serves both modes as it is, and `prefers` names the mode that
// fits its length. A click selects the sentence and the word around it.
export type Selection = {
  lang: Lang;
  start: number;
  end: number;
  wordStart: number;
  wordEnd: number;
  prefers?: Mode;
};
// The segmenter ends a sentence after these abbreviations ("see Fig. 1"); rejoin the pieces.
// "et al." and "etc." can end a sentence, so they join only text that reads as a continuation.
const abbreviation =
  /(?<![A-Za-z0-9])(?:Figs?|Eqs?|Refs?|Tab|Secs?|Nos?|Vol|vs|cf|ca|approx|e\.g|i\.e|Dr|Prof)\.[^\S\n]*$/;
const softAbbreviation = /(?<![A-Za-z0-9])(?:al|etc)\.[^\S\n]*$/;
const continuation = /^[\p{Ll}\p{N}([]/u;
const joined = (a: string, b: string) =>
  abbreviation.test(a) || (softAbbreviation.test(a) && continuation.test(b));
function sentenceAt(text: string, lang: Lang, pos: number): [number, number] | null {
  const parts = [...new Intl.Segmenter(lang, { granularity: "sentence" }).segment(text)];
  let first = parts.findIndex((p) => pos < p.index + p.segment.length);
  if (first < 0) return null;
  let last = first;
  while (first > 0 && joined(parts[first - 1].segment, parts[first].segment)) first--;
  while (last < parts.length - 1 && joined(parts[last].segment, parts[last + 1].segment)) last++;
  const from = parts[first].index;
  const whole = text.slice(from, parts[last].index + parts[last].segment.length);
  if (!whole.trim()) return null;
  const start = from + whole.length - whole.trimStart().length;
  return [start, start + whole.trim().length];
}
export function locate(text: string, lang: Lang, anchor: number, end: number): Selection | null {
  if (!text.trim()) return null;
  const pos = Math.min(anchor, text.length - 1);
  const sentence = sentenceAt(text, lang, pos);
  if (end > anchor) {
    // A dragged range, without the blanks at its edges.
    const picked = text.slice(anchor, end);
    const start = anchor + picked.length - picked.trimStart().length;
    const stop = start + picked.trim().length;
    if (stop === start) return null;
    const long = !sentence || (stop - start) * 2 >= sentence[1] - sentence[0];
    return {
      lang,
      start,
      end: stop,
      wordStart: start,
      wordEnd: stop,
      prefers: long ? "sentence" : "word",
    };
  }
  if (!sentence) return null;
  const word = new Intl.Segmenter(lang, { granularity: "word" }).segment(text).containing(pos);
  const wordStart = word?.index ?? pos;
  return {
    lang,
    start: sentence[0],
    end: sentence[1],
    wordStart,
    wordEnd: wordStart + (word?.isWordLike ? word.segment.length : 0),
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
export async function requestAI(
  operation: "translate" | Mode,
  lang: Lang,
  text: string,
  selection: string,
  settings: Settings,
  signal: AbortSignal,
  // `paragraphs` and `reference`: translate only these paragraphs of `text`, consistent with
  // the existing translation. `offset`: where `selection` starts in `text`. `exclude`:
  // candidates already shown, to get different ones.
  extra?: { paragraphs?: string[]; reference?: string; offset?: number; exclude?: string[] },
) {
  const data = await call("/api/write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({ operation, lang, text, selection, settings, ...extra }),
  });
  return data as { text: string; options: Option[]; paragraphs: string[] };
}
