import { BookOpen, Code2, FileSearch, Lightbulb, Sparkles, Upload } from "lucide-react";
import { Logo } from "@/components/brand/Logo";

const SUGGESTED_PROMPTS = [
  {
    icon: Lightbulb,
    title: "Explain a complex topic",
    prompt: "Explain how Retrieval-Augmented Generation (RAG) reduces hallucinations in LLMs.",
  },
  {
    icon: FileSearch,
    title: "Summarize my document",
    prompt: "What is the main objective of this document? Please summarize key findings with page citations.",
  },
  {
    icon: BookOpen,
    title: "Ask questions about a PDF",
    prompt: "List the most important points and conclusions covered across the document.",
  },
  {
    icon: Code2,
    title: "Help me write code",
    prompt: "Write a clean TypeScript Express middleware that validates JWT tokens and handles expiry.",
  },
  {
    icon: Sparkles,
    title: "Analyze uploaded content",
    prompt: "Compare the key concepts introduced in the earlier chapters versus the later chapters.",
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
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-4 py-10 text-center">
      <Logo size="lg" className="mb-5 justify-center" />
      <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
        Welcome to CHATBOT <span className="text-primary">+</span>
      </h1>
      <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
        Your intelligent AI workspace. Ask anything, upload documents, and discover
        information with confidence.
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={onUploadClick}
          className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
        >
          <Upload className="h-3.5 w-3.5" />
          Upload PDF or DOCX (up to 200 pages)
        </button>
        {hasSelectedDocs && (
          <span className="rounded-full bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:border-emerald-900 dark:text-emerald-300">
            Document RAG Ready
          </span>
        )}
      </div>

      <div className="mt-8 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-2 lg:grid-cols-3">
        {SUGGESTED_PROMPTS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.title}
              type="button"
              onClick={() => onSelectPrompt(item.prompt)}
              className="group flex flex-col gap-2 rounded-xl border bg-card p-4 transition-all hover:border-primary/40 hover:bg-accent/40 hover:shadow-sm"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-secondary text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                <Icon className="h-4 w-4" />
              </div>
              <div className="text-sm font-semibold text-foreground">{item.title}</div>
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
