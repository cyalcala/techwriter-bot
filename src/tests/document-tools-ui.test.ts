import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

describe('document review tool UI boundary', () => {
  it('keeps uploaded source and findings in active component state only', () => {
    const island = source('src/components/ChatIsland.svelte');
    const rag = source('src/lib/rag-client.ts');

    expect(island).toContain('toolDocument');
    expect(island).toContain('toolFindings');
    expect(island).toContain('result.sourceText');
    expect(island.indexOf('if (result.sourceText)')).toBeGreaterThan(-1);
    expect(island.indexOf('if (result.sourceText)')).toBeLessThan(island.indexOf('if (result.success)'));
    expect(rag).toContain('sourceText?: string');
    expect(rag).not.toContain('localStorage');
    expect(rag).not.toContain('indexedDB');
  });

  it('exposes review through an explicit panel action with session glossary rules', () => {
    const input = source('src/components/ChatInput.svelte');
    const panel = source('src/components/DocumentToolsPanel.svelte');
    const island = source('src/components/ChatIsland.svelte');

    expect(input).toContain('onToggleTools');
    expect(input).toContain('aria-controls="document-tools-panel"');
    expect(panel).toContain('Review Document');
    expect(panel).toContain('Glossary rules');
    expect(panel).toContain('parseTerminologyRules');
    expect(panel).toContain('onReview');
    expect(panel).toContain('OpenAPI operations');
    expect(island).toContain('runDocumentReview');
    expect(island).toContain('summarizeOpenApiOperations');
    expect(island).toContain('openApiSummary={toolOpenApiSummary}');
    expect(island).toContain('accept=".pdf,.docx,.txt,.md,.json,.csv,.yaml,.yml"');
    expect(island).not.toContain('$effect(() => runDocumentReview');
  });

  it('exposes bounded graph lookup as a separate explicit tool action', () => {
    const panel = source('src/components/DocumentToolsPanel.svelte');
    const island = source('src/components/ChatIsland.svelte');

    expect(panel).toContain('Find Code References');
    expect(panel).toContain('onLookup');
    expect(panel).toContain('Map coverage');
    expect(panel).toContain('onMapCoverage');
    expect(panel).toContain('Explain code area');
    expect(panel).toContain('onExplainCodeArea');
    expect(island).toContain('runGraphLookup');
    expect(island).toContain('runCoverageMap');
    expect(island).toContain('runCodeAreaExplanation');
    expect(island).toContain('createCodeAreaExplanation');
    expect(island).toContain('extractDocumentationCoverageTerms');
    expect(island).toContain('coverageMap={toolCoverageMap}');
    expect(island).toContain('codeAreaExplanation={toolCodeAreaExplanation}');
    expect(island).toContain("fetch('/api/tool-graph-lookup'");
    expect(island).toContain("fetch('/api/judge'");
    expect(island).toContain('auditResult={toolAuditResult}');
    expect(island).toContain('toolAuditResult = null');
  });

  it('clears document tool memory on remove, new chat, and clear chat paths', () => {
    const island = source('src/components/ChatIsland.svelte');

    expect(island).toContain('function clearDocumentToolState()');
    expect(island.match(/clearDocumentToolState\(\);/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });
});
