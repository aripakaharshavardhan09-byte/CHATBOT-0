export type ChatMode = "normal" | "document" | "mixed";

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
  documentId: string;
  documentName: string;
  pageNumbers: number[];
  pageStart: number | null;
  pageEnd: number | null;
  sectionHeading: string | null;
  snippet: string;
  score: number | null;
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
  isEdited?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface ConversationItem {
  id: string;
  title: string;
  mode: ChatMode;
  selectedDocumentIds: string[];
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
