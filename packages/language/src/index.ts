import { createBuntyId, type BuntyId } from "../../contracts/src/index.js";
import { type CurrentIntentType, type BehavioralSignal, classifyBehavioralSignals } from "../../memory/src/index.js";

export type LanguageCode =
  | "en"
  | "te-Latn"
  | "hi-Latn"
  | "ta-Latn"
  | "ms"
  | "sa-Latn"
  | "el"
  | "grc"
  | "unknown";

export type ScriptCode = "Latn" | "Deva" | "Telu" | "Taml" | "Grek" | "Mixed" | "Unknown";

export type LanguageEra = "MODERN" | "CONTEMPORARY_SLANG" | "HISTORICAL" | "ARCHAIC" | "CLASSICAL" | "UNKNOWN";

export type LanguageResourceType =
  | "GENERAL_DICTIONARY"
  | "DOMAIN_GLOSSARY"
  | "PROJECT_GLOSSARY"
  | "USER_VOCABULARY"
  | "SLANG_LEXICON"
  | "TRANSLITERATION_RESOURCE"
  | "HISTORICAL_DICTIONARY"
  | "TECHNICAL_DICTIONARY"
  | "LANGUAGE_MODEL"
  | "FUTURE_PROVIDER";

export type ProtectedSpanType =
  | "BUNTY_TERM"
  | "ID"
  | "ERROR_CODE"
  | "FILE_PATH"
  | "URL"
  | "CODE"
  | "COMMAND"
  | "DATABASE_IDENTIFIER"
  | "QUOTED_EVIDENCE";

export interface LanguageResource {
  readonly id: BuntyId<"SRC">;
  readonly type: LanguageResourceType;
  readonly language: LanguageCode | "multi";
  readonly era: LanguageEra;
  readonly scope: "GLOBAL" | "PROJECT" | "USER";
  readonly projectId?: BuntyId<"PRJ">;
  readonly version: string;
  readonly description: string;
  readonly entries?: Readonly<Record<string, string>>;
  readonly available: boolean;
}

export interface ProtectedSpan {
  readonly type: ProtectedSpanType;
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

export interface LanguageObservation {
  readonly language: LanguageCode;
  readonly script: ScriptCode;
  readonly era: LanguageEra;
  readonly confidence: number;
  readonly resourceIds: readonly BuntyId<"SRC">[];
}

export interface SemanticReconstruction {
  readonly canonicalText: string;
  readonly currentIntent: CurrentIntentType;
  readonly behavioralSignals: readonly BehavioralSignal[];
  readonly confidence?: number;
  readonly intentConfidence?: number;
  readonly ambiguity: "NONE" | "LOW" | "REQUIRES_CLARIFICATION";
  readonly protectedSpans: readonly ProtectedSpan[];
  readonly normalizedTerms: Readonly<Record<string, string>>;
  readonly notes: readonly string[];
}

export interface LanguageInterpretation {
  readonly rawInput: string;
  readonly protectedInput: string;
  readonly observations: readonly LanguageObservation[];
  readonly reconstruction: SemanticReconstruction;
  readonly providerStatus: "NOT_REQUIRED" | "UNAVAILABLE_FALLBACK" | "AVAILABLE";
  readonly voiceFutureContract: "ASR_TRANSCRIPT_TO_SAME_LANGUAGE_LAYER";
}

export interface VoiceFutureInput {
  readonly audioRef: string;
  readonly asrTranscript: string;
  readonly asrConfidence: number;
}

const TECHNICAL_TERMS = [
  "BUNTY",
  "Jev",
  "ADE",
  "Archaeon",
  "Kysely",
  "pgvector",
  "CTX-ID",
  "RUN-ID",
  "TASK-ID",
  "TRACE-ID",
  "JEV-J01",
  "jev-1.13.0",
];

const BUILTIN_CORRECTIONS: Readonly<Record<string, string>> = {
  waht: "what",
  proejct: "project",
  enahce: "enhance",
};

const BUILTIN_SLANG: Readonly<Record<string, string>> = {
  pls: "please",
  plz: "please",
  asap: "as soon as possible",
  btw: "by the way",
  idk: "I do not know",
};

const ROMANIZED_TERMS: Readonly<Record<string, string>> = {
  ippudu: "now",
  vaddu: "do not",
  chey: "do",
  karo: "do",
  pehle: "first",
  chahiye: "need",
  vendam: "do not",
  mudhal: "first",
  boleh: "can",
  jangan: "do not",
  dulu: "first",
};

export class LanguageResourceRegistry {
  private readonly resources = new Map<BuntyId<"SRC">, LanguageResource>();

