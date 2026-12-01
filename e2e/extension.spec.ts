import { test, expect, chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sampleProfile } from '../tests/sample-profile';
import { mockAnthropic, serveFixtures } from './servers';

// 在独立的 Chromium 里加载打包好的插件,走一遍真实流程:扫描 → 预览 → 填入 → 高亮。
// 不碰你自己的 Chrome;AI 接口是本地的假服务,不联网也不花钱。

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extPath = path.join(root, '.output', 'chrome-mv3');
const shots = path.join(root, 'test-results', 'screens');

let context: BrowserContext;
let sw: Worker;
let extId: string;
let fixtures: Awaited<ReturnType<typeof serveFixtures>>;
let ai: Awaited<ReturnType<typeof mockAnthropic>>;

test.beforeAll(async () => {
  fixtures = await serveFixtures(path.join(root, 'fixtures'));
  ai = await mockAnthropic();
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: !process.env.HEADED,
    viewport: { width: 1000, height: 900 },
    args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
  });
  sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extId = new URL(sw.url()).host;
});

test.afterAll(async () => {
  await context?.close();
  fixtures?.close();
  ai?.close();
});

/** 写入设置和档案。下面的用例断言的是中文界面,所以默认 lang: 'zh';传 lang: undefined 表示设置里不带语言 */
async function seed(settings: Record<string, unknown>, profile: unknown = sampleProfile) {
  const withLang: Record<string, unknown> = { lang: 'zh', ...settings };
  if (withLang.lang === undefined) delete withLang.lang;
  await sw.evaluate(
    async ({ profile, settings }) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ profile, settings });
    },
    { profile, settings: withLang },
  );
}

const storedSettings = () => sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings as Record<string, unknown>);

async function openFormAndPanel(fixture: string): Promise<{ form: Page; panel: Page }> {
  const form = await context.newPage();
  await form.goto(`${fixtures.url}/${fixture}`);
  const tabId = await sw.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === url)?.id;
  }, form.url());
  expect(tabId).toBeTruthy();
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
  return { form, panel };
}

const rowByLabel = (panel: Page, label: string) =>
  panel.locator('li[data-testid^="row-"]').filter({ has: panel.getByRole('button', { name: label, exact: false }) });

test('标准表单:只用规则,扫描、填入、高亮,不提交', async () => {
  await seed({ ruleOnly: true, credential: '', model: 'claude-opus-5-5' });
  const { form, panel } = await openFormAndPanel('basic.html');

  await panel.getByRole('button', { name: '扫描本页' }).click();
  await expect(panel.getByText(/可以填的字段/)).toBeVisible();
  await expect(panel.getByText('未启用 AI')).toBeVisible();
  await expect(panel.getByText('Passport Number')).toBeVisible();
  await panel.screenshot({ path: path.join(shots, 'basic-preview.png'), fullPage: true });

  // 在预览里手动改一个值:只影响这一次填写
  await rowByLabel(panel, 'Phone Number').locator('input[type=text], input:not([type])').first().fill('+86 139 1111 2222');

  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/已填入 \d+ 项/)).toBeVisible();

  const val = (sel: string) => form.$eval(sel, (el) => (el as HTMLInputElement).value);
  expect(await val('#fn')).toBe('Xiaoming');
  expect(await val('#ln')).toBe('Wang');
  expect(await val('#phone')).toBe('+86 139 1111 2222');
  expect(await val('#dob')).toBe('2002-03-15');
  expect(await val('#cit')).toBe('CN');
  expect(await val('#i1')).toBe('Zhejiang University');
  expect(await val('#i2')).toBe('University of California, Berkeley');
  expect(await val('#d1')).toBe('BA');
  expect(await val('#s1')).toBe('09/2020');
  expect(await val('#tt')).toBe('108');
  expect(await val('#r1f')).toBe('Wei');
  expect(await form.$eval('input[name=gender][value=M]', (el) => (el as HTMLInputElement).checked)).toBe(true);
  // 敏感字段、文书、条款勾选都没动
  expect(await val('#passport')).toBe('');
  expect(await val('#sop')).toBe('');
  expect(await form.$eval('#certify', (el) => (el as HTMLInputElement).checked)).toBe(false);
  // 页面自己的脚本收到了 input/change 事件
  const state = JSON.parse((await form.textContent('#state')) || '{}');
  expect(state.first_name).toBe('Xiaoming');
  expect(state.citizenship).toBe('CN');
  // 高亮:已填绿框,护照红框
  expect(await form.getAttribute('#fn', 'data-applyonce-state')).toBe('filled');
  expect(await form.getAttribute('#passport', 'data-applyonce-state')).toBe('attention');
  // 没有提交
  expect(await form.textContent('#submitted')).toBe('');

  await form.bringToFront();
  await form.screenshot({ path: path.join(shots, 'basic-filled.png'), fullPage: true });
  await panel.screenshot({ path: path.join(shots, 'basic-after-fill.png'), fullPage: true });
  await form.close();
  await panel.close();
});

