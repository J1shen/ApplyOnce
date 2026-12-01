import { describe, expect, it } from 'vitest';
import { formatDate, parseDate, valueCandidates } from '../src/mapping/format';
import { matchOption } from '../src/mapping/options';

const opts = (...labels: string[]) => labels.map((l, i) => ({ value: `v${i}`, label: l }));

describe('日期格式', () => {
  it('解析几种常见写法', () => {
    expect(parseDate('2002-03-15')).toEqual({ y: '2002', m: '03', d: '15' });
    expect(parseDate('2020/9')).toEqual({ y: '2020', m: '09', d: '' });
    expect(parseDate('2024')).toEqual({ y: '2024', m: '', d: '' });
  });

  it('按字段要求输出', () => {
    expect(formatDate('2002-03-15', 'MM/DD/YYYY')).toBe('03/15/2002');
    expect(formatDate('2002-03-15', 'DD/MM/YYYY')).toBe('15/03/2002');
    expect(formatDate('2020-09', 'MM/YYYY')).toBe('09/2020');
    expect(formatDate('2020-09', 'YYYY')).toBe('2020');
    // 档案只有年月,而字段要完整日期:不能凭空补日子
    expect(formatDate('2020-09', 'YYYY-MM-DD')).toBe('');
  });

  it('月份下拉的候选写法', () => {
    expect(valueCandidates('2002-03-15', 'MM')).toEqual(['03', '3', 'March', 'Mar']);
    expect(valueCandidates('2002-03-05', 'DD')).toEqual(['05', '5']);
  });
});

describe('下拉选项匹配', () => {
  it('国家别名', () => {
    expect(matchOption(opts('Canada', "China, People's Republic of", 'Hong Kong S.A.R.'), ['China'])?.label).toBe(
      "China, People's Republic of",
    );
    expect(matchOption(opts('Canada', 'United States of America'), ['United States'])?.label).toBe('United States of America');
    expect(matchOption(opts('Mainland China', 'Taiwan'), ['中国'])?.label).toBe('Mainland China');
  });

  it('学位泛化:Bachelor of Engineering 对 Bachelor’s degree', () => {
    expect(matchOption(opts("Bachelor's degree", "Master's degree", 'Doctorate'), ['Bachelor of Engineering'])?.label).toBe(
      "Bachelor's degree",
    );
  });

  it('同一个缩写按选项消歧:MS', () => {
    expect(matchOption(opts('Master of Science', 'Master of Arts'), ['MS'])?.label).toBe('Master of Science');
    expect(matchOption(opts('Mississippi', 'Missouri'), ['MS'])?.label).toBe('Mississippi');
  });

  it('性别和月份', () => {
    expect(matchOption(opts('Female', 'Male', 'Another gender'), ['Male'])?.label).toBe('Male');
    expect(matchOption(opts('January', 'February', 'March'), valueCandidates('2002-03-15', 'MM'))?.label).toBe('March');
  });

  it('跳过占位选项,对不上时返回 null', () => {
    const o = [{ value: '', label: '-- Select --' }, ...opts('Canada', 'India')];
    expect(matchOption(o, ['China'])).toBeNull();
    expect(matchOption(o, ['Select'])).toBeNull();
  });
});
