import type { FieldDescriptor, FieldKind, FieldOption } from '../types';
import { isSensitive } from '../mapping/heuristics';
import {
  DIALOG_SELECTOR,
  LabelIndex,
  SectionIndex,
  cleanText,
  dialogOf,
  helpText,
  isOwnGroupFieldset,
  questionLabel,
  textWithoutControls,
} from './label';

export const ID_ATTR = 'data-applyonce-id';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const INPUT_KINDS: Record<string, FieldKind> = {
  text: 'text',
  '': 'text',
  search: 'text',
  url: 'text',
  email: 'email',
  tel: 'tel',
  number: 'number',
  date: 'date',
  month: 'month',
  radio: 'radio',
  checkbox: 'checkbox',
};

function kindOf(el: Control): FieldKind | null {
  if (el.tagName === 'SELECT') return 'select';
  if (el.tagName === 'TEXTAREA') return 'textarea';
  return INPUT_KINDS[(el as HTMLInputElement).type?.toLowerCase() ?? 'text'] ?? null;
}

function isVisible(el: Element, cache: Map<Element, boolean>): boolean {
  const chain: Element[] = [];
  let visible = true;
  for (let n: Element | null = el; n; n = n.parentElement) {
    const cached = cache.get(n);
    if (cached !== undefined) {
      visible = cached;
      break;
    }
    chain.push(n);
    const style = n.ownerDocument.defaultView?.getComputedStyle(n);
    if ((n as HTMLElement).hidden || style?.display === 'none' || style?.visibility === 'hidden') {
      visible = false;
      break;
    }
  }
  for (const n of chain) cache.set(n, visible);
  return visible;
}

/** 被 select2/chosen 之类组件替换掉的原生下拉框:本身隐藏,但仍是真正存值的地方 */
function isEnhancedSelect(el: Element): boolean {
  const next = el.nextElementSibling;
  return el.tagName === 'SELECT' && !!next && /select2|chosen|choices/.test(next.className);
}

function selectOptions(el: HTMLSelectElement): FieldOption[] {
  return Array.from(el.options).map((o) => ({ value: o.value, label: cleanText(o.textContent) || o.value }));
}

function currentValue(el: Control): string {
  if (el.tagName === 'SELECT') {
    const s = el as HTMLSelectElement;
    return s.selectedIndex > 0 || (s.selectedIndex === 0 && s.value) ? s.value : '';
  }
  return el.value ?? '';
}

function nextId(doc: Document): () => string {
  let max = 0;
  doc.querySelectorAll(`[${ID_ATTR}]`).forEach((el) => {
    const n = Number(el.getAttribute(ID_ATTR)?.replace('f', ''));
    if (n > max) max = n;
  });
  return () => `f${++max}`;
}

