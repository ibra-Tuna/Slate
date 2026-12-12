/**
 * Canned chat flows for the mock backend (dev / Playwright only). Replays the Slate demo
 * replies over the real `Channel<OllamaStreamChunk>` contract: thinking deltas, text deltas
 * in token-sized steps, `done` with token stats, errors and cancellation.
 *
 * Prompt switches (type them in the composer):
 *   /error  → OllamaUnavailable error      /missing → ModelNotFound error
 *   /long   → long reply (scroll tests)    /fast    → no thinking, quick tokens
 *   /think  → long thinking phase          /slow    → slow tokens (stop / queue demos)
 */
import type { ApiMessage, ChatRequest, OllamaStreamChunk } from '../shared/bindings';

const REPLIES = [
  `Locked in. I mapped the request onto the current thread and kept the shell untouched.

- Traced the change through \`AppShell\` → \`ChatStage\` → \`MessageList\`
- Preserved the 5-step surface ramp and both theme contracts
- Added the motion hook behind \`prefers-reduced-motion\`

Nothing leaves this machine — the runtime is local.`,
  `Here is the smallest change that keeps the surrounding behavior intact:

\`\`\`ts
export const presets = [
  'cursor', 'monogram', 'assemble',
  'scanline', 'strata', 'glitch',
  'drop', 'ripple',
] as const;

export type Preset = (typeof presets)[number];

export function nextPreset(current: Preset): Preset {
  const i = presets.indexOf(current);
  return presets[(i + 1) % presets.length]!;
}
\`\`\`

Want me to apply it and run the type check?`,
  `Done. Two constraints from the token layer shaped the implementation:

1. All luminance is derived from \`--ink-rgb\`, so every surface adapts to light mode automatically.
2. Motion is quantized to the 1:1 pixel grid — no sub-pixel blur.

| Token | Dark | Light |
| --- | --- | --- |
| \`--surface-canvas\` | \`#121215\` | \`#FAFAFA\` |
| \`--border-subtle\` | 6% ink | 8% ink |
| \`--text-muted\` | 4.6:1 | 4.8:1 |

The **voice stage** picks these up as well — press \`Ctrl M\` to inspect it.`,
];

const CODE_REPLY = `Reconciled the token layer against the **slate.** foundations. Every surface now resolves through one elevation ramp, and both themes share a single semantic contract.

- **Surfaces** — rail → inset → sidebar → canvas → elevated, mapped 1:1
- **Borders** — 6% / 10% / 18% ink, inverted at equal luminance for light mode
- **Text** — 4-step contrast scale, AA verified on every surface

\`\`\`css
/* one semantic contract, both themes */
:root {
  --surface-rail: #09090B;
  --surface-inset: #0C0C0E;
  --surface-canvas: #121215;
  --surface-elevated: #18181B;
  --text-primary: #FAFAFA;
}
\`\`\`

3 files changed · +48 −12 · 0 component diffs.`;

const LONG_REPLY = Array.from({ length: 14 }, (_, i) => (i % 5 === 3
  ? `\`\`\`rust\nfn step_${i}(state: &mut State) -> Result<(), AppError> {\n    state.tick += 1;\n    Ok(())\n}\n\`\`\``
  : `**Step ${i + 1}.** The stream keeps following while you stay at the bottom; scroll up and it lets go, so you can read earlier paragraphs while tokens keep arriving. Scroll back down (or press the Latest pill) and it pins again. Paragraph ${i + 1} adds enough text to make the transcript scroll at every window size.`)).join('\n\n');

const THINKING = [
  'The user wants this to stay small and local. ',
  'I should check which tokens the shell reads, ',
  'keep both themes in sync, ',
  'and avoid touching component code. ',
  'A short list plus one code block should be enough.',
];

/** Splits a reply into token-sized pieces (1–3 words, whitespace attached). */
export function tokenize(text: string): string[] {
  const parts = text.match(/\s*\S+/g) ?? [];
  const out: string[] = [];
  for (let i = 0; i < parts.length;) {
    const n = 1 + ((i * 7) % 3);
    out.push(parts.slice(i, i + n).join(''));
    i += n;
  }
  const tail = text.match(/\s+$/);
  if (tail && out.length) out[out.length - 1] += tail[0];
  return out;
}

const counters = new Map<string, number>();

function lastUser(messages: ApiMessage[]): string {
  return [...messages].reverse().find(m => m.role === 'user')?.content ?? '';
}

export interface MockPlan {
  thinking: string[];
  tokens: string[];
  error: { kind: string; message: string } | null;
  thinkMs: number;
  tokenMs: number;
}

export function planFor(req: ChatRequest): MockPlan {
  const prompt = lastUser(req.messages);
  const continuation = req.messages[req.messages.length - 1]?.role === 'assistant';
  const fast = /\/fast\b/.test(prompt);
  const slow = /\/slow\b/.test(prompt);
  const n = counters.get(prompt) ?? 0;
  counters.set(prompt, n + 1);
  if (/\/error\b/.test(prompt)) return { thinking: [], tokens: [], error: { kind: 'OllamaUnavailable', message: "Ollama didn't respond (connection refused on localhost:11434)" }, thinkMs: 500, tokenMs: 0 };
  if (/\/missing\b/.test(prompt)) return { thinking: [], tokens: [], error: { kind: 'ModelNotFound', message: `model "${req.model}" not found, try pulling it first` }, thinkMs: 400, tokenMs: 0 };
  let reply: string;
  if (continuation) {
    reply = ' …and that completes the reply: the remaining steps follow the same pattern, so nothing else changes.';
  } else if (/\/long\b/.test(prompt)) reply = LONG_REPLY;
  else if (/token|css|theme|design|code/i.test(prompt)) reply = n % 2 === 0 ? CODE_REPLY : REPLIES[(n + 1) % REPLIES.length]!;
  else reply = REPLIES[(prompt.length + n) % REPLIES.length]!;
  const thinking = fast || continuation ? [] : /\/think\b/.test(prompt) ? [...THINKING, ...THINKING] : THINKING;
  return { thinking, tokens: tokenize(reply), error: null, thinkMs: 140, tokenMs: slow ? 120 : fast ? 8 : 28 };
}

export const approxTokens = (s: string) => Math.max(1, Math.round(s.length / 4));

export type Emit = (chunk: OllamaStreamChunk) => void;
