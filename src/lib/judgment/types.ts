export type JevDecision =
  | 'ACCEPT'
  | 'REVISE'
  | 'SIMPLIFY'
  | 'RETRY'
  | 'COMPARE'
  | 'ESCALATE_TO_GEMINI';

export interface JudgmentOptions {
  model?: string;
  timeoutMs?: number;
  context?: string;
  fallbackMode?: 'heuristic' | 'escalate';
  env?: Record<string, unknown>;
}

export interface RawJudgmentAnswer {
  choice: string;
  confidence?: number;
  probabilities?: Record<string, number>;
}

export interface RawJudgmentResponse {
  ok: boolean;
  decision?: string;
  confidence?: number;
  probabilities?: Record<string, number>;
  answers?: Record<string, RawJudgmentAnswer>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cost?: number;
  };
  model?: string;
  error?: string;
  fallback?: boolean;
}

export interface DocumentQualityJudgment {
  decision: JevDecision;
  confidence: number;
  score: number; // 0 - 100 calibrated quality score
  clarity: 'clear' | 'adequate' | 'unclear';
  completeness: 'complete' | 'partially_complete' | 'incomplete';
  structure: 'well_structured' | 'fair' | 'poorly_structured';
  tone: 'appropriate' | 'too_casual' | 'too_dense';
  reasons: string[];
  recommendations: string[];
  fallback: boolean;
  latencyMs: number;
}

export type TechnicalDocType =
  | 'sop'
  | 'troubleshooting'
  | 'guide'
  | 'reference'
  | 'faq'
  | 'tutorial'
  | 'release_notes'
  | 'architecture'
  | 'general';

export interface ContentClassificationJudgment {
  docType: TechnicalDocType;
  confidence: number;
  probabilities: Record<string, number>;
  rationale: string;
  recommendedStructure: string[];
  fallback: boolean;
  latencyMs: number;
}

export type TargetAudience =
  | 'developer'
  | 'end_user'
  | 'system_admin'
  | 'support_agent'
  | 'executive'
  | 'operator';

export interface AudienceJudgment {
  primaryAudience: TargetAudience;
  technicalDepth: 'introductory' | 'intermediate' | 'advanced';
  confidence: number;
  toneRecommendation: string;
  fallback: boolean;
  latencyMs: number;
}

export type SufficiencyStatus =
  | 'SUFFICIENT'
  | 'PARTIALLY_SUFFICIENT'
  | 'INSUFFICIENT'
  | 'CONTRADICTORY';

export interface InformationSufficiencyJudgment {
  status: SufficiencyStatus;
  confidence: number;
  missingPrerequisites: string[];
  unverifiedAssumptions: string[];
  recommendation: string;
  fallback: boolean;
  latencyMs: number;
}

export interface AmbiguityIssue {
  passage: string;
  reason: string;
  recommendation: string;
}

export interface AmbiguityJudgment {
  hasAmbiguity: boolean;
  confidence: number;
  ambiguousPassages: AmbiguityIssue[];
  fallback: boolean;
  latencyMs: number;
}

export type EvidenceStatus =
  | 'SUPPORTED'
  | 'PLAUSIBLE_BUT_UNSUPPORTED'
  | 'CONTRADICTED'
  | 'UNCERTAIN';

export interface EvidenceSupportJudgment {
  status: EvidenceStatus;
  confidence: number;
  ungroundedClaims: string[];
  fallback: boolean;
  latencyMs: number;
}

export type DiagramLensType =
  | 'architecture'
  | 'workflow'
  | 'sequence'
  | 'dataflow'
  | 'lifecycle';

export interface DiagramPlanJudgment {
  recommended: DiagramLensType;
  confidence: number;
  rationale: string;
  fallback: boolean;
  latencyMs: number;
}
