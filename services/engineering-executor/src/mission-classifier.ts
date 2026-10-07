import type { EngineeringMissionType, MissionClassification } from "./types.js";

const constraintStart = /^(?:please\s+)?(?:do not|don't|dont|never|must not|should not|avoid|no\s|not\s|only\s|work only|make the smallest|keep the change|small problem|if the fix|before changing|stop\b)/i;
const processStart = /^(?:please\s+)?(?:first\s+|then\s+|finally\s+|also\s+)?(?:reproduce|inspect|run|verify|independently|report|return|identify|estimate|review|check|test|confirm|explain|analy[sz]e)\b/i;
const descriptionStart = /^(?:current problem|context|background|problem|note|examples?(?: include)?|for example|e\.g\.)\b/i;

const signalPatterns = {
  defectEvidence: /\b(fail(?:s|ing|ed|ure|ures)?|broken|crash(?:es|ing)?|errors?|exceptions?|regress(?:ion|ions|ed)?|bugs?|defects?|incorrect(?:ly)?|wrong (?:result|value|output|total)|does not work|doesn't work|issues?)\b/i,
  repairVerb: /\b(fix(?:es|ed)?|repair|debug|resolve|diagnose|patch)\b/i,
  additiveVerb: /\b(add|adds|implement|create|introduce|support|build|expose|provide|enable|allow)\b/i,
  improveVerb: /\b(improve|enhance|extend|upgrade|refine|polish|simplify|make)\b/i,
  additionResult: /\b(?:so (?:that )?(?:it|they|the \w+|users?) (?:shows?|displays?|includes?|supports?|lists?|exposes?|returns?|gets?)|(?:shows?|displays?|includes?) (?:a|an|the) (?:new |human[- ]readable |plain[- ]english )?\w+|\badd(?:s|ing)? (?:a|an|the)?\s?\w+)/i,
  uxObject: /\b(ui|ux|page|pages|screen|view|views|layout|labels?|readable|human[- ]readable|understand(?:able)?|clear(?:er)?|usability|accessib\w*|display|presentation|wording|copy|confusing)\b/i,
  clarityGoal: /\b(easier|clearer|simpler|more readable|less confusing|understand(?:able)?|intuitive|friendlier)\b/i,
  behaviorPreserving: /\b(without changing (?:the |its |any )?(?:behaviou?r|output|functionality|results?|api)|same behaviou?r|behaviou?r[- ]preserving|no behaviou?r change)\b/i,
  refactorVerb: /\b(refactor|restructure|reorgani[sz]e|clean up|deduplicate|extract|rename|modulari[sz]e|split up)\b/i,
  performance: /\b(latency|performance|faster|speed(?: up)?|slow(?:er|ness)?|throughput|memory usage|optimi[sz]e|cach(?:e|ing))\b/i,
  security: /\b(vulnerab\w*|xss|sql injection|injection flaw|csrf|exploit|cve-\d+|security (?:hole|issue|bug|flaw|fix)|unsanitized|sanitiz\w*|insecure)\b/i,
  newCapability: /\b(?:add|implement|create|introduce|build|expose|provide)\s+(?:a|an|the)?\s*(?:new\s+)?(?:[\w-]+\s+){0,3}?(?:command|subcommand|endpoint|api|route|page|screen|integration|cli|tool|workflow|service|dashboard|webhook|feature)s?\b/i,
  existingTarget: /\b(?:to|in|on|for|of) (?:the |all |each |every |one |our |existing |bunty'?s? )?[a-z][\w/-]*(?: [a-z][\w/-]*)?\b/i,
} as const;

const universalTarget = /\b(everything|anything|all of it|the whole (?:app|thing|project|system|repo(?:sitory)?)|the entire (?:app|project|system|codebase)|it all|things|stuff)\b/i;
const intensifierOnly = /\b(much|way|a lot|so much|really|super)?\s*(better|nicer|good|great|awesome|perfect|amazing|cool)\b/i;
const concreteNoun = /\b(page|pages|record|records|view|screen|component|function|helper|module|test|tests|endpoint|api|route|file|class|method|field|button|label|summary|title|report|record page|evidence|document|chunk|source|memory|approval|mission|timeline|panel|card|table|list|query|retrieval|cache|parser|formatter|price|pricing|inventory|cart|money|total|discount|currency|format\w*)\b|`[^`]+`|\b[\w-]+\.(?:[cm]?[jt]sx?|css|json)\b|\b[a-z]+[A-Z]\w+\b/;

export function splitSentences(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'`(])|\n+|;\s+/)
    .map((sentence) => sentence.trim().replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((sentence) => sentence.length > 0);
}

export function isConstraintSentence(sentence: string): boolean {
  return constraintStart.test(sentence.trim());
}

export function isProcessSentence(sentence: string): boolean {
  return processStart.test(sentence.trim()) && !/\b(so (?:that )?it|shows?|displays?|adds?)\b/i.test(sentence);
}

export function isDescriptionSentence(sentence: string): boolean {
  return descriptionStart.test(sentence.trim());
}

