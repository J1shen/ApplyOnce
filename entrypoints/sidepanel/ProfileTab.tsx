import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  emptyEducation,
  emptyExperience,
  emptyRecommender,
  normalizeProfile,
  type Profile,
  type TestKey,
} from '../../src/profile/schema';
import { getString } from '../../src/profile/paths';
import { setIn } from '../../src/profile/edit';
import { describeMerge, mergeImported } from '../../src/profile/importCv';
import { loadProfile, saveProfile } from '../../src/storage';
import { Button, Card, Field, Input, Notice, Select, TextArea } from './ui';
import MaterialsPanel from './MaterialsPanel';
import { tr } from '../../src/i18n';

interface FieldDef {
  key: string;
  label: string;
  type?: 'text' | 'date' | 'month' | 'email' | 'tel' | 'textarea';
  placeholder?: string;
  options?: string[];
  wide?: boolean;
  hint?: string;
}

// 字段定义在渲染时才生成,标签跟随当前界面语言
const personalFields = (): FieldDef[] => [
  { key: 'salutation', label: tr('Salutation', '称谓'), options: ['', 'Mr', 'Ms', 'Mdm', 'Dr'] },
  { key: 'gender', label: tr('Gender', '性别'), options: ['', 'Male', 'Female', 'Non-binary', 'Prefer not to say'] },
  { key: 'firstName', label: tr('First name (pinyin)', '名(拼音)'), placeholder: 'Xiaoming' },
  { key: 'lastName', label: tr('Last name (pinyin)', '姓(拼音)'), placeholder: 'Wang' },
  { key: 'middleName', label: tr('Middle name', '中间名') },
  { key: 'preferredName', label: tr('Preferred English name', '常用英文名'), placeholder: 'Sam' },
  { key: 'nativeName', label: tr('Chinese name', '中文姓名') },
  {
    key: 'passportName',
    label: tr('Name in passport', '护照姓名'),
    placeholder: 'WANG Xiaoming',
    hint: tr('Exactly as in your passport, surname first in capitals', '和护照完全一致,姓大写在前'),
  },
  { key: 'email', label: tr('Email', '邮箱'), type: 'email', wide: true },
  { key: 'phone', label: tr('Phone', '电话'), type: 'tel', placeholder: '+86 138 0000 0000' },
  { key: 'birthDate', label: tr('Date of birth', '出生日期'), type: 'date' },
  { key: 'citizenship', label: tr('Citizenship', '国籍'), placeholder: 'China' },
  { key: 'countryOfBirth', label: tr('Country of birth', '出生国家'), placeholder: 'China' },
  { key: 'cityOfBirth', label: tr('City of birth', '出生城市'), placeholder: 'Beijing' },
  { key: 'firstLanguage', label: tr('First language', '母语'), placeholder: 'Chinese (Mandarin)' },
  {
    key: 'race',
    label: tr('Race', '种族'),
    placeholder: 'Chinese',
    hint: tr('Asked by Singapore schools; ethnic Chinese applicants enter Chinese', '新加坡学校会问,华人填 Chinese'),
  },
  { key: 'religion', label: tr('Religion', '宗教'), placeholder: 'No Religion' },
  { key: 'maritalStatus', label: tr('Marital status', '婚姻状况'), options: ['', 'Single', 'Married'] },
  { key: 'linkedin', label: 'LinkedIn', placeholder: 'https://www.linkedin.com/in/…', wide: true },
];

const addressFields = (): FieldDef[] => [
  { key: 'line1', label: tr('Address line 1', '地址第一行'), wide: true, placeholder: 'Room 101, No. 1 Example Road' },
  { key: 'line2', label: tr('Address line 2', '地址第二行'), wide: true },
  { key: 'city', label: tr('City', '城市') },
  { key: 'state', label: tr('State/Province', '州/省') },
  { key: 'postalCode', label: tr('Postal code', '邮编') },
  { key: 'country', label: tr('Country', '国家'), placeholder: 'China' },
];

const educationFields = (): FieldDef[] => [
  { key: 'institution', label: tr('School', '学校'), wide: true, placeholder: 'Tsinghua University' },
  { key: 'degree', label: tr('Degree', '学位'), placeholder: 'Bachelor of Engineering' },
  { key: 'major', label: tr('Major', '专业'), placeholder: 'Computer Science' },
  { key: 'minor', label: tr('Minor', '辅修') },
  { key: 'startDate', label: tr('Start', '入学'), type: 'month' },
  { key: 'endDate', label: tr('Graduation (or expected)', '毕业(或预计)'), type: 'month' },
  { key: 'gpa', label: 'GPA', placeholder: '3.8' },
  { key: 'gpaScale', label: tr('GPA scale', 'GPA 满分'), placeholder: '4.0' },
  { key: 'rank', label: tr('Rank', '排名'), placeholder: '5/120' },
  {
    key: 'honours',
    label: tr('Honours', '荣誉等级'),
    placeholder: 'First Class Honours',
    hint: tr('Usually empty for degrees from mainland China', '国内学位一般留空'),
  },
  { key: 'city', label: tr('City', '城市') },
  { key: 'country', label: tr('Country', '国家') },
];

