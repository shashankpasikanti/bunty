import { createHash } from "node:crypto";
import { createBuntyId, type BuntyId } from "../../contracts/src/index.js";
import {
  type AuthorizationScope,
  type EvidenceItem,
  type EvidenceSensitivity,
  type EvidenceTrustLevel,
  type SourceReference,
  isScopeAuthorized,
  sanitizeEvidenceContent,
  stableEvidenceHash,
} from "../../evidence/src/index.js";
import { type ContextCandidate, assembleContextPackage } from "../../context/src/index.js";
import { containsPromptInjection } from "../../security/src/index.js";

export type DocumentStatus = "INGESTED" | "PARTIAL" | "FAILED" | "REJECTED" | "ARCHIVED" | "DELETED";
export type SourceKind = "PROJECT_DOCUMENT" | "EXTERNAL_DOCUMENT" | "TOOL_RESULT" | "POLICY";
export type ChunkKind = "DOCUMENT" | "HEADING" | "SECTION" | "PARAGRAPH" | "TABLE";

export interface RagSourceRecord {
  readonly id: BuntyId<"SRC">;
  readonly title: string;
  readonly kind: SourceKind;
  readonly ref: string;
  readonly authorizationScope: AuthorizationScope;
  readonly trustLevel: EvidenceTrustLevel;
  readonly sensitivity: EvidenceSensitivity;
  readonly registeredAt: string;
}

export interface RagDocumentInput {
  readonly source: RagSourceRecord;
  readonly title: string;
  readonly content: string;
  readonly mimeType: "text/markdown" | "text/plain";
  readonly version: string;
  readonly parserVersion?: string;
  readonly chunkingVersion?: string;
  readonly metadataVersion?: string;
  readonly capturedAt: string;
  readonly asOf: string;
}

export interface RagDocumentRecord {
  readonly id: BuntyId<"DOC">;
  readonly sourceId: BuntyId<"SRC">;
  readonly title: string;
  readonly version: string;
  readonly status: DocumentStatus;
  readonly mimeType: string;
  readonly contentHash: string;
  readonly parserVersion: string;
  readonly chunkingVersion: string;
  readonly metadataVersion: string;
  readonly metadataHash: string;
  readonly previousDocumentId?: BuntyId<"DOC">;
  readonly archivedAt?: string;
  readonly deletedAt?: string;
  readonly capturedAt: string;
  readonly asOf: string;
  readonly parseFailures: readonly string[];
  readonly current: boolean;
}

export interface RagChunkRecord {
  readonly id: BuntyId<"CHUNK">;
  readonly documentId: BuntyId<"DOC">;
  readonly sourceId: BuntyId<"SRC">;
  readonly parentChunkId?: BuntyId<"CHUNK">;
  readonly order: number;
  readonly kind: ChunkKind;
  readonly headingPath: readonly string[];
  readonly content: string;
  readonly contentHash: string;
  readonly tokenCount: number;
  readonly location: string;
  readonly parserVersion: string;
  readonly chunkingVersion: string;
  readonly indexVersion: string;
  readonly authorizationScope: AuthorizationScope;
  readonly trustLevel: EvidenceTrustLevel;
  readonly sensitivity: EvidenceSensitivity;
  readonly documentVersion: string;
  readonly current: boolean;
}

export interface EmbeddingModelRef {
  readonly provider: string;
  readonly model: string;
  readonly modelVersion: string;
  readonly dimensions: number;
}

export interface RagIndexRecord {
  readonly id: BuntyId<"INDEX">;
  readonly version: string;
  readonly embedding: EmbeddingModelRef;
  readonly createdAt: string;
}

export interface EmbeddedChunk {
  readonly chunkId: BuntyId<"CHUNK">;
  readonly indexId: BuntyId<"INDEX">;
  readonly model: EmbeddingModelRef;
  readonly generatedAt: string;
  readonly embedding: readonly number[];
}

export interface EmbeddingProvider {
  readonly model: EmbeddingModelRef;
  embed(text: string): readonly number[];
}

export interface RetrievalFilter {
  readonly sourceIds?: readonly BuntyId<"SRC">[];
  readonly documentIds?: readonly BuntyId<"DOC">[];
  readonly currentOnly?: boolean;
  readonly sensitivity?: readonly EvidenceSensitivity[];
}

