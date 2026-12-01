import type {
  Confidence,
  FieldDescriptor,
  MappingDecision,
  MappingResult,
  MappingSource,
  MappingStatus,
  ValueFormat,
} from '../types';
import type { Profile } from '../profile/schema';
import { getByPath, getString, flattenProfile, labelForPath } from '../profile/paths';
import { formatValue, isDateFormat, valueCandidates } from './format';
import { contextOf, matchByRules, needsUser } from './heuristics';
import { matchOption, norm } from './options';
import { listRootOf, pickDialogEntry, withIndex, type DialogPick, type ListRoot } from './lists';
import { tr } from '../i18n';

// 映射引擎:敏感字段 → 用户手动修正 → 规则 → 需本人处理 → 缓存的 AI 结果 → AI。
// AI 只能从档案里已有的项里选,不能自己编值;结果在这里逐条校验。

export interface LlmDecision {
  fieldId: string;
  action: 'fill' | 'needs_user' | 'skip';
  profilePath: string | null;
  format: ValueFormat | null;
  optionValue: string | null;
  confidence: Confidence;
  reason: string;
}

export interface LlmContext {
  /** 页面上打开的弹窗这次对应档案列表里的第几条,例如 { recommenders: 1 } */
  dialogEntries: Partial<Record<ListRoot, number>>;
}

export type LlmMapper = (fields: FieldDescriptor[], profile: Profile, ctx?: LlmContext) => Promise<LlmDecision[]>;

export interface CacheEntry {
  status: 'fill' | 'needs_user';
  decision: MappingDecision | null;
  confidence: Confidence;
  reason: string;
  source: 'llm' | 'user';
  updatedAt: number;
}

/** 一个网站(域名)下,字段 key → 映射决定 */
export type HostCache = Record<string, CacheEntry>;

/** 同一页面上完全相同的字段(比如两个 "Institution")用出现次序区分 */
export function fieldKeys(fields: FieldDescriptor[]): Map<string, string> {
  const counts = new Map<string, number>();
  const keys = new Map<string, string>();
  for (const f of fields) {
    const base = [f.kind, norm(f.name), norm(f.label), norm(f.section)].join('|');
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    keys.set(f.id, `${base}#${n}`);
  }
  return keys;
}

type Resolved =
  | { ok: true; value: string; displayValue: string }
  | { ok: false; reason: string; code: 'missing' | 'empty' | 'no_option' | 'invalid' | 'too_long' };

const TRUE_RE = /^(true|yes|y|1|是)$/i;
const FALSE_RE = /^(false|no|n|0|否)$/i;

/** 按映射决定从档案取值、转格式、对选项 */
export function resolveDecision(f: FieldDescriptor, d: MappingDecision, profile: Profile): Resolved {
  if (getByPath(profile, d.profilePath) === undefined) {
    const list = d.profilePath.match(/^(\w+)\[(\d+)\]/);
    return {
      ok: false,
      code: 'missing',
      reason: list
        ? tr(`The profile has no ${labelForPath(d.profilePath).split(' · ')[0]}`, `档案里没有${labelForPath(d.profilePath).split(' · ')[0]}`)
        : tr(`The profile has no entry "${d.profilePath}"`, `档案里没有「${d.profilePath}」这一项`),
    };
  }
  const raw = getString(profile, d.profilePath);
  const formatted = formatValue(profile, d.profilePath, d.format);
  if (!formatted) {
    const label = labelForPath(d.profilePath, profile);
    return { ok: false, code: 'empty', reason: tr(`"${label}" is empty in the profile`, `档案里「${label}」是空的`) };
  }

  if (f.kind === 'select' || f.kind === 'radio') {
    if (d.optionValue && d.profileValueAtDecision === raw) {
      const opt = f.options.find((o) => o.value === d.optionValue);
      if (opt) return { ok: true, value: opt.value, displayValue: opt.label };
    }
    const candidates = isDateFormat(d.format) ? valueCandidates(raw, d.format) : [formatted];
    const opt = matchOption(f.options, candidates);
    if (!opt) return { ok: false, code: 'no_option', reason: tr(`No option matches "${formatted}"`, `选项里找不到和「${formatted}」对应的`) };
    return { ok: true, value: opt.value, displayValue: opt.label };
  }

  if (f.kind === 'checkbox') {
    if (TRUE_RE.test(formatted)) return { ok: true, value: 'true', displayValue: tr('Checked', '勾选') };
    if (FALSE_RE.test(formatted)) return { ok: true, value: 'false', displayValue: tr('Unchecked', '不勾选') };
    return { ok: false, code: 'invalid', reason: tr(`"${formatted}" is not a yes/no value`, `「${formatted}」不是是/否值`) };
  }

  if (f.maxLength && formatted.length > f.maxLength) {
    return {
      ok: false,
      code: 'too_long',
      reason: tr(
        `The value has ${formatted.length} characters, more than the field's limit of ${f.maxLength}`,
        `内容有 ${formatted.length} 个字符,超过字段上限 ${f.maxLength}`,
      ),
    };
  }
  return { ok: true, value: formatted, displayValue: formatted };
}

