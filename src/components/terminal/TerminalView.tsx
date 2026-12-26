import { Channel } from '@tauri-apps/api/core';
import { type CSSProperties, type ClipboardEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { commands, type TermEvent } from '../../shared/bindings';
import { copyText } from '../../lib/clipboard';
import { keyToBytes } from './keys';
import { registerControls, setStatus } from './sessions';
import t from './terminal.module.css';
import { type Line, type Style, VtScreen } from './VtScreen';

/** Frontend scrollback cap (lines). The PTY itself keeps no history. */
export const SCROLLBACK = 5000;
const RESIZE_DEBOUNCE_MS = 50;

type Wire = ArrayBuffer | Uint8Array | TermEvent;

function styleOf(st: Style): { cls: string; css: CSSProperties | undefined } {
  const cls = [st.bold && t.bold, st.dim && t.dim, st.italic && t.italic, st.underline && t.underline, st.strike && t.strike, st.inverse && !st.bg && !st.fg && t.inverse].filter(Boolean).join(' ');
  let fg = st.fg;
  let bg = st.bg;
  if (st.inverse && (fg || bg)) [fg, bg] = [bg ?? 'var(--surface-inset)', fg ?? 'var(--text-secondary)'];
  return { cls, css: fg || bg ? { color: fg ?? undefined, backgroundColor: bg ?? undefined } : undefined };
}

function renderLine(screen: VtScreen, line: Line, cursorX: number): ReactNode[] {
  const out: ReactNode[] = [];
  let run = '';
  let runStyle = line.s[0] ?? 0;
  let start = 0;
  const flush = (key: number) => {
    if (!run) return;
    const { cls, css } = styleOf(screen.styles[runStyle]!);
    out.push(<span key={key} className={cls || undefined} style={css}>{run}</span>);
    run = '';
  };
  // Trailing blanks of default style are not rendered (keeps rows light and selection tidy).
  let end = line.c.length;
  while (end > 0 && line.c[end - 1] === ' ' && line.s[end - 1] === 0 && end - 1 !== cursorX) end--;
  for (let x = 0; x < end; x++) {
    if (x === cursorX) {
      flush(start);
      out.push(<span key={`c${x}`} className={t.cursor}>{line.c[x] || ' '}</span>);
      start = x + 1;
      runStyle = line.s[x + 1] ?? 0;
      continue;
    }
    if (line.s[x] !== runStyle) { flush(start); start = x; runStyle = line.s[x]!; }
    run += line.c[x]!;
  }
  flush(start);
  return out;
}

interface Props { tabId: string; visible: boolean; /** True once the terminal panel's open/close animation has settled. */ settled?: boolean }

/**
 * Fallback terminal renderer (no `@xterm/xterm` in the offline cache): a VT screen model
 * rendered to a windowed DOM list. The PTY transport (Channel of raw bytes, resize, kill) is
 * the same one xterm would use, so swapping the renderer later only touches this file.
 */
export default function TerminalView({ tabId, visible, settled = true }: Props) {
  const settledRef = useRef(settled);
  settledRef.current = settled;
  const viewportRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const screenRef = useRef<VtScreen | null>(null);
  const screen = (screenRef.current ??= new VtScreen(80, 24, SCROLLBACK));
  const cell = useRef({ w: 8, h: 16 });
  const gen = useRef(0);
  const stick = useRef(true);
  const raf = useRef(0);
  const resizeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastSize = useRef({ cols: 0, rows: 0 });
  const exitedRef = useRef(false);
  const [, force] = useReducer((n: number) => n + 1, 0);
  const [pasteAsk, setPasteAsk] = useState<string | null>(null);

  const schedule = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => { raf.current = 0; force(); });
  }, []);

  const send = useCallback((data: string) => {
    if (exitedRef.current || !data) return;
    commands.writeTerminal(tabId, data).catch(() => { /* session gone; the bar shows exited */ });
  }, [tabId]);

  const start = useCallback(() => {
    const myGen = ++gen.current;
    exitedRef.current = false;
    screen.onReply = send;
    setStatus(tabId, { state: 'starting' });
    const channel = new Channel<Wire>();
    channel.onmessage = (msg: Wire) => {
      if (myGen !== gen.current) return;
      const vp = viewportRef.current;
      if (vp) stick.current = vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 4;
      if (msg instanceof ArrayBuffer) screen.write(new Uint8Array(msg));
      else if (msg instanceof Uint8Array) screen.write(msg);
      else if ('data' in msg && Array.isArray(msg.data)) screen.write(Uint8Array.from(msg.data));
      else if (msg.exited) {
        const code = msg.exited.code ?? null;
        exitedRef.current = true;
        screen.writeText(`\r\n[process exited${code === null ? '' : ` with code ${code}`}]\r\n`);
        setStatus(tabId, { state: 'exited', code });
      }
      if (!exitedRef.current) setStatus(tabId, { state: 'running' });
      schedule();
    };
    const { cols, rows } = lastSize.current.cols ? lastSize.current : { cols: screen.cols, rows: screen.rows };
    commands.spawnTerminal(tabId, cols, rows, channel as unknown as Channel<TermEvent>).then(
      () => { if (myGen === gen.current && !exitedRef.current) setStatus(tabId, { state: 'running' }); },
      (e: unknown) => {
        if (myGen !== gen.current) return;
        const message = (e as { message?: string } | null)?.message ?? String(e);
        screen.writeText(`\r\n[could not start the terminal: ${message}]\r\n`);
        setStatus(tabId, { state: 'error', message });
        schedule();
      },
    );
  }, [tabId, screen, schedule, send]);

  // Measure one character cell.
  const measure = useCallback(() => {
    const m = measureRef.current;
    if (!m) return;
    const r = m.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) cell.current = { w: r.width / 10, h: r.height };
  }, []);

  /** Fit to the viewport; returns false while the view has no size (collapsed or hidden). */
  const fit = useCallback((): boolean => {
    const vp = viewportRef.current;
    if (!vp) return false;
    measure();
    const cs = getComputedStyle(vp);
    const w = vp.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight);
    const cols = Math.floor(w / cell.current.w);
    const rows = Math.floor(vp.clientHeight / cell.current.h);
    if (cols < 2 || rows < 1) return false;
    if (cols !== screen.cols || rows !== screen.rows) {
      screen.resize(cols, rows);
      schedule();
    }
    if (cols !== lastSize.current.cols || rows !== lastSize.current.rows) {
      const first = lastSize.current.cols === 0;
      lastSize.current = { cols, rows };
      if (first) start();
      else {
        clearTimeout(resizeTimer.current);
        resizeTimer.current = setTimeout(() => { commands.resizeTerminal(tabId, cols, rows).catch(() => {}); }, RESIZE_DEBOUNCE_MS);
      }
    }
    return true;
  }, [measure, screen, schedule, start, tabId]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    // Fitting is deferred while the panel height animates: the viewport keeps one stable size
    // from the first frame, so the PTY never reflows mid-transition.
    const ro = new ResizeObserver(() => { if (settledRef.current) fit(); });
    ro.observe(vp);
    // First mount already has the final viewport size (the fill keeps a fixed height), so start
    // the PTY once here; resize notifications are ignored until the panel settles.
    fit();
    const off = registerControls(tabId, {
      clear: () => { screen.clear(); schedule(); },
      restart: () => { screen.reset(); stick.current = true; start(); },
      focus: () => inputRef.current?.focus({ preventScroll: true }),
    });
    // Do not invalidate the session on cleanup: collapsing only hides the panel (CODE-14).
    return () => { ro.disconnect(); off(); clearTimeout(resizeTimer.current); cancelAnimationFrame(raf.current); raf.current = 0; };
  }, [tabId, fit, screen, schedule, start]);

  // Settle after the open transition and re-fit once; an initial fit runs on first settled view.
  useEffect(() => {
    if (visible && settled) fit();
  }, [visible, settled, fit]);
  useEffect(() => {
    if (visible && settledRef.current) fit();
  }, [visible, fit]);

  const rowsToRender = (() => {
    const vp = viewportRef.current;
    const h = cell.current.h;
    const total = screen.totalLines;
    const viewRows = vp ? Math.ceil(vp.clientHeight / h) : screen.rows;
    const first = Math.max(0, Math.min(total - 1, Math.floor((vp?.scrollTop ?? total * h) / h) - 4));
    return { total, first, last: Math.min(total, first + viewRows + 9), h };
  })();

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (vp && stick.current) vp.scrollTop = vp.scrollHeight;
  });

  const flushInput = (value: string) => {
    if (!value) return;
    stick.current = true;
    send(value);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const sel = window.getSelection()?.toString() ?? '';
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.key.toLowerCase() === 'c') { e.preventDefault(); if (sel) void copyText(sel); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'c' && sel) { e.preventDefault(); void copyText(sel); return; }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      void navigator.clipboard?.readText().then(send, () => {});
      return;
    }
    if (e.ctrlKey && (e.key === '`' || e.code === 'Backquote')) return; // global toggle (BottomTerminal)
    if (e.ctrlKey && (e.key.toLowerCase() === 'j' || e.code === 'KeyJ')) return; // global toggle (UI-8)
    if (e.metaKey) return; // Cmd+V arrives as a paste event; other Cmd combos belong to the app
    if (e.ctrlKey && e.key.toLowerCase() === 'v') return; // paste event
    const bytes = keyToBytes(e);
    if (bytes === null) return;
    e.preventDefault();
    stick.current = true;
    send(bytes);
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    // Strip ESC so pasted text cannot inject terminal control sequences (CODE-75).
    const text = e.clipboardData.getData('text').replace(/\x1b/g, '').replace(/\r\n?/g, '\n').replace(/\n/g, '\r');
    if (!text) return;
    stick.current = true;
    if (screen.bracketedPasteEnabled) send(`\x1b[200~${text}\x1b[201~`);
    else if (text.includes('\r')) setPasteAsk(text);
    else send(text);
  };

  const cur = screen.cursor;
  const cursorLine = screen.scrollback.length + cur.y;
  const lines: ReactNode[] = [];
  for (let i = rowsToRender.first; i < rowsToRender.last; i++) {
    lines.push(<div key={i} className={t.row}>{renderLine(screen, screen.lineAt(i), screen.cursorVisible && i === cursorLine && !exitedRef.current ? cur.x : -1)}</div>);
  }

  return (
    <div className={`${t.root} skeleton-reveal`} hidden={!visible} data-terminal-tab={tabId} data-native-context-menu="">
      <div
        className={t.viewport}
        ref={viewportRef}
        role="log"
        aria-label="Terminal output"
        onScroll={() => {
          const vp = viewportRef.current;
          if (vp) stick.current = vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 4;
          force();
        }}
        onMouseUp={() => { if (window.getSelection()?.isCollapsed !== false) inputRef.current?.focus({ preventScroll: true }); }}
      >
        <div className={t.spacer} style={{ height: rowsToRender.total * rowsToRender.h }} />
        <pre className={t.rows} style={{ top: rowsToRender.first * rowsToRender.h }}>{lines}</pre>
        <textarea
          ref={inputRef}
          className={t.input}
          aria-label="Terminal input"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onChange={e => {
            const ae = e.nativeEvent as InputEvent;
            if (ae.isComposing) return;
            const value = e.currentTarget.value;
            e.currentTarget.value = '';
            flushInput(value);
          }}
          onCompositionEnd={e => {
            const value = e.currentTarget.value;
            e.currentTarget.value = '';
            flushInput(value);
          }}
        />
      </div>
      {pasteAsk !== null && (
        <div className={t.pasteAsk} role="alertdialog" aria-label="Paste multiple lines">
          <span className={t.pasteAskText}>This shell does not mark pasted text. Paste {pasteAsk.split('\r').length} lines and run them?</span>
          <button type="button" className={t.pasteAskBtn} onClick={() => { send(pasteAsk); setPasteAsk(null); }}>Paste</button>
          <button type="button" className={t.pasteAskBtn} onClick={() => setPasteAsk(null)}>Cancel</button>
        </div>
      )}
      <span ref={measureRef} className={t.measure} aria-hidden="true">{'W'.repeat(10)}</span>
    </div>
  );
}
