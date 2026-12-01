// 界面语言:默认英文,可切换到简体中文。
// 每个调用处写一对文字,英文在前:tr('Scan this page', '扫描本页')。

export type Lang = 'en' | 'zh';

export const LANGS: Lang[] = ['en', 'zh'];

let current: Lang = 'en';

export function setLang(l: Lang) {
  current = l === 'zh' ? 'zh' : 'en';
}

export function getLang(): Lang {
  return current;
}

/** 按当前语言返回其中一句 */
export function tr(en: string, zh: string): string {
  return current === 'zh' ? zh : en;
}

/** 让 AI 用哪种语言写给用户看的说明 */
export const outputLanguage = () => (current === 'zh' ? 'Simplified Chinese' : 'English');
