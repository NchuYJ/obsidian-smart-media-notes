import { editorLivePreviewField } from 'obsidian';
import { StateField, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { annotationRanges } from './annotations';
import { annotationMetadata } from './annotationMetadata';

class AnchorHint extends WidgetType {
  constructor(readonly linked: boolean) { super(); }
  eq(other: AnchorHint): boolean { return this.linked === other.linked; }
  toDOM(view: EditorView): HTMLElement {
    const el = view.dom.ownerDocument.createElement('span');
    el.className = 'smn-annotation-meta-hint';
    el.textContent = this.linked ? '↗ Original linked' : 'Annotation';
    el.title = 'Position data is managed automatically. Source mode shows the original metadata.';
    return el;
  }
}

export function annotationEditorDecorations(state: EditorState): DecorationSet {
  if (!state.field(editorLivePreviewField, false)) return Decoration.none;
  const text = state.doc.toString(), lines = text.split('\n');
  const decorations = annotationRanges(text).flatMap(range => {
    const metadata = annotationMetadata(text, range, lines);
    if (!metadata) return [];
    const line = state.doc.line(range.start + 2);
    return [Decoration.replace({ widget: new AnchorHint(!!metadata.anchor) }).range(line.from, line.to)];
  });
  return Decoration.set(decorations, true);
}

/** A direct state decoration can safely replace a long wrapped line without rewriting Markdown. */
const metadataField = StateField.define<DecorationSet>({
  create: annotationEditorDecorations,
  update(value, transaction) {
    return transaction.docChanged || transaction.startState.field(editorLivePreviewField, false) !== transaction.state.field(editorLivePreviewField, false)
      ? annotationEditorDecorations(transaction.state) : value;
  },
  provide: field => EditorView.decorations.from(field),
});

export const annotationEditor = [metadataField, EditorView.atomicRanges.of(view => view.state.field(metadataField))];
