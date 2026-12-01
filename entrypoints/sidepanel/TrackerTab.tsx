import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { loadSchools, saveSchools } from '../../src/storage';
import { daysLeft, emptySchool, newId, statusLabels, type AppStatus, type School } from '../../src/tracker/types';
import { currentTarget } from '../../src/page';
import { Badge, Button, Card, Field, Input, Select, TextArea, cx } from './ui';
import { tr } from '../../src/i18n';

function DeadlineBadge({ deadline, status }: { deadline: string; status: AppStatus }) {
  const d = daysLeft(deadline);
  if (d === null) return <Badge>{tr('No deadline', '未设截止日期')}</Badge>;
  if (status !== 'planning' && status !== 'in_progress') return <Badge>{deadline}</Badge>;
  if (d < 0) return <Badge tone="red">{tr(`${-d} ${-d === 1 ? 'day' : 'days'} past deadline`, `已过截止 ${-d} 天`)}</Badge>;
  if (d === 0) return <Badge tone="red">{tr('Due today', '今天截止')}</Badge>;
  return <Badge tone={d <= 7 ? 'red' : d <= 21 ? 'yellow' : 'green'}>{tr(`${d} ${d === 1 ? 'day' : 'days'} left`, `还剩 ${d} 天`)}</Badge>;
}

