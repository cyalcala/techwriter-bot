import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportFormatsFor } from '../lib/artifact-export';
import { DIAGRAM_IMAGE_TYPES, normalizeSvgMarkup, readSvgMarkup } from '../lib/diagram-image-export';

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

const DIAGRAM_TYPES = ['svg', 'mermaid', 'markmap', 'd2', 'vega', 'graphviz', 'plantuml', 'flowchart'];

type FakeEl = {
  tagName: string;
  className: string;
  attrs: Record<string, string>;
  parentElement: FakeEl | null;
  children: FakeEl[];
  getAttribute(name: string): string | null;
  querySelector(selector: string): FakeEl | null;
  querySelectorAll(selector: string): FakeEl[];
  closest(selector: string): FakeEl | null;
};

function el(tag: string, attrs: Record<string, string> = {}, children: FakeEl[] = []): FakeEl {
  const node: FakeEl = {
    tagName: tag.toUpperCase(),
    className: attrs.class || '',
    attrs,
    parentElement: null,
    children,
    getAttribute(name) {
      return (name === 'class' ? this.className : this.attrs[name]) ?? null;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      if (selector !== 'svg') return [];
      const found: FakeEl[] = [];
      const walk = (current: FakeEl) => {
        for (const child of current.children) {
          if (child.tagName === 'SVG') found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found;
    },
    closest(selector) {
      const parts = selector.split(',').map((part) => part.trim());
      let current: FakeEl | null = this;
      while (current) {
        if (parts.some((part) => matches(current as FakeEl, part))) return current;
        current = current.parentElement;
      }
      return null;
    },
  };
  for (const child of children) child.parentElement = node;
  return node;
}

function svgEl(attrs: Record<string, string>): FakeEl {
  return el('svg', attrs);
}

function matches(node: FakeEl, selector: string): boolean {
  if (selector.startsWith('.')) return node.className.split(/\s+/).includes(selector.slice(1));
  return node.tagName.toLowerCase() === selector.toLowerCase();
}

function withSerializer(run: () => void): void {
  const previous = (globalThis as { XMLSerializer?: unknown }).XMLSerializer;
  (globalThis as { XMLSerializer?: unknown }).XMLSerializer = class {
    serializeToString(node: FakeEl): string {
      const id = node.getAttribute('id');
      return `<svg xmlns="http://www.w3.org/2000/svg"${id ? ` id="${id}"` : ''} viewBox="${node.getAttribute('viewBox') || ''}"></svg>`;
    }
  };
  try {
    run();
  } finally {
    (globalThis as { XMLSerializer?: unknown }).XMLSerializer = previous;
  }
}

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

  it('saves the rendered diagram when the download icon is the first svg in the panel', () => {
    const icon = svgEl({ viewBox: '0 0 24 24' });
    const diagram = svgEl({ id: 'diagram', viewBox: '0 0 800 400' });
    const panel = el('div', {}, [
      el('div', { class: 'artifact-toolbar' }, [el('button', { title: 'Download' }, [icon])]),
      el('div', { class: 'artifact-server-svg' }, [diagram]),
    ]);
    withSerializer(() => {
      const markup = readSvgMarkup(panel as unknown as ParentNode);
      expect(markup).toContain('id="diagram"');
      expect(markup).toContain('0 0 800 400');
      expect(markup).not.toContain('0 0 24 24');
    });
  });

  it('ignores a chart action icon and does not download an icon when the diagram is not rendered', () => {
    const action = svgEl({ viewBox: '0 0 16 16' });
    const chart = svgEl({ id: 'chart', viewBox: '0 0 500 300' });
    const vega = el('div', {}, [
      el('div', { class: 'vega-actions' }, [action]),
      chart,
    ]);
    const iconOnly = el('div', {}, [
      el('button', {}, [svgEl({ viewBox: '0 0 24 24' })]),
    ]);
    withSerializer(() => {
      expect(readSvgMarkup(vega as unknown as ParentNode)).toContain('id="chart"');
      expect(readSvgMarkup(iconOnly as unknown as ParentNode)).toBe('');
    });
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
