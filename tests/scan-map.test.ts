import { describe, expect, it } from 'vitest';
import { mapFields } from '../src/mapping/engine';
import { sampleProfile } from './sample-profile';
import { byLabel, resultFor, scanFixture } from './helpers';

describe('扫描:标准表单', () => {
  const { fields } = scanFixture('basic.html');

  it('跳过隐藏字段,单选按组合并', () => {
    expect(fields.find((f) => f.name === 'hidden_field')).toBeUndefined();
    const gender = fields.filter((f) => f.kind === 'radio');
    expect(gender).toHaveLength(1);
    expect(gender[0].label).toBe('Gender');
    expect(gender[0].options.map((o) => o.label)).toEqual(['Male', 'Female', 'Non-binary']);
  });

  it('标签、区块、必填', () => {
    const fn = byLabel(fields, 'First Name');
    expect(fn.required).toBe(true);
    expect(fn.section).toBe('Personal Information');
    expect(byLabel(fields, 'Institution Name', 1).section).toBe('Academic History › Institution 2');
  });

  it('标出敏感字段', () => {
    expect(byLabel(fields, 'Passport Number').sensitive).toBe(true);
    expect(byLabel(fields, 'Email Address').sensitive).toBe(false);
  });
});

describe('规则映射:标准表单(不用 AI)', async () => {
  const { fields } = scanFixture('basic.html');
  const { results } = await mapFields(fields, sampleProfile, { cache: {}, llm: null });
  const value = (label: string, nth = 0) => {
    const r = resultFor(results, byLabel(fields, label, nth));
    return r.status === 'fill' ? r.displayValue : `<${r.status}>`;
  };

  it('个人信息', () => {
    expect(value('First Name')).toBe('Xiaoming');
    expect(value('Last Name')).toBe('Wang');
    expect(value('Email Address')).toBe('xiaoming.wang@example.com');
    expect(value('Date of Birth')).toBe('2002-03-15');
    expect(value('Gender')).toBe('Male');
    expect(value('Country of Citizenship')).toBe('China');
    // 档案里中间名是空的:不填,并说明原因
    const mn = resultFor(results, byLabel(fields, 'Middle Name'));
    expect(mn.status).toBe('skip');
    expect(mn.reason).toContain('空');
  });

  it('地址', () => {
    expect(value('Street Address')).toBe('Room 101, No. 1 Example Road');
    expect(value('State / Province')).toBe('Zhejiang');
    expect(value('Country')).toBe('China');
  });

  it('多段教育经历按序号对应', () => {
    expect(value('Institution Name', 0)).toBe('Zhejiang University');
    expect(value('Institution Name', 1)).toBe('University of California, Berkeley');
    expect(value('Major', 1)).toBe('Electrical Engineering and Computer Sciences');
    expect(value('Degree')).toBe("Bachelor's degree");
    expect(value('Start Date (MM/YYYY)')).toBe('09/2020');
    expect(value('End Date (MM/YYYY)')).toBe('06/2024');
  });

  it('标化成绩,百分位不乱填', () => {
    expect(value('Total Score')).toBe('108');
    expect(value('Reading')).toBe('29');
    expect(value('Test Date')).toBe('2024-08-10');
    expect(value('Verbal Reasoning')).toBe('158');
    expect(value('Quantitative Reasoning')).toBe('170');
    expect(resultFor(results, byLabel(fields, 'Verbal Percentile')).status).toBe('skip');
  });

  it('推荐人区块的 First Name 是推荐人的', () => {
    expect(value('First Name', 1)).toBe('Wei');
    expect(value('Email', 0)).toBe('wei.li@example.edu');
  });

  it('文书、敏感信息、条款勾选留给用户', () => {
    expect(value('Describe your research interests')).toBe('<needs_user>');
    expect(value('Passport Number')).toBe('<sensitive>');
    expect(value('I certify that the information above is accurate.')).toBe('<needs_user>');
  });
});

describe('规则映射:不规范表单(不用 AI)', async () => {
  const { fields } = scanFixture('messy.html');
  const { results } = await mapFields(fields, sampleProfile, { cache: {}, llm: null });
  const value = (label: string) => {
    const r = resultFor(results, byLabel(fields, label));
    return r.status === 'fill' ? r.displayValue : `<${r.status}>`;
  };

  it('表格布局、问题容器、只有占位符的字段', () => {
    expect(value('Given name(s)')).toBe('Xiaoming');
    expect(value('Family name / Surname')).toBe('Wang');
    expect(value('Date of birth (MM/DD/YYYY)')).toBe('03/15/2002');
    expect(value("Country of Citizenship")).toBe("China, People's Republic of");
    expect(value('Mobile number')).toBe('+86 138 0000 0000');
    expect(value('WeChat ID')).toBe('wxm_2002');
  });

  it('拆成三个下拉的出生日期', () => {
    expect(value('Month')).toBe('March');
    expect(value('Day')).toBe('15');
    expect(value('Year')).toBe('2002');
  });

  it('教育区块', () => {
    expect(value('Undergraduate institution')).toBe('Zhejiang University');
    expect(value('Cumulative GPA (4.0 scale)')).toBe('3.85');
    expect(value('Expected graduation date')).toBe('2024-06');
  });

  it('规则认不出的留给 AI,不瞎猜', () => {
    for (const label of ['Reason for leaving', 'How did you hear about our program?', 'Hometown', 'Have you previously applied to this university?']) {
      expect(resultFor(results, byLabel(fields, label)).status, label).toBe('skip');
    }
  });
});