export interface RetrievalQuery {
  readonly query: string;
  readonly authorizationScope: AuthorizationScope;
  readonly filters?: RetrievalFilter;
  readonly topK: number;
  readonly runId: BuntyId<"RUN">;
  readonly taskId: BuntyId<"TASK">;
  readonly traceId: BuntyId<"TRACE">;
}

export interface RetrievalResult {
  readonly chunk: RagChunkRecord;
  readonly source: RagSourceRecord;
  readonly document: RagDocumentRecord;
  readonly lexicalScore: number;
  readonly denseScore: number;
  readonly hybridScore: number;
  readonly lexicalRank?: number;
  readonly denseRank?: number;
  readonly citation: SourceReference;
}

export interface RetrievalTelemetry {
  readonly queryHash: string;
  readonly candidateCount: number;
  readonly authorizedCandidateCount: number;
  readonly lexicalHitCount: number;
  readonly denseHitCount: number;
  readonly returnedCount: number;
  readonly excludedUnauthorizedCount: number;
  readonly indexId: BuntyId<"INDEX">;
  readonly exactIdHitCount: number;
}

export interface RetrievalResponse {
  readonly results: readonly RetrievalResult[];
  readonly telemetry: RetrievalTelemetry;
}

export type VectorValidationIssue = "MISSING_EMBEDDING" | "DIMENSION_MISMATCH" | "NULL_VECTOR" | "CORRUPTED_VECTOR" | "STALE_INDEX_VERSION" | "DUPLICATE_VECTOR";

export interface VectorValidationResult {
  readonly valid: boolean;
  readonly issues: readonly VectorValidationIssue[];
}

export interface ReindexInput {
  readonly documentId: BuntyId<"DOC">;
  readonly version: string;
  readonly parserVersion?: string;
  readonly chunkingVersion?: string;
  readonly metadataVersion?: string;
  readonly capturedAt: string;
  readonly asOf: string;
}

export interface GoldenEvalCase {
  readonly id: string;
  readonly query: string;
  readonly expectedChunkIds: readonly BuntyId<"CHUNK">[];
  readonly forbiddenSourceIds?: readonly BuntyId<"SRC">[];
}

export interface GoldenEvalResult {
  readonly recallAtK: number;
  readonly precisionAtK: number;
  readonly mrr: number;
  readonly citationSuccess: boolean;
  readonly authorizationCorrect: boolean;
  readonly groundedEvidenceSelected: boolean;
}

export class DeterministicEmbeddingProvider implements EmbeddingProvider {
  readonly model: EmbeddingModelRef;
  private readonly fail: boolean;

  constructor(input: { readonly provider?: string; readonly model?: string; readonly modelVersion?: string; readonly dimensions?: number; readonly fail?: boolean } = {}) {
    this.model = {
      provider: input.provider ?? "bunty-deterministic",
      model: input.model ?? "deterministic-hash-embedding",
      modelVersion: input.modelVersion ?? "phase2b-v1",
      dimensions: input.dimensions ?? 12,
    };
    this.fail = input.fail ?? false;
  }

  embed(text: string): readonly number[] {
    if (this.fail) {
      throw new Error("Embedding provider failed closed.");
    }
    if (text.trim().length === 0) {
      throw new Error("Cannot embed empty text.");
    }

    const vector = new Array<number>(this.model.dimensions).fill(0);
    for (const token of tokenize(text)) {
      const digest = createHash("sha256").update(token).digest();
      const index = (digest[0] ?? 0) % this.model.dimensions;
      const sign = (digest[1] ?? 0) % 2 === 0 ? 1 : -1;
      vector[index] = (vector[index] ?? 0) + sign * (1 + ((digest[2] ?? 0) % 5));
    }
    return normalizeVector(vector);
  }
}

export class BuntyRagFoundation {
  readonly index: RagIndexRecord;
  private readonly sources = new Map<BuntyId<"SRC">, RagSourceRecord>();
  private readonly documents = new Map<BuntyId<"DOC">, RagDocumentRecord>();
  private readonly chunks = new Map<BuntyId<"CHUNK">, RagChunkRecord>();
  private readonly embeddedChunks = new Map<BuntyId<"CHUNK">, EmbeddedChunk>();
  private readonly documentContents = new Map<BuntyId<"DOC">, string>();

