// 找字段的标签文字和所在区块。网申页面的写法五花八门,按可靠程度依次尝试。

export const SECTION_SEP = ' › ';

export function cleanText(s: string | null | undefined): string {
  return (s ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s*\(required\)\s*/gi, ' ')
    .replace(/\s*[*:]+\s*$/g, '')
    .replace(/^\s*[*]+\s*/, '')
    .trim()
    .slice(0, 200);
}

/** 元素的文字,去掉里面的输入控件(否则 <label> 里套 <select> 会带上所有选项) */
export function textWithoutControls(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('input, select, textarea, option, script, style, button').forEach((n) => n.remove());
  return clone.textContent ?? '';
}

export class LabelIndex {
  private byFor = new Map<string, HTMLLabelElement[]>();

  constructor(private doc: Document) {
    doc.querySelectorAll('label[for]').forEach((l) => {
      const label = l as HTMLLabelElement;
      const list = this.byFor.get(label.htmlFor) ?? [];
      list.push(label);
      this.byFor.set(label.htmlFor, list);
    });
  }

  rawLabel(el: HTMLElement): string {
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const t = labelledBy
        .split(/\s+/)
        .map((id) => this.doc.getElementById(id)?.textContent ?? '')
        .join(' ');
      if (t.trim()) return t;
    }
    if (el.id) {
      const labels = this.byFor.get(el.id);
      if (labels?.length) return labels.map(textWithoutControls).join(' ');
    }
    const wrapping = el.closest('label');
    if (wrapping) {
      const t = textWithoutControls(wrapping);
      if (t.trim()) return t;
    }
    const aria = el.getAttribute('aria-label');
    if (aria?.trim()) return aria;
    // 常见的"问题容器"写法:Slate 的 .form_question > .form_label,Bootstrap 的 .form-group > label,表格布局的 th/td
    const container = el.closest('.form_question, .form-group, .form-field, .field, .question, [role=group], tr, li');
    if (container) {
      const cand = container.querySelector('.form_label, label, .label, legend, th, .question-text');
      if (cand && !cand.contains(el)) {
        const t = textWithoutControls(cand);
        if (t.trim()) return t;
      }
      if (container.tagName === 'TR') {
        const firstCell = container.querySelector('td');
        if (firstCell && !firstCell.contains(el)) return textWithoutControls(firstCell);
      }
    }
    // 紧挨着的前一个兄弟元素里的短文字(遇到标题或别的输入控件就停,那已经不是这个字段的标签了)
    const usable = (node: Element | null | undefined) =>
      !!node && !/^H[1-6]$/.test(node.tagName) && !node.querySelector('input, select, textarea') && !/^(INPUT|SELECT|TEXTAREA)$/.test(node.tagName);
    let prev = el.previousElementSibling;
    for (let i = 0; prev && i < 3 && usable(prev); i++, prev = prev.previousElementSibling) {
      const t = textWithoutControls(prev).trim();
      if (t && t.length < 120) return t;
    }
    const parentPrev = el.parentElement?.previousElementSibling;
    if (el.parentElement?.querySelectorAll('input, select, textarea').length === 1 && usable(parentPrev)) {
      const t = textWithoutControls(parentPrev!).trim();
      if (t && t.length < 120) return t;
    }
    return el.getAttribute('title') ?? '';
  }

  label(el: HTMLElement): string {
    return cleanText(this.rawLabel(el)) || cleanText(el.getAttribute('placeholder'));
  }

  /** 标签里带星号也算必填 */
  markedRequired(el: HTMLElement): boolean {
    return /\*/.test(this.rawLabel(el)) || !!el.closest('.required, .form_required, [data-required="1"]');
  }
}

/** radio 组自己的 fieldset(只包含这一组单选) */
export function isOwnGroupFieldset(fs: Element, groupName: string): boolean {
  const controls = Array.from(fs.querySelectorAll('input, select, textarea'));
  return controls.length > 0 && controls.every((c) => (c as HTMLInputElement).type === 'radio' && (c as HTMLInputElement).name === groupName);
}

// 弹窗:Slate 等系统里点 "Add Employer" / "Add Referee" 打开的对话框
export const DIALOG_SELECTOR = '[role=dialog], [role=alertdialog], dialog, .dialog, .modal, .ui-dialog';
const HEADING_SELECTOR = 'h2, h3, h4, h5, h6, [role=heading], .form_section_header, .form_header';
const QUESTION_SELECTOR = '.form_question, .form-group, .form-field, .field, .question, [role=group]';

