import { describe, expect, it } from 'vitest';
import { mapFields } from '../src/mapping/engine';
import { collectListedText, fillableKeys, scanDocument } from '../src/scanner/scan';
import { splitRank } from '../src/mapping/format';
import { sampleProfile } from './sample-profile';
import { byLabel, loadFixture, resultFor } from './helpers';
import type { Profile } from '../src/profile/schema';

// NUS GDA3 真实页面结构(fixtures/captures/,由 scripts/expand-captures.mjs 展开),只用规则,不调 AI。

async function mapPage(doc: Document, profile: Profile = sampleProfile) {
  const fields = scanDocument(doc);
  const out = await mapFields(fields, profile, { cache: {}, llm: null, listedText: collectListedText(doc), dayFirst: true });
  const res = (label: string, nth = 0) => resultFor(out.results, byLabel(fields, label, nth));
  const value = (label: string, nth = 0) => {
    const r = res(label, nth);
    return r.status === 'fill' ? r.displayValue : `<${r.status}>`;
  };
  return { fields, out, res, value };
}

/** 模拟 Slate 的条件显示:去掉 hidden 类和 disabled */
function reveal(doc: Document, questionId: string) {
  const q = doc.getElementById(questionId)!;
  q.classList.remove('hidden');
  q.querySelectorAll('select, input').forEach((el) => el.removeAttribute('disabled'));
}

describe('真实 NUS 个人信息页', async () => {
  const doc = loadFixture('nus-real-personal.html');
  const { fields, res, value } = await mapPage(doc);

  it('隐藏题、禁用题、只读的登录邮箱都不扫描', () => {
    expect(fields.some((f) => f.label.startsWith('HIDDEN'))).toBe(false);
    expect(fields.some((f) => f.label === 'Nationality' || f.label === 'NRIC' || /\(FIN\)|^Singapore Pass Type/.test(f.label))).toBe(false);
    expect(fields.some((f) => f.label === 'Primary/Login Email Address')).toBe(false);
  });

  it('姓名、出生日期、性别、种族', () => {
    expect(value('Salutation')).toBe('Mr.');
    expect(value('Family / Last Name')).toBe('Wang');
    expect(value('Legal / First Name')).toBe('Xiaoming');
    expect(value('Please state your full name as per your national ID document, e.g. NRIC for Singaporeans and Passport for Foreigners.')).toBe(
      'WANG Xiaoming',
    );
    expect(value('Date of Birth (Month)')).toBe('March');
    expect(value('Date of Birth (Day)')).toBe('15');
    expect(value('Date of Birth (Year)')).toBe('2002');
    expect(value('Gender')).toBe('Male');
    expect(value('Race')).toBe('Chinese');
    expect(value('LinkedIN URL')).toBe('https://www.linkedin.com/in/xiaoming-wang-example');
    expect(value('Country of Birth')).toBe('China');
  });

  it('护照号不填;备用邮箱、备用电话不拿主邮箱主电话凑', () => {
    expect(res('Passport Number').status).toBe('sensitive');
    expect(res('Alternate Personal Email Address').status).not.toBe('fill');
    expect(res('Alternate Contact Number').status).not.toBe('fill');
  });

  it('两个地址块:国家改成 China(覆盖默认的 Singapore),省份下拉等重新扫描', () => {
    for (const nth of [0, 1]) {
      expect(value('Country', nth)).toBe('China');
      expect(value('Street', nth)).toBe('Room 101, No. 1 Example Road');
      expect(value('City', nth)).toBe('Hangzhou');
      expect(value('Postal Code', nth)).toBe('310000');
      expect(res('Region', nth).retryable).toBe(true);
    }
    expect(byLabel(fields, 'Country').currentValue).toBe('SN');
  });

  it('手机号按页面要求的 +国家码-号码', () => {
    expect(value('Mobile Number')).toBe('+86-13800000000');
  });

  it('母语:档案写 "Chinese (Mandarin)",选项是 "Chinese"', () => {
    expect(value('What is your Native (First) Language?')).toBe('Chinese');
  });

  it('街道框带地址建议,但不提示点选;选项值是 FIPS 代码', () => {
    expect(byLabel(fields, 'Street').combobox).toBe(true);
    expect(res('Street').note).toBeUndefined();
    expect(res('Country').value).toBe('CH');
  });

  it('选了 Foreigner 后才出现的国籍题:再扫描能填,第二国籍不填', async () => {
    const d = loadFixture('nus-real-personal.html');
    const before = fillableKeys(d);
    reveal(d, 'q-nationality');
    reveal(d, 'q-dual');
    reveal(d, 'q-pass');
    const added = [...fillableKeys(d)].filter((k) => !before.has(k));
    expect(added).toHaveLength(3);
    const again = await mapPage(d);
    expect(again.value('Nationality')).toBe('China');
    expect(again.res('Dual Citizenship (Skip if not applicable)').status).not.toBe('fill');
  });
});