const testFields = (): { key: TestKey; title: string; fields: FieldDef[] }[] => {
  const total: FieldDef = { key: 'total', label: tr('Total', '总分') };
  const date: FieldDef = { key: 'date', label: tr('Test date', '考试日期'), type: 'date' };
  const regNo: FieldDef = { key: 'registrationNumber', label: tr('Registration number', '考生号') };
  const sections: FieldDef[] = [
    { key: 'reading', label: tr('Reading', '阅读') },
    { key: 'listening', label: tr('Listening', '听力') },
    { key: 'speaking', label: tr('Speaking', '口语') },
    { key: 'writing', label: tr('Writing', '写作') },
  ];
  return [
    { key: 'toefl', title: 'TOEFL', fields: [total, ...sections, date, regNo] },
    {
      key: 'ielts',
      title: 'IELTS',
      fields: [total, ...sections, date, { key: 'registrationNumber', label: tr('TRF number', 'TRF 号') }],
    },
    {
      key: 'gre',
      title: 'GRE',
      fields: [
        { key: 'verbal', label: 'Verbal' }, { key: 'quant', label: 'Quant' }, { key: 'writing', label: tr('Analytical Writing', '写作 AW') },
        total, date, regNo,
      ],
    },
    { key: 'gmat', title: 'GMAT', fields: [total, { key: 'verbal', label: 'Verbal' }, { key: 'quant', label: 'Quant' }, date] },
    { key: 'duolingo', title: 'Duolingo', fields: [total, date] },
  ];
};

const experienceFields = (): FieldDef[] => [
  { key: 'organization', label: tr('Organization', '单位'), wide: true },
  { key: 'title', label: tr('Title', '职位') },
  { key: 'kind', label: tr('Type', '类型'), options: ['work', 'research', 'internship', 'other'] },
  { key: 'startDate', label: tr('Start', '开始'), type: 'month' },
  { key: 'endDate', label: tr('End (leave empty if current)', '结束(在职留空)'), type: 'month' },
  { key: 'city', label: tr('City', '城市') },
  { key: 'country', label: tr('Country', '国家') },
  { key: 'description', label: tr('Description', '描述'), type: 'textarea', wide: true },
];

const kindLabels = (): Record<string, string> => ({
  work: tr('Work', '工作'),
  research: tr('Research', '科研'),
  internship: tr('Internship', '实习'),
  other: tr('Other', '其他'),
});

const recommenderFields = (): FieldDef[] => [
  { key: 'salutation', label: tr('Salutation', '称谓'), options: ['', 'Prof.', 'Assoc Prof.', 'Asst Prof.', 'Dr.', 'Mr.', 'Ms.'] },
  { key: 'yearsKnown', label: tr('Years known', '认识几年'), placeholder: '2' },
  { key: 'firstName', label: tr('First name', '名') },
  { key: 'lastName', label: tr('Last name', '姓') },
  { key: 'title', label: tr('Title', '职称'), placeholder: 'Professor' },
  { key: 'organization', label: tr('Organization', '单位') },
  { key: 'email', label: tr('Email', '邮箱'), type: 'email', wide: true },
  { key: 'phone', label: tr('Phone', '电话') },
  { key: 'relationship', label: tr('Relationship', '关系'), placeholder: 'Thesis advisor' },
];

const nextOfKinFields = (): FieldDef[] => [
  { key: 'firstName', label: tr('First name (pinyin)', '名(拼音)') },
  { key: 'lastName', label: tr('Last name (pinyin)', '姓(拼音)') },
  { key: 'relationship', label: tr('Relationship', '关系'), placeholder: 'Father' },
  { key: 'phone', label: tr('Phone', '电话'), type: 'tel', placeholder: '+86 139 0000 0000' },
  { key: 'email', label: tr('Email', '邮箱'), type: 'email', wide: true },
];

