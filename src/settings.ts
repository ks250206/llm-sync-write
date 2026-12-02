// "minimal" stays valid for settings saved with older Codex models; no current model offers it.
export const efforts = {
  codex: ["default", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"],
  claude: ["default", "low", "medium", "high", "xhigh", "max"],
};
// What one model accepts, shown in the settings so only valid combinations can be picked.
export type ModelChoice = {
  id: string;
  name: string;
  description: string;
  efforts: string[];
  defaultEffort: string;
  fast: boolean;
  note?: string;
};
// Claude Code has no command that lists its models, so this follows its documentation
// (model configuration and fast mode pages, read 2026-12-02). Each alias tracks the newest
// model of its family, which keeps the list valid across releases.
const claudeEfforts = ["low", "medium", "high", "xhigh", "max"];
export const claudeModels: ModelChoice[] = [
  {
    id: "opus",
    name: "Opus",
    description: "複雑な推論向けの最新 Opus。契約アカウントの既定モデルです。",
    efforts: claudeEfforts,
    defaultEffort: "medium",
    fast: true,
  },
  {
    id: "fable",
    name: "Fable",
    description: "最も難しく長い作業向けの最新 Fable。",
    efforts: claudeEfforts,
    defaultEffort: "medium",
    fast: true,
    note: "Fable の Fast は、Claude Code で Fable を使用中に /fast を一度有効にした場合だけ適用されます。",
  },
  {
    id: "sonnet",
    name: "Sonnet",
    description: "日常的な作業向けの最新 Sonnet。",
    efforts: claudeEfforts,
    defaultEffort: "medium",
    fast: false,
  },
  {
    id: "haiku",
    name: "Haiku",
    description: "単純な作業向けの高速・低コストな Haiku。",
    efforts: claudeEfforts,
    defaultEffort: "medium",
    fast: false,
  },
];
// Reads the catalog printed by `codex debug models` and keeps the models its picker lists.
export function codexModels(catalog: unknown): ModelChoice[] {
  const list = (catalog as { models?: unknown } | null)?.models;
  if (!Array.isArray(list)) return [];
  return list.flatMap((m) => {
    if (!m || m.visibility !== "list" || typeof m.slug !== "string" || !validModel(m.slug))
      return [];
    const levels: unknown[] = Array.isArray(m.supported_reasoning_levels)
      ? m.supported_reasoning_levels.map((l: { effort?: unknown } | null) => l?.effort)
      : [];
    const supported = efforts.codex.filter((e) => e !== "default" && levels.includes(e));
    const tiers: unknown[] = Array.isArray(m.service_tiers) ? m.service_tiers : [];
    return [
      {
        id: m.slug,
        name: typeof m.display_name === "string" ? m.display_name : m.slug,
        description: typeof m.description === "string" ? m.description : "",
        efforts: supported,
        defaultEffort: supported.includes(m.default_reasoning_level)
          ? m.default_reasoning_level
          : "",
        // The app requests Fast as service tier "priority".
        fast: tiers.some((t) => (t as { id?: unknown } | null)?.id === "priority"),
      },
    ];
  });
}
export const levels = ["とても平易", "平易", "標準", "やや高度", "高度"];
// Which CLI answers, and how: one choice for rewrites and, when set, another for translation.
export type Ai = {
  provider: "codex" | "claude";
  model: string;
  effort: string;
  speed: "standard" | "fast";
};
// The fields of `Ai` at the top are the AI for rewrites (sentence, word, by instruction).
// `translation` is the AI for syncing the two languages; null uses the same one.
export type Settings = Ai & {
  translation: Ai | null;
  dialect: "US" | "UK";
  complexity: number;
  instructions: string;
  timeout: number;
  idle: number;
};
export const defaults: Settings = {
  provider: "codex",
  model: "",
  effort: "default",
  speed: "standard",
  translation: null,
  dialect: "US",
  complexity: 2,
  instructions: "",
  timeout: 120,
  idle: 2,
};
// Seconds without typing before a sync starts; 0 leaves it to a blur or a paste.
export const idleMax = 60;
export const validIdle = (seconds: unknown) =>
  typeof seconds === "number" && seconds >= 0 && seconds <= idleMax;
// Seconds to wait for one CLI response.
export const timeoutRange = { min: 30, max: 3600 };
export const validTimeout = (seconds: unknown) =>
  Number.isInteger(seconds) &&
  (seconds as number) >= timeoutRange.min &&
  (seconds as number) <= timeoutRange.max;
export const validModel = (model: string) => /^(?:[A-Za-z0-9][A-Za-z0-9._:/-]{0,99})?$/.test(model);
export function validAi(value: unknown): value is Ai {
  if (!value || typeof value !== "object") return false;
  const a = value as Partial<Ai>;
  return (
    (a.provider === "codex" || a.provider === "claude") &&
    typeof a.effort === "string" &&
    efforts[a.provider].includes(a.effort) &&
    typeof a.model === "string" &&
    validModel(a.model) &&
    (a.speed === "standard" || a.speed === "fast")
  );
}
export const pickAi = ({ provider, model, effort, speed }: Ai): Ai => ({
  provider,
  model,
  effort,
  speed,
});
export function validSettings(value: unknown): value is Settings {
  if (!validAi(value)) return false;
  const s = value as Partial<Settings>;
  return (
    (s.translation === null || validAi(s.translation)) &&
    (s.dialect === "US" || s.dialect === "UK") &&
    typeof s.complexity === "number" &&
    Number.isInteger(s.complexity) &&
    s.complexity >= 1 &&
    s.complexity <= 5 &&
    typeof s.instructions === "string" &&
    s.instructions.length <= 3000 &&
    validTimeout(s.timeout) &&
    validIdle(s.idle)
  );
}
// Settings saved before a field existed take that field's default.
export function readSettings(value: unknown): Settings | null {
  if (!value || typeof value !== "object") return null;
  const s = { ...defaults, ...value };
  return validSettings(s) ? s : null;
}
export function defaultStyle(s: Settings) {
  return (
    s.dialect === defaults.dialect && s.complexity === defaults.complexity && !s.instructions.trim()
  );
}
