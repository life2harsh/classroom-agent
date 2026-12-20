export interface ModelConfig {
  name: string;
  provider: "openai" | "gemini" | "ollama" | "openrouter";
  apiBase?: string;
  apiKeyEnv?: string;
}

export interface ProviderResult {
  success: boolean;
  output: string;
  error?: string;
  latencyMs: number;
  tokensUsed?: number;
}

export abstract class ModelProvider {
  abstract config: ModelConfig;
  abstract generate(messages: Array<{role: string; content: string}>): Promise<ProviderResult>;

  async callWithTimeout<T>(fn: () => Promise<T>, ms: number): Promise<T | null> {
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout after ${ms}ms`)), ms)
    );
    return Promise.race([fn(), timeout]).catch(() => null);
  }

  abstract getEvaluationReport(): Promise<EvaluationReport | null>;
}

export interface EvaluationReport {
  model: string;
  provider: string;
  totalBriefs: number;
  passedBriefs: number;
  passRate: number;
  averageFixIterations: number;
  totalTimeMs: number;
  averageTimeMs: number;
  peakRAMMb: number;
  perBrief: PerBriefResult[];
}

export interface PerBriefResult {
  briefId: string;
  model: string;
  provider: string;
  compilationPass: boolean;
  executionPass: boolean;
  judgePass: boolean;
  fixIterations: number;
  totalTimeMs: number;
  peakRAMMb: number;
  status: "pass" | "fail" | "error";
  error?: string;
  outputSummary?: string;
}