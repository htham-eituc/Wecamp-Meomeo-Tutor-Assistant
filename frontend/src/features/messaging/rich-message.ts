import DOMPurify from "dompurify";
import { documentText, MATH_PREFIX, parseDocument, validateDocument, type DocumentNode } from '@wecamp/messaging';

const PREFIX = "meomeo-rich-v1:";
export function richHtml(body: string): string | null {
  if (!body.startsWith(PREFIX)) return null;
  return DOMPurify.sanitize(body.slice(PREFIX.length), {
    ALLOWED_TAGS: ["p", "br", "strong", "em", "s", "u", "ul", "ol", "li", "a"],
    ALLOWED_ATTR: ["href", "title"],
  });
}
export function messageText(body: string): string {
  if (body.startsWith(MATH_PREFIX)) {
    try { return documentText(parseDocument(body)!); } catch { return 'Invalid formula message'; }
  }
  const html = richHtml(body);
  if (html === null) return body;
  const container = document.createElement("div");
  container.innerHTML = html.replace(/<\/(p|li)>/g, "</$1>\n").replace(/<br\s*\/?\s*>/g, "\n");
  return container.textContent?.trim() ?? "";
}
export function encodeMessage(html: string, text: string, doc?: DocumentNode): string {
  if (doc && /"type":"(?:inlineMath|blockMath)"/.test(JSON.stringify(doc))) return MATH_PREFIX + JSON.stringify(validateDocument(doc));
  // Keep ordinary messages compatible with existing plain-text history.
  return /<(strong|em|s|u|ul|ol|a)[\s>]/.test(html) ? PREFIX + html : text;
}