  constructor(resources: readonly LanguageResource[] = defaultLanguageResources()) {
    for (const resource of resources) this.register(resource);
  }

  register(resource: LanguageResource): void {
    this.resources.set(resource.id, resource);
  }

  list(): readonly LanguageResource[] {
    return [...this.resources.values()];
  }

  byProject(projectId: BuntyId<"PRJ">): readonly LanguageResource[] {
    return this.list().filter((resource) => resource.scope !== "PROJECT" || resource.projectId === projectId);
  }
}

export class LanguageIntelligenceEngine {
  constructor(private readonly registry = new LanguageResourceRegistry()) {}

  interpret(input: { readonly text: string; readonly projectId?: BuntyId<"PRJ">; readonly providerAvailable?: boolean }): LanguageInterpretation {
    const rawInput = input.text;
    const protectedSpans = detectProtectedSpans(rawInput);
    const protectedInput = applyProtectedMarkers(rawInput, protectedSpans);
    const resources = input.projectId === undefined ? this.registry.list() : this.registry.byProject(input.projectId);
    const observations = observeLanguages(rawInput, resources);
    const normalized = normalizeText(rawInput, protectedSpans, resources);
    const reconstruction = reconstructSemantics(normalized, protectedSpans, observations);

    return {
      rawInput,
      protectedInput,
      observations,
      reconstruction,
      providerStatus: input.providerAvailable === false ? "UNAVAILABLE_FALLBACK" : "NOT_REQUIRED",
      voiceFutureContract: "ASR_TRANSCRIPT_TO_SAME_LANGUAGE_LAYER",
    };
  }

  interpretVoiceTranscript(input: VoiceFutureInput & { readonly projectId?: BuntyId<"PRJ"> }): LanguageInterpretation {
    return input.projectId === undefined
      ? this.interpret({ text: input.asrTranscript })
      : this.interpret({ text: input.asrTranscript, projectId: input.projectId });
  }

