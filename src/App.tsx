import { useEffect, useMemo, useRef, useState } from "react";
import {
  FolderOpen,
  Highlighter,
  History,
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  CloudCheck,
  Cpu,
  FileText,
  LoaderCircle,
  Pencil,
  Redo2,
  RefreshCw,
  Settings2,
  Undo2,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  AIError,
  locate,
  opposite,
  requestAI,
  requestMaterials,
  sampleOptions,
  sampleTranslation,
  type Draft,
  type Lang,
  type Materials,
  type Rewrite,
  type Option,
  type Selection,
} from "./data";
import { Dialog, Preferences } from "./Dialog";
import { AssistMenu } from "./AssistMenu";
import { Pane, type PaneHandle, type Spot } from "./Pane";
import { carryRanges, changedRanges, paragraphSpans, planSync, type Range } from "./paragraphs";

import { defaultStyle, type Settings } from "./settings";
import {
  keepSnapshots,
  loadProject,
  mergeSnapshots,
  project,
  projectKey,
  readRevision,
  revisionKey,
  snapshot,
  type Project,
  type Snapshot,
} from "./project";
import { FilesDialog, HistoryDialog } from "./ProjectDialogs";

const language = (l: Lang) => (l === "ja" ? "日本語" : "英語");
// The bridge accepts this many shown candidates when asked for different ones.
const maxOptions = 30;
// What to put before and after text inserted at `at`, so that it sits properly: a paragraph
// of its own on an empty line of a manuscript that separates paragraphs by blank lines,
// and a space on either side between English words.
function padding(text: string, at: number, lang: Lang): [string, string] {
  const [before, after] = [text.slice(0, at), text.slice(at)];
  const emptyLine = /(^|\n)$/.test(before) && /^(\n|$)/.test(after);
  if (emptyLine)
    return /\n\s*\n/.test(text)
      ? [/[^\n]\n$/.test(before) ? "\n" : "", /^\n[^\n]/.test(after) ? "\n" : ""]
      : ["", ""];
  if (lang !== "en") return ["", ""];
  return [/\S$/.test(before) ? " " : "", /^[^\s.,;:!?)\]]/.test(after) ? " " : ""];
}
// And this many pieces of text in one partial translation.
const maxJobs = 200;
export default function App() {
  const [initial] = useState(loadProject);
  const [draft, setDraft] = useState(initial.draft);
  const current = useRef(draft);
  const [settings, setSettings] = useState(initial.settings);
  const [snapshots, setSnapshots] = useState(initial.snapshots);
  const [beforeImport, setBeforeImport] = useState<Project | null>(null);
  const [dialog, setDialog] = useState<"settings" | "help" | "files" | "history" | null>(null);
  // The clicked sentence and word, where the rewrite menu opens, and the rewrite chosen in it.
  const [sel, setSel] = useState<Selection | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [mode, setMode] = useState<Rewrite | null>(null);
  // The instruction being typed for a rewrite, and the one sent for the open menu.
  const [typed, setTyped] = useState({ instruct: "", generate: "" });
  const [asked, setAsked] = useState("");
  // Whether the CLI reads the reference materials for text written to an instruction: off
  // unless the author turns it on. And what the bridge says about their folder.
  const [reading, setReading] = useState(false);
  const [materials, setMaterials] = useState<Materials | null>(null);
  // The sentence and word under the pointer.
  const [hover, setHover] = useState<Selection | null>(null);
  // Earlier and later states of both panes, for back and forward. A step is one round of
  // edits with its translation, so going back or forward lands on text that is already in
  // sync and needs no translating.
  const history = useRef<{ past: Draft[]; future: Draft[] }>({ past: [], future: [] });
  const [, redraw] = useState(0);
  const [options, setOptions] = useState<Option[]>([]);
  const [assistState, setAssistState] = useState("");
  const [attempt, retryAssist] = useState(0);
  // Further candidates for the same selection: "", "loading", or an error message.
  const [moreState, setMoreState] = useState("");
  const moreRequest = useRef<AbortController | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [saveError, setSaveError] = useState(false);
  // What this tab last read from or wrote to the browser's storage, and whether another tab
  // has written since. An outdated tab stops saving: it would put its older manuscript over
  // the newer one.
  const stored = useRef<Partial<Project>>(initial);
  const [revision] = useState(() => ({ current: readRevision() }));
  const [outdated, setOutdated] = useState(false);
  const [toast, setToast] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [marking, setMarking] = useState(true);
  // What the last sync wrote into each pane. A pane with unsynced edits holds the author's
  // own typing, which is not marked.
  const { mark, applied, ja, en, dirty } = draft;
  const changes = useMemo(() => {
    const written = (l: Lang, now: string): Range[] => [
      ...(mark?.lang === l && !dirty.includes(l) ? changedRanges(mark.text, now, l) : []),
      ...(applied?.lang === l ? applied.ranges : []),
    ];
    return marking ? { ja: written("ja", ja), en: written("en", en) } : { ja: [], en: [] };
  }, [marking, mark, applied, dirty, ja, en]);
  // The translation under way: what it translates, to tell a repeated request from a new one.
  type Run = Pick<Draft, "ja" | "en" | "base"> & {
    controller: AbortController;
    lang: Lang;
    preferences: Settings;
  };
  const translation = useRef<Run | null>(null);
  const idle = useRef(0);
  // True until the first edit of a visit to a pane: that edit resets what is highlighted.
  const fresh = useRef(true);
  const composing = useRef(false);
  const panes = useRef<Record<Lang, PaneHandle | null>>({ ja: null, en: null });
  // Until when each pane's scrolling is our own doing, not the author's.
  const scripted = useRef({ ja: 0, en: 0 });
  const start = sel?.[mode === "word" ? "wordStart" : "start"] ?? 0;
  const end = sel?.[mode === "word" ? "wordEnd" : "end"] ?? 0;
  const lang = sel?.lang;
  const at = sel?.at ?? 0;
  const context = lang ? draft[lang] : "";
  const selected = context.slice(start, end);

  useEffect(() => {
    const was = stored.current;
    if (outdated) return;
    if (was.draft === draft && was.settings === settings && was.snapshots === snapshots) return;
    // Another tab saved, and its notice has not arrived yet.
    if (readRevision() !== revision.current) return setOutdated(true);
    try {
      localStorage.setItem(projectKey, JSON.stringify(project(draft, settings, snapshots)));
      revision.current = crypto.randomUUID();
      localStorage.setItem(revisionKey, revision.current);
      stored.current = { draft, settings, snapshots };
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }, [draft, settings, snapshots, outdated, revision]);
  useEffect(() => {
    // Fires only for what other tabs write.
    const changed = (e: StorageEvent) => {
      if (e.storageArea !== localStorage) return;
      if (e.key === projectKey || e.key === revisionKey || e.key === null) setOutdated(true);
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  useEffect(() => {
    if (toast) {
      const id = setTimeout(() => setToast(""), 2800);
      return () => clearTimeout(id);
    }
  }, [toast]);
  useEffect(
    () => () => {
      translation.current?.controller.abort();
      clearTimeout(idle.current);
    },
    [],
  );
  // The rewrite menu closes on Escape, on a click outside it and the manuscript, and when
  // the window moves under it.
  const menuOpen = !!sel;
  useEffect(() => {
    if (!menuOpen) return;
    const away = (e: Event) => {
      const at = e.target as Element | null;
      if (!at?.closest?.(".assist-menu, textarea.paper-text")) closeMenu();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && closeMenu();
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", closeMenu);
    window.addEventListener("scroll", closeMenu);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", closeMenu);
      window.removeEventListener("scroll", closeMenu);
    };
  }, [menuOpen]);
  useEffect(() => {
    setOptions([]);
    setAssistState("");
    moreRequest.current?.abort();
    setMoreState("");
    const ask = request();
    if (!lang || !ask) return;
    const demo =
      ask.kind !== "insert" &&
      !ask.extra.instruction &&
      defaultStyle(settings) &&
      sampleOptions(lang, ask.kind, selected);
    if (demo) {
      setOptions(demo);
      return;
    }
    const controller = new AbortController();
    setAssistState("loading");
    const timer = setTimeout(async () => {
      try {
        const result = await requestAI(
          ask.kind,
          lang,
          context,
          ask.text,
          settings,
          controller.signal,
          ask.extra,
        );
        if (!controller.signal.aborted) {
          setOptions(result.options);
          setAssistState("");
        }
      } catch (err) {
        if (!controller.signal.aborted)
          setAssistState(err instanceof Error ? err.message : "提案を取得できませんでした。");
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // Keyed on the selected range: moving the caret inside a sentence keeps its candidates.
  }, [lang, start, end, at, context, mode, asked, settings, attempt]);
  // What the open menu asks the CLI for, or null while there is nothing to ask yet: a
  // rewrite of the selection, or new text at the caret. The typed kinds wait to be sent.
  function request() {
    const instruction = mode === "instruct" || mode === "generate" ? asked : undefined;
    if (!mode || instruction === "") return null;
    // Materials are read only for an instruction, and only when their folder has files.
    const read = (reading && instruction !== undefined && !!materials?.count) || undefined;
    if (mode === "generate")
      return {
        kind: "insert" as const,
        text: "",
        extra: { offset: at, instruction, materials: read },
      };
    if (!selected.trim()) return null;
    const kind = mode === "word" ? ("word" as const) : ("sentence" as const);
    return { kind, text: selected, extra: { offset: start, instruction, materials: read } };
  }

  function update(next: Draft) {
    current.current = next;
    setDraft(next);
  }
  // Keeps the present state as a step to come back to. New work ends what could be redone.
  function checkpoint() {
    history.current = { past: [...history.current.past, current.current].slice(-100), future: [] };
    redraw((n) => n + 1);
  }
  // Back (-1) or forward (1) one step, without starting a translation.
  function travel(direction: -1 | 1) {
    const { past, future } = history.current;
    const [from, to] = direction < 0 ? [past, future] : [future, past];
    const target = from.at(-1);
    if (!target) return;
    stopPending();
    clearTimeout(idle.current);
    fresh.current = true;
    const [left, joined] = [from.slice(0, -1), [...to, current.current]];
    history.current =
      direction < 0 ? { past: left, future: joined } : { past: joined, future: left };
    // The manuscript's name is not part of the steps.
    update({ ...target, title: current.current.title });
    redraw((n) => n + 1);
    setToast(direction < 0 ? "ひとつ前の状態に戻しました" : "ひとつ先の状態に進めました");
  }
  function remember(label: string, manual = false) {
    const entry = snapshot(current.current, label, manual);
    setSnapshots((prev) => keepSnapshots([entry, ...prev]));
  }
  function cancel() {
    translation.current?.controller.abort();
    translation.current = null;
  }
  function stopPending() {
    cancel();
    setSyncing(false);
    setSyncError("");
    setSel(null);
    setOptions([]);
    setRenaming(false);
  }
  function restore(item: Snapshot) {
    remember("復元前");
    checkpoint();
    stopPending();
    update(item.draft);
    setDialog(null);
    setToast("スナップショットを復元しました");
  }
  function openProject(p: Project, undo = false) {
    setBeforeImport(undo ? null : project(current.current, settings, snapshots));
    // Another project: its steps would mix two manuscripts.
    history.current = { past: [], future: [] };
    stopPending();
    update(p.draft);
    setSettings(p.settings);
    setSnapshots(p.snapshots);
    setDialog(null);
    setToast(undo ? "読み込みを取り消しました" : "プロジェクトを読み込みました");
  }
  // Two tabs hold different manuscripts. Whichever the author goes on with, the other one
  // stays in the history, along with the snapshots of both tabs.
  const differs = (a: Draft, b: Draft) => a.ja !== b.ja || a.en !== b.en;
  // Takes over what another tab saved, in place of this tab's older state.
  function reload() {
    const latest = loadProject();
    const mine = current.current;
    // Only work of this tab that was never saved is not in what the other tab built on.
    const unsaved = stored.current.draft !== mine && differs(mine, latest.draft);
    const kept = unsaved ? [snapshot(mine, "別タブの内容を読み込む前", true)] : [];
    const merged = mergeSnapshots([...kept, ...snapshots], latest.snapshots);
    const same =
      merged.length === latest.snapshots.length &&
      merged.every((s, i) => s.id === latest.snapshots[i].id);
    history.current = { past: [], future: [] };
    stopPending();
    clearTimeout(idle.current);
    revision.current = readRevision();
    stored.current = latest;
    update(latest.draft);
    setSettings(latest.settings);
    // Unchanged, the list is the stored one, and nothing is written back.
    setSnapshots(same ? latest.snapshots : merged);
    setOutdated(false);
    setToast(
      unsaved
        ? "最新の内容を読み込みました。このタブの内容は「履歴」に残しています"
        : "最新の内容を読み込みました",
    );
  }
  // Or keeps this tab's state, and saves it over what the other tab wrote.
  function keepMine() {
    const latest = loadProject();
    const theirs = differs(latest.draft, current.current)
      ? [snapshot(latest.draft, "別のタブの内容", true)]
      : [];
    setSnapshots(mergeSnapshots([...theirs, ...snapshots], latest.snapshots));
    revision.current = readRevision();
    stored.current = {};
    setOutdated(false);
    setToast(
      theirs.length
        ? "このタブの内容を保存しました。別のタブの内容は「履歴」に残しています"
        : "このタブの内容を保存しました",
    );
  }
  // `written` marks what a candidate changed in `value`; typing passes none.
  function edit(lang: Lang, value: string, label?: string, written: Range[] = []) {
    if (label || !current.current.dirty.length) remember(label ?? "編集前");
    // A round of edits starts from text that is in sync: that is the step to come back to.
    if (!current.current.dirty.length) checkpoint();
    cancel();
    setSyncing(false);
    setSyncError("");
    setSel(null);
    const d = current.current;
    const other = opposite(lang);
    // Syncs come many times while one passage is written. The highlight covers them all:
    // it is counted from the first edit of this visit to the pane, or of this direction.
    const restart = fresh.current || d.mark?.lang !== other;
    fresh.current = false;
    // Marks of candidates applied earlier in this visit stay where their text now is.
    const kept =
      restart || d.applied?.lang !== lang ? [] : carryRanges(d.applied.ranges, d[lang], value);
    const ranges = [...kept, ...written];
    update({
      ...d,
      [lang]: value,
      dirty: [...new Set([...d.dirty, lang])],
      // The first edit after a sync records the matching pair, to find what changes from here.
      base: d.dirty.length ? d.base : { ja: d.ja, en: d.en },
      mark: restart ? { lang: other, text: d[other] } : d.mark,
      applied: ranges.length ? { lang, ranges } : undefined,
    });
  }
  // Translate the sentences and paragraphs that changed since the panes last matched, or the
  // whole text when there is no earlier pair to build on.
  async function translate(d: Draft, lang: Lang, preferences: Settings, signal: AbortSignal) {
    const source = d[lang];
    if (!source.trim()) return "";
    // The bundled examples translate without the CLI, in the default style.
    const sample = (text: string) =>
      defaultStyle(preferences) ? sampleTranslation(lang, text) : undefined;
    const reference = d.base?.[opposite(lang)];
    const plan = d.base && planSync(d.base[lang], d.base[opposite(lang)], source, lang);
    // What changed is found first: the examples, too, translate only that, and leave the
    // author's own translation of everything else alone.
    if (!plan) {
      const whole = sample(source);
      if (whole !== undefined) return whole;
    }
    if (plan && !plan.jobs.length) return plan.merge([]);
    if (plan) {
      const known = plan.jobs.map((j) => sample(j.text));
      if (known.every((text) => text !== undefined)) return plan.merge(known);
    }
    if (plan && plan.jobs.length <= maxJobs && reference !== undefined) {
      try {
        const partial = {
          paragraphs: plan.jobs.map((j) => j.text),
          revisions: plan.jobs.map((j) =>
            j.before === undefined ? null : { before: j.before, translation: j.translation },
          ),
          reference,
        };
        const result = await requestAI("translate", lang, source, "", preferences, signal, partial);
        return plan.merge(result.paragraphs);
      } catch (err) {
        // An answer with the wrong number of pieces: translate the whole text instead.
        if (signal.aborted || !(err instanceof AIError) || err.code !== "output") throw err;
      }
    }
    return (await requestAI("translate", lang, source, "", preferences, signal)).text;
  }
  async function sync(lang: Lang, resolveConflict = false, preferences: Settings = settings) {
    const d = current.current;
    if (!d.dirty.includes(lang) || (d.dirty.length > 1 && !resolveConflict)) return;
    // The same translation is already under way: leaving the pane right after a pause in
    // typing asks for it a second time. Starting over would only make the author wait longer.
    const running = translation.current;
    if (
      running?.lang === lang &&
      running.preferences === preferences &&
      running.ja === d.ja &&
      running.en === d.en &&
      running.base === d.base
    )
      return;
    if (resolveConflict && d.dirty.length > 1) remember("同期元の選択前");
    cancel();
    const controller = new AbortController();
    const run = { controller, lang, preferences, ja: d.ja, en: d.en, base: d.base };
    translation.current = run;
    setSyncError("");
    setSyncing(true);
    try {
      const text = await translate(d, lang, preferences, controller.signal);
      if (controller.signal.aborted) return;
      if (text.length > 32000)
        throw new Error(
          "翻訳結果が 1 ペインの上限 32,000 文字を超えました。原稿を分割してください。",
        );
      // The highlight belongs to the pane this sync wrote. After a conflict that may be the
      // other one than before: its marks then start from the text just replaced.
      const now = current.current;
      const other = opposite(lang);
      update({
        ...now,
        [other]: text,
        dirty: [],
        base: undefined,
        mark: now.mark?.lang === other ? now.mark : { lang: other, text: now[other] },
        // Positions in the rewritten pane no longer hold.
        applied: now.applied?.lang === other ? undefined : now.applied,
      });
      setSel((previous) => (previous?.lang === opposite(lang) ? null : previous));
    } catch (err) {
      if (!controller.signal.aborted)
        setSyncError(err instanceof Error ? err.message : "同期に失敗しました。");
    } finally {
      if (translation.current === run) {
        translation.current = null;
        setSyncing(false);
      }
    }
  }
  // Keep the facing paragraph in sight: when the paragraph at the caret, or at the top of
  // the view, has its counterpart scrolled out of the other pane, bring that into view.
  function follow(from: Lang, caret?: number) {
    const to = opposite(from);
    const source = panes.current[from];
    const target = panes.current[to];
    const here = paragraphSpans(current.current[from]);
    const there = paragraphSpans(current.current[to]);
    if (!source || !target || !here.length || here.length !== there.length) return;
    const k =
      caret === undefined
        ? here.findIndex((span) => source.measure(...span).bottom > 24)
        : Math.max(
            0,
            here.findLastIndex(([start]) => start <= caret),
          );
    if (k < 0) return;
    const a = source.measure(...here[k]);
    const b = target.measure(...there[k]);
    const size = b.bottom - b.top;
    const hidden =
      size <= b.height ? b.top < 0 || b.bottom > b.height : b.bottom <= 0 || b.top >= b.height;
    if (!hidden) return;
    // Line it up with its source where it fits, else show its start.
    const edge = 16;
    const top = Math.max(edge, Math.min(a.top, b.height - size - edge));
    scripted.current[to] = performance.now() + 250;
    target.scrollBy(b.top - top);
  }
  // Sync once typing has paused for the time set in the settings. Text still being composed
  // by an input method is not final, so the wait starts over when the composition ends.
  function syncWhenIdle(lang: Lang) {
    clearTimeout(idle.current);
    if (!settings.idle) return;
    idle.current = window.setTimeout(() => {
      if (!composing.current) void sync(lang);
    }, settings.idle * 1000);
  }
  // A click, or Alt+Enter, opens the rewrite menu at that sentence. A dragged range is taken
  // as it is. Moving the caret with the keys only keeps the other pane alongside.
  function choose(lang: Lang, anchor: number, focus: number, menu: boolean) {
    follow(lang, anchor);
    if (!menu) return;
    const target = locate(current.current[lang], lang, anchor, focus);
    const pane = panes.current[lang];
    setSel(target);
    setMode(null);
    setAsked("");
    // The menu opens at the click, or at the start of a selected range.
    const from = target.prefers ? target.wordStart : anchor;
    const upTo = target.prefers === "word" ? target.wordEnd : Math.max(target.end, anchor);
    setSpot(pane ? pane.spot(from, upTo) : null);
  }
  // The folder may have been filled since: look each time the instruction form opens.
  const typing = mode === "instruct" || mode === "generate";
  useEffect(() => {
    if (!typing) return;
    const controller = new AbortController();
    requestMaterials(controller.signal).then(setMaterials, () => {});
    return () => controller.abort();
  }, [typing]);
  function closeMenu() {
    setSel(null);
    setMode(null);
    setAsked("");
  }
  function point(lang: Lang, offset: number | null) {
    const next = offset === null ? null : locate(current.current[lang], lang, offset, offset);
    setHover((now) =>
      now?.lang === next?.lang &&
      now?.start === next?.start &&
      now?.end === next?.end &&
      now?.wordStart === next?.wordStart &&
      now?.wordEnd === next?.wordEnd
        ? now
        : next,
    );
  }
  async function more() {
    const ask = request();
    if (!lang || !ask) return;
    const controller = new AbortController();
    moreRequest.current = controller;
    setMoreState("loading");
    try {
      const shown = { ...ask.extra, exclude: options.map((o) => o.text) };
      const result = await requestAI(
        ask.kind,
        lang,
        context,
        ask.text,
        settings,
        controller.signal,
        shown,
      );
      if (controller.signal.aborted) return;
      setOptions((prev) => [
        ...prev,
        ...result.options.filter((o) => !prev.some((p) => p.text === o.text)),
      ]);
      setMoreState("");
    } catch (err) {
      if (!controller.signal.aborted)
        setMoreState(err instanceof Error ? err.message : "候補を取得できませんでした。");
    }
  }
  function apply(option: Option) {
    if (!sel || !mode || current.current[sel.lang] !== context) return;
    const writes = mode === "generate";
    if (!writes && !selected) return;
    // New text goes in at the caret; a rewrite takes the place of the selection.
    const [from, to] = writes ? [at, at] : [start, end];
    const [lead, trail] = writes ? padding(context, at, sel.lang) : ["", ""];
    const replaced = context.slice(0, from) + lead + option.text + trail + context.slice(to);
    if (replaced.length > 32000) {
      setToast("候補を適用すると 32,000 文字を超えます。");
      return;
    }
    // The candidate is the assistant's writing: mark what it changed in this pane too.
    const written: Range[] = writes
      ? [[from + lead.length, from + lead.length + option.text.length]]
      : changedRanges(selected, option.text, sel.lang).map(([a, b]) => [start + a, start + b]);
    edit(sel.lang, replaced, "候補の適用前", written);
    void sync(sel.lang);
    setToast("候補を原稿に反映しました");
  }
  const conflict = draft.dirty.length > 1;
  const status = syncing
    ? "同期中"
    : conflict
      ? "同期方向を選択"
      : draft.dirty.length
        ? "未同期"
        : "同期済み";
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <h1 className="brand">
            <span className="brand-mark">
              <BookOpen size={24} strokeWidth={2} />
            </span>
            <span>SyncWrite</span>
          </h1>
          <span className="brand-divider" />
          <span className="app-description">論文執筆アシスタント</span>
          <nav className="top-actions">
            <button
              className="help-btn"
              aria-label="使い方"
              title="使い方"
              onClick={() => setDialog("help")}
            >
              <CircleHelp size={19} />
            </button>
            <span className="actions-divider" />
            <button className="settings-btn" onClick={() => setDialog("settings")}>
              <Settings2 size={16} />
              AI 設定
            </button>
          </nav>
        </div>
      </header>
      <main className="workspace">
        <section className="manuscript" aria-label="原稿エディター">
          <div className="document-bar">
            <div className="document-name">
              <span className="doc-symbol">
                <FileText size={19} />
              </span>
              {renaming ? (
                <input
                  className="title-input"
                  aria-label="原稿名"
                  autoFocus
                  maxLength={80}
                  value={draft.title}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => update({ ...current.current, title: e.target.value })}
                  onBlur={() => {
                    if (!current.current.title.trim())
                      update({ ...current.current, title: "無題の原稿" });
                    setRenaming(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
                  }}
                />
              ) : (
                <button
                  className="title-button"
                  title="原稿名を編集"
                  onClick={() => setRenaming(true)}
                >
                  <h2>{draft.title}</h2>
                  <Pencil size={13} />
                </button>
              )}
            </div>
            <div className="document-actions">
              <button
                className={"sync-status " + (draft.dirty.length ? "pending" : "")}
                aria-label={draft.dirty.length === 1 ? "今すぐ同期" : status}
                title={draft.dirty.length === 1 ? "今すぐ同期" : status}
                disabled={draft.dirty.length !== 1 || syncing}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void sync(draft.dirty[0])}
              >
                {syncing ? <LoaderCircle size={13} className="spin" /> : <span />}
                {status}
              </button>
              {([-1, 1] as const).map((direction) => (
                <button
                  key={direction}
                  className="outline-button step-button"
                  aria-label={direction < 0 ? "戻る" : "進む"}
                  title={
                    direction < 0
                      ? "ひとつ前の状態に戻る（翻訳は行いません）"
                      : "ひとつ先の状態に進む（翻訳は行いません）"
                  }
                  disabled={!history.current[direction < 0 ? "past" : "future"].length}
                  // Keep the focus in the manuscript: losing it would start a sync.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => travel(direction)}
                >
                  {direction < 0 ? <Undo2 size={15} /> : <Redo2 size={15} />}
                </button>
              ))}
              <button
                className="outline-button"
                aria-pressed={marking}
                aria-label="変更箇所をハイライト"
                title="AI が書き換えた箇所をハイライト"
                onClick={() => setMarking((on) => !on)}
              >
                <Highlighter size={15} />
                <span>変更箇所</span>
              </button>
              <button
                className="outline-button"
                aria-label="スナップショット"
                title="スナップショット"
                onClick={() => setDialog("history")}
              >
                <History size={15} />
                <span>履歴</span>
              </button>
              <button
                className="outline-button"
                aria-label="インポート・エクスポート"
                title="インポート・エクスポート"
                onClick={() => setDialog("files")}
              >
                <FolderOpen size={15} />
                <span>ファイル</span>
              </button>
            </div>
          </div>
          {outdated && (
            <div className="sync-note attention" role="alert">
              <span>
                別のタブでこの原稿が更新されました。上書きを防ぐため、このタブでの変更は保存していません。
              </span>
              <button onClick={reload}>
                <RefreshCw size={12} />
                最新の内容を読み込む
              </button>
              <button onClick={keepMine}>このタブの内容で保存する</button>
            </div>
          )}
          {(conflict || syncError) && (
            <div className="sync-note attention">
              {syncError && <span role="alert">{syncError}</span>}
              {conflict && <span>両側に編集があります。どちらの原稿から同期しますか？</span>}
              {draft.dirty.map((l) => (
                <button
                  key={l}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void sync(l, true)}
                >
                  <RefreshCw size={12} />
                  {conflict ? language(l) + "から同期" : "今すぐ同期"}
                </button>
              ))}
            </div>
          )}
          <div className="panes">
            {(["ja", "en"] as const).map((l) => (
              <Pane
                key={l}
                lang={l}
                text={draft[l]}
                ref={(handle) => {
                  panes.current[l] = handle;
                }}
                select={(a, b, menu) => choose(l, a, b, menu)}
                point={(offset) => point(l, offset)}
                hover={hover?.lang === l ? hover : null}
                insertAt={sel?.lang === l && mode === "generate" ? sel.at : null}
                change={(s, caret, pasted) => {
                  edit(l, s);
                  // Pasted text is complete as it is: translate it at once. Typed text waits
                  // for a pause.
                  if (pasted) void sync(l);
                  else syncWhenIdle(l);
                  // Measure once the new text is laid out.
                  requestAnimationFrame(() => follow(l, caret));
                }}
                scrolled={() => {
                  // The menu is placed in the window, so it cannot stay with scrolled text.
                  if (sel?.lang === l) closeMenu();
                  if (performance.now() > scripted.current[l]) follow(l);
                }}
                blur={(next) => {
                  // Moving into the rewrite menu is still the same visit.
                  fresh.current = !next?.closest(".assist-menu");
                  clearTimeout(idle.current);
                  void sync(l);
                }}
                compose={(active) => {
                  composing.current = active;
                  if (active) clearTimeout(idle.current);
                  else if (current.current.dirty.includes(l)) syncWhenIdle(l);
                }}
                selected={sel?.lang === l ? sel : null}
                changes={changes[l]}
                mode={mode}
                notify={setToast}
              />
            ))}
            <span className="bridge" aria-hidden="true">
              <ArrowLeftRight size={16} />
            </span>
          </div>
        </section>
        <footer className="workspace-foot">
          <button title="AI 設定を変更" onClick={() => setDialog("settings")}>
            <Cpu size={14} />
            {(settings.translation
              ? ([
                  ["書き換え", settings],
                  ["翻訳", settings.translation],
                ] as const)
              : ([["", settings]] as const)
            ).map(([role, ai]) => (
              <span key={role} className="ai-choice">
                {role && <span>{role}</span>}
                <b>{ai.provider === "codex" ? "Codex" : "Claude Code"}</b>
                <span>·</span>
                {ai.model || "既定モデル"}
              </span>
            ))}
            <ChevronDown size={12} />
          </button>
          <span>
            <CloudCheck size={15} />
            {outdated ? "保存を停止中" : saveError ? "端末への保存に失敗" : "この端末に保存済み"}
          </span>
        </footer>
      </main>
      {dialog === "settings" && (
        <Preferences
          value={settings}
          canTranslate={!!draft.ja.trim() && !draft.dirty.includes("en")}
          close={() => setDialog(null)}
          save={(s, regenerate) => {
            cancel();
            setSyncing(false);
            setSettings(s);
            setDialog(null);
            const d = current.current;
            if (regenerate && d.ja.trim() && !d.dirty.includes("en")) {
              remember("英文の再生成前");
              if (!d.dirty.length) checkpoint();
              update({
                ...d,
                dirty: ["ja"],
                // With no earlier pair to build on, every paragraph is translated anew in the
                // new style. That holds until a sync succeeds: also for a retry after a
                // failure, and after the page is loaded again.
                base: undefined,
                // Show what the regeneration changes.
                mark: { lang: "en", text: d.en },
              });
              void sync("ja", false, s);
            } else if ((syncing || syncError) && d.dirty.length === 1) {
              // Opening this dialog blurs the pane and starts a sync; redo it with the new settings.
              void sync(d.dirty[0], false, s);
            }
            setToast("AI 設定を保存しました");
          }}
        />
      )}
      {dialog === "history" && (
        <HistoryDialog
          items={snapshots}
          close={() => setDialog(null)}
          add={(label) => {
            remember(label, true);
            setToast("スナップショットを保存しました");
          }}
          restore={restore}
        />
      )}
      {dialog === "files" && (
        <FilesDialog
          value={project(draft, settings, snapshots)}
          replace={(p) => openProject(p)}
          undo={beforeImport ? () => openProject(beforeImport, true) : null}
          close={() => setDialog(null)}
          notify={setToast}
        />
      )}
      {dialog === "help" && (
        <Dialog title="SyncWrite の使い方" close={() => setDialog(null)}>
          <div className="dialog-body help-body">
            <h3>
              <ArrowLeftRight size={17} />
              日英を同期
            </h3>
            <p>
              どちらかのペインを編集すると反対側に翻訳されます。入力がしばらく止まったとき、入力欄の外をクリックしたとき、文章を貼り付けたときに翻訳を始めます。止まってから待つ秒数は「AI
              設定」で変えられます。変更した文だけを翻訳し、ほかの訳はそのまま保ちます。同期で変わった訳と、適用した書き換えの候補は、緑の文字と下線で示します。「変更箇所」で表示を切り替えられます。両側を続けて編集した場合は、同期元を選べます。
            </p>
            <h3>
              <Sparkles size={17} />
              表現を推敲
            </h3>
            <p>
              原稿にカーソルを載せると、文に背景色が付き、単語の文字色が変わります。クリックすると「一文の書き換え」「単語の書き換え」「指示して書き換え」「ここに文章を生成」のメニューが出て、選ぶと候補のリストを表示します。「指示して書き換え」では、「もっと簡潔に」のように書き換え方を文章で指示できます。「ここに文章を生成」では、クリックした位置に、指示した内容の文章を割り込ませます。この
              2 つでは、指示欄の「素材を参照する」にチェックを入れると、アプリを起動した場所の
              materials
              フォルダに置いた資料を読んで書きます。候補をクリックすると原稿に適用し、訳を更新します。「もっと候補を出す」で別の候補を追加でき、原稿名の右の「戻る」「進む」（メニュー左端の矢印も同じ）で、編集と訳をまとめて前後の状態に切り替えられます。このとき翻訳は行いません。範囲を自分で決めたいときは、ドラッグで選びます。キーボードでは
              Alt＋Enter でメニューを開けます。
            </p>
            <h3>
              <Zap size={17} />
              AI を接続
            </h3>
            <p>
              「AI 設定」でログイン済みの CLI を選択してください。書き換えに使う AI と、翻訳に使う
              AI は別々に選べます。初期原稿には、接続前にも試せる文・単語の候補を用意しています。
            </p>
            <h3>
              <Check size={17} />
              原稿を保存
            </h3>
            <p>
              原稿はこのブラウザに自動保存します。「履歴」で以前の日英の本文に戻せます。「ファイル」で原稿・設定・履歴を圧縮
              JSON として保存・復元できます。
            </p>
          </div>
        </Dialog>
      )}
      {sel && spot && (
        <AssistMenu
          spot={spot}
          lang={sel.lang}
          mode={mode}
          pick={(next) => {
            setMode(next);
            setAsked("");
          }}
          instruction={mode === "generate" ? typed.generate : typed.instruct}
          setInstruction={(text) =>
            setTyped({ ...typed, [mode === "generate" ? "generate" : "instruct"]: text })
          }
          materials={materials}
          reading={reading}
          setReading={setReading}
          ask={(text) => {
            setAsked(text);
            // The same instruction sent again asks again.
            retryAssist((n) => n + 1);
          }}
          asked={asked}
          hasSentence={sel.end > sel.start}
          hasWord={sel.wordEnd > sel.wordStart}
          options={options}
          state={assistState}
          moreState={moreState}
          canMore={options.length > 0 && options.length < maxOptions}
          retry={() => retryAssist((n) => n + 1)}
          more={() => void more()}
          apply={apply}
          undo={history.current.past.length ? () => travel(-1) : null}
          close={closeMenu}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
    </div>
  );
}
