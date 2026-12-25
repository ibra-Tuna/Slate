import * as RDM from '@radix-ui/react-dropdown-menu';
import { useEffect, useRef, useState } from 'react';
import { allowsNativeContextMenu } from '../../hooks/useNativeContextMenu';
import { copyText } from '../../lib/clipboard';
import { isEnabled, type AppCommand } from '../../lib/commands';
import { openFileInPreview } from '../../lib/openFile';
import { singleLineTitle } from '../../lib/sessionTitle';
import { requestCloseTab } from '../../lib/tabActions';
import { useLayer } from '../../primitives/LayerStackProvider';
import { dropdownKit } from '../../primitives/Menu';
import menuCss from '../../primitives/Menu.module.css';
import { renderEntries, sep, type MenuEntry } from '../../primitives/menuItems';
import { useAppStoreApi } from '../../store/StoreProvider';
import { deleteConversationWithConfirm } from '../threads/threadActions';
import s from './AppContextMenu.module.css';

interface MenuState { x: number; y: number; items: MenuEntry[] }

const cmdItem = (cmd: AppCommand | undefined, label?: string): MenuEntry[] => {
  if (!cmd) return [];
  return [{ id: cmd.id, label: label ?? cmd.label, shortcut: cmd.shortcut, disabled: !isEnabled(cmd), title: cmd.pending, onSelect: cmd.run }];
};

/**
 * App-wide right-click menu (D-13). The WebView menu is suppressed everywhere except text
 * fields, links, active selections and the terminal; here we show Slate's own menu for the
 * thing under the pointer: messages, file rows, project tabs, or the page itself.
 */
export function AppContextMenu({ commands }: { commands: readonly AppCommand[] }) {
  const storeApi = useAppStoreApi();
  const [state, setState] = useState<MenuState | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  useLayer(!!state, { kind: 'menu', returnFocus: false, passEscape: true, onEscape: () => setState(null) });

  useEffect(() => {
    const open = (x: number, y: number, target: Element) => {
      const items = buildMenu(storeApi, commands, target);
      if (!items.length) return;
      setState({ x, y, items });
    };
    const onMenu = (e: MouseEvent) => {
      if (allowsNativeContextMenu(e.target)) return;
      e.preventDefault();
      // Local Radix ContextMenus (threads, checkpoints) own their trigger and already prevented default.
      if (e.target instanceof Element && e.target.closest('[data-context-menu]')) return;
      if (e.target instanceof Element) open(e.clientX, e.clientY, e.target);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
      if (allowsNativeContextMenu(document.activeElement)) return;
      const el = document.activeElement instanceof Element ? document.activeElement : null;
      if (!el) return;
      e.preventDefault();
      // UI-5: elements inside [data-context-menu] own a local menu (e.g. threads with Delete).
      // Forward the key to that element's contextmenu handler so its real menu opens instead of
      // the generic page menu, and ContextMenu restores focus to this element on close.
      const local = el.closest('[data-context-menu]');
      if (local) {
        const lr = el.getBoundingClientRect();
        local.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true, cancelable: true, view: window,
          clientX: lr.left + Math.min(16, lr.width / 2), clientY: lr.bottom,
        }));
        return;
      }
      const r = el.getBoundingClientRect();
      open(r.left + Math.min(16, r.width / 2), r.bottom, el);
    };
    window.addEventListener('contextmenu', onMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('contextmenu', onMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [commands, storeApi]);

  return (
    <RDM.Root open={!!state} onOpenChange={v => { if (!v) setState(null); }}>
      <RDM.Trigger asChild>
        <span
          ref={anchor}
          className={s.anchor}
          style={state ? { left: state.x, top: state.y } : undefined}
          aria-hidden="true"
        />
      </RDM.Trigger>
      <RDM.Portal>
        <RDM.Content
          className={menuCss.content}
          side="bottom"
          align="start"
          sideOffset={2}
          collisionPadding={8}
          aria-label="Page actions"
          onCloseAutoFocus={e => e.preventDefault()}
        >
          {state ? renderEntries(dropdownKit, state.items) : null}
        </RDM.Content>
      </RDM.Portal>
    </RDM.Root>
  );
}

function buildMenu(storeApi: ReturnType<typeof useAppStoreApi>, commands: readonly AppCommand[], target: Element): MenuEntry[] {
  const store = storeApi.getState();
  const copyEl = target.closest<HTMLElement>('[data-copy]');
  const fileEl = target.closest<HTMLElement>('[data-path]');
  const tabEl = target.closest<HTMLElement>('[data-tab-id]');
  const items: MenuEntry[] = [];

  if (copyEl) {
    const text = copyEl.dataset.copy ?? '';
    const label = copyEl.dataset.copyLabel ?? 'text';
    items.push({ id: 'ctx.copy', label: `Copy ${label}`, icon: 'copy', onSelect: () => void copyText(text) });
    if (copyEl.dataset.copyLabel === 'reply') {
      items.push({ id: 'ctx.copyMarkdown', label: 'Copy as Markdown', icon: 'file-code', onSelect: () => void copyText(text) });
    }
  } else if (fileEl) {
    const path = fileEl.dataset.path ?? '';
    items.push({ id: 'ctx.copyPath', label: 'Copy path', icon: 'copy', onSelect: () => void copyText(path) });
    if (fileEl.hasAttribute('data-file') && store.activeTabId) {
      const tabId = store.activeTabId;
      items.push({ id: 'ctx.openFile', label: 'Open preview', icon: 'file-code', onSelect: () => openFileInPreview(storeApi, path, tabId) });
    }
  }
  if (tabEl) {
    const id = tabEl.dataset.tabId!;
    if (store.tabs.length > 1) {
      items.push({
        id: 'ctx.closeTab', label: 'Close tab', icon: 'x',
        onSelect: () => { void requestCloseTab(storeApi, id); },
      });
      items.push({
        id: 'ctx.closeOthers', label: 'Close other tabs', icon: 'x',
        onSelect: () => {
          store.setActiveTab(id);
          for (const t of store.tabs) if (t.id !== id) store.closeTab(t.id);
        },
      });
    }
    const tab = store.tabs.find(t => t.id === id);
    const cid = tab?.activeConversationId;
    const meta = cid ? store.convMeta[cid] : undefined;
    if (cid && meta && (store.messages[cid]?.length ?? 0) > 0) {
      items.push({
        id: 'ctx.deleteSession', label: 'Delete session', icon: 'trash',
        onSelect: () => void deleteConversationWithConfirm(storeApi, cid, singleLineTitle(meta.title)),
      });
    }
  }

  const main = document.getElementById('chat-main');
  if (items.length) items.push(sep('ctx.sep1'));
  items.push({
    id: 'ctx.selectAll', label: 'Select all', icon: 'select-all',
    onSelect: () => {
      if (!main) return;
      const range = document.createRange();
      range.selectNodeContents(main);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    },
  });
  items.push(sep('ctx.sep2'));
  items.push(
    ...cmdItem(commands.find(c => c.id === 'palette.open')),
    ...cmdItem(commands.find(c => c.id === 'view.inspector')),
    ...cmdItem(commands.find(c => c.id === 'settings.open')),
  );
  return items;
}
