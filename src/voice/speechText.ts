/** Maximum characters handed to local TTS in one reply (cut at a sentence boundary when possible). */
export const MAX_SPEECH_CHARS = 1000;

const EMOJI_RE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\uFE0F\u200D\u20E3]/gu;

/**
 * Turns a Markdown assistant reply into clean spoken text:
 * omits fenced code blocks, strips Markdown/HTML syntax, bare URLs and emojis,
 * collapses whitespace and keeps a compact length for local TTS.
 */
export function toSpeechText(input: string): string {
  if (!input) return '';
  let text = input.replace(/\r\n?/g, '\n');
  // Fenced code blocks (closed or running to the end of the reply).
  text = text.replace(/(^|\n)[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[^\n]*(?=\n|$)|$)/g, '\n');
  // Images keep their alt text; links keep their label.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => (alt ? ` ${alt} ` : ' '));
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');
  text = text.replace(/`+/g, '');
  text = text.split('\n').map(line => {
    let l = line.trim();
    if (/^([-*_])\1{2,}$/.test(l)) return '';
    l = l.replace(/^#{1,6}\s+/, '').replace(/^>\s?/, '');
    l = l.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '');
    return l;
  }).join(' ');
  text = text.replace(/(\*\*|__|\*|~~)/g, '');
  text = text.replace(/\bhttps?:\/\/\S+/gi, ' ');
  text = text.replace(EMOJI_RE, '');
  text = text.replace(/\s+/g, ' ').trim();
  text = text.replace(/\s+([,.;:!?])/g, '$1');
  if (text.length > MAX_SPEECH_CHARS) {
    const slice = text.slice(0, MAX_SPEECH_CHARS - 1);
    const sentenceEnd = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
    if (sentenceEnd >= 200) {
      text = slice.slice(0, sentenceEnd + 1);
    } else {
      const wordEnd = slice.lastIndexOf(' ');
      const cut = wordEnd >= 200 ? slice.slice(0, wordEnd) : slice;
      text = `${cut.replace(/[\s,;:]+$/, '')}.`;
    }
  }
  return text;
}
