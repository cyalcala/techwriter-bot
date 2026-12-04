import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  chooseEnd,
  chunkWindows,
  nextStart,
  paramsValid,
  stride,
  windowAt,
  windowCount,
} from '../lib/verified/chunker';
import { chunkDocument, chunkSpans } from '../lib/rag-client';

interface WindowRow {
  len: number;
  size: number;
  overlap: number;
  valid: boolean;
  stride: number;
  count: number;
  windows: Array<[number, number]>;
}

interface NextStartRow {
  start: number;
  end: number;
  overlap: number;
  next: number;
}

interface ChooseEndRow {
  start: number;
  hardEnd: number;
  cuts: number[];
  end: number;
}

interface ChunkerVectors {
  windows: WindowRow[];
  nextStart: NextStartRow[];
  chooseEnd: ChooseEndRow[];
}

const vectors: ChunkerVectors = JSON.parse(
  readFileSync(join(process.cwd(), 'src/lib/verified/fixtures/chunker-vectors.json'), 'utf8'),
) as ChunkerVectors;

const isHighSurrogate = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;

type Span = { start: number; end: number };

function uncoveredNonWhitespace(text: string, spans: Span[]): string | null {
  const covered = new Uint8Array(text.length);
  for (const { start, end } of spans) covered.fill(1, start, end);
  for (let i = 0; i < text.length; i++) {
    if (!covered[i] && !/\s/.test(text[i])) {
      return `uncovered non-whitespace at ${i}: ${JSON.stringify(text[i])}`;
    }
  }
  return null;
}

describe('TS chunker port matches the generated Rust vectors', () => {
  it('loads every table with the expected number of rows', () => {
    expect(vectors.windows).toHaveLength(2790);
    expect(vectors.nextStart).toHaveLength(539);
    expect(vectors.chooseEnd).toHaveLength(440);
  });

  it('window table (2790 rows): valid, stride, count, windows and out-of-range window_at', () => {
    for (const row of vectors.windows) {
      const expected = {
        valid: paramsValid(row.size, row.overlap),
        stride: stride(row.size, row.overlap),
        count: windowCount(row.len, row.size, row.overlap),
        windows: [
          ...chunkWindows(row.len, row.size, row.overlap),
          windowAt(row.len, row.size, row.overlap, row.count),
        ],
      };
      expect(expected, JSON.stringify(row)).toEqual({
        valid: row.valid,
        stride: row.stride,
        count: row.count,
        windows: row.windows,
      });
    }
  });

  it('next_start table (539 rows)', () => {
    for (const row of vectors.nextStart) {
      expect(
        nextStart(row.start, row.end, row.overlap),
        JSON.stringify(row),
      ).toBe(row.next);
    }
  });

  it('choose_end table (440 rows)', () => {
    for (const row of vectors.chooseEnd) {
      expect(
        chooseEnd(row.start, row.hardEnd, row.cuts),
        JSON.stringify(row),
      ).toBe(row.end);
    }
  });

  it('equal overlap still makes progress (the old TS rule stalled)', () => {
    expect(nextStart(0, 4, 4)).toBe(4);
    expect(nextStart(0, 5, 4)).toBe(1);
    expect(nextStart(3, 3, 4)).toBe(3);
  });
});

describe('chunkSpans forward-progress regression', () => {
  it('does not repeat a paragraph chunk that is exactly overlap long', () => {
    // First paragraph cuts at offset 4, exactly the overlap. The old
    // `end - start >= overlap` rule advanced back to start 0 and re-emitted it
    // up to maxChunks times.
    const text = `aa\n\n${'b'.repeat(200)}`;
    const { spans, truncated } = chunkSpans(text, 10, 4, 500);
    const starts = spans.map((span) => span.start);

    expect(new Set(starts).size).toBe(starts.length);
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i]).toBeGreaterThan(starts[i - 1]);
    }
    expect(truncated).toBe(false);
    expect(spans.length).toBeGreaterThan(1);
    expect(spans.length).toBeLessThan(100);

    // Simulate the old advance rule for start=0, end=4, overlap=4: it stalls.
    expect((4 - 0 >= 4) ? 4 - 4 : 4).toBe(0);
  });
});

describe('chunkSpans parameter normalisation', () => {
  const cases: Array<[number, number]> = [
    [0, 0],
    [Number.NaN, 0],
    [-5, 2],
    [10, 10],
    [10, 20],
    [10, Number.NaN],
    [1, 60],
    [Number.NaN, Number.NaN],
  ];

  it.each(cases)('size=%s overlap=%s terminates, covers the text, no empty spans', (size, overlap) => {
    const text = 'word '.repeat(60);
    const { spans, truncated } = chunkSpans(text, size, overlap, 1000);

    expect(spans.length).toBeGreaterThan(0);
    expect(spans.every((span) => text.slice(span.start, span.end).length > 0)).toBe(true);
    expect(truncated).toBe(false);
    expect(uncoveredNonWhitespace(text, spans)).toBeNull();
  });
});