/** 扫描页面上所有可填写的字段。会在元素上写 data-applyonce-id,填充时据此找回元素。 */
export function scanDocument(doc: Document): FieldDescriptor[] {
  const labels = new LabelIndex(doc);
  const sections = new SectionIndex(doc);
  const visCache = new Map<Element, boolean>();
  const newId = nextId(doc);
  const out: FieldDescriptor[] = [];
  const seenRadioGroups = new Set<string>();

  const controls = Array.from(doc.querySelectorAll('input, select, textarea')) as Control[];
  for (const el of controls) {
    const kind = kindOf(el);
    if (!kind) continue;
    if (el.disabled || (el as HTMLInputElement).readOnly) continue;
    if (!isVisible(el, visCache) && !isEnhancedSelect(el)) continue;

    const ensureId = (node: Element) => {
      const existing = node.getAttribute(ID_ATTR);
      if (existing) return existing;
      const id = newId();
      node.setAttribute(ID_ATTR, id);
      return id;
    };

    if (kind === 'radio') {
      const input = el as HTMLInputElement;
      const groupKey = `${input.form?.id ?? ''}|${input.name || ensureId(input)}`;
      if (seenRadioGroups.has(groupKey)) continue;
      seenRadioGroups.add(groupKey);
      const group = input.name
        ? (Array.from((input.form ?? doc).querySelectorAll('input[type=radio]')) as HTMLInputElement[]).filter(
            (r) => r.name === input.name && isVisible(r, visCache),
          )
        : [input];
      const id = group.map((r) => r.getAttribute(ID_ATTR)).find(Boolean) ?? newId();
      group.forEach((r) => r.setAttribute(ID_ATTR, id));
      // 整组的问题文字:自己的 fieldset legend / role=radiogroup 的标签 / 问题容器的标签
      const ownFs = input.closest('fieldset');
      const legend = ownFs && isOwnGroupFieldset(ownFs, input.name) ? ownFs.querySelector(':scope > legend') : null;
      const radiogroup = input.closest('[role=radiogroup]') as HTMLElement | null;
      const container = input.closest('.form_question, .form-group, .question, .field, tr, li');
      const containerLabel = container?.querySelector('.form_label, legend, .label, th, .question-text');
      const groupLabel = cleanText(
        legend?.textContent ||
          (radiogroup ? labels.rawLabel(radiogroup) : '') ||
          (containerLabel ? textWithoutControls(containerLabel) : '') ||
          input.name,
      );
      const desc: FieldDescriptor = {
        id,
        kind,
        name: input.name,
        domId: input.id,
        autocomplete: '',
        label: groupLabel,
        section: sections.section(input, input.name),
        placeholder: '',
        required: group.some((r) => r.required) || /\*/.test(legend?.textContent ?? containerLabel?.textContent ?? ''),
        options: group.map((r) => ({ value: r.value, label: labels.label(r) || r.value })),
        maxLength: null,
        currentValue: group.find((r) => r.checked)?.value ?? '',
        sensitive: false,
        hint: '',
        help: helpText(input),
        inDialog: !!dialogOf(input),
      };
      desc.sensitive = isSensitive(desc);
      out.push(desc);
      continue;
    }

    const id = ensureId(el);
    let label = labels.label(el);
    // 拆开的日期:单个下拉只标了 "Month" / "Day" / "Year",补上所属问题,如 "Date of Birth (Day)"
    if (/^(month|day|year|mm|dd|yyyy)$/i.test(label)) {
      const q = questionLabel(el);
      if (q && q.toLowerCase() !== label.toLowerCase()) label = `${q} (${label})`;
    }
    const desc: FieldDescriptor = {
      id,
      kind,
      name: el.name ?? '',
      domId: el.id ?? '',
      autocomplete: el.getAttribute('autocomplete') ?? '',
      label,
      section: sections.section(el),
      placeholder: el.getAttribute('placeholder') ?? '',
      required: el.required || el.getAttribute('aria-required') === 'true' || labels.markedRequired(el),
      options: el.tagName === 'SELECT' ? selectOptions(el as HTMLSelectElement) : [],
      maxLength: 'maxLength' in el && el.maxLength > 0 ? el.maxLength : null,
      currentValue: kind === 'checkbox' ? String((el as HTMLInputElement).checked) : currentValue(el),
      sensitive: false,
      hint: el.closest('[data-export]')?.getAttribute('data-export') ?? '',
      help: helpText(el),
      inDialog: !!dialogOf(el),
      combobox: el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list',
    };
    desc.sensitive = isSensitive(desc);
    out.push(desc);
  }
  return out;
}

/** 当前可填写的字段(可见、没禁用):填写前后各取一次,多出来的就是选了某个选项后才显示的问题 */
export function fillableKeys(doc: Document): Set<string> {
  const cache = new Map<Element, boolean>();
  const keys = new Set<string>();
  (Array.from(doc.querySelectorAll('input, select, textarea')) as Control[]).forEach((el, i) => {
    if (!kindOf(el) || el.disabled || (el as HTMLInputElement).readOnly) return;
    if (!isVisible(el, cache) && !isEnhancedSelect(el)) return;
    keys.add((el as HTMLInputElement).type === 'radio' && el.name ? `radio:${el.name}` : el.id || el.name || `#${i}`);
  });
  return keys;
}

/** 弹窗以外的页面文字(已添加条目的列表就在这里),用来判断弹窗该填第几条 */
export function collectListedText(doc: Document): string {
  const body = doc.body;
  if (!body) return '';
  const clone = body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(`${DIALOG_SELECTOR}, script, style, noscript, select, option, textarea`).forEach((n) => n.remove());
  // 表格单元格之间没有空白,textContent 会把 "Wei" 和 "Zhejiang" 连在一起
  clone.querySelectorAll('*').forEach((el) => el.append(' '));
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50_000);
}
