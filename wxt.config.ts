import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'ApplyOnce',
    description: 'Pre-fill graduate school applications from one profile. You always click submit yourself.',
    // unlimitedStorage:资料库里的 PDF 会超过 chrome.storage.local 默认的 10MB
    permissions: ['storage', 'unlimitedStorage', 'scripting', 'tabs', 'sidePanel'],
    // 需要在任意学校网申页面注入填表脚本,并访问用户自己配置的 AI 接口地址。
    host_permissions: ['<all_urls>'],
    action: { default_title: 'Open ApplyOnce' },
  },
});
