import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileText,
  Loader2,
  MessageSquarePlus,
  RotateCw,
  Trash2,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  STATUS_LABELS,
  formatBytes,
  formatNumber,
  formatRelativeTime,
  isProcessingActive,
} from "@/utils/format";
import type { DocumentItem } from "@/types";

interface DocumentCardProps {
  doc: DocumentItem;
  onOpen: (doc: DocumentItem) => void;
  onStartChat: (doc: DocumentItem) => void;
  onRetry: (doc: DocumentItem) => void;
  onDelete: (doc: DocumentItem) => void;
}

export function DocumentCard({
  doc,
  onOpen,
  onStartChat,
  onRetry,
  onDelete,
}: DocumentCardProps) {
  const active = isProcessingActive(doc.processingStatus);
  const failed = doc.processingStatus === "failed";
  const hasPartialFailure =
    doc.processingStatus === "completed" && doc.failedPages && doc.failedPages.length > 0;

  return (
    <Card className="glass-card glass-card-interactive flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
            <FileText className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3
              className="truncate text-sm font-semibold text-foreground"
              title={doc.originalFileName}
            >
              {doc.originalFileName}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {doc.fileType.toUpperCase()} · {formatBytes(doc.fileSize)} ·{" "}
              {formatRelativeTime(doc.createdAt)}
            </p>
          </div>
        </div>

        <Badge
          variant={
            failed
              ? "destructive"
              : hasPartialFailure
              ? "warning"
              : doc.processingStatus === "completed"
              ? "success"
              : "info"
          }
          className="shrink-0"
        >
          {active && <Loader2 className="h-3 w-3 animate-spin" />}
          {doc.processingStatus === "completed" && !hasPartialFailure && (
            <CheckCircle2 className="h-3 w-3" />
          )}
          {(failed || hasPartialFailure) && <AlertTriangle className="h-3 w-3" />}
          {hasPartialFailure
            ? `${doc.failedPages.length} page error(s)`
            : STATUS_LABELS[doc.processingStatus] || doc.processingStatus}
        </Badge>
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/50 p-2.5 text-center text-xs">
        <div>
          <div className="font-semibold text-foreground">
            {doc.extractedPages || 0}/{doc.totalPages || 0}
          </div>
          <div className="text-[11px] text-muted-foreground">Pages</div>
        </div>
        <div>
          <div className="font-semibold text-foreground">
            {formatNumber(doc.totalCharacters || 0)}
          </div>
          <div className="text-[11px] text-muted-foreground">Chars</div>
        </div>
        <div>
          <div className="font-semibold text-foreground">{formatNumber(doc.chunkCount || 0)}</div>
          <div className="text-[11px] text-muted-foreground">Chunks</div>
        </div>
      </div>

      {active && (
        <div className="space-y-1.5">
          <div className="shimmer-track h-2 w-full rounded-full">
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-600 to-indigo-500 transition-all duration-300"
              style={{ width: `${Math.max(6, doc.processingProgress || 5)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span className="truncate">{doc.processingMessage || "Processing..."}</span>
            <span className="font-mono font-semibold text-primary">
              {doc.processingProgress || 0}%
            </span>
          </div>
        </div>
      )}

      {failed && doc.processingError && (
        <p className="line-clamp-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {doc.processingError}
        </p>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
        <Button
          size="sm"
          onClick={() => onStartChat(doc)}
          disabled={doc.processingStatus !== "completed"}
          className="glass-new-chat-btn flex-1 rounded-xl"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          Chat with Doc
        </Button>
        <Button size="sm" variant="outline" onClick={() => onOpen(doc)}>
          <Eye className="h-3.5 w-3.5" />
          Open
        </Button>
        {(failed || hasPartialFailure) && (
          <Button
            size="icon-sm"
            variant="outline"
            onClick={() => onRetry(doc)}
            title="Retry processing with OCR"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => onDelete(doc)}
          className="text-muted-foreground hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
          title="Delete document"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </Card>
  );
}
