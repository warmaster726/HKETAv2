/**
 * Plain text from the small HTML fragments operators publish.
 *
 * For reading labels and fares only. The result is text, not sanitised markup: anything that
 * renders it must escape it as usual.
 */

/** Replace every `<…>` tag in one left-to-right pass. An unclosed `<` is kept as text. */
export function replaceTags(html: string, replacement: string): string {
  let out = "";
  let from = 0;
  for (;;) {
    const open = html.indexOf("<", from);
    // `<>` is not a tag, so the closing bracket is looked for after one character of content.
    const close = open === -1 ? -1 : html.indexOf(">", open + 2);
    if (close === -1) return out + html.slice(from);
    out += html.slice(from, open) + replacement;
    from = close + 1;
  }
}

const NAMED: Record<string, string> = { nbsp: " ", amp: "&", gt: ">", lt: "<", quot: '"' };

/**
 * Decode character references exactly once. A single pass matters: decoding `&amp;` first and
 * `&lt;` afterwards would turn the published text `&amp;lt;` into `<` instead of `&lt;`.
 */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:(nbsp|amp|gt|lt|quot)|#(\d{1,7}));/g, (whole, name, digits) => {
    if (name) return NAMED[name]!;
    const code = Number(digits);
    if (code === 160) return " ";
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** One line of text: tags become spaces, references are decoded, whitespace is collapsed. */
export function htmlToText(html: string): string {
  return decodeEntities(replaceTags(html, " ")).replace(/\s+/g, " ").trim();
}
