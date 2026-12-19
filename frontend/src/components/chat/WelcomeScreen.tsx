import { BookOpen, Code2, FileSearch, Lightbulb, Sparkles, Upload } from "lucide-react";
import { BotMascot } from "@/components/brand/Logo";

const SUGGESTED_PROMPTS = [
  {
    icon: Lightbulb,
    title: "Explain a complex topic",
    prompt: "Explain how Retrieval-Augmented Generation (RAG) reduces hallucinations in LLMs.",
  },
  {
    icon: FileSearch,
    title: "Analyze my document",
    prompt: "Analyze the document and explain all main contents with clear headings and page citations.",
  },
  {
    icon: BookOpen,
    title: "Ask questions about a PDF",
    prompt: "List the most important points and key takeaways covered across the document.",
  },
  {
    icon: Code2,
    title: "Help me write code",
    prompt: "Write a clean TypeScript Express middleware that validates JWT tokens and handles expiry.",
  },
  {
    icon: Sparkles,
    title: "Compare key concepts",
    prompt: "Compare the key concepts introduced in the document using a clean table.",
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
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-3 py-8 text-center animate-fade-up sm:px-4 sm:py-12">
      {/* Hero 3D Animated Robot Mascot */}
      <div className="relative mb-5 flex h-28 w-28 items-center justify-center">
        <div className="absolute inset-0 rounded-full bg-gradient-to-br from-blue-500/20 via-indigo-500/15 to-cyan-400/20 blur-xl" />
        <div className="glass-panel relative flex h-24 w-24 items-center justify-center rounded-[28px]">
          <BotMascot size={74} mode="idle" />
        </div>
      </div>

      <h1 className="font-display text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
        Welcome to{" "}
        <span className="bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-600 bg-clip-text text-transparent dark:from-blue-400 dark:via-sky-300 dark:to-indigo-400">
          CHATBOT +
        </span>
      </h1>
      <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
        Your intelligent AI workspace. Ask anything, upload documents, and discover
        insights with precision citations.
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={onUploadClick}
          className="glass-new-chat-btn inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold"
        >
          <Upload className="h-3.5 w-3.5" />
          Upload PDF or DOCX (up to 200 pages)
        </button>
        {hasSelectedDocs && (
          <span className="glass-panel inline-flex items-center gap-1.5 rounded-full border-emerald-400/40 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Document RAG Ready
          </span>
        )}
      </div>

      <div className="mt-9 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-2 lg:grid-cols-3">
        {SUGGESTED_PROMPTS.map((item) => {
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