test('不规范表单:规则认不出的交给 AI,第二次扫描用记忆', async () => {
  await seed({ ruleOnly: false, authMode: 'bearer', baseUrl: ai.url, credential: 'test-token', model: 'claude-opus-5-5', effort: 'medium' });
  ai.requests.length = 0;
  const { form, panel } = await openFormAndPanel('messy.html');

  await panel.getByRole('button', { name: '扫描本页' }).click();
  await expect(panel.getByText(/可以填的字段/)).toBeVisible();

  // 只发了一次请求,只包含规则认不出的 4 个字段,用的是网关 token
  expect(ai.requests).toHaveLength(1);
  const req = ai.requests[0];
  expect(req.authorization).toBe('Bearer test-token');
  expect(req.apiKey).toBeUndefined();
  expect(req.body.model).toBe('claude-opus-5-5');
  expect(req.body.output_config?.effort).toBe('medium');
  expect(req.body.output_config?.format).toBeTruthy();
  expect(req.body.fallbacks).toBe('default');
  expect(req.beta).toContain('server-side-fallback-2026-07-01');
  expect(req.fields.map((f) => f.label).sort()).toEqual(
    ['Have you previously applied to this university?', 'Hometown', 'How did you hear about our program?', 'Reason for leaving'].sort(),
  );

  await expect(panel.getByText('AI 识别了 4 个')).toBeVisible();
  await expect(rowByLabel(panel, 'Hometown').getByText('AI')).toBeVisible();
  await panel.screenshot({ path: path.join(shots, 'messy-preview.png'), fullPage: true });

  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/已填入 \d+ 项/)).toBeVisible();
  const val = (name: string) => form.$eval(`[name="${name}"]`, (el) => (el as HTMLInputElement).value);
  expect(await val('q_9f1c2a')).toBe('Xiaoming');
  expect(await val('q_dob_txt')).toBe('03/15/2002');
  expect(await val('q_cit')).toBe('1002');
  expect(await val('bd_m')).toBe('March');
  expect(await val('bd_d')).toBe('15');
  expect(await val('bd_y')).toBe('2002');
  expect(await val('q_mobile')).toBe('+86 138 0000 0000');
  expect(await val('q_wechat')).toBe('wxm_2002');
  expect(await val('q_grad')).toBe('2024-06');
  expect(await val('q_hometown')).toBe('Hangzhou');
  expect(await val('q_hear')).toBe('');

  // 需要本人处理的项加入待办,并自动建好这所学校
  await panel.getByRole('button', { name: '加入待办' }).click();
  await expect(panel.getByText(/已把 1 项加入/)).toBeVisible();

  // 重新扫描:同一页面直接用记忆,不再请求 AI
  await panel.getByRole('button', { name: '重新扫描' }).click();
  await expect(rowByLabel(panel, 'Hometown').getByText('记忆')).toBeVisible();
  expect(ai.requests.length).toBe(2);
  expect(ai.requests[1].fields.map((f) => f.label).sort()).toEqual(
    ['Have you previously applied to this university?', 'Reason for leaving'].sort(),
  );

  await panel.getByRole('tab', { name: '进度' }).click();
  await expect(panel.getByText('Graduate Admissions Portal')).toBeVisible();
  await expect(panel.getByRole('listitem').getByText('How did you hear about our program?')).toBeVisible();
  await panel.screenshot({ path: path.join(shots, 'tracker.png'), fullPage: true });
  await form.close();
  await panel.close();
});

test('上传资料压缩包:自动解开、识别文件类型、提取到档案', async () => {
  await seed({ ruleOnly: false, authMode: 'bearer', baseUrl: ai.url, credential: 'test-token', model: 'claude-opus-5-5', effort: 'medium' }, {});
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.getByRole('tab', { name: '档案' }).click();

  // 空白模板能下载
  const [download] = await Promise.all([panel.waitForEvent('download'), panel.getByTestId('template-download').click()]);
  expect(download.suggestedFilename()).toBe('ApplyOnce-template.zip');
  const tpl = readFileSync(await download.path());
  expect(tpl.subarray(0, 2).toString()).toBe('PK');
  expect(tpl.includes(Buffer.from('ApplyOnce-template/profile.md'))).toBe(true);

  await panel.getByTestId('materials-input').setInputFiles(path.join(root, 'fixtures', 'sample-applicant-pack.zip'));
  await expect(panel.getByText(/已从 5 个文件提取:补了 \d+ 项/)).toBeVisible();
  const list = panel.getByTestId('materials-list');
  await expect(list.locator('li')).toHaveCount(5);
  await expect(list).not.toContainText('.DS_Store');
  await expect(list.locator('li').filter({ hasText: 'transcript.pdf' })).toContainText('成绩单');
  await expect(list.locator('li').filter({ hasText: 'TOEFL score.png' })).toContainText('考试成绩');
  await expect(list.locator('li').filter({ hasText: 'recommendation letter' })).toContainText('推荐信');
  // 推荐信一般是保密的,默认不拿来写问答
  await expect(panel.getByLabel('recommendation letter - Prof Zhou.pdf 写问答时用')).not.toBeChecked();
  // 考试成绩默认不随问答发送,成绩单发送
  await expect(panel.getByLabel('TOEFL score.png 写问答时用')).not.toBeChecked();
  await expect(panel.getByLabel('transcript.pdf 写问答时用')).toBeChecked();
  // 图片和 PDF 都发给了 AI
  const sent = ai.extractRequests.at(-1)!.content;
  expect(sent.filter((b) => b.type === 'image')).toHaveLength(1);
  expect(sent.filter((b) => b.type === 'document').map((b) => b.title)).toEqual(['sample-applicant.pdf', 'transcript.pdf', 'recommendation letter - Prof Zhou.pdf', 'notes.md']);

  await expect(panel.locator('input[placeholder="Xiaoming"]')).toHaveValue('Yutong');
  await panel.screenshot({ path: path.join(shots, 'materials-extracted.png'), fullPage: true });
  await panel.getByRole('button', { name: '保存档案' }).click();
  const saved = await sw.evaluate(async () => (await chrome.storage.local.get('profile')).profile as Record<string, any>);
  expect(saved.personal.passportName).toBe('LIN Yutong');
  expect(saved.education[0]).toMatchObject({ institution: 'Sichuan University', gpa: '3.78', rank: '12/180' });
  expect(saved.tests.toefl.total).toBe('105');
  expect(saved.recommenders[0].email).toBe('zhou.ming@example.edu');
  expect(saved.nextOfKin.relationship).toBe('Father');
  await panel.close();
});