describe('真实 NUS 紧急联系人弹窗', async () => {
  const doc = loadFixture('nus-real-personal.html');
  doc.getElementById('nok-host')!.hidden = false;
  const { fields, out, value } = await mapPage(doc);
  const inDialog = (label: string) => fields.filter((f) => f.inDialog && f.label === label)[0];

  it('弹窗字段对到紧急联系人', () => {
    expect(inDialog('Family (Last) Name').section).toBe('Next of Kin Information');
    expect(value('Family (Last) Name')).toBe('Wang');
    expect(value('Given Name')).toBe('Jianguo');
    expect(value('Relationship')).toBe('Father');
    expect(value('Email Address')).toBe('jianguo.wang@example.com');
    expect(value('Phone Number')).toBe('+86-13912345678');
  });

  it('弹窗里的地址用本人地址,把握标低', () => {
    const city = resultFor(out.results, inDialog('City'));
    expect(city).toMatchObject({ status: 'fill', value: 'Hangzhou', confidence: 'low' });
  });
});

describe('真实 NUS 本科学历弹窗', async () => {
  const doc = loadFixture('nus-real-education.html');
  const { fields, out, res, value } = await mapPage(doc);

  it('对应档案里的本科学历', () => {
    expect(out.dialogPicks.education?.index).toBe(0);
    expect(byLabel(fields, 'UG University').section).toBe('Undergraduate (UG) Education Details › UG University/Institute Details');
  });

  it('学校名是搜索框:填入后提示从建议里点选', () => {
    expect(value('UG University')).toBe('Zhejiang University');
    expect(res('UG University').note).toMatch(/下拉建议里点选/);
  });

  it('"UG College" 是下属学院,不重复填学校名', () => {
    expect(res('UG College').status).not.toBe('fill');
  });

  it('学校所在地、学位类型和名称、专业', () => {
    expect(value('Country')).toBe('China');
    expect(value('City')).toBe('Hangzhou');
    expect(value('Degree Type')).toBe('Bachelor');
    expect(value('Degree Name')).toBe('Bachelor of Engineering');
    expect(value('Field / Major')).toBe('Computer Science');
  });

  it('"Degree Commitment / Format / Location" 不当成学位名称', () => {
    for (const l of ['Degree Commitment', 'Degree Format', 'Degree Location']) {
      expect(res(l).decision?.profilePath ?? '').not.toMatch(/degree$/);
    }
  });

  it('GPA 靠 Slate 字段标识识别("Marks Received" / "Full Marks"),说明文字在字段后面', () => {
    expect(value('Marks Received')).toBe('3.85');
    expect(value('Full Marks')).toBe('4.0');
    expect(byLabel(fields, 'Marks Received').help).toContain('CAP / GPA / Grade / Equivalent');
  });

  it('起止年月拆成月、年两个下拉', () => {
    expect(value('Programme Start (Month)')).toBe('September');
    expect(value('Programme Start (Year)')).toBe('2020');
    expect(value('Programme End (Month)')).toBe('June');
    expect(value('Programme End (Year)')).toBe('2024');
    expect(value('Degree Conferred Date (Year)')).toBe('2024');
  });

  it('排名 "5/120" 拆成名次和总人数', async () => {
    const p = structuredClone(sampleProfile);
    p.education[0].rank = '5/120';
    const withRank = await mapPage(loadFixture('nus-real-education.html'), p);
    expect(withRank.value('Cohort Ranking')).toBe('5');
    expect(withRank.value('Cohort Size')).toBe('120');
  });
});

describe('真实 NUS 推荐人弹窗', async () => {
  const doc = loadFixture('nus-real-referee.html');
  const { out, value } = await mapPage(doc);

  it('页面上已有 Li Wei,弹窗对应第 2 位推荐人', () => {
    expect(out.dialogPicks.recommenders).toMatchObject({ index: 1 });
  });

  it('选项写法和档案不同也能对上', () => {
    expect(value('Title')).toBe('Assoc. Prof.');
    expect(value('Relationship')).toBe('Course Lecturer / Tutor');
    expect(value('Years Known')).toBe('3 years');
  });

  it('姓名、职位、单位、邮箱', () => {
    expect(value('Family (Last) Name')).toBe('Zhang');
    expect(value('Given (First) Name')).toBe('Mei');
    expect(value('Designation')).toBe('Associate Professor');
    expect(value('Organisation')).toBe('Zhejiang University');
    expect(value('Email Address')).toBe('mei.zhang@example.edu');
  });
});

describe('排名拆分', () => {
  it.each([
    ['5/120', ['5', '120']],
    ['5 out of 120', ['5', '120']],
    ['Rank 3 of 45', ['3', '45']],
    ['#7', ['7', '']],
    ['Top 5%', ['', '']],
  ])('%s', (raw, expected) => {
    expect(splitRank(raw)).toEqual(expected);
  });
});
