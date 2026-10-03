import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createArtifactQueue } from '../lib/artifact-queue';
import {
  buildArtifactRenderEvent,
  classifyArtifactRenderFailure,
  publicRenderMessage,
  renderApiFailureCode,
  reportArtifactRender,
} from '../lib/artifact-failure';

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

const diagram = { id: 'a', type: 'd2', title: 'Flow', placement: 'inline' as const, code: 'x -> y: secret diagram' };

describe('artifact render failure stages', () => {
  it('classifies an aborted client render as TIMEOUT', () => {
    expect(classifyArtifactRenderFailure({ errorName: 'AbortError' })).toBe('TIMEOUT');
  });

  it('classifies a failed fetch as NETWORK', () => {
    expect(classifyArtifactRenderFailure({ errorName: 'TypeError' })).toBe('NETWORK');
  });

  it('classifies a Kroki syntax response as SYNTAX', () => {
    expect(classifyArtifactRenderFailure({ httpStatus: 400, apiCode: 'RENDER_FAILED' })).toBe('SYNTAX');
  });

  it('classifies an unsupported type as VALIDATION rather than syntax', () => {
    expect(classifyArtifactRenderFailure({ httpStatus: 400, apiCode: 'UNSUPPORTED_ARTIFACT_TYPE' })).toBe('VALIDATION');
  });

  it('classifies an oversized artifact as SECURITY', () => {
    expect(classifyArtifactRenderFailure({ httpStatus: 413, apiCode: 'ARTIFACT_TOO_LARGE' })).toBe('SECURITY');
  });

  it('classifies our Kroki timeout code as TIMEOUT even on HTTP 502', () => {
    expect(classifyArtifactRenderFailure({ httpStatus: 502, apiCode: 'RENDER_TIMEOUT' })).toBe('TIMEOUT');
  });

  it('classifies a server renderer failure as RENDERER', () => {
    expect(classifyArtifactRenderFailure({ httpStatus: 502, apiCode: 'RENDER_FAILED' })).toBe('RENDERER');
    expect(classifyArtifactRenderFailure({ httpStatus: 500, apiCode: 'SERVER_ERROR' })).toBe('RENDERER');
  });

  it('leaves an unrecognized failure UNKNOWN', () => {
    expect(classifyArtifactRenderFailure({})).toBe('UNKNOWN');
  });

  it('publishes a stable render message and not the Kroki body', () => {
    expect(publicRenderMessage('RENDER_SYNTAX')).toBe('The diagram source could not be parsed.');
    expect(publicRenderMessage('RENDER_TIMEOUT')).toBe('The diagram renderer timed out.');
    expect(publicRenderMessage('RENDER_FAILED')).toBe('The diagram renderer failed.');
    expect(publicRenderMessage('OTHER')).toBe('The diagram renderer failed.');

    const route = source('src/pages/api/render-artifact.ts');
    const failure = route.slice(route.indexOf('const failureCode'));
    expect(failure).toContain('publicRenderMessage(failureCode)');
    expect(failure).not.toContain('result.error');
  });

  it('maps Kroki results onto stable API codes without changing the retry split', () => {
    expect(renderApiFailureCode({ status: 400, error: 'parse error near secret diagram' })).toBe('RENDER_SYNTAX');
    expect(renderApiFailureCode({ error: 'Kroki timeout: secret diagram' })).toBe('RENDER_TIMEOUT');
    expect(renderApiFailureCode({ status: 502, error: 'upstream down' })).toBe('RENDER_FAILED');
  });

  it('records stage, type, duration, and attempt without the diagram source', () => {
    const event = buildArtifactRenderEvent({
      stage: 'SYNTAX',
      artifactType: 'plantuml',
      durationMs: 40,
      attempt: 1,
      httpStatus: 400,
      apiCode: 'RENDER_FAILED',
      result: 'error',
      code: '@startuml\nsecret diagram\n@enduml',
      message: 'parse error near secret diagram',
    });

    expect(event).toEqual({
      event: 'artifact_render',
      stage: 'SYNTAX',
      artifactType: 'plantuml',
      durationMs: 40,
      attempt: 1,
      renderer: 'kroki',
      httpStatus: 400,
      apiCode: 'RENDER_FAILED',
      result: 'error',
    });
    expect(JSON.stringify(event)).not.toContain('secret diagram');
  });

  it('emits one structured line and nothing else', () => {
    const lines: string[] = [];
    reportArtifactRender(buildArtifactRenderEvent({
      stage: 'TIMEOUT',
      artifactType: 'graphviz',
      durationMs: 15000,
      attempt: 1,
      result: 'error',
      code: 'digraph G { secret diagram }',
    }), (line) => lines.push(line));

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).stage).toBe('TIMEOUT');
    expect(lines[0]).not.toContain('secret diagram');
  });

  it('stores the failure stage on the queue and clears it when the render succeeds', () => {
    const queue = createArtifactQueue();
    queue.push({ messageIdx: 1, artifact: diagram, ts: 1 });
    queue.replace(1, 'a', diagram, { status: 'error', error: 'bad', failureStage: 'SYNTAX' });

    expect(queue.entries[0].failureStage).toBe('SYNTAX');
    expect(queue.entries[0].error).toBe('bad');

    queue.replace(1, 'a', { ...diagram, type: 'svg', code: '<svg></svg>' }, { status: 'ready', error: null });

    expect(queue.entries[0].error).toBeUndefined();
    expect(queue.entries[0].failureStage).toBeUndefined();
    expect(queue.entries[0].status).toBe('ready');
  });

  it('uses the classifier on the Kroki client path and the API failure code on the server path', () => {
    expect(source('src/components/ChatIsland.svelte')).toContain('reportArtifactRender');
    expect(source('src/pages/api/render-artifact.ts')).toContain('renderApiFailureCode');
  });
});
