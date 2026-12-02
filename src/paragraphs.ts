// Paragraph-level sync: translate only the paragraphs that changed since the panes last matched.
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

export type SyncPlan = { changed: string[]; merge: (translated: string[]) => string };

// `base` is the pair as it was when both panes last matched. Returns null when the pair cannot
// be aligned paragraph by paragraph, or nothing can be reused: translate the whole text then.
export function planSync(baseSource: string, baseTarget: string, source: string): SyncPlan | null {
  const before = paragraphs(baseSource);
  const kept = paragraphs(baseTarget);
  const now = paragraphs(source);
  if (!now.length || before.length !== kept.length) return null;
  const match = align(before, now);
  const changed = now.filter((_, j) => match[j] < 0);
  if (changed.length === now.length) return null;
  return {
    changed,
    merge(translated) {
      let next = 0;
      return now.map((_, j) => (match[j] < 0 ? translated[next++] : kept[match[j]])).join("\n\n");
    },
  };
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