test('复制粘贴方式:从资料提取档案,回复不合格时提示,合格后填进档案', async () => {
  await seed({ authMode: 'manual', ruleOnly: false }, {});
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.getByRole('tab', { name: '档案' }).click();
  const before = ai.extractRequests.length;

  await panel.getByTestId('materials-input').setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Lin Yutong\nReferee: Prof. Zhou Ming, zhou.ming@example.edu'),
  });
  const dialog = panel.getByRole('dialog', { name: '从 1 个文件提取档案' });
  await expect(dialog).toBeVisible();
  // 等回复期间按钮上显示已等的秒数
  await expect(panel.getByRole('button', { name: /^识别中… \d+ 秒$/ })).toBeVisible();
  // 文字资料直接在提示里,没有要另外附上的文件
  await expect(dialog.getByLabel('提示')).toHaveValue(/=== File: notes\.md ===\n# Lin Yutong/);
  await expect(dialog.getByText('发送前把这些文件也拖进对话里')).toHaveCount(0);
  await expect(dialog.getByRole('link', { name: /打开 Claude\.ai/ })).toHaveAttribute('href', 'https://claude.ai/new');
  await panel.screenshot({ path: path.join(shots, 'manual-dialog.png') });

  const reply = dialog.getByLabel('AI 回复');
  await reply.fill('抱歉,我没法处理。');
  await dialog.getByRole('button', { name: '用这个回复' }).click();
  await expect(dialog.getByText(/没有找到 JSON/)).toBeVisible();
  await reply.fill(
    '```json\n' +
      JSON.stringify({
        personal: { firstName: 'Yutong', lastName: 'Lin' },
        documents: [{ title: 'notes.md', type: 'other' }],
        recommenders: [{ salutation: 'Prof.', firstName: 'Ming', lastName: 'Zhou', email: 'zhou.ming@example.edu' }],
      }) +
      '\n```',
  );
  await dialog.getByRole('button', { name: '用这个回复' }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByText(/已从 1 个文件提取/)).toBeVisible();
  await expect(panel.locator('input[placeholder="Xiaoming"]')).toHaveValue('Yutong');
  // 没有调用 API
  expect(ai.extractRequests.length).toBe(before);
  await panel.close();
});

test('复制粘贴方式:扫描只用规则,点按钮再让 AI 识别剩下的字段;问答草稿也走复制粘贴', async () => {
  await seed({ authMode: 'manual', ruleOnly: false });
  const { form, panel } = await openFormAndPanel('messy.html');
  const apiCalls = ai.requests.length;

  await panel.getByRole('button', { name: '扫描本页' }).click();
  await expect(panel.getByText(/可以填的字段/)).toBeVisible();
  await panel.getByRole('button', { name: '让 Claude / ChatGPT 识别(复制粘贴)' }).click();
  const dialog = panel.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // 从提示里拿到字段编号,按 Hometown → 出生城市 回复
  const prompt = await dialog.getByLabel('提示').inputValue();
  const payload = JSON.parse(prompt.split('\n\n').find((p) => p.startsWith('{"fields"'))!);
  const mappings = (payload.fields as { id: string; label: string }[]).map((f) =>
    f.label === 'Hometown'
      ? { fieldId: f.id, action: 'fill', profilePath: 'personal.cityOfBirth', format: 'raw', optionValue: null, confidence: 'high', reason: '家乡即出生城市' }
      : { fieldId: f.id, action: 'skip', profilePath: null, format: null, optionValue: null, confidence: 'low', reason: '档案里没有' },
  );
  await dialog.getByLabel('AI 回复').fill(JSON.stringify({ mappings }));
  await dialog.getByRole('button', { name: '用这个回复' }).click();
  await expect(rowByLabel(panel, 'Hometown').getByRole('textbox')).toHaveValue(sampleProfile.personal.cityOfBirth);
  expect(ai.requests.length).toBe(apiCalls);
  await form.close();
  await panel.close();

  // 问答草稿
  const page2 = await openFormAndPanel('basic.html');
  await page2.panel.getByRole('button', { name: '扫描本页' }).click();
  const row = page2.panel.locator('li[data-testid^="attention-"]').filter({ hasText: 'Describe your research interests' });
  await row.getByRole('button', { name: 'AI 建议' }).click();
  const d2 = page2.panel.getByRole('dialog', { name: /起草:Describe your research interests/ });
  await d2.getByLabel('AI 回复').fill('{"answer":"I want to study reliable ML systems.","basis":"用了简历","missing":["为什么选这个项目"]}');
  await d2.getByRole('button', { name: '用这个回复' }).click();
  await expect(row.getByLabel('AI 草稿')).toHaveValue('I want to study reliable ML systems.');
  await expect(row.getByText('为什么选这个项目')).toBeVisible();
  // 取消也能正常退出
  await row.getByRole('button', { name: '重新起草' }).click();
  await page2.panel.getByRole('dialog').getByRole('button', { name: '取消' }).click();
  await expect(row.getByText('已取消')).toBeVisible();
  await page2.form.close();
  await page2.panel.close();
});

