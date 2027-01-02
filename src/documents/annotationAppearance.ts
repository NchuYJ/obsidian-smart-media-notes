export const DEFAULT_ANNOTATION_APPEARANCE = {
  annotationFontSize: 0,
  annotationLineHeight: 1.5,
  annotationParagraphSpacing: 0.35,
  annotationBackground: '',
};
export type AnnotationAppearance = typeof DEFAULT_ANNOTATION_APPEARANCE;

export function annotationAppearance(settings: Partial<AnnotationAppearance>): AnnotationAppearance {
  const number = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
  return {
    annotationFontSize: settings.annotationFontSize === 0 ? 0 : number(settings.annotationFontSize, 0, 10, 32),
    annotationLineHeight: number(settings.annotationLineHeight, 1.5, 1, 2.5),
    annotationParagraphSpacing: number(settings.annotationParagraphSpacing, 0.35, 0, 2),
    annotationBackground: /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(settings.annotationBackground || '') ? settings.annotationBackground! : '',
  };
}

/** Set local variables only; never restyle the surrounding document or unmount widgets. */
export function styleAnnotation(node: HTMLElement, settings: Partial<AnnotationAppearance>): () => void {
  const appearance = annotationAppearance(settings);
  const properties: Record<string, string> = {
    '--smn-note-font-size': appearance.annotationFontSize ? `${appearance.annotationFontSize}px` : '',
    '--smn-note-line-height': String(appearance.annotationLineHeight),
    '--smn-note-paragraph-spacing': `${appearance.annotationParagraphSpacing}em`,
    '--smn-note-background': appearance.annotationBackground,
  };
  const previous = Object.keys(properties).map(key => [key, node.style.getPropertyValue(key)]);
  for (const [key, value] of Object.entries(properties)) {
    if (value) node.style.setProperty(key, value); else node.style.removeProperty(key);
  }
  return () => {
    for (const [key, value] of previous) {
      if (value) node.style.setProperty(key, value); else node.style.removeProperty(key);
    }
  };
}