  constructor(private readonly embeddingProvider: EmbeddingProvider, indexVersion = "rag-phase2b-v1") {
    this.index = {
      id: createBuntyId("INDEX", `${embeddingProvider.model.provider}-${embeddingProvider.model.model}-${embeddingProvider.model.modelVersion}-${indexVersion}`),
      version: indexVersion,
      embedding: embeddingProvider.model,
      createdAt: "2026-10-05T00:00:00.000Z",
    };
  }

  registerSource(input: Omit<RagSourceRecord, "registeredAt"> & { readonly registeredAt?: string }): RagSourceRecord {
    const source: RagSourceRecord = {
      ...input,
      registeredAt: input.registeredAt ?? "2026-10-05T00:00:00.000Z",
    };
    this.sources.set(source.id, source);
    return source;
  }

  ingestDocument(input: RagDocumentInput): { readonly document: RagDocumentRecord; readonly chunks: readonly RagChunkRecord[] } {
    if (!this.sources.has(input.source.id)) {
      this.registerSource(input.source);
    }

    const parserVersion = input.parserVersion ?? "parser-v1";
    const chunkingVersion = input.chunkingVersion ?? "chunking-v1";
    const metadataVersion = input.metadataVersion ?? "metadata-v1";
    const contentHash = stableEvidenceHash(input.content);
    const metadataHash = stableEvidenceHash(`${input.title}:${input.mimeType}:${parserVersion}:${chunkingVersion}:${metadataVersion}:${input.asOf}`);
    const documentId = createBuntyId("DOC", stableEvidenceHash(`${contentHash}:${input.source.id}:${input.version}:${parserVersion}:${chunkingVersion}:${metadataVersion}`));
    const parseFailures = validateDocumentInput(input);
    const status: DocumentStatus =
      parseFailures.some((failure) => failure.startsWith("REJECTED")) ? "REJECTED" : parseFailures.length > 0 ? "PARTIAL" : "INGESTED";

    let previousDocumentId: BuntyId<"DOC"> | undefined;
    for (const existing of this.documents.values()) {
      if (existing.sourceId === input.source.id && existing.title === input.title && existing.current) {
        previousDocumentId = existing.id;
        this.archiveDocument(existing.id);
      }
    }

    const documentBase: Omit<RagDocumentRecord, "previousDocumentId"> = {
      id: documentId,
      sourceId: input.source.id,
      title: input.title,
      version: input.version,
      status,
      mimeType: input.mimeType,
      contentHash,
      parserVersion,
      chunkingVersion,
      metadataVersion,
      metadataHash,
      capturedAt: input.capturedAt,
      asOf: input.asOf,
      parseFailures,
      current: status !== "REJECTED",
    };
    const document: RagDocumentRecord = {
      ...documentBase,
      ...(previousDocumentId === undefined ? {} : { previousDocumentId }),
    };
    this.documents.set(document.id, document);
    this.documentContents.set(document.id, input.content);

    if (status === "REJECTED") {
      return { document, chunks: [] };
    }

    const chunks = chunkDocument(document, input.source, input.content, this.index.version);
    for (const chunk of chunks) {
      this.chunks.set(chunk.id, chunk);
      const embedding = this.embeddingProvider.embed(chunk.content);
      if (embedding.length !== this.index.embedding.dimensions) {
        throw new Error("Embedding dimensions do not match index version.");
      }
      this.embeddedChunks.set(chunk.id, {
        chunkId: chunk.id,
        indexId: this.index.id,
        model: this.index.embedding,
        generatedAt: this.index.createdAt,
        embedding,
      });
    }

    return { document, chunks };
  }

  updateDocument(input: RagDocumentInput): { readonly document: RagDocumentRecord; readonly chunks: readonly RagChunkRecord[] } {
    return this.ingestDocument(input);
  }

