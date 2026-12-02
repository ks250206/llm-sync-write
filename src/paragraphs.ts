// Partial sync: translate only the text that changed since the panes last matched.
// A paragraph is a block of text separated from the next by one or more blank lines.
type Block = { text: string; start: number };
function blocks(text: string): Block[] {
  const out: Block[] = [];
  let from = 0;
  const push = (to: number) => {
    const raw = text.slice(from, to);
    const body = raw.trim();
    if (body) out.push({ text: body, start: from + raw.indexOf(body) });
  };
  for (const gap of text.matchAll(/\n\s*\n/g)) {
    push(gap.index);
    from = gap.index + gap[0].length;
  }
  push(text.length);
  return out;
}
export const paragraphs = (text: string) => blocks(text).map((b) => b.text);
export type Range = [start: number, end: number];
// Where each paragraph sits in the text.
export const paragraphSpans = (text: string): Range[] =>
  blocks(text).map((b) => [b.start, b.start + b.text.length]);

// For each current item, the index of the identical earlier item, or -1.
function align(before: string[], now: string[]) {
  const match = now.map(() => -1);
  let head = 0;
  while (head < before.length && head < now.length && before[head] === now[head])
    match[head] = head++;
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < now.length - head &&
    before[before.length - 1 - tail] === now[now.length - 1 - tail]
  ) {
    tail++;
    match[now.length - tail] = before.length - tail;
  }
  // Longest common subsequence over the items between the shared head and tail.
  const a = before.length - head - tail;
  const b = now.length - head - tail;
  if (!a || !b || a * b > 1000000) return match;
  const width = b + 1;
  const lcs = new Uint16Array((a + 1) * width);
  for (let i = a - 1; i >= 0; i--)
    for (let j = b - 1; j >= 0; j--)
      lcs[i * width + j] =
        before[head + i] === now[head + j]
          ? lcs[(i + 1) * width + j + 1] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
  for (let i = 0, j = 0; i < a && j < b;) {
    if (before[head + i] === now[head + j]) match[head + j++] = head + i++;
    else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) i++;
    else j++;
  }
  return match;
}

// Sentences, without cutting after an abbreviation: the segmenter ends a sentence at
// "see Fig. 1". "et al." and "etc." can end one, so they join only what reads as a continuation.
const abbreviation =
  /(?<![A-Za-z0-9])(?:Figs?|Eqs?|Refs?|Tab|Secs?|Nos?|Vol|vs|cf|ca|approx|e\.g|i\.e|Dr|Prof)\.[^\S\n]*$/;
const softAbbreviation = /(?<![A-Za-z0-9])(?:al|etc)\.[^\S\n]*$/;
const continuation = /^[\p{Ll}\p{N}([]/u;
export function sentenceSpans(text: string, lang: string): Range[] {
  const parts = [...new Intl.Segmenter(lang, { granularity: "sentence" }).segment(text)];
  const spans: Range[] = [];
  parts.forEach((part, i) => {
    const earlier = i ? parts[i - 1].segment : "";
    const joins =
      abbreviation.test(earlier) ||
      (softAbbreviation.test(earlier) && continuation.test(part.segment));
    if (joins && spans.length) spans[spans.length - 1][1] = part.index + part.segment.length;
    else spans.push([part.index, part.index + part.segment.length]);
  });
  return spans.flatMap(([from, to]): Range[] => {
    const raw = text.slice(from, to);
    const start = from + raw.length - raw.trimStart().length;
    return raw.trim() ? [[start, start + raw.trim().length]] : [];
  });
}

// Text pasted from a PDF breaks lines in the middle of sentences. Such line breaks are not
// paragraph boundaries: most lines are long and stop without punctuation.
function wrapped(text: string) {
  const lines = text.split("\n").filter((l) => l.trim());
  const cut = lines
    .slice(0, -1)
    .filter((l) => l.trim().length >= 30 && !/[.!?。！？:：;；)\]）」』…]$/.test(l.trim()));
  return lines.length > 2 && cut.length * 2 >= lines.length - 1;
}
// Three ways to split a text, from coarse to fine, and what rejoins the translated pieces.
const levels: {
  split: (text: string, lang: string) => string[] | null;
  glue: (lang: string) => string;
}[] = [
  { split: paragraphs, glue: () => "\n\n" },
  {
    split: (text) =>
      wrapped(text)
        ? null
        : text
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean),
    glue: () => "\n",
  },
  {
    // Only inside one line, or across the line breaks of wrapped text, which carry no meaning.
    split: (text, lang) =>
      text.includes("\n") && !wrapped(text)
        ? null
        : sentenceSpans(text.replace(/\n/g, " "), lang).map(([from, to]) => text.slice(from, to)),
    glue: (lang) => (lang === "ja" ? "" : " "),
  },
];