  registerResource(resource: LanguageResource): void {
    this.registry.register(resource);
  }
}

export function defaultLanguageResources(): readonly LanguageResource[] {
  return [
    {
      id: createBuntyId("SRC", "general dictionary"),
      type: "GENERAL_DICTIONARY",
      language: "en",
      era: "MODERN",
      scope: "GLOBAL",
      version: "phase2c-v1",
      description: "Small deterministic English correction resource.",
      entries: BUILTIN_CORRECTIONS,
      available: true,
    },
    {
      id: createBuntyId("SRC", "slang lexicon"),
      type: "SLANG_LEXICON",
      language: "multi",
      era: "CONTEMPORARY_SLANG",
      scope: "GLOBAL",
      version: "phase2c-v1",
      description: "Small extensible slang and abbreviation resource.",
      entries: BUILTIN_SLANG,
      available: true,
    },
    {
      id: createBuntyId("SRC", "romanized indic transliteration"),
      type: "TRANSLITERATION_RESOURCE",
      language: "multi",
      era: "MODERN",
      scope: "GLOBAL",
      version: "phase2c-v1",
      description: "Architecture-level Romanized Telugu/Hindi/Tamil/Malay handling resource.",
      entries: ROMANIZED_TERMS,
      available: true,
    },
    {
      id: createBuntyId("SRC", "sanskrit architecture"),
      type: "HISTORICAL_DICTIONARY",
      language: "sa-Latn",
      era: "CLASSICAL",
      scope: "GLOBAL",
      version: "phase2c-v1",
      description: "Architecture placeholder for Sanskrit provenance/confidence handling; not comprehensive.",
      available: true,
    },
    {
      id: createBuntyId("SRC", "greek historical architecture"),
      type: "HISTORICAL_DICTIONARY",
      language: "grc",
      era: "CLASSICAL",
      scope: "GLOBAL",
      version: "phase2c-v1",
      description: "Architecture placeholder for Ancient/Classical Greek distinction; not comprehensive.",
      available: true,
    },
  ];
}

function detectProtectedSpans(input: string): readonly ProtectedSpan[] {
  const spans: ProtectedSpan[] = [];
  const addMatches = (pattern: RegExp, type: ProtectedSpanType) => {
    for (const match of input.matchAll(pattern)) {
      if (match.index === undefined || match[0].length === 0) continue;
      spans.push({ type, value: match[0], start: match.index, end: match.index + match[0].length });
    }
  };

  for (const term of TECHNICAL_TERMS) {
    const index = input.indexOf(term);
    if (index >= 0) spans.push({ type: "BUNTY_TERM", value: term, start: index, end: index + term.length });
  }
  addMatches(/\b(?:ERR-[A-Z0-9-]+|JEV-J\d{2}|[A-Z]+-[A-Z0-9]{3,})\b/g, "ID");
  addMatches(/https?:\/\/[^\s]+/g, "URL");
  addMatches(/[A-Za-z]:\\[^\s]+|(?:\.{1,2}\/)?[\w.-]+\/[\w./-]+/g, "FILE_PATH");
  addMatches(/`[^`]+`/g, "CODE");
  addMatches(/"[^"]+"/g, "QUOTED_EVIDENCE");
  return mergeSpans(spans);
}

function mergeSpans(spans: readonly ProtectedSpan[]): readonly ProtectedSpan[] {
  return [...spans].sort((left, right) => left.start - right.start).filter((span, index, sorted) => index === 0 || span.start >= (sorted[index - 1]?.end ?? 0));
}

function applyProtectedMarkers(input: string, spans: readonly ProtectedSpan[]): string {
  let output = "";
  let cursor = 0;
  for (const span of spans) {
    output += input.slice(cursor, span.start);
    output += `<<<PROTECTED_${span.type}:${span.value}>>>`;
    cursor = span.end;
  }
  return output + input.slice(cursor);
}

function observeLanguages(input: string, resources: readonly LanguageResource[]): readonly LanguageObservation[] {
  const lower = input.toLowerCase();
  const observations: LanguageObservation[] = [];
  const add = (language: LanguageCode, script: ScriptCode, era: LanguageEra, confidence: number) => {
    observations.push({
      language,
      script,
      era,
      confidence,
      resourceIds: resources.filter((resource) => resource.language === language || resource.language === "multi").map((resource) => resource.id),
    });
  };

  if (/[α-ωΑ-Ω]/.test(input)) add("el", "Grek", lower.includes("λόγος") ? "CLASSICAL" : "MODERN", 0.74);
  if (/\b(dharma|karma|atma|veda|sanskrit)\b/.test(lower)) add("sa-Latn", "Latn", "CLASSICAL", 0.68);
  if (/\b(ippudu|vaddu|chey)\b/.test(lower)) add("te-Latn", "Latn", "MODERN", 0.86);
  if (/\b(karo|pehle|chahiye|nahi)\b/.test(lower)) add("hi-Latn", "Latn", "MODERN", 0.83);
  if (/\b(vendam|mudhal|seyy|pannu)\b/.test(lower)) add("ta-Latn", "Latn", "MODERN", 0.72);
  if (/\b(boleh|jangan|dulu|kerja)\b/.test(lower)) add("ms", "Latn", "MODERN", 0.78);
  if (/[a-zA-Z]/.test(input)) add("en", observations.length > 0 ? "Mixed" : "Latn", /\b(pls|asap|btw|idk)\b/.test(lower) ? "CONTEMPORARY_SLANG" : "MODERN", 0.9);
  if (observations.length === 0) add("unknown", "Unknown", "UNKNOWN", 0.2);
  return observations;
}

function normalizeText(input: string, spans: readonly ProtectedSpan[], resources: readonly LanguageResource[]): { readonly text: string; readonly terms: Readonly<Record<string, string>> } {
  const protectedValues = new Set(spans.map((span) => span.value));
  const resourceEntries = Object.assign({}, ...resources.map((resource) => resource.entries ?? {})) as Record<string, string>;
  const terms: Record<string, string> = {};
  const normalized = input
    .split(/(\s+)/)
    .map((part) => {
      if (/^\s+$/.test(part) || protectedValues.has(part)) return part;
      const bare = part.toLowerCase().replace(/[^a-z0-9_-]/g, "");
      const replacement = resourceEntries[bare];
      if (replacement === undefined) return part;
      terms[bare] = replacement;
      return part.replace(new RegExp(bare, "i"), replacement);
    })
    .join("");
  return { text: normalized, terms };
}

function reconstructSemantics(
  normalized: { readonly text: string; readonly terms: Readonly<Record<string, string>> },
  protectedSpans: readonly ProtectedSpan[],
  observations: readonly LanguageObservation[],
): SemanticReconstruction {
  const lower = normalized.text.toLowerCase();
  const notes: string[] = [];
  let canonicalText = normalized.text;
  let intent: CurrentIntentType = "UNKNOWN";
  let confidence: number | undefined;
  let intentConfidence: number | undefined;
  let ambiguity: SemanticReconstruction["ambiguity"] = "LOW";

  if (/\b(do not|don't|stop|no|vaddu|jangan|vendam|nahi)\b/.test(lower) && /\b(first|ui|frontend|dulu|pehle|mudhal)\b/.test(lower)) {
    canonicalText = "Stop current work and do UI first.";
    intent = "CORRECTION";
    confidence = 0.88;
    intentConfidence = 0.88;
    ambiguity = "NONE";
  } else if (/\bcontinue|resume\b/.test(lower)) {
    canonicalText = "Continue the referenced task.";
    intent = "CONTINUATION";
    confidence = 0.78;
    intentConfidence = 0.78;
  } else if (/\bwhat|project|enhance|please|as soon as possible\b/.test(lower)) {
    canonicalText = normalized.text;
    intent = "CLARIFICATION";
    confidence = 0.72;
    intentConfidence = 0.72;
  } else if (/\b(build|create|implement|fix|investigate|test|verify|research|analyze|compare|explain|review|audit)\b/.test(lower)) {
    canonicalText = normalized.text;
    intent = "NEW_GOAL";
    confidence = 0.82;
    intentConfidence = 0.82;
    ambiguity = "NONE";
  }

  if (/\bmaybe|thing|that one|it\b/.test(lower) && !/\b(rag|ui|project|task)\b/.test(lower)) {
    ambiguity = "REQUIRES_CLARIFICATION";
    confidence = Math.min(confidence ?? 1, 0.45);
    notes.push("Ambiguous reference requires clarification.");
  }
  if (/\bplease enhance\b/.test(lower) && lower.trim().split(/\s+/).length <= 3) {
    ambiguity = "LOW";
    notes.push("Incomplete but low-risk recoverable request.");
  }
  if (Object.keys(normalized.terms).length > 0) notes.push("Noisy or informal terms normalized with resource provenance.");
  if (protectedSpans.length > 0) notes.push("Protected technical spans preserved before normalization.");
  if (observations.some((item) => item.era === "CLASSICAL")) notes.push("Historical/classical interpretation is metadata-only with bounded confidence.");

  return {
    canonicalText,
    currentIntent: intent,
    behavioralSignals: classifyBehavioralSignals(canonicalText),
    ...(confidence === undefined ? {} : { confidence }),
    ...(intentConfidence === undefined ? {} : { intentConfidence }),
    ambiguity,
    protectedSpans,
    normalizedTerms: normalized.terms,
    notes,
  };
}
