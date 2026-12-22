import { useCallback, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, FileUp, UploadCloud } from "lucide-react";
import { BotMascot } from "@/components/brand/Logo";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { api } from "@/services/api";
import { cn } from "@/utils/cn";
import { extractErrorMessage, formatBytes } from "@/utils/format";
import type { AvailabilityScope, DocumentItem } from "@/types";

interface UploadDropzoneProps {
  maxSizeMb?: number;
  maxPages?: number;
  onUploaded: (docs: DocumentItem[]) => void;
  compact?: boolean;
  defaultScope?: AvailabilityScope;
}

export function UploadDropzone({
  maxSizeMb = 100,
  maxPages = 200,
  onUploaded,
  compact = false,
  defaultScope = "current_chat",
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [scope, setScope] = useState<AvailabilityScope>(defaultScope);
  const [queuedNames, setQueuedNames] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{
    type: "success" | "warning" | "error";
    message: string;
  } | null>(null);

  const handleFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (!incoming.length) return;

      const valid: File[] = [];
      const localErrors: string[] = [];

      for (const file of incoming) {
        const lower = file.name.toLowerCase();
        if (!lower.endsWith(".pdf") && !lower.endsWith(".docx")) {
          localErrors.push(`${file.name}: Only PDF and DOCX files are supported.`);
          continue;
        }
        if (file.size > maxSizeMb * 1024 * 1024) {
          localErrors.push(`${file.name}: Exceeds ${maxSizeMb} MB limit (${formatBytes(file.size)}).`);
          continue;
        }
        valid.push(file);
      }

      if (!valid.length) {
        setFeedback({ type: "error", message: localErrors.join(" ") });
        return;
      }

      setUploading(true);
      setProgress(0);
      setQueuedNames(valid.map((f) => `${f.name} (${formatBytes(f.size)})`));
      setFeedback(null);

      const formData = new FormData();
      formData.append("availabilityScope", scope);
      valid.forEach((f) => formData.append("files", f));

      try {
        const res = await api.post("/documents/upload", formData, {
          headers: { "Content-Type": "multipart/form-data" },
          onUploadProgress(evt) {
            if (evt.total) {
              setProgress(Math.round((evt.loaded / evt.total) * 100));
            }
          },
        });

        const uploaded: DocumentItem[] = res.data?.data?.documents || [];
        const duplicates: Array<{ fileName: string }> = res.data?.data?.duplicates || [];
        const rejected: Array<{ fileName: string; reason: string }> = res.data?.data?.rejected || [];

        if (uploaded.length) {
          onUploaded(uploaded);
        }

        const parts: string[] = [];
        if (uploaded.length) parts.push(`Uploaded ${uploaded.length} document(s). Processing started.`);
        if (duplicates.length)
          parts.push(`Skipped duplicate(s): ${duplicates.map((d) => d.fileName).join(", ")}.`);
        if (rejected.length)
          parts.push(`Rejected: ${rejected.map((r) => `${r.fileName} (${r.reason})`).join(", ")}.`);
        if (localErrors.length) parts.push(localErrors.join(" "));

        setFeedback({
          type: rejected.length || localErrors.length ? "warning" : duplicates.length && !uploaded.length ? "warning" : "success",
          message: parts.join(" "),
        });
      } catch (err) {
        setFeedback({
          type: "error",
          message: extractErrorMessage(err, "Upload failed. Please try again."),
        });
      } finally {
        setUploading(false);
        setQueuedNames([]);
        if (inputRef.current) inputRef.current.value = "";
      }
    },
    [maxSizeMb, onUploaded, scope]
  );

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files) handleFiles(e.dataTransfer.files);
        }}
        onClick={() => !uploading && inputRef.current?.click()}
        className={cn(
          "glass-card flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed transition-all",
          compact ? "px-4 py-6" : "px-6 py-10",
          dragging
            ? "scale-[1.01] border-primary bg-primary/10"
            : "border-primary/25 hover:border-primary/55",
          uploading && "pointer-events-none opacity-90"
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          multiple
          className="hidden"
          onChange={(e) => e.target.files && handleFiles(e.target.files)}
        />

        <div className="glass-panel flex h-16 w-16 items-center justify-center rounded-2xl text-primary">
          {uploading ? (
            <BotMascot size={48} mode="loading" />
          ) : (
            <UploadCloud className="h-7 w-7" />
          )}
        </div>

        <p className="mt-3 text-sm font-semibold text-foreground">
          {uploading ? "Uploading documents..." : "Drag & drop PDF or DOCX files here"}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Supports up to {maxPages} pages · Max {maxSizeMb} MB per file · Multiple uploads supported
        </p>

        {!uploading && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2" onClick={(e) => e.stopPropagation()}>
            <div className="inline-flex rounded-xl border border-border/70 bg-muted/60 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setScope("current_chat")}
                className={cn(
                  "rounded-lg px-2.5 py-1 font-medium transition-all",
                  scope === "current_chat"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Current Chat
              </button>
              <button
                type="button"
                onClick={() => setScope("knowledge_base")}
                className={cn(
                  "rounded-lg px-2.5 py-1 font-medium transition-all",
                  scope === "knowledge_base"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Save to Knowledge Base
              </button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => inputRef.current?.click()}
            >
              <FileUp className="h-3.5 w-3.5" />
              Browse Files
            </Button>
          </div>
        )}

        {uploading && (
          <div className="mt-4 w-full max-w-md space-y-2">
            <Progress value={progress} />
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="truncate">{queuedNames.join(", ")}</span>
              <span className="font-mono font-medium">{progress}%</span>
            </div>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={cn(
            "flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs",
            feedback.type === "success" &&
              "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300",
            feedback.type === "warning" &&
              "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300",
            feedback.type === "error" &&
              "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
          )}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="leading-relaxed">{feedback.message}</span>
        </div>
      )}
    </div>
  );
}
