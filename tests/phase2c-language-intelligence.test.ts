import assert from "node:assert/strict";
import test from "node:test";
import { createBuntyId } from "../packages/contracts/src/index.js";
import { LanguageIntelligenceEngine, LanguageResourceRegistry, defaultLanguageResources, type LanguageResource } from "../packages/language/src/index.js";

const engine = new LanguageIntelligenceEngine();

test("phase2c language: raw input is preserved exactly", () => {
  const raw = "waht is BUNTY CTX-ID?";
  const result = engine.interpret({ text: raw });
  assert.equal(result.rawInput, raw);
});

test("phase2c language: clear English build command has measured language and intent confidence", () => {
  const result = engine.interpret({ text: "Build Phase 2E BUNTY Command Center UI from verified runtime state only." });
  const english = result.observations.find((item) => item.language === "en");
  assert.equal(english?.confidence, 0.9);
  assert.equal(result.reconstruction.currentIntent, "NEW_GOAL");
  assert.equal(result.reconstruction.ambiguity, "NONE");
  assert.equal(result.reconstruction.confidence, 0.82);
  assert.equal(result.reconstruction.intentConfidence, 0.82);
});

test("phase2c language: noisy English spelling normalizes without corrupting technical terms", () => {
  const result = engine.interpret({ text: "waht proejct should enahce BUNTY CTX-ID?" });
  assert.equal(result.reconstruction.normalizedTerms.waht, "what");
  assert.equal(result.reconstruction.normalizedTerms.proejct, "project");
  assert.equal(result.reconstruction.normalizedTerms.enahce, "enhance");
  assert.equal(result.protectedInput.includes("BUNTY"), true);
  assert.equal(result.protectedInput.includes("CTX-ID"), true);
});

test("phase2c language: shortcuts and abbreviations are handled", () => {
  const result = engine.interpret({ text: "pls enhance project asap" });
  assert.equal(result.reconstruction.normalizedTerms.pls, "please");
  assert.equal(result.reconstruction.normalizedTerms.asap, "as soon as possible");
});

test("phase2c language: slang handling is extensible", () => {
  const registry = new LanguageResourceRegistry(defaultLanguageResources());
  registry.register({
    id: createBuntyId("SRC", "project slang shipit"),
    type: "SLANG_LEXICON",
    language: "en",
    era: "CONTEMPORARY_SLANG",
    scope: "PROJECT",
    projectId: createBuntyId("PRJ", "slang project"),
    version: "test",
    description: "Project slang",
    entries: { shipit: "approve deployment" },
    available: true,
  });
  const scoped = new LanguageIntelligenceEngine(registry).interpret({ text: "shipit", projectId: createBuntyId("PRJ", "slang project") });
  assert.equal(scoped.reconstruction.normalizedTerms.shipit, "approve deployment");
});

test("phase2c language: romanized Telugu correction maps to current intent", () => {
  const result = engine.interpret({ text: "rag ippudu vaddu first ui complete chey" });
  assert.equal(result.observations.some((item) => item.language === "te-Latn"), true);
  assert.equal(result.reconstruction.currentIntent, "CORRECTION");
  assert.match(result.reconstruction.canonicalText, /UI first/);
});

test("phase2c language: English and Telugu code switching is observed", () => {
  const result = engine.interpret({ text: "BUNTY rag ippudu vaddu, UI first please" });
  assert.equal(result.observations.some((item) => item.script === "Mixed"), true);
  assert.equal(result.reconstruction.currentIntent, "CORRECTION");
});

test("phase2c language: romanized Hindi and Hindi-English intent are handled", () => {
  const result = engine.interpret({ text: "rag nahi pehle ui karo" });
  assert.equal(result.observations.some((item) => item.language === "hi-Latn"), true);
  assert.equal(result.reconstruction.currentIntent, "CORRECTION");
});

test("phase2c language: Malay and English are handled", () => {
  const result = engine.interpret({ text: "jangan rag dulu, UI first" });
  assert.equal(result.observations.some((item) => item.language === "ms"), true);
  assert.equal(result.reconstruction.currentIntent, "CORRECTION");
});

test("phase2c language: romanized Tamil support is architecture-bounded", () => {
  const result = engine.interpret({ text: "rag vendam mudhal ui pannu" });
  assert.equal(result.observations.some((item) => item.language === "ta-Latn"), true);
  assert.equal(result.reconstruction.currentIntent, "CORRECTION");
});

test("phase2c language: incomplete low-risk message is recoverable", () => {
  const result = engine.interpret({ text: "please enhance" });
  assert.equal(result.reconstruction.ambiguity, "LOW");
  assert.equal(result.reconstruction.notes.some((note) => note.includes("Incomplete")), true);
});

test("phase2c language: ambiguous message requires clarification", () => {
  const result = engine.interpret({ text: "maybe do that one" });
  assert.equal(result.reconstruction.ambiguity, "REQUIRES_CLARIFICATION");
  assert.equal((result.reconstruction.confidence ?? 1) < 0.6, true);
});