  reindexDocument(input: ReindexInput): { readonly document: RagDocumentRecord; readonly chunks: readonly RagChunkRecord[] } {
    const prior = this.documents.get(input.documentId);
    const content = this.documentContents.get(input.documentId);
    if (prior === undefined || content === undefined) {
      throw new Error("Cannot reindex missing document.");
    }
    const source = this.sources.get(prior.sourceId);
    if (source === undefined) {
      throw new Error("Cannot reindex document with missing source.");
    }
    return this.ingestDocument({
      source,
      title: prior.title,
      content,
      mimeType: prior.mimeType === "text/markdown" ? "text/markdown" : "text/plain",
      version: input.version,
      parserVersion: input.parserVersion ?? prior.parserVersion,
      chunkingVersion: input.chunkingVersion ?? prior.chunkingVersion,
      metadataVersion: input.metadataVersion ?? prior.metadataVersion,
      capturedAt: input.capturedAt,
      asOf: input.asOf,
    });
  }

  archiveDocument(documentId: BuntyId<"DOC">): void {
    const document = this.documents.get(documentId);
    if (document === undefined || document.status === "DELETED") return;
    this.documents.set(documentId, { ...document, current: false, status: "ARCHIVED", archivedAt: "2026-10-06T00:00:00.000Z" });
    for (const chunk of this.chunks.values()) {
      if (chunk.documentId === documentId) {
        this.chunks.set(chunk.id, { ...chunk, current: false });
      }
    }
  }

  deleteDocument(documentId: BuntyId<"DOC">): void {
    const document = this.documents.get(documentId);
    if (document === undefined) return;
    this.documents.set(documentId, { ...document, current: false, status: "DELETED", deletedAt: "2026-10-06T00:00:00.000Z" });
    this.documentContents.delete(documentId);
    for (const chunk of this.chunks.values()) {
      if (chunk.documentId === documentId) {
        this.chunks.set(chunk.id, { ...chunk, current: false });
        this.embeddedChunks.delete(chunk.id);
      }
    }
  }

  retrieve(query: RetrievalQuery): RetrievalResponse {
    const queryEmbedding = this.embeddingProvider.embed(query.query);
    const tokens = tokenize(query.query);
    const candidates = [...this.chunks.values()].filter((chunk) => this.isCandidateAllowed(chunk, query));
    const excludedUnauthorizedCount = [...this.chunks.values()].filter((chunk) => !isScopeAuthorized(chunk.authorizationScope, query.authorizationScope)).length;
    const exactIdHits = this.findExactIdHits(query.query, candidates);

    if (exactIdHits.length > 0) {
      const results = exactIdHits.slice(0, query.topK).map((chunk, index) => this.toResult(chunk, 100 - index, 1, 100 - index, index + 1, index + 1));
      return {
        results,
        telemetry: {
          queryHash: stableEvidenceHash(query.query),
          candidateCount: this.chunks.size,
          authorizedCandidateCount: candidates.length,
          lexicalHitCount: results.length,
          denseHitCount: results.length,
          returnedCount: results.length,
          excludedUnauthorizedCount,
          indexId: this.index.id,
          exactIdHitCount: results.length,
        },
      };
    }

    const lexicalRanked = rankLexical(candidates, tokens);
    const denseRanked = rankDense(candidates, queryEmbedding, this.embeddedChunks);
    const fused = reciprocalRankFusion(lexicalRanked, denseRanked);

    const results = fused.slice(0, query.topK).map((ranked) => this.toResult(ranked.chunk, ranked.lexicalScore, ranked.denseScore, ranked.hybridScore, ranked.lexicalRank, ranked.denseRank));

    return {
      results,
      telemetry: {
        queryHash: stableEvidenceHash(query.query),
        candidateCount: this.chunks.size,
        authorizedCandidateCount: candidates.length,
        lexicalHitCount: lexicalRanked.filter((item) => item.score > 0).length,
        denseHitCount: denseRanked.filter((item) => item.score > 0).length,
        returnedCount: results.length,
        excludedUnauthorizedCount,
        indexId: this.index.id,
        exactIdHitCount: 0,
      },
    };
  }

  retrievalToEvidence(response: RetrievalResponse, query: RetrievalQuery): readonly EvidenceItem[] {
    return response.results.map((result, index) => {
      const { content, sanitization } = sanitizeEvidenceContent(result.chunk.content);
      return {
        id: createBuntyId("EVD", `${query.runId}-${result.chunk.id}-${index}`),
        kind: "OBSERVATION",
        source: result.citation,
        content,
        provenance: `Retrieved by BUNTY RAG index ${this.index.id} using hybrid lexical+dense retrieval.`,
        trustLevel: result.chunk.trustLevel,
        authorizationScope: result.chunk.authorizationScope,
        sensitivity: result.chunk.sensitivity,
        sanitization,
        linkage: {
          runId: query.runId,
          taskId: query.taskId,
          traceId: query.traceId,
        },
        supportsClaimId: createBuntyId("FND", `${query.query}-${result.chunk.id}`),
        confidence: Math.min(1, result.hybridScore),
      };
    });
  }