test('OpenAI API key:测试连接、识别字段都走 Responses API', async () => {
  await seed({ authMode: 'openai', baseUrl: `${ai.url}/v1`, credential: 'sk-test', model: 'gpt-5', effort: 'medium', ruleOnly: false });
  const settingsPage = await context.newPage();
  await settingsPage.setViewportSize({ width: 400, height: 900 });
  await settingsPage.goto(`chrome-extension://${extId}/sidepanel.html`);
  await settingsPage.getByRole('tab', { name: '设置' }).click();
  await expect(settingsPage.getByLabel('OpenAI API key(GPT)')).toBeChecked();
  await settingsPage.getByRole('button', { name: '保存并测试连接' }).click();
  await expect(settingsPage.getByText('连接成功,模型 gpt-5 回复:正常')).toBeVisible();
  await settingsPage.screenshot({ path: path.join(shots, 'settings-openai.png'), fullPage: true });
  await settingsPage.close();

  const { form, panel } = await openFormAndPanel('messy.html');
  await panel.getByRole('button', { name: '扫描本页' }).click();
  await expect(rowByLabel(panel, 'Hometown').getByRole('textbox')).toHaveValue(sampleProfile.personal.cityOfBirth);
  const sent = ai.openaiRequests.at(-1)!;
  expect(sent.authorization).toBe('Bearer sk-test');
  expect(sent.body.text.format).toMatchObject({ type: 'json_schema', strict: true });
  expect(sent.body.reasoning).toEqual({ effort: 'medium' });
  await form.close();
  await panel.close();
});

test('网关忙(429):测试连接马上报出网关原话,不会一直转圈', async () => {
  await seed({ authMode: 'bearer', baseUrl: ai.url, credential: 'busy-token', model: 'claude-opus-5-5', ruleOnly: false });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/sidepanel.html`);
  await page.getByRole('tab', { name: '设置' }).click();
  const t0 = Date.now();
  await page.getByRole('button', { name: '保存并测试连接' }).click();
  await expect(page.getByText(/网关忙\(429\).*接口原话:your session's Claude account is momentarily busy/)).toBeVisible();
  expect(Date.now() - t0).toBeLessThan(5000);
  await page.close();
});

test('慢网关:测试连接时提示和按钮都显示已等的秒数,最后显示连接成功', async () => {
  // 从 .env 整行复制过来的 token 和带 /v1 的地址:保存时自动修正
  await seed({ authMode: 'bearer', baseUrl: `ANTHROPIC_BASE_URL=${ai.url}/v1`, credential: 'ANTHROPIC_AUTH_TOKEN="slow-token"', model: 'claude-opus-5-5', ruleOnly: false });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/sidepanel.html`);
  await page.getByRole('tab', { name: '设置' }).click();
  await page.getByRole('button', { name: '保存并测试连接' }).click();
  await expect(page.getByText(/正在测试连接…最多等 60 秒。已等 [12] 秒。/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^测试中… [12] 秒$/ })).toBeVisible();
  await expect(page.getByText(/连接成功,模型 claude-opus-5-5 回复:正常.*去掉了 key\/token 前后多复制的/)).toBeVisible();
  await expect(page.getByText(/正在测试连接/)).toHaveCount(0);
  const stored = await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings as { credential: string; baseUrl: string });
  expect(stored).toMatchObject({ credential: 'slow-token', baseUrl: ai.url });
  // 选错类型时马上提示
  await page.getByLabel('Anthropic 官方 API key').check();
  await page.getByPlaceholder('sk-ant-…').fill('sk-proj-abc');
  await expect(page.getByTestId('settings-warnings')).toContainText('这像是 OpenAI 的 key');
  await page.close();
});

