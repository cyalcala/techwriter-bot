import { describe, expect, it, vi } from 'vitest';
import { detectAllArtifacts } from '../lib/artifact-detector';
import { createArtifactQueue, type ArtifactEntry } from '../lib/artifact-queue';
import { extractArtifactTitle, generateArtifactId } from '../lib/artifact-lifecycle';
import { ArtifactStreamParser, type Artifact, type ArtifactType } from '../lib/stream-parser';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const taggedCases: Array<{ type: ArtifactType; code: string }> = [
  { type: 'code', code: 'const answer = 42;' },
  { type: 'html', code: '<section><h1>Hello</h1></section>' },
  { type: 'svg', code: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>' },
  { type: 'mermaid', code: 'graph TD\nA-->B' },
  { type: 'react', code: 'function App(){ return <main>Hello</main>; }' },
  { type: 'katex', code: 'x_i^2 + y_i^2 = z_i^2' },
  { type: 'markmap', code: '# Root\n## Branch\n- Leaf' },
  { type: 'd2', code: 'alpha -> beta\nbeta -> gamma' },
  {
    type: 'vega',
    code: '{"$schema":"https://vega.github.io/schema/vega-lite/v5.json","data":{"values":[{"a":"A","b":1}]},"mark":"bar","encoding":{"x":{"field":"a"},"y":{"field":"b","type":"quantitative"}}}',
  },
  { type: 'graphviz', code: 'digraph G { A -> B }' },
  { type: 'plantuml', code: '@startuml\nAlice -> Bob: Hello\n@enduml' },
  { type: 'flowchart', code: 'st=>start: Start\nop=>operation: Work\nst->op' },
];

describe('artifact detection', () => {
  it('recognizes every supported tagged artifact type', () => {
    const text = taggedCases.map(({ type, code }) => `<artifact type="${type}" title="${type}">${code}</artifact>`).join('\n');

    const result = detectAllArtifacts(text, []);

    expect(result.artifacts.map((artifact) => artifact.type)).toEqual(taggedCases.map(({ type }) => type));
    expect(result.cleanText).toBe('');
  });

  it('detects multiple fenced artifacts without skipping after cleanup', () => {
    const text = [
      'Here are two diagrams:',
      '```mermaid',
      'graph TD',
      'A-->B',
      '```',
      '```d2',
      'alpha -> beta',
      'beta -> gamma',
      '```',
    ].join('\n');

    const result = detectAllArtifacts(text, []);

    expect(result.artifacts.map((artifact) => artifact.type)).toEqual(['mermaid', 'd2']);
    expect(result.cleanText).toBe('Here are two diagrams:');
  });

  it('normalizes Mermaid fenced artifacts found after streaming', () => {
    const text = [
      '```mermaid',
      'graph TD',
      'A[Start] --&gt;|ready|&gt; B[Done]',
      '```',
    ].join('\n');

    const result = detectAllArtifacts(text, []);

    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0].code).toBe('graph TD\nA[Start] -->|ready| B[Done]');
  });

  it('does not classify ordinary json fences as Vega charts', () => {
    const result = detectAllArtifacts('```json\n{"ok":true}\n```', []);

    expect(result.artifacts).toEqual([]);
    expect(result.cleanText).toContain('```json');
  });

  it('detects the same typo and alias tags the stream parser accepts', () => {
    const text = 'Intro <xrtifact type="mmd" title="Flow">graph TD\nA-->B</xrtifact> outro';
    const result = detectAllArtifacts(text, []);

    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0]).toMatchObject({ type: 'mermaid', title: 'Flow', code: 'graph TD\nA-->B' });
    expect(result.cleanText).toBe('Intro  outro');
  });

  it('keeps a nested artifact tag inside the outer diagram instead of closing at the first tag', () => {
    const text = 'Start <artifact type="mermaid">graph TD\nA-->B\n<artifact type="code">const nested = true;</artifact>\nB-->C</artifact> End';
    const result = detectAllArtifacts(text, []);

    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0]).toMatchObject({ type: 'mermaid' });
    expect(result.artifacts[0].code).toContain('<artifact type="code">const nested = true;</artifact>');
    expect(result.artifacts[0].code).toContain('B-->C');
    expect(result.cleanText).toBe('Start  End');
  });

  it('detects two tagged artifacts in sequence', () => {
    const text = 'A <artifact type="mermaid" title="Flow">graph TD\nA-->B</artifact> B <artifact type="code" title="Snippet">const n = 1;</artifact> C';
    const result = detectAllArtifacts(text, []);

    expect(result.artifacts).toHaveLength(2);
    expect(result.artifacts[0]).toMatchObject({ type: 'mermaid', title: 'Flow', code: 'graph TD\nA-->B' });
    expect(result.artifacts[1]).toMatchObject({ type: 'code', title: 'Snippet', code: 'const n = 1;' });
    expect(result.cleanText).toBe('A  B  C');
  });

  it('promotes a short fenced mermaid diagram that is under the old 50-character guard', () => {
    const text = '```mermaid\ngraph TD\nA-->B\n```';

    expect(text.length).toBeLessThan(50);
    const result = detectAllArtifacts(text, []);

    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0]).toMatchObject({ type: 'mermaid', code: 'graph TD\nA-->B' });
    expect(result.cleanText).toBe('');
  });

  it('leaves a plain json code block inline even in a long message (past the length guard)', () => {
    const text = [
      'Here is the API response shape you asked about for the user endpoint:',
      '```json',
      '{"id": 42, "name": "Ada", "roles": ["admin", "editor"], "active": true}',
      '```',
      'Let me know if you need the error cases too.',
    ].join('\n');

    const result = detectAllArtifacts(text, []);

    expect(result.artifacts).toEqual([]);
    expect(result.cleanText).toContain('```json');
    expect(result.cleanText).toContain('"name": "Ada"');
  });

  it('still promotes a json fence that is actually a Vega-Lite spec to a chart', () => {
    const text = [
      'Here is the chart spec:',
      '```json',
      '{"$schema":"https://vega.github.io/schema/vega-lite/v5.json","data":{"values":[{"a":"A","b":1}]},"mark":"bar","encoding":{"x":{"field":"a"},"y":{"field":"b","type":"quantitative"}}}',
      '```',
    ].join('\n');

    const result = detectAllArtifacts(text, []);

    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0].type).toBe('vega');
  });

  it('degrades legacy webcontainer artifacts to inert code', () => {
    const result = detectAllArtifacts(
      '<artifact type="webcontainer" title="Old app">{"files":{"package.json":{"contents":"{}"}}}</artifact>',
      [],
    );

    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0]).toMatchObject({ type: 'code', title: 'Old app' });
  });
});