function Section({ title, children, defaultOpen = false, count }: { title: string; children: ReactNode; defaultOpen?: boolean; count?: number }) {
  return (
    <details open={defaultOpen} className="group rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800/60">
      <summary className="cursor-pointer select-none px-3 py-2 text-[13px] font-semibold">
        {title}
        {count !== undefined && <span className="ml-1 font-normal text-slate-400">({count})</span>}
      </summary>
      <div className="space-y-3 border-t border-slate-100 p-3 dark:border-slate-700">{children}</div>
    </details>
  );
}

const listNames = () => ({
  education: tr('education', '教育经历'),
  experience: tr('experience', '经历'),
  recommenders: tr('recommenders', '推荐人'),
});

export default function ProfileTab() {
  const [draft, setDraft] = useState<Profile | null>(null);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red' | 'blue'; text: string } | null>(null);
  const jsonInput = useRef<HTMLInputElement>(null);
  // 资料提取是异步的,回调里要拿到最新的档案草稿
  const draftRef = useRef<Profile | null>(null);
  draftRef.current = draft;

  useEffect(() => {
    loadProfile().then(setDraft);
  }, []);

  if (!draft) return null;

  const update = (next: Profile) => {
    setDraft(next);
    setDirty(true);
  };
  const setPath = (path: string, value: string) => update(setIn(draft, path, value));

  const kinds = kindLabels();
  const renderFields = (prefix: string, defs: FieldDef[]) => (
    <div className="grid grid-cols-2 gap-2">
      {defs.map((d) => {
        const path = `${prefix}.${d.key}`;
        const value = getString(draft, path);
        const onChange = (v: string) => setPath(path, v);
        return (
          <div key={path} className={d.wide || d.type === 'textarea' ? 'col-span-2' : ''}>
            <Field label={d.label} hint={d.hint}>
              {d.options ? (
                <Select value={value} onChange={(e) => onChange(e.target.value)}>
                  {d.options.map((o) => (
                    <option key={o} value={o}>
                      {kinds[o] ?? (o || '—')}
                    </option>
                  ))}
                </Select>
              ) : d.type === 'textarea' ? (
                <TextArea value={value} onChange={(e) => onChange(e.target.value)} />
              ) : (
                <Input type={d.type ?? 'text'} value={value} placeholder={d.placeholder} onChange={(e) => onChange(e.target.value)} />
              )}
            </Field>
          </div>
        );
      })}
    </div>
  );

  function listSection<K extends 'education' | 'experience' | 'recommenders'>(
    key: K,
    title: string,
    itemTitle: (i: number) => string,
    defs: FieldDef[],
    make: () => Profile[K][number],
    addLabel: string,
  ) {
    const items = draft![key] as Profile[K][number][];
    return (
      <Section title={title} count={items.length}>
        {items.map((_, i) => (
          <Card
            key={i}
            title={itemTitle(i)}
            actions={
              <Button variant="danger" className="px-1.5 py-0.5 text-[11px]" onClick={() => update({ ...draft!, [key]: items.filter((__, j) => j !== i) })}>
                {tr('Delete', '删除')}
              </Button>
            }
          >
            {renderFields(`${key}[${i}]`, defs)}
          </Card>
        ))}
        <Button onClick={() => update({ ...draft!, [key]: [...items, make()] })}>{addLabel}</Button>
      </Section>
    );
  }

  async function save() {
    await saveProfile(draft!);
    setDirty(false);
    setMsg({ tone: 'green', text: tr('Profile saved.', '档案已保存。') });
  }

  /** 资料库提取出的档案:只补空白,返回给资料库显示的说明 */
  function onExtracted(imported: Profile, files: string[], notes: string[]): string {
    const before = draftRef.current!;
    const next = mergeImported(before, imported);
    draftRef.current = next;
    update(next);
    setMsg(null);
    const { filled, added } = describeMerge(before, next);
    const names = listNames();
    const addedText = Object.entries(added)
      .map(([k, n]) => tr(`${names[k as keyof typeof names]} ${n}`, `${names[k as keyof typeof names]} ${n} 条`))
      .join(tr(', ', '、'));
    const fileCount = tr(`${files.length} ${files.length === 1 ? 'file' : 'files'}`, `${files.length} 个文件`);
    const filledCount = tr(`${filled} ${filled === 1 ? 'item' : 'items'}`, `${filled} 项`);
    return (
      tr(
        `Extracted from ${fileCount}: filled ${filledCount}${addedText ? ` (new entries: ${addedText})` : ''}. Existing content was left unchanged. `,
        `已从 ${fileCount}提取:补了 ${filledCount}${addedText ? `(新增${addedText})` : ''}。已有内容没动。`,
      ) +
      (notes.length ? tr(`Please note: ${notes.join('; ')}. `, `请注意:${notes.join(';')}。`) : '') +
      tr('Check it, then click "Save profile" below.', '检查后点下方「保存档案」。')
    );
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'applyonce-profile.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function importJson(file: File) {
    try {
      update(normalizeProfile(JSON.parse(await file.text())));
      setMsg({ tone: 'green', text: tr('JSON loaded. Check it, then click "Save profile".', '已载入 JSON,检查后点「保存档案」。') });
    } catch {
      setMsg({ tone: 'red', text: tr("This file isn't a valid profile JSON.", '这个文件不是有效的档案 JSON。') });
    }
  }

  return (
    <div className="space-y-3 pb-14">
      <Card title={tr('Application files', '申请资料')}>
        <MaterialsPanel onExtracted={onExtracted} />
      </Card>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <Section title={tr('Personal information', '基本信息')} defaultOpen>
        {renderFields('personal', personalFields())}
      </Section>
      <Section title={tr('Address', '地址')}>{renderFields('address', addressFields())}</Section>
      {listSection(
        'education',
        tr('Education', '教育经历'),
        (i) => tr(`School #${i + 1}`, `学校 #${i + 1}`),
        educationFields(),
        emptyEducation,
        tr('+ Add education', '+ 添加教育经历'),
      )}
      <Section title={tr('Test scores', '标化成绩')}>
        {testFields().map((t) => (
          <Card key={t.key} title={t.title}>
            {renderFields(`tests.${t.key}`, t.fields)}
          </Card>
        ))}
      </Section>
      {listSection(
        'experience',
        tr('Work / research experience', '工作 / 科研经历'),
        (i) => tr(`Experience #${i + 1}`, `经历 #${i + 1}`),
        experienceFields(),
        emptyExperience,
        tr('+ Add experience', '+ 添加经历'),
      )}
      {listSection(
        'recommenders',
        tr('Recommenders', '推荐人'),
        (i) => tr(`Recommender #${i + 1}`, `推荐人 #${i + 1}`),
        recommenderFields(),
        emptyRecommender,
        tr('+ Add recommender', '+ 添加推荐人'),
      )}
      <Section title={tr('Emergency contact', '紧急联系人')}>
        <p className="text-[11px] text-slate-500">
          {tr(
            'Schools in Singapore and some other places ask for a next of kin; usually one of your parents.',
            '新加坡等地的学校要求填 Next of Kin,一般填父母之一。',
          )}
        </p>
        {renderFields('nextOfKin', nextOfKinFields())}
      </Section>
      <Section title={tr('Custom fields', '自定义字段')} count={draft.custom.length}>
        <p className="text-[11px] text-slate-500">
          {tr(
            "Fixed details that applications ask for but aren't above, such as a WeChat ID or undergraduate student number. Write the label the way the application words it, so it can be matched automatically.",
            '网申里有、上面没有的固定信息,比如 WeChat ID、本科学号。标签写成网申上的说法,方便自动匹配。',
          )}
        </p>
        {draft.custom.map((c, i) => (
          <div key={i} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Field label={tr('Label', '标签')}>
                <Input value={c.label} onChange={(e) => setPath(`custom[${i}].label`, e.target.value)} />
              </Field>
            </div>
            <div className="min-w-0 flex-1">
              <Field label={tr('Value', '值')}>
                <Input value={c.value} onChange={(e) => setPath(`custom[${i}].value`, e.target.value)} />
              </Field>
            </div>
            <Button variant="danger" onClick={() => update({ ...draft, custom: draft.custom.filter((_, j) => j !== i) })}>
              {tr('Delete', '删')}
            </Button>
          </div>
        ))}
        <Button onClick={() => update({ ...draft, custom: [...draft.custom, { label: '', value: '' }] })}>{tr('+ Add custom field', '+ 添加自定义字段')}</Button>
      </Section>

      <Card>
        <div className="flex flex-wrap gap-2">
          <Button onClick={exportJson}>{tr('Export backup', '导出备份')}</Button>
          <Button onClick={() => jsonInput.current?.click()}>{tr('Load backup', '载入备份')}</Button>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          {tr(
            "Your profile is stored only in this computer's browser. Use pinyin and English for English-language applications. Passport and ID numbers are not kept in the profile; fill them in yourself when asked.",
            '档案只存在这台电脑的浏览器里。英文网申请用拼音和英文填写。护照号、身份证号这类信息不在档案里,遇到时请自己填。',
          )}
        </p>
        <input ref={jsonInput} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
      </Card>

      <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white/95 p-2 backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
        <Button variant="primary" className="w-full" disabled={!dirty} onClick={save}>
          {dirty ? tr('Save profile', '保存档案') : tr('Saved', '已保存')}
        </Button>
      </div>
    </div>
  );
}