export function classifyEngineeringMission(goal: string): MissionClassification {
  const sentences = splitSentences(goal);
  const constraints = sentences.filter(isConstraintSentence);
  const behaviourClause = goal.match(signalPatterns.behaviorPreserving)?.[0];
  if (behaviourClause && !constraints.some((item) => item.includes(behaviourClause))) constraints.push(behaviourClause);
  const positive = sentences.filter((sentence) => !isConstraintSentence(sentence) && !isDescriptionSentence(sentence));
  const requirementSentences = positive.filter((sentence) => !isProcessSentence(sentence));
  const intentSentences = requirementSentences.length > 0 ? requirementSentences : positive;
  const intent = intentSentences.join(" ").replace(/\s+/g, " ").trim();
  const text = intent.toLowerCase();
  const whole = goal.toLowerCase();

  const has = (name: keyof typeof signalPatterns, source = text) => signalPatterns[name].test(source);
  const signals: string[] = [];
  const note = (name: string, present: boolean) => {
    if (present) signals.push(name);
    return present;
  };
  const defect = note("defect-evidence", has("defectEvidence"));
  const repair = note("repair-verb", has("repairVerb"));
  const additive = note("additive-verb", has("additiveVerb"));
  const improve = note("improve-verb", has("improveVerb"));
  const addition = note("adds-new-content", has("additionResult"));
  const ux = note("ux-object", has("uxObject"));
  const clarity = note("clarity-goal", has("clarityGoal"));
  const preserving = note("behaviour-preserving", has("behaviorPreserving", whole));
  const refactor = note("refactor-verb", has("refactorVerb"));
  const performance = note("performance", has("performance"));
  const security = note("security", has("security"));
  const existing = note("existing-target", has("existingTarget"));
  const capability = note("new-capability", has("newCapability"));
  const hardFailure = /\b(fail(?:s|ing|ed|ure)?|broken|crash\w*|exception|regress\w*|bugs?|defects?|incorrect|errors?)\b/i.test(text);
  const uxDefectOnly = repair && ux && !hardFailure;

  let type: EngineeringMissionType | undefined;
  if (security && (repair || defect)) type = "SECURITY_FIX";
  else if (performance && (preserving || /\b(reduce|improve|faster|speed|lower|cut)\b/.test(text))) type = "PERFORMANCE";
  else if (refactor && !addition) type = "REFACTOR";
  else if (repair && defect && !uxDefectOnly && !(addition && !hardFailure)) type = "BUG_FIX";
  else if (capability && !improve) type = "FEATURE";
  else if (addition && (improve || (additive && existing))) type = "ENHANCEMENT";
  else if (ux && (clarity || improve || uxDefectOnly)) type = "UX_IMPROVEMENT";
  else if (additive && existing && /\b(to|in|on)\b/.test(text)) type = "ENHANCEMENT";
  else if (additive) type = "FEATURE";
  else if (improve && existing) type = "ENHANCEMENT";
  else if (defect && !additive && !improve) type = "BUG_FIX";

  const resolved: EngineeringMissionType = type ?? "ENHANCEMENT";
  const flow = resolved === "BUG_FIX" || resolved === "SECURITY_FIX" ? "BUG_FIX" : "BOUNDED_CHANGE";
  const clarification = flow === "BOUNDED_CHANGE" ? clarificationReason(intent, type) : undefined;
  const corroboration = signals.length;
  return {
    type: resolved,
    flow,
    confidence: type ? Math.min(0.95, 0.5 + corroboration * 0.08) : 0.2,
    signals,
    intent: intent || goal.trim(),
    constraints,
    ...(clarification ? { clarification } : {}),
  };
}

function clarificationReason(intent: string, type: EngineeringMissionType | undefined): string | undefined {
  const words = intent.split(/\s+/).filter(Boolean);
  if (words.length < 4) return "The request is too short to identify what should change. Name the page, module or behaviour and the expected result.";
  const concrete = concreteNoun.test(intent);
  if (universalTarget.test(intent) && !concrete) return "The request targets everything without naming a specific page, module or behaviour. Name one concrete target and the measurable result you expect.";
  if (intensifierOnly.test(intent) && !concrete) return "The request asks for something to be better without saying what or how it should change. Describe the concrete target and the expected behaviour.";
  if (!type) return "The request does not describe a fix, feature, enhancement, refactor or performance goal BUNTY can verify. Describe the expected behaviour.";
  if (!concrete) return "The request does not name a concrete page, module, record or behaviour to change. Name the target so the change can stay small and verifiable.";
  return undefined;
}

export function missionTypeLabel(type: EngineeringMissionType): string {
  return {
    BUG_FIX: "Bug fix",
    FEATURE: "Feature",
    ENHANCEMENT: "Enhancement",
    UX_IMPROVEMENT: "UX improvement",
    REFACTOR: "Refactor",
    PERFORMANCE: "Performance",
    SECURITY_FIX: "Security fix",
  }[type];
}
