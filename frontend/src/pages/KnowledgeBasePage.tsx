import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Database,
  FileText,
  FileUp,
  FolderPlus,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/services/api";
import { cn } from "@/utils/cn";
import { extractErrorMessage, formatBytes, formatRelativeTime, isProcessingActive } from "@/utils/format";
import type { DocumentItem, KnowledgeBaseItem, KnowledgeItem } from "@/types";

const DEFAULT_CATEGORIES = [
  "General",
  "Programming",
  "Technology",
  "Education",
  "Projects",
  "Notes",
];

export function KnowledgeBasePage() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [bases, setBases] = useState<KnowledgeBaseItem[]>([]);
  const [selectedKbId, setSelectedKbId] = useState<string>("");
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [linkedDocs, setLinkedDocs] = useState<DocumentItem[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Minimal Add/Edit Note modal
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<KnowledgeItem | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [category, setCategory] = useState("General");
  const [tagsText, setTagsText] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  // Create Collection modal
  const [newKbOpen, setNewKbOpen] = useState(false);
  const [newKbName, setNewKbName] = useState("");
  const [editingKb, setEditingKb] = useState<KnowledgeBaseItem | null>(null);

  const flash = (msg: string) => {
    setError(null);
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const loadBases = useCallback(async () => {
    const res = await api.get("/knowledge/bases");
    const list: KnowledgeBaseItem[] = res.data?.data?.knowledgeBases || [];
    setBases(list);
    setSelectedKbId((prev) => {
      if (prev && list.some((b) => b.id === prev)) return prev;
      return list.find((b) => b.isDefault)?.id || list[0]?.id || "";
    });
  }, []);

  const loadContent = useCallback(async () => {
    if (!selectedKbId) return;
    const [itemsRes, docsRes] = await Promise.all([
      api.get("/knowledge/items", {
        params: {
          knowledgeBaseId: selectedKbId,
          search: search || undefined,
          limit: 100,
        },
      }),
      api.get(`/knowledge/bases/${selectedKbId}/documents`),
    ]);
    setItems(itemsRes.data?.data?.items || []);
    setLinkedDocs(docsRes.data?.data?.documents || []);
  }, [selectedKbId, search]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadBases()
      .catch((err) => active && setError(extractErrorMessage(err, "Failed to load Knowledge Base.")))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [loadBases]);

  useEffect(() => {
    if (!selectedKbId) return;
    const t = setTimeout(() => {
      loadContent().catch(() => {});
    }, 150);
    return () => clearTimeout(t);
  }, [selectedKbId, loadContent]);

  useEffect(() => {
    const hasActive = linkedDocs.some((d) => isProcessingActive(d.processingStatus));
    if (!hasActive || !selectedKbId) return;
    const timer = setInterval(() => {
      loadContent().catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [linkedDocs, selectedKbId, loadContent]);

  const handleSelectKb = (id: string) => {
    setError(null);
    setSelectedKbId(id);
  };

  // Simplest unified upload for PDF, DOCX, CSV, JSON, MD, TXT!
  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length || !selectedKbId) return;

    setUploading(true);
    setError(null);

    const docFiles: File[] = [];
    const dataFiles: File[] = [];
    const skipped: string[] = [];

    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".pdf") || lower.endsWith(".docx")) {
        docFiles.push(file);
      } else if (lower.endsWith(".doc")) {
        skipped.push(`${file.name} (save as .docx or .pdf)`);
      } else if (
        lower.endsWith(".csv") ||
        lower.endsWith(".json") ||
        lower.endsWith(".md") ||
        lower.endsWith(".txt")
      ) {
        dataFiles.push(file);
      } else {
        skipped.push(`${file.name} (unsupported)`);
      }
    }

    const doneMsgs: string[] = [];
    try {
      if (docFiles.length > 0) {
        const fd = new FormData();
        fd.append("availabilityScope", "knowledge_base");
        fd.append("knowledgeBaseId", selectedKbId);
        docFiles.forEach((f) => fd.append("files", f));
        const res = await api.post("/documents/upload", fd, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        const uploaded = res.data?.data?.documents?.length || 0;
        const linkedDups = (res.data?.data?.duplicates || []).filter(
          (d: { linkedToKnowledgeBase?: boolean }) => d.linkedToKnowledgeBase
        ).length;
        if (uploaded > 0) doneMsgs.push(`${uploaded} document(s) uploaded & indexing`);
        if (linkedDups > 0) doneMsgs.push(`${linkedDups} existing document(s) linked`);
      }

      for (const file of dataFiles) {
        const lower = file.name.toLowerCase();
        const format = lower.endsWith(".json")
          ? "json"
          : lower.endsWith(".csv")
          ? "csv"
          : lower.endsWith(".md")
          ? "markdown"
          : "text";
        const rawContent = await file.text();
        if (!rawContent.trim()) {
          skipped.push(`${file.name} (empty file)`);
          continue;
        }
        const res = await api.post("/knowledge/items/import", {
          knowledgeBaseId: selectedKbId,
          format,
          rawContent,
          category: format === "csv" || format === "json" ? "Data" : "Notes",
        });
        const count = res.data?.data?.importedCount || 0;
        doneMsgs.push(`${file.name}: ${count} entry(s) added`);
      }

      await Promise.all([loadBases(), loadContent()]);
      if (doneMsgs.length > 0) flash(doneMsgs.join(" · "));
      if (skipped.length > 0) setError(`Skipped: ${skipped.join(", ")}`);
    } catch (err) {
      setError(extractErrorMessage(err, "Upload failed. Please check the file format."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    if (content.trim().length > 1000) {
      setError("Notes content cannot exceed 1,000 characters.");
      return;
    }
    setSavingNote(true);
    setError(null);
    try {
      const payload = {
        knowledgeBaseId: selectedKbId,
        title: title.trim(),
        content: content.trim(),
        category,
        tags: tagsText,
        sourceType: "note",
      };
      if (editingItem) {
        await api.patch(`/knowledge/items/${editingItem.id}`, payload);
        flash("Note updated.");
      } else {
        await api.post("/knowledge/items", payload);
        flash("Note saved & indexed.");
      }
      setNoteModalOpen(false);
      setEditingItem(null);
      await Promise.all([loadBases(), loadContent()]);
    } catch (err) {
      setError(extractErrorMessage(err, "Could not save note."));
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteItem = async (item: KnowledgeItem) => {
    if (!window.confirm(`Delete "${item.title}"?`)) return;
    setError(null);
    try {
      await api.delete(`/knowledge/items/${item.id}`);
      flash("Deleted.");
      await Promise.all([loadBases(), loadContent()]);
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 404) {
        await Promise.all([loadBases(), loadContent()]);
        return;
      }
      setError(extractErrorMessage(err, "Could not delete entry."));
    }
  };

  const handleReprocessItem = async (item: KnowledgeItem) => {
    setError(null);
    try {
      await api.post(`/knowledge/items/${item.id}/reprocess`);
      flash(`Re-indexed "${item.title}".`);
      await loadContent();
    } catch (err) {
      setError(extractErrorMessage(err, "Could not re-index entry."));
    }
  };

  const handleRemoveDocFromKb = async (doc: DocumentItem) => {
    if (!window.confirm(`Remove "${doc.originalFileName}" from this collection?`)) return;
    setError(null);
    try {
      await api.delete(`/knowledge/bases/${selectedKbId}/documents/${doc.id}`);
      flash("Removed from collection.");
      await Promise.all([loadBases(), loadContent()]);
    } catch (err) {
      setError(extractErrorMessage(err, "Could not remove document."));
    }
  };

  const handleCreateKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKbName.trim()) return;
    setError(null);
    try {
      if (editingKb) {
        await api.patch(`/knowledge/bases/${editingKb.id}`, { name: newKbName.trim() });
        setEditingKb(null);
        setNewKbOpen(false);
        setNewKbName("");
        await loadBases();
        flash("Collection renamed.");
      } else {
        const res = await api.post("/knowledge/bases", { name: newKbName.trim() });
        const created: KnowledgeBaseItem | undefined = res.data?.data?.knowledgeBase;
        setNewKbOpen(false);
        setNewKbName("");
        await loadBases();
        if (created) setSelectedKbId(created.id);
        flash(`Created "${res.data?.data?.knowledgeBase?.name}".`);
      }
    } catch (err) {
      setError(extractErrorMessage(err, "Could not save collection."));
    }
  };

  const handleDeleteKb = async (kb: KnowledgeBaseItem) => {
    if (kb.isDefault) return;
    if (!window.confirm(`Delete collection "${kb.name}" and its notes?`)) return;
    setError(null);
    try {
      await api.delete(`/knowledge/bases/${kb.id}`);
      flash(`Deleted "${kb.name}".`);
      await loadBases();
    } catch (err) {
      setError(extractErrorMessage(err, "Could not delete collection."));
    }
  };

  const filteredDocs = search.trim()
    ? linkedDocs.filter((d) => d.originalFileName.toLowerCase().includes(search.toLowerCase()))
    : linkedDocs;
  const totalSources = items.length + filteredDocs.length;

  return (
    <div className="flex-1 overflow-y-auto px-3.5 py-5 sm:px-8 sm:py-6">
      <div className="mx-auto max-w-5xl space-y-5 animate-fade-up">
        {/* Clean Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">
              Knowledge Base
            </h1>
            <p className="mt-0.5 max-w-2xl text-xs text-muted-foreground sm:text-sm">
              Store your documents and notes here. CHATBOT + automatically processes the content so you can search and ask questions about it in future conversations.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEditingKb(null);
                setNewKbName("");
                setNewKbOpen(true);
              }}
            >
              <FolderPlus className="h-3.5 w-3.5" />
              New Collection
            </Button>
            <Button
              size="sm"
              className="glass-new-chat-btn"
              onClick={() => {
                setEditingItem(null);
                setTitle("");
                setContent("");
                setCategory("General");
                setTagsText("");
                setError(null);
                setNoteModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Note
            </Button>
          </div>
        </div>

        {/* Dismissible feedback banners */}
        {toast && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              {toast}
            </span>
            <button type="button" onClick={() => setToast(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {error && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            <span className="flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {error}
            </span>
            <button type="button" onClick={() => setError(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Collections strip with Delete button on custom collections */}
        <div className="flex flex-wrap items-center gap-2">
          {bases.map((kb) => {
            const active = selectedKbId === kb.id;
            return (
              <div
                key={kb.id}
                className={cn(
                  "inline-flex items-center rounded-xl border transition-all",
                  active
                    ? "border-primary/40 bg-primary/15 text-foreground shadow-sm"
                    : "border-border/70 bg-card/60 text-muted-foreground hover:text-foreground"
                )}
              >
                <button
                  type="button"
                  onClick={() => handleSelectKb(kb.id)}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold"
                >
                  <Database className="h-3.5 w-3.5 text-primary" />
                  <span>{kb.name}</span>
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium">
                    {kb.itemCount + kb.documentCount}
                  </span>
                </button>
                {!kb.isDefault && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingKb(kb);
                        setNewKbName(kb.name);
                        setNewKbOpen(true);
                      }}
                      className="px-1 text-muted-foreground hover:text-foreground"
                      title={`Rename "${kb.name}"`}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteKb(kb)}
                      className="pr-2.5 pl-0.5 text-muted-foreground hover:text-destructive"
                      title={`Delete "${kb.name}"`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* Ultra-simple 1-click multi-format uploader */}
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
          onClick={() => !uploading && fileInputRef.current?.click()}
          className={cn(
            "glass-card flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-all sm:flex-row sm:justify-between sm:px-6 sm:text-left",
            dragging ? "border-primary bg-primary/10" : "border-primary/25 hover:border-primary/50",
            uploading && "pointer-events-none opacity-80"
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.csv,.json,.md,.txt"
            className="hidden"
            onChange={(e) => e.target.files && handleFiles(e.target.files)}
          />
          <div className="flex flex-col items-center gap-3 sm:flex-row">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              {uploading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <UploadCloud className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="text-sm font-semibold text-foreground">
                {uploading ? "Uploading & indexing..." : "Upload files to this Knowledge Base"}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                PDF · DOCX · CSV · JSON · MD · TXT
              </div>
            </div>
          </div>
          {!uploading && (
            <Button type="button" size="sm" variant="outline" className="mt-3 sm:mt-0">
              <FileUp className="h-3.5 w-3.5" />
              Choose File
            </Button>
          )}
        </div>

        {/* Search + Ask bar */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search files and notes..."
              className="pl-9"
            />
          </div>
          {selectedKbId && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate(`/?kb=${selectedKbId}&mode=knowledge`)}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              Chat with this Collection
            </Button>
          )}
        </div>

        {/* Unified clean sources list */}
        {loading ? (
          <div className="flex h-32 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading...
          </div>
        ) : totalSources === 0 ? (
          <div className="glass-card flex flex-col items-center justify-center rounded-2xl border border-dashed border-primary/20 px-6 py-10 text-center">
            <BookOpen className="h-7 w-7 text-primary/80" />
            <p className="mt-2.5 text-sm font-semibold text-foreground">No sources in this collection yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Drop a PDF, DOCX, CSV, or JSON above — or click Add Note.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredDocs.map((doc) => (
              <Card key={`doc-${doc.id}`} className="glass-card flex items-center justify-between gap-3 rounded-2xl p-3.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-foreground">
                      {doc.originalFileName}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {doc.fileType.toUpperCase()} · {formatBytes(doc.fileSize)} · {doc.totalPages || 0} pages
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Badge variant={doc.processingStatus === "completed" ? "success" : "info"}>
                    {doc.processingStatus === "completed" ? "Ready" : doc.processingStatus}
                  </Badge>
                  {doc.processingStatus === "completed" && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => navigate(`/?doc=${doc.id}`)}
                      title="Chat with this Document"
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5 text-primary" />
                    </Button>
                  )}
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => handleRemoveDocFromKb(doc)}
                    title="Remove from collection"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                  </Button>
                </div>
              </Card>
            ))}

            {items.map((item) => (
              <Card key={`kb-${item.id}`} className="glass-card flex flex-col gap-2 rounded-2xl p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-foreground">{item.title}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {item.category} · {item.sourceType.toUpperCase()} · {formatRelativeTime(item.updatedAt)}
                    </div>
                  </div>
                  <Badge
                    variant={
                      item.processingStatus === "completed"
                        ? "success"
                        : item.processingStatus === "failed"
                        ? "destructive"
                        : "info"
                    }
                    className="shrink-0"
                  >
                    {item.processingStatus === "completed" ? "Ready" : item.processingStatus}
                  </Badge>
                </div>
                <p className="line-clamp-2 text-xs text-muted-foreground">{item.content}</p>
                <div className="flex items-center justify-end gap-1">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => {
                      setEditingItem(item);
                      setTitle(item.title);
                      setContent(item.content);
                      setCategory(DEFAULT_CATEGORIES.includes(item.category) ? item.category : "General");
                      setTagsText((item.tags || []).join(", "));
                      setError(null);
                      setNoteModalOpen(true);
                    }}
                    title="Edit"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => handleReprocessItem(item)}
                    title="Re-index"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => handleDeleteItem(item)}
                    title="Delete"
                    className="hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Simple Add/Edit Note Modal */}
      <Dialog open={noteModalOpen} onOpenChange={setNoteModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingItem ? "Edit Note" : "Add Note"}</DialogTitle>
            <DialogDescription>
              Saved directly to your Knowledge Base and indexed automatically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveNote} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="kb-title">Title</Label>
              <Input
                id="kb-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Node.js Notes"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label htmlFor="kb-cat">Category</Label>
                <select
                  id="kb-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm"
                >
                  {DEFAULT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="kb-tags">Tags</Label>
                <Input
                  id="kb-tags"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="optional"
                />
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="kb-content">Content</Label>
                <span
                  className={cn(
                    "font-mono text-[11px]",
                    content.length >= 1000 ? "font-semibold text-destructive" : "text-muted-foreground"
                  )}
                >
                  {content.length}/1000
                </span>
              </div>
              <Textarea
                id="kb-content"
                rows={6}
                maxLength={1000}
                value={content}
                onChange={(e) => setContent(e.target.value.slice(0, 1000))}
                placeholder="Write or paste your note here (max 1,000 characters)..."
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setNoteModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingNote}>
                {savingNote && <Loader2 className="h-4 w-4 animate-spin" />}
                Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create / Rename Collection Modal */}
      <Dialog open={newKbOpen} onOpenChange={setNewKbOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{editingKb ? "Rename Collection" : "New Collection"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateKb} className="space-y-3">
            <Input
              value={newKbName}
              onChange={(e) => setNewKbName(e.target.value)}
              placeholder="e.g. Semester 1"
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setNewKbOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">{editingKb ? "Save" : "Create"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
