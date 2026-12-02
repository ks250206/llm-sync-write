import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, LoaderCircle, Plus, Sparkles, Undo2, X } from "lucide-react";
import { type Lang, type Materials, type Option, type Rewrite } from "./data";
import { type Spot } from "./Pane";

type Props = {
  // Where the clicked text sits in the window: the menu goes above it, the list below.
  spot: Spot;
  lang: Lang;
  mode: Rewrite | null;
  pick: (mode: Rewrite) => void;
  // The instruction as typed, kept between sentences, and the one sent for this menu.
  instruction: string;
  setInstruction: (text: string) => void;
  ask: (instruction: string) => void;
  asked: string;
  // The folder of reference materials, once known, and whether to read it for this request.
  materials: Materials | null;
  reading: boolean;
  setReading: (on: boolean) => void;
  hasSentence: boolean;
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
  const { spot, lang, mode, pick, hasSentence, hasWord, options, state, moreState } = props;
  const { canMore, materials, reading, setReading } = props;
  const readable = !!materials?.count;
  const writes = mode === "generate";
  const { retry, more, apply, undo, close, instruction, setInstruction, ask, asked } = props;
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
  const send = () => instruction.trim() && ask(instruction.trim());
  const gap = 8;
  return (
    // Clicks here must not take the focus from the manuscript, which would start a sync.
    // The instruction field is the exception: it has to take the focus to be typed in.
    <div
      className="assist-menu"
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLTextAreaElement)) e.preventDefault();
      }}
    >
      <div
        ref={menu}
        className="assist-bar"
        role="toolbar"
        aria-label="表現アシスト"
        style={{ left, top: spot.top - gap }}
      >
        <button
          className="icon-button"
          aria-label="ひとつ前の状態に戻る"
          title="ひとつ前の状態に戻る（翻訳は行いません）"
          disabled={!undo}
          onClick={() => undo?.()}
        >
          <Undo2 size={16} />
        </button>
        <button
          aria-pressed={mode === "sentence"}
          disabled={!hasSentence}
          onClick={() => pick("sentence")}
        >
          一文の書き換え
        </button>
        <button aria-pressed={mode === "word"} disabled={!hasWord} onClick={() => pick("word")}>
          単語の書き換え
        </button>
        <button
          aria-pressed={mode === "instruct"}
          disabled={!hasSentence}
          onClick={() => pick("instruct")}
        >
          指示して書き換え
        </button>
        <button aria-pressed={writes} onClick={() => pick("generate")}>
          ここに文章を生成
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
          {(mode === "instruct" || writes) && (
            <form
              className="instruct-form"
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
            >
              <textarea
                autoFocus
                rows={2}
                maxLength={1000}
                // One field per kind of request: each keeps its own text.
                key={mode}
                aria-label={writes ? "生成する文章の指示" : "書き換えの指示"}
                placeholder={
                  writes
                    ? "例：この段落のまとめを 1 文で／次に実験方法の概要を書く"
                    : "例：もっと簡潔に／受動態にする／専門用語を減らす"
                }
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  // Enter sends, Shift+Enter breaks the line; not while converting kana.
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
              />
              <div className="instruct-actions">
                <label
                  className="check-row materials-row"
                  title={materials ? "素材フォルダ: " + materials.folder : undefined}
                >
                  <input
                    type="checkbox"
                    checked={reading && readable}
                    disabled={!readable}
                    onChange={(e) => setReading(e.target.checked)}
                  />
                  <span>
                    素材を参照する
                    <small>
                      {!materials
                        ? ""
                        : materials.count === null
                          ? "素材フォルダがありません: " + materials.folder
                          : materials.count === 0
                            ? "素材フォルダが空です: " + materials.folder
                            : materials.count.toLocaleString() + " ファイル・時間がかかります"}
                    </small>
                  </span>
                </label>
                <button
                  className="primary-button"
                  disabled={!instruction.trim() || state === "loading"}
                >
                  <Sparkles size={15} />
                  {writes
                    ? asked
                      ? "もう一度生成する"
                      : "生成する"
                    : asked
                      ? "もう一度書き換える"
                      : "書き換える"}
                </button>
              </div>
            </form>
          )}
          {options.map((o, i) => (
            <button
              key={i}
              className="candidate"
              onClick={() => apply(o)}
              title={writes ? "この文章をカーソル位置に挿入" : "この候補を適用"}
            >
              <span className="candidate-top">
                <span className="candidate-label">{o.label}</span>
                <ArrowRight size={15} />
              </span>
              <span lang={lang}>{o.text}</span>
              {!!o.sources?.length && (
                <span className="candidate-sources">根拠: {o.sources.join("、")}</span>
              )}
            </button>
          ))}
          {state === "loading" ? (
            <div role="status" className="assist-message">
              <LoaderCircle size={16} className="spin" />
              {reading && readable && (mode === "instruct" || writes)
                ? "素材を読んで生成中…"
                : "候補を生成中…"}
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