describe('chunkSpans adaptive loop properties (seeded LCG)', () => {
  it('terminates, stays ordered, covers text, and respects surrogate pairs', () => {
    function lcg(seed: number): () => number {
      let state = seed >>> 0;
      return () => {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        return state / 0x100000000;
      };
    }

    const rand = lcg(0xc4a11e);
    const special = [
      'Kumusta ka? Salamat po.',
      '😀',
      '🚀',
      '👨‍👩‍👧‍👦',
      '漢字',
      '日本語',
      '中文',
      '\r\n',
      '\n\n',
      ' ',
      '\t',
    ];
    const failures: string[] = [];
    let unique = 0;

    for (let iteration = 0; iteration < 600; iteration++) {
      let text = 'Kumusta ka? Salamat po. ';
      const tokenCount = 1 + Math.floor(rand() * 12);
      for (let i = 0; i < tokenCount; i++) {
        const r = rand();
        if (r < 0.5) text += `w${unique++} `;
        else if (r < 0.8) text += special[Math.floor(rand() * special.length)];
        else text += ['\n', '\r\n', '\n\n'][Math.floor(rand() * 3)];
      }
      text += ' Salamat po. 😀漢字';

      const size = 1 + Math.floor(rand() * 50);
      const overlap = Math.floor(rand() * 61);
      const maxChunks = rand() < 0.35 ? Math.floor(rand() * 8) : 500;

      const { spans, truncated } = chunkSpans(text, size, overlap, maxChunks);
      const chunkTexts = chunkDocument(text, 'property.txt', size, overlap, maxChunks)
        .chunks.map((chunk) => chunk.text);

      const fail = (message: string): void => {
        if (failures.length < 5) failures.push(`iteration=${iteration}: ${message}`);
      };

      const normalizedMax = Math.max(0, Math.floor(maxChunks));

      if (truncated && spans.length !== normalizedMax) {
        fail(`truncated count ${spans.length} != ${normalizedMax}`);
      }

      let previous: Span | undefined;
      for (let i = 0; i < spans.length; i++) {
        const { start, end } = spans[i];

        if (!(start < end && end <= text.length)) {
          fail(`chunk=${i}: invalid span [${start},${end})`);
          continue;
        }
        if (previous && start <= previous.start) {
          fail(`chunk=${i}: start ${start} not greater than ${previous.start}`);
        }
        if (previous && start > previous.end && !/^\s*$/.test(text.slice(previous.end, start))) {
          fail(`chunk=${i}: non-whitespace gap [${previous.end},${start})`);
        }
        if (isLowSurrogate(text.charCodeAt(start))) {
          fail(`chunk=${i}: starts on low surrogate at ${start}`);
        }
        if (end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) {
          fail(`chunk=${i}: ends after high surrogate at ${end - 1}`);
        }

        previous = { start, end };
      }

      if (!truncated) {
        const uncovered = uncoveredNonWhitespace(text, spans);
        if (uncovered) fail(uncovered);
      }

      const expectedTexts = spans.map((span) => text.slice(span.start, span.end));
      const sameTexts =
        chunkTexts.length === expectedTexts.length
        && chunkTexts.every((chunkText, i) => chunkText === expectedTexts[i]);
      if (!sameTexts) fail('chunkDocument texts differ from chunkSpans slices');
    }

    expect(failures).toEqual([]);
  }, 5000);
});

describe('chunkSpans preserves the old cuts wherever the old loop did not stall', () => {
  // Copy of the pre-port loop (ASCII text, valid params), bounded by maxChunks.
  function oldSpans(text: string, size: number, overlap: number, max: number) {
    const cutPoints: number[] = [];
    const paraRe = /\n[ \t]*\n/g;
    let m: RegExpExecArray | null;
    while ((m = paraRe.exec(text)) !== null) cutPoints.push(m.index + m[0].length);
    const spans: Span[] = [];
    let stalled = false;
    let start = 0;
    while (start < text.length && spans.length < max) {
      const hardEnd = Math.min(start + size, text.length);
      let end: number;
      if (hardEnd >= text.length) end = text.length;
      else {
        let cut = -1;
        for (const c of cutPoints) {
          if (c > start && c <= hardEnd) cut = c;
          else if (c > hardEnd) break;
        }
        if (cut > start) end = cut;
        else {
          let br = text.lastIndexOf('\n', hardEnd);
          if (br <= start) br = text.lastIndexOf(' ', hardEnd);
          end = br > start ? br + 1 : hardEnd;
        }
      }
      if (text.slice(start, end).trim()) spans.push({ start, end });
      if (end >= text.length) break;
      if (end - start === overlap) { stalled = true; break; }
      start = (end - start >= overlap) ? end - overlap : end;
    }
    return { spans, stalled };
  }

  it('same spans on 400 seeded ASCII documents (old-loop stall cases excluded; 232 compared)', () => {
    let state = 0x5eed;
    const rand = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 0x100000000);
    const words = ['# Heading', 'alpha', 'beta', 'gamma', 'Kumusta', 'po.', '\n', '\n\n', '- item'];
    let compared = 0;
    const failures: string[] = [];
    for (let iteration = 0; iteration < 400; iteration++) {
      let text = '';
      const n = 20 + Math.floor(rand() * 300);
      for (let i = 0; i < n; i++) text += words[Math.floor(rand() * words.length)] + (rand() < 0.7 ? ' ' : '');
      const size = 20 + Math.floor(rand() * 700);
      const overlap = Math.floor(rand() * size);
      const old = oldSpans(text, size, overlap, 500);
      if (old.stalled) continue;
      compared++;
      const now = chunkSpans(text, size, overlap, 500).spans;
      if (JSON.stringify(now) !== JSON.stringify(old.spans) && failures.length < 3) {
        failures.push(`iteration=${iteration} size=${size} overlap=${overlap}`);
      }
    }
    expect({ failures, enough: compared >= 200 }).toEqual({ failures: [], enough: true });
  });
});

describe('chunkSpans surrogate pinning', () => {
  it('an overlap start inside an emoji moves back to the whole emoji', () => {
    // [0,10) ends after the first 😀 (code units 8,9); nextStart = 9 is its low
    // surrogate, so the overlap begins at the high surrogate (8), not after it.
    const text = 'x'.repeat(8) + '😀'.repeat(10);
    const { spans } = chunkSpans(text, 10, 1, 500);
    expect(spans.slice(0, 2)).toEqual([{ start: 0, end: 10 }, { start: 8, end: 18 }]);
  });
});
