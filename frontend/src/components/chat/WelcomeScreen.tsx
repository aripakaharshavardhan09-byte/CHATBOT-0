import { useNavigate } from "react-router-dom";
import {
  BookOpen,
  Database,
  FileSearch,
  Layers,
  Sparkles,
  Upload,
} from "lucide-react";
import { BotMascot, BrandWordmark } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";

const CAPABILITY_CARDS = [
  {
    icon: FileSearch,
    title: "Chat with Your Documents",
    prompt: "Summarize the key findings and main points from my uploaded document with page citations.",
    mode: "document" as const,
  },
  {
    icon: Database,
    title: "Search My Knowledge Base",
    prompt: "What important information have I saved in my Knowledge Base?",
    mode: "knowledge" as const,
  },
  {
    icon: BookOpen,
    title: "Explore Saved Notes",
    prompt: "Show me the key takeaways from my saved notes.",
    mode: "knowledge" as const,
  },
  {
    icon: Layers,
    title: "Compare Multiple Sources",
    prompt: "Compare the details in my uploaded document with the information saved in my Knowledge Base.",
    mode: "hybrid" as const,
  },
  {
    icon: Sparkles,
    title: "Ask General AI Questions",
    prompt: "Explain the difference between vector search and keyword search with a simple example.",
    mode: "normal" as const,
  },
];

export function WelcomeScreen({
  onSelectPrompt,
  onUploadClick,
  hasSelectedDocs,
}: {
  onSelectPrompt: (prompt: string) => void;
  onUploadClick: () => void;
  hasSelectedDocs: boolean;
}) {
  const navigate = useNavigate();

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-3 py-8 text-center animate-fade-up sm:px-4 sm:py-12">
      <div className="relative mb-5 flex h-24 w-24 items-center justify-center">
        <div className="absolute inset-0 rounded-full bg-gradient-to-br from-blue-500/20 via-indigo-500/15 to-cyan-400/20 blur-xl" />
        <div className="glass-panel relative flex h-20 w-20 items-center justify-center rounded-[24px]">
          <BotMascot size={62} mode="idle" />
        </div>
      </div>

      <BrandWordmark size="md" className="mb-3 opacity-90" />

      <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground sm:text-4xl">
        What would you like to explore today?
      </h1>
      <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
        Ask questions, search your saved knowledge or explore your documents with AI.
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={onUploadClick}
          className="glass-new-chat-btn inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold"
        >
          <Upload className="h-3.5 w-3.5" />
          Upload a Document
        </button>
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate("/knowledge")}
          className="rounded-full px-5 text-xs font-semibold"
        >
          <Database className="h-3.5 w-3.5 text-emerald-500" />
          Open Knowledge Base
        </Button>
        {hasSelectedDocs && (
          <span className="glass-panel inline-flex items-center gap-1.5 rounded-full border-emerald-400/40 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Document Ready
          </span>
        )}
      </div>

      <div className="mt-8 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-2 lg:grid-cols-3">
        {CAPABILITY_CARDS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.title}
              type="button"
              onClick={() => onSelectPrompt(item.prompt)}
              className="glass-card glass-card-interactive group flex flex-col gap-2 rounded-2xl p-4"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                <Icon className="h-4 w-4" />
              </div>
              <div className="font-display text-sm font-bold text-foreground">{item.title}</div>
              <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                {item.prompt}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