  evidenceToContextCandidates(evidence: readonly EvidenceItem[]): readonly ContextCandidate[] {
    return evidence.map((item) => {
      const injection = containsPromptInjection(item.content);
      const trustLevel: EvidenceTrustLevel = injection ? "UNTRUSTED_EVIDENCE" : item.trustLevel;
      return {
        id: `rag-evidence-${item.id}`,
        source: {
          sourceId: item.source.sourceId,
          evidenceId: item.id,
          title: item.source.title,
          ref: item.source.ref,
        },
        content: item.content,
        layer: injection ? "UNTRUSTED_EXTERNAL_EVIDENCE" : "RETRIEVED_EVIDENCE",
        stateKind: "CURRENT_TASK_STATE",
        trustLevel,
        sensitivity: item.sensitivity,
        authorizationScope: item.authorizationScope,
        freshness: "CURRENT",
        relevance: item.provenance,
        sanitizationState: item.sanitization.state === "REDACTED" ? "REDACTED" : "SANITIZED",
        evidence: item,
      };
    });
  }

  buildContextFromRetrieval(response: RetrievalResponse, query: RetrievalQuery, contextId: BuntyId<"CTX">) {
    const evidence = this.retrievalToEvidence(response, query);
    return assembleContextPackage({
      contextId,
      goalId: createBuntyId("GOAL", query.runId),
      runId: query.runId,
      taskId: query.taskId,
      traceId: query.traceId,
      authorizationScope: query.authorizationScope,
      tokenBudget: 1200,
      candidates: this.evidenceToContextCandidates(evidence),
    });
  }

  answerFromEvidence(response: RetrievalResponse, query: RetrievalQuery): { readonly answer: string; readonly citations: readonly SourceReference[]; readonly sufficient: boolean } {
    if (response.results.length === 0) {
      return {
        answer: "INSUFFICIENT_EVIDENCE",
        citations: [],
        sufficient: false,
      };
    }

    const top = response.results[0];
    if (top === undefined) {
      return {
        answer: "INSUFFICIENT_EVIDENCE",
        citations: [],
        sufficient: false,
      };
    }
    if (top.lexicalScore <= 0 && top.denseScore < 0.35) {
      return {
        answer: "INSUFFICIENT_EVIDENCE",
        citations: [],
        sufficient: false,
      };
    }

    return {
      answer: top.chunk.content,
      citations: response.results.map((result) => result.citation),
      sufficient: true,
    };
  }

  evaluate(cases: readonly GoldenEvalCase[], queryBase: Omit<RetrievalQuery, "query">): readonly GoldenEvalResult[] {
    return cases.map((item) => {
      const response = this.retrieve({ ...queryBase, query: item.query });
      const returnedIds = response.results.map((result) => result.chunk.id);
      const hits = returnedIds.filter((id) => item.expectedChunkIds.includes(id));
      const firstHitIndex = returnedIds.findIndex((id) => item.expectedChunkIds.includes(id));
      const forbiddenReturned = response.results.some((result) => item.forbiddenSourceIds?.includes(result.source.id));
      return {
        recallAtK: item.expectedChunkIds.length === 0 ? 1 : hits.length / item.expectedChunkIds.length,
        precisionAtK: returnedIds.length === 0 ? 0 : hits.length / returnedIds.length,
        mrr: firstHitIndex === -1 ? 0 : 1 / (firstHitIndex + 1),
        citationSuccess: response.results.every((result) => result.citation.sourceId === result.source.id && result.citation.integrityHash === result.chunk.contentHash),
        authorizationCorrect: !forbiddenReturned && response.telemetry.excludedUnauthorizedCount >= (item.forbiddenSourceIds?.length ?? 0),
        groundedEvidenceSelected: item.expectedChunkIds.length === 0 ? response.results.length === 0 || response.results.every((result) => result.hybridScore >= 0) : hits.length > 0,
      };
    });
  }

