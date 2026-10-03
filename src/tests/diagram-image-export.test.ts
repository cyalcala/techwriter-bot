import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportFormatsFor } from '../lib/artifact-export';
import { DIAGRAM_IMAGE_TYPES, normalizeSvgMarkup, readSvgMarkup } from '../lib/diagram-image-export';

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

const DIAGRAM_TYPES = ['svg', 'mermaid', 'markmap', 'd2', 'vega', 'graphviz', 'plantuml', 'flowchart'];

describe('diagram image and PDF download', () => {
  it('offers an image and a PDF for every SVG-rendered diagram type', () => {
    for (const type of DIAGRAM_TYPES) {
      expect(DIAGRAM_IMAGE_TYPES.has(type)).toBe(true);
      const ids = exportFormatsFor(type).map((format) => format.id);
      expect(ids).toEqual(expect.arrayContaining(['png', 'svg', 'pdf', 'source']));
    }
  });

  it('leaves code, documents, and sandboxed Archify on their existing downloads', () => {
    expect(exportFormatsFor('code')).toEqual([]);
    expect(exportFormatsFor('archify')).toEqual([]);
    expect(exportFormatsFor('deck').map((format) => format.id)).toEqual(['pptx', 'pdf', 'json']);
    expect(source('src/lib/archify-artifact.ts')).toContain('sandbox="allow-scripts allow-downloads"');
    expect(source('src/lib/archify-artifact.ts')).not.toContain('allow-same-origin');
  });

  it('normalizes rendered SVG markup before it is saved', () => {
    expect(normalizeSvgMarkup('<svg viewBox="0 0 10 10"></svg>')).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(readSvgMarkup(null, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"></svg>')).toContain('viewBox="0 0 4 4"');
    expect(readSvgMarkup(null, 'graph TD\nA-->B')).toBe('');
  });

  it('wires image and PDF downloads through the shared exporter', () => {
    const exporter = source('src/lib/diagram-image-export.ts');
    const split = source('src/components/ArtifactSplitView.svelte');
    const panel = source('src/components/ArtifactPanel.svelte');
    const overlay = source('src/components/ArtifactOverlay.svelte');

    expect(exporter).toContain('canvas.toBlob');
    expect(exporter).toContain('jspdf@2.5.2');
    expect(exporter).toContain('export async function exportDiagramFile');
    expect(split).toContain('aria-label="Download selected artifact PDF"');
    expect(split).toContain('exportDiagramFile');
    expect(panel).toContain('exportDiagramFile');
    expect(panel).toContain('previewHost');
    expect(overlay).toContain('exportDiagramFile');
    expect(overlay).toContain('previewHost');
  });
});
