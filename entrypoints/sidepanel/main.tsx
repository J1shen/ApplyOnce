import React from 'react';
import ReactDOM from 'react-dom/client';
import App, { applyLang } from './App';
import { loadSettings } from '../../src/storage';
import './style.css';

// 先读出界面语言再渲染,免得第一屏闪一下另一种语言
async function start() {
  try {
    applyLang((await loadSettings()).lang);
  } catch {
    applyLang('en');
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

start();
