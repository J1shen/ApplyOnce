import { tr, type Lang } from './i18n';

/**
 * apiKey:Anthropic 官方 key;bearer:兼容 Anthropic API 的网关 token;openai:OpenAI API key;
 * manual:不用 API,把提示复制到 Claude.ai / ChatGPT,再把回复贴回来
 */
export type AuthMode = 'apiKey' | 'bearer' | 'openai' | 'manual';
export type Effort = 'low' | 'medium' | 'high';

export interface Settings {
  /** 留空 = Anthropic 官方地址;填网关地址时走网关 */
  baseUrl: string;
  /** apiKey:官方 API key(x-api-key);bearer:网关发的 token(Authorization: Bearer) */
  authMode: AuthMode;
  credential: string;
  model: string;
  effort: Effort;
  /** 只用规则匹配,不调用 AI */
  ruleOnly: boolean;
  /** 界面语言 */
  lang: Lang;
}

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: '',
  authMode: 'apiKey',
  credential: '',
  model: 'claude-opus-5-5',
  effort: 'medium',
  ruleOnly: false,
  lang: 'en',
};

export const MODEL_CHOICES = (mode: AuthMode = 'apiKey') =>
  mode === 'openai'
    ? [
        { id: 'gpt-5', label: tr('GPT-5 (default)', 'GPT-5(默认)') },
        { id: 'gpt-5-mini', label: 'GPT-5 mini' },
      ]
    : [
        { id: 'claude-opus-5-5', label: tr('Claude Opus 5.5 (default)', 'Claude Opus 5.5(默认)') },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
        // 网关上的其他模型:按 model 参数转发,和 `claude --model deepseek-v4.1-flash` 一样
        ...(mode === 'bearer' ? [{ id: 'deepseek-v4.1-flash', label: tr('DeepSeek V4.1 Flash (via gateway; text only)', 'DeepSeek V4.1 Flash(走网关;只认文字)') }] : []),
      ];

/** 换了接口类型时,模型名换成对应那家的默认值(OpenAI 不认 claude-…,反之亦然) */
export function defaultModelFor(mode: AuthMode, current: string): string {
  const isClaude = /^claude-/.test(current);
  const isGpt = /^(gpt-|o\d)/.test(current);
  if (mode === 'openai') return isGpt ? current : 'gpt-5';
  if (mode === 'manual') return current;
  // 网关上可以用别家的模型(比如 deepseek),只把 GPT 换掉;官方 key 只有 Claude
  if (mode === 'bearer') return current && !isGpt ? current : DEFAULT_SETTINGS.model;
  return isClaude ? current : DEFAULT_SETTINGS.model;
}

/** 可以用 AI(直接调 API,或复制粘贴) */
export const llmEnabled = (s: Settings) => !s.ruleOnly && (s.authMode === 'manual' || (s.credential.trim() !== '' && s.model.trim() !== ''));
/** 复制粘贴方式:每次用 AI 都要用户来回贴一次,所以扫描时不自动调用 */
export const isManual = (s: Settings) => !s.ruleOnly && s.authMode === 'manual';

export function normalizeSettings(input: unknown): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(typeof input === 'object' && input ? input : {}) } as Settings;
  if (!['apiKey', 'bearer', 'openai', 'manual'].includes(s.authMode)) s.authMode = 'apiKey';
  if (!['low', 'medium', 'high'].includes(s.effort)) s.effort = 'medium';
  if (s.lang !== 'en' && s.lang !== 'zh') s.lang = 'en';
  return s;
}
