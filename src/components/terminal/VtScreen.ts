/**
 * Minimal VT100/xterm screen model (the fallback used while `@xterm/xterm` is not
 * installed; see TerminalView). Handles what shells and common CLIs emit: UTF-8 text,
 * CR/LF/BS/TAB, cursor movement, erase, insert/delete, scroll regions, SGR (16/256/truecolor),
 * the alternate screen and cursor visibility. Everything else is parsed and ignored.
 */

export interface Style {
  fg: string | null;
  bg: string | null;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
  strike: boolean;
}

const PLAIN: Style = { fg: null, bg: null, bold: false, dim: false, italic: false, underline: false, inverse: false, strike: false };

export interface Line {
  /** One entry per column; '' marks the right half of a wide character. */
  c: string[];
  /** Index into `VtScreen.styles` per column. */
  s: number[];
}

export const DEFAULT_SCROLLBACK = 5000;

function cube(n: number): string {
  if (n < 16) return `var(--tc-${n})`;
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `rgb(${v},${v},${v})`;
  }
  const i = n - 16;
  const lv = (x: number) => (x === 0 ? 0 : 55 + x * 40);
  return `rgb(${lv(Math.floor(i / 36))},${lv(Math.floor(i / 6) % 6)},${lv(i % 6)})`;
}

const isWide = (cp: number) =>
  (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) ||
  (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1f64f) || (cp >= 0x1f900 && cp <= 0x1f9ff);

type Mode = 'ground' | 'esc' | 'csi' | 'osc' | 'oscEsc' | 'charset';

interface Buffer {
  lines: Line[];
  x: number;
  y: number;
}

export class VtScreen {
  cols: number;
  rows: number;
  readonly styles: Style[] = [PLAIN];
  scrollback: Line[] = [];
  cursorVisible = true;
  /** Bumped by every mutation; the renderer compares it to skip no-op frames. */
  version = 0;
  /** Answers standard terminal queries (cursor position, device attributes) (CODE-17). */
  onReply: ((data: string) => void) | null = null;

  private styleIndex = new Map<string, number>([[JSON.stringify(PLAIN), 0]]);
  private buf: Buffer;
  private saved: Buffer | null = null; // main buffer while the alternate screen is active
  private alt = false;
  private cur = 0; // current style index
  private pen: Style = { ...PLAIN };
  private wrapNext = false;
  private top = 0;
  private bottom: number;
  private savedCursor = { x: 0, y: 0 };
  private mode: Mode = 'ground';
  private params = '';
  private osc = '';
  private decoder = new TextDecoder('utf-8');
  private bracketedPaste = false;

  constructor(cols = 80, rows = 24, private maxScrollback = DEFAULT_SCROLLBACK) {
    this.cols = Math.max(1, cols);
    this.rows = Math.max(1, rows);
    this.bottom = this.rows - 1;
    this.buf = { lines: Array.from({ length: this.rows }, () => this.blank()), x: 0, y: 0 };
  }

  get cursor() { return { x: this.buf.x, y: this.buf.y }; }
  get isAlternate() { return this.alt; }
  get screenLines(): Line[] { return this.buf.lines; }
  get totalLines() { return this.scrollback.length + this.rows; }
  get bracketedPasteEnabled() { return this.bracketedPaste; }
  lineAt(i: number): Line { return i < this.scrollback.length ? this.scrollback[i]! : this.buf.lines[i - this.scrollback.length]!; }

  private blank(): Line { return { c: new Array<string>(this.cols).fill(' '), s: new Array<number>(this.cols).fill(0) }; }

  private intern(): number {
    const key = JSON.stringify(this.pen);
    let i = this.styleIndex.get(key);
    if (i === undefined) {
      i = this.styles.length;
      this.styles.push({ ...this.pen });
      this.styleIndex.set(key, i);
    }
    return i;
  }

  /** Feed raw PTY bytes (a chunk may end mid-UTF-8 sequence; the decoder carries the rest). */
  write(bytes: Uint8Array): void {
    this.writeText(this.decoder.decode(bytes, { stream: true }));
  }

  writeText(text: string): void {
    for (const ch of text) this.feed(ch);
    this.version++;
  }

  /** Clears the screen and resets terminal modes (safe after a full-screen program) (CODE-79). */
  clear(): void {
    this.reset();
  }

  /** Main screen, visible cursor, default colours, full scroll area, normal parsing mode. */
  reset(): void {
    this.scrollback = [];
    this.alt = false;
    this.saved = null;
    this.buf = { lines: Array.from({ length: this.rows }, () => this.blank()), x: 0, y: 0 };
    this.top = 0;
    this.bottom = this.rows - 1;
    this.cur = 0;
    this.pen = { ...PLAIN };
    this.cursorVisible = true;
    this.wrapNext = false;
    this.savedCursor = { x: 0, y: 0 };
    this.mode = 'ground';
    this.params = '';
    this.osc = '';
    this.bracketedPaste = false;
    this.version++;
  }

