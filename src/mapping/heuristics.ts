import type { Confidence, FieldDescriptor, MappingDecision, ValueFormat } from '../types';
import type { Profile } from '../profile/schema';
import { norm } from './options';
import { inferDateFormat } from './format';
import { tr } from '../i18n';

// 规则匹配:不花钱、不联网,能覆盖大部分标准字段。
// 先按区块标题判断上下文(推荐人区块里的 "First Name" 是推荐人的名字),
// 再在上下文里按标签关键词对到档案路径。

export type Ctx = 'kin' | 'recommender' | 'education' | 'experience' | 'test' | 'address' | 'personal';

export interface RuleHit {
  decision: MappingDecision;
  confidence: Confidence;
  reason: string;
}

export interface RuleOptions {
  /** 没有格式提示的日期按 日/月/年 填(新加坡、英国等地的网站) */
  dayFirst?: boolean;
}

const SENSITIVE_RE =
  /passport|social security|\bssn\b|\bsin\b|\bnric\b|\bfin\b|national id|identity (card|number)|id number|身份证|护照|card number|credit card|debit card|\bcvv\b|\bcvc\b|security code|\bbank\b|routing|account number|\biban\b|\bswift\b|password|\bpin\b|alien (registration|number)|a-number|visa number|pass number|i-94|sevis/i;

