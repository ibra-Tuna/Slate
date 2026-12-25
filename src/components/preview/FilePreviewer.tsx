import { Suspense, useEffect, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { copyText } from '../../lib/clipboard';
import { Icon } from '../../design/icons/Icon';
import { lazyPreload } from '../../lib/lazyPreload';
import { Button } from '../../primitives/Button';
import { SkeletonRows } from '../../primitives/Skeleton';
import { commands, type FileRead } from '../../shared/bindings';
import { useAppStore } from '../../store/StoreProvider';
import { attachmentId, previewKind } from './previewKind';
import s from './FilePreviewer.module.css';

const CodeViewLazy = lazyPreload(() => import('./CodeView'));
const MarkdownLazy = lazyPreload(() => import('../chat/markdown/Markdown'));
const CodeView = CodeViewLazy.Component;
const Markdown = MarkdownLazy.Component;
export const preloadCodeView = CodeViewLazy.preload;
export const preloadFilePreviewerMarkdown = MarkdownLazy.preload;

const Skeleton = () => <SkeletonRows className={s.skeleton} label="Loading preview" count={6} rowHeight={22} gap={4} />;
const Notice = ({ children }: { children: string }) => <div className={s.notice} role="status">{children}</div>;
const message = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not read that file');

function Unsupported({ path }: { path: string }) {
  return (
    <div className={s.notice} role="status">
      <span>Slate cannot show this kind of file.</span>
      <Button size="sm" variant="ghost" icon="copy" onClick={() => void copyText(path)}>Copy path</Button>
    </div>
  );
}

function ImageView({ path }: { path: string }) {
  const id = attachmentId(path);
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  const openImage = useAppStore(st => st.openImage);
  useEffect(() => {
    if (!id) return;
    let live = true;
    commands.attachmentUrl(id).then(
      u => { if (live) setUrl(/^(data:|blob:|https?:)/.test(u) ? u : convertFileSrc(u)); },
      () => { if (live) setErr(true); },
    );
    return () => { live = false; };
  }, [id]);
  if (!id) return <Unsupported path={path} />;
  if (err) return <Notice>Could not load this image.</Notice>;
  if (!url) return <Skeleton />;
  const alt = path.split('/').pop() ?? path;
  return (
    <div className={`${s.imageWrap} mask-reveal`}>
      <button type="button" className={s.imageButton} aria-label={`Open ${alt} full screen`} onClick={() => openImage({ src: url, alt })}>
        <img className={s.image} src={url} alt={alt} />
      </button>
    </div>
  );
}

/** Lazy read-only preview (code, Markdown, attachment images). Binary and truncated files get a notice. */
export default function FilePreviewer({ tabId, path, markdownMode }: { tabId: string; path: string; markdownMode: 'rendered' | 'source' }) {
  const kind = previewKind(path);
  const needsRead = kind === 'text' || kind === 'markdown';
  const [state, setState] = useState<{ key: string; file?: FileRead; error?: string }>({ key: '' });
  const [attempt, setAttempt] = useState(0);
  const key = `${tabId}\0${path}`;
  // Re-read when the agent edits this open file (CODE-76).
  const changeStamp = useAppStore(st => {
    let latest = '';
    for (const list of Object.values(st.changes)) {
      for (const c of list) if (c.filePath === path && c.timestamp > latest) latest = c.timestamp;
    }
    return latest;
  });
  useEffect(() => {
    if (!needsRead) return;
    let live = true;
    setState(prev => (prev.key === key ? { key: '' } : prev));
    commands.readFile(tabId, path, null, null).then(
      file => { if (live) setState({ key, file }); },
      e => { if (live) setState({ key, error: message(e) }); },
    );
    return () => { live = false; };
  }, [tabId, path, key, needsRead, attempt, changeStamp]);

  if (kind === 'image') return <ImageView path={path} />;
  if (kind === 'media' || kind === 'pdf') return <Unsupported path={path} />;
  if (state.key !== key) return <Skeleton />;
  if (state.error) {
    return (
      <div className={s.error} role="alert">
        <Icon name="alert-circle" size={14} />
        <span className={s.errorText}>{state.error}</span>
        <Button size="sm" variant="ghost" icon="refresh" onClick={() => setAttempt(a => a + 1)}>Retry</Button>
      </div>
    );
  }
  const file = state.file!;
  if (file.binary) return <Notice>Binary file, not shown.</Notice>;
  return (
    <Suspense fallback={<Skeleton />}>
      {file.truncated && <div className={s.banner} role="status">Showing the first 2 MB of this file. The rest is truncated.</div>}
      {kind === 'markdown' && markdownMode === 'rendered'
        ? <div className={s.markdown}><Markdown content={file.content} /></div>
        : <CodeView path={path} content={file.content} startLine={file.startLine} />}
    </Suspense>
  );
}
