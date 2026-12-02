// README screenshots: loads the built extension in a separate Chromium, runs the main flows in the
// English UI against the fixture pages and fictional sample data, and writes docs/screenshots/*.png.
// No real AI calls: a local mock answers. Usage: npm run build && npm run screenshots
import { test, expect, chromium, type Browser, type BrowserContext, type Page, type Worker } from '@playwright/test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sampleProfile } from '../tests/sample-profile';
import { mockAnthropic, serveFixtures } from '../e2e/servers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extPath = path.join(root, '.output', 'chrome-mv3');
const out = path.join(root, 'docs', 'screenshots');
mkdirSync(out, { recursive: true });

const PANEL = { width: 400, height: 860 };
const PAGE = { width: 1040, height: 860 };

let context: BrowserContext;
/** Separate browser for composing images, so the extension never sees a tab switch */
let composer: Browser;
let sw: Worker;
let extId: string;
let fixtures: Awaited<ReturnType<typeof serveFixtures>>;
let ai: Awaited<ReturnType<typeof mockAnthropic>>;
let essayAi: http.Server;
let essayUrl: string;

/** A mock that answers essay requests with a realistic draft (the e2e mock's draft is for assertions) */
function essayMock() {
  const server = http.createServer((req, res) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
    if (req.method === 'OPTIONS') return void res.writeHead(204, cors).end();
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      // Profile extraction after an upload: hand it to the regular mock
      if (String(JSON.parse(raw).system ?? '').startsWith('You extract')) {
        const r = await fetch(ai.url + req.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
        res.writeHead(r.status, { 'content-type': 'application/json', ...cors });
        return void res.end(await r.text());
      }
      const payload = {
        answer:
          'During my undergraduate studies in software engineering I became interested in how machine learning systems behave once they leave the lab. ' +
          'In my final-year project I built a campus navigation app with offline routing, and the hardest part was not the model but keeping it reliable on low-end phones with patchy data. ' +
          'At my internship at Northwind Analytics I monitored a demand-forecasting pipeline and saw how silent data drift degraded predictions for weeks before anyone noticed. ' +
          'These experiences point me toward research on robust and verifiable ML systems: detecting distribution shift, testing models like software, and making failures visible early. ' +
          '[add: why this programme] I hope to work with [add: faculty member] on these questions.',
        basis: 'Used your resume (final-year project, internship) and essay notes ("reliable machine learning systems").',
        missing: ['Why this programme', 'A faculty member whose work matches yours'],
      };
      res.writeHead(200, { 'content-type': 'application/json', ...cors });
      res.end(
        JSON.stringify({
          id: 'msg_shot',
          type: 'message',
          role: 'assistant',
          model: 'claude-opus-5-5',
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 10 },
        }),
      );
    });
  });
  return new Promise<string>((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))).then((url) => {
    essayAi = server;
    return url;
  });
}

test.beforeAll(async () => {
  fixtures = await serveFixtures(path.join(root, 'fixtures'));
  ai = await mockAnthropic();
  essayUrl = await essayMock();
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
  });
  composer = await chromium.launch({ channel: 'chromium' });
  sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extId = new URL(sw.url()).host;
});

test.afterAll(async () => {
  await context?.close();
  await composer?.close();
  fixtures?.close();
  ai?.close();
  essayAi?.close();
});

async function seed(settings: Record<string, unknown>, profile: unknown = sampleProfile) {
  await sw.evaluate(
    async ({ profile, settings }) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ profile, settings });
    },
    { profile, settings: { lang: 'en', ...settings } },
  );
}

/**
 * The fixture pages keep only the structure of the real forms, without the school's stylesheet.
 * For screenshots, give them a plain application-portal look (presentation only; fields are unchanged).
 */
const PORTAL_CSS = `
  html { background: #eef1f5; }
  body { font: 14px/1.5 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #1f2937;
         max-width: 820px; margin: 0 auto !important; padding: 24px 32px 48px !important; background: #fff;
         box-shadow: 0 0 0 1px #dde3ea; min-height: 100vh; box-sizing: border-box; }
  h1 { font-size: 22px; margin: 4px 0 16px; color: #0b2e59; } h2, h3 { font-size: 16px; color: #0b2e59; }
  label { font-weight: 600; } fieldset { border: 1px solid #e5e7eb; border-radius: 6px; padding: 8px 12px; margin: 10px 0; }
  input[type=text], input[type=email], input[type=tel], input[type=date], input:not([type]), select, textarea {
    font: inherit; padding: 5px 8px; border: 1px solid #c3cad3; border-radius: 4px; background: #fff; min-width: 220px; }
  ul { color: #4b5563; font-size: 13px; }
`;

