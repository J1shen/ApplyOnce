import type { FillItem, FillOutcome, HighlightState } from '../types';
import { ID_ATTR } from '../scanner/scan';
import { tr } from '../i18n';

// 把值写进页面字段,并触发 input/change/blur,让 React/Angular 等框架感知到变化。
// 只写值,从不点击提交、保存、下一步之类的按钮。

const STATE_ATTR = 'data-applyonce-state';
const STYLE_ID = 'applyonce-style';

function fire(el: Element, type: string) {
  const win = el.ownerDocument.defaultView!;
  el.dispatchEvent(new win.Event(type, { bubbles: true }));
}

/** 用原型上的 setter 写值:绕开 React 等框架在实例上包的 value 属性 */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const win = el.ownerDocument.defaultView!;
  const proto =
    el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype
    : el.tagName === 'SELECT' ? win.HTMLSelectElement.prototype
    : win.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function elementsFor(doc: Document, fieldId: string): HTMLElement[] {
  return Array.from(doc.querySelectorAll(`[${ID_ATTR}="${fieldId}"]`)) as HTMLElement[];
}

export function fillOne(doc: Document, item: FillItem): FillOutcome {
  const els = elementsFor(doc, item.fieldId);
  if (!els.length) return { fieldId: item.fieldId, ok: false, error: tr("Can't find this field on the page; the page may have reloaded. Scan again.", '页面上找不到这个字段,可能页面已刷新,请重新扫描') };
  const first = els[0] as HTMLInputElement;

  try {
    if (first.type === 'radio') {
      const target = (els as HTMLInputElement[]).find((r) => r.value === item.value);
      if (!target) return { fieldId: item.fieldId, ok: false, error: tr(`No option with value "${item.value}"`, `没有值为 "${item.value}" 的选项`) };
      if (!target.checked) target.click();
      if (!target.checked) {
        target.checked = true;
        fire(target, 'input');
        fire(target, 'change');
      }
      return { fieldId: item.fieldId, ok: target.checked };
    }

    if (first.type === 'checkbox') {
      const want = item.value === 'true';
      if (first.checked !== want) first.click();
      if (first.checked !== want) {
        first.checked = want;
        fire(first, 'change');
      }
      return { fieldId: item.fieldId, ok: first.checked === want };
    }

    const el = first as unknown as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    if (el.tagName === 'SELECT') {
      const sel = el as HTMLSelectElement;
      if (!Array.from(sel.options).some((o) => o.value === item.value)) {
        return { fieldId: item.fieldId, ok: false, error: tr(`The dropdown has no option with value "${item.value}"`, `下拉框里没有值为 "${item.value}" 的选项`) };
      }
    }
    setNativeValue(el, item.value);
    fire(el, 'input');
    fire(el, 'change');
    fire(el, 'blur');
    if (el.value !== item.value) {
      return {
        fieldId: item.fieldId,
        ok: false,
        error: tr(`After writing, the page shows "${el.value}"; the field may require a specific format`, `写入后页面显示为 "${el.value}",可能有格式限制`),
      };
    }
    return { fieldId: item.fieldId, ok: true };
  } catch (e) {
    return { fieldId: item.fieldId, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function fillAll(doc: Document, items: FillItem[]): FillOutcome[] {
  return items.map((item) => fillOne(doc, item));
}

function ensureStyle(doc: Document) {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    [${STATE_ATTR}="filled"] { outline: 2px solid #16a34a !important; outline-offset: 2px; }
    [${STATE_ATTR}="low"] { outline: 2px solid #eab308 !important; outline-offset: 2px; }
    [${STATE_ATTR}="attention"] { outline: 2px solid #dc2626 !important; outline-offset: 2px; }
    [${STATE_ATTR}="flash"] { outline: 3px solid #2563eb !important; outline-offset: 3px; transition: outline-color .3s; }
  `;
  (doc.head ?? doc.documentElement).appendChild(style);
}

/** 高亮目标:单选组标在外层容器上,否则标在控件本身 */
function highlightTarget(el: HTMLElement): HTMLElement {
  if ((el as HTMLInputElement).type === 'radio') {
    return (el.closest('fieldset, [role=radiogroup], .form_question, .form-group, .question') as HTMLElement) ?? el;
  }
  return el;
}

export function highlight(doc: Document, states: Record<string, HighlightState>) {
  ensureStyle(doc);
  for (const [fieldId, state] of Object.entries(states)) {
    const els = elementsFor(doc, fieldId);
    if (els.length) highlightTarget(els[0]).setAttribute(STATE_ATTR, state);
  }
}

export function clearHighlights(doc: Document) {
  doc.querySelectorAll(`[${STATE_ATTR}]`).forEach((el) => el.removeAttribute(STATE_ATTR));
}

export function focusField(doc: Document, fieldId: string) {
  const el = elementsFor(doc, fieldId)[0];
  if (!el) return;
  ensureStyle(doc);
  const target = highlightTarget(el);
  target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  const prev = target.getAttribute(STATE_ATTR);
  target.setAttribute(STATE_ATTR, 'flash');
  setTimeout(() => {
    if (prev) target.setAttribute(STATE_ATTR, prev);
    else target.removeAttribute(STATE_ATTR);
  }, 1500);
}