export const dialogOf = (el: Element) => el.closest(DIALOG_SELECTOR);

export function dialogTitle(dlg: Element): string {
  const by = dlg.getAttribute('aria-labelledby');
  if (by) {
    const t = by
      .split(/\s+/)
      .map((id) => dlg.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ');
    if (t.trim()) return cleanText(t);
  }
  const aria = dlg.getAttribute('aria-label');
  if (aria?.trim()) return cleanText(aria);
  const t = dlg.querySelector('.ui-dialog-title, .modal-title, .dialog-title, .header, .title, h1, h2, h3, h4, legend');
  return cleanText(t?.textContent);
}

/** 字段所属"问题"的标题(Slate 的 .form_label、fieldset 的 legend 等) */
export function questionLabel(el: Element): string {
  const container = el.closest(QUESTION_SELECTOR) ?? el.closest('fieldset');
  const cand = container?.querySelector('.form_label, legend, label, .label, .question-text');
  return cand && !cand.contains(el) ? cleanText(textWithoutControls(cand)) : '';
}

const HELP_SELECTOR = '.form_instructions, .form_help, .help, .hint, .help-block, .form-text, .description, small';

/** 字段附近的填写说明:问题容器里的提示文字、aria-describedby、紧挨在问题前面的说明段落 */
export function helpText(el: Element): string {
  const parts: string[] = [];
  const doc = el.ownerDocument;
  el.getAttribute('aria-describedby')
    ?.split(/\s+/)
    .forEach((id) => parts.push(doc.getElementById(id)?.textContent ?? ''));
  const container = el.closest(QUESTION_SELECTOR);
  if (container) {
    container.querySelectorAll(HELP_SELECTOR).forEach((h) => {
      if (!h.contains(el)) parts.push(h.textContent ?? '');
    });
    const prev = container.previousElementSibling;
    if (prev && !/^H[1-6]$/.test(prev.tagName) && !prev.querySelector('input, select, textarea')) {
      const t = prev.textContent ?? '';
      if (t.trim().length < 300) parts.push(t);
    }
    // Slate 常把说明放在字段后面一个纯文字段落里(如 "Marks Received" 后面的 "CAP / GPA / Grade")
    const next = container.nextElementSibling;
    if (next?.classList.contains('form_p') && !next.classList.contains('hidden') && !next.querySelector('input, select, textarea')) {
      const t = next.textContent ?? '';
      // 以问号结尾的是下一个字段的提问("What is your relationship with this Referee?"),不算
      if (t.trim().length < 300 && !/\?\s*$/.test(t.trim())) parts.push(t);
    }
  }
  return cleanText(parts.join(' ')).slice(0, 300);
}

export class SectionIndex {
  private pageHeadings: Element[];

  constructor(doc: Document) {
    const all = Array.from(doc.querySelectorAll(HEADING_SELECTOR)).filter((h) => !dialogOf(h));
    this.pageHeadings = all.length ? all : Array.from(doc.querySelectorAll('h1'));
  }

  private precedingHeading(el: Element, headings: Element[]): string {
    let found = '';
    const FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING
    for (const h of headings) {
      // h 在 el 前面
      if (h.compareDocumentPosition(el) & FOLLOWING) found = cleanText(textWithoutControls(h));
      else break;
    }
    return found;
  }

  section(el: Element, radioGroupName?: string): string {
    const parts: string[] = [];
    const dlg = dialogOf(el);
    let fs = el.closest('fieldset');
    while (fs && (!dlg || dlg.contains(fs))) {
      if (!(radioGroupName && isOwnGroupFieldset(fs, radioGroupName))) {
        const legend = fs.querySelector(':scope > legend');
        if (legend) parts.unshift(cleanText(legend.textContent));
      }
      fs = fs.parentElement?.closest('fieldset') ?? null;
    }
    // 弹窗里的字段:区块 = 弹窗标题 + 弹窗内最近的小标题,不看弹窗外面的页面标题
    const headings = dlg ? Array.from(dlg.querySelectorAll(HEADING_SELECTOR)) : this.pageHeadings;
    const heading = this.precedingHeading(el, headings);
    if (heading && !parts.includes(heading)) parts.unshift(heading);
    if (dlg) {
      const title = dialogTitle(dlg);
      if (title && !parts.includes(title)) parts.unshift(title);
    }
    return parts.filter(Boolean).join(SECTION_SEP);
  }
}
