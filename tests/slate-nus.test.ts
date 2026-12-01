import { describe, expect, it } from 'vitest';
import { mapFields, type LlmMapper } from '../src/mapping/engine';
import { collectListedText, scanDocument } from '../src/scanner/scan';
import { pickDialogEntry, withIndex, listRootOf } from '../src/mapping/lists';
import { formatPhoneIntl, dayFirstForHost } from '../src/mapping/format';
import { isSensitive } from '../src/mapping/heuristics';
import { sampleProfile } from './sample-profile';
import { byLabel, loadFixture, resultFor } from './helpers';

// 仿 NUS(GDA3,Slate)页面的测试。字段名来自 NUS 公开的申请指南截图。

async function mapPage(doc: Document, llm: LlmMapper | null = null, cache = {}) {
  const fields = scanDocument(doc);
  const out = await mapFields(fields, sampleProfile, { cache, llm, listedText: collectListedText(doc), dayFirst: true });
  const value = (label: string, nth = 0) => {
    const r = resultFor(out.results, byLabel(fields, label, nth));
    return r.status === 'fill' ? r.displayValue : `<${r.status}>`;
  };
  return { fields, out, value };
}

describe('NUS 个人信息页', async () => {
  const doc = loadFixture('slate-nus-personal.html');
  const { fields, out, value } = await mapPage(doc);
  const idLabel =
    'Please state your name as per your national ID document, e.g. NRIC for Singaporeans and passport for Foreigners. Please capitalise your family name (if applicable).';

  it('姓名、称谓、按护照填写的姓名', () => {
    expect(value('Salutation')).toBe('Mr');
    expect(value('Family / Last Name')).toBe('Wang');
    expect(value('Legal / First Name')).toBe('Xiaoming');
    // 问的是"按证件填写姓名",不是证件号码:不能当敏感字段
    expect(byLabel(fields, idLabel).sensitive).toBe(false);
    expect(value(idLabel)).toBe('WANG Xiaoming');
    expect(value('Suffix (if applicable)')).toBe('<skip>');
  });

  it('三个下拉组成的出生日期', () => {
    expect(value('Date of Birth')).toBe('March');
    expect(value('Date of Birth (Day)')).toBe('15');
    expect(value('Date of Birth (Year)')).toBe('2002');
  });

  it('新加坡特有字段', () => {
    expect(value('Gender')).toBe('Male');
    expect(value('Race')).toBe('Chinese');
    expect(value('LinkedIn URL')).toBe('https://www.linkedin.com/in/xiaoming-wang-example');
    expect(value('Country of Birth')).toBe("China, People's Republic of");
    expect(value('NRIC')).toBe('<sensitive>');
  });

  it('地址:多行街道框、随国家变化的省份下拉', () => {
    expect(value('Country')).toBe('China');
    expect(value('Street')).toBe('Room 101, No. 1 Example Road');
    expect(value('City')).toBe('Hangzhou');
    expect(value('Postal Code')).toBe('310000');
    // 静态页面上省份下拉还是新加坡的选项:先跳过,并提示填完国家后重新扫描
    const region = resultFor(out.results, byLabel(fields, 'Region'));
    expect(region.status).toBe('skip');
    expect(region.retryable).toBe(true);
  });

  it('手机号按 +国家码-号码 格式;备用号码不填', () => {
    expect(byLabel(fields, 'Mobile Number').help).toContain('+Country Code');
    expect(value('Mobile Number')).toBe('+86-13800000000');
    expect(value('Alternate Contact Number')).toBe('<skip>');
  });

  it('没打开的弹窗不扫描', () => {
    expect(fields.some((f) => f.inDialog)).toBe(false);
  });
});

describe('NUS 紧急联系人弹窗', async () => {
  const doc = loadFixture('slate-nus-personal.html');
  doc.getElementById('nok')!.hidden = false; // 相当于点了 "Add Next-of-Kin"
  const { fields, out, value } = await mapPage(doc);

  it('弹窗里的字段归到紧急联系人', () => {
    const last = byLabel(fields, 'Family (Last) Name');
    expect(last.inDialog).toBe(true);
    expect(last.section).toBe('Next of Kin Information');
    expect(value('Family (Last) Name')).toBe('Wang');
    expect(value('Given Name')).toBe('Jianguo');
    expect(value('Relationship')).toBe('Father');
    expect(value('Email Address')).toBe('jianguo.wang@example.com');
    expect(value('Phone Number')).toBe('+86-13912345678');
  });

  it('紧急联系人的地址用本人地址,但把握标低', () => {
    const city = resultFor(out.results, byLabel(fields, 'City', 1));
    expect(city).toMatchObject({ status: 'fill', value: 'Hangzhou', confidence: 'low' });
  });
});

