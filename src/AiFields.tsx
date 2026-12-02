import { useState } from "react";
import { Check, Gauge, Terminal, Zap } from "lucide-react";
import { type Ai, type ModelChoice, claudeModels, efforts, validModel } from "./settings";

type Props = {
  value: Ai;
  set: (next: Ai) => void;
  // Whether to show what is wrong with the fields: after a save was refused.
  checked: boolean;
  // Codex reports its own models: null while loading, a message when it cannot.
  codex: ModelChoice[] | string | null;
};
// One choice of AI: the CLI, its model, and the effort and speed that model accepts.
export function AiFields({ value, set, checked, codex }: Props) {
  const [custom, setCustom] = useState(false);
  const claude = value.provider === "claude";
  const model = value.model.trim();
  const modelError = checked && !validModel(model);
  const loading = !claude && codex === null;
  const models = claude ? claudeModels : Array.isArray(codex) ? codex : [];
  const chosen = models.find((m) => m.id === model);
  // A model outside the list is typed by hand; any effort the provider accepts may then apply.
  const typed = !loading && (custom || (!!model && !chosen));
  const levelsOffered = chosen?.efforts ?? efforts[value.provider].filter((e) => e !== "default");
  const effortUnsupported = value.effort !== "default" && !levelsOffered.includes(value.effort);
  const fastUnsupported = !!chosen && !chosen.fast;
  function choose(id: string) {
    const next = models.find((m) => m.id === id);
    setCustom(id === "custom");
    set({
      ...value,
      model: next ? id : "",
      // Keep only what the new model accepts.
      effort:
        next && value.effort !== "default" && !next.efforts.includes(value.effort)
          ? "default"
          : value.effort,
      speed: next && !next.fast ? "standard" : value.speed,
    });
  }
  return (
    <>
      <fieldset>
        <legend>プロバイダー</legend>
        <div className="choices">
          {(["codex", "claude"] as const).map((p) => (
            <button
              type="button"
              key={p}
              aria-pressed={value.provider === p}
              onClick={() => {
                setCustom(false);
                set({ ...value, provider: p, model: "", effort: "default" });
              }}
            >
              <Terminal size={16} />
              {p === "codex" ? "Codex" : "Claude Code"}
              {p === value.provider && <Check size={15} />}
            </button>
          ))}
        </div>
      </fieldset>
      <p className="field-note">
        このアプリを起動した端末の {claude ? "Claude Code" : "Codex CLI"} ログインを使用します。
      </p>
      <label>
        モデル
        <select
          value={typed ? "custom" : model}
          disabled={loading}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">CLI の既定モデル</option>
          {loading && model && <option value={model}>{model}</option>}
          {models.map((m) => (
            <option value={m.id} key={m.id}>
              {m.name === m.id ? m.id : m.name + "（" + m.id + "）"}
            </option>
          ))}
          <option value="custom">その他（モデル名を入力）</option>
        </select>
      </label>
      {typed && (
        <label>
          モデル名
          <input
            value={value.model}
            maxLength={100}
            aria-invalid={modelError}
            onChange={(e) => set({ ...value, model: e.target.value })}
            placeholder="CLI に渡すモデル名"
          />
        </label>
      )}
      {modelError && (
        <p role="alert" className="file-error">
          モデル名は英数字で始め、英数字と . _ : / - だけで入力してください。
        </p>
      )}
      {loading ? (
        <p className="field-note">Codex CLI からモデル一覧を読み込み中…</p>
      ) : typeof codex === "string" && !claude ? (
        <p role="alert" className="file-error">
          {codex} モデル名は直接入力できます。
        </p>
      ) : chosen ? (
        <div className="model-facts">
          <p>{chosen.description}</p>
          <dl>
            <dt>推論レベル</dt>
            <dd>
              {chosen.efforts.join(" / ")}
              {chosen.defaultEffort && "（既定 " + chosen.defaultEffort + "）"}
            </dd>
            <dt>Fast</dt>
            <dd>{chosen.fast ? "対応" : "非対応"}</dd>
          </dl>
          {chosen.note && <p>{chosen.note}</p>}
        </div>
      ) : (
        <p className="field-note">
          {typed
            ? "一覧にないモデルです。推論レベルと Fast の対応は CLI の実行時に決まります。"
            : "CLI の既定モデルを使用します。モデルを選ぶと、選べる推論レベルと Fast の対応を表示します。"}
        </p>
      )}
      <label>
        推論レベル（effort）
        <select
          value={value.effort}
          aria-invalid={effortUnsupported}
          onChange={(e) => set({ ...value, effort: e.target.value })}
        >
          <option value="default">
            CLI の既定値{chosen?.defaultEffort && "（" + chosen.defaultEffort + "）"}
          </option>
          {levelsOffered.map((k) => (
            <option value={k} key={k}>
              {k}
            </option>
          ))}
          {effortUnsupported && <option value={value.effort}>{value.effort}（非対応）</option>}
        </select>
      </label>
      {effortUnsupported && (
        <p role="alert" className="file-error">
          {chosen ? chosen.name : "このプロバイダー"} は推論レベル {value.effort}{" "}
          に対応していません。別のレベルを選んでください。
        </p>
      )}
      <fieldset>
        <legend>処理速度</legend>
        <div className="choices">
          {(["standard", "fast"] as const).map((v) => (
            <button
              type="button"
              key={v}
              aria-pressed={value.speed === v}
              disabled={v === "fast" && fastUnsupported && value.speed !== "fast"}
              title={v === "fast" && fastUnsupported ? "このモデルは Fast に非対応です" : ""}
              onClick={() => set({ ...value, speed: v })}
            >
              {v === "fast" ? <Zap size={16} /> : <Gauge size={16} />}{" "}
              {v === "standard" ? "標準" : "Fast"}
            </button>
          ))}
        </div>
      </fieldset>
      {fastUnsupported && value.speed === "fast" && (
        <p role="alert" className="file-error">
          {chosen.name} は Fast に対応していません。標準を選んでください。
        </p>
      )}
    </>
  );
}
