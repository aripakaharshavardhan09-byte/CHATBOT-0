import React, { useCallback, useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { LogOut, Menu, Moon, Settings, Sun, User as UserIcon } from "lucide-react";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";
import { api } from "@/services/api";
import type { ConversationItem } from "@/types";

export interface WorkspaceOutletContext {
  conversations: ConversationItem[];
  activeConversationId: string | null;
  setActiveConversationId: (id: string | null) => void;
  refreshConversations: () => Promise<void>;
  upsertConversation: (conv: ConversationItem) => void;
  headerTitle: string;
  setHeaderTitle: (title: string) => void;
  headerModeLabel: string | null;
  setHeaderModeLabel: (label: string | null) => void;
  activeModel: string;
  setActiveModel: (model: string) => void;
}

export function AppLayout() {
  const { user, settings, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    searchParams.get("c")
  );
  const [headerTitle, setHeaderTitle] = useState("New Chat");
  const [headerModeLabel, setHeaderModeLabel] = useState<string | null>(null);
  const [activeModel, setActiveModel] = useState(
    user?.preferences?.preferredModel || settings?.defaultModel || "openai/gpt-oss-120b"
  );

  useEffect(() => {
    const preferred = user?.preferences?.preferredModel || settings?.defaultModel;
    if (preferred) setActiveModel(preferred);
  }, [user?.preferences?.preferredModel, settings?.defaultModel]);

  const refreshConversations = useCallback(async () => {
    try {
      const res = await api.get("/chat/conversations", {
        params: { search: searchQuery || undefined, limit: 60 },
      });
      setConversations(res.data?.data?.conversations || []);
    } catch {
      // Ignore transient errors
    }
  }, [searchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      refreshConversations();
    }, 180);
    return () => clearTimeout(timer);
  }, [refreshConversations]);

  const upsertConversation = useCallback((conv: ConversationItem) => {
    setConversations((prev) => {
      const rest = prev.filter((c) => c.id !== conv.id);
      return [conv, ...rest];
    });
  }, []);

  const handleNewChat = () => {
    setActiveConversationId(null);
    setHeaderTitle("New Chat");
    setHeaderModeLabel(null);
    navigate("/");
  };

  const handleSelectConversation = (id: string) => {
    setActiveConversationId(id);
    navigate(`/?c=${id}`);
  };

  const handleRenameConversation = async (id: string, title: string) => {
    const res = await api.patch(`/chat/conversations/${id}`, { title });
    const updated = res.data?.data?.conversation;
    if (updated) {
      upsertConversation(updated);
      if (activeConversationId === id) setHeaderTitle(updated.title);
    }
  };

  const handleDeleteConversation = async (id: string) => {
    await api.delete(`/chat/conversations/${id}`);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeConversationId === id) {
      setActiveConversationId(null);
      setHeaderTitle("New Chat");
      setHeaderModeLabel(null);
      navigate("/");
    }
  };

  const pageTitle =
    location.pathname.startsWith("/documents")
      ? "Document Library"
      : location.pathname.startsWith("/settings")
      ? "Settings"
      : headerTitle;

  const outletContext: WorkspaceOutletContext = {
    conversations,
    activeConversationId,
    setActiveConversationId,
    refreshConversations,
    upsertConversation,
    headerTitle,
    setHeaderTitle,
    headerModeLabel,
    setHeaderModeLabel,
    activeModel,
    setActiveModel,
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      {/* Desktop Sidebar */}
      <div className="hidden h-full lg:flex">
        <Sidebar
          conversations={conversations}
          activeConversationId={activeConversationId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onNewChat={handleNewChat}
          onSelectConversation={handleSelectConversation}
          onRenameConversation={handleRenameConversation}
          onDeleteConversation={handleDeleteConversation}
        />
      </div>

      {/* Mobile Drawer Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 flex h-full shadow-2xl">
            <Sidebar
              conversations={conversations}
              activeConversationId={activeConversationId}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onNewChat={handleNewChat}
              onSelectConversation={handleSelectConversation}
              onRenameConversation={handleRenameConversation}
              onDeleteConversation={handleDeleteConversation}
              onCloseMobile={() => setMobileOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b bg-card/90 px-3 backdrop-blur sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Button
              size="icon-sm"
              variant="ghost"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </Button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-semibold text-foreground sm:text-[15px]">
                  {pageTitle}
                </h2>
                {location.pathname === "/" && headerModeLabel && (
                  <Badge variant="default" className="hidden sm:inline-flex text-[10.5px]">
                    {headerModeLabel}
                  </Badge>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={toggleTheme}
              title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-xs font-bold uppercase text-primary transition-colors hover:bg-primary/25"
                  aria-label="Profile menu"
                >
                  {user?.fullName?.charAt(0) || "U"}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="space-y-0.5">
                  <div className="text-sm font-semibold text-foreground">{user?.fullName}</div>
                  <div className="text-xs font-normal text-muted-foreground">{user?.email}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate("/settings")}>
                  <UserIcon className="h-4 w-4" />
                  Profile & Preferences
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate("/settings")}>
                  <Settings className="h-4 w-4" />
                  Settings
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={async () => {
                    await logout();
                    navigate("/login");
                  }}
                  className="text-destructive focus:text-destructive"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Outlet context={outletContext} />
        </main>
      </div>
    </div>
  );
}
