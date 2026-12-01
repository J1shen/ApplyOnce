import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, MODEL_CHOICES, defaultModelFor, type AuthMode, type Settings } from '../../src/settings';
import { cacheStats, clearCache, loadSettings, saveSettings } from '../../src/storage';
import { TEST_TIMEOUT_MS, describeError, testConnection } from '../../src/llm/client';
import { Button, Card, Field, Input, Notice, Select, seconds, useElapsed, waited } from './ui';
import { tr, type Lang } from '../../src/i18n';
import { browser } from 'wxt/browser';
import { cleanSettings, diagnostics, settingsWarnings } from '../../src/settingsCheck';

const CUSTOM = '__custom__';

/** lang 由侧边栏统一管理:这里改语言马上生效并保存,保存其他设置时带上当前语言 */
export default function SettingsTab({ lang, onLangChange }: { lang: Lang; onLangChange: (l: Lang) => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red' | 'blue'; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  // 测试中显示已等待的秒数,让人知道没有卡死
  const elapsed = useElapsed(testing);
  const [stats, setStats] = useState({ hosts: 0, entries: 0 });

  useEffect(() => {
    loadSettings().then(setS);
    cacheStats().then(setStats);
  }, []);

  if (!s) return null;

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS({ ...s, [k]: v });
  const models = MODEL_CHOICES(s.authMode);
  const warnings = settingsWarnings(s);
  const pickMode = (m: AuthMode) => setS({ ...s, authMode: m, model: defaultModelFor(m, s.model) });
  const openai = s.authMode === 'openai';
  const isPreset = models.some((m) => m.id === s.model);

  /** 保存前修正常见的粘贴错误,返回修正后的设置和说明 */
  async function persist(): Promise<{ next: Settings; fixed: string }> {
    const { settings, fixes } = cleanSettings({ ...s!, lang });
    setS(settings);
    await saveSettings(settings);
    return { next: settings, fixed: fixes.join(' ') };
  }

  async function save() {
    const { fixed } = await persist();
    setMsg({ tone: 'green', text: `${tr('Settings saved.', '设置已保存。')}${fixed ? ' ' + fixed : ''}` });
  }

  async function test() {
    setTesting(true);
    setMsg(null);
    let fixed = '';
    try {
      const r = await persist();
      fixed = r.fixed;
      setMsg({ tone: 'green', text: `${await testConnection(r.next)}${fixed ? ' ' + fixed : ''}` });
    } catch (e) {
      setMsg({ tone: 'red', text: `${describeError(e)}${fixed ? ' ' + fixed : ''}` });
    } finally {
      setTesting(false);
    }
  }

  async function copyDiagnostics() {
    const text = await diagnostics({ ...s!, lang }, browser.runtime.getManifest().version);
    try {
      await navigator.clipboard.writeText(text);
      setMsg({ tone: 'blue', text: tr('Diagnostics copied (no key included). Paste them to whoever is helping you.', '诊断信息已复制(不含 key),贴给帮你看的人就行。') });
    } catch {
      setMsg({ tone: 'blue', text });
    }
  }

  return (
    <div className="space-y-3">
      <Card title={tr('Language', '语言')}>
        <Field label={tr('Interface language', '界面语言')}>
          <Select value={lang} onChange={(e) => onLangChange(e.target.value as Lang)}>
            <option value="en">English</option>
            <option value="zh">中文</option>
          </Select>
        </Field>
      </Card>

      <Card title={tr('AI API', 'AI 接口')}>
        <div className="space-y-3">
          <fieldset className="space-y-1">
            <legend className="mb-1 text-xs text-slate-500">{tr('API type', '接口类型')}</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="auth" checked={s.authMode === 'apiKey'} onChange={() => pickMode('apiKey')} />
              {tr('Anthropic API key', 'Anthropic 官方 API key')}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="auth" checked={s.authMode === 'bearer'} onChange={() => pickMode('bearer')} />
              {tr('Gateway token', '网关 token')}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="auth" checked={s.authMode === 'openai'} onChange={() => pickMode('openai')} />
              {tr('OpenAI API key (GPT)', 'OpenAI API key(GPT)')}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="auth" checked={s.authMode === 'manual'} onChange={() => pickMode('manual')} />
              {tr('No API key: copy & paste with Claude.ai or ChatGPT', '不用 API:复制粘贴到 Claude.ai 或 ChatGPT')}
            </label>
          </fieldset>

          {s.authMode === 'manual' && (
            <Notice>
              {tr(
                'Uses your own Claude or ChatGPT subscription. Whenever the AI is needed (filling your profile from files, drafting an answer, recognizing unusual fields), a dialog gives you a prompt to copy into a chat; you paste the reply back. Scanning a page uses the rules only; click "Ask Claude / ChatGPT" on the Fill tab for the rest. ApplyOnce never sees your account.',
                '用你自己的 Claude 或 ChatGPT 订阅。需要 AI 时(从资料提取档案、写问答、识别少见的字段),会弹出对话框给你一段提示,复制到对话里发送,再把回复贴回来。扫描页面时只用规则,剩下的字段在填表页点「让 Claude / ChatGPT 识别」。插件不碰你的账号。',
              )}
            </Notice>
          )}

          {s.authMode === 'bearer' && (
            <Notice>
              {tr(
                'When you call through a gateway compatible with the Anthropic API, put the gateway address in "API address" and the token it gave you in the box below (the same as the environment variables ',
                '通过兼容 Anthropic API 的网关调用时,把网关地址填进「接口地址」,网关发给你的 token 填进下面一栏(相当于环境变量 ',
              )}
              <code>ANTHROPIC_BASE_URL</code>
              {tr(' and ', ' 和 ')}
              <code>ANTHROPIC_AUTH_TOKEN</code>
              {tr(').', ')。')}
            </Notice>
          )}

          {s.authMode !== 'manual' && (
            <>
          <Field
            label={tr('API address', '接口地址')}
            hint={
              s.authMode === 'apiKey'
                ? tr('Leave empty when using an official key', '用官方 key 时留空即可')
                : openai
                  ? tr('Leave empty for the official OpenAI API', '用 OpenAI 官方接口时留空即可')
                  : tr('Gateway address, required', '网关地址,必填')
            }
          >
            <Input value={s.baseUrl} placeholder={openai ? 'https://api.openai.com/v1' : 'https://api.anthropic.com'} onChange={(e) => set('baseUrl', e.target.value)} />
          </Field>

          <Field label={s.authMode === 'apiKey' ? 'API key' : openai ? 'OpenAI API key' : 'Token'}>
            <div className="flex gap-1">
              <Input
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                value={s.credential}
                placeholder={s.authMode === 'apiKey' ? 'sk-ant-…' : openai ? 'sk-…' : tr('The token your gateway gave you', '网关发给你的 token')}
                onChange={(e) => set('credential', e.target.value)}
              />
              <Button onClick={() => setShowKey((v) => !v)}>{showKey ? tr('Hide', '隐藏') : tr('Show', '显示')}</Button>
            </div>
          </Field>

          <Field label={tr('Model', '模型')}>
            <Select value={isPreset ? s.model : CUSTOM} onChange={(e) => set('model', e.target.value === CUSTOM ? '' : e.target.value)}>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              <option value={CUSTOM}>{tr('Other (enter manually)', '其他(手动填写)')}</option>
            </Select>
          </Field>
          {!isPreset && (
            <Field label={tr('Model name', '模型名')} hint={tr('A model name your gateway supports, e.g. claude-sonnet-5-5', '网关支持的模型名,例如 claude-sonnet-5-5')}>
              <Input value={s.model} onChange={(e) => set('model', e.target.value)} />
            </Field>
          )}

          <Field
            label={tr('Effort', '思考程度')}
            hint={tr(
              'Higher is more accurate but slower and more expensive. "Medium" is usually enough for recognizing form fields.',
              '越高越准,但更慢、更贵。识别表单字段一般用「中」就够。',
            )}
          >
            <Select value={s.effort} onChange={(e) => set('effort', e.target.value as Settings['effort'])}>
              <option value="low">{tr('Low', '低')}</option>
              <option value="medium">{tr('Medium', '中')}</option>
              <option value="high">{tr('High', '高')}</option>
            </Select>
          </Field>
            </>
          )}

          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={s.ruleOnly} onChange={(e) => set('ruleOnly', e.target.checked)} />
            <span>
              {tr('Rules only', '仅规则模式')}
              <span className="block text-[11px] text-slate-500">
                {tr(
                  "Doesn't call the AI, so your data never leaves this computer. Still recognizes common fields such as name, email, address, school and scores.",
                  '不调用 AI,资料完全不出本机。能认出姓名、邮箱、地址、学校、成绩等常见字段。',
                )}
              </span>
            </span>
          </label>

          <div className="flex gap-2">
            <Button variant="primary" onClick={save}>
              {tr('Save', '保存')}
            </Button>
            {s.authMode !== 'manual' && (
              <Button onClick={test} disabled={testing || !s.credential.trim() || !s.model.trim()}>
                {testing ? `${tr('Testing…', '测试中…')}${seconds(elapsed)}` : tr('Save and test connection', '保存并测试连接')}
              </Button>
            )}
          </div>
          {warnings.length > 0 && (
            <Notice tone="yellow">
              <ul className="list-disc space-y-0.5 pl-4" data-testid="settings-warnings">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Notice>
          )}
          <button className="text-[11px] text-blue-600 hover:underline" onClick={copyDiagnostics}>
            {tr('Copy diagnostics (no key included)', '复制诊断信息(不含 key)')}
          </button>
        </div>
      </Card>

      {testing ? (
        <Notice tone="blue">
          {tr(`Testing the connection… waits at most ${TEST_TIMEOUT_MS / 1000} seconds.`, `正在测试连接…最多等 ${TEST_TIMEOUT_MS / 1000} 秒。`)}
          {waited(elapsed)}
        </Notice>
      ) : (
        msg && <Notice tone={msg.tone}>{msg.text}</Notice>
      )}

      <Card title={tr('Privacy', '隐私')}>
        <ul className="list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-slate-600 dark:text-slate-300">
          <li>
            {tr(
              "Your profile, settings and application tracker are stored only in this computer's browser. There is no server of ours.",
              '档案、设置、申请进度都只存在这台电脑的浏览器里,没有我们的服务器。',
            )}
          </li>
          <li>
            {tr(
              "With AI on, the descriptions of fields the rules can't recognize, and the filled-in items of your profile, are sent to the API address above. Importing a resume sends the whole PDF.",
              '开启 AI 时,规则认不出的字段描述,以及档案里有值的各项内容,会发送到上面填的接口地址。导入简历时会发送整份 PDF。',
            )}
          </li>
          <li>
            {tr(
              'The extension reads the current page only when you click "Scan this page", and never clicks any submit, save or payment button.',
              '插件只在你点「扫描本页」时读取当前页面,不会自动点任何提交、保存或付款按钮。',
            )}
          </li>
        </ul>
      </Card>

      <Card title={tr('Mapping memory', '映射记忆')}>
        <p className="text-[12px] text-slate-600 dark:text-slate-300">
          {tr(
            `AI results and your manual corrections are remembered per website, so the same page won't call the AI again. Currently remembering ${stats.entries} ${stats.entries === 1 ? 'field' : 'fields'} on ${stats.hosts} ${stats.hosts === 1 ? 'website' : 'websites'}.`,
            `AI 识别结果和你的手动修正会按网站记住,下次同一页面不再调用 AI。目前记住了 ${stats.hosts} 个网站的 ${stats.entries} 个字段。`,
          )}
        </p>
        <Button
          className="mt-2"
          variant="danger"
          onClick={async () => {
            await clearCache();
            setStats({ hosts: 0, entries: 0 });
            setMsg({ tone: 'green', text: tr('Mapping memory cleared.', '已清空映射记忆。') });
          }}
        >
          {tr('Clear mapping memory', '清空映射记忆')}
        </Button>
        <Button
          className="mt-2 ml-2"
          variant="ghost"
          onClick={() => {
            // 界面语言不算在内,保持当前选择
            setS({ ...DEFAULT_SETTINGS, lang });
            setMsg({ tone: 'blue', text: tr('Defaults restored. Click "Save" to apply.', '已恢复默认值,点「保存」生效。') });
          }}
        >
          {tr('Restore defaults', '恢复默认设置')}
        </Button>
      </Card>
    </div>
  );
}
