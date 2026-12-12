#!/usr/bin/env node
// Token / color-rule check (§1 Color, §5.2.3). Placeholder from Task 0.1: Task 0.4 replaces
// this with the full check (themes.css contract, OKLCH chroma < 0.01 for dark/light/oled,
// status hues only via --status-*). Until src/design/tokens.css exists it passes with a notice.
import { existsSync } from 'node:fs';

if (!existsSync('src/design/tokens.css')) {
  console.log('check-tokens: src/design/tokens.css not present yet (Task 0.4); skipping');
  process.exit(0);
}
console.error('check-tokens: tokens.css exists but the Task 0.4 checker has not replaced this placeholder');
process.exit(1);
