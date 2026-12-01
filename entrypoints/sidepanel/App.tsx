import { useState } from 'react';
import FillTab from './FillTab';
import ProfileTab from './ProfileTab';
import TrackerTab from './TrackerTab';
import SettingsTab from './SettingsTab';
import { cx } from './ui';
import { ManualProvider } from './ManualDialog';
import { getLang, setLang, tr, type Lang } from '../../src/i18n';
import { loadSettings, saveSettings } from '../../src/storage';

type TabId = 'fill' | 'profile' | 'tracker' | 'settings';

// 标签名在渲染时才生成,跟随当前界面语言
const tabs = (): { id: TabId; label: string }[] => [
  { id: 'fill', label: tr('Fill', '填表') },
  { id: 'profile', label: tr('Profile', '档案') },
  { id: 'tracker', label: tr('Tracker', '进度') },
  { id: 'settings', label: tr('Settings', '设置') },
];

const LANG_CHOICES: { id: Lang; label: string }[] = [
  { id: 'en', label: 'EN' },
  { id: 'zh', label: '中文' },
];

/** 切换界面语言:模块里的当前语言,以及页面的 lang 属性和标题 */
export function applyLang(l: Lang) {
  setLang(l);
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en';
  document.title = tr('ApplyOnce', 'ApplyOnce 网申助手');
}

export default function App() {
  const [tab, setTab] = useState<TabId>('fill');
  // 语言变了整个侧边栏重新渲染;已经算好存在状态里的文字(旧的扫描结果、提示)等下次操作再更新
  const [lang, setLangState] = useState<Lang>(getLang);

  async function changeLang(l: Lang) {
    if (l === getLang()) return;
    applyLang(l);
    setLangState(l);
    // 只改语言这一项,其余设置原样保留
    const s = await loadSettings();
    await saveSettings({ ...s, lang: l });
  }

  return (
    <ManualProvider>
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
        <div className="flex items-baseline justify-between px-3 pt-2.5">
          <h1 className="text-[15px] font-bold">ApplyOnce</h1>
          <span className="text-[11px] text-slate-400">{tr('You always click submit yourself', '提交永远由你自己点')}</span>
        </div>
        <div className="flex items-center gap-1 px-2 pt-1">
          <nav className="flex flex-1 gap-1" role="tablist">
            {tabs().map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cx(
                  'flex-1 border-b-2 px-2 py-1.5 text-[13px] font-medium',
                  tab === t.id ? 'border-blue-600 text-blue-600 dark:text-blue-400' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200',
                )}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div role="group" aria-label={tr('Language', '语言')} className="flex shrink-0 items-center text-[11px]" data-testid="lang-toggle">
            {LANG_CHOICES.map((c, i) => (
              <span key={c.id} className="flex items-center">
                {i > 0 && <span className="px-0.5 text-slate-300 dark:text-slate-600">/</span>}
                <button
                  aria-pressed={lang === c.id}
                  onClick={() => changeLang(c.id)}
                  className={cx(
                    'rounded px-1 py-0.5',
                    lang === c.id ? 'font-semibold text-blue-600 dark:text-blue-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200',
                  )}
                >
                  {c.label}
                </button>
              </span>
            ))}
          </div>
        </div>
      </header>
      <main className="flex-1 p-3">
        {/* 填表页和档案页保持挂载:切走再回来,扫描结果和没保存的修改都还在 */}
        <div hidden={tab !== 'fill'}>
          <FillTab onGoto={setTab} />
        </div>
        <div hidden={tab !== 'profile'}>
          <ProfileTab />
        </div>
        {tab === 'tracker' && <TrackerTab />}
        {tab === 'settings' && <SettingsTab lang={lang} onLangChange={changeLang} />}
      </main>
    </div>
    </ManualProvider>
  );
}

export type { TabId };
