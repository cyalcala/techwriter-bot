export const ARTIFACT_FAILURE_STAGES = [
  'SYNTAX',
  'VALIDATION',
  'RENDERER',
  'NETWORK',
  'TIMEOUT',
  'SECURITY',
  'UNKNOWN',
] as const;

export type ArtifactFailureStage = typeof ARTIFACT_FAILURE_STAGES[number];

export interface ArtifactRenderFailureInput {
  httpStatus?: number;
  apiCode?: string;
  errorName?: string;
}

export function classifyArtifactRenderFailure(input: ArtifactRenderFailureInput): ArtifactFailureStage {
  const code = input.apiCode || '';
  if (input.errorName === 'AbortError') return 'TIMEOUT';
  if (input.errorName === 'TypeError') return 'NETWORK';
  if (code === 'ARTIFACT_TOO_LARGE' || input.httpStatus === 413) return 'SECURITY';
  if (input.httpStatus === 401 || input.httpStatus === 403) return 'SECURITY';
  if (code === 'INVALID_REQUEST' || code === 'UNSUPPORTED_ARTIFACT_TYPE') return 'VALIDATION';
  if (code === 'RENDER_TIMEOUT' || input.httpStatus === 408 || input.httpStatus === 504) return 'TIMEOUT';
  if (code === 'RENDER_SYNTAX' || input.httpStatus === 400) return 'SYNTAX';
  if ((input.httpStatus != null && input.httpStatus >= 500) || code === 'SERVER_ERROR' || code === 'RENDER_FAILED') {
    return 'RENDERER';
  }
  return 'UNKNOWN';
}

export function renderApiFailureCode(result: { status?: number; error?: string }): string {
  if (result.status === 400) return 'RENDER_SYNTAX';
  if (typeof result.error === 'string' && result.error.startsWith('Kroki timeout')) return 'RENDER_TIMEOUT';
  return 'RENDER_FAILED';
}

export function publicRenderMessage(failureCode: string): string {
  if (failureCode === 'RENDER_SYNTAX') return 'The diagram source could not be parsed.';
  if (failureCode === 'RENDER_TIMEOUT') return 'The diagram renderer timed out.';
  return 'The diagram renderer failed.';
}

export interface ArtifactRenderEventInput {
  stage?: ArtifactFailureStage;
  artifactType: string;
  durationMs: number;
  attempt: number;
  httpStatus?: number;
  apiCode?: string;
  result: 'ok' | 'error';
  code?: string;
  message?: string;
}

export function buildArtifactRenderEvent(input: ArtifactRenderEventInput): Record<string, unknown> {
  const event: Record<string, unknown> = {
    event: 'artifact_render',
    artifactType: input.artifactType,
    durationMs: input.durationMs,
    attempt: input.attempt,
    renderer: 'kroki',
    result: input.result,
  };
  if (input.result === 'error') event.stage = input.stage ?? 'UNKNOWN';
  if (input.httpStatus != null) event.httpStatus = input.httpStatus;
  if (input.apiCode) event.apiCode = input.apiCode;
  return event;
}

export function reportArtifactRender(
  event: Record<string, unknown>,
  write: (line: string) => void = (line) => console.info(line),
): void {
  write(JSON.stringify(event));
}
