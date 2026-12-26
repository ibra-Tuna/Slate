import { describe, expect, it } from 'vitest';
import { attachedFileText } from './attachmentPreviewData';

describe('attachedFileText', () => {
  it('recovers a sent text file from its fenced message block', () => {
    const body = 'Check this\n\n[Attached file: notes.txt (text/plain)]\n```text\nhello attachment\nsecond line\n```\n\n[Attached file: other.md (text/markdown)]\n```text\nother\n```';
    expect(attachedFileText(body, 'notes.txt')).toBe('hello attachment\nsecond line');
    expect(attachedFileText(body, 'other.md')).toBe('other');
    expect(attachedFileText(body, 'missing.txt')).toBeUndefined();
  });

  it('handles a longer fence when the file contains backticks', () => {
    const body = '[Attached file: code.ts (text/plain)]\n````text\nconst a = "```";\n````';
    expect(attachedFileText(body, 'code.ts')).toBe('const a = "```";');
  });
});
