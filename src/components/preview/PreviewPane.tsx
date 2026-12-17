import { Suspense, useState } from 'react';
import { Icon } from '../../design/icons/Icon';
import { closeFilePreview } from '../../lib/openFile';
import { lazyPreload } from '../../lib/lazyPreload';
import { IconButton } from '../../primitives/IconButton';
import { SkeletonRows } from '../../primitives/Skeleton';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { EmptyState } from '../layout/EmptyState';
import { baseName, previewKind } from './previewKind';
import s from './FilePreviewer.module.css';

const FilePreviewerLazy = lazyPreload(() => import('./FilePreviewer'));
const FilePreviewer = FilePreviewerLazy.Component;
export const preloadFilePreviewer = FilePreviewerLazy.preload;

/** Preview pane of the inspector: one file tab with close, Markdown rendered/source toggle, lazy body. */
export function PreviewPane() {
  const store = useAppStoreApi();
  const tab = useAppStore(st => st.tabs.find(t => t.id === st.activeTabId));
  const [mode, setMode] = useState<'rendered' | 'source'>('rendered');
  const path = tab?.openFilePath;
  if (!tab || !path) return <EmptyState glyph="no-results" title="Nothing to preview" hint="Open a file from the tree or a message to preview it." />;
  const md = previewKind(path) === 'markdown';
  return (
    <div className={s.pane}>
      <div className={s.bar}>
        <div className={s.fileTab} role="tablist" aria-label="Open file">
          <span className={s.fileName} role="tab" aria-selected="true" title={path}>
            <Icon name="file" size={14} />
            <span className={s.fileLabel}>{baseName(path)}</span>
          </span>
          <IconButton size="sm" icon="x" iconSize={12} label={`Close ${baseName(path)}`} onClick={() => closeFilePreview(store, tab.id)} />
        </div>
        {md && (
          <button type="button" className={s.toggle} aria-pressed={mode === 'rendered'} onClick={() => setMode(m => (m === 'rendered' ? 'source' : 'rendered'))}>
            {mode === 'rendered' ? 'Source' : 'Preview'}
          </button>
        )}
      </div>
      <div className={s.body}>
        <Suspense fallback={<SkeletonRows className={s.skeleton} label="Loading preview" count={6} rowHeight={22} gap={4} />}>
          <FilePreviewer key={`${tab.id}:${path}`} tabId={tab.id} path={path} markdownMode={mode} />
        </Suspense>
      </div>
    </div>
  );
}
