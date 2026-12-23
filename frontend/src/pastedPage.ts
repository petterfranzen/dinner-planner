// What a browser puts on the clipboard, cut down before it is sent.

const TITLE_MAX = 300;

/** The text of the first <h1> in copied HTML, or "". */
export function headingOf(html: string): string {
  const start = html.search(/<h1[\s>]/i);
  if (start < 0) return "";
  const rest = html.slice(start, start + 20_000);
  const end = rest.search(/<\/h1/i);
  if (end < 0) return "";
  // A document made this way runs no scripts and loads nothing.
  const text = new DOMParser().parseFromString(rest.slice(0, end), "text/html").body.textContent ?? "";
  const heading = text.replace(/\s+/g, " ").trim();
  return heading.length <= TITLE_MAX ? heading : "";
}

/**
 * Of a page's source, only its data for search engines (JSON-LD), where the recipe is:
 * a whole page is often more than the server accepts. Other text is left as it is.
 */
export function recipeSource(pasted: string): string {
  const found: unknown[] = [];
  for (const block of pasted.split(/<script/i).slice(1)) {
    const tagEnd = block.indexOf(">") + 1;
    if (!/ld(?:\+|&#x2b;|&#43;|&plus;)json/i.test(block.slice(0, tagEnd))) continue;
    const end = block.search(/<\/script/i);
    try {
      found.push(JSON.parse(block.slice(tagEnd, end < 0 ? undefined : end)));
    } catch {
      // A broken block: the page may have another.
    }
  }
  return found.length > 0 ? JSON.stringify(found) : pasted;
}
