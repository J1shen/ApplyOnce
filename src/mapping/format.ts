import type { FieldDescriptor, ValueFormat } from '../types';
import type { Profile } from '../profile/schema';
import { getString } from '../profile/paths';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export interface DateParts {
  y: string;
  m: string;
  d: string;
}

/** 接受 2019-09-01、2019-09、2019/9、2019.09、2019 等写法 */
export function parseDate(raw: string): DateParts | null {
  const s = raw.trim();
  let m = s.match(/^(\d{4})(?:[-/.](\d{1,2}))?(?:[-/.](\d{1,2}))?$/);
  if (m) return { y: m[1], m: m[2] ? m[2].padStart(2, '0') : '', d: m[3] ? m[3].padStart(2, '0') : '' };
  // 兜底:MM/DD/YYYY
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return { y: m[3], m: m[1].padStart(2, '0'), d: m[2].padStart(2, '0') };
  return null;
}

const DATE_FORMATS: ValueFormat[] = [
  'YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM', 'MM/YYYY', 'YYYY', 'MM', 'DD',
];

export const isDateFormat = (f: ValueFormat) => DATE_FORMATS.includes(f);

export function formatDate(raw: string, format: ValueFormat): string {
  const p = parseDate(raw);
  if (!p) return raw;
  const { y, m, d } = p;
  switch (format) {
    case 'YYYY-MM-DD':
      return y && m && d ? `${y}-${m}-${d}` : '';
    case 'MM/DD/YYYY':
      if (y && m && d) return `${m}/${d}/${y}`;
      return y && m ? `${m}/${y}` : y;
    case 'DD/MM/YYYY':
      if (y && m && d) return `${d}/${m}/${y}`;
      return y && m ? `${m}/${y}` : y;
    case 'YYYY-MM':
      return y && m ? `${y}-${m}` : y;
    case 'MM/YYYY':
      return y && m ? `${m}/${y}` : y;
    case 'YYYY':
      return y;
    case 'MM':
      return m;
    case 'DD':
      return d;
    default:
      return raw;
  }
}

/** 同一个值在下拉框里可能出现的几种写法,交给选项匹配逐个尝试 */
export function valueCandidates(raw: string, format: ValueFormat): string[] {
  if (format === 'MM') {
    const m = formatDate(raw, 'MM');
    if (!m) return [];
    const n = Number(m);
    return [m, String(n), MONTHS[n - 1], MONTHS[n - 1].slice(0, 3)];
  }
  if (format === 'DD') {
    const d = formatDate(raw, 'DD');
    return d ? [d, String(Number(d))] : [];
  }
  if (isDateFormat(format)) {
    const v = formatDate(raw, format);
    return v ? [v] : [];
  }
  return raw ? [raw] : [];
}

/** "+86 138 0000 0000" → "+86-13800000000";没有 + 号的无法判断国家码,原样返回 */
export function formatPhoneIntl(raw: string): string {
  const m = raw.trim().match(/^\+\s*(\d{1,3})[\s\-.()]+(.+)$/);
  if (!m) return raw.trim();
  const rest = m[2].replace(/\D/g, '');
  return rest ? `+${m[1]}-${rest}` : raw.trim();
}

/** 日期按"日/月/年"写的地区(新加坡、英国、澳洲、香港等) */
const DAY_FIRST_TLDS = /\.(sg|uk|au|nz|hk|in|my|ie|za)$/;
export const dayFirstForHost = (host: string) => DAY_FIRST_TLDS.test(host.toLowerCase());