describe('NUS 推荐人弹窗', async () => {
  const doc = loadFixture('slate-nus-referees.html');
  const { fields, out, value } = await mapPage(doc);

  it('页面上已经加过 Li Wei,弹窗自动对应第 2 位推荐人', () => {
    expect(out.dialogPicks.recommenders?.index).toBe(1);
    expect(out.dialogPicks.recommenders?.reason).toContain('已跳过');
    expect(value('Title')).toBe('Assoc Prof.');
    expect(value('Family (Last) Name')).toBe('Zhang');
    expect(value('Given (First) Name')).toBe('Mei');
    expect(value('Designation')).toBe('Associate Professor');
    expect(value('Organisation')).toBe('Zhejiang University');
    expect(value('Years Known')).toBe('3 years');
    expect(value('Email Address')).toBe('mei.zhang@example.edu');
  });

  it('关系选项和档案说法对不上:留给 AI 或用户,不提示重新扫描', () => {
    const rel = resultFor(out.results, byLabel(fields, 'Relationship'));
    expect(rel.status).toBe('skip');
    expect(rel.retryable).toBeFalsy();
  });

  it('弹窗字段的 AI 映射存缓存时不带下标,下次按当时该填的那条取值', async () => {
    const rel = byLabel(fields, 'Relationship');
    let told: unknown;
    const llm: LlmMapper = async (pending, _profile, ctx) => {
      told = ctx?.dialogEntries;
      return pending.map((f) => ({
        fieldId: f.id,
        action: f.id === rel.id ? ('fill' as const) : ('skip' as const),
        profilePath: f.id === rel.id ? 'recommenders[1].relationship' : null,
        format: 'raw' as const,
        optionValue: f.id === rel.id ? 'Lecturer / Teacher' : null,
        confidence: 'medium' as const,
        reason: '测试',
      }));
    };
    const first = await mapPage(loadFixture('slate-nus-referees.html'), llm);
    // 调用 AI 前就告诉它这个弹窗对应第 2 位推荐人
    expect(told).toEqual({ recommenders: 1 });
    const r = resultFor(first.out.results, byLabel(first.fields, 'Relationship'));
    expect(r.decision?.profilePath).toBe('recommenders[1].relationship');
    expect(r.displayValue).toBe('Lecturer / Teacher');
    const cached = Object.values(first.out.newCache).find((c) => c.decision?.profilePath.includes('relationship'));
    expect(cached?.decision?.profilePath).toBe('recommenders[*].relationship');
  });

  it('AI 用错了条目时,丢掉它按别的条目选的选项', async () => {
    const rel = byLabel(fields, 'Relationship');
    const llm: LlmMapper = async (pending) =>
      pending.map((f) => ({
        fieldId: f.id,
        action: f.id === rel.id ? ('fill' as const) : ('skip' as const),
        // 按第 1 位推荐人(科研导师)选了 "Direct Supervisor",但弹窗是给第 2 位的
        profilePath: f.id === rel.id ? 'recommenders[0].relationship' : null,
        format: 'raw' as const,
        optionValue: f.id === rel.id ? 'Direct Supervisor: Research (Faculty - Asst Prof & Above)' : null,
        confidence: 'high' as const,
        reason: '测试',
      }));
    const { out, fields: fs } = await mapPage(loadFixture('slate-nus-referees.html'), llm);
    const r = resultFor(out.results, byLabel(fs, 'Relationship'));
    expect(r.status).toBe('skip');
    expect(r.displayValue).toBe('');
  });
});

describe('弹窗条目挑选', () => {
  it('本科弹窗优先选本科学历;页面上已列出的跳过', () => {
    expect(pickDialogEntry('education', sampleProfile, 'Undergraduate (UG) Education Details', '').index).toBe(0);
    const p = pickDialogEntry('education', sampleProfile, 'Undergraduate (UG) Education Details', 'Name Degree Zhejiang University Bachelor');
    expect(p.index).toBe(1);
    expect(p.reason).toContain('已跳过');
  });

  it('工作弹窗不选科研经历;都列过了给出提示', () => {
    expect(pickDialogEntry('recommenders', sampleProfile, 'Referee Information', 'Li, Wei  Zhang, Mei').reason).toContain('都已经添加过');
  });

  it('路径下标替换', () => {
    expect(withIndex('education[0].major', 2)).toBe('education[2].major');
    expect(withIndex('recommenders[1].email', '*')).toBe('recommenders[*].email');
    expect(listRootOf('personal.firstName')).toBeNull();
  });
});

describe('小工具', () => {
  it('手机号格式', () => {
    expect(formatPhoneIntl('+86 138 0000 0000')).toBe('+86-13800000000');
    expect(formatPhoneIntl('+1 (415) 555-1234')).toBe('+1-4155551234');
    expect(formatPhoneIntl('13800000000')).toBe('13800000000');
  });

  it('日/月/年地区', () => {
    expect(dayFirstForHost('gradapp.nus.edu.sg')).toBe(true);
    expect(dayFirstForHost('gradadmissions.ntu.edu.sg')).toBe(true);
    expect(dayFirstForHost('apply.grad.ucla.edu')).toBe(false);
  });

  it('敏感字段判断', () => {
    const f = (label: string) => ({ label, name: '', placeholder: '' });
    expect(isSensitive(f('NRIC'))).toBe(true);
    expect(isSensitive(f('FIN'))).toBe(true);
    expect(isSensitive(f('Passport Number'))).toBe(true);
    expect(isSensitive(f('Name as in passport'))).toBe(false);
    expect(isSensitive(f('Source of Finance'))).toBe(false);
  });
});
