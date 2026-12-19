import { AlertTriangle, CheckCircle2, FileWarning, ScanText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/utils/format";
import type { ExtractionReport } from "@/types";

export function ExtractionReportView({
  report,
  onRetryFailed,
  onForceOcr,
  retrying = false,
}: {
  report: ExtractionReport;
  onRetryFailed?: () => void;
  onForceOcr?: () => void;
  retrying?: boolean;
}) {
  const failedList = report.failedPages || [];

  return (
    <div className="space-y-4">
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
          report.isComplete
            ? "border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/30"
            : "border-amber-200 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/30"
        }`}
      >
        <div className="flex items-center gap-2.5">
          {report.isComplete ? (
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
          )}
          <div>
            <p className="text-sm font-semibold text-foreground">
              {report.isComplete
                ? "Extraction Verification Complete"
                : `Extraction Incomplete — ${failedList.length} page(s) need attention`}
            </p>
            <p className="text-xs text-muted-foreground">
              {report.extractedPages} of {report.totalPages} pages extracted
              {report.blankPages?.length ? ` · ${report.blankPages.length} blank` : ""}
              {report.pagesRequiringOcr?.length
                ? ` · ${report.pagesOcrSucceeded?.length || 0}/${report.pagesRequiringOcr.length} OCR succeeded`
                : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {failedList.length > 0 && onRetryFailed && (
            <Button size="sm" variant="outline" onClick={onRetryFailed} disabled={retrying}>
              <FileWarning className="h-3.5 w-3.5" />
              Retry Failed Pages
            </Button>
          )}
          {onForceOcr && (
            <Button size="sm" variant="outline" onClick={onForceOcr} disabled={retrying}>
              <ScanText className="h-3.5 w-3.5" />
              Re-run with OCR
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-card p-3">
          <div className="text-[11px] font-medium uppercase text-muted-foreground">Total Pages</div>
          <div className="mt-1 text-lg font-bold">{formatNumber(report.totalPages)}</div>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <div className="text-[11px] font-medium uppercase text-muted-foreground">Extracted</div>
          <div className="mt-1 text-lg font-bold text-emerald-600 dark:text-emerald-400">
            {formatNumber(report.extractedPages)}
          </div>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <div className="text-[11px] font-medium uppercase text-muted-foreground">Words</div>
          <div className="mt-1 text-lg font-bold">{formatNumber(report.totalWords)}</div>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <div className="text-[11px] font-medium uppercase text-muted-foreground">Characters</div>
          <div className="mt-1 text-lg font-bold">{formatNumber(report.totalCharacters)}</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <Badge variant="outline">
          OCR Engine: {report.ocrAvailable ? "Available" : "Unavailable"}
        </Badge>
        <Badge variant="outline">Blank Pages: {report.blankPages?.length || 0}</Badge>
        <Badge variant={failedList.length > 0 ? "destructive" : "success"}>
          Failed Pages: {failedList.length}
        </Badge>
      </div>

      {report.warnings?.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="font-semibold">Warnings</div>
          <ul className="list-disc space-y-1 pl-4">
            {report.warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {failedList.length > 0 && (
        <div className="space-y-2 rounded-lg border border-red-200 bg-red-50/40 p-3 text-xs dark:border-red-900 dark:bg-red-950/30">
          <div className="font-semibold text-red-800 dark:text-red-300">Affected Pages</div>
          <ul className="space-y-1.5">
            {failedList.map((fp, idx) => (
              <li key={idx} className="flex flex-wrap items-center gap-2 text-red-700 dark:text-red-200">
                <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono font-semibold dark:bg-red-900/60">
                  Page {fp.pageNumber}
                </span>
                <span>{fp.reason || "Extraction failed"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {report.pageStatuses?.length > 0 && (
        <div className="max-h-60 overflow-y-auto rounded-lg border">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted text-left">
              <tr>
                <th className="px-3 py-2 font-semibold">Page</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 font-semibold">Method</th>
                <th className="px-3 py-2 font-semibold text-right">Words</th>
                <th className="px-3 py-2 font-semibold text-right">Chars</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.pageStatuses.map((ps) => (
                <tr key={ps.pageNumber} className="hover:bg-muted/40">
                  <td className="px-3 py-1.5 font-mono">{ps.pageNumber}</td>
                  <td className="px-3 py-1.5">
                    <Badge
                      variant={
                        ps.status === "extracted"
                          ? "success"
                          : ps.status === "blank"
                          ? "secondary"
                          : "destructive"
                      }
                      className="text-[10px]"
                    >
                      {ps.status}
                    </Badge>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-muted-foreground">{ps.method}</td>
                  <td className="px-3 py-1.5 text-right">{formatNumber(ps.wordCount)}</td>
                  <td className="px-3 py-1.5 text-right">{formatNumber(ps.charCount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
