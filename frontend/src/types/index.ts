export type ChatMode = "auto" | "normal" | "document" | "knowledge" | "hybrid" | "mixed";

export type EffectiveSource = "document" | "knowledge" | "hybrid" | "general";

export type AvailabilityScope = "current_chat" | "knowledge_base" | "workspace";

export type ProcessingStatus =
  | "uploading"
  | "queued"
  | "extracting"
  | "ocr_processing"
  | "chunking"
  | "generating_embeddings"
  | "indexing"
  | "completed"
  | "failed";

export interface UserPreferences {
  theme: "light" | "dark" | "system";
  defaultMode: ChatMode;
  preferredModel: string;
}

export interface User {
  id: string;
  fullName: string;
  username: string;
  email: string;
  preferences: UserPreferences;
  createdAt: string;
  updatedAt: string;
}

export interface FailedPageInfo {
  pageNumber: number;
  reason?: string;
  ocrRequired?: boolean;
}

export interface PageExtractionStatus {
  pageNumber: number;
  status: "extracted" | "blank" | "failed";
  method: string;
  wordCount: number;
  charCount: number;
  hasTables: boolean;
  ocrRequired: boolean;
  ocrSucceeded: boolean;
  error?: string | null;
}

export interface ExtractionReport {
  totalPages: number;
  extractedPages: number;
  pagesRequiringOcr: number[];
  pagesOcrSucceeded: number[];
  blankPages: number[];
  failedPages: FailedPageInfo[];
  totalWords: number;
  totalCharacters: number;
  isComplete: boolean;
  ocrAvailable: boolean;
  warnings: string[];
  pageStatuses: PageExtractionStatus[];
}

export interface DocumentItem {
  id: string;
  originalFileName: string;
  fileType: "pdf" | "docx";
  fileSize: number;
  totalPages: number;
  extractedPages: number;
  failedPages: FailedPageInfo[];
  totalWords: number;
  totalCharacters: number;
  chunkCount: number;
  extractionReport: ExtractionReport | null;
  processingStatus: ProcessingStatus;
  processingProgress: number;
  processingMessage: string;
  processingError: string | null;
  availabilityScope?: AvailabilityScope;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentPageContent {
  pageNumber: number;
  text: string;
  charCount: number;
  wordCount: number;
  sectionHeading?: string | null;
  method: string;
  isBlank: boolean;
  ocrRequired: boolean;
  ocrSucceeded: boolean;
  hasTables: boolean;
  error?: string | null;
}

export interface Citation {
  sourceType?: "document" | "knowledge";
  knowledgeItemId?: string | null;
  knowledgeBaseId?: string | null;
  documentId: string | null;
  documentName: string;
  category?: string | null;
  tags?: string[];
  sourceReference?: string | null;
  pageNumbers: number[];
  pageStart: number | null;
  pageEnd: number | null;
  sectionHeading: string | null;
  snippet: string;
  score: number | null;
}

export interface RouteMeta {
  route?: string;
  effectiveSource?: EffectiveSource;
  reason?: string;
  documentCount?: number;
  knowledgeCount?: number;
  retrievalMethod?: string;
  verification?: {
    grounded: boolean;
    sourceType: string;
    confidence: number;
    invalidPageCitations: number[];
    note: string;
  };
}

export interface KnowledgeBaseItem {
  id: string;
  name: string;
  description: string;
  visibility: "private" | "workspace";
  isDefault: boolean;
  itemCount: number;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeItem {
  id: string;
  knowledgeBaseId: string;
  knowledgeBaseName: string | null;
  title: string;
  description: string;
  content: string;
  category: string;
  tags: string[];
  sourceType: "manual" | "note" | "faq" | "qa" | "csv" | "json" | "markdown" | "text";
  sourceReference: string | null;
  processingStatus: "queued" | "chunking" | "generating_embeddings" | "indexing" | "completed" | "failed";
  processingError: string | null;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface MessageItem {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  mode: ChatMode;
  model: string | null;
  citations: Citation[];
  tokenUsage: TokenUsage;
  retrievalMethod?: string | null;
  routeMeta?: RouteMeta;
  feedback?: "up" | "down" | null;
  isEdited?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface ConversationItem {
  id: string;
  title: string;
  mode: ChatMode;
  selectedDocumentIds: string[];
  selectedKnowledgeBaseIds?: string[];
  isPinned?: boolean;
  lastMessageAt: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AvailableModel {
  id: string;
  name: string;
  description: string;
  contextWindow: number;
}

export interface AppSettings {
  appName: string;
  tagline: string;
  defaultModel: string;
  fallbackModel: string;
  availableModels: AvailableModel[];
  groqConfigured: boolean;
  limits: {
    maxPages: number;
    maxUploadSizeMb: number;
    supportedFormats: string[];
    chunkSizeTokens: number;
    chunkOverlapTokens: number;
  };
  userPreferences: UserPreferences;
}
