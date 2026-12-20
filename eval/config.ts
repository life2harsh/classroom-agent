export interface ProviderConfig {
  name: string;
  model: string;
  provider: "openai" | "gemini" | "ollama" | "openrouter";
  apiBase?: string;
  apiKeyEnv?: string;
  evaluationThreshold?: number;
}

export const defaultProviderConfig: ProviderConfig = {
  name: "default",
  model: "",
  provider: "openai",
};

export function loadProviderConfig(): ProviderConfig {
  const provider = (process.env.EVAL_PROVIDER ?? "openai") as ProviderConfig["provider"];
  const model = process.env.EVAL_MODEL ?? "";

  const apiKeyEnv = process.env.EVAL_API_KEY_ENV;
  const apiBase = process.env.EVAL_API_BASE;

  const thresholdStr = process.env.EVAL_THRESHOLD;
  const evaluationThreshold = thresholdStr ? Number(thresholdStr) : undefined;

  return {
    name: provider,
    model,
    provider,
    apiBase,
    apiKeyEnv,
    evaluationThreshold,
  };
}