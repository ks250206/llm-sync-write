import { initialDraft, type Draft, type Pair } from "./data.ts";
import { defaults, readSettings, type Settings } from "./settings.ts";

// History keeps this many snapshots the author saved and as many that were recorded
// automatically. The two are counted apart: automatic ones come with every round of edits and
// must not push a saved one out.
export const maxSnapshots = 20;
const maxBytes = 10 * 1024 * 1024;
export const projectKey = "syncwrite.project.v1";
// Changes with every save, so that a tab can tell whether another tab has saved since it
// last read or wrote the project.
export const revisionKey = projectKey + ".revision";
export function readRevision() {
  try {
    return localStorage.getItem(revisionKey);
  } catch {
    return null;
  }
}
export type Snapshot = { id: string; date: string; label: string; draft: Draft; manual?: true };
// The newest snapshots of each kind, in their order. `list` is newest first.
export function keepSnapshots(list: Snapshot[]): Snapshot[] {
  const seen = { saved: 0, recorded: 0 };
  return list.filter((s) => ++seen[s.manual ? "saved" : "recorded"] <= maxSnapshots);
}
// The snapshots of two tabs in one history, newest first, each once.
export function mergeSnapshots(mine: Snapshot[], theirs: Snapshot[]): Snapshot[] {
  const all = [...mine, ...theirs.filter((s) => !mine.some((kept) => kept.id === s.id))];
  return keepSnapshots(all.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)));
}
// Labels of the automatic snapshots. Projects stored before saved snapshots were marked hold
// them without the mark: there, any other label is one the author saved.
const recorded = ["編集前", "候補の適用前", "復元前", "同期元の選択前", "英文の再生成前"];
const marked = (list: Snapshot[]) =>
  list.some((s) => s.manual)
    ? list
    : list.map((s): Snapshot => (recorded.includes(s.label) ? s : { ...s, manual: true }));
export type Project = {
  format: "syncwrite";
  version: 1;
  draft: Draft;
  settings: Settings;
  snapshots: Snapshot[];
};
export function project(draft: Draft, settings: Settings, snapshots: Snapshot[]): Project {
  return { format: "syncwrite", version: 1, draft, settings, snapshots };
}
function validPair(value: unknown): value is Pair {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<Pair>;
  return (
    typeof p.ja === "string" &&
    p.ja.length <= 32000 &&
    typeof p.en === "string" &&
    p.en.length <= 32000
  );
}
function validDraft(value: unknown): value is Draft {
  if (!validPair(value)) return false;
  const d = value as Partial<Draft>;
  return (
    typeof d.title === "string" &&
    d.title.length <= 80 &&
    (d.base === undefined || validPair(d.base)) &&
    (d.mark === undefined ||
      ((d.mark?.lang === "ja" || d.mark?.lang === "en") &&
        typeof d.mark.text === "string" &&
        d.mark.text.length <= 32000)) &&
    (d.applied === undefined ||
      ((d.applied?.lang === "ja" || d.applied?.lang === "en") &&
        Array.isArray(d.applied.ranges) &&
        d.applied.ranges.length <= 2000 &&
        d.applied.ranges.every(
          (r) =>
            Array.isArray(r) &&
            r.length === 2 &&
            r.every((n) => Number.isInteger(n) && n >= 0 && n <= 32000) &&
            r[0] <= r[1],
        ))) &&
    Array.isArray(d.dirty) &&
    d.dirty.length <= 2 &&
    new Set(d.dirty).size === d.dirty.length &&
    d.dirty.every((l) => l === "ja" || l === "en")
  );
}
function validSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== "object") return false;
  const s = value as Partial<Snapshot>;
  return (
    typeof s.id === "string" &&
    s.id.length > 0 &&
    s.id.length <= 64 &&
    typeof s.date === "string" &&
    Number.isFinite(Date.parse(s.date)) &&
    typeof s.label === "string" &&
    s.label.length <= 80 &&
    (s.manual === undefined || s.manual === true) &&
    validDraft(s.draft)
  );
}
export function parseProject(value: unknown): Project {
  if (!value || typeof value !== "object")
    throw new Error("SyncWrite のプロジェクトを選んでください。");
  const p = value as Partial<Project>;
  if (p.format !== "syncwrite" || p.version !== 1)
    throw new Error("対応していないプロジェクト形式またはバージョンです。");
  const settings = readSettings(p.settings);
  if (
    !validDraft(p.draft) ||
    !settings ||
    !Array.isArray(p.snapshots) ||
    p.snapshots.length > maxSnapshots * 2 ||
    !p.snapshots.every(validSnapshot) ||
    new Set(p.snapshots.map((s) => s.id)).size !== p.snapshots.length
  )
    throw new Error("原稿、設定、または履歴のデータが正しくありません。");
  return project(p.draft, settings, keepSnapshots(marked(p.snapshots)));
}
// Keep every valid part of a stored project, so one bad field cannot discard the manuscript.
export function recoverProject(value: unknown): Project {
  const p = (value && typeof value === "object" ? value : {}) as Partial<Project>;
  const snapshots: Snapshot[] = [];
  for (const s of Array.isArray(p.snapshots) ? p.snapshots : [])
    if (validSnapshot(s) && !snapshots.some((kept) => kept.id === s.id)) snapshots.push(s);
  return project(
    validDraft(p.draft) ? p.draft : initialDraft,
    readSettings(p.settings) ?? defaults,
    keepSnapshots(marked(snapshots)),
  );
}
export function loadProject(): Project {
  try {
    const stored = localStorage.getItem(projectKey);
    if (stored) {
      const value: unknown = JSON.parse(stored);
      try {
        return parseProject(value);
      } catch {
        return recoverProject(value);
      }
    }
    const oldDraft = JSON.parse(localStorage.getItem("syncwrite.draft.v1") ?? "null");
    const settings = readSettings(JSON.parse(localStorage.getItem("syncwrite.settings") ?? "{}"));
    return project(validDraft(oldDraft) ? oldDraft : initialDraft, settings ?? defaults, []);
  } catch {
    return project(initialDraft, defaults, []);
  }
}
export function snapshot(draft: Draft, label: string, manual = false): Snapshot {
  // History keeps the texts: what is highlighted is left out, and the pair that a sync
  // compares against stays only while there are unsynced edits to translate.
  const { base, mark: _, applied: __, ...texts } = draft;
  return {
    id: crypto.randomUUID(),
    date: new Date().toISOString(),
    label,
    draft: draft.dirty.length && base ? { ...texts, base } : texts,
    ...(manual ? { manual: true as const } : {}),
  };
}
export async function packProject(value: Project) {
  const stream = new Blob([JSON.stringify(value)])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  return new Response(stream, { headers: { "Content-Type": "application/gzip" } }).blob();
}
export async function unpackProject(file: Blob): Promise<Project> {
  if (file.size > maxBytes) throw new Error("ファイルが大きすぎます。");
  let json: string;
  try {
    const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new Error();
      }
      chunks.push(new Uint8Array(value));
    }
    json = await new Blob(chunks).text();
  } catch {
    throw new Error("圧縮ファイルを読み込めません。SyncWrite の .json.gz を選んでください。");
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(json);
  } catch {
    throw new Error("JSON データが壊れています。");
  }
  return parseProject(decoded);
}
export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.replace(/[/\\:*?"<>|]/g, "_");
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