/** 把档案值转成字段需要的格式。fullName 按路径所属的人拼全名。 */
export function formatValue(profile: Profile, path: string, format: ValueFormat): string {
  if (format === 'phoneIntl') return formatPhoneIntl(getString(profile, path));
  if (format === 'fullStreet') {
    const prefix = path.replace(/\.line[12]$/, '');
    return [getString(profile, `${prefix}.line1`), getString(profile, `${prefix}.line2`)].filter(Boolean).join('\n');
  }
  if (format === 'fullName') {
    const prefix = path.match(/^(recommenders\[\d+\]|nextOfKin)/)?.[1] ?? 'personal';
    const parts = [`${prefix}.firstName`, prefix === 'personal' ? 'personal.middleName' : '', `${prefix}.lastName`]
      .filter(Boolean)
      .map((p) => getString(profile, p))
      .filter(Boolean);
    return parts.join(' ');
  }
  const raw = getString(profile, path);
  if (!raw) return '';
  if (format === 'rankPosition' || format === 'rankSize') return splitRank(raw)[format === 'rankPosition' ? 0 : 1];
  return isDateFormat(format) ? formatDate(raw, format) : raw;
}

/** "5/120"、"5 out of 120"、"Rank 5 of 120" → ['5', '120'];只有名次时总人数为空;"Top 5%" 这种拆不出来 */
export function splitRank(raw: string): [string, string] {
  const m = raw.match(/(\d+)\s*(?:\/|out of|of|among)\s*(\d+)/i);
  if (m) return [m[1], m[2]];
  const only = raw.match(/^\s*(?:rank(?:ed)?\s*)?#?\s*(\d+)\s*$/i);
  return only ? [only[1], ''] : ['', ''];
}

const fieldText = (f: FieldDescriptor) => `${f.label} ${f.placeholder} ${f.name} ${f.help}`.toLowerCase();

function looksLikeYears(f: FieldDescriptor) {
  const opts = f.options.filter((o) => o.label.trim());
  return opts.length > 3 && opts.filter((o) => /^(19|20)\d{2}$/.test(o.label.trim())).length >= opts.length * 0.7;
}

function looksLikeMonths(f: FieldDescriptor) {
  const labels = f.options.map((o) => o.label.trim().toLowerCase());
  if (labels.some((l) => /^jan(uary)?$/.test(l))) return true;
  const nums = labels.filter((l) => /^\d{1,2}$/.test(l)).map(Number);
  return nums.length >= 12 && nums.length <= 13 && Math.max(...nums) === 12;
}

function looksLikeDays(f: FieldDescriptor) {
  const nums = f.options.map((o) => o.label.trim()).filter((l) => /^\d{1,2}$/.test(l)).map(Number);
  return nums.length >= 28 && Math.max(...nums) === 31;
}

/** 推断日期字段要的格式。没有任何提示时,dayFirst 决定默认 DD/MM/YYYY 还是 MM/DD/YYYY */
export function inferDateFormat(f: FieldDescriptor, dayFirst = false): ValueFormat {
  if (f.kind === 'date') return 'YYYY-MM-DD';
  if (f.kind === 'month') return 'YYYY-MM';
  const text = fieldText(f);
  if (f.kind === 'select') {
    if (looksLikeYears(f)) return 'YYYY';
    if (looksLikeMonths(f)) return 'MM';
    if (looksLikeDays(f)) return 'DD';
  }
  if (/mm\s*\/\s*dd\s*\/\s*yyyy/.test(text)) return 'MM/DD/YYYY';
  if (/dd\s*\/\s*mm\s*\/\s*yyyy/.test(text)) return 'DD/MM/YYYY';
  if (/yyyy\s*-\s*mm\s*-\s*dd/.test(text)) return 'YYYY-MM-DD';
  if (/mm\s*\/\s*yyyy/.test(text)) return 'MM/YYYY';
  if (/yyyy\s*-\s*mm/.test(text)) return 'YYYY-MM';
  if (/\b(month|mm)\b/.test(text)) return 'MM';
  if (/\b(day|dd)\b/.test(text)) return 'DD';
  if (/\b(year|yyyy)\b/.test(text)) return 'YYYY';
  return dayFirst ? 'DD/MM/YYYY' : 'MM/DD/YYYY';
}
