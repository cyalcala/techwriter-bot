import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARTIFACT_KIND_SPELLINGS,
  canonicalArtifactKind,
  run,
  step,
  type ArtifactAction,
  type ArtifactState,
  type TagEvent,
} from '../lib/verified/artifact';
import { normalizeArtifactType } from '../lib/artifact-types';
import { ArtifactStreamParser, type Artifact } from '../lib/stream-parser';

interface ArtifactVectors {
  step: Array<{
    state: ArtifactState;
    event: TagEvent;
    next: ArtifactState;
    action: ArtifactAction;
  }>;
  runs: Array<{
    events: TagEvent[];
    final: ArtifactState;
    emitted: number;
  }>;
  kinds: Array<{ spelling: string; canonical: string }>;
  streams: Array<{
    input: string;
    mainText: string;
    artifacts: Array<{ type: string; complete: boolean }>;
  }>;
}

const vectors: ArtifactVectors = JSON.parse(
  readFileSync(join(process.cwd(), 'src/lib/verified/fixtures/artifact-vectors.json'), 'utf8'),
) as ArtifactVectors;

function collectArtifacts(parts: string[]): { text: string; artifacts: Artifact[] } {
  const artifacts: Artifact[] = [];
  const text: string[] = [];
  const parser = new ArtifactStreamParser(
    (artifact) => artifacts.push(artifact),
    (chunk) => text.push(chunk),
  );
  for (const part of parts) parser.feed(part);
  parser.flush();
  return { text: text.join(''), artifacts };
}

function oneCharChunks(value: string): string[] {
  return value.split('');
}

function fixedChunks(value: string, size: number): string[] {
  const parts: string[] = [];
  for (let i = 0; i < value.length; i += size) parts.push(value.slice(i, i + size));
  return parts;
}

// Three fixed cut points at the quarter marks (empty pieces are harmless).
function threeCuts(value: string): string[] {
  const cuts = [
    Math.floor(value.length / 4),
    Math.floor(value.length / 2),
    Math.floor((3 * value.length) / 4),
  ];
  const parts: string[] = [];
  let previous = 0;
  for (const cut of cuts) {
    parts.push(value.slice(previous, cut));
    previous = cut;
  }
  parts.push(value.slice(previous));
  return parts;
}

describe('TS artifact port matches the generated Rust vectors', () => {
  it('loads every table with the expected number of rows', () => {
    expect(vectors.step).toHaveLength(20);
    expect(vectors.runs).toHaveLength(300);
    expect(vectors.kinds).toHaveLength(34);
    expect(vectors.streams).toHaveLength(14);
  });

  it('step table (20 rows)', () => {
    for (const row of vectors.step) {
      const [next, action] = step(row.state, row.event);
      expect(next, JSON.stringify(row)).toEqual(row.next);
      expect(action, JSON.stringify(row)).toBe(row.action);
    }
  });

  it('runs table (300 rows)', () => {
    for (const row of vectors.runs) {
      expect(run(row.events), JSON.stringify(row)).toEqual({
        final: row.final,
        emitted: row.emitted,
      });
    }
  });

  it('kinds table (34 rows) and case-insensitive canonical lookup', () => {
    expect(Object.keys(ARTIFACT_KIND_SPELLINGS)).toHaveLength(34);
    for (const row of vectors.kinds) {
      expect(ARTIFACT_KIND_SPELLINGS[row.spelling], row.spelling).toBe(row.canonical);
      expect(canonicalArtifactKind(row.spelling), row.spelling).toBe(row.canonical);
      expect(canonicalArtifactKind(row.spelling.toUpperCase()), row.spelling).toBe(row.canonical);
    }
    expect(canonicalArtifactKind('not-a-kind')).toBeNull();
  });

  it('depth saturates at Number.MAX_SAFE_INTEGER instead of overflowing', () => {
    const [next, action] = step({ kind: 'body', depth: Number.MAX_SAFE_INTEGER }, 'open');
    expect(next).toEqual({ kind: 'body', depth: Number.MAX_SAFE_INTEGER });
    expect(action).toBe('continue');
  });
});