async function openFormAndPanel(fixture: string): Promise<{ form: Page; panel: Page }> {
  const form = await context.newPage();
  await form.setViewportSize(PAGE);
  await form.goto(`${fixtures.url}/${fixture}`);
  await form.addStyleTag({ content: PORTAL_CSS });
  const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)?.id, form.url());
  const panel = await context.newPage();
  await panel.setViewportSize(PANEL);
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
  return { form, panel };
}

async function openPanel(): Promise<Page> {
  const panel = await context.newPage();
  await panel.setViewportSize(PANEL);
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  return panel;
}

/** Page on the left, side panel on the right, like Chrome with the side panel open */
async function sideBySide(form: Page, panel: Page, file: string) {
  const left = (await form.screenshot()).toString('base64');
  const right = (await panel.screenshot()).toString('base64');
  const page = await composer.newPage({ viewport: { width: PAGE.width + PANEL.width + 1, height: PAGE.height }, deviceScaleFactor: 2 });
  await page.setContent(
    `<body style="margin:0;display:flex;background:#cbd5e1;gap:1px">
       <img style="width:${PAGE.width}px;height:${PAGE.height}px" src="data:image/png;base64,${left}">
       <img style="width:${PANEL.width}px;height:${PANEL.height}px" src="data:image/png;base64,${right}">
     </body>`,
  );
  await page.screenshot({ path: path.join(out, file) });
  await page.close();
}

test('fill: real NUS page structure, scan, fill, highlights', async () => {
  await seed({ ruleOnly: true, credential: '' });
  const { form, panel } = await openFormAndPanel('nus-real-personal.html');
  await panel.getByRole('button', { name: 'Scan this page', exact: true }).click();
  await expect(panel.locator('li[data-testid^="row-"]').first()).toBeVisible();
  await sideBySide(form, panel, 'scan-preview.png');

  await panel.getByTestId('fill').click();
  await form.waitForSelector('[data-applyonce-state="filled"]');
  await form.waitForTimeout(500);
  await sideBySide(form, panel, 'filled.png');
});

test('profile: upload the sample zip, documents classified and extracted', async () => {
  await seed({ ruleOnly: false, authMode: 'bearer', baseUrl: ai.url, credential: 'test-token', model: 'claude-opus-5-5', effort: 'medium' }, {});
  const panel = await openPanel();
  await panel.getByRole('tab', { name: 'Profile' }).click();
  await panel.getByTestId('materials-input').setInputFiles(path.join(root, 'fixtures', 'sample-applicant-pack.zip'));
  await expect(panel.getByTestId('materials-list').locator('li')).toHaveCount(5);
  await expect(panel.locator('input[placeholder="Xiaoming"]')).toHaveValue('Yutong');
  await panel.evaluate(() => window.scrollTo(0, 0));
  await panel.screenshot({ path: path.join(out, 'documents.png') });
});

test('essay: draft from your own materials', async () => {
  await seed({ ruleOnly: false, authMode: 'bearer', baseUrl: essayUrl, credential: 'test-token', model: 'claude-opus-5-5', effort: 'medium' });
  const { form, panel } = await openFormAndPanel('basic.html');
  await panel.getByRole('tab', { name: 'Profile' }).click();
  await panel.getByTestId('materials-input').setInputFiles({
    name: 'resume.md',
    mimeType: 'text/markdown',
    buffer: readFileSync(path.join(root, 'fixtures', 'sample-applicant.md')),
  });
  await expect(panel.getByTestId('materials-list')).toContainText('resume.md');
  await panel.getByRole('tab', { name: 'Fill' }).click();
  await panel.getByRole('button', { name: 'Scan this page', exact: true }).click();
  const row = panel.locator('li[data-testid^="attention-"]').filter({ hasText: 'Describe your research interests' });
  await row.getByRole('button', { name: 'AI suggestion' }).click();
  await expect(row.getByLabel('AI draft')).toHaveValue(/campus navigation/);
  await row.scrollIntoViewIfNeeded();
  await panel.evaluate(() => window.scrollBy(0, -40));
  await form.locator('#sop').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await sideBySide(form, panel, 'essay-draft.png');
});
