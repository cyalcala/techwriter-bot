import { callJevSystemOne } from './client';
import {
  QUALITY_DECISION_CRITERIA,
  DOC_TYPE_CRITERIA,
  AUDIENCE_CRITERIA,
  SUFFICIENCY_CRITERIA,
  EVIDENCE_CRITERIA,
  DIAGRAM_LENS_CRITERIA,
  TECHNICAL_WRITING_RULES,
} from './policies';
import type {
  JevDecision,
  JudgmentOptions,
  DocumentQualityJudgment,
  ContentClassificationJudgment,
  TechnicalDocType,
  AudienceJudgment,
  TargetAudience,
  InformationSufficiencyJudgment,
  SufficiencyStatus,
  AmbiguityJudgment,
  EvidenceSupportJudgment,
  EvidenceStatus,
  DiagramPlanJudgment,
  DiagramLensType,
} from './types';

// ==========================================
// 1. DOCUMENT QUALITY JUDGMENT
// ==========================================

export async function judgeDocumentQuality(
  content: string,
  options: JudgmentOptions = {},
): Promise<DocumentQualityJudgment> {
  const start = Date.now();
  const trimmed = (content || '').trim();

  // Deterministic preliminary scan
  const headings = (trimmed.match(/^#{1,6}\s+.+$/gm) || []).length;
  const listItems = (trimmed.match(/^[-*+]\s+.+|^\d+\.\s+.+/gm) || []).length;
  const codeBlocks = (trimmed.match(/```/g) || []).length / 2;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const paragraphs = trimmed.split(/\n\s*\n/).filter(p => p.trim().length > 0).length;

  const hasPrerequisites = /\b(prerequisites?|requirements?|before you begin|dependencies)\b/i.test(trimmed);
  const hasVerification = /\b(verify|verification|confirm|expected output|test your|troubleshoot)\b/i.test(trimmed);
  const vaguePronouns = (trimmed.match(/\b(this|that|it)\s+(does|works|causes|creates)\b/gi) || []).length;

  const state = [
    'DOCUMENTATION CONTENT TO EVALUATE:',
    trimmed.slice(0, 4000),
    '',
    `METRICS: Words: ${words}, Headings: ${headings}, Code Blocks: ${codeBlocks}, Lists: ${listItems}, Paragraphs: ${paragraphs}`,
    `Has explicit prerequisites: ${hasPrerequisites}`,
    `Has verification step: ${hasVerification}`,
    '',
    TECHNICAL_WRITING_RULES,
  ].join('\n');

  const jevRes = await callJevSystemOne(
    state,
    {
      quality: {
        type: 'choice',
        instructions: 'Evaluate the technical quality, clarity, and usability of this technical documentation.',
        criteria: QUALITY_DECISION_CRITERIA,
      },
    },
    { ...options, timeoutMs: options.timeoutMs ?? 10000 },
  );

  const reasons: string[] = [];
  const recommendations: string[] = [];

  // Deterministic rule enrichments
  if (!hasPrerequisites && words >= 30 && (content.toLowerCase().includes('step') || listItems > 2)) {
    reasons.push('Missing explicit prerequisites section before procedural steps.');
    recommendations.push('Add a "Prerequisites" section detailing required permissions, tools, and versions.');
  }
  if (!hasVerification && (content.includes('step') || listItems > 4)) {
    recommendations.push('Include a verification step showing how the reader can confirm the procedure succeeded.');
  }
  if (headings === 0 && words > 80) {
    reasons.push('Document lacks structural headings for scanability.');
    recommendations.push('Use descriptive Markdown headings (H2, H3) to break content into logical sections.');
  }
  if (vaguePronouns > 2) {
    recommendations.push('Replace vague pronouns ("it works", "this does") with specific nouns.');
  }

  const latencyMs = Date.now() - start;

  if (jevRes.ok && jevRes.decision) {
    const rawDecision = jevRes.decision.toUpperCase();
    const decision: JevDecision = (['ACCEPT', 'REVISE', 'SIMPLIFY', 'RETRY'].includes(rawDecision)
      ? rawDecision
      : 'REVISE') as JevDecision;

    const conf = jevRes.confidence ?? 0.8;
    let score = 75;
    if (decision === 'ACCEPT') score = Math.round(85 + (conf * 15));
    else if (decision === 'REVISE') score = Math.round(60 + (conf * 15));
    else if (decision === 'SIMPLIFY') score = Math.round(55 + (conf * 15));
    else if (decision === 'RETRY') score = Math.round(30 + (conf * 20));

    if (!hasPrerequisites && score > 80) score -= 8;
    if (headings === 0 && score > 70) score -= 10;

    return {
      decision,
      confidence: jevRes.confidence ?? 0.8,
      score: Math.max(10, Math.min(100, score)),
      clarity: decision === 'ACCEPT' ? 'clear' : (decision === 'SIMPLIFY' ? 'adequate' : 'unclear'),
      completeness: hasPrerequisites && hasVerification ? 'complete' : 'partially_complete',
      structure: headings > 1 ? 'well_structured' : (headings === 1 ? 'fair' : 'poorly_structured'),
      tone: decision === 'SIMPLIFY' ? 'too_dense' : 'appropriate',
      reasons: reasons.length ? reasons : [`JEV calibrated judgment: ${decision}`],
      recommendations: recommendations.length ? recommendations : ['Review heading structure and verify all procedural commands.'],
      fallback: false,
      latencyMs,
    };
  }

  // Graceful deterministic heuristic fallback
  let fallbackDecision: JevDecision = 'ACCEPT';
  let fallbackScore = 80;

  if (headings === 0 && words > 100) {
    fallbackDecision = 'REVISE';
    fallbackScore = 62;
  } else if (!hasPrerequisites && words > 150) {
    fallbackDecision = 'REVISE';
    fallbackScore = 68;
  } else if (words < 25) {
    fallbackDecision = 'REVISE';
    fallbackScore = 50;
    reasons.push('Content is very brief; insufficient detail for technical documentation.');
  }

  return {
    decision: fallbackDecision,
    confidence: 0.7,
    score: fallbackScore,
    clarity: fallbackScore >= 75 ? 'clear' : 'adequate',
    completeness: hasPrerequisites ? 'complete' : 'partially_complete',
    structure: headings >= 2 ? 'well_structured' : 'fair',
    tone: 'appropriate',
    reasons: reasons.length ? reasons : ['Evaluated using deterministic technical writing heuristics.'],
    recommendations: recommendations.length ? recommendations : ['Ensure all code snippets and commands are tested.'],
    fallback: true,
    latencyMs,
  };
}

// ==========================================
// 2. CONTENT CLASSIFICATION
// ==========================================

export async function judgeContentClassification(
  content: string,
  options: JudgmentOptions = {},
): Promise<ContentClassificationJudgment> {
  const start = Date.now();
  const trimmed = (content || '').trim();

  const state = `TECHNICAL CONTENT TO CLASSIFY:\n${trimmed.slice(0, 3000)}`;

  const jevRes = await callJevSystemOne(
    state,
    {
      docType: {
        type: 'choice',
        instructions: 'Classify what category of technical documentation this content represents.',
        criteria: DOC_TYPE_CRITERIA,
      },
    },
    { ...options, timeoutMs: options.timeoutMs ?? 8000 },
  );

  const latencyMs = Date.now() - start;

  if (jevRes.ok && jevRes.decision) {
    const docType = (jevRes.decision.toLowerCase() in DOC_TYPE_CRITERIA
      ? jevRes.decision.toLowerCase()
      : 'general') as TechnicalDocType;

    return {
      docType,
      confidence: jevRes.confidence ?? 0.8,
      probabilities: jevRes.probabilities ?? {},
      rationale: DOC_TYPE_CRITERIA[docType],
      recommendedStructure: getRecommendedStructureForType(docType),
      fallback: false,
      latencyMs,
    };
  }

  // Deterministic heuristic classification fallback
  let docType: TechnicalDocType = 'general';
  if (/\b(changelog|release notes?|v\d+\.\d+|breaking changes?)\b/i.test(trimmed)) {
    docType = 'release_notes';
  } else if (/\b(error|bug|issue|troubleshoot\w*|failed|failure|crash|status code|exception|stack trace)\b/i.test(trimmed)) {
    docType = 'troubleshooting';
  } else if (/\b(standard operating procedure|sop|policy|checklist|protocol)\b/i.test(trimmed)) {
    docType = 'sop';
  } else if (/\b(api|endpoint|request body|query params?|response schema|headers)\b/i.test(trimmed)) {
    docType = 'reference';
  } else if (/\b(frequently asked questions|faq|q&a)\b/i.test(trimmed)) {
    docType = 'faq';
  } else if (/\b(tutorial|getting started|step-by-step|build your first)\b/i.test(trimmed)) {
    docType = 'tutorial';
  } else if (/\b(architecture|system design|components|layers|boundaries)\b/i.test(trimmed)) {
    docType = 'architecture';
  } else if (/\b(how to|guide|walkthrough|setup|installation)\b/i.test(trimmed)) {
    docType = 'guide';
  }

  return {
    docType,
    confidence: 0.75,
    probabilities: { [docType]: 0.75 },
    rationale: DOC_TYPE_CRITERIA[docType],
    recommendedStructure: getRecommendedStructureForType(docType),
    fallback: true,
    latencyMs,
  };
}

function getRecommendedStructureForType(type: TechnicalDocType): string[] {
  switch (type) {
    case 'sop':
      return ['Purpose & Scope', 'Prerequisites & Roles', 'Procedure Steps', 'Verification Checklist', 'Exceptions & Escalation'];
    case 'troubleshooting':
      return ['Problem Summary', 'Symptoms & Error Messages', 'Root Causes', 'Resolution Steps', 'Prevention'];
    case 'guide':
      return ['Overview & Goal', 'Prerequisites', 'Step-by-Step Instructions', 'Verification', 'Next Steps'];
    case 'reference':
      return ['Description', 'Syntax / Endpoint', 'Parameters & Types', 'Example Usage', 'Error Codes'];
    case 'faq':
      return ['Quick Answers', 'Category Breakdown', 'Related Documentation'];
    case 'tutorial':
      return ['What You Will Build', 'Prerequisites', 'Step 1: Setup', 'Step 2: Core Implementation', 'Step 3: Verification', 'Summary'];
    case 'release_notes':
      return ['Version & Date', 'Summary of Changes', 'New Features', 'Bug Fixes', 'Breaking Changes & Migration'];
    case 'architecture':
      return ['System Overview', 'Core Components', 'Data Flow & Interactions', 'Key Decisions & Trade-offs'];
    case 'general':
    default:
      return ['Overview', 'Key Concepts', 'Details', 'Summary'];
  }
}

// ==========================================
// 3. TARGET AUDIENCE JUDGMENT
// ==========================================

export async function judgeAudience(
  content: string,
  options: JudgmentOptions = {},
): Promise<AudienceJudgment> {
  const start = Date.now();
  const trimmed = (content || '').trim();

  const state = `DOCUMENTATION EXCERPT:\n${trimmed.slice(0, 3000)}`;

  const jevRes = await callJevSystemOne(
    state,
    {
      audience: {
        type: 'choice',
        instructions: 'Identify the primary target audience for this technical documentation.',
        criteria: AUDIENCE_CRITERIA,
      },
    },
    { ...options, timeoutMs: options.timeoutMs ?? 8000 },
  );

  const latencyMs = Date.now() - start;

  if (jevRes.ok && jevRes.decision) {
    const audience = (jevRes.decision.toLowerCase() in AUDIENCE_CRITERIA
      ? jevRes.decision.toLowerCase()
      : 'developer') as TargetAudience;

    const depth = ['developer', 'system_admin'].includes(audience)
      ? 'advanced'
      : (audience === 'support_agent' || audience === 'operator' ? 'intermediate' : 'introductory');

    return {
      primaryAudience: audience,
      technicalDepth: depth,
      confidence: jevRes.confidence ?? 0.8,
      toneRecommendation: `Targeted towards ${audience}s with ${depth} technical detail.`,
      fallback: false,
      latencyMs,
    };
  }

  // Deterministic heuristic fallback
  let primaryAudience: TargetAudience = 'developer';
  let technicalDepth: 'introductory' | 'intermediate' | 'advanced' = 'advanced';

  if (/\b(click|button|settings menu|sign in|password reset|profile icon)\b/i.test(trimmed) && !/curl|api|function/i.test(trimmed)) {
    primaryAudience = 'end_user';
    technicalDepth = 'introductory';
  } else if (/\b(ticket|customer|sla|escalate|tier 1|tier 2|zendesk|intercom)\b/i.test(trimmed)) {
    primaryAudience = 'support_agent';
    technicalDepth = 'intermediate';
  } else if (/\b(cluster|k8s|kubernetes|docker|terraform|ansible|systemctl|nginx|vpc|subnet)\b/i.test(trimmed)) {
    primaryAudience = 'system_admin';
    technicalDepth = 'advanced';
  } else if (/\b(roi|revenue|roadmap|business case|executive|budget)\b/i.test(trimmed)) {
    primaryAudience = 'executive';
    technicalDepth = 'introductory';
  }

  return {
    primaryAudience,
    technicalDepth,
    confidence: 0.7,
    toneRecommendation: `Targeted towards ${primaryAudience}s with ${technicalDepth} technical detail.`,
    fallback: true,
    latencyMs,
  };
}

// ==========================================
// 4. INFORMATION SUFFICIENCY JUDGMENT
// ==========================================

export async function judgeInformationSufficiency(
  query: string,
  context = '',
  options: JudgmentOptions = {},
): Promise<InformationSufficiencyJudgment> {
  const start = Date.now();
  const state = [
    `USER QUERY / REQUEST:`,
    query,
    '',
    `AVAILABLE CONTEXT / SOURCE MATERIAL:`,
    context ? context.slice(0, 3500) : '(No external context provided)',
  ].join('\n');

  const jevRes = await callJevSystemOne(
    state,
    {
      sufficiency: {
        type: 'choice',
        instructions: 'Determine whether the available context provides sufficient factual ground to answer the user query without hallucinating or speculating.',
        criteria: SUFFICIENCY_CRITERIA,
      },
    },
    { ...options, timeoutMs: options.timeoutMs ?? 8000 },
  );

  const latencyMs = Date.now() - start;

  if (jevRes.ok && jevRes.decision) {
    const rawStatus = jevRes.decision.toUpperCase();
    const status: SufficiencyStatus = (['SUFFICIENT', 'PARTIALLY_SUFFICIENT', 'INSUFFICIENT', 'CONTRADICTORY'].includes(rawStatus)
      ? rawStatus
      : 'PARTIALLY_SUFFICIENT') as SufficiencyStatus;

    const missingPrerequisites: string[] = [];
    if (status === 'INSUFFICIENT' || status === 'PARTIALLY_SUFFICIENT') {
      if (!context) missingPrerequisites.push('No source documents or search results provided.');
      if (/api|endpoint|token|key/i.test(query) && !/api|endpoint|key/i.test(context)) {
        missingPrerequisites.push('API endpoint specifications or authentication details.');
      }
    }

    return {
      status,
      confidence: jevRes.confidence ?? 0.8,
      missingPrerequisites,
      unverifiedAssumptions: status === 'PARTIALLY_SUFFICIENT' ? ['Assumes standard default deployment configuration.'] : [],
      recommendation: status === 'SUFFICIENT'
        ? 'Proceed with standard documentation generation.'
        : 'Request specific parameters or search live documentation before generating.',
      fallback: false,
      latencyMs,
    };
  }

  // Deterministic fallback
  let status: SufficiencyStatus = 'SUFFICIENT';
  const missing: string[] = [];

  if (!context && query.length > 50 && /\b(internal|company|our system|my app|our database)\b/i.test(query)) {
    status = 'INSUFFICIENT';
    missing.push('Internal application context or architecture docs.');
  } else if (!context && /\b(latest|current|today|2026|recent update)\b/i.test(query)) {
    status = 'PARTIALLY_SUFFICIENT';
    missing.push('Real-time web search or release metadata.');
  }

  return {
    status,
    confidence: 0.7,
    missingPrerequisites: missing,
    unverifiedAssumptions: [],
    recommendation: status === 'SUFFICIENT' ? 'Proceed with generation.' : 'Supplement with external search or user input.',
    fallback: true,
    latencyMs,
  };
}

// ==========================================
// 5. AMBIGUITY JUDGMENT
// ==========================================

export async function judgeAmbiguity(
  content: string,
  options: JudgmentOptions = {},
): Promise<AmbiguityJudgment> {
  const start = Date.now();
  const trimmed = (content || '').trim();

  // Deterministic pattern scan for common ambiguities in documentation
  const issues: Array<{ passage: string; reason: string; recommendation: string }> = [];

  const lines = trimmed.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/\bclick the (button|link|icon)\b/i.test(line) && !/['"][^'"]+['"]/.test(line)) {
      issues.push({
        passage: line.slice(0, 100),
        reason: 'Refers to a UI button or link without specifying its label or name.',
        recommendation: 'Name the specific button text in quotes or bold, e.g. Click **Save Changes**.',
      });
    }
    if (/\benter the (appropriate|required|relevant) (value|data|parameters?)\b/i.test(line)) {
      issues.push({
        passage: line.slice(0, 100),
        reason: 'Vague instruction asking for "appropriate" value without examples or allowed formats.',
        recommendation: 'Specify allowed formats, data types, or give a concrete example.',
      });
    }
    if (/\b(this|it)\s+might\s+take\s+some\s+time\b/i.test(line)) {
      issues.push({
        passage: line.slice(0, 100),
        reason: 'Indefinite duration indicator.',
        recommendation: 'Provide an estimated duration, e.g. "This typically takes 2–5 minutes".',
      });
    }
  }

  const latencyMs = Date.now() - start;

  return {
    hasAmbiguity: issues.length > 0,
    confidence: 0.85,
    ambiguousPassages: issues,
    fallback: true, // deterministic rule-based is preferred for precise phrase localization
    latencyMs,
  };
}

// ==========================================
// 6. EVIDENCE SUPPORT JUDGMENT
// ==========================================

export async function judgeEvidenceSupport(
  claim: string,
  sources: string[],
  options: JudgmentOptions = {},
): Promise<EvidenceSupportJudgment> {
  const start = Date.now();
  const sourcesText = sources.join('\n\n---\n\n');

  const state = [
    `CLAIM / STATEMENT TO VERIFY:`,
    claim,
    '',
    `SOURCE TEXT:`,
    sourcesText.slice(0, 3000),
  ].join('\n');

  const jevRes = await callJevSystemOne(
    state,
    {
      evidence: {
        type: 'choice',
        instructions: 'Judge whether the claim is fully supported, plausible but unsupported, contradicted, or uncertain based on the source text.',
        criteria: EVIDENCE_CRITERIA,
      },
    },
    { ...options, timeoutMs: options.timeoutMs ?? 8000 },
  );

  const latencyMs = Date.now() - start;

  if (jevRes.ok && jevRes.decision) {
    const rawStatus = jevRes.decision.toUpperCase();
    const status: EvidenceStatus = (['SUPPORTED', 'PLAUSIBLE_BUT_UNSUPPORTED', 'CONTRADICTED', 'UNCERTAIN'].includes(rawStatus)
      ? rawStatus
      : 'PLAUSIBLE_BUT_UNSUPPORTED') as EvidenceStatus;

    return {
      status,
      confidence: jevRes.confidence ?? 0.8,
      ungroundedClaims: status !== 'SUPPORTED' ? [claim.slice(0, 150)] : [],
      fallback: false,
      latencyMs,
    };
  }

  // Deterministic fallback
  const claimWords = claim.toLowerCase().split(/\s+/).filter(w => w.length > 4);
  const matchCount = claimWords.filter(w => sourcesText.toLowerCase().includes(w)).length;
  const ratio = claimWords.length > 0 ? matchCount / claimWords.length : 0;

  const fallbackStatus: EvidenceStatus = ratio > 0.6 ? 'SUPPORTED' : (ratio > 0.2 ? 'PLAUSIBLE_BUT_UNSUPPORTED' : 'UNCERTAIN');

  return {
    status: fallbackStatus,
    confidence: 0.65,
    ungroundedClaims: fallbackStatus !== 'SUPPORTED' ? [claim.slice(0, 150)] : [],
    fallback: true,
    latencyMs,
  };
}

// ==========================================
// 7. DIAGRAM PLAN JUDGMENT
// ==========================================

export async function judgeDiagramPlan(
  query: string,
  options: JudgmentOptions = {},
): Promise<DiagramPlanJudgment> {
  const start = Date.now();

  const state = `USER REQUEST FOR DIAGRAM OR EXPLANATION:\n${query}`;

  const jevRes = await callJevSystemOne(
    state,
    {
      diagramType: {
        type: 'choice',
        instructions: 'Select the optimal visual diagram perspective to explain this technical concept.',
        criteria: DIAGRAM_LENS_CRITERIA,
      },
    },
    { ...options, timeoutMs: options.timeoutMs ?? 6000 },
  );

  const latencyMs = Date.now() - start;

  if (jevRes.ok && jevRes.decision) {
    const key = jevRes.decision.toLowerCase();
    const recommended: DiagramLensType = (key in DIAGRAM_LENS_CRITERIA
      ? key
      : 'architecture') as DiagramLensType;

    return {
      recommended,
      confidence: jevRes.confidence ?? 0.85,
      rationale: DIAGRAM_LENS_CRITERIA[recommended],
      fallback: false,
      latencyMs,
    };
  }

  // Deterministic fallback using keywords
  let recommended: DiagramLensType = 'architecture';
  if (/\b(workflow|process|steps?|pipeline|onboarding|journey|flow)\b/i.test(query)) {
    recommended = 'workflow';
  } else if (/\b(sequence|interaction|call flow|request response|actor)\b/i.test(query)) {
    recommended = 'sequence';
  } else if (/\b(dataflow|data flow|etl|pipeline|stream|ingest)\b/i.test(query)) {
    recommended = 'dataflow';
  } else if (/\b(lifecycle|life cycle|state|transition|circuit|phases?)\b/i.test(query)) {
    recommended = 'lifecycle';
  }

  return {
    recommended,
    confidence: 0.7,
    rationale: DIAGRAM_LENS_CRITERIA[recommended],
    fallback: true,
    latencyMs,
  };
}
