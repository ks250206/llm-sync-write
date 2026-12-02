import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Copy, Check, AlignLeft } from "lucide-react";
import { type Lang, type Rewrite, type Selection } from "./data";
import { type Range } from "./paragraphs";

export type Spot = { left: number; top: number; bottom: number };
export type PaneHandle = {
  // Where a stretch of text sits in the pane's view, in pixels from its top edge.
  measure: (start: number, end: number) => { top: number; bottom: number; height: number };
  // The same in the window: the left and top of its first line and the bottom of its last.
  spot: (start: number, end: number) => Spot;
  scrollBy: (pixels: number) => void;
};
// The text node and offset inside it for a position in the mirrored text.
function locate(root: Node, offset: number): [Node, number] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let last: Node = root;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (offset <= length) return [node, offset];
    offset -= length;
    last = node;
  }
  return [last, last.textContent?.length ?? 0];
}
function rangeOf(root: Node, start: number, end: number) {
  const range = document.createRange();
  range.setStart(...locate(root, start));
  range.setEnd(...locate(root, end));
  return range;
}

// Cut the text wherever a highlight starts or ends, and name what covers each piece:
// the chosen target, the sentence and word near the pointer or the click, and changes.
type Marks = { target: Range; near: Range[]; words: Range[]; changes: Range[]; caret: number };
function pieces(text: string, { target, near, words, changes, caret }: Marks) {
  const cuts = [...new Set([0, text.length, caret, ...target, ...[near, words, changes].flat(2)])]
    .filter((n) => n <= text.length)
    .sort((a, b) => a - b);
  const within = (from: number, to: number) => (r: Range) => from >= r[0] && to <= r[1];
  return cuts.slice(1).map((to, i) => {
    const from = cuts[i];
    const inside = within(from, to);
    const classes = [
      near.some(inside) && "near",
      words.some(inside) && "word",
      changes.some(inside) && "changed",
    ].filter(Boolean);
    return {
      from,
      text: text.slice(from, to),
      target: inside(target),
      className: classes.join(" "),
    };
  });
}
const spans = (s: Selection | null): [Range[], Range[]] =>
  // A long selected range is one stretch, with no word to single out.
  s ? [[[s.start, s.end]], s.prefers === "sentence" ? [] : [[s.wordStart, s.wordEnd]]] : [[], []];

