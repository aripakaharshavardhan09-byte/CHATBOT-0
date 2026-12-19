import type { ProcessingStatus } from "@/types";

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatRelativeTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat().format(n || 0);
}

export const STATUS_LABELS: Record<ProcessingStatus, string> = {
  uploading: "Uploading",
  queued: "Queued",
  extracting: "Extracting",
  ocr_processing: "OCR Processing",
  chunking: "Chunking",
  generating_embeddings: "Generating Embeddings",
  indexing: "Indexing",
  completed: "Completed",
  failed: "Failed",
};

export function isProcessingActive(status: ProcessingStatus): boolean {
  return status !== "completed" && status !== "failed";
}

export function extractErrorMessage(err: unknown, fallback = "Something went wrong."): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const anyErr = err as {
      response?: { data?: { error?: { message?: string }; message?: string } };
      message?: string;
    };
    return (
      anyErr.response?.data?.error?.message ||
      anyErr.response?.data?.message ||
      anyErr.message ||
      fallback
    );
  }
  return fallback;
}
