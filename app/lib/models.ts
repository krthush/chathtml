export type ModelKey = 'gpt-6-luna' | 'gpt-6.2-sol' | 'claude-fable-5-2';

export interface ModelOption {
  id: ModelKey;
  label: string;
  shortLabel: string;
  provider: 'openai' | 'anthropic';
  providerLabel: string;
  description: string;
}

export const DEFAULT_MODEL: ModelKey = 'gpt-6-luna';

export const MODEL_OPTIONS: readonly ModelOption[] = [
  {
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna',
    shortLabel: 'GPT-6 Luna',
    provider: 'openai',
    providerLabel: 'OpenAI',
    description: 'Fast, lightweight default',
  },
  {
    id: 'gpt-6.2-sol',
    label: 'GPT-6.2 Sol',
    shortLabel: 'GPT-6.2 Sol',
    provider: 'openai',
    providerLabel: 'OpenAI',
    description: 'Balanced reasoning & edits',
  },
  {
    id: 'claude-fable-5-2',
    label: 'Claude Fable 5.2',
    shortLabel: 'Fable 5.2',
    provider: 'anthropic',
    providerLabel: 'Anthropic',
    description: 'Frontier deep reasoning',
  },
] as const;

export function resolveModel(input: unknown): ModelOption {
  if (typeof input === 'string') {
    const match = MODEL_OPTIONS.find((m) => m.id === input);
    if (match) return match;
  }
  return MODEL_OPTIONS[0];
}