  resize(cols: number, rows: number): void {
    cols = Math.max(1, cols);
    rows = Math.max(1, rows);
    if (cols === this.cols && rows === this.rows) return;
    const fit = (l: Line): Line => {
      const c = l.c.slice(0, cols);
      const s = l.s.slice(0, cols);
      while (c.length < cols) { c.push(' '); s.push(0); }
      return { c, s };
    };
    this.cols = cols;
    this.scrollback = this.scrollback.map(fit);
    const apply = (b: Buffer, pushBack: boolean) => {
      b.lines = b.lines.map(fit);
      while (b.lines.length > rows) {
        // Prefer dropping blank rows below the cursor; else scroll the top into history.
        if (b.lines.length - 1 > b.y && b.lines[b.lines.length - 1]!.c.every(ch => ch === ' ')) b.lines.pop();
        else {
          const gone = b.lines.shift()!;
          if (pushBack) this.pushHistory(gone);
          b.y = Math.max(0, b.y - 1);
        }
      }
      while (b.lines.length < rows) {
        if (pushBack && this.scrollback.length > 0 && b.y === b.lines.length - 1) {
          b.lines.unshift(this.scrollback.pop()!);
          b.y++;
        } else b.lines.push(this.blank());
      }
      b.x = Math.min(b.x, cols - 1);
      b.y = Math.min(b.y, rows - 1);
    };
    this.rows = rows;
    apply(this.buf, !this.alt);
    if (this.saved) apply(this.saved, true);
    this.top = 0;
    this.bottom = rows - 1;
    this.savedCursor = { x: Math.min(this.cols - 1, Math.max(0, this.savedCursor.x)), y: Math.min(this.rows - 1, Math.max(0, this.savedCursor.y)) };
    this.wrapNext = false;
    this.version++;
  }

  private pushHistory(l: Line) {
    this.scrollback.push(l);
    // Drop old lines in blocks instead of moving the whole list on every new line (SPEED-6).
    if (this.scrollback.length > this.maxScrollback + 1000) {
      this.scrollback.splice(0, this.scrollback.length - this.maxScrollback);
    }
  }

  private scrollUp(n = 1) {
    for (let i = 0; i < n; i++) {
      const gone = this.buf.lines.splice(this.top, 1)[0]!;
      if (!this.alt && this.top === 0) this.pushHistory(gone);
      this.buf.lines.splice(this.bottom, 0, this.blank());
    }
  }

  private scrollDown(n = 1) {
    for (let i = 0; i < n; i++) {
      this.buf.lines.splice(this.bottom, 1);
      this.buf.lines.splice(this.top, 0, this.blank());
    }
  }

  private lineFeed() {
    if (this.buf.y === this.bottom) this.scrollUp();
    else if (this.buf.y < this.rows - 1) this.buf.y++;
  }

  private put(ch: string) {
    const cp = ch.codePointAt(0)!;
    const wide = isWide(cp);
    const w = wide ? 2 : 1;
    if (this.wrapNext || this.buf.x + w > this.cols) {
      this.buf.x = 0;
      this.lineFeed();
      this.wrapNext = false;
    }
    const line = this.buf.lines[this.buf.y]!;
    line.c[this.buf.x] = ch;
    line.s[this.buf.x] = this.cur;
    if (wide && this.buf.x + 1 < this.cols) {
      line.c[this.buf.x + 1] = '';
      line.s[this.buf.x + 1] = this.cur;
    }
    this.buf.x += w;
    if (this.buf.x >= this.cols) {
      this.buf.x = this.cols - 1;
      this.wrapNext = true;
    }
  }

