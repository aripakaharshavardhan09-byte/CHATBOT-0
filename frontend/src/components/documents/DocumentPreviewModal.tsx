import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ExtractionReportView } from "./ExtractionReportView";
import { api } from "@/services/api";
import { extractErrorMessage, formatBytes, formatNumber } from "@/utils/format";
import type { DocumentItem, DocumentPageContent } from "@/types";

interface DocumentPreviewModalProps {
  documentId: string | null;
  initialPage?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReprocessed?: () => void;
}

export function DocumentPreviewModal({
  documentId,
  initialPage = 1,
  open,
  onOpenChange,
  onReprocessed,
}: DocumentPreviewModalProps) {
  const [doc, setDoc] = useState<DocumentItem | null>(null);
  const [pages, setPages] = useState<DocumentPageContent[]>([]);
  const [currentPage, setCurrentPage] = useState(initialPage || 1);
  const [loading, setLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCurrentPage(initialPage || 1);
  }, [initialPage, documentId]);

  useEffect(() => {
    if (!open || !documentId) return;
    let active = true;
    setLoading(true);
    setError(null);

    api
      .get(`/documents/${documentId}/pages`)
      .then((res) => {
        if (!active) return;
        setDoc(res.data?.data?.document || null);
        setPages(res.data?.data?.pages || []);
      })
      .catch((err) => {
        if (!active) return;
        setError(extractErrorMessage(err, "Failed to load document preview."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, documentId]);

  const handleDownload = async () => {
    if (!doc) return;
    try {
      const res = await api.get(`/documents/${doc.id}/file?download=1`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.originalFileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(extractErrorMessage(err, "Could not download file."));
    }
  };

  const handleReprocess = async (failedPagesOnly: boolean) => {
    if (!doc) return;
    setRetrying(true);
    setError(null);
    try {
      await api.post(`/documents/${doc.id}/reprocess`, {
        forceOcr: true,
        failedPagesOnly,
      });
      onReprocessed?.();
      onOpenChange(false);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to retry document processing."));
    } finally {
      setRetrying(false);
    }
  };

  const totalPages = Math.max(doc?.totalPages || 0, pages.length, 1);
  const activePage = pages.find((p) => p.pageNumber === currentPage) || pages[0] || null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] w-[calc(100vw-1.25rem)] max-w-4xl flex-col overflow-hidden p-4 sm:p-6">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
                <FileText className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="truncate text-base">
                  {doc?.originalFileName || "Document Preview"}
                </DialogTitle>
                <DialogDescription className="mt-0.5 text-xs">
                  {doc
                    ? `${doc.fileType.toUpperCase()} · ${formatBytes(doc.fileSize)} · ${doc.totalPages} pages · ${formatNumber(doc.totalCharacters)} chars`
                    : "Loading document details..."}
                </DialogDescription>
              </div>
            </div>
            {doc && (
              <Button size="sm" variant="outline" onClick={handleDownload} className="shrink-0">
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Download Original</span>
                <span className="sm:hidden">Download</span>
              </Button>
            )}
          </div>
        </DialogHeader>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading document pages...
          </div>
        ) : (
          <Tabs defaultValue="content" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <TabsList className="w-fit">
              <TabsTrigger value="content">Page Viewer</TabsTrigger>
              <TabsTrigger value="report">
                Extraction Report
                {doc?.failedPages?.length ? (
                  <Badge variant="destructive" className="ml-1.5 px-1.5 py-0 text-[10px]">
                    {doc.failedPages.length}
                  </Badge>
                ) : null}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="content" className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2">
                <div className="flex items-center gap-2">
                  <Button
                    size="icon-sm"
                    variant="outline"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="text-xs font-medium">
                    Page{" "}
                    <input
                      type="number"
                      min={1}
                      max={totalPages}
                      value={currentPage}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        if (Number.isFinite(val)) {
                          setCurrentPage(Math.min(totalPages, Math.max(1, val)));
                        }
                      }}
                      className="mx-1 w-14 rounded border bg-card px-1.5 py-0.5 text-center font-mono text-xs"
                    />{" "}
                    of {totalPages}
                  </span>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
                {activePage && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {activePage.method}
                    </Badge>
                    <span>{formatNumber(activePage.wordCount)} words</span>
                    {activePage.sectionHeading && (
                      <span className="max-w-[200px] truncate">
                        · {activePage.sectionHeading}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto rounded-xl border bg-background p-4">
                {activePage ? (
                  activePage.error && !activePage.text ? (
                    <div className="rounded-lg border border-red-200 bg-red-50/50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                      <p className="font-semibold">Page {activePage.pageNumber} failed extraction</p>
                      <p className="mt-1 text-xs">{activePage.error}</p>
                    </div>
                  ) : activePage.isBlank ? (
                    <p className="text-center text-sm italic text-muted-foreground">
                      This page appears to be blank.
                    </p>
                  ) : (
                    <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
                      {activePage.text}
                    </pre>
                  )
                ) : (
                  <p className="text-center text-sm text-muted-foreground">
                    No extracted page content is available yet. Wait for processing to finish or retry extraction.
                  </p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="report" className="flex-1 overflow-y-auto pr-1">
              {doc?.extractionReport ? (
                <ExtractionReportView
                  report={doc.extractionReport}
                  onRetryFailed={() => handleReprocess(true)}
                  onForceOcr={() => handleReprocess(false)}
                  retrying={retrying}
                />
              ) : (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  No extraction report available yet.
                </p>
              )}
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
