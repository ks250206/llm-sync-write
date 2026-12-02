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

// Which sentences of a text and of its translation belong together when their numbers differ:
// a translation merges and splits sentences. Lengths decide, as in Gale and Church's aligner,
// along with the numbers and Latin-script terms that both sides share. Each group is a run of
// sentences on either side, given by its end indexes. Null when the two do not line up.
type Group = { source: Range; target: Range };
function groups(source: string[], target: string[]): Group[] | null {
  const n = source.length;
  const m = target.length;
  if (!n || !m || n * m > 10000) return null;
  const sizes = (list: string[]) =>
    list.reduce((sum, s) => [...sum, sum[sum.length - 1] + s.replace(/\s/g, "").length], [0]);
  const terms = (list: string[]) =>
    list.map((s) => new Set(s.toLowerCase().match(/[a-z0-9]{2,}|\d/g)));
  const [sourceSize, targetSize] = [sizes(source), sizes(target)];
  const [sourceTerms, targetTerms] = [terms(source), terms(target)];
  const ratio = targetSize[m] / Math.max(sourceSize[n], 1);
  const shared = (i: number, a: number, j: number, b: number) => {
    const theirs = new Set(targetTerms.slice(j - b, j).flatMap((set) => [...set]));
    const ours = new Set(sourceTerms.slice(i - a, i).flatMap((set) => [...set]));
    return [...ours].filter((term) => theirs.has(term)).length;
  };
  // A group joins up to four sentences on one side, or two on both.
  const shapes: [number, number][] = [1, 2, 3, 4].flatMap((k): [number, number][] =>
    k === 1
      ? [[1, 1]]
      : k === 2
        ? [
            [1, 2],
            [2, 1],
            [2, 2],
          ]
        : [
            [1, k],
            [k, 1],
          ],
  );
  const width = m + 1;
  const cost = new Float64Array((n + 1) * width).fill(Infinity);
  const step = new Int8Array((n + 1) * width).fill(-1);
  cost[0] = 0;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      shapes.forEach(([a, b], k) => {
        if (a > i || b > j || cost[(i - a) * width + j - b] === Infinity) return;
        const expected = (sourceSize[i] - sourceSize[i - a]) * ratio;
        const actual = targetSize[j] - targetSize[j - b];
        const off = (actual - expected) ** 2 / (6.8 * (actual + expected));
        const total =
          cost[(i - a) * width + j - b] + off + 2.3 * (a + b - 2) - 1.5 * shared(i, a, j, b);
        if (total < cost[i * width + j]) {
          cost[i * width + j] = total;
          step[i * width + j] = k;
        }
      });
  if (step[n * width + m] < 0) return null;
  const out: Group[] = [];
  for (let i = n, j = m; i > 0;) {
    const [a, b] = shapes[step[i * width + j]];
    // Sides of very different lengths are no translation of each other.
    const sides = [(sourceSize[i] - sourceSize[i - a]) * ratio, targetSize[j] - targetSize[j - b]];
    if (Math.max(...sides) >= 30 && Math.max(...sides) > 3 * Math.min(...sides)) return null;
    out.unshift({ source: [i - a, i], target: [j - b, j] });
    i -= a;
    j -= b;
  }
  return out;
}

// One piece of text to translate. `before` and `translation` are set when the piece revises
// text that is already translated, so its translation can be edited, not rewritten.
export type Job = { text: string; before?: string; translation?: string };
export type SyncPlan = { jobs: Job[]; merge: (translated: string[]) => string };

