import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, LoaderCircle, Plus, Undo2, X } from "lucide-react";
import { type Lang, type Mode, type Option } from "./data";
import { type Spot } from "./Pane";

type Props = {
  // Where the clicked text sits in the window: the menu goes above it, the list below.
  spot: Spot;
  lang: Lang;
  mode: Mode | null;
  pick: (mode: Mode) => void;
  hasWord: boolean;
  options: Option[];
  // "", "loading", or an error message, for the first candidates and for further ones.
  state: string;
  moreState: string;
  canMore: boolean;
  retry: () => void;
  more: () => void;
  apply: (option: Option) => void;
  undo: (() => void) | null;
  close: () => void;
};
// The rewrite menu that opens at a clicked sentence, and the candidates it leads to.
export function AssistMenu(props: Props) {
  const { spot, lang, mode, pick, hasWord, options, state, moreState, canMore } = props;
  const { retry, more, apply, undo, close } = props;
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(spot.left);
  const [above, setAbove] = useState(false);
  const room = window.innerHeight - spot.bottom - 20;
  // Keep both boxes inside the window; the list goes above the menu when there is no room.
  useLayoutEffect(() => {
    const width = Math.max(menu.current?.offsetWidth ?? 0, list.current?.offsetWidth ?? 0);
    setLeft(Math.max(12, Math.min(spot.left - 24, window.innerWidth - width - 12)));
    setAbove(room < 200);
  }, [spot, mode, options.length, room]);
  const gap = 8;
  return (
    // Clicks here must not take the focus from the manuscript, which would start a sync.
    <div className="assist-menu" onMouseDown={(e) => e.preventDefault()}>
      <div
        ref={menu}
        className="assist-bar"
        role="toolbar"
        aria-label="表現アシスト"
        style={{ left, top: spot.top - gap }}
      >
        <button
          className="icon-button"
          aria-label="直前の書き換えを元に戻す"
          title="直前の書き換えを元に戻す"
          disabled={!undo}
          onClick={() => undo?.()}
        >
          <Undo2 size={16} />
        </button>
        <button aria-pressed={mode === "sentence"} onClick={() => pick("sentence")}>
          一文の書き換え
        </button>
        <button aria-pressed={mode === "word"} disabled={!hasWord} onClick={() => pick("word")}>
          単語の書き換え
        </button>
        <button className="icon-button" aria-label="閉じる" title="閉じる" onClick={close}>
          <X size={16} />
        </button>
      </div>
      {mode && (
        <div
          ref={list}
          className="assist-list"
          style={
            above
              ? { left, bottom: window.innerHeight - spot.top + gap + 46, maxHeight: spot.top - 80 }
              : { left, top: spot.bottom + gap, maxHeight: Math.min(room, 420) }
          }
        >
          {options.map((o, i) => (
            <button key={i} className="candidate" onClick={() => apply(o)} title="この候補を適用">
              <span className="candidate-top">
                <span className="candidate-label">{o.label}</span>
                <ArrowRight size={15} />
              </span>
              <span lang={lang}>{o.text}</span>
            </button>
          ))}
          {state === "loading" ? (
            <div role="status" className="assist-message">
              <LoaderCircle size={16} className="spin" />
              候補を生成中…
            </div>
          ) : state ? (
            <div className="assist-message" role="alert">
              {state}
              <button onClick={retry}>再試行</button>
            </div>
          ) : (
            <>
              {moreState && moreState !== "loading" && (
                <div className="assist-message" role="alert">
                  {moreState}
                </div>
              )}
              {canMore && (
                <button
                  className="outline-button more-button"
                  disabled={moreState === "loading"}
                  onClick={more}
                >
                  {moreState === "loading" ? (
                    <LoaderCircle size={14} className="spin" />
                  ) : (
                    <Plus size={14} />
                  )}
                  {moreState === "loading" ? "候補を生成中…" : "もっと候補を出す"}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
