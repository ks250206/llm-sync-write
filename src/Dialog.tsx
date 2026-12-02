import { useEffect, useRef, useState } from "react";
import { Check, Cpu, X, Info } from "lucide-react";
import { AiFields } from "./AiFields";
import { requestModels } from "./data";
import {
  type ModelChoice,
  type Settings,
  levels,
  idleMax,
  pickAi,
  timeoutRange,
  validIdle,
  validModel,
  validTimeout,
} from "./settings";

export function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <button className="icon-button" aria-label="閉じる" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function Preferences({
  value,
  save,
  close,
  canTranslate,
}: {
  canTranslate: boolean;
  value: Settings;
  save: (s: Settings, translate: boolean) => void;
  close: () => void;
}) {
  const [s, set] = useState(value);
  const [translate, setTranslate] = useState(false);
  const [tab, setTab] = useState<"writing" | "rewrite" | "translate">("writing");
  const [checked, setChecked] = useState(false);
  const model = s.model.trim();
  const translation = s.translation && { ...s.translation, model: s.translation.model.trim() };
  const timeoutError = checked && !validTimeout(s.timeout);
  // Kept as typed: 0 is a valid choice here, so an emptied field must not read as 0.
  const [idleText, setIdleText] = useState(String(value.idle));
  const idle = idleText.trim() ? Number(idleText) : NaN;
  const idleError = checked && !validIdle(idle);
  // Codex reports its own models; `null` while loading, a message when it cannot.
  const [codex, setCodex] = useState<ModelChoice[] | string | null>(null);
  const usesCodex = s.provider === "codex" || s.translation?.provider === "codex";
  useEffect(() => {
    if (!usesCodex || codex) return;
    const controller = new AbortController();
    requestModels(controller.signal).then(setCodex, (err) => {
      if (!controller.signal.aborted)
        setCodex(err instanceof Error ? err.message : "モデル一覧を取得できませんでした。");
    });
    return () => controller.abort();
  }, [usesCodex, codex]);
  return (
    <Dialog title="AI 設定" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          // These fields are unmounted on the other tab, so validate here, not in the browser.
          // Open the tab that holds what is wrong.
          const wrong = !validModel(model)
            ? "rewrite"
            : (translation && !validModel(translation.model)) ||
                !validTimeout(s.timeout) ||
                !validIdle(idle)
              ? "translate"
              : null;
          if (wrong) {
            setChecked(true);
            setTab(wrong);
            return;
          }
          save({ ...s, model, translation, idle }, translate && canTranslate);
        }}
      >
        <div className="pref-tabs">
          <div className="tabs">
            <button
              type="button"
              aria-pressed={tab === "writing"}
              onClick={() => setTab("writing")}
            >
              執筆スタイル
            </button>
            <button
              type="button"
              aria-pressed={tab === "rewrite"}
              onClick={() => setTab("rewrite")}
            >
              書き換えの AI
            </button>
            <button
              type="button"
              aria-pressed={tab === "translate"}
              onClick={() => setTab("translate")}
            >
              翻訳の AI
            </button>
          </div>
        </div>
        {tab === "writing" ? (
          <div className="dialog-body writing-prefs">
            <fieldset>
              <legend>英語の種類</legend>
              <div className="choices">
                {(["US", "UK"] as const).map((d) => (
                  <button
                    type="button"
                    key={d}
                    aria-pressed={s.dialect === d}
                    onClick={() => set({ ...s, dialect: d })}
                  >
                    {d === "US" ? "アメリカ英語" : "イギリス英語"}
                    {d === s.dialect && <Check size={14} />}
                  </button>
                ))}
              </div>
            </fieldset>
            <label>
              表現の難しさ{" "}
              <span className="level-value">
                {s.complexity} / 5 · {levels[s.complexity - 1]}
              </span>
              <input
                type="range"
                min="1"
                max="5"
                step="1"
                value={s.complexity}
                aria-label="表現の難しさ"
                aria-valuetext={levels[s.complexity - 1]}
                onChange={(e) => set({ ...s, complexity: Number(e.target.value) })}
              />
              <span className="range-ends">
                <span>平易な表現</span>
                <span>高度な表現</span>
              </span>
            </label>
            <div className="role-note">
              <b>論文執筆エージェント</b>
              <p>研究内容と必要な専門用語を保ち、装飾のない本文で翻訳・推敲します。</p>
            </div>
            <label>
              追加のカスタム指示
              <textarea
                rows={3}
                maxLength={3000}
                placeholder="例：能動態を優先し、測定手法の名称は原文のまま使う。"
                value={s.instructions}
                onChange={(e) => set({ ...s, instructions: e.target.value })}
              />
            </label>
            {canTranslate && (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={translate}
                  onChange={(e) => setTranslate(e.target.checked)}
                />
                保存時に日本語原稿から英文を再生成する
              </label>
            )}
            <p className="field-note">設定は次の翻訳・文の言い換え・単語候補に反映されます。</p>
          </div>
        ) : tab === "rewrite" ? (
          <div className="dialog-body">
            <p className="field-note">
              「一文の書き換え」「単語の書き換え」「指示して書き換え」に使う AI
              です。表現の質が効くので、賢いモデルが向いています。
            </p>
            <AiFields
              value={s}
              set={(ai) => set({ ...s, ...ai })}
              checked={checked}
              codex={codex}
            />
          </div>
        ) : (
          <div className="dialog-body">
            <p className="field-note">
              日本語と英語の同期（翻訳）に使う AI
              です。入力のたびに動くので、速いモデルが向いています。
            </p>
            <label className="check-row">
              <input
                type="checkbox"
                checked={!s.translation}
                onChange={(e) => set({ ...s, translation: e.target.checked ? null : pickAi(s) })}
              />
              書き換えと同じ AI を使う
            </label>
            {s.translation && (
              <AiFields
                value={s.translation}
                set={(ai) => set({ ...s, translation: ai })}
                checked={checked}
                codex={codex}
              />
            )}
            <label>
              応答の待ち時間（秒・書き換えと共通）
              <input
                type="number"
                inputMode="numeric"
                min={timeoutRange.min}
                max={timeoutRange.max}
                step={1}
                value={s.timeout || ""}
                aria-invalid={timeoutError}
                onChange={(e) => set({ ...s, timeout: Number(e.target.value) })}
              />
            </label>
            {timeoutError ? (
              <p role="alert" className="file-error">
                待ち時間は {timeoutRange.min}〜{timeoutRange.max.toLocaleString()}{" "}
                秒の整数で入力してください。
              </p>
            ) : (
              <p className="field-note">
                1 回の翻訳・提案を待つ上限です。長い原稿や高い推論レベルでは延ばしてください。
              </p>
            )}
            <label>
              入力が止まってから同期するまで（秒）
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={idleMax}
                step={0.5}
                value={idleText}
                aria-invalid={idleError}
                onChange={(e) => setIdleText(e.target.value)}
              />
            </label>
            {idleError ? (
              <p role="alert" className="file-error">
                0〜{idleMax} 秒の数値で入力してください。
              </p>
            ) : (
              <p className="field-note">
                入力がこの秒数止まると翻訳を始めます。0
                にすると、入力欄の外をクリックしたときと貼り付けたときだけ同期します。
              </p>
            )}
            <p className="field-note">
              <Info size={15} />
              選択した CLI に、翻訳・提案に必要な原稿を送信します。Fast
              は対応モデルで利用でき、利用枠や追加料金は契約に従います。
            </p>
          </div>
        )}
        <div className="dialog-foot">
          <button type="button" className="outline-button" onClick={close}>
            キャンセル
          </button>
          <button className="primary-button">
            <Cpu size={16} />
            設定を保存
          </button>
        </div>
      </form>
    </Dialog>
  );
}
