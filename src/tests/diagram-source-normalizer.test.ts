import { describe, expect, it } from 'vitest';
import { normalizeArtifactSource, normalizeMermaidSource, joinDanglingEdges } from '../lib/diagram-source-normalizer';
import { loadRenderer } from '../lib/renderer-loader';

const bpoDiagram = [
  'graph LR',
  'A[Customer Inquiry] -->|request received|> B[Initial Screening]',
  'B -->|eligible|> C[Data Collection]',
  'C -->|information gathered|> D[Verification Process]',
  'D -->|verified|> E[Quality Check]',
  'E -->|approved|> F[Resolution/Response]',
  'F -->|closed|> G[Follow-up/Feedback]',
  'subgraph BPO Process',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'end',
  'style BPO Process fill:#f9f,stroke:#333,stroke-width:4px',
].join('\n');

describe('diagram source normalization', () => {
  it('repairs common AI Mermaid flowchart syntax without changing the diagram intent', () => {
    const normalized = normalizeMermaidSource(bpoDiagram);

    expect(normalized).toContain('A[Customer Inquiry] -->|request received| B[Initial Screening]');
    expect(normalized).toContain('E -->|approved| F[Resolution/Response]');
    expect(normalized).toContain('subgraph BPO_Process [BPO Process]');
    expect(normalized).toContain('style BPO_Process fill:#f9f,stroke:#333,stroke-width:4px');
    expect(normalized).not.toContain('|>');
    expect(normalized).not.toContain('style BPO Process');
  });

  it('decodes escaped arrows and strips markdown fences for Mermaid artifacts', () => {
    const normalized = normalizeArtifactSource('mermaid', [
      '```mermaid',
      'graph TD',
      'A[Start] --&gt;|ready|&gt; B[Done]',
      '```',
    ].join('\n'));

    expect(normalized).toBe('graph TD\nA[Start] -->|ready| B[Done]');
  });

  it('joins edges a model split across two lines (the Kroki 400 "got NODE_STRING" bug)', () => {
    // Reproduces the user-reported failure: labeled edges wrapped onto two lines
    // so the target node starts a new line, which Kroki/mermaid reject.
    const split = [
      'graph TD',
      '    T[Tokenizer] -->|breaks|',
      '    InputText[Input Text]',
      '    AST -->|optimizes|',
      '    OptimizedAST[Optimized AST]',
    ].join('\n');

    const normalized = normalizeMermaidSource(split);

    expect(normalized).toContain('T[Tokenizer] -->|breaks| InputText[Input Text]');
    expect(normalized).toContain('AST -->|optimizes| OptimizedAST[Optimized AST]');
  });

  it('joinDanglingEdges leaves valid one-line and multi-node edges untouched', () => {
    const valid = [
      'graph LR',
      'A[Start] -->|go| B[End]',
      'A & B --> C',
      'C --> D & E',
    ].join('\n');
    expect(joinDanglingEdges(valid)).toBe(valid);
  });

  it('joinDanglingEdges never merges structural lines (subgraph/end/style)', () => {
    const src = [
      'graph TD',
      'A -->|x|',
      'B',
      'subgraph Group',
      'B --> C',
      'end',
      'style A fill:#fff',
    ].join('\n');
    const out = joinDanglingEdges(src);
    expect(out).toContain('A -->|x| B');
    // the `subgraph`, `end`, and `style` lines stay on their own lines
    expect(out).toContain('\nsubgraph Group');
    expect(out).toContain('\nend');
    expect(out).toContain('\nstyle A fill:#fff');
  });

  it('joinDanglingEdges does not merge frontmatter delimiters or dash-ending comments', () => {
    const frontmatter = ['---', 'title: My Diagram', '---', 'graph LR', 'A --> B'].join('\n');
    // The `---` fences must not swallow the `title:`/`graph` lines.
    expect(joinDanglingEdges(frontmatter)).toBe(frontmatter);

    const withComment = ['graph LR', '%% a comment ---', 'A --> B'].join('\n');
    expect(joinDanglingEdges(withComment)).toBe(withComment);

    // A node label ending in dashes is not a dangling edge.
    const dashLabel = ['graph LR', 'A[Section ---]', 'B --> C'].join('\n');
    expect(joinDanglingEdges(dashLabel)).toBe(dashLabel);
  });

  it('does not require optional browser CDN renderers before server-rendered diagram fallbacks', async () => {
    await expect(loadRenderer('mermaid')).resolves.toBeUndefined();
    await expect(loadRenderer('d2')).resolves.toBeUndefined();
    await expect(loadRenderer('graphviz')).resolves.toBeUndefined();
    await expect(loadRenderer('vega')).resolves.toBeUndefined();
    await expect(loadRenderer('flowchart')).resolves.toBeUndefined();
  });

  it('safely auto-quotes unquoted parentheses and braces in node labels without breaking multi-node lines', () => {
    const input = [
      'flowchart TD',
      'Client[Web Client (React)] --> Gateway[API Gateway:8080]',
      'Gateway --> Auth[Auth Service (OAuth2)]',
      'Auth --> DB[Database {Postgres}]',
      'DB --> Cache[Cache Service / Redis]',
    ].join('\n');

    const normalized = normalizeMermaidSource(input);

    expect(normalized).toContain('Client["Web Client (React)"] --> Gateway[API Gateway:8080]');
    expect(normalized).toContain('Gateway --> Auth["Auth Service (OAuth2)"]');
    expect(normalized).toContain('Auth --> DB["Database {Postgres}"]');
    expect(normalized).toContain('DB --> Cache[Cache Service / Redis]');
  });

  it('repairs bare multi-word node IDs and strips trailing prose in Mermaid diagrams', () => {
    const input = [
      'graph LR',
      'Client -->|Contracts| Service Provider',
      'Service Provider -->|Uses| Technology Platform',
      'Service Provider -->|Manages| Process Owner',
      'Client -->|Receives| Service Provider Output',
      'Technology Platform -->|Supports| Process Owner',
      'Process Owner -->|Delivers| Service Provider Output',
      '...',
      'This diagram illustrates the relationships between the key components of the BPO architecture, highlighting the interactions and dependencies between them.',
    ].join('\n');

    const normalized = normalizeMermaidSource(input);

    expect(normalized).not.toContain('This diagram illustrates');
    expect(normalized).not.toContain('...');
    expect(normalized).toContain('Client -->|Contracts| Service_Provider["Service Provider"]');
    expect(normalized).toContain('Service_Provider["Service Provider"] -->|Uses| Technology_Platform["Technology Platform"]');
    expect(normalized).toContain('Service_Provider["Service Provider"] -->|Manages| Process_Owner["Process Owner"]');
    expect(normalized).toContain('Client -->|Receives| Service_Provider_Output["Service Provider Output"]');
    expect(normalized).toContain('Technology_Platform["Technology Platform"] -->|Supports| Process_Owner["Process Owner"]');
    expect(normalized).toContain('Process_Owner["Process Owner"] -->|Delivers| Service_Provider_Output["Service Provider Output"]');
  });
});

