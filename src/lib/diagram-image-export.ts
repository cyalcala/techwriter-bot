// Client-side image and PDF downloads for diagrams that have already rendered
// to SVG. jsPDF is the same CSP-allowed build the deck exporter uses.
import { loadExternalScript } from './renderer-loader';

const JSPDF_CDN = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js';

export const DIAGRAM_IMAGE_TYPES = new Set([
  'svg',
  'mermaid',
  'markmap',
  'd2',
  'vega',
  'graphviz',
  'plantuml',
  'flowchart',
]);

export interface DiagramImageFormat {
  id: 'png' | 'svg' | 'pdf' | 'source';
  label: string;
  ext: string;
}

export function diagramImageFormats(): DiagramImageFormat[] {
  return [
    { id: 'png', label: 'Image (.png)', ext: '.png' },
    { id: 'svg', label: 'SVG (.svg)', ext: '.svg' },
    { id: 'pdf', label: 'PDF (.pdf)', ext: '.pdf' },
    { id: 'source', label: 'Source', ext: '.txt' },
  ];
}

export function normalizeSvgMarkup(value: string): string {
  const raw = value.trim();
  const start = raw.search(/<svg[\s>]/i);
  if (start < 0) return '';
  const svg = raw.slice(start);
  const firstTag = svg.slice(0, Math.max(svg.indexOf('>') + 1, 0));
  if (/\sxmlns=/.test(firstTag)) return svg;
  return svg.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

const CHROME_SVG = 'button, .artifact-toolbar, .artifact-actions, .diagram-zoom-bar, .vega-actions, [role="menu"]';

function svgArea(svg: Element): number {
  const box = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (box.length === 4 && box[2] > 0 && box[3] > 0) return box[2] * box[3];
  const width = Number.parseFloat(svg.getAttribute('width') || '');
  const height = Number.parseFloat(svg.getAttribute('height') || '');
  if (width > 0 && height > 0) return width * height;
  return 1;
}

function isNestedSvg(svg: Element): boolean {
  let parent = svg.parentElement;
  while (parent) {
    if (parent.tagName.toLowerCase() === 'svg') return true;
    parent = parent.parentElement;
  }
  return false;
}

function isChromeSvg(svg: Element): boolean {
  return typeof svg.closest === 'function' && svg.closest(CHROME_SVG) !== null;
}

function chooseDiagramSvg(host: ParentNode): Element | null {
  const candidates = Array.from(host.querySelectorAll('svg')).filter((svg) => !isNestedSvg(svg) && !isChromeSvg(svg));
  if (candidates.length === 0) return null;
  const slotted = candidates.filter((svg) => svg.closest('.artifact-server-svg, .artifact-svg-host, .diagram-zoom-wrapper') !== null);
  const pool = slotted.length > 0 ? slotted : candidates;
  return pool.reduce((best, svg) => (svgArea(svg) > svgArea(best) ? svg : best));
}

export function readSvgMarkup(host: ParentNode | null, source = ''): string {
  const fromSource = normalizeSvgMarkup(source);
  if (fromSource) return fromSource;
  if (!host) return '';
  const svg = chooseDiagramSvg(host);
  if (!svg) return '';
  return normalizeSvgMarkup(new XMLSerializer().serializeToString(svg));
}

function saveBlob(data: BlobPart, filename: string, mime: string): void {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function svgSize(svg: string): { width: number; height: number } {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  const viewBox = (parsed.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
  const width = readSize(parsed.getAttribute('width')) || (viewBox.length === 4 ? viewBox[2] : 0) || 1200;
  const height = readSize(parsed.getAttribute('height')) || (viewBox.length === 4 ? viewBox[3] : 0) || 800;
  return { width: Math.max(1, width), height: Math.max(1, height) };
}

function readSize(value: string | null): number {
  if (!value || value.includes('%')) return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function rasterizeSvg(svg: string): Promise<{ png: Blob; width: number; height: number }> {
  const { width, height } = svgSize(svg);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('SVG image failed to load'));
      img.src = url;
    });
    const scale = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('PNG export failed');
    return { png, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read the image'));
    reader.readAsDataURL(blob);
  });
}

async function savePdf(png: Blob, filenameBase: string, width: number, height: number): Promise<void> {
  await loadExternalScript(JSPDF_CDN);
  const JsPDF = (window as Window & { jspdf?: { jsPDF?: new (options: object) => { addImage: (...args: unknown[]) => void; save: (name: string) => void } } }).jspdf?.jsPDF;
  if (!JsPDF) throw new Error('PDF library failed to load');
  const orientation = width >= height ? 'landscape' : 'portrait';
  const doc = new JsPDF({ orientation, unit: 'pt', format: [width, height] });
  doc.addImage(await blobToDataUrl(png), 'PNG', 0, 0, width, height);
  doc.save(`${filenameBase}.pdf`);
}

export async function exportDiagramFile(
  format: 'png' | 'svg' | 'pdf',
  svg: string,
  filenameBase: string,
): Promise<void> {
  const markup = normalizeSvgMarkup(svg);
  if (!markup) throw new Error('Render the preview before downloading an image or PDF.');
  const base = filenameBase.replace(/[^a-zA-Z0-9_-]/g, '_') || 'diagram';
  if (format === 'svg') {
    saveBlob(markup, `${base}.svg`, 'image/svg+xml;charset=utf-8');
    return;
  }
  const { png, width, height } = await rasterizeSvg(markup);
  if (format === 'png') {
    saveBlob(png, `${base}.png`, 'image/png');
    return;
  }
  await savePdf(png, base, width, height);
}