function result(
  f: FieldDescriptor,
  status: MappingStatus,
  reason: string,
  extra: Partial<MappingResult> = {},
): MappingResult {
  return {
    fieldId: f.id,
    status,
    source: null,
    decision: null,
    value: '',
    displayValue: '',
    confidence: 'low',
    reason,
    ...extra,
  };
}

function filled(
  f: FieldDescriptor,
  d: MappingDecision,
  r: { value: string; displayValue: string },
  source: MappingSource,
  confidence: Confidence,
  reason: string,
): MappingResult {
  const out: MappingResult = { fieldId: f.id, status: 'fill', source, decision: d, value: r.value, displayValue: r.displayValue, confidence, reason };
  // 学校名这类搜索框:网站往往要求从建议里选中,背后还有一个隐藏的编号字段。地址框也常带建议,但不选也行
  if (f.combobox && f.kind !== 'textarea')
    out.note = tr(
      'This box has search suggestions: after filling, pick one of the suggestions from the dropdown on the page',
      '这是带搜索建议的输入框:填入后请在页面上从下拉建议里点选一项',
    );
  return out;
}

export interface EngineOptions {
  cache: HostCache;
  llm?: LlmMapper | null;
  /** 没有格式提示的日期按 日/月/年 填 */
  dayFirst?: boolean;
  /** 弹窗以外的页面文字,用来判断弹窗该填档案里的第几条 */
  listedText?: string;
}

export interface EngineOutput {
  results: MappingResult[];
  /** 需要写回缓存的新条目(AI 新给出的映射) */
  newCache: HostCache;
  llmFieldCount: number;
  llmError?: string;
  /** 页面上有弹窗时,每类列表这次填的是第几条 */
  dialogPicks: Partial<Record<ListRoot, DialogPick>>;
}

/** 选项会随别的字段变化的下拉框:省/州跟着国家变,或者现在还没有真实选项 */
function dependsOnOtherField(f: FieldDescriptor, d: MappingDecision): boolean {
  const real = f.options.filter((o) => o.value.trim() && !/^(select|choose|please select|--|请选择)/i.test(o.label.trim()));
  return /\.state$/.test(d.profilePath) || real.length <= 1;
}

/** 弹窗字段的映射存进缓存时去掉下标:同一个弹窗下次可能用来填另一条 */
export function cacheableDecision(f: FieldDescriptor, d: MappingDecision): MappingDecision {
  return f.inDialog && listRootOf(d.profilePath) ? { ...d, profilePath: withIndex(d.profilePath, '*') } : d;
}

