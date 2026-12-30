import katex from 'katex';

export const MATH_PREFIX = 'meomeo-doc-v1:';
export const katexOptions = { trust: false, throwOnError: true, maxExpand: 200, maxSize: 20, strict: 'ignore' };

export function normalizeLatex(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000) throw new Error('Use 1 to 2000 characters of LaTeX.');
  const latex = value.trim().replace(/^\$\$([\s\S]*)\$\$$/, '$1').replace(/^\$([^$]*)\$$/, '$1')
    .replace(/^\\\(([\s\S]*)\\\)$/, '$1').replace(/^\\\[([\s\S]*)\\\]$/, '$1').trim();
  if (!latex || /\\(?:href|url|html\w*|includegraphics|def|gdef|edef|xdef|let|futurelet|newcommand|renewcommand|providecommand|catcode|input|include|require)\b/i.test(latex)) throw new Error('Unsupported LaTeX command.');
  katex.renderToString(latex, katexOptions);
  return latex;
}

// Rebuild from an allowlist; never accept HTML, arbitrary attributes or editor extensions.
export function validateDocument(value) {
  let count = 0;
  function node(n, parent, depth = 0) {
    if (!n || typeof n !== 'object' || ++count > 600 || depth > 10) throw new Error('Invalid message document.');
    const allowed = parent === null ? ['doc'] : parent === 'doc' ? ['paragraph', 'bulletList', 'orderedList', 'blockMath']
      : ['bulletList', 'orderedList'].includes(parent) ? ['listItem'] : parent === 'listItem' ? ['paragraph', 'bulletList', 'orderedList', 'blockMath']
      : parent === 'paragraph' ? ['text', 'hardBreak', 'inlineMath'] : [];
    if (!allowed.includes(n.type)) throw new Error('Unsupported message content.');
    const result = { type: n.type };
    if (n.type === 'text') {
      if (typeof n.text !== 'string' || !n.text || n.text.length > 16000) throw new Error('Invalid text.');
      result.text = n.text;
      if (n.marks !== undefined) {
        if (!Array.isArray(n.marks) || n.marks.length > 5) throw new Error('Invalid formatting.');
        result.marks = n.marks.map(m => {
          if (!m || !['bold', 'italic', 'strike', 'underline', 'link'].includes(m.type)) throw new Error('Invalid formatting.');
          if (m.type !== 'link') return { type: m.type };
          const href = m.attrs?.href;
          if (typeof href !== 'string' || href.length > 2000 || !/^(https?:\/\/|mailto:)/i.test(href) || [...href].some(c => c.charCodeAt(0) <= 32)) throw new Error('Invalid link.');
          return { type: 'link', attrs: { href, target: '_blank', rel: 'noopener noreferrer nofollow' } };
        });
      }
    } else if (n.type === 'inlineMath' || n.type === 'blockMath') {
      result.attrs = { latex: normalizeLatex(n.attrs?.latex) };
    } else if (n.type !== 'hardBreak') {
      if (n.content !== undefined && !Array.isArray(n.content)) throw new Error('Invalid content.');
      result.content = (n.content ?? []).map(child => node(child, n.type, depth + 1));
      if (['doc', 'bulletList', 'orderedList', 'listItem'].includes(n.type) && !result.content.length) throw new Error('Empty document structure.');
      if (n.type === 'listItem' && result.content[0]?.type !== 'paragraph') throw new Error('List items must begin with a paragraph.');
      if (n.type === 'orderedList' && n.attrs?.start !== undefined) {
        if (!Number.isInteger(n.attrs.start) || n.attrs.start < 1 || n.attrs.start > 1000) throw new Error('Invalid list start.');
        result.attrs = { start: n.attrs.start };
      }
    }
    return result;
  }
  const result = node(value, null);
  if (JSON.stringify(result).length > 30000) throw new Error('Message is too long.');
  return result;
}

export function documentText(doc) {
  if (doc.type === 'text') return doc.text ?? '';
  if (doc.type === 'inlineMath' || doc.type === 'blockMath') return doc.attrs?.latex ?? '';
  if (doc.type === 'hardBreak') return '\n';
  return (doc.content ?? []).map(documentText).join(['doc', 'listItem', 'bulletList', 'orderedList'].includes(doc.type) ? '\n' : '');
}

export function parseDocument(body) {
  return body.startsWith(MATH_PREFIX) ? validateDocument(JSON.parse(body.slice(MATH_PREFIX.length))) : null;
}

export const replySchema = {
  type: 'object', additionalProperties: false, required: ['blocks'],
  properties: { blocks: { type: 'array', minItems: 1, maxItems: 40, items: {
    type: 'object', additionalProperties: false, required: ['type', 'content'],
    properties: { type: { type: 'string', enum: ['paragraph', 'step', 'math', 'clarification'] },
      content: { type: 'array', minItems: 1, maxItems: 30, items: {
        type: 'object', additionalProperties: false, required: ['type', 'value'],
        properties: { type: { type: 'string', enum: ['text', 'math'] }, value: { type: 'string', minLength: 1, maxLength: 2000 } },
      } } },
  } } },
};

export function validateReply(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).some(k => k !== 'blocks') || !Array.isArray(value.blocks) || value.blocks.length < 1 || value.blocks.length > 40) throw new Error('Invalid AI response.');
  const blocks = value.blocks.map(b => {
    if (!b || Object.keys(b).some(k => !['type', 'content'].includes(k)) || !['paragraph', 'step', 'math', 'clarification'].includes(b.type) || !Array.isArray(b.content) || !b.content.length || b.content.length > 30) throw new Error('Invalid AI block.');
    const content = b.content.map(s => {
      if (!s || Object.keys(s).some(k => !['type', 'value'].includes(k)) || !['text', 'math'].includes(s.type) || typeof s.value !== 'string' || !s.value.trim() || s.value.length > 2000) throw new Error('Invalid AI content.');
      return { type: s.type, value: s.type === 'math' ? normalizeLatex(s.value) : s.value };
    });
    if (b.type === 'math' && (content.length !== 1 || content[0].type !== 'math')) throw new Error('Invalid block math.');
    return { type: b.type, content };
  });
  const result = { blocks };
  replyToDocument(result);
  return result;
}

export function replyToDocument(reply) {
  return validateDocument({ type: 'doc', content: reply.blocks.map(b => b.type === 'math'
    ? { type: 'blockMath', attrs: { latex: b.content[0].value } }
    : { type: 'paragraph', content: b.content.map(s => s.type === 'math'
      ? { type: 'inlineMath', attrs: { latex: s.value } }
      : { type: 'text', text: s.value, ...(b.type === 'step' ? { marks: [{ type: 'bold' }] } : {}) }) }) });
}
