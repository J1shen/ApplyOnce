import { describe, expect, it } from 'vitest';
import { fillAll, highlight, clearHighlights } from '../src/filler/fill';
import { byLabel, scanFixture } from './helpers';

describe('填充', () => {
  it('写入各类字段并触发 input/change 事件', () => {
    const { doc, fields } = scanFixture('basic.html');
    const events: string[] = [];
    doc.addEventListener('input', (e) => events.push(`input:${(e.target as HTMLInputElement).name}`), true);
    doc.addEventListener('change', (e) => events.push(`change:${(e.target as HTMLInputElement).name}`), true);

    const fn = byLabel(fields, 'First Name');
    const gender = byLabel(fields, 'Gender');
    const cit = byLabel(fields, 'Country of Citizenship');
    const dob = byLabel(fields, 'Date of Birth');
    const outs = fillAll(doc, [
      { fieldId: fn.id, value: 'Xiaoming' },
      { fieldId: gender.id, value: 'M' },
      { fieldId: cit.id, value: 'CN' },
      { fieldId: dob.id, value: '2002-03-15' },
    ]);

    expect(outs.every((o) => o.ok)).toBe(true);
    expect((doc.getElementById('fn') as HTMLInputElement).value).toBe('Xiaoming');
    expect((doc.querySelector('input[name=gender][value=M]') as HTMLInputElement).checked).toBe(true);
    expect((doc.getElementById('cit') as HTMLSelectElement).value).toBe('CN');
    expect((doc.getElementById('dob') as HTMLInputElement).value).toBe('2002-03-15');
    expect(events).toContain('input:first_name');
    expect(events).toContain('change:citizenship');
    expect(events).toContain('change:gender');
  });

  it('选项不存在或字段找不到时报错,不乱写', () => {
    const { doc, fields } = scanFixture('basic.html');
    const cit = byLabel(fields, 'Country of Citizenship');
    const outs = fillAll(doc, [
      { fieldId: cit.id, value: 'XX' },
      { fieldId: 'f9999', value: 'x' },
    ]);
    expect(outs[0].ok).toBe(false);
    expect(outs[1].ok).toBe(false);
    expect((doc.getElementById('cit') as HTMLSelectElement).value).toBe('');
  });

  it('永远不点提交按钮', () => {
    const { doc, fields } = scanFixture('basic.html');
    fillAll(doc, fields.filter((f) => f.kind === 'text').map((f) => ({ fieldId: f.id, value: 'x' })));
    expect(doc.getElementById('submitted')!.textContent).toBe('');
  });

  it('高亮和清除', () => {
    const { doc, fields } = scanFixture('basic.html');
    const fn = byLabel(fields, 'First Name');
    const gender = byLabel(fields, 'Gender');
    highlight(doc, { [fn.id]: 'filled', [gender.id]: 'attention' });
    expect(doc.getElementById('fn')!.getAttribute('data-applyonce-state')).toBe('filled');
    expect(doc.querySelector('fieldset')!.getAttribute('data-applyonce-state')).toBe('attention');
    clearHighlights(doc);
    expect(doc.querySelectorAll('[data-applyonce-state]')).toHaveLength(0);
  });
});