describe('artifact-types.ts agrees with the verified spelling table', () => {
  it('normalizeArtifactType maps all 34 spellings to the same canonical kind', () => {
    // Verified, not a divergence: TYPE_ALIASES in artifact-types.ts covers the
    // same 34 spellings as SPELLINGS + kind_of_spelling, so no local change is
    // needed here. If this ever fails, document the gap instead of editing
    // artifact-types.ts to fit the kernel.
    for (const row of vectors.kinds) {
      expect(normalizeArtifactType(row.spelling, ''), row.spelling).toBe(row.canonical);
    }
  });
});

describe('ArtifactStreamParser matches the generated Rust streams', () => {
  it('streams table (14 rows) is split-invariant', () => {
    const SPECIAL_CASE = '<ARTIFACT TYPE="HTML">caps</ARTIFACT>z';
    for (const row of vectors.streams) {
      const strategies: Array<{ name: string; parts: string[] }> = [
        { name: 'whole', parts: [row.input] },
        { name: '1-char', parts: oneCharChunks(row.input) },
        { name: '7-char', parts: fixedChunks(row.input, 7) },
        { name: '3-cut', parts: threeCuts(row.input) },
      ];
      for (const strategy of strategies) {
        const out = collectArtifacts(strategy.parts);
        if (row.input === SPECIAL_CASE) {
          // KNOWN STRING-LAYER DIFFERENCE (not in the proved kernel): the Rust
          // header parser is case-sensitive on the attribute name, so this is
          // plain text there. TS ARTIFACT_OPEN_RE is case-insensitive and opens
          // an artifact. Keep TS behaviour: one artifact and main text "z".
          expect(
            { text: out.text, count: out.artifacts.length },
            `${strategy.name} special case`,
          ).toEqual({ text: 'z', count: 1 });
        } else {
          expect(
            { text: out.text, count: out.artifacts.length },
            `${strategy.name}: ${row.input.slice(0, 48)}`,
          ).toEqual({ text: row.mainText, count: row.artifacts.length });
        }
      }
    }
  });

  it('never emits an artifact twice across splits', () => {
    const input = '<artifact type="html">a</artifact>mid<artifact type="svg"><svg/></artifact>';
    for (let cut = 0; cut <= input.length; cut += 2) {
      const out = collectArtifacts([input.slice(0, cut), input.slice(cut)]);
      expect(out.artifacts.map((artifact) => artifact.type), `cut ${cut}`).toEqual(['html', 'svg']);
    }
  });

  it('flush() after a completed artifact emits nothing extra', () => {
    const artifacts: Artifact[] = [];
    const text: string[] = [];
    const parser = new ArtifactStreamParser(
      (artifact) => artifacts.push(artifact),
      (chunk) => text.push(chunk),
    );
    parser.feed('<artifact type="code">x</artifact>');
    expect(artifacts).toHaveLength(1);
    parser.flush();
    expect(artifacts).toHaveLength(1);
    expect(text.join('')).toBe('');
  });

  it('reset() mid-artifact cancels it and emits only the new artifacts', () => {
    const artifacts: Artifact[] = [];
    const text: string[] = [];
    const parser = new ArtifactStreamParser(
      (artifact) => artifacts.push(artifact),
      (chunk) => text.push(chunk),
    );
    parser.feed('<artifact type="html">old unfinished');
    parser.reset();
    parser.feed('fresh <artifact type="code">new</artifact> done');
    parser.flush();

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({ type: 'code', code: 'new' });
    expect(text.join('')).toBe('fresh  done');
  });
});

describe('ArtifactStreamParser TS-only stress cases', () => {
  it('parses 60-level nesting and a 4000-line Unicode body in under 1 s', () => {
    const started = Date.now();

    const nested = `${'<artifact type="code">'.repeat(60)}x${'</artifact>'.repeat(60)}`;
    const nestedOut = collectArtifacts([nested]);

    const lines = Array.from(
      { length: 4000 },
      (_, i) => `${i}: Kamusta 😀 ñ Tagalog 日本語 — 你好`,
    );
    const bodyOut = collectArtifacts([`<artifact type="html">${lines.join('\n')}</artifact>`]);

    const elapsed = Date.now() - started;
    expect(nestedOut.artifacts).toHaveLength(1);
    expect(bodyOut.artifacts).toHaveLength(1);
    expect(bodyOut.artifacts[0].code).toContain('Kamusta 😀 ñ Tagalog');
    expect(elapsed).toBeLessThan(1000);
  });
});