  private feed(ch: string) {
    const code = ch.codePointAt(0)!;
    switch (this.mode) {
      case 'ground':
        if (code === 0x1b) this.mode = 'esc';
        else if (code === 0x0a || code === 0x0b || code === 0x0c) { this.lineFeed(); this.wrapNext = false; }
        else if (code === 0x0d) { this.buf.x = 0; this.wrapNext = false; }
        else if (code === 0x08) { this.buf.x = Math.max(0, this.buf.x - 1); this.wrapNext = false; }
        else if (code === 0x09) { this.buf.x = Math.min(this.cols - 1, (this.buf.x & ~7) + 8); this.wrapNext = false; }
        else if (code >= 0x20 && code !== 0x7f) this.put(ch);
        return;
      case 'esc':
        if (ch === '[') { this.mode = 'csi'; this.params = ''; }
        else if (ch === ']') { this.mode = 'osc'; this.osc = ''; }
        else if (ch === '(' || ch === ')' || ch === '*' || ch === '+') this.mode = 'charset';
        else {
          this.mode = 'ground';
          if (ch === '7') this.savedCursor = { x: this.buf.x, y: this.buf.y };
          else if (ch === '8') { this.buf.x = Math.min(this.cols - 1, Math.max(0, this.savedCursor.x)); this.buf.y = Math.min(this.rows - 1, Math.max(0, this.savedCursor.y)); }
          else if (ch === 'M') { if (this.buf.y === this.top) this.scrollDown(); else this.buf.y = Math.max(0, this.buf.y - 1); }
          else if (ch === 'D') this.lineFeed();
          else if (ch === 'E') { this.buf.x = 0; this.lineFeed(); }
          else if (ch === 'c') { this.reset(); }
        }
        return;
      case 'charset':
        this.mode = 'ground';
        return;
      case 'osc':
        if (code === 0x07) this.mode = 'ground';
        else if (code === 0x1b) this.mode = 'oscEsc';
        else if (this.osc.length < 4096) this.osc += ch;
        return;
      case 'oscEsc':
        this.mode = 'ground';
        return;
      case 'csi':
        if (code >= 0x30 && code <= 0x3f) { if (this.params.length < 256) this.params += ch; return; }
        if (code >= 0x20 && code <= 0x2f) { this.params += ch; return; }
        this.mode = 'ground';
        this.csi(ch, this.params);
        return;
    }
  }

  private csi(final: string, raw: string) {
    const priv = raw.startsWith('?');
    const nums = raw.replace(/^[?>=!]/, '').split(';').map(p => (p === '' ? NaN : Number.parseInt(p, 10)));
    const n = (i: number, d: number) => (Number.isFinite(nums[i]!) && nums[i]! > 0 ? nums[i]! : d);
    const b = this.buf;
    const clampY = (y: number) => Math.min(this.rows - 1, Math.max(0, y));
    const clampX = (x: number) => Math.min(this.cols - 1, Math.max(0, x));
    // Answer standard terminal queries using the exact parameter string so private
    // forms such as ESC[>c never get a wrong reply (CODE-17).
    if (final === 'n') {
      if (raw === '6') this.onReply?.(`\x1b[${clampY(b.y) + 1};${clampX(b.x) + 1}R`);
      else if (raw === '5') this.onReply?.('\x1b[0n');
      return;
    }
    if (final === 'c') {
      if (raw === '' || raw === '0') this.onReply?.('\x1b[?1;2c');
      return;
    }
    this.wrapNext = false;
    switch (final) {
      case 'A': b.y = Math.max(this.top <= b.y ? this.top : 0, b.y - n(0, 1)); break;
      case 'B': b.y = Math.min(this.bottom >= b.y ? this.bottom : this.rows - 1, b.y + n(0, 1)); break;
      case 'C': b.x = clampX(b.x + n(0, 1)); break;
      case 'D': b.x = clampX(b.x - n(0, 1)); break;
      case 'E': b.x = 0; b.y = clampY(b.y + n(0, 1)); break;
      case 'F': b.x = 0; b.y = clampY(b.y - n(0, 1)); break;
      case 'G': case '`': b.x = clampX(n(0, 1) - 1); break;
      case 'd': b.y = clampY(n(0, 1) - 1); break;
      case 'H': case 'f': b.y = clampY(n(0, 1) - 1); b.x = clampX(n(1, 1) - 1); break;
      case 'J': {
        const mode = Number.isFinite(nums[0]!) ? nums[0]! : 0;
        if (mode === 0) { this.eraseRow(b.y, b.x, this.cols); for (let y = b.y + 1; y < this.rows; y++) this.eraseRow(y, 0, this.cols); }
        else if (mode === 1) { for (let y = 0; y < b.y; y++) this.eraseRow(y, 0, this.cols); this.eraseRow(b.y, 0, b.x + 1); }
        else if (mode === 2) for (let y = 0; y < this.rows; y++) this.eraseRow(y, 0, this.cols);
        else if (mode === 3) this.scrollback = [];
        break;
      }
      case 'K': {
        const mode = Number.isFinite(nums[0]!) ? nums[0]! : 0;
        if (mode === 0) this.eraseRow(b.y, b.x, this.cols);
        else if (mode === 1) this.eraseRow(b.y, 0, b.x + 1);
        else this.eraseRow(b.y, 0, this.cols);
        break;
      }
      case 'L': {
        const k = Math.min(n(0, 1), this.bottom - b.y + 1);
        if (b.y >= this.top && b.y <= this.bottom) for (let i = 0; i < k; i++) { b.lines.splice(this.bottom, 1); b.lines.splice(b.y, 0, this.blank()); }
        break;
      }
      case 'M': {
        const k = Math.min(n(0, 1), this.bottom - b.y + 1);
        if (b.y >= this.top && b.y <= this.bottom) for (let i = 0; i < k; i++) { b.lines.splice(b.y, 1); b.lines.splice(this.bottom, 0, this.blank()); }
        break;
      }
      case 'P': { const l = b.lines[b.y]!; const k = Math.min(n(0, 1), this.cols - b.x); l.c.splice(b.x, k); l.s.splice(b.x, k); for (let i = 0; i < k; i++) { l.c.push(' '); l.s.push(0); } break; }
      case '@': { const l = b.lines[b.y]!; const k = Math.min(n(0, 1), this.cols - b.x); for (let i = 0; i < k; i++) { l.c.splice(b.x, 0, ' '); l.s.splice(b.x, 0, 0); } l.c.length = this.cols; l.s.length = this.cols; break; }
      case 'X': this.eraseRow(b.y, b.x, Math.min(this.cols, b.x + n(0, 1))); break;
      case 'S': this.scrollUp(Math.min(n(0, 1), this.bottom - this.top + 1)); break;
      case 'T': this.scrollDown(Math.min(n(0, 1), this.bottom - this.top + 1)); break;
      case 'r': {
        const t = n(0, 1) - 1;
        const bt = Number.isFinite(nums[1]!) && nums[1]! > 0 ? nums[1]! - 1 : this.rows - 1;
        if (t < bt && bt < this.rows) { this.top = t; this.bottom = bt; } else { this.top = 0; this.bottom = this.rows - 1; }
        b.x = 0; b.y = 0;
        break;
      }
      case 's': this.savedCursor = { x: b.x, y: b.y }; break;
      case 'u': b.x = clampX(this.savedCursor.x); b.y = clampY(this.savedCursor.y); break;
      case 'm': this.sgr(nums); break;
      case 'h': case 'l': {
        if (!priv) break;
        const on = final === 'h';
        for (const m of nums) {
          if (m === 25) this.cursorVisible = on;
          else if (m === 1049 || m === 1047 || m === 47) this.setAlt(on);
          else if (m === 2004) this.bracketedPaste = on;
        }
        break;
      }
      default: break;
    }
  }