test('网关忙时上传资料:很快报错,点「改用复制粘贴」照样能提取', async () => {
  await seed({ authMode: 'bearer', baseUrl: ai.url, credential: 'busy-token', model: 'claude-opus-5-5', ruleOnly: false }, {});
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.getByRole('tab', { name: '档案' }).click();
  await panel.getByTestId('materials-input').setInputFiles({ name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Lin Yutong') });
  await expect(panel.getByText(/资料已保存,但提取失败:.*网关忙\(429\)/)).toBeVisible({ timeout: 15000 });

  await panel.getByRole('button', { name: '改用复制粘贴提取这些文件' }).click();
  const dialog = panel.getByRole('dialog', { name: '从 1 个文件提取档案' });
  await expect(dialog.getByLabel('提示')).toHaveValue(/# Lin Yutong/);
  await dialog.getByLabel('AI 回复').fill(JSON.stringify({ personal: { firstName: 'Yutong', lastName: 'Lin' }, documents: [{ title: 'notes.md', type: 'other' }] }));
  await dialog.getByRole('button', { name: '用这个回复' }).click();
  await expect(panel.getByText(/已从 1 个文件提取/)).toBeVisible();
  await expect(panel.locator('input[placeholder="Xiaoming"]')).toHaveValue('Yutong');
  // 设置没被改掉,下次还走网关
  const stored = await sw.evaluate(async () => ((await chrome.storage.local.get('settings')).settings as { authMode: string }).authMode);
  expect(stored).toBe('bearer');
  await panel.close();
});

test('网关上的 DeepSeek:PDF 在插件里取文字,图片跳过并给复制粘贴的退路', async () => {
  await seed({ authMode: 'bearer', baseUrl: ai.url, credential: 'test-token', model: 'deepseek-v4.1-flash', ruleOnly: false }, {});
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.getByRole('tab', { name: '档案' }).click();
  await panel.getByTestId('materials-input').setInputFiles(path.join(root, 'fixtures', 'sample-applicant-pack.zip'));
  await expect(panel.getByText(/已从 5 个文件提取.*deepseek-v4\.1-flash 看不了图片,跳过了:TOEFL score\.png/)).toBeVisible({ timeout: 30000 });
  await expect(panel.getByRole('button', { name: '改用复制粘贴提取这些文件' })).toBeVisible();
  // 发出去的是一整段文字:成绩单 PDF 的内容是插件在浏览器里取出来的
  const sent = ai.extractRequests.at(-1)!.content;
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toMatch(/=== File: transcript\.pdf ===[\s\S]*Cumulative GPA: 3\.78/);
  expect(sent[0].text).toContain('[Image file TOEFL score.png: you cannot see images; ignore it.]');
  await expect(panel.locator('input[placeholder="Xiaoming"]')).toHaveValue('Yutong');
  // 设置页能选这个模型,并提示只认文字
  await panel.getByRole('tab', { name: '设置' }).click();
  await expect(panel.getByRole('option', { name: /DeepSeek V4\.1 Flash/ })).toHaveCount(1);
  await expect(panel.getByTestId('settings-warnings')).toContainText('这个模型只认文字');
  await panel.close();
});

test('问答题:上传资料后 AI 起草,改完填入页面', async () => {
  await seed({ ruleOnly: false, authMode: 'bearer', baseUrl: ai.url, credential: 'test-token', model: 'claude-opus-5-5', effort: 'medium' });
  const { form, panel } = await openFormAndPanel('basic.html');

  // 档案页上传一份资料、写一条要点
  await panel.getByRole('tab', { name: '档案' }).click();
  await panel.getByTestId('materials-input').setInputFiles({
    name: 'projects.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Projects\n- Campus map app with offline routing'),
  });
  await expect(panel.getByTestId('materials-list')).toContainText('projects.md');
  const notes = panel.getByPlaceholder(/可以用中文写要点/);
  await notes.fill('想做可靠的机器学习系统');
  await notes.blur();
  await panel.screenshot({ path: path.join(shots, 'materials.png'), fullPage: true });

  // 填表页:文书题在「需要你处理」里,点 AI 建议
  await panel.getByRole('tab', { name: '填表' }).click();
  await panel.getByRole('button', { name: '扫描本页' }).click();
  const row = panel.locator('li[data-testid^="attention-"]').filter({ hasText: 'Describe your research interests' });
  await row.getByRole('button', { name: 'AI 建议' }).click();
  const draft = row.getByLabel('AI 草稿');
  await expect(draft).toHaveValue(/projects\.md/);
  await expect(row.getByText('为什么选这个项目')).toBeVisible();
  await panel.screenshot({ path: path.join(shots, 'suggestion.png'), fullPage: true });

  // 资料、档案、补充说明都发给了 AI,档案部分打了缓存标记
  const sent = ai.suggestRequests.at(-1)!.content;
  expect(sent.find((b) => b.type === 'document')?.title).toBe('projects.md');
  const bg = sent.find((b) => b.cache_control);
  expect(bg?.text).toContain('想做可靠的机器学习系统');
  expect(sent.at(-1)?.text).toContain('Describe your research interests');

  // 交互修改:先手动改一句,再点「待补」里的一项,补上信息让 AI 改写,并记进补充说明
  await draft.fill('My hand edit about the campus map app.');
  await row.getByRole('button', { name: '为什么选这个项目' }).click();
  const ask = row.getByLabel('改写要求');
  await expect(ask).toHaveValue('为什么选这个项目:');
  await ask.fill('为什么选这个项目:看中 NUS 的机器学习系统课程');
  await row.getByText(/补充的信息也记进/).click();
  await row.getByRole('button', { name: '改写', exact: true }).click();
  await expect(draft).toHaveValue('Revised (round 1): 为什么选这个项目:看中 NUS 的机器学习系统课程');
  await expect(row.getByTestId(/^version-/)).toHaveText('第 3/3 版');
  // 发给 AI 的是手动改过的那版
  const round1 = ai.suggestRequests.at(-1)!.messages;
  expect(round1).toHaveLength(3);
  expect(JSON.stringify(round1[1])).toContain('My hand edit about the campus map app.');

  // 快捷改写:带上前一轮的记录
  await row.getByRole('button', { name: '更简洁' }).click();
  await expect(draft).toHaveValue(/^Revised \(round 2\): Make it more concise/);
  await expect(row.getByText('更简洁', { exact: true }).last()).toBeVisible();
  await expect(row.getByTestId(/^version-/)).toHaveText('第 4/4 版');
  expect(ai.suggestRequests.at(-1)!.messages).toHaveLength(5);
  await panel.screenshot({ path: path.join(shots, 'suggestion-revised.png'), fullPage: true });

  // 回到上一版
  await row.getByRole('button', { name: '上一版' }).click();
  await expect(draft).toHaveValue('Revised (round 1): 为什么选这个项目:看中 NUS 的机器学习系统课程');

  // 输入框里补充的信息记进了补充说明,快捷按钮的要求没有
  const notesNow = await sw.evaluate(async () => ((await chrome.storage.local.get('materials')).materials as { notes: string }).notes);
  expect(notesNow).toContain('看中 NUS 的机器学习系统课程');
  expect(notesNow).not.toContain('concise');

  // 改掉占位符再填入:页面上是改过的文字,标黄框
  const edited = 'My interest in reliable machine learning comes from building an offline campus map app.';
  await draft.fill(edited);
  await row.getByRole('button', { name: '填入页面' }).click();
  await expect(row.getByRole('button', { name: '已填入,再填一次' })).toBeVisible();
  expect(await form.$eval('#sop', (el) => (el as HTMLTextAreaElement).value)).toBe(edited);
  expect(await form.getAttribute('#sop', 'data-applyonce-state')).toBe('low');
  expect(await form.textContent('#submitted')).toBe('');
  await form.close();
  await panel.close();
});

test('仿 NUS 个人信息页:新加坡字段、省份随国家变化后补填、紧急联系人弹窗', async () => {
  await seed({ ruleOnly: true, credential: '' });
  const { form, panel } = await openFormAndPanel('slate-nus-personal.html');
  const val = (sel: string) => form.$eval(sel, (el) => (el as HTMLInputElement).value);

  await panel.getByRole('button', { name: '扫描本页' }).click();
  await expect(panel.getByText(/可以填的字段/)).toBeVisible();
  await panel.screenshot({ path: path.join(shots, 'nus-personal-preview.png'), fullPage: true });
  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/已填入 \d+ 项/)).toBeVisible();
  // 省份下拉在国家填好之前还是新加坡的选项:提示再扫描一次
  await expect(panel.getByText(/请再点一次「重新扫描」补填/)).toBeVisible();

  expect(await val('#form_sal')).toBe('Mr');
  expect(await val('#form_last')).toBe('Wang');
  expect(await val('#form_first')).toBe('Xiaoming');
  expect(await val('#form_idname')).toBe('WANG Xiaoming');
  expect(await val('#form_dob_m')).toBe('03');
  expect(await val('#form_dob_d')).toBe('15');
  expect(await val('#form_dob_y')).toBe('2002');
  expect(await form.$eval('#form_g_2', (el) => (el as HTMLInputElement).checked)).toBe(true);
  expect(await val('#form_race')).toBe('Chinese');
  expect(await val('#form_cob')).toBe('CN');
  expect(await val('#form_nric')).toBe('');
  expect(await val('#form_ca_country')).toBe('CN');
  expect(await val('#form_ca_street')).toBe('Room 101, No. 1 Example Road');
  expect(await val('#form_ca_postal')).toBe('310000');
  expect(await val('#form_mobile')).toBe('+86-13800000000');
  expect(await val('#form_alt')).toBe('');
  expect(await val('#form_ca_region')).toBe('');

  // 国家选了 China 之后页面换成了中国省份,再扫描一次就能补上
  await panel.getByRole('button', { name: '重新扫描' }).click();
  await expect(rowByLabel(panel, 'Region')).toBeVisible();
  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/已填入 \d+ 项/)).toBeVisible();
  expect(await val('#form_ca_region')).toBe('Zhejiang');

  // 点 "Add Next-of-Kin" 打开弹窗,再扫描填写
  await form.click('#add_nok');
  await panel.getByRole('button', { name: '重新扫描' }).click();
  await expect(rowByLabel(panel, 'Given Name')).toBeVisible();
  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/已填入 \d+ 项/)).toBeVisible();
  expect(await val('#nok_last')).toBe('Wang');
  expect(await val('#nok_given')).toBe('Jianguo');
  expect(await val('#nok_rel')).toBe('Father');
  expect(await val('#nok_phone')).toBe('+86-13912345678');
  // 紧急联系人的城市用的是本人地址,把握低,默认不勾选
  expect(await val('#nok_city')).toBe('');

  await form.bringToFront();
  await form.screenshot({ path: path.join(shots, 'nus-personal-filled.png'), fullPage: true });
  await form.close();
  await panel.close();
});