type Props = {
  lang: Lang;
  text: string;
  // The caret moved, to `start`, or to a selection up to `end`. `menu` asks for the
  // rewrite menu: a click or Alt+Enter, not a move with the arrow keys.
  select: (start: number, end: number, menu: boolean) => void;
  // `pasted` tells a paste from typing.
  change: (value: string, caret: number, pasted: boolean) => void;
  // The pane lost the focus, to `next` when that is an element of the page.
  blur: (next: Element | null) => void;
  // An input method started or finished composing text (kana to kanji).
  compose: (active: boolean) => void;
  // The character under the pointer, or null when it is over no text.
  point: (offset: number | null) => void;
  hover: Selection | null;
  // Where new text is about to be written, shown as a bar; null for none.
  insertAt: number | null;
  selected: Selection | null;
  changes: Range[];
  scrolled: () => void;
  ref: Ref<PaneHandle>;
  mode: Rewrite | null;
  notify: (message: string) => void;
};
export function Pane(props: Props) {
  const { lang, text, select, change, blur, point, hover, selected, changes, scrolled } = props;
  const { compose, insertAt, mode, notify } = props;
  const ja = lang === "ja",
    title = ja ? "日本語" : "英語";
  const mirror = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const pointer = useRef<{ x: number; y: number; frame: number } | null>(null);
  // The mirror lays the text out exactly as the textarea does, so it can be measured.
  useImperativeHandle(props.ref, () => ({
    measure(from, to) {
      const box = mirror.current!;
      box.scrollTop = area.current!.scrollTop;
      const rect = rangeOf(box, from, to).getBoundingClientRect();
      const top = box.getBoundingClientRect().top;
      return { top: rect.top - top, bottom: rect.bottom - top, height: box.clientHeight };
    },
    spot(from, to) {
      const box = mirror.current!;
      box.scrollTop = area.current!.scrollTop;
      const line = (at: number) =>
        rangeOf(box, Math.min(at, Math.max(text.length - 1, 0)), Math.min(at + 1, text.length))
          .getClientRects()
          .item(0) ?? box.getBoundingClientRect();
      const first = line(from);
      return { left: first.left, top: first.top, bottom: line(Math.max(from, to - 1)).bottom };
    },
    scrollBy(pixels) {
      area.current!.scrollTop += pixels;
      mirror.current!.scrollTop = area.current!.scrollTop;
    },
  }));
  // The character at a point of the window. The textarea cannot tell, so the mirror under
  // it is hit-tested in its place for a moment.
  function offsetAt(x: number, y: number) {
    const box = mirror.current!;
    const top = area.current!;
    box.scrollTop = top.scrollTop;
    top.style.pointerEvents = "none";
    box.style.pointerEvents = "auto";
    const caret =
      "caretPositionFromPoint" in document
        ? document.caretPositionFromPoint(x, y)
        : // Safari
          (document as Document).caretRangeFromPoint?.(x, y);
    top.style.pointerEvents = box.style.pointerEvents = "";
    const node = caret && ("offsetNode" in caret ? caret.offsetNode : caret.startContainer);
    if (!caret || !node || node.nodeType !== Node.TEXT_NODE || !box.contains(node)) return null;
    let offset = "offsetNode" in caret ? caret.offset : caret.startOffset;
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && n !== node; n = walker.nextNode())
      offset += n.textContent?.length ?? 0;
    // The nearest caret position is given even far from any text: require a glyph there.
    for (const at of [offset - 1, offset]) {
      if (at < 0 || at >= text.length) continue;
      for (const r of rangeOf(box, at, at + 1).getClientRects())
        if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top && y <= r.bottom) return at;
    }
    return null;
  }
  const [copied, setCopied] = useState(false);
  const target: Range =
    selected && mode && mode !== "generate"
      ? mode === "word"
        ? [selected.wordStart, selected.wordEnd]
        : [selected.start, selected.end]
      : [0, 0];
  const [nearHover, wordHover] = spans(hover);
  const [nearPicked, wordPicked] = spans(selected);
  const marks = {
    target,
    near: [...nearHover, ...nearPicked],
    words: [...wordHover, ...wordPicked],
    changes,
    caret: insertAt ?? 0,
  };
  const bar = <span key="bar" className="insert-point" />;
  return (
    <section className="pane" aria-label={title + "ペイン"}>
      <header className="pane-head">
        <div className="flex items-center gap-3">
          <span className="language-code">{ja ? "JA" : "EN"}</span>
          <h3>{title}</h3>
          <span className="lang-en">{ja ? "Japanese" : "English"}</span>
        </div>
        <button
          disabled={!text}
          className="icon-button"
          title={title + "をコピー"}
          aria-label={title + "をコピー"}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              notify("コピーできませんでした。原稿を選択してコピーしてください。");
            }
          }}
        >
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </header>
      <div className={"writing-surface " + lang} lang={lang}>
        <div ref={mirror} className="paper-text mirror" aria-hidden="true">
          {pieces(text, marks).flatMap((p, i) => [
            p.from === insertAt && bar,
            p.target ? (
              <mark key={i} className={p.className || undefined}>
                {p.text}
              </mark>
            ) : p.className ? (
              <span key={i} className={p.className}>
                {p.text}
              </span>
            ) : (
              p.text
            ),
          ])}
          {insertAt !== null && insertAt >= text.length && bar}
          {"\n"}
        </div>
        <textarea
          ref={area}
          className="paper-text"
          value={text}
          aria-label={title + "の原稿"}
          placeholder={ja ? "日本語で原稿を入力…" : "Write your manuscript in English…"}
          spellCheck={false}
          maxLength={32000}
          onChange={(e) =>
            change(
              e.target.value,
              e.target.selectionStart,
              (e.nativeEvent as InputEvent).inputType === "insertFromPaste",
            )
          }
          onBlur={(e) => blur(e.relatedTarget)}
          onCompositionStart={() => compose(true)}
          onCompositionEnd={() => compose(false)}
          onClick={(e) =>
            select(e.currentTarget.selectionStart, e.currentTarget.selectionEnd, true)
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.altKey) {
              e.preventDefault();
              select(e.currentTarget.selectionStart, e.currentTarget.selectionEnd, true);
            }
          }}
          onKeyUp={(e) => {
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
              select(e.currentTarget.selectionStart, e.currentTarget.selectionEnd, false);
          }}
          onMouseMove={(e) => {
            // One hit test per frame, at the latest position.
            const { clientX: x, clientY: y } = e;
            if (pointer.current) return void Object.assign(pointer.current, { x, y });
            const frame = requestAnimationFrame(() => {
              const at = pointer.current;
              pointer.current = null;
              if (at && mirror.current) point(offsetAt(at.x, at.y));
            });
            pointer.current = { x, y, frame };
          }}
          onMouseLeave={() => {
            if (pointer.current) cancelAnimationFrame(pointer.current.frame);
            pointer.current = null;
            point(null);
          }}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
            scrolled();
          }}
        />
      </div>
      <footer className="pane-foot">
        <span>
          <AlignLeft size={13} />
          {ja ? "日本語原稿" : "英文原稿"}
        </span>
        <span>
          {ja
            ? Array.from(text.replace(/\s/g, "")).length.toLocaleString() + " 文字"
            : (text.match(/\S+/g)?.length ?? 0).toLocaleString() + " words"}
        </span>
      </footer>
    </section>
  );
}
