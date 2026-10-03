import type { APIRoute } from 'astro';
import { env as cfGlobalEnv } from 'cloudflare:workers';
import { apiError, createRequestId, jsonResponse } from '../../lib/api-response';
import { readEnvKeys } from '../../lib/env-reader';
import { checkCSRF } from '../../lib/csrf';
import { getRequestLimits } from '../../lib/request-limits';
import { reviewDocument, type TerminologyRule } from '../../lib/document-review';
import {
  judgeDocumentQuality,
  judgeContentClassification,
  judgeAudience,
  judgeInformationSufficiency,
  judgeAmbiguity,
  judgeDiagramPlan,
} from '../../lib/judgment';

function loadEnv(locals: any): Record<string, unknown> {
  const env: Record<string, unknown> = {};
  try { if (cfGlobalEnv) Object.assign(env, cfGlobalEnv); } catch {}
  try {
    const runtimeEnv = (locals as any)?.runtime?.env;
    if (runtimeEnv) {
      for (const [k, v] of Object.entries(runtimeEnv)) {
        if (v != null && !env[k]) env[k] = v;
      }
    }
  } catch {}
  readEnvKeys(env);
  return env;
}

export const GET: APIRoute = async () => {
  const rid = createRequestId();
  return apiError({
    requestId: rid,
    status: 405,
    code: 'METHOD_NOT_ALLOWED',
    message: 'Use POST /api/judge to submit a judgment request.',
  });
};

export const POST: APIRoute = async (ctx) => {
  const { request, locals } = ctx;
  const rid = createRequestId();
  const env = loadEnv(locals);
  const limits = getRequestLimits(env);

  if (!checkCSRF(request)) {
    return apiError({
      requestId: rid,
      status: 403,
      code: 'FORBIDDEN',
      message: 'Request origin is not allowed.',
    });
  }

  const contentLength = Number(request.headers.get('content-length') || '0');
  if (contentLength > limits.maxRequestBodyBytes) {
    return apiError({
      requestId: rid,
      status: 413,
      code: 'BODY_TOO_LARGE',
      message: 'Request body is too large.',
    });
  }

  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return apiError({
        requestId: rid,
        status: 400,
        code: 'INVALID_REQUEST',
        message: 'Request body must be a valid JSON object.',
      });
    }

    const action = body.action || 'review';
    const content = typeof body.content === 'string' ? body.content : '';
    const query = typeof body.query === 'string' ? body.query : '';
    const context = typeof body.context === 'string' ? body.context : '';
    const terminology = Array.isArray(body.terminology) ? (body.terminology as TerminologyRule[]) : [];

    const requestedTimeout = Number(env.JEV_TIMEOUT_MS);
    const options = {
      env,
      ...(Number.isFinite(requestedTimeout) && requestedTimeout > 0 ? { timeoutMs: requestedTimeout } : {}),
    };

    switch (action) {
      case 'review': {
        if (!content.trim()) {
          return apiError({
            requestId: rid,
            status: 400,
            code: 'MISSING_CONTENT',
            message: 'Content is required for review action.',
          });
        }

        // Run deterministic syntax & convention checks
        const deterministicFindings = reviewDocument(content, terminology);

        // Run parallel JEV semantic evaluations
        const [quality, classification, audience, ambiguity] = await Promise.all([
          judgeDocumentQuality(content, options),
          judgeContentClassification(content, options),
          judgeAudience(content, options),
          judgeAmbiguity(content, options),
        ]);

        return jsonResponse(
          {
            action: 'review',
            deterministicFindings,
            quality,
            classification,
            audience,
            ambiguity,
            summary: {
              decision: quality.decision,
              score: quality.score,
              totalDeterministicFindings: deterministicFindings.length,
              totalAmbiguities: ambiguity.ambiguousPassages.length,
            },
          },
          {
            requestId: rid,
            headers: {
              'x-judgment-used': 'true',
              'x-judgment-fallback': String(quality.fallback),
              'x-judgment-score': String(quality.score),
            },
          },
        );
      }

      case 'classify': {
        const textToClassify = content || query;
        if (!textToClassify.trim()) {
          return apiError({
            requestId: rid,
            status: 400,
            code: 'MISSING_CONTENT',
            message: 'Content or query is required for classify action.',
          });
        }

        const [classification, audience] = await Promise.all([
          judgeContentClassification(textToClassify, options),
          judgeAudience(textToClassify, options),
        ]);

        return jsonResponse(
          {
            action: 'classify',
            classification,
            audience,
          },
          {
            requestId: rid,
            headers: {
              'x-judgment-used': 'true',
              'x-judgment-fallback': String(classification.fallback),
            },
          },
        );
      }

      case 'sufficiency': {
        if (!query.trim()) {
          return apiError({
            requestId: rid,
            status: 400,
            code: 'MISSING_QUERY',
            message: 'Query is required for sufficiency action.',
          });
        }

        const sufficiency = await judgeInformationSufficiency(query, context, options);

        return jsonResponse(
          {
            action: 'sufficiency',
            sufficiency,
          },
          {
            requestId: rid,
            headers: {
              'x-judgment-used': 'true',
              'x-judgment-fallback': String(sufficiency.fallback),
            },
          },
        );
      }

      case 'diagram': {
        if (!query.trim()) {
          return apiError({
            requestId: rid,
            status: 400,
            code: 'MISSING_QUERY',
            message: 'Query is required for diagram action.',
          });
        }

        const diagram = await judgeDiagramPlan(query, options);

        return jsonResponse(
          {
            action: 'diagram',
            diagram,
          },
          {
            requestId: rid,
            headers: {
              'x-judgment-used': 'true',
              'x-judgment-fallback': String(diagram.fallback),
            },
          },
        );
      }

      default:
        return apiError({
          requestId: rid,
          status: 400,
          code: 'UNSUPPORTED_ACTION',
          message: `Action "${action}" is not supported. Supported actions: review, classify, sufficiency, diagram.`,
        });
    }
  } catch {
    return apiError({
      requestId: rid,
      status: 500,
      code: 'JUDGMENT_ERROR',
      message: 'Failed to process judgment request.',
      retryable: true,
    });
  }
};