describe('artifact stream parser', () => {
  function feedUtf8ByteChunks(parser: ArtifactStreamParser, value: string) {
    const decoder = new TextDecoder();
    for (const byte of new TextEncoder().encode(value)) {
      const chunk = decoder.decode(Uint8Array.of(byte), { stream: true });
      if (chunk) parser.feed(chunk);
    }
    const finalChunk = decoder.decode();
    if (finalChunk) parser.feed(finalChunk);
  }

  it('parses artifact tags split across token boundaries without leaking markup', () => {
    const artifacts: Artifact[] = [];
    const text: string[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), (chunk) => text.push(chunk));

    parser.feed('Intro <arti');
    parser.feed('fact type="code" title="Demo">```ts\nconst value = 1;\n```</artifact> outro');
    parser.flush();

    expect(text.join('')).toBe('Intro  outro');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({
      type: 'code',
      title: 'Demo',
      language: 'ts',
      code: 'const value = 1;',
    });
  });

  it('feedChunk emits main text once', () => {
    const text: string[] = [];
    const parser = new ArtifactStreamParser(() => {}, (chunk) => text.push(chunk));

    parser.feedChunk('plain text', (chunk) => text.push(chunk));

    expect(text).toEqual(['plain text']);
  });

  it('streams legacy webcontainer output as inert code', () => {
    const artifacts: Artifact[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), () => {});

    parser.feed('<artifact type="webcontainer" title="Old app">{"files":{"index.html":"hello"}}</artifact>');

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({ type: 'code', title: 'Old app' });
  });

  it('parses tolerant artifact open tags split across token boundaries', () => {
    const artifacts: Artifact[] = [];
    const text: string[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), (chunk) => text.push(chunk));

    parser.feed('Intro <xr');
    parser.feed('tifact type="mermaid" title="Flow">graph TD\nA-->B</xrtifact> outro');
    parser.flush();

    expect(text.join('')).toBe('Intro  outro');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({
      type: 'mermaid',
      title: 'Flow',
      code: 'graph TD\nA-->B',
    });
  });

  it('normalizes common AI Mermaid mistakes before queueing streamed artifacts', () => {
    const artifacts: Artifact[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), () => {});

    parser.feed([
      '<artifact type="mermaid" title="BPO Flow">',
      'graph LR',
      'A[Customer Inquiry] -->|request received|> B[Initial Screening]',
      'subgraph BPO Process',
      'B',
      'end',
      'style BPO Process fill:#f9f,stroke:#333,stroke-width:4px',
      '</artifact>',
    ].join('\n'));
    parser.flush();

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0].code).toContain('A[Customer Inquiry] -->|request received| B[Initial Screening]');
    expect(artifacts[0].code).toContain('subgraph BPO_Process [BPO Process]');
    expect(artifacts[0].code).toContain('style BPO_Process fill:#f9f,stroke:#333,stroke-width:4px');
  });

  it('closes artifact bodies when the close tag is split across token boundaries', () => {
    const artifacts: Artifact[] = [];
    const text: string[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), (chunk) => text.push(chunk));

    parser.feed('Intro <artifact type="code" title="Demo">const value = 1;</arti');
    parser.feed('fact> outro');
    parser.flush();

    expect(text.join('')).toBe('Intro  outro');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({
      type: 'code',
      title: 'Demo',
      code: 'const value = 1;',
    });
  });

  it('preserves UTF-8 artifact content while tags arrive as byte-sized chunks', () => {
    const artifacts: Artifact[] = [];
    const text: string[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), (chunk) => text.push(chunk));

    feedUtf8ByteChunks(
      parser,
      'Intro <artifact type="code" title="Resume">Résumé ✓\nnaive cafe</artifact> outro',
    );
    parser.flush();

    expect(text.join('')).toBe('Intro  outro');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({
      type: 'code',
      title: 'Resume',
      code: 'Résumé ✓\nnaive cafe',
    });
  });

  it('preserves unfinished tag-like artifact content on flush', () => {
    const artifacts: Artifact[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), () => {});

    parser.feed('<artifact type="html" title="Draft"><div');
    parser.flush();

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({
      type: 'html',
      title: 'Draft',
      code: '<div',
    });
  });

  it('accepts case-varied artifact close tags without swallowing trailing text', () => {
    const artifacts: Artifact[] = [];
    const text: string[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), (chunk) => text.push(chunk));

    parser.feed('Intro <artifact type="mermaid" title="Flow">graph TD\nA-->B</Artifact> outro');
    parser.flush();

    expect(text.join('')).toBe('Intro  outro');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({
      type: 'mermaid',
      title: 'Flow',
      code: 'graph TD\nA-->B',
    });
  });

  it('accepts typo-style artifact open and close tags without leaking markup', () => {
    const artifacts: Artifact[] = [];
    const text: string[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), (chunk) => text.push(chunk));

    parser.feed('Intro <xrtifact type="mermaid" title="Flow">graph TD\nA-->B</xrtifact> outro');
    parser.flush();

    expect(text.join('')).toBe('Intro  outro');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({
      type: 'mermaid',
      title: 'Flow',
      code: 'graph TD\nA-->B',
    });
  });

  it('keeps nested artifact tags inside the outer artifact body', () => {
    const artifacts: Artifact[] = [];
    const text: string[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), (chunk) => text.push(chunk));

    parser.feed('Start <artifact type="mermaid">graph TD\nA-->B\n<artifact type="code">const nested = true;</artifact>\nB-->C</artifact> End');
    parser.flush();

    expect(text.join('')).toBe('Start  End');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({ type: 'mermaid' });
    expect(artifacts[0].code).toContain('<artifact type="code">const nested = true;</artifact>');
    expect(artifacts[0].code).toContain('B-->C');
  });

  it('classifies streamed type aliases through the canonical artifact contract', () => {
    const cases = [
      { raw: 'mmd', body: 'graph TD\nA-->B', type: 'mermaid' },
      { raw: 'dot', body: 'digraph G { A -> B }', type: 'graphviz' },
      { raw: 'puml', body: '@startuml\nAlice -> Bob: Hello\n@enduml', type: 'plantuml' },
      { raw: 'slides', body: '{"title":"Q3","slides":[{"title":"Intro"}]}', type: 'deck' },
      { raw: 'vega-lite', body: '{"mark":"bar","encoding":{"x":{"field":"a"}}}', type: 'vega' },
      { raw: 'json', body: '{"mark":"bar","encoding":{"x":{"field":"a"}}}', type: 'vega' },
    ];

    for (const sample of cases) {
      const artifacts: Artifact[] = [];
      const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), () => {});
      parser.feed(`<artifact type="${sample.raw}" title="Alias">${sample.body}</artifact>`);
      parser.flush();

      expect(artifacts, sample.raw).toHaveLength(1);
      expect(artifacts[0].type, sample.raw).toBe(sample.type);
      expect(artifacts[0].title, sample.raw).toBe('Alias');
    }
  });

  it('repairs Mermaid syntax when the streamed tag uses the mmd alias', () => {
    const artifacts: Artifact[] = [];
    const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), () => {});

    parser.feed('<artifact type="mmd" title="Flow">graph TD\nA[Start (now)] --> B</artifact>');
    parser.flush();

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0].type).toBe('mermaid');
    expect(artifacts[0].title).toBe('Flow');
    expect(artifacts[0].code).toContain('A["Start (now)"]');
  });

  it('keeps text and artifact payload stable across stream partitions', () => {
    const source = 'Intro <artifact type="mermaid" title="Flow">graph TD\nA-->B</artifact> outro';
    const collect = (parts: string[]) => {
      const artifacts: Artifact[] = [];
      const text: string[] = [];
      const parser = new ArtifactStreamParser((artifact) => artifacts.push(artifact), (chunk) => text.push(chunk));
      for (const part of parts) parser.feed(part);
      parser.flush();
      return {
        text: text.join(''),
        artifacts: artifacts.map((artifact) => ({ type: artifact.type, title: artifact.title, code: artifact.code })),
      };
    };

    const whole = collect([source]);
    for (let cut = 0; cut <= source.length; cut++) {
      expect(collect([source.slice(0, cut), source.slice(cut)])).toEqual(whole);
      const mid = Math.min(source.length, cut + 5);
      expect(collect([source.slice(0, cut), source.slice(cut, mid), source.slice(mid)])).toEqual(whole);
    }
  });
});