  private setAlt(on: boolean) {
    if (on === this.alt) return;
    if (on) {
      this.saved = this.buf;
      this.buf = { lines: Array.from({ length: this.rows }, () => this.blank()), x: 0, y: 0 };
    } else if (this.saved) {
      this.buf = this.saved;
      this.saved = null;
    }
    this.alt = on;
    this.top = 0;
    this.bottom = this.rows - 1;
  }

  private eraseRow(y: number, from: number, to: number) {
    const l = this.buf.lines[y];
    if (!l) return;
    for (let x = Math.max(0, from); x < Math.min(this.cols, to); x++) { l.c[x] = ' '; l.s[x] = 0; }
  }

  private sgr(nums: number[]) {
    const p = this.pen;
    const list = nums.length === 0 ? [0] : nums.map(v => (Number.isNaN(v) ? 0 : v));
    for (let i = 0; i < list.length; i++) {
      const v = list[i]!;
      if (v === 0) Object.assign(p, PLAIN);
      else if (v === 1) p.bold = true;
      else if (v === 2) p.dim = true;
      else if (v === 3) p.italic = true;
      else if (v === 4) p.underline = true;
      else if (v === 7) p.inverse = true;
      else if (v === 9) p.strike = true;
      else if (v === 22) { p.bold = false; p.dim = false; }
      else if (v === 23) p.italic = false;
      else if (v === 24) p.underline = false;
      else if (v === 27) p.inverse = false;
      else if (v === 29) p.strike = false;
      else if (v >= 30 && v <= 37) p.fg = cube(v - 30);
      else if (v >= 90 && v <= 97) p.fg = cube(v - 90 + 8);
      else if (v >= 40 && v <= 47) p.bg = cube(v - 40);
      else if (v >= 100 && v <= 107) p.bg = cube(v - 100 + 8);
      else if (v === 39) p.fg = null;
      else if (v === 49) p.bg = null;
      else if (v === 38 || v === 48) {
        const target = v === 38 ? 'fg' : 'bg';
        if (list[i + 1] === 5) { p[target] = cube(Math.min(255, Math.max(0, list[i + 2] ?? 0))); i += 2; }
        else if (list[i + 1] === 2) { p[target] = `rgb(${list[i + 2] ?? 0},${list[i + 3] ?? 0},${list[i + 4] ?? 0})`; i += 4; }
      }
    }
    this.cur = this.intern();
  }
}