// Plans a sync that leaves alone whatever did not change. `baseSource` and `baseTarget` are
// the pair before the edits. The pair is matched paragraph by paragraph, a changed paragraph
// line by line, and a changed line sentence by sentence, as far as both sides have the same
// number of pieces. Sentences that the translation merged or split are matched in groups.
// Pieces that did not change keep their translation to the letter.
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
  const job = (text: string, old?: { source: string; target: string }, stays = false): Render => {
    const revises = old && (stays || similarity(old.source, text, from) >= 0.5);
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
      if (!before || !kept || !pieces) continue;
      const match = align(before, pieces);
      // Sentences are grouped first: a translation merges and splits them.
      const paired = l === levels.length - 1 ? groups(before, kept) : null;
      if (paired?.some(({ source, target }) => source[1] - source[0] + target[1] - target[0] > 2)) {
        // A group that is still there whole keeps its translation, and what stands between
        // two such groups replaces what stood there.
        const where = before.map((_, i) => match.indexOf(i));
        const parts: Render[] = [];
        let done = 0; // pieces already placed
        let changed: Group[] = [];
        const between = (until: number) => {
          const text = pieces.slice(done, until).join(glue(from));
          const old = changed.length && {
            source: before.slice(changed[0].source[0], changed.at(-1)!.source[1]).join(glue(from)),
            target: kept.slice(changed[0].target[0], changed.at(-1)!.target[1]).join(glue(to)),
          };
          // With a sentence of theirs still there, the changed groups are revised for sure.
          const stays = changed.some((group) => where.slice(...group.source).some((j) => j >= 0));
          if (text) parts.push(old ? job(text, old, stays) : job(text));
          changed = [];
        };
        for (const group of paired) {
          const [first, last] = group.source;
          const at = where[first];
          if (at < 0 || where.slice(first, last).some((j, k) => j !== at + k)) {
            changed.push(group);
            continue;
          }
          between(at);
          const same = kept.slice(...group.target).join(glue(to));
          parts.push(() => same);
          done = at + last - first;
        }
        between(pieces.length);
        return (translated) => parts.map((part) => part(translated)).join(glue(to));
      }
      if (before.length !== kept.length) continue;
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
// Paragraphs are compared first, then the sentences of a rewritten paragraph, then the words
// of a rewritten sentence. A sentence that changed for the most part is marked whole.
export function changedRanges(before: string, now: string, lang: string): Range[] {
  if (!before.trim() || before === now) return [];
  const words = new Intl.Segmenter(lang, { granularity: "word" });
  // Japanese has no spaces, and particles of a character or two often survive a rewrite by
  // chance: they join the marks around them, and a mark of one such character says nothing.
  const reach = lang === "ja" ? 2 : 1;
  const ranges: Range[] = [];
  const add = (start: number, end: number) => {
    const last = ranges.at(-1);
    const between = last ? now.slice(last[1], start) : "\n";
    if (last && !between.includes("\n") && between.trim().length <= reach) last[1] = end;
    else ranges.push([start, end]);
  };
  // Pairs each piece of the new text with the old piece it replaces, as the planner does.
  function compare(
    old: string[],
    pieces: Range[],
    text: string,
    onChanged: (old: string, piece: Range) => void,
  ) {
    const match = align(
      old,
      pieces.map(([from, to]) => text.slice(from, to)),
    );
    let next = 0;
    pieces.forEach((piece, j) => {
      if (match[j] >= 0) return void (next = match[j] + 1);
      const anchor = match.find((m, k) => k > j && m >= 0) ?? old.length;
      if (next >= anchor) add(piece[0], piece[1]); // new text
      else onChanged(old[next++], piece);
    });
  }
  compare(paragraphs(before), paragraphSpans(now), now, (oldParagraph, [start, end]) => {
    const paragraph = now.slice(start, end);
    const sentences = sentenceSpans(paragraph, lang).map(([a, b]): Range => [start + a, start + b]);
    const earlier = sentenceSpans(oldParagraph, lang).map(([a, b]) => oldParagraph.slice(a, b));
    compare(earlier, sentences, now, (oldSentence, [from, to]) => {
      const tokens = [...words.segment(now.slice(from, to))];
      const kept = align(
        [...words.segment(oldSentence)].map((t) => t.segment),
        tokens.map((t) => t.segment),
      );
      const marks = tokens.filter((t, k) => kept[k] < 0 && t.segment.trim());
      const size = marks.reduce((sum, t) => sum + t.segment.length, 0);
      if (size * 2 > to - from) add(from, to);
      else for (const t of marks) add(from + t.index, from + t.index + t.segment.length);
    });
  });
  return ranges.filter(([from, to]) => !/^[\p{sc=Hiragana}\p{P}]$/u.test(now.slice(from, to)));
}

// Carries marks over an edit of the text they sit in. Marks after the edited stretch move
// with the text, and the stretch itself loses its mark: what was typed there is the author's.
export function carryRanges(ranges: Range[], before: string, after: string): Range[] {
  const most = Math.min(before.length, after.length);
  let head = 0;
  while (head < most && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail])
    tail++;
  const cut = before.length - tail;
  const shift = after.length - before.length;
  return ranges.flatMap(([start, end]): Range[] => [
    ...(start < head ? [[start, Math.min(end, head)] as Range] : []),
    ...(end > cut ? [[Math.max(start, cut) + shift, end + shift] as Range] : []),
  ]);
}