test('仿 NUS 推荐人弹窗:自动对应还没添加的推荐人,可以手动切换,不点发送', async () => {
  await seed({ ruleOnly: true, credential: '' });
  const { form, panel } = await openFormAndPanel('slate-nus-referees.html');
  const val = (sel: string) => form.$eval(sel, (el) => (el as HTMLInputElement).value);

  await panel.getByRole('button', { name: '扫描本页' }).click();
  const picker = panel.getByLabel('弹窗对应的推荐人');
  await expect(picker).toHaveValue('1');
  await expect(panel.getByText(/页面上已有 1 条,已跳过/)).toBeVisible();
  await panel.screenshot({ path: path.join(shots, 'nus-referee-preview.png'), fullPage: true });

  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/已填入 \d+ 项/)).toBeVisible();
  expect(await val('#ref_title_sel')).toBe('Assoc Prof.');
  expect(await val('#ref_last')).toBe('Zhang');
  expect(await val('#ref_given')).toBe('Mei');
  expect(await val('#ref_desig')).toBe('Associate Professor');
  expect(await val('#ref_years')).toBe('3 years');
  expect(await val('#ref_email')).toBe('mei.zhang@example.edu');
  expect(await form.textContent('#sent')).toBe('');

  // 手动切到第 1 位推荐人
  await picker.selectOption('0');
  await expect(rowByLabel(panel, 'Family (Last) Name').getByRole('textbox')).toHaveValue('Li');
  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/已填入 \d+ 项/)).toBeVisible();
  expect(await val('#ref_last')).toBe('Li');
  expect(await val('#ref_years')).toBe('2 years');
  expect(await form.textContent('#sent')).toBe('');
  await form.close();
  await panel.close();
});