/** 证件号、银行卡、密码之类:永远不填。问"按护照填写姓名"的不算,它要的是名字不是号码 */
export function isSensitive(f: Pick<FieldDescriptor, 'label' | 'name' | 'placeholder'>): boolean {
  if (!SENSITIVE_RE.test(`${f.label} ${f.name} ${f.placeholder}`)) return false;
  if (/\bname\b/i.test(f.label) && !/number|\bno\b\.?|#/i.test(f.label)) return false;
  return true;
}

const CONSENT_RE =
  /agree|certify|certification|consent|acknowledge|terms|attest|authori[sz]e|confirm|signature|sign here|waive|waiver|\bi understand\b|declar/i;
const ESSAY_RE =
  /essay|statement|describe|explain|\bwhy\b|discuss|tell us|personal history|diversity|objective|please provide|elaborate|comment|anything else/i;

/** 必须由用户本人处理的字段:同意条款、电子签名、文书问答。返回原因,不需要则返回 null */
export function needsUser(f: FieldDescriptor): string | null {
  if (f.kind === 'checkbox' && CONSENT_RE.test(f.label)) return tr('Consent or terms checkbox; you need to confirm it yourself', '条款确认类勾选项,需要你本人确认');
  if (/signature|sign here|电子签名/i.test(f.label)) return tr('Electronic signatures must be filled in by you', '电子签名需要你本人填写');
  if (f.kind === 'textarea' && ESSAY_RE.test(`${f.label} ${f.section}`)) return tr('Open-ended question or essay; you need to write it yourself', '开放式问答或文书,需要你自己写');
  if (f.kind === 'textarea' && (f.maxLength ?? 0) >= 500) return tr('Long-answer question; you need to write it yourself', '长文本问答,需要你自己写');
  return null;
}

function ctxFromText(s: string): Ctx | null {
  if (/next.of.kin|emergency contact|in case of emergency/.test(s)) return 'kin';
  if (/recommend|reference|referee|evaluator|letter writer/.test(s)) return 'recommender';
  if (/toefl|ielts|\bgre\b|gmat|duolingo|test score|standardi[sz]ed test|english proficiency|language test/.test(s)) return 'test';
  if (/employ|work experience|work history|professional experience|research experience|\bexperience\b|internship/.test(s)) return 'experience';
  // 不能简单匹配 "university":页面大标题常是 "XX University Graduate Application"
  if (
    /educat|academic|transcript|(schools?|colleges?|institutions?|universit(y|ies)) attended|(college|institution|school) history|prior stud|previous stud|(undergraduate|postgraduate|graduate) (institution|qualification|study)/.test(s) ||
    /^(institution|school|college|university)s?( #?\d+)?$/.test(s.trim())
  )
    return 'education';
  if (/address|mailing|residen|permanent|current location/.test(s)) return 'address';
  return null;
}

export function contextOf(f: FieldDescriptor): Ctx {
  const sec = `${f.section} ${f.hint}`.toLowerCase().trim();
  if (sec) return ctxFromText(sec) ?? 'personal';
  return ctxFromText(f.label.toLowerCase()) ?? 'personal';
}

/** 标签归一化:"Family (Last) Name" → "family last name",便于关键词匹配 */
export const normLabel = (s: string) =>
  s.toLowerCase().replace(/[()[\]{}]/g, ' ').replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ').trim();

/** 区块标题或标签里的序号:"Institution 2"、"Recommender #3" → 下标;没有序号返回 null */
function explicitIndex(f: FieldDescriptor): number | null {
  // 只看最内层区块标题末尾的数字或 "#2";标签里同理。
  // 避免把 "Section 3: Education" 或 "GPA (4.0 scale)" 里的数字当成序号。
  const inner = f.section.split(' › ').pop() ?? '';
  const m =
    inner.match(/#\s*(\d{1,2})\b/) ??
    inner.match(/\s(\d{1,2})$/) ??
    f.label.match(/#\s*(\d{1,2})\b/) ??
    f.label.match(/\s(\d{1,2})$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 10 ? n - 1 : null;
}

/** 这个字段看起来是不是日期(避免 "Reason to transfer" 被当成结束日期) */
function dateLike(f: FieldDescriptor): boolean {
  if (f.kind === 'date' || f.kind === 'month') return true;
  if (/date|month|year|yyyy|\bmm\b/i.test(`${f.label} ${f.placeholder} ${f.help}`)) return true;
  if (f.kind === 'select') {
    const fmt = inferDateFormat(f);
    return fmt === 'YYYY' || fmt === 'MM' || fmt === 'DD';
  }
  return false;
}

interface Rule {
  re: RegExp;
  /** 标签同时命中这个就不算(例如 "Alternate Contact Number" 不是主手机号) */
  not?: RegExp;
  /** 带 [] 的路径表示列表项,下标另算 */
  path: string;
  date?: boolean;
  fullName?: boolean;
  phone?: boolean;
  street?: boolean;
  /** 直接指定格式(如排名拆成名次和总人数) */
  format?: ValueFormat;
  confidence?: Confidence;
}

const PHONE_RE = /phone|mobile|telephone|\bcell\b|contact (number|no)/;
const PHONE_NOT = /alternat|secondary|other|office|work|home phone|fax/;

const PERSONAL_RULES: Rule[] = [
  { re: /^(salutation|title|prefix|honorific)$|salutation/, path: 'personal.salutation' },
  { re: /name (as|exactly as) (in|on|per|shown|printed)|as (per|in|on) (your )?(passport|national id|nric|identity|ic\b)|passport name|name in passport/, path: 'personal.passportName' },
  { re: /first name|given name|forename|first \/ given/, path: 'personal.firstName' },
  { re: /middle name/, path: 'personal.middleName' },
  { re: /last name|family name|surname/, path: 'personal.lastName' },
  { re: /preferred (first )?name|nickname|chosen name/, path: 'personal.preferredName' },
  { re: /native (language )?name|name in (native|chinese)|chinese name|chinese characters|中文名/, path: 'personal.nativeName' },
  { re: /(full|legal) name|^name$|^your name$|applicant name/, path: 'personal.firstName', fullName: true, confidence: 'medium' },
  // NUS 有必填的 "Alternate Personal Email Address":要的是另一个邮箱,不能填主邮箱
  { re: /e-?mail/, not: /alternat|secondary|other|backup|additional/, path: 'personal.email' },
  { re: PHONE_RE, not: PHONE_NOT, path: 'personal.phone', phone: true },
  { re: /date of birth|birth ?date|\bdob\b|birthday|出生日期/, path: 'personal.birthDate', date: true },
  { re: /gender|\bsex\b/, path: 'personal.gender' },
  // "Dual Citizenship (Skip if not applicable)" 问的是第二国籍
  { re: /citizenship|nationality|country of citizen/, not: /dual|second|other|additional/, path: 'personal.citizenship' },
  { re: /country of birth|birth country|born in which country/, path: 'personal.countryOfBirth' },
  { re: /city of birth|birth city|place of birth|birthplace/, path: 'personal.cityOfBirth' },
  { re: /first language|native language|primary language|mother tongue/, path: 'personal.firstLanguage' },
  { re: /\brace\b|ethnicity|ethnic group/, path: 'personal.race' },
  { re: /religion/, path: 'personal.religion' },
  { re: /marital|civil status/, path: 'personal.maritalStatus' },
  { re: /linkedin/, path: 'personal.linkedin' },
];

const ADDRESS_RULES: Rule[] = [
  { re: /address line 2|address 2|street 2|apartment|\bapt\b|suite|\bunit\b/, path: 'address.line2' },
  { re: /address line 1|address 1|street|^address$|mailing address|home address|current address|permanent address/, path: 'address.line1', street: true },
  { re: /\bcity\b|\btown\b/, path: 'address.city' },
  { re: /\bstate\b|province|region/, path: 'address.state' },
  { re: /\bzip\b|postal|post code|postcode/, path: 'address.postalCode' },
  { re: /country/, path: 'address.country' },
];

const EDUCATION_RULES: Rule[] = [
  { re: /(degree|graduation|conferr|completion|expected|award).*date|date.*(degree|graduat|conferr|received|awarded|completed)|graduation (year|month)/, path: 'education[].endDate', date: true },
  { re: /\b(start|from|entered|enter|began|begin|commence)\b|date.*(start|entered|began)/, path: 'education[].startDate', date: true },
  { re: /\b(end|to|until|left)\b|date.*(end|left)/, path: 'education[].endDate', date: true },
  { re: /\bcity\b/, path: 'education[].city' },
  { re: /country/, path: 'education[].country' },
  // NUS 的 "UG College" 是大学下属学院(可不填),不是学校名
  { re: /institution|university|college|school( name)?$|name of (school|college|institution)/, not: /^(ug|pg) college$|faculty|division|department/, path: 'education[].institution' },
  { re: /major|field of study|concentration|discipline|area of study|program(me)? of study|specialisation|specialization|subject/, path: 'education[].major' },
  { re: /minor/, path: 'education[].minor' },
  { re: /c?gpa scale|grading scale|scale of|out of|max(imum)?\.? (c?gpa|grade|score|mark)|^scale$|full marks?|total marks?/, path: 'education[].gpaScale' },
  { re: /c?gpa|grade point|cumulative average|average grade|weighted average|average mark|marks (received|obtained|achieved)/, path: 'education[].gpa' },
  { re: /honou?rs|class of (degree|award)|degree class/, path: 'education[].honours' },
  { re: /cohort size|class size|number of students|total (students|number)/, path: 'education[].rank', format: 'rankSize' },
  { re: /\brank/, path: 'education[].rank', format: 'rankPosition' },
  // "Degree Commitment / Format / Location" 问的是全日制、线上线下、校区,不是学位名称
  { re: /degree|diploma|qualification/, not: /commitment|format|location|mode|load|status|type of (study|attendance)/, path: 'education[].degree' },
];

const EXPERIENCE_RULES: Rule[] = [
  { re: /\b(start|from|began|begin)\b/, path: 'experience[].startDate', date: true },
  { re: /\b(end|to|until)\b/, path: 'experience[].endDate', date: true },
  { re: /\bcity\b/, path: 'experience[].city' },
  { re: /country/, path: 'experience[].country' },
  { re: /employer|organi[sz]ation|company|institution|\blab\b|firm/, not: /nature|type of|main activit|industry/, path: 'experience[].organization' },
  { re: /title|position|role|designation/, path: 'experience[].title' },
  { re: /description|duties|responsibilit|summary/, path: 'experience[].description' },
];

const RECOMMENDER_RULES: Rule[] = [
  { re: /^(title|salutation|prefix)$/, path: 'recommenders[].salutation' },
  { re: /first name|given name/, path: 'recommenders[].firstName' },
  { re: /last name|family name|surname/, path: 'recommenders[].lastName' },
  { re: /e-?mail/, path: 'recommenders[].email' },
  { re: /phone|telephone|mobile|contact (number|no)/, path: 'recommenders[].phone' },
  { re: /title|position|designation/, path: 'recommenders[].title' },
  { re: /organi[sz]ation|institution|employer|company|affiliation/, path: 'recommenders[].organization' },
  { re: /relationship/, path: 'recommenders[].relationship' },
  { re: /years? known|how long|known .* years/, path: 'recommenders[].yearsKnown' },
  { re: /\bname\b/, path: 'recommenders[].firstName', fullName: true, confidence: 'medium' },
];

const KIN_RULES: Rule[] = [
  { re: /first name|given name/, path: 'nextOfKin.firstName' },
  { re: /last name|family name|surname/, path: 'nextOfKin.lastName' },
  { re: /relationship/, path: 'nextOfKin.relationship' },
  { re: /e-?mail/, path: 'nextOfKin.email' },
  { re: PHONE_RE, path: 'nextOfKin.phone', phone: true },
  { re: /\bname\b/, path: 'nextOfKin.firstName', fullName: true, confidence: 'medium' },
  // 紧急联系人(通常是父母)的地址多半和本人家庭地址相同,但不一定:把握标低,默认不勾选
  ...ADDRESS_RULES.map((r) => ({ ...r, confidence: 'low' as const })),
];

const AUTOCOMPLETE: Record<string, { path: string; date?: boolean; fullName?: boolean; phone?: boolean }> = {
  'honorific-prefix': { path: 'personal.salutation' },
  'given-name': { path: 'personal.firstName' },
  'additional-name': { path: 'personal.middleName' },
  'family-name': { path: 'personal.lastName' },
  name: { path: 'personal.firstName', fullName: true },
  nickname: { path: 'personal.preferredName' },
  email: { path: 'personal.email' },
  tel: { path: 'personal.phone', phone: true },
  'tel-national': { path: 'personal.phone' },
  bday: { path: 'personal.birthDate', date: true },
  sex: { path: 'personal.gender' },
  'address-line1': { path: 'address.line1' },
  'street-address': { path: 'address.line1' },
  'address-line2': { path: 'address.line2' },
  'address-level2': { path: 'address.city' },
  'address-level1': { path: 'address.state' },
  'postal-code': { path: 'address.postalCode' },
  'country-name': { path: 'address.country' },
  country: { path: 'address.country' },
};

type Export = { path: string; date?: boolean; phone?: boolean; format?: ValueFormat };

/**
 * Slate 表单字段上的 data-export 系统标识。sys: 开头的是 Slate 自带字段,各校通用;
 * sys:field:xxx 是学校自定义字段,含义因校而异,不收录。只收录在 NUS 真实页面上核对过的。
 * 地址、学校所在地这类组合字段的各个部分共用一个标识,交给标签规则区分。
 */
const SLATE_EXPORT: Record<string, Export> = {
  'sys:prefix': { path: 'personal.salutation' },
  'sys:first': { path: 'personal.firstName' },
  'sys:last': { path: 'personal.lastName' },
  'sys:middle': { path: 'personal.middleName' },
  'sys:preferred': { path: 'personal.preferredName' },
  'sys:email': { path: 'personal.email' },
  'sys:birthdate': { path: 'personal.birthDate', date: true },
  'sys:sex': { path: 'personal.gender' },
  'sys:mobile': { path: 'personal.phone', phone: true },
  'sys:citizenship1': { path: 'personal.citizenship' },
  // 学历弹窗
  'sys:school:name': { path: 'education[].institution' },
  'sys:school:type': { path: 'education[].degree' },
  'sys:school:degree': { path: 'education[].degree' },
  'sys:school:gpa': { path: 'education[].gpa' },
  'sys:school:gpascale': { path: 'education[].gpaScale' },
  'sys:school:class_rank': { path: 'education[].rank', format: 'rankPosition' },
  'sys:school:class_size': { path: 'education[].rank', format: 'rankSize' },
  'sys:school:from': { path: 'education[].startDate', date: true },
  'sys:school:to': { path: 'education[].endDate', date: true },
  // 推荐人弹窗
  'sys:app:reference:prefix': { path: 'recommenders[].salutation' },
  'sys:app:reference:first': { path: 'recommenders[].firstName' },
  'sys:app:reference:last': { path: 'recommenders[].lastName' },
  'sys:app:reference:title': { path: 'recommenders[].title' },
  'sys:app:reference:company': { path: 'recommenders[].organization' },
  'sys:app:reference:email': { path: 'recommenders[].email' },
  'sys:app:reference:phone': { path: 'recommenders[].phone', phone: true },
  // 紧急联系人弹窗
  'sys:relationship:first': { path: 'nextOfKin.firstName' },
  'sys:relationship:last': { path: 'nextOfKin.lastName' },
  'sys:relationship:type': { path: 'nextOfKin.relationship' },
  'sys:relationship:email': { path: 'nextOfKin.email' },
  'sys:relationship:phone': { path: 'nextOfKin.phone', phone: true },
};

const TEST_TYPES: [RegExp, keyof Profile['tests']][] = [
  [/toefl/, 'toefl'],
  [/ielts/, 'ielts'],
  [/\bgre\b/, 'gre'],
  [/gmat/, 'gmat'],
  [/duolingo|\bdet\b/, 'duolingo'],
];

function testRule(f: FieldDescriptor): { path: string; date: boolean } | null {
  const label = normLabel(f.label);
  if (/percentile|%/.test(label)) return null;
  const all = `${f.section} ${f.label} ${f.hint}`.toLowerCase();
  const type = TEST_TYPES.find(([re]) => re.test(label))?.[1] ?? TEST_TYPES.find(([re]) => re.test(all))?.[1];
  if (!type) return null;
  if (/date|taken|administ/.test(label)) return { path: `tests.${type}.date`, date: true };
  if (/registration|appointment|\btrf\b|candidate (id|number)|reg(\.|istration)? ?(no|number|#)/.test(label))
    return { path: `tests.${type}.registrationNumber`, date: false };
  const parts: [RegExp, string][] = [
    [/reading/, 'reading'],
    [/listening/, 'listening'],
    [/speaking/, 'speaking'],
    [/analytical writing|\bawa\b|writing/, 'writing'],
    [/verbal/, 'verbal'],
    [/quant/, 'quant'],
    [/total|overall|composite|band|score/, 'total'],
  ];
  const part = parts.find(([re]) => re.test(label))?.[1];
  return part ? { path: `tests.${type}.${part}`, date: false } : null;
}

/** 字段要求 "+国家码-号码" 格式 */
const wantsIntlPhone = (f: FieldDescriptor) =>
  /country code|\+\s*\d{1,3}\s*-\s*\d|international format/i.test(`${f.label} ${f.placeholder} ${f.help}`);

function decisionFor(
  f: FieldDescriptor,
  path: string,
  opts: { date?: boolean; fullName?: boolean; phone?: boolean; street?: boolean; format?: ValueFormat },
  ropts: RuleOptions,
): MappingDecision {
  let format: ValueFormat = 'raw';
  if (opts.format) format = opts.format;
  else if (opts.fullName) format = 'fullName';
  else if (opts.date) format = inferDateFormat(f, ropts.dayFirst);
  else if (opts.phone && wantsIntlPhone(f)) format = 'phoneIntl';
  else if (opts.street && f.kind === 'textarea') format = 'fullStreet';
  return { profilePath: path, format };
}

/** 按序号或出现次数给列表项分配下标:第二个 "Institution" 字段对应 education[1] */
class IndexAllocator {
  private seen = new Map<string, number>();
  next(f: FieldDescriptor, key: string): number {
    const explicit = explicitIndex(f);
    if (explicit !== null) return explicit;
    const n = this.seen.get(key) ?? 0;
    this.seen.set(key, n + 1);
    return n;
  }
}

function customMatch(f: FieldDescriptor, profile: Profile): RuleHit | null {
  const label = norm(f.label);
  if (!label) return null;
  const idx = profile.custom.findIndex((c) => {
    const cl = norm(c.label);
    return cl.length >= 3 && c.value.trim() !== '' && (cl === label || label.includes(cl));
  });
  if (idx < 0) return null;
  return {
    decision: { profilePath: `custom[${idx}].value`, format: 'raw' },
    confidence: norm(profile.custom[idx].label) === label ? 'high' : 'medium',
    reason: tr(`Label matches custom field "${profile.custom[idx].label}"`, `标签对应自定义字段「${profile.custom[idx].label}」`),
  };
}

/** 对一批字段做规则匹配,返回 fieldId → 命中结果;没命中的不在结果里 */
export function matchByRules(fields: FieldDescriptor[], profile: Profile, ropts: RuleOptions = {}): Map<string, RuleHit> {
  const hits = new Map<string, RuleHit>();
  const alloc = new IndexAllocator();

  for (const f of fields) {
    if (f.sensitive || f.kind === 'checkbox') continue;
    const ctx = contextOf(f);
    const label = normLabel(f.label);

    const custom = customMatch(f, profile);
    if (custom) {
      hits.set(f.id, custom);
      continue;
    }

    // 申请人本人的标识(sys:first 等)出现在推荐人、紧急联系人区块里时不可信;列表项和紧急联系人的标识本身就说明了归属
    const slate = SLATE_EXPORT[f.hint.toLowerCase()];
    const ownerless = slate && (slate.path.includes('[]') || slate.path.startsWith('nextOfKin.'));
    if (slate && (ownerless || (ctx !== 'recommender' && ctx !== 'kin')) && (!slate.date || dateLike(f))) {
      const path = slate.path.includes('[]') ? slate.path.replace('[]', `[${alloc.next(f, slate.path)}]`) : slate.path;
      hits.set(f.id, { decision: decisionFor(f, path, slate, ropts), confidence: 'high', reason: tr(`Slate field ID ${f.hint}`, `Slate 字段标识 ${f.hint}`) });
      continue;
    }

    // autocomplete 属性最可靠,但推荐人、紧急联系人区块里的 given-name 不是申请人本人
    const ac = AUTOCOMPLETE[f.autocomplete.toLowerCase().split(/\s+/).pop() ?? ''];
    if (ac && ctx !== 'recommender' && ctx !== 'kin') {
      hits.set(f.id, { decision: decisionFor(f, ac.path, ac, ropts), confidence: 'high', reason: `autocomplete="${f.autocomplete}"` });
      continue;
    }

    if (ctx === 'test') {
      const t = testRule(f);
      if (t) {
        hits.set(f.id, { decision: decisionFor(f, t.path, t, ropts), confidence: 'high', reason: tr('Test scores section', '标化成绩区块') });
        continue;
      }
    }

    const ruleSets: Rule[][] =
      ctx === 'kin' ? [KIN_RULES]
      : ctx === 'recommender' ? [RECOMMENDER_RULES]
      : ctx === 'education' ? [EDUCATION_RULES]
      : ctx === 'experience' ? [EXPERIENCE_RULES]
      : ctx === 'address' ? [ADDRESS_RULES, PERSONAL_RULES]
      : [PERSONAL_RULES, ADDRESS_RULES];

    const tryMatch = (text: string, viaName: boolean): boolean => {
      if (!text) return false;
      for (const rules of ruleSets) {
        const rule = rules.find((r) => r.re.test(text) && !r.not?.test(text) && (!r.date || dateLike(f)));
        if (!rule) continue;
        let path = rule.path;
        if (path.includes('[]')) path = path.replace('[]', `[${alloc.next(f, rule.path)}]`);
        hits.set(f.id, {
          decision: decisionFor(f, path, rule, ropts),
          confidence: viaName ? 'medium' : rule.confidence ?? 'high',
          reason: viaName ? tr(`Field name "${f.name}"`, `字段名 "${f.name}"`) : tr(`Label "${f.label}"`, `标签「${f.label}」`),
        });
        return true;
      }
      return false;
    };

    if (tryMatch(label, false)) continue;
    // 拆开的日期:区块标题是 "Birth Date",标签只有 "Month" / "Day" / "Year"
    if (/^(month|day|year|mm|dd|yyyy)$/.test(label)) {
      const inner = (f.section.split(' › ').pop() ?? '').toLowerCase();
      if (inner && tryMatch(`${inner} ${label}`, false)) continue;
    }
    if (!label) tryMatch(f.name.toLowerCase().replace(/[_\-[\]]+/g, ' ') || f.placeholder.toLowerCase(), true);
  }
  return hits;
}
