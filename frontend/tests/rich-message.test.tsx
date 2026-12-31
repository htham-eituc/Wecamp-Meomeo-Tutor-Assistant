import { expect, it } from "vitest";
import { encodeMessage, messageText, richHtml } from "../src/features/messaging/rich-message";

it("preserves legacy text and extracts readable rich text for search and previews", () => {
  expect(richHtml("<b>literal text</b>")).toBeNull();
  expect(encodeMessage("<p>Hello</p>", "Hello")).toBe("Hello");
  const body = encodeMessage("<p><strong>Hello</strong></p><p>world</p>", "Hello\nworld");
  expect(messageText(body)).toBe("Hello\nworld");
});

it("strips scripts, remote images, handlers and unsafe links from rich messages", () => {
  const html = richHtml('meomeo-rich-v1:<p onclick="alert(1)">Hi</p><script>alert(1)</script><img src="https://example.com/track"><a href="javascript:alert(1)">link</a>');
  expect(html).toBe('<p>Hi</p><a>link</a>');
});