test('真实 NUS 个人信息页结构:填入、跳过护照号和备用邮箱、填完出现新题时提示重新扫描', async () => {
  await seed({ ruleOnly: true, credential: '' });
  const { form, panel } = await openFormAndPanel('nus-real-personal.html');
  const val = (sel: string) => form.$eval(sel, (el) => (el as HTMLInputElement).value);
  // 模拟 Slate 的条件显示:母语下拉一改,页面就显示一道原本隐藏的题(真实页面上是选 Foreigner 后出现 Nationality)
  await form.evaluate(() => {
    document.getElementById('form_g60')!.addEventListener('change', () => {
      const q = document.getElementById('q-nationality')!;
      q.classList.remove('hidden');
      q.querySelector('select')!.removeAttribute('disabled');
    });
  });

  await panel.getByRole('button', { name: '扫描本页' }).click();
  await expect(panel.getByText(/可以填的字段/)).toBeVisible();
  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/新出现了 1 个字段/)).toBeVisible();

  expect(await val('#form_g3')).toBe('Mr.');
  expect(await val('#form_g5')).toBe('Wang');
  expect(await val('#form_g8')).toBe('WANG Xiaoming');
  expect(await val('#form_g10_m')).toBe('03');
  expect(await val('#form_g10_y')).toBe('2002');
  expect(await form.$eval('#form_g11_2', (el) => (el as HTMLInputElement).checked)).toBe(true);
  expect(await val('#form_g17')).toBe('CH');
  expect(await val('#form_g24')).toBe('');
  expect(await val('#form_g34')).toBe('');
  expect(await val('#form_g40_country')).toBe('CH');
  expect(await val('#form_g40_street')).toBe('Room 101, No. 1 Example Road');
  expect(await val('#form_g45_city')).toBe('Hangzhou');
  expect(await val('#form_g50')).toBe('+86-13800000000');
  expect(await val('#form_g54')).toBe('');
  expect(await val('#form_g60')).toBe('CM');

  // 重新扫描后补上新出现的国籍题
  await panel.getByRole('button', { name: '重新扫描' }).click();
  await expect(rowByLabel(panel, 'Nationality')).toBeVisible();
  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/已填入 \d+ 项/)).toBeVisible();
  expect(await val('#form_g22')).toBe('CH');
  await form.close();
  await panel.close();
});

