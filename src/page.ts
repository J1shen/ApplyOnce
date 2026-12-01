import { browser } from 'wxt/browser';
import type { ContentMessage, FillItem, FillResponse, HighlightState, ScanResult } from './types';
import { getLang, tr } from './i18n';

// 侧边栏和当前网页之间的通信。

export interface PageTarget {
  tabId: number;
  url: string;
}

/** 当前要操作的标签页。测试时可以用 ?tabId= 指定。 */
export async function currentTarget(): Promise<PageTarget | null> {
  const override = new URLSearchParams(location.search).get('tabId');
  if (override) {
    const tab = await browser.tabs.get(Number(override));
    return tab.id != null ? { tabId: tab.id, url: tab.url ?? '' } : null;
  }
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab?.id != null ? { tabId: tab.id, url: tab.url ?? '' } : null;
}

async function ensureInjected(tabId: number) {
  await browser.scripting.executeScript({ target: { tabId }, files: ['/content-scripts/content.js'] });
}

async function send<T>(tabId: number, msg: ContentMessage): Promise<T> {
  return (await browser.tabs.sendMessage(tabId, msg)) as T;
}

export async function scanPage(tabId: number): Promise<ScanResult> {
  await ensureInjected(tabId);
  return send(tabId, { type: 'applyonce:scan' });
}

export async function fillPage(tabId: number, items: FillItem[]): Promise<FillResponse> {
  const res = await send<Partial<FillResponse>>(tabId, { type: 'applyonce:fill', items, lang: getLang() });
  return { outcomes: res.outcomes ?? [], newFields: res.newFields ?? 0 };
}

export const highlightPage = (tabId: number, states: Record<string, HighlightState>) =>
  send(tabId, { type: 'applyonce:highlight', states });

export const clearPage = (tabId: number) => send(tabId, { type: 'applyonce:clear' }).catch(() => {});

export const focusOnPage = (tabId: number, fieldId: string) => send(tabId, { type: 'applyonce:focus', fieldId }).catch(() => {});

/** 网页拒绝注入时(chrome:// 页面、应用商店等)给出可读的提示 */
export function describePageError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/Cannot access|cannot be scripted|chrome:\/\/|extensions gallery/i.test(msg)) return tr(
      "This page doesn't allow extensions to read it (a browser page or the extension store). Switch to a school's application page.",
      '这个页面不允许插件读取(浏览器内部页面或应用商店),请切到学校网申页面',
    );
  if (/Receiving end does not exist|Could not establish connection/i.test(msg)) return tr('Lost the connection to the page. Reload the page and scan again.', '和页面的连接断了,请刷新页面后重新扫描');
  return msg;
}
