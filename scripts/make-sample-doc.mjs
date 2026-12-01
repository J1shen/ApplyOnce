// 生成一套虚构申请人资料,用来试「上传资料自动提取」:
//   fixtures/sample-applicant.pdf      简历式资料(由 sample-applicant.md 打印)
//   fixtures/sample-transcript.pdf     成绩单(GPA 和排名只在这里有)
//   fixtures/sample-recommendation-letter.pdf  推荐信(推荐人信息在信头、落款和正文里)
//   fixtures/sample-toefl-report.png   托福成绩截图(标明是样例,不是官方成绩单)
//   fixtures/sample-applicant-pack.zip 上面四个 + Markdown 原文,测试压缩包上传
// 用法:node scripts/make-sample-doc.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { zipSync } from 'fflate';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const md = readFileSync(path.join(root, 'fixtures', 'sample-applicant.md'), 'utf8');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

// 只认这份资料用到的几种写法:标题、无序/有序列表、段落(段内换行保留)
function toHtml(src) {
  const out = [];
  let list = null;
  let para = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const line of src.split('\n')) {
    const h = line.match(/^(#{1,3}) (.*)$/);
    const ul = line.match(/^- (.*)$/);
    const ol = line.match(/^\d+\. (.*)$/);
    if (h) {
      flushPara();
      closeList();
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    } else if (ul || ol) {
      flushPara();
      const tag = ul ? 'ul' : 'ol';
      if (list !== tag) {
        closeList();
        out.push(`<${tag}>`);
        list = tag;
      }
      out.push(`<li>${inline((ul ?? ol)[1])}</li>`);
    } else if (!line.trim()) {
      flushPara();
      closeList();
    } else {
      closeList();
      para.push(line);
    }
  }
  flushPara();
  closeList();
  return out.join('\n');
}

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { font: 10.5pt/1.45 -apple-system, "Helvetica Neue", "PingFang SC", sans-serif; color: #1f2937; margin: 0; }
  h1 { font-size: 20pt; margin: 0 0 4pt; }
  h2 { font-size: 12pt; margin: 14pt 0 4pt; padding-bottom: 2pt; border-bottom: 1px solid #cbd5e1; color: #0f3d6e; }
  p { margin: 4pt 0; }
  ul, ol { margin: 4pt 0; padding-left: 16pt; }
  li { margin: 1pt 0; }
</style></head><body>${toHtml(md)}</body></html>`;

// 托福成绩截图:通用样式,不用任何官方标志,醒目标明是样例
const toefl = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; font: 14px/1.4 -apple-system, "Helvetica Neue", sans-serif; color: #111827; background: #fff; }
  .card { width: 640px; padding: 24px 28px; border: 2px solid #334155; position: relative; }
  .stamp { position: absolute; right: 20px; top: 18px; color: #b91c1c; border: 2px solid #b91c1c; padding: 2px 8px; font-weight: 700; transform: rotate(-6deg); }
  h1 { font-size: 20px; margin: 0 0 2px; } .sub { color: #6b7280; margin-bottom: 14px; }
  table { border-collapse: collapse; width: 100%; margin-top: 10px; }
  td, th { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; } th { background: #f1f5f9; }
  .total { font-size: 18px; font-weight: 700; }
</style></head><body><div class="card">
  <div class="stamp">SAMPLE · NOT AN OFFICIAL SCORE REPORT</div>
  <h1>TOEFL iBT Score Summary</h1>
  <div class="sub">Fictional test data for ApplyOnce</div>
  <div>Name: <b>LIN, YUTONG</b></div>
  <div>Date of birth: 2001-07-22</div>
  <div>Registration number: 0000000012345678</div>
  <div>Test date: September 21, 2024</div>
  <table>
    <tr><th>Reading</th><th>Listening</th><th>Speaking</th><th>Writing</th><th>Total</th></tr>
    <tr><td>28</td><td>27</td><td>24</td><td>26</td><td class="total">105</td></tr>
  </table>
</div></body></html>`;

// 成绩单:GPA 和排名只在这里有(简历里没写),测试从成绩单补 GPA;课程名可以给文书用
const courses = [
  ['2019 Fall', 'Programming Fundamentals (C)', 4, 'A', 4.0],
  ['2019 Fall', 'Calculus I', 5, 'A-', 3.7],
  ['2020 Spring', 'Data Structures', 4, 'A', 4.0],
  ['2020 Spring', 'Linear Algebra', 3, 'B+', 3.3],
  ['2020 Fall', 'Probability and Statistics', 3, 'A-', 3.7],
  ['2020 Fall', 'Computer Organization', 4, 'B+', 3.3],
  ['2021 Spring', 'Database Systems', 4, 'A', 4.0],
  ['2021 Spring', 'Operating Systems', 4, 'A-', 3.7],
  ['2021 Fall', 'Distributed Systems', 3, 'A', 4.0],
  ['2021 Fall', 'Machine Learning', 3, 'A-', 3.7],
  ['2022 Fall', 'Big Data Processing', 3, 'A', 4.0],
  ['2023 Spring', 'Graduation Project: Learned Indexes for Time-Series Data', 8, 'A', 4.0],
];
const transcript = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { font: 10pt/1.4 -apple-system, "Helvetica Neue", "PingFang SC", sans-serif; color: #111827; margin: 0; }
  h1 { font-size: 16pt; margin: 0; } .sub { color: #6b7280; margin-bottom: 10pt; }
  .stamp { color: #b91c1c; border: 2px solid #b91c1c; display: inline-block; padding: 2px 8px; font-weight: 700; margin-bottom: 10pt; }
  table { border-collapse: collapse; width: 100%; } td, th { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; } th { background: #f1f5f9; }
  .sum { margin-top: 10pt; font-weight: 600; }
</style></head><body>
  <div class="stamp">SAMPLE · NOT AN OFFICIAL TRANSCRIPT</div>
  <h1>Academic Transcript</h1>
  <div class="sub">Sichuan University (fictional test data for ApplyOnce)</div>
  <div>Student: Lin Yutong (林雨桐) · Programme: Bachelor of Engineering in Software Engineering</div>
  <div>Admitted: September 2019 · Graduated: June 2023 · Degree classification: Honours</div>
  <table style="margin-top:8pt"><tr><th>Term</th><th>Course</th><th>Credits</th><th>Grade</th><th>Grade points</th></tr>
  ${courses.map((c) => `<tr><td>${c[0]}</td><td>${c[1]}</td><td>${c[2]}</td><td>${c[3]}</td><td>${c[4].toFixed(1)}</td></tr>`).join('')}
  </table>
  <div class="sum">Cumulative GPA: 3.78 / 4.00 (all courses, 158 credits) · Class rank: 12 of 180</div>
  <div>Only selected courses are listed in this sample.</div>
</body></html>`;

// 推荐信:推荐人的头衔、单位、邮箱、电话在信头和落款,认识多久、什么关系在正文里
const letter = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { font: 11pt/1.55 Georgia, "Times New Roman", serif; color: #111827; margin: 0; }
  .stamp { font: 700 9pt -apple-system, sans-serif; color: #b91c1c; border: 2px solid #b91c1c; display: inline-block; padding: 2px 8px; margin-bottom: 14pt; }
  .head { font: 10pt/1.4 -apple-system, sans-serif; color: #374151; border-bottom: 1px solid #cbd5e1; padding-bottom: 8pt; margin-bottom: 16pt; }
  p { margin: 0 0 10pt; }
</style></head><body>
  <div class="stamp">SAMPLE · FICTIONAL LETTER FOR TESTING</div>
  <div class="head"><b>College of Computer Science, Sichuan University</b><br>Database Systems Lab · Chengdu, China</div>
  <p>1 November 2026</p>
  <p>To the Admissions Committee,</p>
  <p>I am writing to recommend Ms. Lin Yutong for your graduate programme. I have known her for three years: first as the instructor of her Database Systems course in spring 2021, where she earned an A, and then as her research supervisor in the Database Systems Lab from March 2021 until she graduated in June 2023.</p>
  <p>In the lab she worked on learned index structures for time-series data. She built our benchmark suite largely on her own, found a flaw in how we were measuring tail latency, and co-authored a poster we presented at a data systems workshop in 2023. Among the roughly forty undergraduates I have supervised, I would place her in the top five.</p>
  <p>She is careful, honest about what she does not yet know, and quick to learn it. I recommend her without reservation.</p>
  <p>Sincerely,</p>
  <p>Zhou Ming<br>Professor, College of Computer Science<br>Sichuan University<br>zhou.ming@example.edu · +86 28 0000 0001</p>
</body></html>`;

const fx = (f) => path.join(root, 'fixtures', f);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html, { waitUntil: 'load' });
await page.pdf({ path: fx('sample-applicant.pdf'), format: 'A4', margin: { top: '16mm', bottom: '16mm', left: '18mm', right: '18mm' } });
await page.setContent(transcript, { waitUntil: 'load' });
await page.pdf({ path: fx('sample-transcript.pdf'), format: 'A4', margin: { top: '16mm', bottom: '16mm', left: '16mm', right: '16mm' } });
await page.setContent(letter, { waitUntil: 'load' });
await page.pdf({ path: fx('sample-recommendation-letter.pdf'), format: 'A4', margin: { top: '20mm', bottom: '20mm', left: '22mm', right: '22mm' } });
await page.setViewportSize({ width: 720, height: 400 });
await page.setContent(toefl, { waitUntil: 'load' });
await page.locator('.card').screenshot({ path: fx('sample-toefl-report.png') });
await browser.close();

// 压缩包里放一个子文件夹和 macOS 会自动加的垃圾文件,测试解压时会跳过它们
const zip = zipSync({
  'Lin Yutong materials/sample-applicant.pdf': readFileSync(fx('sample-applicant.pdf')),
  'Lin Yutong materials/transcript.pdf': readFileSync(fx('sample-transcript.pdf')),
  'Lin Yutong materials/recommendation letter - Prof Zhou.pdf': readFileSync(fx('sample-recommendation-letter.pdf')),
  'Lin Yutong materials/TOEFL score.png': readFileSync(fx('sample-toefl-report.png')),
  'Lin Yutong materials/notes.md': readFileSync(fx('sample-applicant.md')),
  '__MACOSX/Lin Yutong materials/._notes.md': new Uint8Array([0, 5, 22, 7]),
  'Lin Yutong materials/.DS_Store': new Uint8Array([0, 0, 0, 1]),
});
writeFileSync(fx('sample-applicant-pack.zip'), zip);
console.log('wrote fixtures/sample-applicant.pdf, sample-toefl-report.png, sample-applicant-pack.zip');