test("phase2c language: protected technical identifiers are preserved", () => {
  const input = "Fix JEV-J01 in jev-1.13.0 at C:\\repo\\file.ts and keep https://example.com ERR-BUNTY-2042";
  const result = engine.interpret({ text: input });
  for (const value of ["JEV-J01", "jev-1.13.0", "C:\\repo\\file.ts", "https://example.com", "ERR-BUNTY-2042"]) {
    assert.equal(result.protectedInput.includes(value), true);
  }
});

test("phase2c language: BUNTY/Jev/ADE/Archaeon terms are protected", () => {
  const result = engine.interpret({ text: "BUNTY Jev ADE Archaeon Kysely pgvector RUN-ID TASK-ID TRACE-ID" });
  for (const term of ["BUNTY", "Jev", "ADE", "Archaeon", "Kysely", "pgvector", "RUN-ID", "TASK-ID", "TRACE-ID"]) {
    assert.equal(result.protectedInput.includes(term), true);
  }
});

test("phase2c language: project glossary isolation works", () => {
  const projectA = createBuntyId("PRJ", "project a");
  const projectB = createBuntyId("PRJ", "project b");
  const glossary: LanguageResource = {
    id: createBuntyId("SRC", "project glossary pulse"),
    type: "PROJECT_GLOSSARY",
    language: "en",
    era: "MODERN",
    scope: "PROJECT",
    projectId: projectA,
    version: "test",
    description: "Project A glossary",
    entries: { pulse: "Service Beacon" },
    available: true,
  };
  const registry = new LanguageResourceRegistry([...defaultLanguageResources(), glossary]);
  const custom = new LanguageIntelligenceEngine(registry);
  assert.equal(custom.interpret({ text: "pulse", projectId: projectA }).reconstruction.normalizedTerms.pulse, "Service Beacon");
  assert.equal(custom.interpret({ text: "pulse", projectId: projectB }).reconstruction.normalizedTerms.pulse, undefined);
});

test("phase2c language: resource registry accepts future provider without core intent changes", () => {
  const registry = new LanguageResourceRegistry();
  registry.register({
    id: createBuntyId("SRC", "future provider"),
    type: "FUTURE_PROVIDER",
    language: "multi",
    era: "UNKNOWN",
    scope: "GLOBAL",
    version: "future",
    description: "Future language provider contract",
    available: false,
  });
  assert.equal(registry.list().some((resource) => resource.type === "FUTURE_PROVIDER"), true);
});

test("phase2c language: provider unavailable fallback remains deterministic", () => {
  const result = engine.interpret({ text: "waht proejct", providerAvailable: false });
  assert.equal(result.providerStatus, "UNAVAILABLE_FALLBACK");
  assert.equal(result.reconstruction.normalizedTerms.waht, "what");
});

test("phase2c language: unknown words do not create false certainty", () => {
  const result = engine.interpret({ text: "flarn blorpt zednok" });
  assert.equal(result.reconstruction.currentIntent, "UNKNOWN");
  assert.equal(result.reconstruction.confidence, undefined);
  assert.equal(result.reconstruction.intentConfidence, undefined);
});

test("phase2c language: Sanskrit architecture carries classical metadata", () => {
  const result = engine.interpret({ text: "dharma and veda reference" });
  const sanskrit = result.observations.find((item) => item.language === "sa-Latn");
  assert.equal(sanskrit?.era, "CLASSICAL");
  assert.equal(result.reconstruction.notes.some((note) => note.includes("Historical/classical")), true);
});

test("phase2c language: Greek modern and historical architecture metadata is represented", () => {
  const result = engine.interpret({ text: "λόγος" });
  assert.equal(result.observations.some((item) => item.language === "el" && item.script === "Grek"), true);
  assert.equal(result.observations.some((item) => item.era === "CLASSICAL"), true);
});

test("phase2c language: equivalent intent across multiple languages canonicalizes", () => {
  const telugu = engine.interpret({ text: "rag ippudu vaddu first ui complete chey" });
  const hindi = engine.interpret({ text: "rag nahi pehle ui karo" });
  const malay = engine.interpret({ text: "jangan rag dulu, UI first" });
  assert.equal(telugu.reconstruction.currentIntent, hindi.reconstruction.currentIntent);
  assert.equal(hindi.reconstruction.currentIntent, malay.reconstruction.currentIntent);
  assert.equal(telugu.reconstruction.canonicalText, "Stop current work and do UI first.");
});

test("phase2c language: language and behavioral signal integration works", () => {
  const result = engine.interpret({ text: "no rag ippudu vaddu first ui chey" });
  assert.equal(result.reconstruction.behavioralSignals.includes("CORRECTION"), true);
});

test("phase2c language: future voice uses same semantic layer", () => {
  const result = engine.interpretVoiceTranscript({ audioRef: "audio://future", asrTranscript: "rag nahi pehle ui karo", asrConfidence: 0.9 });
  assert.equal(result.voiceFutureContract, "ASR_TRANSCRIPT_TO_SAME_LANGUAGE_LAYER");
  assert.equal(result.reconstruction.currentIntent, "CORRECTION");
});
