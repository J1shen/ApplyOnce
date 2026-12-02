import { useEffect, useRef, useState } from 'react';
import {
  ACCEPT,
  MAX_TOTAL_BYTES,
  defaultForDrafts,
  docTypeLabels,
  formatBytes,
  intake,
  totalBytes,
  type Material,
  type Materials,
} from '../../src/materials';
import type { Profile } from '../../src/profile/schema';
import { extractProfile } from '../../src/profile/importCv';
import { describeError } from '../../src/llm/client';
import { isClaudeModel, makeLlm } from '../../src/llm/structured';
import { isManual, llmEnabled } from '../../src/settings';
import { useManualBridge } from './ManualDialog';
import { templateZip } from '../../src/template';
import { loadMaterials, loadSettings, saveMaterials } from '../../src/storage';
import { newId } from '../../src/tracker/types';
import { Badge, Button, Notice, TextArea, seconds, useElapsed, waited } from './ui';
import { tr } from '../../src/i18n';

type Msg = { tone: 'green' | 'red' | 'blue' | 'yellow'; text: string };

/**
 * 资料库:上传后马上存到本机(和档案的「保存」按钮无关),并自动提取档案信息交给 onExtracted 合并进档案表单。
 * 支持 PDF、图片、Word、TXT、Markdown 和 zip 压缩包。
 */
