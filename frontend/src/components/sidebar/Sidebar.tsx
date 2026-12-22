import { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  Check,
  ChevronDown,
  Database,
  FileText,
  LogOut,
  MessageSquare,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { SearchMotionPill } from "@/components/brand/BotLoader";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/utils/cn";
import { formatRelativeTime } from "@/utils/format";
import type { ConversationItem } from "@/types";

interface SidebarProps {
  conversations: ConversationItem[];
  activeConversationId: string | null;
  searchQuery: string;
  isSearching?: boolean;
  onSearchChange: (q: string) => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onTogglePinConversation?: (id: string, isPinned: boolean) => Promise<void>;
  onCloseMobile?: () => void;
}

export function Sidebar({
  conversations,
  activeConversationId,
  searchQuery,
  isSearching = false,
  onSearchChange,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  onTogglePinConversation,
  onCloseMobile,
}: SidebarProps) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [historyOpen, setHistoryOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("chatbot_history_expanded");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });

  const toggleHistory = () => {
    setHistoryOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("chatbot_history_expanded", String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const showHistoryList = historyOpen || Boolean(searchQuery.trim());

  const handleStartEdit = (c: ConversationItem, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(c.id);
    setEditTitle(c.title);
  };

  const handleSaveEdit = async (id: string) => {
    const trimmed = editTitle.trim();
    if (trimmed) {
      await onRenameConversation(id, trimmed);
    }
    setEditingId(null);
  };

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <aside className="glass-surface flex h-full w-[276px] shrink-0 flex-col border-r">
      {/* Top 3D Logo Bar */}
      <div className="flex items-center justify-between px-4 py-3.5">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile?.();
          }}
          className="press-motion text-left focus:outline-none"
        >
          <Logo size="md" mode={isSearching ? "loading" : "idle"} />
        </button>
        {onCloseMobile && (
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={onCloseMobile}
            className="press-motion lg:hidden"
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      {/* Signature Glassy New Chat Button */}
      <div className="px-3.5 pb-3">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile?.();
          }}
          className="glass-new-chat-btn group flex h-10 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold"
        >
          <Plus className="h-4 w-4 transition-transform duration-300 group-hover:rotate-90" />
          <span>New Chat</span>
        </button>
      </div>

      {/* Glass Search Input */}
      <div className="px-3.5 pb-2">
        <div className="glass-input relative flex items-center rounded-xl">
          <Search className="pointer-events-none ml-3 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search conversations..."
            className="h-9 w-full bg-transparent px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="mr-2 rounded-md p-0.5 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        {isSearching && (
          <div className="mt-2 flex justify-center">
            <SearchMotionPill label="Searching chats..." />
          </div>
        )}
      </div>

      {/* Scrollable Recent Chats */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5">
        <button
          type="button"
          onClick={toggleHistory}
          aria-expanded={showHistoryList}
          className="press-motion flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground/90 transition-colors hover:bg-white/40 hover:text-foreground dark:hover:bg-white/5"
        >
          <span className="flex items-center gap-1.5">
            <span>Recent Chats</span>
            {conversations.length > 0 && !showHistoryList && (
              <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-primary">
                {conversations.length}
              </span>
            )}
          </span>
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 shrink-0 transition-transform duration-200 ease-out",
              showHistoryList ? "rotate-0" : "-rotate-90"
            )}
          />
        </button>

        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-250 ease-out",
            showHistoryList ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
          )}
        >
          <div className="overflow-hidden pt-1">
            {conversations.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                {searchQuery ? "No matching chats found." : "No conversations yet. Start a new chat!"}
              </p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conv) => {
                  const isActive = conv.id === activeConversationId;
                  const isEditing = editingId === conv.id;

                  return (
                    <li key={conv.id}>
                      <div
                        onClick={() => {
                          if (!isEditing) {
                            onSelectConversation(conv.id);
                            onCloseMobile?.();
                          }
                        }}
                        className={cn(
                          "press-motion group flex cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-sm transition-all",
                          isActive
                            ? "border-primary/25 bg-primary/12 text-foreground shadow-sm backdrop-blur-md dark:bg-primary/20"
                            : "border-transparent text-foreground/85 hover:border-white/40 hover:bg-white/45 dark:hover:border-white/10 dark:hover:bg-white/5"
                        )}
                      >
                        <MessageSquare
                          className={cn(
                            "h-3.5 w-3.5 shrink-0 transition-colors",
                            isActive ? "text-primary" : "opacity-65"
                          )}
                        />
                        {isEditing ? (
                          <div
                            className="flex min-w-0 flex-1 items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              autoFocus
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") handleSaveEdit(conv.id);
                                if (e.key === "Escape") setEditingId(null);
                              }}
                              className="w-full rounded-lg border bg-background/90 px-2 py-0.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(conv.id)}
                              className="rounded-md p-1 text-emerald-600 hover:bg-background"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13px] font-medium">{conv.title}</div>
                              <div className="text-[10.5px] text-muted-foreground">
                                {formatRelativeTime(conv.lastMessageAt || conv.updatedAt)}
                                {conv.selectedDocumentIds?.length > 0 && " · Doc"}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                              {onTogglePinConversation && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onTogglePinConversation(conv.id, !conv.isPinned);
                                  }}
                                  className={cn(
                                    "rounded-md p-1 text-muted-foreground hover:bg-background/80 hover:text-primary",
                                    conv.isPinned && "text-primary"
                                  )}
                                  title={conv.isPinned ? "Unpin chat" : "Pin chat"}
                                >
                                  <Pin className="h-3 w-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => handleStartEdit(conv, e)}
                                className="rounded-md p-1 text-muted-foreground hover:bg-background/80 hover:text-foreground"
                                title="Rename chat"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (window.confirm(`Delete "${conv.title}"?`)) {
                                    onDeleteConversation(conv.id);
                                  }
                                }}
                                className="rounded-md p-1 text-muted-foreground hover:bg-red-50/80 hover:text-red-600 dark:hover:bg-red-950/50"
                                title="Delete chat"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>

      <Separator className="opacity-60" />

      <nav className="space-y-0.5 p-2.5">
        <NavLink
          to="/knowledge"
          onClick={() => onCloseMobile?.()}
          className={({ isActive }) =>
            cn(
              "press-motion flex items-center gap-2.5 rounded-xl border px-3 py-2 text-sm font-medium transition-all",
              isActive
                ? "border-primary/25 bg-primary/12 text-foreground shadow-sm"
                : "border-transparent text-muted-foreground hover:border-white/40 hover:bg-white/45 hover:text-foreground dark:hover:border-white/10 dark:hover:bg-white/5"
            )
          }
        >
          <Database className="h-4 w-4" />
          Knowledge Base
        </NavLink>
        <NavLink
          to="/documents"
          onClick={() => onCloseMobile?.()}
          className={({ isActive }) =>
            cn(
              "press-motion flex items-center gap-2.5 rounded-xl border px-3 py-2 text-sm font-medium transition-all",
              isActive
                ? "border-primary/25 bg-primary/12 text-foreground shadow-sm"
                : "border-transparent text-muted-foreground hover:border-white/40 hover:bg-white/45 hover:text-foreground dark:hover:border-white/10 dark:hover:bg-white/5"
            )
          }
        >
          <FileText className="h-4 w-4" />
          Documents
        </NavLink>
        <NavLink
          to="/documents?upload=1"
          onClick={() => onCloseMobile?.()}
          className="press-motion flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-sm font-medium text-muted-foreground transition-all hover:border-white/40 hover:bg-white/45 hover:text-foreground dark:hover:border-white/10 dark:hover:bg-white/5"
        >
          <Upload className="h-4 w-4" />
          Upload Document
        </NavLink>
        <NavLink
          to="/settings"
          onClick={() => onCloseMobile?.()}
          className={({ isActive }) =>
            cn(
              "press-motion flex items-center gap-2.5 rounded-xl border px-3 py-2 text-sm font-medium transition-all",
              isActive
                ? "border-primary/25 bg-primary/12 text-foreground shadow-sm"
                : "border-transparent text-muted-foreground hover:border-white/40 hover:bg-white/45 hover:text-foreground dark:hover:border-white/10 dark:hover:bg-white/5"
            )
          }
        >
          <Settings className="h-4 w-4" />
          Settings
        </NavLink>
      </nav>

      <Separator className="opacity-60" />

      <div className="flex items-center gap-2.5 p-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/50 bg-gradient-to-br from-blue-600 to-indigo-600 text-xs font-bold uppercase text-white shadow-sm dark:border-white/15">
          {user?.fullName?.charAt(0) || "U"}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold text-foreground">
            {user?.fullName || "User"}
          </div>
          <div className="truncate text-[11px] text-muted-foreground">@{user?.username}</div>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={handleLogout}
          title="Logout"
          className="press-motion text-muted-foreground hover:text-destructive"
        >
          <LogOut className="h-4 w-4" />
        </Button>
      </div>
    </aside>
  );
}
