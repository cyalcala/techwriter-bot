import type {
  JevDecision,
  TechnicalDocType,
  TargetAudience,
  SufficiencyStatus,
  EvidenceStatus,
  DiagramLensType,
} from './types';

export const QUALITY_DECISION_CRITERIA: Record<JevDecision, string> = {
  ACCEPT:
    'Documentation is clear, logically ordered, has explicit prerequisites, actionable steps, appropriate tone, and meets high technical writing standards.',
  REVISE:
    'Direction is sound, but requires targeted improvements such as clearer prerequisites, missing steps, vague wording, or structural reordering.',
  SIMPLIFY:
    'Overly verbose, overly dense, repetitive, or cluttered with unnecessary technical jargon; requires trimming and punchier phrasing.',
  RETRY:
    'Fundamentally flawed, incoherent, contradicts itself, or fails to address the user question or topic.',
  COMPARE:
    'Multiple conflicting approaches or viewpoints are presented without a clear recommendation.',
  ESCALATE_TO_GEMINI:
    'Highly nuanced, creative, or deeply domain-specific trade-off requiring open-ended reasoning.',
};

export const DOC_TYPE_CRITERIA: Record<TechnicalDocType, string> = {
  sop: 'Standard Operating Procedure with rigid steps, roles, and verification checklists.',
  troubleshooting: 'Problem diagnosis, symptoms, error codes, causes, and step-by-step resolution.',
  guide: 'Goal-oriented how-to guide walking a user through accomplishing a task.',
  reference: 'Exhaustive API, configuration, CLI command, or data schema reference.',
  faq: 'Common questions with direct, concise, answer-oriented answers.',
  tutorial: 'Learning-oriented, end-to-end hands-on project for beginners or new adopters.',
  release_notes: 'Version changes, new features, bug fixes, breaking changes, and migration steps.',
  architecture: 'High-level system design, components, interfaces, boundaries, and trade-offs.',
  general: 'General technical documentation or discussion.',
};

export const AUDIENCE_CRITERIA: Record<TargetAudience, string> = {
  developer: 'Software engineers writing code, calling APIs, or integrating SDKs.',
  end_user: 'Non-technical or product users interacting with graphical user interfaces.',
  system_admin: 'DevOps, SRE, or infrastructure operators managing servers, deployments, and security.',
  support_agent: 'Customer support or help desk staff troubleshooting customer issues.',
  executive: 'Decision-makers looking for business impact, architecture overviews, and ROI.',
  operator: 'Technicians or business operators executing day-to-day standardized processes.',
};

export const SUFFICIENCY_CRITERIA: Record<SufficiencyStatus, string> = {
  SUFFICIENT: 'Source material contains all required facts, steps, and parameters to produce accurate documentation.',
  PARTIALLY_SUFFICIENT: 'Key concepts are present, but specific details (e.g. commands, versions, URLs, configs) are missing.',
  INSUFFICIENT: 'Source material lacks fundamental information needed to answer without speculation or hallucination.',
  CONTRADICTORY: 'Source material contains conflicting statements, dates, parameters, or instructions.',
};

export const EVIDENCE_CRITERIA: Record<EvidenceStatus, string> = {
  SUPPORTED: 'All major statements and instructions are directly substantiated by provided context or verified facts.',
  PLAUSIBLE_BUT_UNSUPPORTED: 'Statements appear believable and plausible, but are not directly confirmed by the provided evidence.',
  CONTRADICTED: 'Statements directly conflict with facts established in the provided context.',
  UNCERTAIN: 'Information is incomplete or conflicting, making factual verification impossible.',
};

export const DIAGRAM_LENS_CRITERIA: Record<DiagramLensType, string> = {
  architecture: 'System parts, boundaries, layers, components, and static relationships.',
  workflow: 'Sequential steps, decision gates, and the path from trigger to completion.',
  sequence: 'Message exchanges between actors/services in chronological time order.',
  dataflow: 'Information ingestion, transformation, storage, and movement pipelines.',
  lifecycle: 'Entity state transitions, retries, recovery, and status transitions.',
};

export const TECHNICAL_WRITING_RULES = `
Technical Writing Quality Principles:
1. Scanability: Use informative headings, short paragraphs (<= 4 sentences), and bulleted lists.
2. Actionable Language: Start procedure steps with imperative active verbs (e.g. "Configure", "Run", "Verify").
3. Explicit Prerequisites: Always specify required permissions, tools, versions, and configurations upfront.
4. Avoid Vague Pronouns: Minimize ambiguous "this", "that", "it" references without explicit antecedents.
5. Verification Steps: Every major procedural section should tell the reader how to confirm success.
6. Error & Edge Cases: Explicitly warn about common failure modes and provide remediation steps.
`;
