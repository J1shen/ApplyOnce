import type { Settings } from './settings';
import { tr } from './i18n';

// 设置自检:保存时修正常见的粘贴错误,填的时候提示明显不对的组合;另外生成一份不含 key 的诊断信息,方便求助时贴给别人看。

/** 从 .env 或终端复制时常多带的东西:`export ANTHROPIC_AUTH_TOKEN=`、引号、空白 */
function stripEnvLine(v: string): { value: string; changed: boolean } {
  let out = v.trim();
  out = out.replace(/^export\s+/, '').replace(/^[A-Z][A-Z0-9_]*\s*=\s*/, '');
  out = out.replace(/^(['"])(.*)\1$/, '$2').trim();
  return { value: out, changed: out !== v };
}

const anthropicModes = (s: Settings) => s.authMode === 'apiKey' || s.authMode === 'bearer';

/** 保存前修正;返回修正后的设置和修了什么(给用户看) */
export function cleanSettings(s: Settings): { settings: Settings; fixes: string[] } {
  const fixes: string[] = [];
  const cred = stripEnvLine(s.credential);
  if (cred.changed && s.credential.trim() !== cred.value) {
    fixes.push(tr('Removed the extra "NAME=", quotes or spaces copied along with the key/token.', '去掉了 key/token 前后多复制的「变量名=」、引号或空格。'));
  }
  let base = stripEnvLine(s.baseUrl).value.replace(/\/+$/, '');
  // Anthropic SDK 自己会加 /v1/messages;OpenAI 这边自己会加 /responses
  const trimmed = anthropicModes(s) ? base.replace(/\/v1(\/messages)?$/, '') : s.authMode === 'openai' ? base.replace(/\/responses$/, '') : base;
  if (trimmed !== base) {
    fixes.push(tr('Removed the API path from the end of the address; ApplyOnce adds it itself.', '去掉了地址末尾的接口路径,插件会自己加。'));
    base = trimmed;
  }
  if (base !== s.baseUrl.trim() && !fixes.length) fixes.push(tr('Tidied up the API address.', '整理了接口地址的格式。'));
  return { settings: { ...s, credential: cred.value, baseUrl: base, model: s.model.trim() }, fixes };
}

/** 填的时候就能看出来的问题 */
export function settingsWarnings(s: Settings): string[] {
  if (s.authMode === 'manual' || s.ruleOnly) return [];
  const w: string[] = [];
  const key = stripEnvLine(s.credential).value;
  const base = stripEnvLine(s.baseUrl).value;
  if (!key) w.push(tr('No key or token entered yet.', '还没填 key 或 token。'));
  if (s.authMode === 'apiKey' && /^sk-/.test(key) && !/^sk-ant-/.test(key)) {
    w.push(tr('This looks like an OpenAI key. Choose "OpenAI API key (GPT)" instead.', '这像是 OpenAI 的 key,请改选「OpenAI API key(GPT)」。'));
  }
  if (s.authMode === 'openai' && /^sk-ant-/.test(key)) {
    w.push(tr('This looks like an Anthropic key. Choose "Anthropic API key" instead.', '这像是 Anthropic 的 key,请改选「Anthropic 官方 API key」。'));
  }
  if (s.authMode === 'bearer' && !base) w.push(tr('A gateway needs its address in "API address".', '用网关要在「接口地址」里填网关地址。'));
  if (base && !/^https?:\/\/[^\s/]+/.test(base)) w.push(tr('The API address should start with https://', '接口地址应该以 https:// 开头。'));
  if (s.authMode === 'openai' && /^claude-/.test(s.model)) w.push(tr('A Claude model name will not work with an OpenAI key.', 'OpenAI key 用不了 Claude 的模型名。'));
  if (anthropicModes(s) && /^(gpt-|o\d)/.test(s.model)) w.push(tr('A GPT model name will not work with an Anthropic key or gateway.', 'Anthropic key 或网关用不了 GPT 的模型名。'));
  if (s.authMode === 'apiKey' && s.model && !/^claude-/.test(s.model) && !/^(gpt-|o\d)/.test(s.model)) {
    w.push(tr('The official Anthropic API only has Claude models. For other models, use a gateway token.', 'Anthropic 官方接口只有 Claude 模型;用别的模型请选「网关 token」。'));
  }
  if (s.authMode === 'bearer' && s.model && !/^claude-/.test(s.model)) {
    w.push(
      tr(
        'This model reads text only: PDFs are converted to text on this computer, and images or scanned PDFs are skipped (you can extract those with copy & paste).',
        '这个模型只认文字:PDF 会在本机取出文字再发,图片和扫描件会跳过(可以用复制粘贴方式提取)。',
      ),
    );
  }
  return w;
}

/** key 的指纹:SHA-256 的前 10 位,能核对是不是同一个 key,又看不出 key 本身 */
export async function fingerprint(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 10);
}

/** 不含 key 的诊断信息:贴给别人帮忙看设置 */
export async function diagnostics(s: Settings, version: string): Promise<string> {
  const key = s.credential;
  const kind = /^sk-ant-/.test(key) ? 'sk-ant-…' : /^sk-/.test(key) ? 'sk-…' : key ? 'other' : 'empty';
  const info = {
    applyonce: version,
    authMode: s.authMode,
    baseUrl: s.baseUrl || '(empty)',
    model: s.model,
    effort: s.effort,
    ruleOnly: s.ruleOnly,
    lang: s.lang,
    credential: key
      ? {
          length: key.length,
          looksLike: kind,
          fingerprint: await fingerprint(key),
          hasSpaces: /\s/.test(key),
          hasQuotes: /['"]/.test(key),
          hasNamePrefix: /^[A-Z][A-Z0-9_]*=/.test(key),
        }
      : null,
    warnings: settingsWarnings(s),
  };
  return `ApplyOnce diagnostics (no key included)\n${JSON.stringify(info, null, 2)}`;
}