  getChunk(id: BuntyId<"CHUNK">): RagChunkRecord | undefined {
    return this.chunks.get(id);
  }

  listDocuments(): readonly RagDocumentRecord[] {
    return [...this.documents.values()];
  }

  listChunks(): readonly RagChunkRecord[] {
    return [...this.chunks.values()];
  }

  listEmbeddedChunks(): readonly EmbeddedChunk[] {
    return [...this.embeddedChunks.values()];
  }

  setChunkEmbeddingForValidation(chunkId: BuntyId<"CHUNK">, embedding: readonly number[], indexId = this.index.id): void {
    this.embeddedChunks.set(chunkId, {
      chunkId,
      indexId,
      model: this.index.embedding,
      generatedAt: this.index.createdAt,
      embedding,
    });
  }

  validateVectorState(chunkId: BuntyId<"CHUNK">): VectorValidationResult {
    const issues: VectorValidationIssue[] = [];
    const embedded = this.embeddedChunks.get(chunkId);
    if (embedded === undefined) return { valid: false, issues: ["MISSING_EMBEDDING"] };
    if (embedded.indexId !== this.index.id) issues.push("STALE_INDEX_VERSION");
    if (embedded.embedding.length !== this.index.embedding.dimensions) issues.push("DIMENSION_MISMATCH");
    if (embedded.embedding.length === 0 || embedded.embedding.every((value) => value === 0)) issues.push("NULL_VECTOR");
    if (embedded.embedding.some((value) => !Number.isFinite(value))) issues.push("CORRUPTED_VECTOR");
    const duplicate = [...this.embeddedChunks.values()].some(
      (candidate) => candidate.chunkId !== chunkId && candidate.indexId === embedded.indexId && vectorsEqual(candidate.embedding, embedded.embedding),
    );
    if (duplicate) issues.push("DUPLICATE_VECTOR");
    return { valid: issues.length === 0, issues };
  }

  private isCandidateAllowed(chunk: RagChunkRecord, query: RetrievalQuery): boolean {
    if (!isScopeAuthorized(chunk.authorizationScope, query.authorizationScope)) return false;
    if (query.filters?.currentOnly !== false && !chunk.current) return false;
    if (query.filters?.sourceIds !== undefined && !query.filters.sourceIds.includes(chunk.sourceId)) return false;
    if (query.filters?.documentIds !== undefined && !query.filters.documentIds.includes(chunk.documentId)) return false;
    if (query.filters?.sensitivity !== undefined && !query.filters.sensitivity.includes(chunk.sensitivity)) return false;
    return true;
  }

  private findExactIdHits(query: string, candidates: readonly RagChunkRecord[]): readonly RagChunkRecord[] {
    const ids = new Set(extractBuntyIds(query));
    if (ids.size === 0) return [];
    return candidates.filter((chunk) => ids.has(chunk.id) || ids.has(chunk.documentId) || ids.has(chunk.sourceId));
  }

  private toResult(
    chunk: RagChunkRecord,
    lexicalScore: number,
    denseScore: number,
    hybridScore: number,
    lexicalRank?: number,
    denseRank?: number,
  ): RetrievalResult {
    const source = this.sources.get(chunk.sourceId);
    const document = this.documents.get(chunk.documentId);
    if (source === undefined || document === undefined) {
      throw new Error("RAG index corruption: missing source or document for chunk.");
    }

    const result: RetrievalResult = {
      chunk,
      source,
      document,
      lexicalScore,
      denseScore,
      hybridScore,
      citation: {
        sourceId: source.id,
        sourceType: source.kind === "EXTERNAL_DOCUMENT" ? "EXTERNAL_DOCUMENT" : "PROJECT_DOCUMENT",
        title: `${document.title} / ${chunk.location}`,
        ref: `${source.ref}#${chunk.id}`,
        capturedAt: document.capturedAt,
        asOf: document.asOf,
        integrityHash: chunk.contentHash,
      },
    };
    return {
      ...result,
      ...(lexicalRank === undefined ? {} : { lexicalRank }),
      ...(denseRank === undefined ? {} : { denseRank }),
    };
  }
}

