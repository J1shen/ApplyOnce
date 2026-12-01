import { defineContentScript } from 'wxt/utils/define-content-script';
import { browser } from 'wxt/browser';
import type { ContentMessage } from '../src/types';
import { collectListedText, fillableKeys, scanDocument } from '../src/scanner/scan';
import { fillAll, highlight, clearHighlights, focusField } from '../src/filler/fill';
import { setLang } from '../src/i18n';

// 不常驻页面:只有你在侧边栏点"扫描本页"时才注入。
export default defineContentScript({
  matches: ['<all_urls>'],
  registration: 'runtime',
  main() {
    const w = window as unknown as { __applyonceLoaded?: boolean };
    if (w.__applyonceLoaded) return;
    w.__applyonceLoaded = true;

    browser.runtime.onMessage.addListener((msg: ContentMessage, _sender, sendResponse) => {
      switch (msg?.type) {
        case 'applyonce:scan':
          sendResponse({ fields: scanDocument(document), url: location.href, title: document.title, listedText: collectListedText(document) });
          return;
        case 'applyonce:fill': {
          // 填写失败的说明要和侧边栏的语言一致
          if (msg.lang) setLang(msg.lang);
          // 选了某些选项后页面会显示新的问题(如选 Foreigner 后出现 Nationality):等页面脚本跑完再数一次
          const before = fillableKeys(document);
          const outcomes = fillAll(document, msg.items);
          setTimeout(() => {
            const after = fillableKeys(document);
            const newFields = [...after].filter((k) => !before.has(k)).length;
            sendResponse({ outcomes, newFields });
          }, 600);
          return true;
        }
        case 'applyonce:highlight':
          highlight(document, msg.states);
          sendResponse({ ok: true });
          return;
        case 'applyonce:clear':
          clearHighlights(document);
          sendResponse({ ok: true });
          return;
        case 'applyonce:focus':
          focusField(document, msg.fieldId);
          sendResponse({ ok: true });
          return;
      }
    });
  },
});
