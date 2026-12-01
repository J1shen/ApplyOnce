import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ManualAttachment, ManualBridge, ManualRequest } from '../../src/llm/structured';
import { tr } from '../../src/i18n';
import { Button, TextArea } from './ui';

// 复制粘贴方式:插件把请求变成一段提示,你贴到 Claude.ai 或 ChatGPT,再把回复贴回来。
// 用的是你自己的订阅,插件不碰账号。

const Ctx = createContext<ManualBridge | null>(null);

/** 拿到复制粘贴的入口;不在 ManualProvider 里时为 null */
export const useManualBridge = () => useContext(Ctx);

interface Pending {
  id: number;
  req: ManualRequest;
  resolve: (reply: string) => void;
  reject: (e: Error) => void;
}

function download(a: ManualAttachment) {
  const bin = atob(a.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: a.mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = a.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CHATS = [
  { name: 'Claude.ai', url: 'https://claude.ai/new' },
  { name: 'ChatGPT', url: 'https://chatgpt.com/' },
];

function Dialog({ p, onDone }: { p: Pending; onDone: () => void }) {
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const promptBox = useRef<HTMLTextAreaElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(p.req.prompt);
      setCopied(true);
    } catch {
      // 剪贴板不让写时,展开提示让用户自己全选复制
      const box = promptBox.current;
      if (box) {
        (box.closest('details') as HTMLDetailsElement | null)?.setAttribute('open', '');
        box.select();
      }
      setError(tr("Couldn't copy automatically. The prompt is selected below: press Cmd/Ctrl+C.", '没法自动复制。提示已在下面选中,请按 Cmd/Ctrl+C。'));
    }
  }

  function use() {
    const err = p.req.validate(reply);
    if (err) {
      setError(err);
      return;
    }
    p.resolve(reply);
    onDone();
  }

  function cancel() {
    p.reject(new Error(tr('Cancelled', '已取消')));
    onDone();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 p-2" onKeyDown={(e) => e.key === 'Escape' && cancel()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={p.req.title}
        className="max-h-[96vh] w-full overflow-auto rounded-lg border border-slate-200 bg-white p-3 text-[12px] shadow-xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="text-[13px] font-semibold">{p.req.title}</div>
        <p className="mt-0.5 text-[11px] text-slate-500">
          {tr('Copy & paste mode: use your own Claude or ChatGPT subscription. ApplyOnce never sees your account.', '复制粘贴方式:用你自己的 Claude 或 ChatGPT 订阅,插件不碰你的账号。')}
        </p>

        <ol className="mt-2 space-y-2.5">
          <li>
            <div className="font-medium">{tr('1. Copy the prompt', '1. 复制提示')}</div>
            <div className="mt-1 flex items-center gap-2">
              <Button variant="primary" onClick={copy}>
                {copied ? tr('Copied ✓', '已复制 ✓') : tr('Copy prompt', '复制提示')}
              </Button>
              <span className="text-[11px] text-slate-400">{tr(`${p.req.prompt.length.toLocaleString()} characters`, `${p.req.prompt.length.toLocaleString()} 个字符`)}</span>
            </div>
            <details className="mt-1">
              <summary className="cursor-pointer text-[11px] text-slate-500">{tr('Show prompt', '查看提示')}</summary>
              <TextArea ref={promptBox} readOnly rows={6} value={p.req.prompt} aria-label={tr('Prompt', '提示')} className="mt-1 font-mono text-[10px]" />
            </details>
          </li>
          <li>
            <div className="font-medium">{tr('2. Paste it into a new chat and send', '2. 粘贴到新对话里发送')}</div>
            <div className="mt-1 flex gap-3">
              {CHATS.map((c) => (
                <a key={c.name} href={c.url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                  {tr(`Open ${c.name}`, `打开 ${c.name}`)} ↗
                </a>
              ))}
            </div>
            {p.req.attachments.length > 0 && (
              <div className="mt-1.5 rounded border border-amber-200 bg-amber-50 p-2 text-[11px] dark:border-amber-800 dark:bg-amber-950/40">
                <div>{tr('Also attach these files to the chat (drag them in before sending):', '发送前把这些文件也拖进对话里:')}</div>
                <ul className="mt-1 space-y-0.5">
                  {p.req.attachments.map((a) => (
                    <li key={a.name} className="flex items-center gap-2">
                      <span className="truncate">{a.name}</span>
                      <button className="shrink-0 text-blue-600 hover:underline" onClick={() => download(a)}>
                        {tr('Save a copy', '另存一份')}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </li>
          <li>
            <div className="font-medium">{tr('3. Paste the whole reply here', '3. 把完整回复贴回这里')}</div>
            <TextArea
              rows={6}
              className="mt-1"
              value={reply}
              aria-label={tr('AI reply', 'AI 回复')}
              placeholder={tr('Paste the reply (JSON) here', '把回复(JSON)粘贴到这里')}
              onChange={(e) => {
                setReply(e.target.value);
                setError('');
              }}
            />
            {error && <div className="mt-1 text-[11px] text-red-600">{error}</div>}
          </li>
        </ol>

        <div className="mt-3 flex justify-end gap-2">
          <Button variant="ghost" onClick={cancel}>
            {tr('Cancel', '取消')}
          </Button>
          <Button variant="primary" disabled={!reply.trim()} onClick={use}>
            {tr('Use this reply', '用这个回复')}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ManualProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<Pending[]>([]);
  const nextId = useRef(0);
  const bridge = useCallback<ManualBridge>(
    (req) => new Promise((resolve, reject) => setQueue((q) => [...q, { id: ++nextId.current, req, resolve, reject }])),
    [],
  );
  // 侧边栏关掉时没处理的请求都算取消
  const queueRef = useRef(queue);
  queueRef.current = queue;
  useEffect(() => () => queueRef.current.forEach((p) => p.reject(new Error(tr('Cancelled', '已取消')))), []);
  const current = queue[0];
  return (
    <Ctx.Provider value={bridge}>
      {children}
      {current && <Dialog key={current.id} p={current} onDone={() => setQueue((q) => q.slice(1))} />}
    </Ctx.Provider>
  );
}