function validateDocumentInput(input: RagDocumentInput): readonly string[] {
  const failures: string[] = [];
  if (input.content.trim().length === 0) failures.push("REJECTED_EMPTY_CONTENT");
  if (input.content.length > 100_000) failures.push("REJECTED_OVERSIZED_INPUT");
  if (input.title.trim().length === 0) failures.push("PARTIAL_MISSING_TITLE");
  if (!["text/markdown", "text/plain"].includes(input.mimeType)) failures.push("REJECTED_UNSUPPORTED_MIME");
  return failures;
}

function chunkDocument(document: RagDocumentRecord, source: RagSourceRecord, content: string, indexVersion: string): readonly RagChunkRecord[] {
  const normalized = content.replace(/\r\n/g, "\n").replace(/\u0000/g, "");
  const chunks: RagChunkRecord[] = [];
  let order = 0;
  let currentHeadings: string[] = [];
  let currentParent: BuntyId<"CHUNK"> | undefined;
  let paragraphBuffer: string[] = [];

  const flushParagraph = () => {
    const paragraph = paragraphBuffer.join("\n").trim();
    paragraphBuffer = [];
    if (paragraph.length === 0) return;
    chunks.push(createChunk({
      document,
      source,
      indexVersion,
      ...(currentParent === undefined ? {} : { parentChunkId: currentParent }),
      order: order++,
      kind: paragraph.includes("|") ? "TABLE" : "PARAGRAPH",
      headingPath: currentHeadings,
      content: paragraph,
      location: currentHeadings.length > 0 ? currentHeadings.join(" > ") : "document",
    }));
  };

  for (const line of normalized.split("\n")) {
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading !== null) {
      flushParagraph();
      const marker = heading[1] ?? "#";
      const title = heading[2]?.trim() ?? "Untitled";
      const level = marker.length;
      currentHeadings = [...currentHeadings.slice(0, level - 1), title];
      const headingChunk = createChunk({
        document,
        source,
        indexVersion,
        order: order++,
        kind: level === 1 ? "HEADING" : "SECTION",
        headingPath: currentHeadings,
        content: title,
        location: currentHeadings.join(" > "),
      });
      chunks.push(headingChunk);
      currentParent = headingChunk.id;
      continue;
    }

    if (line.trim().length === 0) {
      flushParagraph();
      continue;
    }

    paragraphBuffer.push(line);
  }
  flushParagraph();

  if (chunks.length === 0) {
    chunks.push(createChunk({
      document,
      source,
      indexVersion,
      order: 0,
      kind: "DOCUMENT",
      headingPath: [],
      content: normalized,
      location: "document",
    }));
  }

  return chunks;
}

function createChunk(input: {
  readonly document: RagDocumentRecord;
  readonly source: RagSourceRecord;
  readonly indexVersion: string;
  readonly parentChunkId?: BuntyId<"CHUNK">;
  readonly order: number;
  readonly kind: ChunkKind;
  readonly headingPath: readonly string[];
  readonly content: string;
  readonly location: string;
}): RagChunkRecord {
  const contentHash = stableEvidenceHash(`${input.document.id}:${input.order}:${input.content}`);
  const base: Omit<RagChunkRecord, "parentChunkId"> = {
    id: createBuntyId("CHUNK", `${contentHash.slice(0, 12)}-${input.order}-${input.document.id}`),
    documentId: input.document.id,
    sourceId: input.source.id,
    order: input.order,
    kind: input.kind,
    headingPath: input.headingPath,
    content: input.content,
    contentHash,
    tokenCount: estimateTokens(input.content),
    location: input.location,
    parserVersion: input.document.parserVersion,
    chunkingVersion: input.document.chunkingVersion,
    indexVersion: input.indexVersion,
    authorizationScope: input.source.authorizationScope,
    trustLevel: input.source.trustLevel,
    sensitivity: input.source.sensitivity,
    documentVersion: input.document.version,
    current: input.document.current,
  };
  return {
    ...base,
    ...(input.parentChunkId === undefined ? {} : { parentChunkId: input.parentChunkId }),
  };
}

