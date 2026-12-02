// Paragraph-level sync: translate only the paragraphs that changed since the panes last matched.
// A paragraph is a block of text separated from the next by one or more blank lines.
const gap = /\n\s*\n/;
export const paragraphs = (text: string) =>
  text.trim()
    ? text
        .trim()
        .split(gap)
        .map((p) => p.trim())
    : [];

// For each current paragraph, the index of the identical earlier paragraph, or -1.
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
  // Longest common subsequence over the paragraphs between the shared head and tail.
  const a = before.length - head - tail;
  const b = now.length - head - tail;
  if (!a || !b || a * b > 250000) return match;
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
