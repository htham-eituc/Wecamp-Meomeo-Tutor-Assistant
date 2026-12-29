import { Fragment, type ReactNode } from 'react';
import katex from 'katex';
import { katexOptions, MATH_PREFIX, normalizeLatex, parseDocument, type DocumentNode } from '@wecamp/messaging';
import { richHtml } from './rich-message';
import 'katex/dist/katex.min.css';

export function Formula({ latex, block = false }: { latex: string; block?: boolean }) {
  let html: string;
  try {
    html = katex.renderToString(normalizeLatex(latex), { ...katexOptions, displayMode: block });
  } catch { return <span role="status">Invalid formula</span>; }
  return <span className={block ? 'msg-math msg-math--block' : 'msg-math'} dangerouslySetInnerHTML={{ __html: html }} />;
}

function renderNode(node: DocumentNode): ReactNode {
  const children = node.content?.map((n, i) => <Fragment key={i}>{renderNode(n)}</Fragment>);
  switch (node.type) {
    case 'doc': return children;
    case 'paragraph': return <p>{children}</p>;
    case 'bulletList': return <ul>{children}</ul>;
    case 'orderedList': return <ol start={Number(node.attrs?.start ?? 1)}>{children}</ol>;
    case 'listItem': return <li>{children}</li>;
    case 'hardBreak': return <br />;
    case 'inlineMath': case 'blockMath': return <Formula latex={String(node.attrs?.latex)} block={node.type === 'blockMath'} />;
    case 'text': return (node.marks ?? []).reduce<ReactNode>((text, mark) => {
      if (mark.type === 'bold') return <strong>{text}</strong>;
      if (mark.type === 'italic') return <em>{text}</em>;
      if (mark.type === 'strike') return <s>{text}</s>;
      if (mark.type === 'underline') return <u>{text}</u>;
      if (mark.type === 'link') return <a href={String(mark.attrs?.href)} target="_blank" rel="noopener noreferrer nofollow">{text}</a>;
      return text;
    }, node.text);
    default: return null;
  }
}

export function MessageContent({ body }: { body: string }) {
  if (body.startsWith(MATH_PREFIX)) {
    let doc: DocumentNode;
    try { doc = parseDocument(body)!; }
    catch { return <p className="msg-body">This formula message could not be displayed.</p>; }
    return <div className="msg-body msg-rich">{renderNode(doc)}</div>;
  }
  const html = richHtml(body);
  return html === null ? <p className="msg-body">{body}</p> : <div className="msg-body msg-rich" dangerouslySetInnerHTML={{ __html: html }} />;
}
