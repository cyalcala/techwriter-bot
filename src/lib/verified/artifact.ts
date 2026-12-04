// Faithful TypeScript port of the proved Rust `<artifact>` tag state machine
// in crates/tw-verified-core/src/artifact.rs (TW-MATH-01..03).
//
// The web layer does the string work (finding tags, parsing headers) and hands
// these pure functions the classified event. The nesting decision itself is
// kept here, line for line with the proved Rust control flow. JavaScript numbers
// are only exact below 2^53, so the body depth saturates at
// Number.MAX_SAFE_INTEGER instead of Rust's usize::MAX.

/** Classification of one `<...>` tag seen by the scanner. */
export type TagEvent = 'other' | 'open' | 'open-self-closing' | 'close';

/** Parser state. */
export type ArtifactState = { kind: 'normal' } | { kind: 'body'; depth: number };

/** What the scanner should do after a step. */
export type ArtifactAction = 'continue' | 'begin' | 'emit';

/**
 * One transition. Total: every (state, event) pair has exactly one result and
 * the depth counter can neither underflow nor overflow.
 */
export function step(
  state: ArtifactState,
  ev: TagEvent,
): [ArtifactState, ArtifactAction] {
  if (state.kind === 'normal') {
    switch (ev) {
      case 'open':
      case 'open-self-closing':
        return [{ kind: 'body', depth: 0 }, 'begin'];
      case 'close':
      case 'other':
        return [{ kind: 'normal' }, 'continue'];
      default:
        // Unreachable for typed callers; stay put if a bad value slips in.
        return [{ kind: 'normal' }, 'continue'];
    }
  }

  switch (ev) {
    case 'open':
      if (state.depth === Number.MAX_SAFE_INTEGER) {
        return [state, 'continue'];
      }
      return [{ kind: 'body', depth: state.depth + 1 }, 'continue'];
    case 'open-self-closing':
      return [state, 'continue'];
    case 'close':
      if (state.depth === 0) {
        return [{ kind: 'normal' }, 'emit'];
      }
      return [{ kind: 'body', depth: state.depth - 1 }, 'continue'];
    case 'other':
      return [state, 'continue'];
    default:
      // Unreachable for typed callers; stay put if a bad value slips in.
      return [state, 'continue'];
  }
}

/**
 * Run a whole event stream; returns the final state and how many artifacts were
 * emitted.
 */
export function run(events: TagEvent[]): { final: ArtifactState; emitted: number } {
  let state: ArtifactState = { kind: 'normal' };
  let emitted = 0;
  for (const ev of events) {
    const [next, action] = step(state, ev);
    state = next;
    if (action === 'emit' && emitted < Number.MAX_SAFE_INTEGER) {
      emitted += 1;
    }
  }
  return { final: state, emitted };
}

// ---------------------------------------------------------------------------
// Canonical artifact kinds
// ---------------------------------------------------------------------------

/**
 * Spelling -> canonical kind. Mirrors the proved `SPELLINGS` table plus
 * `kind_of_spelling` in crates/tw-verified-core/src/artifact.rs: 15 canonical
 * names (ids 0..15) and 19 aliases (ids 15..34).
 */
export const ARTIFACT_KIND_SPELLINGS: Record<string, string> = {
  code: 'code',
  html: 'html',
  svg: 'svg',
  mermaid: 'mermaid',
  react: 'react',
  katex: 'katex',
  markmap: 'markmap',
  d2: 'd2',
  vega: 'vega',
  graphviz: 'graphviz',
  plantuml: 'plantuml',
  flowchart: 'flowchart',
  deck: 'deck',
  document: 'document',
  archify: 'archify',
  text: 'code',
  txt: 'code',
  htm: 'html',
  mmd: 'mermaid',
  jsx: 'react',
  tsx: 'react',
  latex: 'katex',
  tex: 'katex',
  markdown: 'markmap',
  md: 'markmap',
  'vega-lite': 'vega',
  vegalite: 'vega',
  dot: 'graphviz',
  puml: 'plantuml',
  slides: 'deck',
  slidedeck: 'deck',
  presentation: 'deck',
  doc: 'document',
  report: 'document',
};

/** Canonical kind for a (case-insensitive) type spelling, or null if unknown. */
export function canonicalArtifactKind(s: string): string | null {
  const key = s.toLowerCase();
  return Object.prototype.hasOwnProperty.call(ARTIFACT_KIND_SPELLINGS, key)
    ? ARTIFACT_KIND_SPELLINGS[key]
    : null;
}