// How much of the longer text the two share, by words: 1 for equal, 0 for unrelated.
function similarity(a: string, b: string, lang: string) {
  const words = (text: string) =>
    [...new Intl.Segmenter(lang, { granularity: "word" }).segment(text)]
      .filter((w) => w.isWordLike)
      .map((w) => w.segment);
  const before = words(a);
  const now = words(b);
  const shared = align(before, now).filter((m) => m >= 0).length;
  return shared / Math.max(before.length, now.length, 1);
}

// One piece of text to translate. `before` and `translation` are set when the piece revises
// text that is already translated, so its translation can be edited, not rewritten.
export type Job = { text: string; before?: string; translation?: string };
export type SyncPlan = { jobs: Job[]; merge: (translated: string[]) => string };

// Plans a sync that leaves alone whatever did not change. `baseSource` and `baseTarget` are
// the pair before the edits. The pair is matched paragraph by paragraph, a changed paragraph
// line by line, and a changed line sentence by sentence, as far as both sides have the same
// number of pieces. Pieces that did not change keep their translation to the letter.
// Returns null when there is no earlier translation to build on.
export function planSync(
  baseSource: string,
  baseTarget: string,
  source: string,
  from: "ja" | "en",
): SyncPlan | null {
  if (!baseSource.trim() || !baseTarget.trim() || !source.trim()) return null;
  const to = from === "ja" ? "en" : "ja";
  const jobs: Job[] = [];
  type Render = (translated: string[]) => string;
  const job = (text: string, old?: { source: string; target: string }): Render => {
    const revises = old && similarity(old.source, text, from) >= 0.5;
    const index =
      jobs.push(revises ? { text, before: old.source, translation: old.target } : { text }) - 1;
    return (translated) => translated[index];
  };
  // `now` replaces `oldSource`, whose translation is `oldTarget`.
  function revise(oldSource: string, oldTarget: string, now: string, level: number): Render {
    for (let l = level; l < levels.length; l++) {
      const { split, glue } = levels[l];
      const before = split(oldSource, from);
      const kept = split(oldTarget, to);
      const pieces = split(now, from);
      if (!before || !kept || !pieces || before.length !== kept.length) continue;
      const match = align(before, pieces);
      let next = 0; // the earliest old piece not yet matched or paired
      const parts = pieces.map((piece, j): Render => {
        if (match[j] >= 0) {
          next = match[j] + 1;
          const same = kept[match[j]];
          return () => same;
        }
        const anchor = match.find((m, k) => k > j && m >= 0) ?? before.length;
        if (next >= anchor) return job(piece); // new text
        const old = { source: before[next], target: kept[next++] };
        if (l + 1 < levels.length && similarity(old.source, piece, from) >= 0.2)
          return revise(old.source, old.target, piece, l + 1);
        return job(piece, old);
      });
      return (translated) => parts.map((part) => part(translated)).join(glue(to));
    }
    return job(now, { source: oldSource, target: oldTarget });
  }
  const render = revise(baseSource.trim(), baseTarget.trim(), source.trim(), 0);
  return { jobs, merge: render };
}

// The parts of `now` that differ from `before`, as character ranges, for highlighting.
// Paragraphs are compared first, then the words inside each rewritten paragraph.
export function changedRanges(before: string, now: string, lang: string): Range[] {
  if (!before.trim() || before === now) return [];
  const old = blocks(before);
  const cur = blocks(now);
  const match = align(
    old.map((b) => b.text),
    cur.map((b) => b.text),
  );
  const words = new Intl.Segmenter(lang, { granularity: "word" });
  const ranges: Range[] = [];
  // Join marks on one line separated only by spaces or a stray character, so a phrase reads
  // as one mark.
  const add = (start: number, end: number) => {
    const last = ranges.at(-1);
    const between = last ? now.slice(last[1], start) : "\n";
    if (last && !between.includes("\n") && between.trim().length <= 1) last[1] = end;
    else ranges.push([start, end]);
  };
  let next = 0; // the earliest old paragraph not yet matched or paired
  for (let j = 0; j < cur.length; j++) {
    if (match[j] >= 0) {
      next = match[j] + 1;
      continue;
    }
    const { text, start } = cur[j];
    const anchor = match.find((m, k) => k > j && m >= 0) ?? old.length;
    if (next >= anchor) {
      add(start, start + text.length); // a new paragraph
      continue;
    }
    // A rewritten paragraph: mark the words its earlier version did not have.
    const tokens = [...words.segment(text)];
    const kept = align(
      [...words.segment(old[next++].text)].map((t) => t.segment),
      tokens.map((t) => t.segment),
    );
    const marks = tokens.filter((t, k) => kept[k] < 0 && t.segment.trim());
    const size = marks.reduce((sum, t) => sum + t.segment.length, 0);
    if (size > text.length * 0.6) add(start, start + text.length);
    else for (const t of marks) add(start + t.index, start + t.index + t.segment.length);
  }
  return ranges;
}
