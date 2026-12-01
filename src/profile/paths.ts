import type { Profile } from './schema';
import { tr } from '../i18n';

// 档案路径工具:"education[1].institution" 这样的字符串和档案值互相转换。

export function getByPath(obj: unknown, path: string): unknown {
  const parts = path.match(/[^.[\]]+/g) ?? [];
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

export function getString(profile: Profile, path: string): string {
  const v = getByPath(profile, path);
  return typeof v === 'string' ? v.trim() : '';
}

// 下面几张表在调用时才生成,文字跟随当前界面语言
const sectionLabels = (): Record<string, string> => ({
  personal: tr('Personal', '个人信息'),
  address: tr('Address', '地址'),
  education: tr('Education', '教育经历'),
  tests: tr('Test scores', '标化成绩'),
  experience: tr('Experience', '工作/科研经历'),
  recommenders: tr('Recommender', '推荐人'),
  nextOfKin: tr('Emergency contact', '紧急联系人'),
  custom: tr('Custom', '自定义'),
});

const leafLabels = (): Record<string, string> => ({
  'personal.salutation': tr('Salutation', '称谓'),
  'personal.firstName': tr('First name', '名 First name'),
  'personal.middleName': tr('Middle name', '中间名 Middle name'),
  'personal.lastName': tr('Last name', '姓 Last name'),
  'personal.preferredName': tr('Preferred name', '常用名 Preferred name'),
  'personal.nativeName': tr('Chinese name', '中文姓名'),
  'personal.passportName': tr('Name in passport', '护照姓名'),
  'personal.email': tr('Email', '邮箱'),
  'personal.phone': tr('Phone', '电话'),
  'personal.birthDate': tr('Date of birth', '出生日期'),
  'personal.gender': tr('Gender', '性别'),
  'personal.citizenship': tr('Citizenship', '国籍'),
  'personal.countryOfBirth': tr('Country of birth', '出生国家'),
  'personal.cityOfBirth': tr('City of birth', '出生城市'),
  'personal.firstLanguage': tr('First language', '母语'),
  'personal.race': tr('Race', '种族'),
  'personal.religion': tr('Religion', '宗教'),
  'personal.maritalStatus': tr('Marital status', '婚姻状况'),
  'personal.linkedin': 'LinkedIn',
  'address.line1': tr('Address line 1', '地址第一行'),
  'address.line2': tr('Address line 2', '地址第二行'),
  'address.city': tr('City', '城市'),
  'address.state': tr('State/Province', '州/省'),
  'address.postalCode': tr('Postal code', '邮编'),
  'address.country': tr('Country', '国家'),
  'education[].institution': tr('School', '学校'),
  'education[].country': tr('School country', '学校所在国家'),
  'education[].city': tr('School city', '学校所在城市'),
  'education[].degree': tr('Degree', '学位'),
  'education[].major': tr('Major', '专业'),
  'education[].minor': tr('Minor', '辅修'),
  'education[].startDate': tr('Start date', '入学时间'),
  'education[].endDate': tr('Graduation date', '毕业时间'),
  'education[].gpa': 'GPA',
  'education[].gpaScale': tr('GPA scale', 'GPA 满分'),
  'education[].rank': tr('Rank', '排名'),
  'education[].honours': tr('Honours', '荣誉等级'),
  'experience[].kind': tr('Type', '类型'),
  'experience[].organization': tr('Organization', '单位'),
  'experience[].title': tr('Title', '职位'),
  'experience[].city': tr('City', '城市'),
  'experience[].country': tr('Country', '国家'),
  'experience[].startDate': tr('Start date', '开始时间'),
  'experience[].endDate': tr('End date', '结束时间'),
  'experience[].description': tr('Description', '描述'),
  'recommenders[].salutation': tr('Salutation', '称谓'),
  'recommenders[].firstName': tr('First name', '名'),
  'recommenders[].lastName': tr('Last name', '姓'),
  'recommenders[].title': tr('Title', '职称'),
  'recommenders[].organization': tr('Organization', '单位'),
  'recommenders[].email': tr('Email', '邮箱'),
  'recommenders[].phone': tr('Phone', '电话'),
  'recommenders[].relationship': tr('Relationship', '关系'),
  'recommenders[].yearsKnown': tr('Years known', '认识年数'),
  'nextOfKin.firstName': tr('Emergency contact · First name', '紧急联系人 · 名'),
  'nextOfKin.lastName': tr('Emergency contact · Last name', '紧急联系人 · 姓'),
  'nextOfKin.relationship': tr('Emergency contact · Relationship', '紧急联系人 · 关系'),
  'nextOfKin.email': tr('Emergency contact · Email', '紧急联系人 · 邮箱'),
  'nextOfKin.phone': tr('Emergency contact · Phone', '紧急联系人 · 电话'),
  'custom[].value': tr('Value', '值'),
});

const TEST_NAMES: Record<string, string> = {
  toefl: 'TOEFL',
  ielts: 'IELTS',
  gre: 'GRE',
  gmat: 'GMAT',
  duolingo: 'Duolingo',
};

const testParts = (): Record<string, string> => ({
  total: tr('Total', '总分'),
  reading: tr('Reading', '阅读'),
  listening: tr('Listening', '听力'),
  speaking: tr('Speaking', '口语'),
  writing: tr('Writing', '写作'),
  verbal: 'Verbal',
  quant: 'Quant',
  date: tr('Test date', '考试日期'),
  registrationNumber: tr('Registration number', '考生号'),
});

/** 给人看的路径名,例如 "教育经历 #2 · 学校"(英文界面是 "Education #2 · School") */
export function labelForPath(path: string, profile?: Profile): string {
  const testMatch = path.match(/^tests\.(\w+)\.(\w+)$/);
  if (testMatch) return `${TEST_NAMES[testMatch[1]] ?? testMatch[1]} ${testParts()[testMatch[2]] ?? testMatch[2]}`;
  const customMatch = path.match(/^custom\[(\d+)\]\.value$/);
  if (customMatch && profile) {
    const item = profile.custom[Number(customMatch[1])];
    const name = item?.label || '#' + (Number(customMatch[1]) + 1);
    return tr(`Custom · ${name}`, `自定义 · ${name}`);
  }
  const indexMatch = path.match(/^(\w+)\[(\d+)\]/);
  const generic = path.replace(/\[\d+\]/, '[]');
  const leaf = leafLabels()[generic] ?? path;
  if (indexMatch) {
    return `${sectionLabels()[indexMatch[1]] ?? indexMatch[1]} #${Number(indexMatch[2]) + 1} · ${leaf}`;
  }
  return leaf;
}

export interface ProfileEntry {
  path: string;
  label: string;
  value: string;
}

/** 档案里所有叶子字段。includeEmpty=false 时只返回有值的。 */
export function flattenProfile(profile: Profile, includeEmpty = false): ProfileEntry[] {
  const out: ProfileEntry[] = [];
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'string') {
      if (path.startsWith('custom[') && path.endsWith('.label')) return;
      if (includeEmpty || value.trim()) out.push({ path, label: labelForPath(path, profile), value });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, i) => walk(item, `${path}[${i}]`));
      return;
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k);
    }
  };
  walk(profile, '');
  return out;
}
