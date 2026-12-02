import { useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import type { FieldDescriptor, FillOutcome, HighlightState, MappingDecision, MappingResult } from '../../src/types';
import type { Profile } from '../../src/profile/schema';
import { flattenProfile, labelForPath } from '../../src/profile/paths';
import { cacheableDecision, fieldKeys, mapFields, resolveDecision, userOverride } from '../../src/mapping/engine';
import { dayFirstForHost, inferDateFormat } from '../../src/mapping/format';
import { listRootOf, withIndex, type DialogPick, type ListRoot } from '../../src/mapping/lists';
import { makeLlmMapper } from '../../src/mapping/llm';
import { describeError } from '../../src/llm/client';
import { makeLlm } from '../../src/llm/structured';
import { useManualBridge } from './ManualDialog';
import {
  checkLength,
  lengthLimit,
  reviseAnswer,
  suggestAnswer,
  suggestable,
  wordCount,
  type RevisionTurn,
  type SuggestInput,
  type Suggestion,
} from '../../src/llm/suggest';
import { appendNote } from '../../src/materials';
import { isManual, llmEnabled } from '../../src/settings';
import {
  loadHostCache,
  loadMaterials,
  loadProfile,
  loadSchools,
  loadSettings,
  mergeHostCache,
  saveMaterials,
  saveSchools,
} from '../../src/storage';
import { emptySchool, hostOf, newId, schoolForUrl } from '../../src/tracker/types';
import {
  clearPage,
  currentTarget,
  describePageError,
  fillPage,
  focusOnPage,
  highlightPage,
  scanPage,
} from '../../src/page';
import { Badge, Button, Card, Input, Notice, Select, TextArea, cx, seconds, useElapsed } from './ui';
import type { TabId } from './App';
import { getLang, tr } from '../../src/i18n';

type Phase = 'idle' | 'scanning' | 'mapping' | 'ready' | 'filling';

interface ScanState {
  tabId: number;
  url: string;
  title: string;
  host: string;
  fields: FieldDescriptor[];
  keys: Map<string, string>;
  results: MappingResult[];
  profile: Profile;
  llmUsed: boolean;
  llmFieldCount: number;
  llmError?: string;
  dayFirst: boolean;
  dialogPicks: Partial<Record<ListRoot, DialogPick>>;
}

const listTitles = (): Record<ListRoot, string> => ({
  education: tr('education entry', '教育经历'),
  experience: tr('experience entry', '工作/科研经历'),
  recommenders: tr('recommender', '推荐人'),
});

/** 草稿的一个版本,turns 是得到这一版之前的改写记录 */
interface Version {
  text: string;
  turns: RevisionTurn[];
  label: string;
}

/** 问答题的 AI 草稿 */
interface Draft {
  loading: boolean;
  error?: string;
  suggestion?: Suggestion;
  /** 用户可以直接改的草稿文字 */
  text: string;
  filled?: boolean;
  versions: Version[];
  /** 当前基于哪一版 */
  at: number;
  /** 改写输入框里的文字 */
  instruction: string;
  /** 改写时补充的信息也记进资料库的补充说明 */
  remember: boolean;
}

const EMPTY_DRAFT: Draft = { loading: false, text: '', versions: [], at: 0, instruction: '', remember: false };

/** 常用改写要求:按钮上的文字跟随界面语言,发给模型的是明确的英文要求 */
const quickRevisions = (): [string, string][] => [
  [tr('More concise', '更简洁'), 'Make it more concise: cut filler and repetition, keep every key fact.'],
  [tr('More specific', '更具体'), 'Make it more specific: replace general statements with concrete details from my materials.'],
  [tr('More formal', '更正式'), 'Use a more formal, academic tone.'],
  [tr('More on research', '多讲科研'), 'Put more weight on my research experience.'],
];

function entryLabel(profile: Profile, root: ListRoot, i: number): string {
  if (root === 'education') {
    const e = profile.education[i];
    return [e.institution, e.degree].filter(Boolean).join(' · ') || tr('(empty)', '(未填写)');
  }
  if (root === 'experience') {
    const e = profile.experience[i];
    return [e.organization, e.title].filter(Boolean).join(' · ') || tr('(empty)', '(未填写)');
  }
  const r = profile.recommenders[i];
  return [`${r.firstName} ${r.lastName}`.trim(), r.organization].filter(Boolean).join(' · ') || tr('(empty)', '(未填写)');
}

const sourceLabels = (): Record<string, string> => ({
  rule: tr('Rule', '规则'),
  llm: 'AI',
  cache: tr('Memory', '记忆'),
  user: tr('Manual', '手动'),
  adapter: tr('Platform', '平台'),
});
const confidenceLabels = () => ({
  high: tr('High confidence', '把握高'),
  medium: tr('Medium confidence', '把握中'),
  low: tr('Low confidence', '把握低'),
});
const CONF_TONE = { high: 'green', medium: 'blue', low: 'yellow' } as const;

const SELF = '__self__';
const FULLNAME = '__fullname__';

const isDatePath = (p: string) => /(date|Date)$/.test(p);

/** 下拉框、单选上已有的值多半是页面默认值(比如 Slate 的国家默认选 Singapore),和档案不同就照档案改 */
const PRESET_KINDS = new Set(['select', 'radio', 'checkbox']);

function defaultIncluded(results: MappingResult[], fields: Map<string, FieldDescriptor>): Set<string> {
  const ids = results
    .filter((r) => {
      const f = fields.get(r.fieldId)!;
      const current = f.currentValue.trim();
      return r.status === 'fill' && r.confidence !== 'low' && (!current || PRESET_KINDS.has(f.kind)) && current !== r.value;
    })
    .map((r) => r.fieldId);
  return new Set(ids);
}

export default function FillTab({ onGoto }: { onGoto: (t: TabId) => void }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [scan, setScan] = useState<ScanState | null>(null);
  const [include, setInclude] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [outcomes, setOutcomes] = useState<Record<string, FillOutcome>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [hasMaterials, setHasMaterials] = useState(true);
  const [manualMode, setManualMode] = useState(false);
  const bridge = useManualBridge();

  const fieldsById = useMemo(() => new Map(scan?.fields.map((f) => [f.id, f]) ?? []), [scan]);

  // 切换标签页或页面跳转后,之前的扫描结果就不对应当前页面了
  useEffect(() => {
    if (!scan) return;
    const onActivated = (info: { tabId: number }) => setStale(info.tabId !== scan.tabId);
    const onUpdated = (tabId: number, info: { status?: string }) => {
      if (tabId === scan.tabId && info.status === 'loading') setStale(true);
    };
    browser.tabs.onActivated.addListener(onActivated);
    browser.tabs.onUpdated.addListener(onUpdated);
    return () => {
      browser.tabs.onActivated.removeListener(onActivated);
      browser.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [scan]);

  /** askAi:复制粘贴方式下扫描时不自动问 AI,用户点「让 Claude/ChatGPT 识别」时再带上 */
  async function runScan(askAi = false) {
    setError('');
    setNotice('');
    setOutcomes({});
    setEdits({});
    setEditing(null);
    setPhase('scanning');
    try {
      const target = await currentTarget();
      if (!target) throw new Error(tr("Can't find the current tab", '找不到当前标签页'));
      const page = await scanPage(target.tabId);
      // 同一页面重新扫描时字段编号不变,已经写好的草稿留着
      if (!scan || scan.tabId !== target.tabId || scan.url !== page.url) setDrafts({});
      await clearPage(target.tabId);
      if (!page.fields.length) {
        setScan(null);
        setNotice(tr('No fillable fields found on this page.', '这个页面上没有找到可以填写的字段。'));
        setPhase('idle');
        return;
      }
      const [profile, settings, materials] = await Promise.all([loadProfile(), loadSettings(), loadMaterials()]);
      setHasMaterials(materials.files.length > 0 || !!materials.notes.trim());
      const host = hostOf(page.url) || 'local';
      const cache = await loadHostCache(host);
      const manual = isManual(settings);
      setManualMode(manual);
      const useLlm = llmEnabled(settings) && (!manual || askAi);
      const dayFirst = dayFirstForHost(host);
      setPhase('mapping');
      const out = await mapFields(page.fields, profile, {
        cache,
        llm: useLlm ? makeLlmMapper(makeLlm(settings, bridge)) : null,
        dayFirst,
        listedText: page.listedText,
      });
      await mergeHostCache(host, out.newCache);
      const byId = new Map(page.fields.map((f) => [f.id, f]));
      setScan({
        tabId: target.tabId,
        url: page.url,
        title: page.title,
        host,
        fields: page.fields,
        keys: fieldKeys(page.fields),
        results: out.results,
        profile,
        llmUsed: useLlm,
        llmFieldCount: out.llmFieldCount,
        llmError: out.llmError,
        dayFirst,
        dialogPicks: out.dialogPicks,
      });
      setInclude(defaultIncluded(out.results, byId));
      setStale(false);
      setPhase('ready');
    } catch (e) {
      setError(describePageError(e));
      setPhase('idle');
    }
  }

  async function runFill() {
    if (!scan) return;
    setError('');
    setNotice('');
    setPhase('filling');
    try {
      const rows = scan.results.filter((r) => r.status === 'fill' && include.has(r.fieldId));
      const { outcomes: outs, newFields } = await fillPage(
        scan.tabId,
        rows.map((r) => ({ fieldId: r.fieldId, value: edits[r.fieldId] ?? r.value })),
      );
      const byResult = new Map(scan.results.map((r) => [r.fieldId, r]));
      const states: Record<string, HighlightState> = {};
      for (const o of outs) {
        const r = byResult.get(o.fieldId);
        states[o.fieldId] = !o.ok ? 'attention' : r?.confidence === 'low' || r?.note ? 'low' : 'filled';
      }
      for (const r of scan.results) {
        const f = fieldsById.get(r.fieldId)!;
        if (r.status === 'needs_user' || r.status === 'sensitive') states[r.fieldId] = 'attention';
        else if (r.status === 'skip' && f.required && !f.currentValue.trim()) states[r.fieldId] = 'attention';
      }
      await highlightPage(scan.tabId, states);
      setOutcomes(Object.fromEntries(outs.map((o) => [o.fieldId, o])));
      const ok = outs.filter((o) => o.ok).length;
      const failed = outs.length - ok;
      const retry = scan.results.filter((r) => r.retryable).length;
      const pick = scan.results.filter((r) => r.note && r.status === 'fill' && include.has(r.fieldId)).length;
      setNotice(
        tr(
          `Filled ${ok} ${ok === 1 ? 'field' : 'fields'}${failed ? `; ${failed} could not be filled (see the red notes below)` : ''}. `,
          `已填入 ${ok} 项${failed ? `,${failed} 项没填进去(见下方红字)` : ''}。`,
        ) +
          (newFields
            ? tr(
                `${newFields} new ${newFields === 1 ? 'field' : 'fields'} appeared on the page after filling (questions that show up only after certain choices). Click "Scan again" to fill them. `,
                `填完后页面上新出现了 ${newFields} 个字段(选了某些选项才显示的问题),请再点一次「重新扫描」补填。`,
              )
            : retry
              ? tr(
                  `${retry} more ${retry === 1 ? 'dropdown has' : 'dropdowns have'} no matching option yet; the options may update once fields like country are filled. Click "Scan again" to fill them. `,
                  `另有 ${retry} 个下拉框暂时没对上选项,可能要等国家等字段填好后选项才更新,请再点一次「重新扫描」补填。`,
                )
              : '') +
          (pick
            ? tr(
                `${pick} ${pick === 1 ? 'box has' : 'boxes have'} search suggestions (such as school name): pick one of the suggestions from the dropdown on the page. `,
                `有 ${pick} 个带搜索建议的输入框(如学校名),请在页面上从下拉建议里点选一项。`,
              )
            : '') +
          tr(
            'On the page, green boxes are filled, yellow ones are uncertain, and red ones need you. When everything looks right, click save or submit on the website yourself.',
            '页面上绿框是已填,黄框是把握不大,红框需要你处理。检查无误后,请自己点网站上的保存或提交。',
          ),
      );
    } catch (e) {
      setError(describePageError(e));
    } finally {
      setPhase('ready');
    }
  }

  async function applyOverride(fieldId: string, choice: string) {
    if (!scan) return;
    const f = fieldsById.get(fieldId)!;
    const key = scan.keys.get(fieldId)!;
    let next: MappingResult;
    if (choice === SELF) {
      await mergeHostCache(scan.host, { [key]: userOverride(null, 'needs_user') });
      next = {
        fieldId,
        status: 'needs_user',
        source: 'user',
        decision: null,
        value: '',
        displayValue: '',
        confidence: 'high',
        reason: tr('You marked this one to fill in yourself', '你标记了这一项自己填'),
      };
    } else {
      const decision: MappingDecision =
        choice === FULLNAME
          ? { profilePath: 'personal.firstName', format: 'fullName' }
          : { profilePath: choice, format: isDatePath(choice) ? inferDateFormat(f, scan.dayFirst) : 'raw' };
      const r = resolveDecision(f, decision, scan.profile);
      if (!r.ok) {
        setError(tr(`Couldn't change it: ${r.reason}`, `没改成:${r.reason}`));
        return;
      }
      await mergeHostCache(scan.host, { [key]: userOverride(cacheableDecision(f, decision), 'fill') });
      next = {
        fieldId,
        status: 'fill',
        source: 'user',
        decision,
        value: r.value,
        displayValue: r.displayValue,
        confidence: 'high',
        reason: tr('Set manually; reused automatically on this website from now on', '手动设置,以后在这个网站自动沿用'),
      };
      setInclude((s) => new Set(s).add(fieldId));
    }
    setEdits(({ [fieldId]: _, ...rest }) => rest);
    setScan({ ...scan, results: scan.results.map((r) => (r.fieldId === fieldId ? next : r)) });
    setEditing(null);
    setError('');
  }

  /** 弹窗对应的条目改成第 index 条:把这类列表字段全部换到那一条重新取值 */
  function switchDialogEntry(root: ListRoot, index: number) {
    if (!scan) return;
    const results = scan.results.map((r) => {
      const f = fieldsById.get(r.fieldId)!;
      if (!f.inDialog || !r.decision || listRootOf(r.decision.profilePath) !== root) return r;
      const decision = { ...r.decision, profilePath: withIndex(r.decision.profilePath, index), optionValue: null };
      const res = resolveDecision(f, decision, scan.profile);
      return res.ok
        ? { ...r, status: 'fill' as const, decision, value: res.value, displayValue: res.displayValue }
        : { ...r, status: 'skip' as const, decision, value: '', displayValue: '', reason: res.reason };
    });
    setEdits({});
    setInclude(defaultIncluded(results, fieldsById));
    setScan({ ...scan, results, dialogPicks: { ...scan.dialogPicks, [root]: { index, reason: tr('You chose this manually', '你手动选择') } } });
  }

  const patchDraft = (fieldId: string, patch: Partial<Draft>) =>
    setDrafts((d) => {
      const prev: Draft = d[fieldId] ?? EMPTY_DRAFT;
      return { ...d, [fieldId]: { ...prev, ...patch } };
    });

  /** 公共部分:读设置和资料,拼出请求输入 */
  async function aiContext(fieldId: string) {
    const [settings, materials] = await Promise.all([loadSettings(), loadMaterials()]);
    if (!llmEnabled(settings))
      throw new Error(
        tr(
          'AI suggestions need an API key, a gateway token or copy & paste mode in Settings, with "Rules only" turned off',
          'AI 建议需要先在「设置」里配置 API key、网关 token 或复制粘贴方式,并关闭「仅规则模式」',
        ),
      );
    const input: SuggestInput = {
      field: fieldsById.get(fieldId)!,
      profile: scan!.profile,
      materials,
      page: { title: scan!.title, host: scan!.host },
    };
    return { settings, materials, input, llm: makeLlm(settings, bridge) };
  }

  async function suggest(fieldId: string) {
    if (!scan) return;
    patchDraft(fieldId, { loading: true, error: undefined });
    try {
      const { input, llm } = await aiContext(fieldId);
      const s = await suggestAnswer(llm, input);
      patchDraft(fieldId, {
        loading: false,
        suggestion: s,
        text: s.answer,
        filled: false,
        versions: [{ text: s.answer, turns: [], label: tr('AI first draft', 'AI 初稿') }],
        at: 0,
        instruction: '',
      });
    } catch (e) {
      patchDraft(fieldId, { loading: false, error: describeError(e) });
    }
  }

  /** 按要求改写当前草稿:手动改过的地方算作一版,改写结果再算一版 */
  async function revise(fieldId: string, instruction: string, fromInput: boolean, label = instruction.trim().slice(0, 24)) {
    const d = drafts[fieldId];
    if (!scan || !d?.suggestion || !instruction.trim() || d.loading) return;
    patchDraft(fieldId, { loading: true, error: undefined });
    try {
      const { materials, input, llm } = await aiContext(fieldId);
      const base = d.versions[d.at];
      let versions = d.versions;
      if (d.text !== base.text) versions = [...versions, { text: d.text, turns: base.turns, label: tr('Your edit', '你改过的') }];
      const turns = [...base.turns, { draft: d.text, instruction: instruction.trim() }];
      const s = await reviseAnswer(llm, input, turns);
      if (fromInput && d.remember) {
        await saveMaterials({ ...materials, notes: appendNote(materials.notes, instruction) });
        setHasMaterials(true);
      }
      versions = [...versions, { text: s.answer, turns, label }];
      patchDraft(fieldId, {
        loading: false,
        suggestion: s,
        text: s.answer,
        filled: false,
        versions,
        at: versions.length - 1,
        instruction: fromInput ? '' : d.instruction,
      });
    } catch (e) {
      patchDraft(fieldId, { loading: false, error: describeError(e) });
    }
  }

  function gotoVersion(fieldId: string, i: number) {
    const d = drafts[fieldId];
    if (!d?.versions[i]) return;
    // 当前这版手动改过还没存:先存成一版,切回来还在
    const base = d.versions[d.at];
    const versions = d.text !== base.text ? [...d.versions, { text: d.text, turns: base.turns, label: tr('Your edit', '你改过的') }] : d.versions;
    patchDraft(fieldId, { versions, at: i, text: versions[i].text, filled: false });
  }

  async function suggestAll(ids: string[]) {
    for (const id of ids) await suggest(id);
  }

  async function fillDraft(fieldId: string) {
    if (!scan) return;
    const d = drafts[fieldId];
    if (!d?.text.trim()) return;
    try {
      const { outcomes: outs } = await fillPage(scan.tabId, [{ fieldId, value: d.text }]);
      const o = outs[0];
      setOutcomes((prev) => ({ ...prev, [fieldId]: o }));
      // AI 草稿一律标黄框:要你读一遍、改成自己的话
      await highlightPage(scan.tabId, { [fieldId]: o?.ok ? 'low' : 'attention' });
      patchDraft(fieldId, { filled: !!o?.ok, error: o?.ok ? undefined : o?.error });
    } catch (e) {
      patchDraft(fieldId, { error: describePageError(e) });
    }
  }

  async function addTodos() {
    if (!scan) return;
    const items = scan.results
      .filter((r) => r.status === 'needs_user')
      .map((r) => fieldsById.get(r.fieldId)!.label || tr('(unlabeled field)', '(无标签字段)'));
    if (!items.length) return;
    const schools = await loadSchools();
    let school = schoolForUrl(schools, scan.url);
    if (!school) {
      school = { ...emptySchool(), name: scan.title.slice(0, 60) || scan.host, portalUrl: scan.url, status: 'in_progress' };
      schools.push(school);
    }
    const existing = new Set(school.todos.map((t) => t.text));
    const fresh = items.filter((t) => !existing.has(t));
    school.todos.push(...fresh.map((text) => ({ id: newId(), text, done: false })));
    await saveSchools(schools);
    setNotice(
      tr(
        `Added ${fresh.length} ${fresh.length === 1 ? 'item' : 'items'} to the to-dos for "${school.name}"${fresh.length < items.length ? ' (the rest were already there)' : ''}.`,
        `已把 ${fresh.length} 项加入「${school.name}」的待办${fresh.length < items.length ? '(其余已经在待办里)' : ''}。`,
      ),
    );
  }

  const busy = phase === 'scanning' || phase === 'mapping' || phase === 'filling';
  const fillRows = scan?.results.filter((r) => r.status === 'fill') ?? [];
  const attentionRows = scan?.results.filter((r) => r.status === 'needs_user' || r.status === 'sensitive') ?? [];
  const skipRows = scan?.results.filter((r) => r.status === 'skip') ?? [];
  const selectedCount = fillRows.filter((r) => include.has(r.fieldId)).length;

  // 档案项的显示名跟随界面语言:语言变了也要重新生成
  const lang = getLang();
  const profileEntries = useMemo(() => (scan ? flattenProfile(scan.profile) : []), [scan, lang]);

  const overrideEditor = (fieldId: string) => (
    <div className="mt-2 flex gap-1">
      <Select
        defaultValue=""
        onChange={(e) => e.target.value && applyOverride(fieldId, e.target.value)}
        aria-label={tr('Which profile item to use', '改成档案里的哪一项')}
      >
        <option value="">{tr('Use a profile item…', '改成档案里的…')}</option>
        <option value={SELF}>{tr("I'll fill this myself (don't auto-fill it again)", '这项我自己填(以后不自动填)')}</option>
        <option value={FULLNAME}>{tr('Full name (first + middle + last)', '全名(名 + 中间名 + 姓)')}</option>
        {profileEntries.map((e) => (
          <option key={e.path} value={e.path}>
            {e.label}:{e.value.slice(0, 30)}
          </option>
        ))}
      </Select>
      <Button variant="ghost" onClick={() => setEditing(null)}>
        {tr('Cancel', '取消')}
      </Button>
    </div>
  );

  const fieldTitle = (f: FieldDescriptor) => (
    <button
      className="text-left font-medium hover:text-blue-600 hover:underline"
      title={tr('Show this field on the page', '在页面上定位这个字段')}
      onClick={() => scan && focusOnPage(scan.tabId, f.id)}
    >
      {f.label || f.name || tr('(unlabeled field)', '(无标签字段)')}
      {f.required && <span className="ml-0.5 text-red-500">*</span>}
    </button>
  );

  const canSuggest = (r: MappingResult) => suggestable(fieldsById.get(r.fieldId)!, r);
  const essayIds = attentionRows.filter((r) => canSuggest(r) && !drafts[r.fieldId]?.suggestion).map((r) => r.fieldId);
  const anyDrafting = Object.values(drafts).some((d) => d.loading);
  const draftSeconds = useElapsed(anyDrafting);
  const scanSeconds = useElapsed(phase === 'scanning' || phase === 'mapping');

  const suggestButton = (r: MappingResult) => {
    const d = drafts[r.fieldId];
    return (
      <button
        className="shrink-0 text-[11px] text-violet-700 hover:underline disabled:opacity-50 dark:text-violet-300"
        disabled={d?.loading}
        onClick={() => suggest(r.fieldId)}
        data-testid={`suggest-${r.fieldId}`}
      >
        {d?.loading ? `${tr('Drafting…', '起草中…')}${seconds(draftSeconds)}` : d?.suggestion ? tr('Redraft', '重新起草') : tr('AI suggestion', 'AI 建议')}
      </button>
    );
  };

  const draftBox = (fieldId: string) => {
    const d = drafts[fieldId];
    if (!d || (!d.suggestion && !d.error)) return null;
    const f = fieldsById.get(fieldId)!;
    const limit = lengthLimit(f);
    const over = checkLength(d.text, limit);
    const count =
      tr(`${wordCount(d.text)} words · ${d.text.length} characters`, `${wordCount(d.text)} 词 · ${d.text.length} 字符`) +
      (limit.maxWords ? tr(` (limit ${limit.maxWords} words)`, `(上限 ${limit.maxWords} 词)`) : '') +
      (limit.maxChars ? tr(` (limit ${limit.maxChars} characters)`, `(上限 ${limit.maxChars} 字符)`) : '');
    return (
      <div className="mt-1.5 space-y-1 rounded border border-violet-200 bg-violet-50/60 p-2 dark:border-violet-800 dark:bg-violet-950/30" data-testid={`draft-${fieldId}`}>
        {d.error && <div className="text-[11px] text-red-600">{d.error}</div>}
        {d.suggestion && (
          <>
            {d.versions.length > 1 && (
              <div className="flex items-center gap-1 text-[11px] text-slate-500">
                <button
                  className="rounded px-1 hover:bg-violet-100 disabled:opacity-30 dark:hover:bg-violet-900"
                  disabled={d.at === 0 || d.loading}
                  onClick={() => gotoVersion(fieldId, d.at - 1)}
                  aria-label={tr('Previous version', '上一版')}
                >
                  ‹
                </button>
                <span data-testid={`version-${fieldId}`}>
                  {tr(`Version ${d.at + 1}/${d.versions.length}`, `第 ${d.at + 1}/${d.versions.length} 版`)}
                </span>
                <button
                  className="rounded px-1 hover:bg-violet-100 disabled:opacity-30 dark:hover:bg-violet-900"
                  disabled={d.at === d.versions.length - 1 || d.loading}
                  onClick={() => gotoVersion(fieldId, d.at + 1)}
                  aria-label={tr('Next version', '下一版')}
                >
                  ›
                </button>
                <span className="truncate text-slate-400">{d.versions[d.at].label}</span>
              </div>
            )}
            <TextArea
              rows={f.kind === 'textarea' ? 6 : 2}
              value={d.text}
              aria-label={tr('AI draft', 'AI 草稿')}
              placeholder={tr('Not found in your materials; see the note below', '资料里找不到这项,见下方说明')}
              disabled={d.loading}
              onChange={(e) => patchDraft(fieldId, { text: e.target.value, filled: false })}
            />
            <div className={cx('text-[11px]', over ? 'text-red-600' : 'text-slate-500')}>{over ? tr(`Too long: ${over.zh}`, `太长了:${over.zh}`) : count}</div>
            {d.suggestion.basis && <div className="text-[11px] text-slate-500">
                {tr('Based on: ', '依据:')}
                {d.suggestion.basis}
              </div>}
            {d.suggestion.missing.length > 0 && (
              <ul className="text-[11px] text-amber-700 dark:text-amber-300">
                {d.suggestion.missing.map((m, i) => (
                  <li key={i} className="flex gap-1.5">
                    <span aria-hidden>•</span>
                    <button
                      className="text-left hover:underline"
                      title={tr('Click to add this below', '点一下,在下面补充这项')}
                      onClick={() => patchDraft(fieldId, { instruction: `${d.instruction ? d.instruction + '\n' : ''}${m}:` })}
                    >
                      {m}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {/* 让 AI 按你的要求改,或者直接补充信息 */}
            <div className="space-y-1 border-t border-violet-200 pt-1.5 dark:border-violet-800">
              <div className="flex flex-wrap gap-1">
                {[
                  ...quickRevisions(),
                  ...(over ? ([[tr('Fit the limit', '缩到上限内'), `It is ${over.en}. Shorten it to fit the limit.`]] as [string, string][]) : []),
                ].map(([label, ask]) => (
                  <button
                    key={label}
                    className="rounded-full border border-violet-300 px-2 py-0.5 text-[11px] text-violet-800 hover:bg-violet-100 disabled:opacity-50 dark:border-violet-700 dark:text-violet-200 dark:hover:bg-violet-900"
                    disabled={d.loading}
                    onClick={() => revise(fieldId, ask, false, label)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-end gap-1">
                <TextArea
                  rows={2}
                  className="flex-1"
                  value={d.instruction}
                  aria-label={tr('Revision request', '改写要求')}
                  placeholder={tr(
                    'Tell the AI what to change, or just add information: the program is MSc Data Science; say more about the internship in paragraph two… (⌘/Ctrl+Enter to send)',
                    '告诉 AI 怎么改,或直接补充信息:项目是 MSc Data Science;第二段多写实习……(⌘/Ctrl+Enter 发送)',
                  )}
                  onChange={(e) => patchDraft(fieldId, { instruction: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      revise(fieldId, d.instruction, true);
                    }
                  }}
                />
                <Button className="shrink-0 px-2 py-1 text-[11px]" disabled={d.loading || !d.instruction.trim()} onClick={() => revise(fieldId, d.instruction, true)}>
                  {d.loading ? `${tr('Revising…', '改写中…')}${seconds(draftSeconds)}` : tr('Revise', '改写')}
                </Button>
              </div>
              <label className="flex items-center gap-1 text-[11px] text-slate-500">
                <input type="checkbox" checked={d.remember} onChange={(e) => patchDraft(fieldId, { remember: e.target.checked })} />
                {tr('Also save the added information to "Application files › Notes" so other questions can use it', '补充的信息也记进「申请资料 › 补充说明」,别的问题也能用')}
              </label>
            </div>

            <div className="flex items-center gap-2">
              <Button variant="primary" className="px-2 py-0.5 text-[11px]" disabled={!d.text.trim()} onClick={() => fillDraft(fieldId)}>
                {d.filled ? tr('Filled. Fill again', '已填入,再填一次') : tr('Fill into page', '填入页面')}
              </Button>
              <Button variant="ghost" className="px-2 py-0.5 text-[11px]" onClick={() => navigator.clipboard.writeText(d.text)}>
                {tr('Copy', '复制')}
              </Button>
            </div>
            <p className="text-[10px] leading-snug text-slate-400">
              {tr(
                'This is a draft: fill in the parts in square brackets, and rewrite it in your own words. Some schools ask whether you used AI in your writing.',
                '这是草稿:方括号里的内容要你补上,也请改成你自己的话。有的学校要求说明是否用了 AI 写作。',
              )}
            </p>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <Card>
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => runScan()} disabled={busy} className="flex-1">
            {phase === 'scanning'
              ? `${tr('Scanning…', '扫描中…')}${seconds(scanSeconds)}`
              : phase === 'mapping'
                ? `${scan?.llmUsed ? tr('AI is reading…', 'AI 识别中…') : tr('Matching…', '匹配中…')}${seconds(scanSeconds)}`
                : scan
                  ? tr('Scan again', '重新扫描')
                  : tr('Scan this page', '扫描本页')}
          </Button>
          <Button variant="primary" onClick={runFill} disabled={busy || !scan || !selectedCount} className="flex-1" data-testid="fill">
            {phase === 'filling' ? tr('Filling…', '填写中…') : tr(`Fill selected (${selectedCount})`, `填入已勾选(${selectedCount})`)}
          </Button>
        </div>
        {scan && (
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
            <span className="truncate" title={scan.url}>
              {tr(`${scan.host} · ${scan.fields.length} fields`, `${scan.host} · 共 ${scan.fields.length} 个字段`)}
            </span>
            <button className="shrink-0 hover:text-slate-800" onClick={() => clearPage(scan.tabId)}>
              {tr('Clear page highlights', '清除页面高亮')}
            </button>
          </div>
        )}
      </Card>

      {phase === 'mapping' && (
        <Notice>
          {tr(
            'Matching the fields to your profile… On pages with many fields, AI recognition can take tens of seconds.',
            '正在把字段和你的档案对应起来…字段多的页面,AI 识别可能要几十秒。',
          )}
        </Notice>
      )}
      {error && <Notice tone="red">{error}</Notice>}
      {notice && <Notice tone="green">{notice}</Notice>}
      {stale && (
        <Notice tone="yellow">
          {tr(
            'The tab was switched or reloaded, so the results below may not match the current page. Please scan again.',
            '当前标签页已切换或刷新,下面的结果可能不对应当前页面,请重新扫描。',
          )}
        </Notice>
      )}

      {!scan && phase === 'idle' && !error && !notice && (
        <Card>
          <ol className="list-decimal space-y-1 pl-4 text-[12px] leading-relaxed text-slate-600 dark:text-slate-300">
            <li>
              {tr('Fill in your details on the ', '先在')}
              <button className="mx-0.5 text-blue-600 underline" onClick={() => onGoto('profile')}>
                {tr('Profile', '档案')}
              </button>
              {tr(' tab first (you can import them from a resume PDF).', '里填好资料(可以从简历 PDF 导入)。')}
            </li>
            <li>{tr('Open a page of a school\'s application and click "Scan this page".', '打开学校网申的某一页,点「扫描本页」。')}</li>
            <li>{tr('Check the preview, fix anything wrong, then click "Fill selected".', '检查预览,改掉不对的,点「填入已勾选」。')}</li>
            <li>{tr('Check the highlighted fields on the page, then click save or submit yourself.', '在页面上核对高亮字段,自己点保存或提交。')}</li>
          </ol>
        </Card>
      )}

      {scan && (
        <>
          <div className="flex flex-wrap gap-1.5 text-[12px]">
            <Badge tone="green">{tr(`Fillable ${fillRows.length}`, `可填 ${fillRows.length}`)}</Badge>
            <Badge tone="yellow">{tr(`Needs you ${attentionRows.length}`, `需你处理 ${attentionRows.length}`)}</Badge>
            <Badge>{tr(`Unmatched ${skipRows.length}`, `未匹配 ${skipRows.length}`)}</Badge>
            {scan.llmUsed ? (
              scan.llmFieldCount > 0 && <Badge tone="blue">{tr(`AI recognized ${scan.llmFieldCount}`, `AI 识别了 ${scan.llmFieldCount} 个`)}</Badge>
            ) : (
              <Badge>{tr('AI off', '未启用 AI')}</Badge>
            )}
          </div>
          {scan.llmError && (
            <Notice tone="red">
              {tr(`AI recognition failed; only rule matching was used: ${scan.llmError}`, `AI 识别失败,只用了规则匹配:${scan.llmError}`)}
            </Notice>
          )}
          {(Object.keys(scan.dialogPicks) as ListRoot[]).map((root) => {
            const pick = scan.dialogPicks[root]!;
            const items = scan.profile[root];
            if (!items.length) return null;
            const what = listTitles()[root];
            return (
              <Card key={root} title={tr(`Which ${what} does this popup add?`, `这个弹窗填的是哪条${what}`)}>
                <Select
                  value={pick.index}
                  onChange={(e) => switchDialogEntry(root, Number(e.target.value))}
                  aria-label={tr(`The ${what} for this popup`, `弹窗对应的${what}`)}
                >
                  {items.map((_, i) => (
                    <option key={i} value={i}>
                      #{i + 1} {entryLabel(scan.profile, root, i)}
                    </option>
                  ))}
                </Select>
                {pick.reason && <p className="mt-1 text-[11px] text-slate-500">{pick.reason}</p>}
              </Card>
            );
          })}
          {!scan.llmUsed && skipRows.length > 0 && manualMode && (
            <Notice tone="yellow">
              {tr(
                `The rules didn't recognize ${skipRows.length} ${skipRows.length === 1 ? 'field' : 'fields'}. `,
                `有 ${skipRows.length} 个字段规则没认出来。`,
              )}
              <button className="mx-0.5 font-medium underline" disabled={busy} onClick={() => runScan(true)}>
                {tr('Ask Claude / ChatGPT (copy & paste)', '让 Claude / ChatGPT 识别(复制粘贴)')}
              </button>
            </Notice>
          )}
          {!scan.llmUsed && skipRows.length > 0 && !manualMode && (
            <Notice tone="yellow">
              {tr(
                `The rules didn't recognize ${skipRows.length} ${skipRows.length === 1 ? 'field' : 'fields'}. Add an API key or gateway token in `,
                `有 ${skipRows.length} 个字段规则没认出来。在`,
              )}
              <button className="mx-0.5 underline" onClick={() => onGoto('settings')}>
                {tr('Settings', '设置')}
              </button>
              {tr(' and the AI can recognize more fields.', '里填上 API key 或网关 token,AI 可以识别更多字段。')}
            </Notice>
          )}

          {fillRows.length > 0 && (
            <Card
              title={tr(`Fields to fill (${fillRows.length})`, `可以填的字段(${fillRows.length})`)}
              actions={
                <>
                  <Button variant="ghost" className="px-1.5 py-0.5 text-[11px]" onClick={() => setInclude(new Set(fillRows.map((r) => r.fieldId)))}>
                    {tr('Select all', '全选')}
                  </Button>
                  <Button variant="ghost" className="px-1.5 py-0.5 text-[11px]" onClick={() => setInclude(new Set())}>
                    {tr('Select none', '全不选')}
                  </Button>
                </>
              }
            >
              <ul className="space-y-2">
                {fillRows.map((r) => {
                  const f = fieldsById.get(r.fieldId)!;
                  const value = edits[r.fieldId] ?? r.value;
                  const outcome = outcomes[r.fieldId];
                  const setValue = (v: string) => setEdits((s) => ({ ...s, [r.fieldId]: v }));
                  return (
                    <li
                      key={r.fieldId}
                      data-testid={`row-${r.fieldId}`}
                      className={cx(
                        'rounded-md border p-2',
                        outcome && !outcome.ok ? 'border-red-300 dark:border-red-800' : 'border-slate-200 dark:border-slate-700',
                      )}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={include.has(r.fieldId)}
                          aria-label={tr('Fill this field', '填入这一项')}
                          onChange={(e) =>
                            setInclude((s) => {
                              const n = new Set(s);
                              e.target.checked ? n.add(r.fieldId) : n.delete(r.fieldId);
                              return n;
                            })
                          }
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          {fieldTitle(f)}
                          {f.section && <div className="truncate text-[11px] text-slate-400">{f.section}</div>}
                          {f.kind === 'select' || f.kind === 'radio' ? (
                            <Select value={value} onChange={(e) => setValue(e.target.value)}>
                              {f.options.map((o, i) => (
                                <option key={`${o.value}-${i}`} value={o.value}>
                                  {o.label}
                                </option>
                              ))}
                            </Select>
                          ) : f.kind === 'checkbox' ? (
                            <Select value={value} onChange={(e) => setValue(e.target.value)}>
                              <option value="true">{tr('Checked', '勾选')}</option>
                              <option value="false">{tr('Unchecked', '不勾选')}</option>
                            </Select>
                          ) : f.kind === 'textarea' ? (
                            <TextArea value={value} onChange={(e) => setValue(e.target.value)} />
                          ) : (
                            <Input value={value} onChange={(e) => setValue(e.target.value)} />
                          )}
                          <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                            {r.source && <Badge>{sourceLabels()[r.source]}</Badge>}
                            <Badge tone={CONF_TONE[r.confidence]}>{confidenceLabels()[r.confidence]}</Badge>
                            {r.decision && <span className="truncate">← {labelForPath(r.decision.profilePath, scan.profile)}</span>}
                            {f.currentValue.trim() && f.currentValue !== r.value && f.kind !== 'checkbox' && (
                              <Badge tone="yellow">{tr(`Page already has: ${f.currentValue.slice(0, 20)}`, `页面已有值:${f.currentValue.slice(0, 20)}`)}</Badge>
                            )}
                            <button className="ml-auto text-blue-600 hover:underline" onClick={() => setEditing(editing === r.fieldId ? null : r.fieldId)}>
                              {tr('Remap', '改映射')}
                            </button>
                          </div>
                          {r.source === 'llm' && <div className="text-[11px] text-slate-400">{r.reason}</div>}
                          {r.note && <div className="text-[11px] text-amber-700">{r.note}</div>}
                          {outcome && !outcome.ok && <div className="text-[11px] text-red-600">{outcome.error}</div>}
                          {editing === r.fieldId && overrideEditor(r.fieldId)}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {attentionRows.length > 0 && (
            <Card
              title={tr(`Needs you (${attentionRows.length})`, `需要你处理(${attentionRows.length})`)}
              actions={
                <div className="flex gap-1">
                  {essayIds.length > 0 && (
                    <Button variant="ghost" className="px-1.5 py-0.5 text-[11px]" disabled={anyDrafting} onClick={() => suggestAll(essayIds)}>
                      {tr(`Suggest all (${essayIds.length})`, `AI 建议全部(${essayIds.length})`)}
                    </Button>
                  )}
                  {attentionRows.some((r) => r.status === 'needs_user') && (
                    <Button variant="ghost" className="px-1.5 py-0.5 text-[11px]" onClick={addTodos}>
                      {tr('Add to-dos', '加入待办')}
                    </Button>
                  )}
                </div>
              }
            >
              {essayIds.length > 0 && !hasMaterials && (
                <p className="mb-2 text-[11px] text-slate-500">
                  {tr(
                    'Upload a resume or essay drafts, or write a few key points, under "Profile › Application files" and the AI suggestions will be much more specific.',
                    '在「档案 › 申请资料」里上传简历、文书草稿或写几条要点,AI 建议会具体得多。',
                  )}
                </p>
              )}
              <ul className="space-y-1.5">
                {attentionRows.map((r) => {
                  const f = fieldsById.get(r.fieldId)!;
                  return (
                    <li key={r.fieldId} className="text-[12px]" data-testid={`attention-${r.fieldId}`}>
                      <div className="flex items-start gap-1.5">
                        <Badge tone={r.status === 'sensitive' ? 'red' : 'yellow'}>{r.status === 'sensitive' ? tr('Sensitive', '敏感') : tr('Yours', '你来写')}</Badge>
                        <div className="min-w-0 flex-1">
                          {fieldTitle(f)}
                          <div className="text-[11px] text-slate-500">{r.reason}</div>
                          {r.status === 'needs_user' && editing === r.fieldId && overrideEditor(r.fieldId)}
                          {draftBox(r.fieldId)}
                        </div>
                        {canSuggest(r) && suggestButton(r)}
                        {r.status === 'needs_user' && (
                          <button className="shrink-0 text-[11px] text-blue-600 hover:underline" onClick={() => setEditing(editing === r.fieldId ? null : r.fieldId)}>
                            {tr('Remap', '改映射')}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {skipRows.length > 0 && (
            <Card
              title={tr(`Unmatched fields (${skipRows.length})`, `没有匹配的字段(${skipRows.length})`)}
              actions={
                <Button variant="ghost" className="px-1.5 py-0.5 text-[11px]" onClick={() => setShowSkipped((v) => !v)}>
                  {showSkipped ? tr('Collapse', '收起') : tr('Expand', '展开')}
                </Button>
              }
            >
              {showSkipped && (
                <ul className="space-y-1.5">
                  {skipRows.map((r) => {
                    const f = fieldsById.get(r.fieldId)!;
                    return (
                      <li key={r.fieldId} className="text-[12px]">
                        <div className="flex items-start gap-1.5">
                          <div className="min-w-0 flex-1">
                            {fieldTitle(f)}
                            <div className="text-[11px] text-slate-500">{r.reason}</div>
                            {editing === r.fieldId && overrideEditor(r.fieldId)}
                            {draftBox(r.fieldId)}
                          </div>
                          {canSuggest(r) && suggestButton(r)}
                          <button className="shrink-0 text-[11px] text-blue-600 hover:underline" onClick={() => setEditing(editing === r.fieldId ? null : r.fieldId)}>
                            {tr('Assign', '指定')}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {!showSkipped && (
                <p className="text-[11px] text-slate-500">
                  {tr(
                    "Your profile has no matching information, or the rules didn't recognize them. Expand to assign them manually.",
                    '档案里没有对应信息,或者规则没认出来。展开后可以手动指定。',
                  )}
                </p>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