export async function mapFields(fields: FieldDescriptor[], profile: Profile, opts: EngineOptions): Promise<EngineOutput> {
  const keys = fieldKeys(fields);
  const ruleHits = matchByRules(fields, profile, { dayFirst: opts.dayFirst });
  const results = new Map<string, MappingResult>();
  const pending: FieldDescriptor[] = [];
  const pendingNotes = new Map<string, string>();
  const pendingRetry = new Set<string>();

  // 弹窗里的列表字段:统一改成这次要填的那一条
  const picks: Partial<Record<ListRoot, DialogPick>> = {};
  const forDialog = (f: FieldDescriptor, d: MappingDecision): MappingDecision => {
    const root = listRootOf(d.profilePath);
    if (!f.inDialog || !root) return d;
    picks[root] ??= pickDialogEntry(root, profile, f.section.split(' › ')[0], opts.listedText ?? '');
    return { ...d, profilePath: withIndex(d.profilePath, picks[root]!.index) };
  };

  for (const f of fields) {
    const key = keys.get(f.id)!;
    const cached = opts.cache[key];

    if (f.sensitive) {
      results.set(f.id, result(f, 'sensitive', tr('Sensitive information (ID numbers, bank cards, passwords, etc.); please fill it in yourself', '敏感信息(证件号、银行卡、密码等),请自己填写')));
      continue;
    }

    if (cached?.source === 'user') {
      if (cached.status === 'needs_user' || !cached.decision) {
        results.set(f.id, result(f, 'needs_user', tr('You marked this one to fill in yourself', '你标记了这一项自己填'), { source: 'user' }));
        continue;
      }
      const d = forDialog(f, cached.decision);
      const r = resolveDecision(f, d, profile);
      results.set(
        f.id,
        r.ok
          ? filled(f, d, r, 'user', 'high', tr('Using your earlier manual setting', '按你之前的手动设置'))
          : result(f, 'skip', r.reason, { source: 'user', decision: d, retryable: r.code === 'no_option' && dependsOnOtherField(f, d) }),
      );
      continue;
    }

    const hit = ruleHits.get(f.id);
    if (hit) {
      const d = forDialog(f, hit.decision);
      const r = resolveDecision(f, d, profile);
      if (r.ok) {
        results.set(f.id, filled(f, d, r, 'rule', hit.confidence, hit.reason));
        continue;
      }
      // 规则认出了字段但取不到值:档案缺这项就直接说明,选项对不上再交给 AI
      if (r.code !== 'no_option') {
        results.set(f.id, result(f, 'skip', r.reason, { source: 'rule', decision: d }));
        continue;
      }
      pendingNotes.set(f.id, r.reason);
      if (dependsOnOtherField(f, d)) pendingRetry.add(f.id);
    }

    const nu = needsUser(f);
    if (nu) {
      results.set(f.id, result(f, 'needs_user', nu));
      continue;
    }
    if (f.kind === 'checkbox') {
      results.set(f.id, result(f, 'needs_user', tr('Please confirm checkboxes yourself', '勾选项请你自己确认')));
      continue;
    }

    if (cached?.source === 'llm') {
      if (cached.status === 'needs_user') {
        results.set(f.id, result(f, 'needs_user', cached.reason, { source: 'cache' }));
        continue;
      }
      if (cached.decision) {
        const d = forDialog(f, cached.decision);
        const r = resolveDecision(f, d, profile);
        if (r.ok) {
          results.set(f.id, filled(f, d, r, 'cache', cached.confidence, cached.reason));
          continue;
        }
      }
    }

    // 文本框里已有内容是用户填的,不动;下拉框的已有值多半只是默认值,照常交给 AI
    if (f.currentValue.trim() && !hit && !['select', 'radio'].includes(f.kind)) {
      results.set(f.id, result(f, 'skip', tr('The page already has a value; left unchanged', '页面上已有内容,未改动')));
      continue;
    }
    pending.push(f);
  }

  const newCache: HostCache = {};
  let llmError: string | undefined;

  if (pending.length && opts.llm) {
    const validPaths = new Set(flattenProfile(profile).map((e) => e.path));
    const byId = new Map(pending.map((f) => [f.id, f]));
    // 先确定弹窗对应第几条,告诉 AI,让它按那一条来选选项
    const CTX_ROOT: Record<string, ListRoot> = { recommender: 'recommenders', education: 'education', experience: 'experience' };
    for (const f of pending) {
      const root = f.inDialog ? CTX_ROOT[contextOf(f)] : undefined;
      if (root) picks[root] ??= pickDialogEntry(root, profile, f.section.split(' › ')[0], opts.listedText ?? '');
    }
    const dialogEntries = Object.fromEntries(Object.entries(picks).map(([k, v]) => [k, v!.index])) as LlmContext['dialogEntries'];
    try {
      const decisions = await opts.llm(pending, profile, { dialogEntries });
      for (const d of decisions) {
        const f = byId.get(d.fieldId);
        if (!f || results.has(f.id)) continue;
        const key = keys.get(f.id)!;
        if (d.action === 'needs_user') {
          results.set(f.id, result(f, 'needs_user', d.reason, { source: 'llm' }));
          newCache[key] = { status: 'needs_user', decision: null, confidence: d.confidence, reason: d.reason, source: 'llm', updatedAt: Date.now() };
          continue;
        }
        if (d.action === 'skip' || !d.profilePath) {
          results.set(f.id, result(f, 'skip', d.reason || tr('No matching information in the profile', '档案里没有对应信息'), { source: 'llm' }));
          continue;
        }
        const path = forDialog(f, { profilePath: d.profilePath, format: 'raw' }).profilePath;
        if (!validPaths.has(path)) {
          const why = tr(
            `The AI chose profile entry "${d.profilePath}", which doesn't exist or is empty; ignored`,
            `AI 给出的档案项「${d.profilePath}」不存在或为空,已忽略`,
          );
          results.set(f.id, result(f, 'skip', why, { source: 'llm' }));
          continue;
        }
        // AI 选的条目和弹窗实际对应的不是同一条时,它挑的选项是按别的条目选的,不能用
        const optionOk = (!d.optionValue || f.options.some((o) => o.value === d.optionValue)) && path === d.profilePath;
        const decision: MappingDecision = {
          profilePath: path,
          format: d.format ?? 'raw',
          optionValue: optionOk ? d.optionValue : null,
          profileValueAtDecision: getString(profile, path),
        };
        const r = resolveDecision(f, decision, profile);
        if (!r.ok) {
          results.set(f.id, result(f, 'skip', r.reason, { source: 'llm', decision, retryable: r.code === 'no_option' && dependsOnOtherField(f, decision) }));
          continue;
        }
        results.set(f.id, filled(f, decision, r, 'llm', d.confidence, d.reason));
        newCache[key] = {
          status: 'fill',
          decision: cacheableDecision(f, decision),
          confidence: d.confidence,
          reason: d.reason,
          source: 'llm',
          updatedAt: Date.now(),
        };
      }
    } catch (e) {
      llmError = e instanceof Error ? e.message : String(e);
    }
  }

  const ordered = fields.map((f) => {
    const r = results.get(f.id);
    if (r) return r;
    const note = pendingNotes.get(f.id);
    const retryable = pendingRetry.has(f.id);
    if (llmError) return result(f, 'skip', tr(`AI mapping failed: ${llmError}`, `AI 映射失败:${llmError}`), { retryable });
    if (!opts.llm) return result(f, 'skip', note ?? tr("The rules didn't recognize this field (AI is off)", '规则没认出这个字段(未启用 AI)'), { retryable });
    return result(f, 'skip', note ?? tr('The AI returned no result', 'AI 没有给出结果'), { retryable });
  });

  return { results: ordered, newCache, llmFieldCount: opts.llm ? pending.length : 0, llmError, dialogPicks: picks };
}

/** 用户在预览里手动改了映射:生成一条覆盖缓存 */
export function userOverride(decision: MappingDecision | null, status: 'fill' | 'needs_user'): CacheEntry {
  return { status, decision, confidence: 'high', reason: tr('Manual setting', '手动设置'), source: 'user', updatedAt: Date.now() };
}
