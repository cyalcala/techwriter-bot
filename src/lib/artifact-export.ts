// Central registry of downloadable formats per artifact type + a lazy
// dispatcher so components (ArtifactPanel, ArtifactOverlay) share one code
// path. Exporters are dynamically imported so their CDN libs load only on
// use. document-* formats are added in Phase 2c. Deck/doc schemas are
// statically imported (not dynamically) to avoid Vite's
// "both static and dynamic import" chunk warning (F-04); their exporters
// (deck-pptx/pdf, doc-pdf/docx) remain dynamic.
import { repairDeckSpec } from './deck-schema';
import { diagramImageFormats, DIAGRAM_IMAGE_TYPES } from './diagram-image-export';
import { docToMarkdown, repairDocSpec } from './doc-schema';

export interface ExportFormat {
  id: string;
  label: string;
  ext: string;
}

export function exportFormatsFor(type: string): ExportFormat[] {
  if (type === 'deck') {
    return [
      { id: 'pptx', label: 'PowerPoint (.pptx)', ext: '.pptx' },
      { id: 'pdf', label: 'PDF (.pdf)', ext: '.pdf' },
      { id: 'json', label: 'Source (.json)', ext: '.json' },
    ];
  }
  if (type === 'document') {
    return [
      { id: 'pdf', label: 'PDF (.pdf)', ext: '.pdf' },
      { id: 'docx', label: 'Word (.docx)', ext: '.docx' },
      { id: 'md', label: 'Markdown (.md)', ext: '.md' },
    ];
  }
  if (DIAGRAM_IMAGE_TYPES.has(type)) return diagramImageFormats();
  return [];
}

export function downloadBlob(data: BlobPart, filename: string, mime: string): void {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Runs a rich export for the given format. Returns true when handled, false
// to let the caller fall back to a raw text/source download.
export async function exportArtifactAs(
  type: string,
  code: string,
  filenameBase: string,
  formatId: string,
): Promise<boolean> {
  if (type === 'deck') {
    const spec = repairDeckSpec(code);
    if (!spec) return false;
    if (formatId === 'pptx') { const { exportDeckToPptx } = await import('./deck-pptx'); await exportDeckToPptx(spec, filenameBase); return true; }
    if (formatId === 'pdf') { const { exportDeckToPdf } = await import('./deck-pdf'); await exportDeckToPdf(spec, filenameBase); return true; }
    if (formatId === 'json') { downloadBlob(code, `${filenameBase}.json`, 'application/json'); return true; }
  }

  if (type === 'document') {
    const spec = repairDocSpec(code);
    if (!spec) return false;
    if (formatId === 'pdf') { const { exportDocToPdf } = await import('./doc-pdf'); await exportDocToPdf(spec, filenameBase); return true; }
    if (formatId === 'docx') { const { exportDocToDocx } = await import('./doc-docx'); await exportDocToDocx(spec, filenameBase); return true; }
    if (formatId === 'md') { downloadBlob(docToMarkdown(spec), `${filenameBase}.md`, 'text/markdown'); return true; }
  }

  return false;
}
