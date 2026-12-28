import DOMPurify from "dompurify";

const PREFIX = "meomeo-rich-v1:";
export function richHtml(body: string): string | null {
  if (!body.startsWith(PREFIX)) return null;
  return DOMPurify.sanitize(body.slice(PREFIX.length), {
    ALLOWED_TAGS: ["p", "br", "strong", "em", "s", "u", "ul", "ol", "li", "a"],
    ALLOWED_ATTR: ["href", "title"],
  });
}
export function messageText(body: string): string {
  const html = richHtml(body);
  if (html === null) return body;
  const container = document.createElement("div");
  container.innerHTML = html.replace(/<\/(p|li)>/g, "</$1>\n").replace(/<br\s*\/?\s*>/g, "\n");
  return container.textContent?.trim() ?? "";
}
export function encodeMessage(html: string, text: string): string {
  // Keep ordinary messages compatible with existing plain-text history.
  return /<(strong|em|s|u|ul|ol|a)[\s>]/.test(html) ? PREFIX + html : text;
}
