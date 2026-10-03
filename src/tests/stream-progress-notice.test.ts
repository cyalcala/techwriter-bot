import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyStreamProgressNotice } from '../lib/stream-progress-notice';

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

describe('applyStreamProgressNotice', () => {
  it('appends a slow-stream notice without dropping tokens already on screen', () => {
    const live = 'Answer so far. The important tail.';

    expect(applyStreamProgressNotice(live, '*Still thinking...*')).toBe(
      'Answer so far. The important tail.\n\n*Still thinking...*',
    );
  });

  it('replaces the earlier notice and keeps tokens that arrived after it', () => {
    const live = 'Answer so far. The important tail.\n\n*Still thinking...*\nMore tokens.';

    const updated = applyStreamProgressNotice(
      live,
      '*Taking longer than usual. Trying backup provider...*',
      '*Still thinking...*',
    );

    expect(updated).toContain('The important tail.');
    expect(updated).toContain('More tokens.');
    expect(updated).not.toContain('*Still thinking...*');
    expect(updated).toContain('*Taking longer than usual. Trying backup provider...*');
  });
});

describe('chat stream progress notices', () => {
  it('updates the live message instead of rewinding to the checkpoint', () => {
    const island = source('src/components/ChatIsland.svelte');
    const start = island.indexOf('async function doSend(');
    const body = island.slice(start);

    expect(body).toContain("applyStreamProgressNotice(messages[msgIdx].content, '*Still thinking...*')");
    expect(body).toContain("applyStreamProgressNotice(messages[msgIdx].content, '*Taking longer than usual. Trying backup provider...*', '*Still thinking...*')");
    expect(body).not.toContain("(checkpointContent || messages[msgIdx].content) + '\\n\\n*Still thinking...*'");
    expect(body).not.toContain("(checkpointContent || messages[msgIdx].content).replace('*Still thinking...*'");
    expect(body).toContain("applyStreamProgressNotice(messages[msgIdx].content || checkpointContent, '*[Connection interrupted. Send again to continue.]*')");
    expect(body).not.toContain("checkpointContent + '\\n\\n*[Connection interrupted. Send again to continue.]*'");
    expect(body).not.toContain('(checkpointContent || messages[msgIdx].content) + `\\n\\n${STREAM_SLOW_SWITCH_MESSAGE}`');
    expect(body).toContain('applyStreamProgressNotice(messages[msgIdx].content, STREAM_SLOW_SWITCH_MESSAGE)');
    expect(body).toContain('safeAbort()');
  });
});
