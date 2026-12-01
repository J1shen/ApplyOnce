import type { FieldOption } from '../types';

// 把档案里的值对到下拉框/单选的某个选项上。
// 例如档案写 "China",选项里是 "China, People's Republic of"。

export function norm(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const ALIAS_GROUPS: string[][] = [
  ['china', 'peoples republic of china', 'china peoples republic of', 'prc', 'mainland china', 'china mainland', '中国', '中国大陆', 'cn', 'chn'],
  ['united states', 'united states of america', 'usa', 'us', 'u s', 'america', '美国'],
  ['hong kong', 'hong kong sar', 'hong kong sar china', 'hong kong china', '中国香港', '香港'],
  ['macau', 'macao', 'macao sar china', '中国澳门', '澳门'],
  ['taiwan', '台湾'],
  ['united kingdom', 'uk', 'great britain', 'britain', '英国'],
  ['south korea', 'korea republic of', 'republic of korea', 'korea south', '韩国'],
  ['singapore', '新加坡'],
  ['canada', '加拿大'],
  ['male', 'man', 'm', '男'],
  ['female', 'woman', 'f', '女'],
  ['non binary', 'nonbinary', 'non-binary'],
  ['prefer not to say', 'decline to state', 'prefer not to answer', 'i prefer not to answer', 'not specified'],
  ['yes', 'y', 'true', '是'],
  ['no', 'n', 'false', '否'],
  ['chinese', 'mandarin', 'mandarin chinese', 'chinese mandarin', '中文', '汉语', '普通话'],
  ['english', '英语'],
  ['bachelor of science', 'bs', 'b s', 'bsc', 'b sc'],
  ['bachelor of arts', 'ba', 'b a'],
  ['bachelor of engineering', 'beng', 'b eng', 'be', 'b e'],
  ['master of science', 'ms', 'm s', 'msc', 'm sc'],
  ['master of arts', 'ma', 'm a'],
  ['master of engineering', 'meng', 'm eng'],
  ['doctor of philosophy', 'phd', 'ph d'],
  // 称谓
  ['professor', 'prof'],
  ['associate professor', 'assoc prof', 'a p', 'associate prof'],
  ['assistant professor', 'asst prof', 'assistant prof'],
  ['doctor', 'dr'],
  ['mister', 'mr'],
  ['ms', 'miss'],
  ['mrs'],
  ['madam', 'mdm'],
  // 婚姻状况
  ['single', 'never married', 'unmarried', '未婚'],
  ['married', '已婚'],
  // 新加坡居民身份
  ['foreigner', 'international', 'international student', 'non resident', 'foreign'],
  ['singapore citizen', 'citizen'],
  ['singapore permanent resident', 'permanent resident', 'pr', 'spr'],
  // 紧急联系人关系
  ['father', 'dad', 'parent', '父亲'],
  ['mother', 'mum', 'mom', 'parent', '母亲'],
];

const US_STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky',
  LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

for (const [abbr, name] of Object.entries(US_STATES)) ALIAS_GROUPS.push([norm(name), abbr.toLowerCase()]);

// 同一个缩写可能属于多组(MS = Master of Science / Mississippi),
// 全部展开,由当前字段的选项列表来消歧。
const ALIAS_INDEX = new Map<string, string[]>();
for (const group of ALIAS_GROUPS) {
  const normed = group.map(norm);
  for (const a of normed) ALIAS_INDEX.set(a, [...(ALIAS_INDEX.get(a) ?? []), ...normed]);
}

/** 学位的泛化写法:Bachelor of Engineering → Bachelor's / Bachelor / Undergraduate */
function degreeFallbacks(n: string): string[] {
  if (/^(bachelor|bs|ba|beng|bsc|学士|本科)\b/.test(n)) return ['bachelors', 'bachelor', 'bachelors degree', 'undergraduate', 'bachelor degree'];
  if (/^(master|ms|ma|meng|msc|硕士)\b/.test(n)) return ['masters', 'master', 'masters degree', 'graduate', 'master degree'];
  if (/^(doctor|phd|博士)\b/.test(n)) return ['doctorate', 'doctoral', 'phd', 'doctoral degree'];
  return [];
}

function expand(candidate: string): string[] {
  const n = norm(candidate);
  if (!n) return [];
  const out = [n, ...(ALIAS_INDEX.get(n) ?? [])];
  for (const d of degreeFallbacks(n)) out.push(d, ...(ALIAS_INDEX.get(d) ?? []));
  return [...new Set(out)];
}

const isPlaceholderOption = (o: FieldOption) =>
  !o.value.trim() || /^(select|choose|please select|--|请选择)/i.test(o.label.trim());

export function matchOption(options: FieldOption[], candidates: string[]): FieldOption | null {
  const real = options.filter((o) => !isPlaceholderOption(o));
  const prepared = real.map((o) => ({ o, v: norm(o.value), l: norm(o.label) }));

  for (const c of candidates) {
    const forms = expand(c);
    // 1. 完全相等(值或文字,含别名)
    for (const f of forms) {
      const hit = prepared.find((p) => p.l === f || p.v === f);
      if (hit) return hit.o;
    }
    // 2. 纯数字:"2" 对 "2 years"
    if (/^\d+$/.test(forms[0] ?? '')) {
      const re = new RegExp(`^${forms[0]}( |$)`);
      const hits = prepared.filter((p) => re.test(p.l));
      if (hits.length === 1) return hits[0].o;
    }
    // 3. 前缀:"china" 对 "china peoples republic of"
    for (const f of forms) {
      if (f.length < 4) continue;
      const hits = prepared.filter((p) => p.l.startsWith(f + ' ') || f.startsWith(p.l + ' '));
      if (hits.length === 1) return hits[0].o;
    }
    // 4. 整词包含,且唯一
    for (const f of forms) {
      if (f.length < 4) continue;
      const re = new RegExp(`(^| )${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`);
      const hits = prepared.filter((p) => re.test(p.l));
      if (hits.length === 1) return hits[0].o;
    }
  }
  return null;
}