describe('artifact lifecycle and queue', () => {
  it('normalizes standalone URL artifact types before rendering', () => {
    const standalone = readFileSync(join(process.cwd(), 'src', 'components', 'ArtifactStandalone.svelte'), 'utf8');

    expect(standalone).toContain("normalizeArtifactType(type, code) || 'code'");
    expect(standalone).toContain('normalizeArtifactSource(artifactType, code)');
  });

  it('loads app styles on standalone artifact routes', () => {
    const route = readFileSync(join(process.cwd(), 'src', 'pages', 'artifact', '[id].astro'), 'utf8');

    expect(route).toContain("import '../../styles/global.css'");
  });

  it('re-renders previews after returning from the code tab', () => {
    const panel = readFileSync(join(process.cwd(), 'src', 'components', 'ArtifactPanel.svelte'), 'utf8');

    expect(panel).toContain('function showPreviewTab()');
    expect(panel).toContain("activeTab !== 'preview'");
    expect(panel).toContain('renderNonce += 1');
    expect(panel).toContain('onclick={showPreviewTab}');
  });

  it('prevents rendered diagram SVGs from shrinking inside mobile flex containers', () => {
    const panel = readFileSync(join(process.cwd(), 'src', 'components', 'ArtifactPanel.svelte'), 'utf8');

    expect(panel).toContain(':global(.artifact-server-svg svg)');
    expect(panel).toContain('flex: 0 0 auto;');
    expect(panel).toContain('max-width: none;');
  });

  it('uses the full artifact body when generating stable ids', () => {
    const base = 'x'.repeat(220);

    expect(generateArtifactId('code', base + 'a')).not.toBe(generateArtifactId('code', base + 'b'));
    expect(generateArtifactId('code', base + 'a')).toBe(generateArtifactId('code', base + 'a'));
  });

  it('extracts D2 title values without the title prefix', () => {
    expect(extractArtifactTitle('title: Checkout Flow\nuser -> app', 'd2')).toBe('Checkout Flow');
  });

  it('preserves queue metadata when replacing a rendered artifact', () => {
    const queue = createArtifactQueue();
    const artifact: Artifact = {
      id: 'mermaid-1',
      type: 'mermaid',
      title: 'Flow',
      placement: 'inline',
      code: 'graph TD\nA-->B',
    };

    queue.push({ messageIdx: 2, artifact, ts: 123, status: 'generating' });
    queue.replace(2, 'mermaid-1', { ...artifact, type: 'svg', code: '<svg></svg>' }, { status: 'ready' });

    expect(queue.entries).toEqual([
      {
        messageIdx: 2,
        ts: 123,
        status: 'ready',
        artifact: { ...artifact, type: 'svg', code: '<svg></svg>' },
      },
    ]);
  });

  it('debounces artifact queue subscribers by 50 ms', () => {
    vi.useFakeTimers();
    try {
      const queue = createArtifactQueue();
      const calls: ArtifactEntry[][] = [];
      const unsubscribe = queue.subscribeDebounced((entries) => calls.push(entries), 50);
      const first: Artifact = {
        id: 'mermaid-1',
        type: 'mermaid',
        title: 'Flow',
        placement: 'inline',
        code: 'graph TD\nA-->B',
      };
      const second: Artifact = {
        ...first,
        id: 'mermaid-2',
        code: 'graph TD\nB-->C',
      };

      queue.push({ messageIdx: 1, artifact: first, ts: 100 });
      vi.advanceTimersByTime(25);
      queue.push({ messageIdx: 1, artifact: second, ts: 101 });
      vi.advanceTimersByTime(49);

      expect(calls).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(calls).toHaveLength(2);
      expect(calls[1].map((entry) => entry.artifact.id)).toEqual(['mermaid-1', 'mermaid-2']);
      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });
});