function rankLexical(chunks: readonly RagChunkRecord[], queryTokens: readonly string[]): readonly { readonly chunk: RagChunkRecord; readonly score: number; readonly rank: number }[] {
  return chunks
    .map((chunk) => {
      const contentTokens = tokenize(chunk.content);
      const contentSet = new Set(contentTokens);
      const score = queryTokens.reduce((sum, token) => sum + (contentSet.has(token) ? 1 : 0), 0) + exactPhraseBoost(chunk.content, queryTokens);
      return { chunk, score };
    })
    .sort((left, right) => right.score - left.score || left.chunk.order - right.chunk.order)
    .map((item, index) => ({ ...item, rank: index + 1 }));
}

function rankDense(
  chunks: readonly RagChunkRecord[],
  queryEmbedding: readonly number[],
  embeddedChunks: ReadonlyMap<BuntyId<"CHUNK">, EmbeddedChunk>,
): readonly { readonly chunk: RagChunkRecord; readonly score: number; readonly rank: number }[] {
  return chunks
    .map((chunk) => {
      const embedded = embeddedChunks.get(chunk.id);
      if (embedded === undefined) {
        throw new Error("Embedding missing for chunk; retrieval fails closed.");
      }
      if (embedded.embedding.length !== queryEmbedding.length) {
        throw new Error("Embedding dimension mismatch; retrieval fails closed.");
      }
      if (embedded.embedding.length === 0 || embedded.embedding.every((value) => value === 0)) {
        throw new Error("Embedding null vector; retrieval fails closed.");
      }
      if (embedded.embedding.some((value) => !Number.isFinite(value))) {
        throw new Error("Embedding corrupted vector; retrieval fails closed.");
      }
      return { chunk, score: cosineSimilarity(queryEmbedding, embedded.embedding) };
    })
    .sort((left, right) => right.score - left.score || left.chunk.order - right.chunk.order)
    .map((item, index) => ({ ...item, rank: index + 1 }));
}

function reciprocalRankFusion(
  lexicalRanked: readonly { readonly chunk: RagChunkRecord; readonly score: number; readonly rank: number }[],
  denseRanked: readonly { readonly chunk: RagChunkRecord; readonly score: number; readonly rank: number }[],
): readonly {
  readonly chunk: RagChunkRecord;
  readonly lexicalScore: number;
  readonly denseScore: number;
  readonly hybridScore: number;
  readonly lexicalRank?: number;
  readonly denseRank?: number;
}[] {
  const fused = new Map<BuntyId<"CHUNK">, { chunk: RagChunkRecord; lexicalScore: number; denseScore: number; hybridScore: number; lexicalRank?: number; denseRank?: number }>();
  const k = 60;

  for (const item of lexicalRanked) {
    const existing = fused.get(item.chunk.id) ?? { chunk: item.chunk, lexicalScore: 0, denseScore: 0, hybridScore: 0 };
    fused.set(item.chunk.id, {
      ...existing,
      lexicalScore: item.score,
      lexicalRank: item.rank,
      hybridScore: existing.hybridScore + 1 / (k + item.rank),
    });
  }

  for (const item of denseRanked) {
    const existing = fused.get(item.chunk.id) ?? { chunk: item.chunk, lexicalScore: 0, denseScore: 0, hybridScore: 0 };
    fused.set(item.chunk.id, {
      ...existing,
      denseScore: item.score,
      denseRank: item.rank,
      hybridScore: existing.hybridScore + 1 / (k + item.rank),
    });
  }

  return [...fused.values()].sort((left, right) => right.hybridScore - left.hybridScore || left.chunk.order - right.chunk.order);
}

function tokenize(text: string): readonly string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1);
}

function exactPhraseBoost(content: string, queryTokens: readonly string[]): number {
  if (queryTokens.length < 2) return 0;
  return content.toLowerCase().includes(queryTokens.join(" ")) ? 2 : 0;
}

function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index] ?? 0;
    const rightValue = right[index] ?? 0;
    dot += leftValue * rightValue;
    leftNorm += leftValue * leftValue;
    rightNorm += rightValue * rightValue;
  }
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

function vectorsEqual(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function extractBuntyIds(text: string): readonly string[] {
  return text.match(/\b[A-Z]+-[A-Z0-9]{10,}\b/g) ?? [];
}

function normalizeVector(vector: readonly number[]): readonly number[] {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (norm === 0) return vector;
  return vector.map((value) => Number((value / norm).toFixed(6)));
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
