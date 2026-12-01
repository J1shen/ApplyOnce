// 把 fixtures/resume.html 打印成 PDF,供"从简历导入"测试使用
import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(path.join(root, 'fixtures', 'resume.html')).href);
await page.pdf({ path: path.join(root, 'fixtures', 'resume.pdf'), format: 'A4' });
await browser.close();
console.log('wrote fixtures/resume.pdf');
