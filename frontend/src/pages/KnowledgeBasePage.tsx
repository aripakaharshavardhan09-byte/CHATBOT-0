import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BookOpen,
  Database,
  FileText,
  FolderPlus,
  Link2,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Tag,
  Trash2,
  Unlink,
  Upload,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/services/api";
import { extractErrorMessage, formatNumber, formatRelativeTime } from "@/utils/format";
import type { DocumentItem, KnowledgeBaseItem, KnowledgeItem } from "@/types";

const DEFAULT_CATEGORIES = [
  "Programming",
  "Technology",
  "Education",
  "Documentation",
  "Projects",
  "Business",
  "Personal Notes",
  "General Knowledge",
];

export function KnowledgeBasePage() {
  const navigate = useNavigate();

  const [bases, setBases] = useState<KnowledgeBaseItem[]>([]);
  const [selectedKbId, setSelectedKbId] = useState<string>("");
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [linkedDocs, setLinkedDocs] = useState<DocumentItem[]>([]);
  const [allDocs, setAllDocs] = useState<DocumentItem[]>([]);

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Add / Edit Knowledge Item modal
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<KnowledgeItem | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const [category, setCategory] = useState("Programming");
  const [customCategory, setCustomCategory] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [sourceType, setSourceType] = useState<"manual" | "note" | "faq" | "qa">("manual");
  const [savingItem, setSavingItem] = useState(false);

  // Import modal (CSV / JSON / Markdown)
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<"markdown" | "json" | "csv">("markdown");
  const [importText, setImportText] = useState("");
  const [importCategory, setImportCategory] = useState("Documentation");
  const [importing, setImporting] = useState(false);

  // New collection modal
  const [newKbOpen, setNewKbOpen] = useState(false);
  const [newKbName, setNewKbName] = useState("");
  const [newKbDesc, setNewKbDesc] = useState("");

  // Link doc modal
  const [linkDocOpen, setLinkDocOpen] = useState(false);

  const flash = (msg: string) => {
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

  const loadItems = useCallback(async () => {
    const res = await api.get("/knowledge/items", {
      params: {
        knowledgeBaseId: selectedKbId || undefined,
        category: categoryFilter !== "all" ? categoryFilter : undefined,
        search: search || undefined,
        limit: 100,
      },
    });
    setItems(res.data?.data?.items || []);
    setCategories(res.data?.data?.categories || []);
  }, [selectedKbId, categoryFilter, search]);

  const loadDocs = useCallback(async () => {
    if (!selectedKbId) return;
    const [linkedRes, allRes] = await Promise.all([
      api.get(`/knowledge/bases/${selectedKbId}/documents`),
      api.get("/documents", { params: { limit: 100 } }),
    ]);
    setLinkedDocs(linkedRes.data?.data?.documents || []);
    setAllDocs(allRes.data?.data?.documents || []);
  }, [selectedKbId]);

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
      loadItems().catch(() => {});
      loadDocs().catch(() => {});
    }, 150);
    return () => clearTimeout(t);
  }, [selectedKbId, loadItems, loadDocs]);

  const openAddModal = () => {
    setEditingItem(null);
    setTitle("");
    setDescription("");
    setContent("");
    setCategory("Programming");
    setCustomCategory("");
    setTagsText("");
    setSourceType("manual");
    setError(null);
    setItemModalOpen(true);
  };

  const openEditModal = (item: KnowledgeItem) => {
    setEditingItem(item);
    setTitle(item.title);
    setDescription(item.description || "");
    setContent(item.content);
    if (DEFAULT_CATEGORIES.includes(item.category)) {
      setCategory(item.category);
      setCustomCategory("");
    } else {
      setCategory("custom");
      setCustomCategory(item.category);
    }
    setTagsText((item.tags || []).join(", "));
    setSourceType(
      (["manual", "note", "faq", "qa"].includes(item.sourceType)
        ? item.sourceType
        : "manual") as "manual" | "note" | "faq" | "qa"
    );
    setError(null);
    setItemModalOpen(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalCategory =
      category === "custom" ? customCategory.trim() || "General Knowledge" : category;
    setSavingItem(true);
    setError(null);
    try {
      const payload = {
        knowledgeBaseId: selectedKbId || undefined,
        title: title.trim(),
        description: description.trim(),
        content: content.trim(),
        category: finalCategory,
        tags: tagsText,
        sourceType,
      };
      if (editingItem) {
        await api.patch(`/knowledge/items/${editingItem.id}`, payload);
        flash("Knowledge updated and re-indexed.");
      } else {
        await api.post("/knowledge/items", payload);
        flash("Knowledge saved, chunked, and indexed in NeonDB.");
      }
      setItemModalOpen(false);
      await Promise.all([loadBases(), loadItems()]);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to save knowledge item."));
    } finally {
      setSavingItem(false);
    }
  };

  const handleDeleteItem = async (item: KnowledgeItem) => {
    if (!window.confirm(`Delete "${item.title}" and all its indexed embeddings?`)) return;
    try {
      await api.delete(`/knowledge/items/${item.id}`);
      flash("Knowledge item deleted.");
      await Promise.all([loadBases(), loadItems()]);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to delete item."));
    }
  };

  const handleReprocessItem = async (item: KnowledgeItem) => {
    try {
      await api.post(`/knowledge/items/${item.id}/reprocess`);
      flash(`Re-indexed "${item.title}".`);
      await loadItems();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to re-index item."));
    }
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importText.trim()) return;
    setImporting(true);
    setError(null);
    try {
      const res = await api.post("/knowledge/items/import", {
        knowledgeBaseId: selectedKbId || undefined,
        format: importFormat,
        rawContent: importText,
        category: importCategory,
      });
      const count = res.data?.data?.importedCount || 0;
      const skipped = res.data?.data?.skipped?.length || 0;
      flash(`Imported ${count} item(s)${skipped ? ` (${skipped} skipped)` : ""}.`);
      setImportOpen(false);
      setImportText("");
      await Promise.all([loadBases(), loadItems()]);
    } catch (err) {
      setError(extractErrorMessage(err, "Import failed."));
    } finally {
      setImporting(false);
    }
  };

  const handleCreateKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKbName.trim()) return;
    try {
      const res = await api.post("/knowledge/bases", {
        name: newKbName.trim(),
        description: newKbDesc.trim(),
      });
      const created: KnowledgeBaseItem | undefined = res.data?.data?.knowledgeBase;
      setNewKbOpen(false);
      setNewKbName("");
      setNewKbDesc("");
      await loadBases();
      if (created) setSelectedKbId(created.id);
      flash("Collection created.");
    } catch (err) {
      setError(extractErrorMessage(err, "Could not create collection."));
    }
  };

  const handleLinkDoc = async (docId: string) => {
    if (!selectedKbId) return;
    try {
      await api.post(`/knowledge/bases/${selectedKbId}/documents`, { documentId: docId });
      setLinkDocOpen(false);
      await Promise.all([loadBases(), loadDocs()]);
      flash("Document linked (existing embeddings reused — zero duplicates).");
    } catch (err) {
      setError(extractErrorMessage(err, "Could not link document."));
    }
  };

  const handleUnlinkDoc = async (docId: string) => {
    if (!selectedKbId) return;
    try {
      await api.delete(`/knowledge/bases/${selectedKbId}/documents/${docId}`);
      await Promise.all([loadBases(), loadDocs()]);
      flash("Document removed from this Knowledge Base.");
    } catch (err) {
      setError(extractErrorMessage(err, "Could not unlink document."));
    }
  };

  const allCategoryOptions = Array.from(new Set([...DEFAULT_CATEGORIES, ...categories]));
  const unlinkedDocs = allDocs.filter((d) => !linkedDocs.some((l) => l.id === d.id));

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6 animate-fade-up">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">
              Knowledge Base
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Store persistent notes, FAQs, technical docs, and link uploaded PDFs — searchable across every conversation with zero duplicate embeddings.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="h-3.5 w-3.5" />
              Import
            </Button>
            <Button size="sm" variant="outline" onClick={() => setNewKbOpen(true)}>
              <FolderPlus className="h-3.5 w-3.5" />
              New Collection
            </Button>
            <Button size="sm" className="glass-new-chat-btn" onClick={openAddModal}>
              <Plus className="h-3.5 w-3.5" />
              Add Knowledge
            </Button>
          </div>
        </div>

        {toast && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
            {toast}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Collections strip */}
        <div className="flex flex-wrap items-center gap-2">
          {bases.map((kb) => (
            <button
              key={kb.id}
              type="button"
              onClick={() => setSelectedKbId(kb.id)}
              className={`press-motion inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all ${
                selectedKbId === kb.id
                  ? "border-primary/40 bg-primary/15 text-foreground shadow-sm"
                  : "border-border/70 bg-card/60 text-muted-foreground hover:text-foreground"
              }`}
            >
              <Database className="h-3.5 w-3.5 text-primary" />
              <span>{kb.name}</span>
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium">
                {kb.itemCount + kb.documentCount}
              </span>
            </button>
          ))}
        </div>

        <Tabs defaultValue="items" className="space-y-4">
          <TabsList>
            <TabsTrigger value="items">Knowledge Entries ({items.length})</TabsTrigger>
            <TabsTrigger value="documents">Linked Documents ({linkedDocs.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="items" className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search titles, content, or tags..."
                  className="pl-9"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-10 rounded-lg border border-input bg-card px-3 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="all">All Categories</option>
                {allCategoryOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {loading ? (
              <div className="flex h-40 items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading knowledge base...
              </div>
            ) : items.length === 0 ? (
              <div className="glass-card flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-primary/20 px-6 py-12 text-center">
                <BookOpen className="h-8 w-8 text-primary/80" />
                <h3 className="mt-3 text-sm font-semibold text-foreground">No knowledge entries yet</h3>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  Add notes, FAQs, or technical explanations directly to NeonDB — CHATBOT + will retrieve them automatically without needing a PDF.
                </p>
                <Button size="sm" className="mt-4" onClick={openAddModal}>
                  <Plus className="h-3.5 w-3.5" />
                  Add Your First Entry
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {items.map((item) => (
                  <Card key={item.id} className="glass-card flex flex-col gap-2.5 rounded-2xl p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate font-display text-sm font-bold text-foreground">
                          {item.title}
                        </h3>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {item.category} · {item.sourceType.toUpperCase()} · {formatNumber(item.chunkCount)} chunk(s) · {formatRelativeTime(item.updatedAt)}
                        </p>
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
                        {item.processingStatus}
                      </Badge>
                    </div>

                    {item.description && (
                      <p className="text-xs font-medium text-foreground/85">{item.description}</p>
                    )}
                    <p className="line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                      {item.content}
                    </p>

                    {item.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {item.tags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-medium text-primary"
                          >
                            <Tag className="h-2.5 w-2.5" />
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(`/?kb=${selectedKbId}&mode=knowledge`)}
                        className="flex-1"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                        Ask in Chat
                      </Button>
                      <Button size="icon-sm" variant="outline" onClick={() => openEditModal(item)} title="Edit">
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="icon-sm" variant="outline" onClick={() => handleReprocessItem(item)} title="Re-index">
                        <RotateCw className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        onClick={() => handleDeleteItem(item)}
                        className="text-muted-foreground hover:text-destructive"
                        title="Delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="documents" className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Linked documents reuse existing chunks and 384-dim embeddings (zero duplicate storage).
              </p>
              <Button size="sm" variant="outline" onClick={() => setLinkDocOpen(true)}>
                <Link2 className="h-3.5 w-3.5" />
                Link Document
              </Button>
            </div>

            {linkedDocs.length === 0 ? (
              <div className="glass-card rounded-2xl border border-dashed py-10 text-center text-xs text-muted-foreground">
                No documents linked to this Knowledge Base yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {linkedDocs.map((doc) => (
                  <Card key={doc.id} className="glass-card flex items-center justify-between gap-3 rounded-2xl p-3.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText className="h-4 w-4 shrink-0 text-primary" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{doc.originalFileName}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {doc.totalPages} pages · {doc.chunkCount} chunks · {doc.processingStatus}
                        </div>
                      </div>
                    </div>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => handleUnlinkDoc(doc.id)}
                      title="Remove from Knowledge Base"
                    >
                      <Unlink className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* Add / Edit Knowledge Modal */}
      <Dialog open={itemModalOpen} onOpenChange={setItemModalOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingItem ? "Edit Knowledge Entry" : "Add Knowledge Entry"}</DialogTitle>
            <DialogDescription>
              Saved knowledge is chunked, embedded, and indexed in NeonDB for Knowledge &amp; Hybrid RAG.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveItem} className="space-y-3.5">
            <div className="space-y-1">
              <Label htmlFor="kb-title">Title</Label>
              <Input id="kb-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Node.js Runtime Overview" required />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="kb-category">Category</Label>
                <select
                  id="kb-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm"
                >
                  {DEFAULT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                  <option value="custom">Custom Category...</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="kb-type">Type</Label>
                <select
                  id="kb-type"
                  value={sourceType}
                  onChange={(e) => setSourceType(e.target.value as "manual" | "note" | "faq" | "qa")}
                  className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm"
                >
                  <option value="manual">Manual Entry</option>
                  <option value="note">Technical Note</option>
                  <option value="faq">FAQ</option>
                  <option value="qa">Question &amp; Answer</option>
                </select>
              </div>
            </div>
            {category === "custom" && (
              <div className="space-y-1">
                <Label htmlFor="kb-custom-cat">Custom Category Name</Label>
                <Input id="kb-custom-cat" value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} placeholder="e.g. DevOps" />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="kb-tags">Tags (comma separated)</Label>
              <Input id="kb-tags" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="JavaScript, Backend, Runtime" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="kb-desc">Short Description (optional)</Label>
              <Input id="kb-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="One-line summary" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="kb-content">Content</Label>
              <Textarea
                id="kb-content"
                rows={7}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Write your note, documentation, FAQ answer, or project knowledge..."
                required
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setItemModalOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={savingItem}>
                {savingItem && <Loader2 className="h-4 w-4 animate-spin" />}
                {editingItem ? "Save & Re-Index" : "Save & Index"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Import CSV / JSON / Markdown Modal */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import Knowledge (Markdown / JSON / CSV)</DialogTitle>
            <DialogDescription>
              Bulk-ingest structured notes into your selected Knowledge Base. Duplicate entries are automatically skipped.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleImport} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <select
                value={importFormat}
                onChange={(e) => setImportFormat(e.target.value as "markdown" | "json" | "csv")}
                className="h-10 rounded-lg border border-input bg-card px-3 text-sm"
              >
                <option value="markdown">Markdown / Text</option>
                <option value="json">JSON Array / Object</option>
                <option value="csv">CSV (title,content,category,tags)</option>
              </select>
              <Input value={importCategory} onChange={(e) => setImportCategory(e.target.value)} placeholder="Default category" />
            </div>
            <Textarea
              rows={9}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={
                importFormat === "json"
                  ? '[{"title":"API Auth","content":"Use JWT Bearer tokens.","category":"Security"}]'
                  : importFormat === "csv"
                  ? "title,content,category,tags\nNode.js,JavaScript runtime for backend.,Programming,js"
                  : "# Heading One\nContent for entry one...\n\n# Heading Two\nContent for entry two..."
              }
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setImportOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={importing}>
                {importing && <Loader2 className="h-4 w-4 animate-spin" />}
                Import &amp; Index
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* New Collection Modal */}
      <Dialog open={newKbOpen} onOpenChange={setNewKbOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New Knowledge Collection</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateKb} className="space-y-3">
            <Input value={newKbName} onChange={(e) => setNewKbName(e.target.value)} placeholder="Collection name (e.g. Semester 5 Notes)" required />
            <Textarea rows={3} value={newKbDesc} onChange={(e) => setNewKbDesc(e.target.value)} placeholder="Optional description" />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setNewKbOpen(false)}>Cancel</Button>
              <Button type="submit">Create</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Link Existing Document Modal */}
      <Dialog open={linkDocOpen} onOpenChange={setLinkDocOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Link Existing Document</DialogTitle>
            <DialogDescription>
              Reuses the document's existing chunks and embeddings with zero duplication.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-64 space-y-2 overflow-y-auto">
            {unlinkedDocs.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                All uploaded documents are already linked (or upload a PDF first).
              </p>
            ) : (
              unlinkedDocs.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => handleLinkDoc(doc.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2 text-left text-xs hover:border-primary"
                >
                  <span className="truncate font-medium">{doc.originalFileName}</span>
                  <span className="shrink-0 text-primary">Link</span>
                </button>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
