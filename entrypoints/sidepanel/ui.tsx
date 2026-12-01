import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { tr } from '../../src/i18n';

// 侧边栏通用的小组件

/** active 期间每秒加一,从 0 开始:等 AI 的按钮上显示已等待的秒数,让人知道没有卡死 */
export function useElapsed(active: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    setN(0);
    const t = setInterval(() => setN((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [active]);
  return active ? n : 0;
}

/** 按钮文字后面的秒数:" 12s" / " 12 秒";还没到 1 秒时不显示 */
export const seconds = (n: number) => (n > 0 ? tr(` ${n}s`, ` ${n} 秒`) : '');

/** 提示文字后面的等待时间:" Waited 12s." / "已等 12 秒。";还没到 1 秒时不显示 */
export const waited = (n: number) => (n > 0 ? tr(` Waited ${n}s.`, `已等 ${n} 秒。`) : '');

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({ variant = 'secondary', className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300 dark:disabled:bg-blue-900',
    secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600 dark:hover:bg-slate-700',
    ghost: 'text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-slate-800',
    danger: 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-slate-800',
  };
  return (
    <button
      type="button"
      className={cx('rounded-md px-3 py-1.5 text-[13px] font-medium transition disabled:cursor-not-allowed', styles[variant], className)}
      {...rest}
    />
  );
}

const inputBase =
  'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[13px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 dark:border-slate-600 dark:bg-slate-800';

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputBase, props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(inputBase, props.className)} />;
}

export function TextArea(props: React.ComponentProps<'textarea'>) {
  return <textarea {...props} className={cx(inputBase, 'min-h-16', props.className)} />;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-[11px] text-slate-400">{hint}</span>}
    </label>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800/60', className)}>
      {(title || actions) && (
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold">{title}</h3>
          <div className="flex gap-1">{actions}</div>
        </div>
      )}
      {children}
    </section>
  );
}

type Tone = 'green' | 'yellow' | 'red' | 'gray' | 'blue';

export function Badge({ tone = 'gray', children }: { tone?: Tone; children: ReactNode }) {
  const tones: Record<Tone, string> = {
    green: 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300',
    yellow: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/50 dark:text-yellow-300',
    red: 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-300',
    gray: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
    blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300',
  };
  return <span className={cx('inline-block rounded px-1.5 py-0.5 text-[11px] leading-none', tones[tone])}>{children}</span>;
}

export function Notice({ tone = 'blue', children }: { tone?: 'blue' | 'red' | 'yellow' | 'green'; children: ReactNode }) {
  const tones = {
    blue: 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200',
    red: 'border-red-200 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200',
    yellow: 'border-yellow-200 bg-yellow-50 text-yellow-900 dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-200',
    green: 'border-green-200 bg-green-50 text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-200',
  };
  return <div className={cx('rounded-md border px-3 py-2 text-[12px] leading-relaxed', tones[tone])}>{children}</div>;
}

export { cx };