export default function MaterialsPanel({ onExtracted }: { onExtracted: (p: Profile, files: string[], notes: string[]) => string }) {
  const [m, setM] = useState<Materials | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const bridge = useManualBridge();
  const elapsed = useElapsed(busy);
  const [msg, setMsg] = useState<Msg | null>(null);
  // 提取失败的那批文件:可以改用复制粘贴再试
  const [failed, setFailed] = useState<{ files: Material[]; base: Materials } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadMaterials().then((x) => {
      setM(x);
      setNotes(x.notes);
    });
  }, []);

  if (!m) return null;

  async function commit(next: Materials) {
    setM(next);
    await saveMaterials(next);
  }

  /** 提取一批资料并合并进档案;成功后把识别出的文件类型存回资料库 */
  /** manual:这一次改用复制粘贴(网关忙时的退路),不改设置 */
  async function extract(files: Material[], base: Materials, manual = false) {
    setFailed(null);
    const settings = manual ? { ...(await loadSettings()), authMode: 'manual' as const, ruleOnly: false } : await loadSettings();
    if (!llmEnabled(settings)) {
      setMsg({
        tone: 'yellow',
        text: tr(
          'Files saved. Filling your profile from them needs the AI: set an API key or gateway token in Settings and turn off "Rules only", then click "Extract" next to a file.',
          '资料已保存。自动提取档案需要 AI:请在「设置」里配置 API key 或网关 token,并关闭「仅规则模式」,然后点文件旁的「提取」。',
        ),
      });
      return;
    }
    setMsg({
      tone: 'blue',
      text: tr(
        isManual(settings)
          ? `Reading ${files.map((f) => f.name).join(', ')}… Follow the copy & paste steps in the dialog.`
          : `Reading ${files.map((f) => f.name).join(', ')}… This usually takes 30 seconds to a minute.`,
        isManual(settings)
          ? `正在识别 ${files.map((f) => f.name).join('、')}……请按弹窗里的步骤复制粘贴。`
          : `正在识别 ${files.map((f) => f.name).join('、')}……通常要半分钟到一分钟。`,
      ),
    });
    try {
      // 网关忙(429)时每次要等近一分钟:只重试一次,失败了给复制粘贴的退路
      const res = await extractProfile(makeLlm(settings, bridge, { maxRetries: 1 }), files);
      const next: Materials = {
        ...base,
        files: base.files.map((f) =>
          res.docTypes[f.id] ? { ...f, docType: res.docTypes[f.id], forDrafts: f.forDrafts ?? defaultForDrafts(res.docTypes[f.id]) } : f,
        ),
      };
      await commit(next);
      const summary = onExtracted(res.profile, files.map((f) => f.name), res.notes);
      // 只认文字的模型(比如网关上的 DeepSeek)看不了图片:说清楚跳过了哪些,给复制粘贴的退路
      const skipped = !manual && settings.authMode !== 'openai' && !isClaudeModel(settings.model) ? files.filter((f) => f.kind === 'image') : [];
      if (skipped.length) {
        const names = skipped.map((f) => f.name).join(tr(', ', '、'));
        setMsg({
          tone: 'yellow',
          text: `${summary} ${tr(`${settings.model} cannot read images, so these were skipped: ${names}. Extract them with copy & paste below, or switch to a Claude model.`, `${settings.model} 看不了图片,跳过了:${names}。可以用下面的复制粘贴提取,或换成 Claude 模型。`)}`,
        });
        if (bridge) setFailed({ files: skipped, base: next });
      } else setMsg({ tone: 'green', text: summary });
    } catch (e) {
      setMsg({ tone: 'red', text: tr(`Files saved, but extraction failed: ${describeError(e)}`, `资料已保存,但提取失败:${describeError(e)}`) });
      if (!isManual(settings) && bridge) setFailed({ files, base });
    }
  }

  async function addFiles(list: FileList) {
    setMsg(null);
    setBusy(true);
    try {
      const incoming = await Promise.all(
        Array.from(list).map(async (f) => ({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) })),
      );
      const { materials, skipped } = intake(incoming, newId);
      // 同名文件视为新版本,替换旧的;超出总量的不收
      let files = m!.files.filter((f) => !materials.some((x) => x.name === f.name));
      const added: Material[] = [];
      for (const x of materials) {
        if (totalBytes({ files }) + x.size > MAX_TOTAL_BYTES) {
          skipped.push({
            name: x.name,
            reason: tr(
              `Your files would exceed ${formatBytes(MAX_TOTAL_BYTES)} in total; delete some first`,
              `资料总量会超过 ${formatBytes(MAX_TOTAL_BYTES)},请先删掉一些`,
            ),
          });
          continue;
        }
        files = [...files, x];
        added.push(x);
      }
      const next = { ...m!, files };
      await commit(next);
      const skippedList = skipped.map((s) => tr(`${s.name} (${s.reason})`, `${s.name}(${s.reason})`)).join(tr('; ', ';'));
      const skippedText = skipped.length ? tr(`Not added: ${skippedList}`, `没收下:${skippedList}`) : '';
      if (!added.length) {
        setMsg({ tone: 'red', text: skippedText || tr('No usable files', '没有可用的文件') });
        return;
      }
      await extract(added, next);
      if (skippedText) setMsg((prev) => ({ tone: prev?.tone === 'red' ? 'red' : 'yellow', text: `${prev?.text ?? ''} ${skippedText}` }));
    } finally {
      setBusy(false);
    }
  }

  async function reextract(f: Material) {
    setBusy(true);
    try {
      await extract([f], m!);
    } finally {
      setBusy(false);
    }
  }

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([templateZip() as Uint8Array<ArrayBuffer>], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ApplyOnce-template.zip';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? `${tr('Reading…', '识别中…')}${seconds(elapsed)}` : tr('Upload files to fill your profile', '上传资料,自动填档案')}
        </Button>
        <span className="text-[11px] text-slate-500">
          {tr(
            'Resume, transcripts, TOEFL/IELTS/GRE scores, certificates; PDF, images, Word or zip',
            '简历、成绩单、托福/雅思/GRE 成绩、证书;PDF、图片、Word、zip 都行',
          )}
        </span>
      </div>
      <p className="text-[11px] text-slate-500">
        {tr('No resume handy? ', '没有现成的简历?')}
        <button className="text-blue-600 hover:underline" onClick={downloadTemplate} data-testid="template-download">
          {tr('Download a blank template (.zip)', '下载空白模板(.zip)')}
        </button>
        {tr(
          ', fill it in, add your transcripts and score reports to the folder, zip it and upload.',
          ',填好后把成绩单、成绩报告放进同一个文件夹,压缩上传。',
        )}
      </p>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        data-testid="materials-input"
        onChange={(e) => {
          if (e.target.files?.length) addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {msg && (
        <Notice tone={msg.tone}>
          {msg.text}
          {busy && msg.tone === 'blue' && waited(elapsed)}
        </Notice>
      )}
      {failed && !busy && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            onClick={async () => {
              setBusy(true);
              try {
                await extract(failed.files, m!, true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {tr('Extract these files with copy & paste instead', '改用复制粘贴提取这些文件')}
          </Button>
          <Button
            onClick={async () => {
              setBusy(true);
              try {
                await extract(failed.files, m!);
              } finally {
                setBusy(false);
              }
            }}
          >
            {tr('Try the API again', '再用接口试一次')}
          </Button>
        </div>
      )}
      {m.files.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded border border-slate-200 text-[12px] dark:divide-slate-700 dark:border-slate-700" data-testid="materials-list">
          {m.files.map((f) => (
            <li key={f.id} className="space-y-1 px-2 py-1.5">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate" title={f.name}>
                  {f.name}
                </span>
                <span className="shrink-0 text-[11px] text-slate-400">{formatBytes(f.size)}</span>
              </div>
              <div className="flex items-center gap-2">
                {f.docType && <Badge tone={f.docType === 'identity' ? 'red' : 'blue'}>{docTypeLabels()[f.docType]}</Badge>}
                <span className="flex-1" />
                <label className="flex shrink-0 items-center gap-0.5 text-[11px] text-slate-500" title={tr('Send this file along when you click "AI suggestion" for a question', '点「AI 建议」写问答时带上这份资料')}>
                  <input
                    type="checkbox"
                    aria-label={tr(`Use ${f.name} for drafts`, `${f.name} 写问答时用`)}
                    checked={f.forDrafts ?? (f.docType ? defaultForDrafts(f.docType) : true)}
                    onChange={(e) => commit({ ...m, files: m.files.map((x) => (x.id === f.id ? { ...x, forDrafts: e.target.checked } : x)) })}
                  />
                  {tr('For drafts', '写问答用')}
                </label>
                <button className="shrink-0 text-[11px] text-blue-600 hover:underline disabled:opacity-50" disabled={busy} onClick={() => reextract(f)}>
                  {tr('Extract', '提取')}
                </button>
                <button
                  className="shrink-0 text-[11px] text-red-600 hover:underline"
                  onClick={() => commit({ ...m, files: m.files.filter((x) => x.id !== f.id) })}
                >
                  {tr('Delete', '删除')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <label className="block text-[12px] font-medium">
        {tr('Notes', '补充说明')}
        <TextArea
          className="mt-1"
          rows={3}
          value={notes}
          placeholder={tr(
            'Key points in any language: why this field, your plans after graduating, the experiences you most want admissions to know about…',
            '可以用中文写要点:为什么申请这个方向、毕业后的打算、最想让招生官知道的经历……',
          )}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => notes !== m.notes && commit({ ...m, notes })}
        />
      </label>
      <p className="text-[11px] text-slate-500">
        {tr(
          'Files are stored only on this computer. On upload they are sent to the AI you configured to extract information (only empty profile items are filled; ID numbers are never extracted). Files marked "For drafts" are sent with the question when you click "AI suggestion" (so courses on a transcript can be used too); ID documents, test scores and recommendation letters are unmarked by default.',
          '资料只存在这台电脑。上传时会发给你配置的 AI 提取信息(只补档案里空着的项,证件号码不会提取);勾了「写问答用」的资料在点「AI 建议」时随问题一起发送(成绩单里的课程也能用上),证件、考试成绩和推荐信默认不勾。',
        )}
      </p>
    </div>
  );
}
