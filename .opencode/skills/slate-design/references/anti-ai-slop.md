# Anti-AI-slop pass

A UI is "AI-looking" when it uses defaults from generated templates instead of Slate's tokens. Check for these before calling UI done.

## Banned

| Pattern | Why | Slate replacement |
|---|---|---|
| Purple/indigo/violet accent gradients | the most common generated palette | `--ink` accent; neutral surfaces |
| Glassmorphism (blurred translucent cards) | decoration without hierarchy | `--surface-elevated` + `--border-subtle` |
| Drop shadows on every card | muddiness in dark themes | borders; `--shadow-*` only for real overlays |
| Emoji as icons | breaks mono-neutral language, sizes badly | `src/design/icons` sprite, `--icon-stroke` 1.6 |
| Sparkle icon for anything AI | generic | named icon from the sprite or no icon |
| Centred hero + three feature cards | landing-page shape inside an app | the rail→drawer→center→inspector layout |
| Rounded-full everywhere | collapses the radius hierarchy | radius by component size (`--r-sm`…`--r-lg`) |
| Gradient text / clipped backgrounds | unreadable at small sizes | `--text-primary` |
| Pure black + neon accent | OLED cliché outside the OLED theme | OLED theme only, neutral ink |
| "Seamless", "unleash", "elevate", "supercharge", "effortless" | marketing tone | say what the control does |
| Exclamation marks and emoji in UI copy | tonal mismatch | sentence case, plain verbs |
| Icon on every row / label on every control | visual noise | icons only for scannable actions, tooltips for the rest |
| 8 different spacing values in one view | reads as random | `--space-*` ladder only |
| Three+ type sizes in one panel | hierarchy collapse | `--fs-ui`/`--fs-md`/`--fs-body` + one label tier |

## Copy rules

- Buttons are verbs: "Stop", "Retry", "Open folder" — not "Submit", not "Click here".
- Errors: what happened + what to do. No apologies, no "Oops".
- Empty states: one sentence of what goes here, one action.
- Labels are sentence case. Uppercase only for section labels with `--ls-label`.
- No exclamation marks. No emoji. No "AI-powered".

## Density and alignment

- One control height per group (`--control-h`); don't mix with `--control-h-sm` in the same row unless it is a genuinely secondary control.
- Rows line up on the same left edge; nested padding is a multiple of `--space-2`.
- Every panel edge has a border or a surface step — never both plus a shadow.
- Icons align to text baseline, not to the line box.

## The review question

For any new surface, answer: *what does this look like in OLED dark, light, and one tinted theme at 1060px wide with reduced motion on?* If the answer needs a special case, it is not done.

Do not imitate another product's visual identity; use Slate's tokens so it looks like Slate.
