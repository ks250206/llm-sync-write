import { useRef, useState } from "react";
import { Copy, Check, AlignLeft } from "lucide-react";
import { type Lang, type Mode, type Selection } from "./data";
import { type Range } from "./paragraphs";

// Cut the text wherever the selection or a change mark starts or ends.
function pieces(text: string, start: number, end: number, changes: Range[]) {
  const cuts = [...new Set([0, text.length, start, end, ...changes.flat()])]
    .filter((n) => n <= text.length)
    .sort((a, b) => a - b);
  let c = 0;
  return cuts.slice(1).map((to, i) => {
    const from = cuts[i];
    while (c < changes.length && changes[c][1] <= from) c++;
    return {
      text: text.slice(from, to),
      picked: from >= start && to <= end,
      changed: c < changes.length && changes[c][0] <= from,
    };
  });
}

type Props = {
  lang: Lang;
  text: string;
  select: (start: number, end: number) => void;
  change: (value: string) => void;
  blur: () => void;
  selected: Selection | null;
  changes: Range[];
  mode: Mode;
  notify: (message: string) => void;
};
export function Pane(props: Props) {
  const { lang, text, select, change, blur, selected, changes, mode, notify } = props;
  const ja = lang === "ja",
    title = ja ? "日本語" : "英語";
  const mirror = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const start = selected ? selected[mode === "word" ? "wordStart" : "start"] : 0;
  const end = selected ? selected[mode === "word" ? "wordEnd" : "end"] : 0;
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
          {pieces(text, start, end, changes).map((p, i) =>
            p.picked ? (
              <mark key={i} className={p.changed ? "changed" : undefined}>
                {p.text}
              </mark>
            ) : p.changed ? (
              <span key={i} className="changed">
                {p.text}
              </span>
            ) : (
              p.text
            ),
          )}
          {"\n"}
        </div>
        <textarea
          className="paper-text"
          value={text}
          aria-label={title + "の原稿"}
          placeholder={ja ? "日本語で原稿を入力…" : "Write your manuscript in English…"}
          spellCheck={false}
          maxLength={32000}
          onChange={(e) => change(e.target.value)}
          onBlur={blur}
          onClick={(e) => select(e.currentTarget.selectionStart, e.currentTarget.selectionEnd)}
          onKeyUp={(e) => {
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
              select(e.currentTarget.selectionStart, e.currentTarget.selectionEnd);
          }}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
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
