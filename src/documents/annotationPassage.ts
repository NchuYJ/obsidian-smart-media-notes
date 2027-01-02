/** Highlight existing text nodes without re-rendering links, audio or community widgets. */
export function highlightPassage(host: HTMLElement, quote: string, before = '', after = ''): { marks: HTMLElement[]; dispose: () => void } {
  const nodes: Text[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === 3) { nodes.push(node as Text); return; }
    if (node.nodeType !== 1 || (node as HTMLElement).matches('button,script,style,code,pre,audio,video,.smn-note-region,.smn-annotation-passage,.smn-annotation-reference')) return;
    node.childNodes.forEach(visit);
  };
  host.childNodes.forEach(visit);
  let text = ''; const positions: Array<{ node: Text; offset: number }> = [];
  for (const node of nodes) for (let offset = 0; offset < node.data.length; offset++) {
    const char = /\s/.test(node.data[offset]) ? ' ' : node.data[offset];
    if (char === ' ' && text.endsWith(' ')) continue;
    text += char; positions.push({ node, offset });
  }
  const needle = quote.replace(/\s+/g, ' ').trim();
  let start = -1, score = -1, offset = needle ? text.indexOf(needle) : -1;
  while (offset >= 0) {
    const rank = (before && text.slice(0, offset).trimEnd().endsWith(before) ? 1 : 0) + (after && text.slice(offset + needle.length).trimStart().startsWith(after) ? 1 : 0);
    if (rank > score) { start = offset; score = rank; }
    offset = text.indexOf(needle, offset + 1);
  }
  const marks: HTMLElement[] = [];
  if (start >= 0) {
    const selected = positions.slice(start, start + needle.length), spans = new Map<Text, { start: number; end: number }>();
    for (const position of selected) {
      const span = spans.get(position.node);
      if (span) span.end = position.offset + 1; else spans.set(position.node, { start: position.offset, end: position.offset + 1 });
    }
    for (const [node, span] of spans) {
      const doc = host.ownerDocument, mark = doc.createElement('mark'); mark.className = 'smn-annotation-passage';
      mark.textContent = node.data.slice(span.start, span.end);
      node.replaceWith(doc.createTextNode(node.data.slice(0, span.start)), mark, doc.createTextNode(node.data.slice(span.end)));
      marks.push(mark);
    }
  }
  return { marks, dispose: () => marks.forEach(mark => { if (mark.parentNode) mark.replaceWith(...Array.from(mark.childNodes)); }) };
}