function SchoolCard({ school, onChange, onDelete }: { school: School; onChange: (s: School) => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const [todo, setTodo] = useState('');
  const done = school.todos.filter((t) => t.done).length;

  const addTodo = () => {
    if (!todo.trim()) return;
    onChange({ ...school, todos: [...school.todos, { id: newId(), text: todo.trim(), done: false }] });
    setTodo('');
  };

  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <button className="min-w-0 flex-1 text-left" onClick={() => setOpen((v) => !v)}>
          <div className="truncate font-semibold">{school.name || tr('(Unnamed school)', '(未命名学校)')}</div>
          {school.program && <div className="truncate text-[12px] text-slate-500">{school.program}</div>}
        </button>
        <div className="w-28 shrink-0">
          <Select
            className="py-1 text-[12px]"
            value={school.status}
            onChange={(e) => onChange({ ...school, status: e.target.value as AppStatus })}
            aria-label={tr('Application status', '申请状态')}
          >
            {Object.entries(statusLabels()).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
        <DeadlineBadge deadline={school.deadline} status={school.status} />
        {school.todos.length > 0 && <Badge tone={done === school.todos.length ? 'green' : 'blue'}>{tr(`To-dos ${done}/${school.todos.length}`, `待办 ${done}/${school.todos.length}`)}</Badge>}
        {school.portalUrl && (
          <button className="text-blue-600 hover:underline" onClick={() => browser.tabs.create({ url: school.portalUrl })}>
            {tr('Open portal', '打开网申')}
          </button>
        )}
        <button className="ml-auto text-slate-500 hover:text-slate-800" onClick={() => setOpen((v) => !v)}>
          {open ? tr('Collapse', '收起') : tr('Details', '详情')}
        </button>
      </div>

      {school.todos.length > 0 && (
        <ul className="mt-2 space-y-1">
          {school.todos.map((t) => (
            <li key={t.id} className="flex items-start gap-1.5 text-[12px]">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={t.done}
                onChange={(e) => onChange({ ...school, todos: school.todos.map((x) => (x.id === t.id ? { ...x, done: e.target.checked } : x)) })}
              />
              <span className={cx('flex-1', t.done && 'text-slate-400 line-through')}>{t.text}</span>
              {open && (
                <button className="text-[11px] text-red-500" onClick={() => onChange({ ...school, todos: school.todos.filter((x) => x.id !== t.id) })}>
                  {tr('Delete', '删')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {open && (
        <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-700">
          <div className="flex gap-1">
            <Input placeholder={tr('Add a to-do, e.g. upload transcript', '添加待办,如:上传成绩单')} value={todo} onChange={(e) => setTodo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addTodo()} />
            <Button onClick={addTodo}>{tr('Add', '添加')}</Button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label={tr('School', '学校')}>
              <Input value={school.name} onChange={(e) => onChange({ ...school, name: e.target.value })} />
            </Field>
            <Field label={tr('Program', '项目')}>
              <Input value={school.program} onChange={(e) => onChange({ ...school, program: e.target.value })} />
            </Field>
            <Field label={tr('Deadline', '截止日期')}>
              <Input type="date" value={school.deadline} onChange={(e) => onChange({ ...school, deadline: e.target.value })} />
            </Field>
            <Field label={tr('Portal URL', '网申地址')}>
              <Input value={school.portalUrl} onChange={(e) => onChange({ ...school, portalUrl: e.target.value })} />
            </Field>
          </div>
          <Field label={tr('Notes', '备注')}>
            <TextArea value={school.notes} onChange={(e) => onChange({ ...school, notes: e.target.value })} />
          </Field>
          <Button
            variant="danger"
            onClick={() => {
              const name = school.name || tr('this school', '这所学校');
              if (confirm(tr(`Delete "${name}" and its to-dos?`, `删除「${name}」和它的待办?`))) onDelete();
            }}
          >
            {tr('Delete this school', '删除这所学校')}
          </Button>
        </div>
      )}
    </Card>
  );
}

export default function TrackerTab() {
  const [schools, setSchools] = useState<School[] | null>(null);
  const [adding, setAdding] = useState<School | null>(null);

  useEffect(() => {
    loadSchools().then(setSchools);
  }, []);

  if (!schools) return null;

  const persist = (next: School[]) => {
    setSchools(next);
    saveSchools(next);
  };

  const sorted = [...schools].sort((a, b) => {
    const active = (s: School) => (s.status === 'planning' || s.status === 'in_progress' ? 0 : 1);
    return active(a) - active(b) || (a.deadline || '9999').localeCompare(b.deadline || '9999');
  });

  async function startAdd() {
    const school = emptySchool();
    const target = await currentTarget().catch(() => null);
    if (target?.url.startsWith('http')) school.portalUrl = target.url;
    setAdding(school);
  }

  return (
    <div className="space-y-3">
      {!adding ? (
        <Button variant="primary" className="w-full" onClick={startAdd}>
          {tr('+ Add school', '+ 添加学校')}
        </Button>
      ) : (
        <Card title={tr('Add school', '添加学校')}>
          <div className="grid grid-cols-2 gap-2">
            <Field label={tr('School', '学校')}>
              <Input autoFocus value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
            </Field>
            <Field label={tr('Program', '项目')}>
              <Input value={adding.program} placeholder="MS in CS" onChange={(e) => setAdding({ ...adding, program: e.target.value })} />
            </Field>
            <Field label={tr('Deadline', '截止日期')}>
              <Input type="date" value={adding.deadline} onChange={(e) => setAdding({ ...adding, deadline: e.target.value })} />
            </Field>
            <Field label={tr('Portal URL', '网申地址')} hint={tr('Filled in from the current page', '已自动填入当前页面')}>
              <Input value={adding.portalUrl} onChange={(e) => setAdding({ ...adding, portalUrl: e.target.value })} />
            </Field>
          </div>
          <div className="mt-2 flex gap-2">
            <Button
              variant="primary"
              disabled={!adding.name.trim()}
              onClick={() => {
                persist([...schools, adding]);
                setAdding(null);
              }}
            >
              {tr('Save', '保存')}
            </Button>
            <Button onClick={() => setAdding(null)}>{tr('Cancel', '取消')}</Button>
          </div>
        </Card>
      )}

      {sorted.length === 0 && !adding && (
        <p className="px-1 text-[12px] text-slate-500">
          {tr(
            'No schools yet. Add one to track its deadline, status and to-dos. Clicking "Add to-dos" on the Fill tab also creates it for you.',
            '还没有学校。添加后可以记录截止日期、状态和每所学校的待办;在填表页点「加入待办」也会自动建好。',
          )}
        </p>
      )}
      {sorted.map((s) => (
        <SchoolCard
          key={s.id}
          school={s}
          onChange={(next) => persist(schools.map((x) => (x.id === next.id ? next : x)))}
          onDelete={() => persist(schools.filter((x) => x.id !== s.id))}
        />
      ))}
    </div>
  );
}
