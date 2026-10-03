import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  judgeDocumentQuality,
  judgeContentClassification,
  judgeAudience,
  judgeInformationSufficiency,
  judgeAmbiguity,
  judgeEvidenceSupport,
  judgeDiagramPlan,
} from '../lib/judgment/evaluators';
import { resolveOpenRouterApiKey } from '../lib/judgment/client';
import { QUALITY_DECISION_CRITERIA, DOC_TYPE_CRITERIA } from '../lib/judgment/policies';

describe('JEV Judgment Layer', { timeout: 20000 }, () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('unauthorized', { status: 401 })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('policies and criteria', () => {
    it('defines structured criteria for all standard decisions', () => {
      expect(QUALITY_DECISION_CRITERIA.ACCEPT).toBeTruthy();
      expect(QUALITY_DECISION_CRITERIA.REVISE).toBeTruthy();
      expect(QUALITY_DECISION_CRITERIA.SIMPLIFY).toBeTruthy();
      expect(QUALITY_DECISION_CRITERIA.RETRY).toBeTruthy();
    });

    it('covers all technical documentation types', () => {
      expect(DOC_TYPE_CRITERIA.sop).toContain('Standard Operating Procedure');
      expect(DOC_TYPE_CRITERIA.troubleshooting).toContain('symptoms');
      expect(DOC_TYPE_CRITERIA.guide).toContain('how-to');
      expect(DOC_TYPE_CRITERIA.reference).toContain('API');
      expect(DOC_TYPE_CRITERIA.release_notes).toContain('migration');
    });
  });

  describe('key resolution and fallback resilience', () => {
    it('resolves key from runtime env when provided', () => {
      const key = resolveOpenRouterApiKey({ OPENROUTER_API_KEY: 'test-key-123' });
      expect(key).toBe('test-key-123');
    });

    it('returns empty string gracefully when no key is present', () => {
      const key = resolveOpenRouterApiKey({ OPENROUTER_API_KEY: '' });
      expect(key).toBe('');
    });

    it('does not read a desktop key file', () => {
      const source = readFileSync(join(process.cwd(), 'src/lib/judgment/client.ts'), 'utf8');
      expect(source).not.toContain('jev777');
      expect(source).not.toContain('readFileSync');
    });
  });

  describe('judgeDocumentQuality', () => {
    it('evaluates well-structured guide with high score', async () => {
      const doc = `
# How to Configure Webhooks

## Prerequisites
- Node.js v18 or later installed
- An active project API secret token

## Procedure
1. Create a webhook endpoint in your router.
2. Verify the incoming signature header against your secret.
3. Return an HTTP 200 status code immediately upon receipt.

## Verification
Send a test ping using \`curl -X POST https://example.com/webhook\` and confirm the response status is 200 OK.
      `.trim();

      const result = await judgeDocumentQuality(doc);
      expect(result.score).toBeGreaterThanOrEqual(75);
      expect(result.clarity).toBe('clear');
      expect(result.structure).toBe('well_structured');
      expect(result.completeness).toBe('complete');
      expect(Array.isArray(result.recommendations)).toBe(true);
    });

    it('detects missing prerequisites in procedural documentation', async () => {
      const doc = `
# Deploying the Service

Step 1: Run the docker build command with production tags.
Step 2: Push the container image to the registry.
Step 3: Apply the kubernetes manifest to rollout the pods.
Step 4: Update the DNS routing table.
Step 5: Verify the service endpoints.
      `.trim();

      const result = await judgeDocumentQuality(doc);
      expect(result.completeness).toBe('partially_complete');
      expect(result.recommendations.some(r => r.toLowerCase().includes('prerequisite'))).toBe(true);
    });

    it('flags extremely brief documents requiring revision', async () => {
      const doc = 'Just run npm test.';
      const result = await judgeDocumentQuality(doc);
      expect(result.decision).toBe('REVISE');
      expect(result.score).toBeLessThanOrEqual(70);
    });
  });

  describe('judgeContentClassification', () => {
    it('classifies release notes with breaking change guidance', async () => {
      const doc = `
# Release Notes v2.4.0 (2026-09-15)

## Breaking Changes
The legacy \`/v1/auth\` route is deprecated and replaced by \`/v2/authenticate\`.

## Migration Guide
Update all client SDK headers to include \`X-Auth-Token\`.
      `.trim();

      const result = await judgeContentClassification(doc);
      expect(result.docType).toBe('release_notes');
      expect(result.recommendedStructure).toContain('Breaking Changes & Migration');
    });

    it('classifies troubleshooting guide', async () => {
      const doc = `
# Troubleshooting Connection Timeouts

## Symptoms
Clients receive HTTP 504 Gateway Timeout when executing batch queries.

## Root Cause
Database connection pool exhaustion under high concurrency.

## Resolution
Increase the max_connections setting in pool configuration.
      `.trim();

      const result = await judgeContentClassification(doc);
      expect(result.docType).toBe('troubleshooting');
      expect(result.recommendedStructure).toContain('Symptoms & Error Messages');
    });

    it('classifies API reference documentation', async () => {
      const doc = `
# POST /api/v1/tokens

Generates a session authentication token.

## Request Body
- \`clientId\` (string, required): The application identifier.
- \`scope\` (string, optional): Requested permission scopes.

## Response
Returns JSON schema with \`accessToken\` and \`expiresIn\`.
      `.trim();

      const result = await judgeContentClassification(doc);
      expect(result.docType).toBe('reference');
    });
  });

  describe('judgeAudience', () => {
    it('identifies developer audience when code and endpoints dominate', async () => {
      const doc = 'Implement the custom hook by wrapping the react context and calling fetch(/api/v1/user).';
      const result = await judgeAudience(doc);
      expect(result.primaryAudience).toBe('developer');
      expect(result.technicalDepth).toBe('advanced');
    });

    it('identifies end-user audience when GUI navigation dominates', async () => {
      const doc = 'Click the Settings button in the top right corner, then select Profile to update your display name.';
      const result = await judgeAudience(doc);
      expect(result.primaryAudience).toBe('end_user');
      expect(result.technicalDepth).toBe('introductory');
    });

    it('identifies sysadmin audience for infrastructure and container tooling', async () => {
      const doc = 'Configure the k8s cluster ingress with nginx controller and reload systemctl daemon.';
      const result = await judgeAudience(doc);
      expect(result.primaryAudience).toBe('system_admin');
      expect(result.technicalDepth).toBe('advanced');
    });
  });

  describe('judgeInformationSufficiency', () => {
    it('reports SUFFICIENT when context and requirements match', async () => {
      const query = 'How do I install the CLI?';
      const context = 'Run `npm install -g my-cli` to install globally on your machine.';
      const result = await judgeInformationSufficiency(query, context);
      expect(result.status).toBe('SUFFICIENT');
      expect(result.missingPrerequisites).toHaveLength(0);
    });

    it('detects INSUFFICIENT information when internal system queries lack context', async () => {
      const query = 'Explain the internal database failover architecture of our company payment backend';
      const result = await judgeInformationSufficiency(query, '');
      expect(['INSUFFICIENT', 'PARTIALLY_SUFFICIENT']).toContain(result.status);
    });
  });

  describe('judgeAmbiguity', () => {
    it('flags vague UI instructions lacking button labels', async () => {
      const text = 'Navigate to the dashboard and click the button to proceed.';
      const result = await judgeAmbiguity(text);
      expect(result.hasAmbiguity).toBe(true);
      expect(result.ambiguousPassages.some(p => p.reason.includes('button'))).toBe(true);
    });

    it('flags unspecified placeholder values', async () => {
      const text = 'Open the configuration file and enter the appropriate value.';
      const result = await judgeAmbiguity(text);
      expect(result.hasAmbiguity).toBe(true);
      expect(result.ambiguousPassages.some(p => p.reason.includes('appropriate'))).toBe(true);
    });
  });

  describe('judgeDiagramPlan', () => {
    it('selects workflow for procedural pipeline queries', async () => {
      const result = await judgeDiagramPlan('Draw the customer onboarding workflow pipeline');
      expect(result.recommended).toBe('workflow');
    });

    it('selects sequence for message exchange queries', async () => {
      const result = await judgeDiagramPlan('Show the request response interaction sequence between client and auth server');
      expect(result.recommended).toBe('sequence');
    });

    it('selects lifecycle for entity state transition queries', async () => {
      const result = await judgeDiagramPlan('Map the order lifecycle state transitions and circuit recovery');
      expect(result.recommended).toBe('lifecycle');
    });

    it('selects architecture for structural component queries', async () => {
      const result = await judgeDiagramPlan('Explain the architecture components and system layers');
      expect(result.recommended).toBe('architecture');
    });
  });
});
