import { tr } from '../i18n';

export type AppStatus = 'planning' | 'in_progress' | 'submitted' | 'waitlisted' | 'admitted' | 'rejected' | 'withdrawn';

export const APP_STATUSES: AppStatus[] = ['planning', 'in_progress', 'submitted', 'waitlisted', 'admitted', 'rejected', 'withdrawn'];

/** 状态的显示名,跟随当前界面语言 */
export const statusLabels = (): Record<AppStatus, string> => ({
  planning: tr('Planning', '准备中'),
  in_progress: tr('In progress', '填写中'),
  submitted: tr('Submitted', '已提交'),
  waitlisted: tr('Waitlisted', '候补'),
  admitted: tr('Admitted', '已录取'),
  rejected: tr('Rejected', '被拒'),
  withdrawn: tr('Withdrawn', '已放弃'),
});

export interface Todo {
  id: string;
  text: string;
  done: boolean;
}

export interface School {
  id: string;
  name: string;
  program: string;
  portalUrl: string;
  /** YYYY-MM-DD */
  deadline: string;
  status: AppStatus;
  notes: string;
  todos: Todo[];
}

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function emptySchool(): School {
  return { id: newId(), name: '', program: '', portalUrl: '', deadline: '', status: 'planning', notes: '', todos: [] };
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** 当前网页属于哪所学校:按网申地址的域名匹配 */
export function schoolForUrl(schools: School[], url: string): School | undefined {
  const host = hostOf(url);
  if (!host) return undefined;
  return schools.find((s) => {
    const h = hostOf(s.portalUrl);
    return h && (h === host || host.endsWith('.' + h) || h.endsWith('.' + host));
  });
}

/** 距截止日期还有几天;没有日期返回 null */
export function daysLeft(deadline: string, now = new Date()): number | null {
  const m = deadline.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((end.getTime() - today.getTime()) / 86_400_000);
}

export function normalizeSchools(input: unknown): School[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((s) => s && typeof s === 'object')
    .map((s) => {
      const base = emptySchool();
      const merged = { ...base, ...s } as School;
      merged.todos = Array.isArray(merged.todos)
        ? merged.todos.filter((t) => t && typeof t.text === 'string').map((t) => ({ id: t.id || newId(), text: t.text, done: !!t.done }))
        : [];
      if (!APP_STATUSES.includes(merged.status)) merged.status = 'planning';
      return merged;
    });
}
