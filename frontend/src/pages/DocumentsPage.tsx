import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FileStack, Search } from "lucide-react";
import { BotMascot } from "@/components/brand/Logo";
import { SearchMotionPill } from "@/components/brand/BotLoader";
import { UploadDropzone } from "@/components/documents/UploadDropzone";
import { DocumentCard } from "@/components/documents/DocumentCard";
import { DocumentPreviewModal } from "@/components/documents/DocumentPreviewModal";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/context/AuthContext";
import { api } from "@/services/api";
import { extractErrorMessage, isProcessingActive } from "@/utils/format";
import type { DocumentItem } from "@/types";

export function DocumentsPage() {
  const { settings } = useAuth();
  const navigate = useNavigate();
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  const loadDocuments = useCallback(async () => {
    try {
      const res = await api.get("/documents", {
        params: {
          search: search || undefined,
          status: statusFilter !== "all" ? statusFilter : undefined,
          limit: 60,
        },
      });
      setDocuments(res.data?.data?.documents || []);
      setError(null);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load documents."));
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const t = setTimeout(loadDocuments, 180);
    return () => clearTimeout(t);
  }, [loadDocuments]);

  // Live poll active documents
  useEffect(() => {
    const activeDocs = documents.filter((d) => isProcessingActive(d.processingStatus));
    if (!activeDocs.length) return;
    const timer = setInterval(loadDocuments, 2500);
    return () => clearInterval(timer);
  }, [documents, loadDocuments]);

  const handleDelete = async (doc: DocumentItem) => {
    const confirmed = window.confirm(
      `Delete "${doc.originalFileName}" and all of its indexed chunks? This cannot be undone.`
    );
    if (!confirmed) return;
    try {
      await api.delete(`/documents/${doc.id}`);
      setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to delete document."));
    }
  };

  const handleRetry = async (doc: DocumentItem) => {
    try {
      const hasFailedPagesOnly =
        doc.failedPages?.length > 0 && doc.processingStatus === "completed";
      await api.post(`/documents/${doc.id}/reprocess`, {
        forceOcr: hasFailedPagesOnly,
        failedPagesOnly: hasFailedPagesOnly,
      });
      await loadDocuments();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to retry document processing."));
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Document Library</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload PDF or DOCX documents (up to {settings?.limits?.maxPages || 200} pages). Every
            file is private to your account, verified page by page, and indexed for RAG citations.
          </p>
        </div>

        <UploadDropzone
          maxPages={settings?.limits?.maxPages || 200}
          maxSizeMb={settings?.limits?.maxUploadSizeMb || 100}
          onUploaded={(newDocs) => {
            setDocuments((prev) => [...newDocs, ...prev]);
          }}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 w-full max-w-md">
            <div className="glass-input relative flex flex-1 items-center rounded-xl min-w-[220px]">
              <Search className="pointer-events-none ml-3 h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search your documents..."
                className="h-9 w-full bg-transparent px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
            </div>
            {search && loading && <SearchMotionPill label="Searching..." />}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "all", label: "All" },
              { id: "completed", label: "Completed" },
              { id: "extracting", label: "Processing" },
              { id: "failed", label: "Failed" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setStatusFilter(item.id)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  statusFilter === item.id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        {loading ? (
          <div className="glass-card flex h-52 flex-col items-center justify-center gap-3 rounded-2xl text-sm text-muted-foreground">
            <BotMascot size={54} mode="loading" />
            <span className="text-xs font-medium">Loading your documents...</span>
            <div className="shimmer-track h-1.5 w-40 rounded-full" />
          </div>
        ) : documents.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed bg-card py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <FileStack className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-foreground">No documents found</h3>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              Upload a PDF or DOCX above to extract its pages, generate vector embeddings, and start
              asking cited questions.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {documents.map((doc) => (
              <DocumentCard
                key={doc.id}
                doc={doc}
                onOpen={(d) => setPreviewDocId(d.id)}
                onStartChat={(d) => navigate(`/?doc=${d.id}`)}
                onRetry={handleRetry}
                onDelete={handleDelete}
              />
            ))}
          </div>
        )}
      </div>

      <DocumentPreviewModal
        documentId={previewDocId}
        open={Boolean(previewDocId)}
        onOpenChange={(open) => !open && setPreviewDocId(null)}
        onReprocessed={loadDocuments}
      />
    </div>
  );
}
