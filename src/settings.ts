export const efforts = {
  codex: ["default", "minimal", "low", "medium", "high", "xhigh"],
  claude: ["default", "low", "medium", "high", "xhigh", "max"],
};
export const levels = ["とても平易", "平易", "標準", "やや高度", "高度"];
export type Settings = {
  provider: "codex" | "claude";
  model: string;
  effort: string;
  speed: "standard" | "fast";
  dialect: "US" | "UK";
  complexity: number;
  instructions: string;
  timeout: number;
};
export const defaults: Settings = {
  provider: "codex",
  model: "",
  effort: "default",
  speed: "standard",
  dialect: "US",
  complexity: 2,
  instructions: "",
  timeout: 120,
};
// Seconds to wait for one CLI response.
export const timeoutRange = { min: 30, max: 3600 };
export const validTimeout = (seconds: unknown) =>
  Number.isInteger(seconds) &&
  (seconds as number) >= timeoutRange.min &&
  (seconds as number) <= timeoutRange.max;
export const validModel = (model: string) => /^(?:[A-Za-z0-9][A-Za-z0-9._:/-]{0,99})?$/.test(model);
export function validSettings(value: unknown): value is Settings {
  if (!value || typeof value !== "object") return false;
  const s = value as Partial<Settings>;
  return (
    (s.provider === "codex" || s.provider === "claude") &&
    typeof s.effort === "string" &&
    efforts[s.provider].includes(s.effort) &&
    typeof s.model === "string" &&
    validModel(s.model) &&
    (s.speed === "standard" || s.speed === "fast") &&
    (s.dialect === "US" || s.dialect === "UK") &&
    typeof s.complexity === "number" &&
    Number.isInteger(s.complexity) &&
    s.complexity >= 1 &&
    s.complexity <= 5 &&
    typeof s.instructions === "string" &&
    s.instructions.length <= 3000 &&
    validTimeout(s.timeout)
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
