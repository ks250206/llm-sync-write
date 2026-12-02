import { useEffect, useRef, useState } from "react";
import { Check, Cpu, X, Zap, Gauge, Info, Terminal } from "lucide-react";
import { type Settings, efforts, levels, timeoutRange, validModel, validTimeout } from "./settings";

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
  const [tab, setTab] = useState<"writing" | "model">("writing");
  const [checked, setChecked] = useState(false);
  const claude = s.provider === "claude";
  const model = s.model.trim();
  const modelError = checked && !validModel(model);
  const timeoutError = checked && !validTimeout(s.timeout);
  return (
    <Dialog title="AI 設定" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          // These fields are unmounted on the other tab, so validate here, not in the browser.
          if (!validModel(model) || !validTimeout(s.timeout)) {
            setChecked(true);
            setTab("model");
            return;
          }
          save({ ...s, model }, translate && canTranslate);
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
            <button type="button" aria-pressed={tab === "model"} onClick={() => setTab("model")}>
              モデル・速度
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
        ) : (
          <div className="dialog-body">
            <fieldset>
              <legend>プロバイダー</legend>
              <div className="choices">
                {(["codex", "claude"] as const).map((p) => (
                  <button
                    type="button"
                    key={p}
                    aria-pressed={s.provider === p}
                    onClick={() => set({ ...s, provider: p, model: "", effort: "default" })}
                  >
                    <Terminal size={16} />
                    {p === "codex" ? "Codex" : "Claude Code"}
                    {p === s.provider && <Check size={15} />}
                  </button>
                ))}
              </div>
            </fieldset>
            <p className="field-note">
              このアプリを起動した端末の {claude ? "Claude Code" : "Codex CLI"}{" "}
              ログインを使用します。
            </p>
            <label>
              モデル
              <input
                value={s.model}
                maxLength={100}
                aria-invalid={modelError}
                onChange={(e) => set({ ...s, model: e.target.value })}
                placeholder="CLI の既定モデル"
                list="models"
              />
            </label>
            {modelError && (
              <p role="alert" className="file-error">
                モデル名は英数字で始め、英数字と . _ : / - だけで入力してください。
              </p>
            )}
            <datalist id="models">
              {(claude ? ["opus", "sonnet", "haiku"] : ["gpt-5.5", "gpt-5.4", "gpt-5.4-mini"]).map(
                (m) => (
                  <option key={m} value={m} />
                ),
              )}
            </datalist>
            <label>
              推論レベル（effort）
              <select value={s.effort} onChange={(e) => set({ ...s, effort: e.target.value })}>
                {efforts[s.provider].map((k) => (
                  <option value={k} key={k}>
                    {k === "default" ? "CLI の既定値" : k}
                  </option>
                ))}
              </select>
            </label>
            <fieldset>
              <legend>処理速度</legend>
              <div className="choices">
                {(["standard", "fast"] as const).map((v) => (
                  <button
                    type="button"
                    key={v}
                    aria-pressed={s.speed === v}
                    onClick={() => set({ ...s, speed: v })}
                  >
                    {v === "fast" ? <Zap size={16} /> : <Gauge size={16} />}{" "}
                    {v === "standard" ? "標準" : "Fast"}
                  </button>
                ))}
              </div>
            </fieldset>
            <label>
              応答の待ち時間（秒）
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
            <p className="field-note">
              <Info size={15} />{" "}
              {s.speed === "fast"
                ? "Fast は対応モデルで利用できます。利用枠や追加料金は契約に従います。"
                : "選択した CLI に、翻訳・提案に必要な原稿を送信します。"}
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