test('真实 NUS 本科学历弹窗结构:学校名搜索框提示点选,学位、专业、GPA、起止年月', async () => {
  await seed({ ruleOnly: true, credential: '' });
  const { form, panel } = await openFormAndPanel('nus-real-education.html');
  const val = (sel: string) => form.$eval(sel, (el) => (el as HTMLInputElement).value);
  const text = (sel: string) => form.$eval(sel, (el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent ?? '');

  await panel.getByRole('button', { name: '扫描本页' }).click();
  await expect(rowByLabel(panel, 'UG University').getByText(/下拉建议里点选/)).toBeVisible();
  await panel.screenshot({ path: path.join(shots, 'nus-real-education-preview.png'), fullPage: true });
  await panel.getByTestId('fill').click();
  await expect(panel.getByText(/已填入 \d+ 项.*有 1 个带搜索建议的输入框/)).toBeVisible();

  expect(await val('#form_u4')).toBe('Zhejiang University');
  expect(await val('#form_u6')).toBe('');
  expect(await text('#form_u9_country')).toBe('China');
  expect(await text('#form_u12')).toBe('Bachelor');
  expect(await text('#form_u13')).toBe('Bachelor of Engineering');
  expect(await text('#form_u26')).toBe('Computer Science');
  expect(await val('#form_u31')).toBe('3.85');
  expect(await val('#form_u37')).toBe('4.0');
  expect(await text('#form_u50_m')).toBe('September');
  expect(await text('#form_u50_y')).toBe('2020');
  expect(await text('#form_u51_y')).toBe('2024');
  // 搜索框填完是黄框(要你去点选建议),不是绿框
  expect(await form.getAttribute('#form_u4', 'data-applyonce-state')).toBe('low');
  expect(await form.getAttribute('#form_u31', 'data-applyonce-state')).toBe('filled');
  await form.close();
  await panel.close();
});

test('档案和设置页能保存,刷新后还在', async () => {
  await seed({});
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);

  await panel.getByRole('tab', { name: '档案' }).click();
  await expect(panel.locator('input[placeholder="Xiaoming"]')).toHaveValue('Xiaoming');
  await panel.locator('input[placeholder="Sam"]').fill('Sammy');
  await panel.getByRole('button', { name: '保存档案' }).click();
  await expect(panel.getByRole('button', { name: '已保存' })).toBeVisible();
  await panel.screenshot({ path: path.join(shots, 'profile.png'), fullPage: true });

  await panel.getByRole('tab', { name: '设置' }).click();
  await panel.getByText('网关 token', { exact: true }).click();
  await expect(panel.getByText(/ANTHROPIC_AUTH_TOKEN/)).toBeVisible();
  await panel.getByPlaceholder('https://api.anthropic.com').fill('https://gateway.example.test');
  await panel.getByRole('button', { name: '保存', exact: true }).click();
  await expect(panel.getByText('设置已保存。')).toBeVisible();
  await panel.screenshot({ path: path.join(shots, 'settings.png'), fullPage: true });

  await panel.reload();
  await panel.getByRole('tab', { name: '档案' }).click();
  await expect(panel.locator('input[placeholder="Sam"]')).toHaveValue('Sammy');
  const stored = await storedSettings();
  expect(stored).toMatchObject({ authMode: 'bearer', baseUrl: 'https://gateway.example.test', lang: 'zh' });
  await panel.close();
});

test('界面默认英文:点 EN / 中文 切换,记进设置,设置页也能改回来', async () => {
  await seed({ ruleOnly: true, credential: '', model: 'claude-opus-5-5', lang: undefined });
  expect(await storedSettings()).not.toHaveProperty('lang');
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);

  // 设置里没有语言:英文界面
  for (const name of ['Fill', 'Profile', 'Tracker', 'Settings']) await expect(panel.getByRole('tab', { name, exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Scan this page', exact: true })).toBeVisible();
  await expect(panel.locator('html')).toHaveAttribute('lang', 'en');
  await expect(panel.getByRole('button', { name: 'EN', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // 点「中文」:整个侧边栏换成中文,语言记进设置,其他设置不变
  await panel.getByRole('button', { name: '中文', exact: true }).click();
  await expect(panel.getByRole('tab', { name: '填表', exact: true })).toBeVisible();
  await expect(panel.getByRole('tab', { name: '档案', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: '扫描本页', exact: true })).toBeVisible();
  await expect(panel.getByRole('tab', { name: 'Fill', exact: true })).toHaveCount(0);
  await expect(panel.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect.poll(async () => (await storedSettings()).lang).toBe('zh');
  expect(await storedSettings()).toMatchObject({ ruleOnly: true, model: 'claude-opus-5-5', lang: 'zh' });

  // 刷新后还是中文
  await panel.reload();
  await expect(panel.getByRole('button', { name: '扫描本页', exact: true })).toBeVisible();

  // 设置页的语言下拉绑定同一个设置:改回英文
  await panel.getByRole('tab', { name: '设置', exact: true }).click();
  const select = panel.getByLabel('界面语言');
  await expect(select).toHaveValue('zh');
  await select.selectOption('en');
  await expect(panel.getByRole('tab', { name: 'Settings', exact: true })).toBeVisible();
  await expect(panel.getByText('Interface language')).toBeVisible();
  await expect.poll(async () => (await storedSettings()).lang).toBe('en');
  await panel.close();
});
