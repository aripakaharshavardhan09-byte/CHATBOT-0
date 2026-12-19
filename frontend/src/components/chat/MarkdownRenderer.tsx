import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark, oneLight } from "react-syntax-highlighter/dist/esm/styles/prism";
import { Check, Copy } from "lucide-react";
import "katex/dist/katex.min.css";
import { useTheme } from "@/context/ThemeContext";

function CodeBlock({ language, code }: { language: string; code: string }) {
  const { theme } = useTheme();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="my-5 overflow-hidden rounded-xl border border-border/70 bg-slate-950/90 shadow-sm dark:border-white/10">
      <div className="flex items-center justify-between border-b border-border/60 bg-muted/70 px-4 py-2 text-xs text-muted-foreground dark:bg-slate-900/90">
        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider">
          {language || "text"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="press-motion inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-500" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy code
            </>
          )}
        </button>
      </div>
      <div className="overflow-x-auto text-[13px] leading-relaxed">
        <SyntaxHighlighter
          language={language || "text"}
          style={theme === "dark" ? oneDark : oneLight}
          customStyle={{
            margin: 0,
            padding: "1rem 1.15rem",
            background: theme === "dark" ? "#0b1222" : "#f8fafc",
            fontSize: "0.84rem",
            lineHeight: "1.65",
          }}
          wrapLongLines={false}
        >
          {code}
        </SyntaxHighlighter>
      </div>
    </div>
  );
}

export function MarkdownRenderer({ content }: { content: string }) {
  return (
    <div className="chatbot-prose text-[15.5px] leading-[1.78] text-foreground/95">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          h1: ({ children }) => (
            <h1 className="mb-3 mt-7 font-display text-2xl font-bold tracking-tight text-foreground first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mb-3 mt-7 border-b border-border/45 pb-2 font-display text-[19px] font-bold tracking-tight text-foreground first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mb-2 mt-5 font-display text-[16.5px] font-semibold tracking-tight text-foreground first:mt-0">
              {children}
            </h3>
          ),
          p: ({ children }) => <p className="mb-4 last:mb-0">{children}</p>,
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">{children}</strong>
          ),
          ul: ({ children }) => (
            <ul className="mb-4 list-disc space-y-2 pl-6 marker:text-primary/80 last:mb-0">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-4 list-decimal space-y-2 pl-6 marker:font-semibold marker:text-primary/80 last:mb-0">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="pl-0.5 leading-[1.72]">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-5 rounded-r-xl border-l-4 border-primary/60 bg-primary/5 py-3 pl-4 pr-4 italic text-foreground/85">
              {children}
            </blockquote>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline underline-offset-4 hover:opacity-80"
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="my-5 w-full overflow-x-auto rounded-xl border border-border/70 bg-card/55 shadow-sm backdrop-blur-md">
              <table className="chatbot-table w-full min-w-[480px] text-left text-[13.5px] leading-relaxed">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-muted/80 text-[12.5px] font-semibold uppercase tracking-wide text-foreground/90">
              {children}
            </thead>
          ),
          tbody: ({ children }) => (
            <tbody className="divide-y divide-border/55">{children}</tbody>
          ),
          tr: ({ children }) => (
            <tr className="transition-colors hover:bg-primary/5 even:bg-muted/20">{children}</tr>
          ),
          th: ({ children }) => (
            <th className="whitespace-nowrap border-b border-border/70 px-4 py-3 text-left font-semibold text-foreground">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="align-top px-4 py-3 text-foreground/90">{children}</td>
          ),
          hr: () => <hr className="my-6 border-border/60" />,
          code: ({ className, children, ...props }) => {
            const match = /language-([\w-]+)/.exec(className || "");
            const rawCode = String(children).replace(/\n$/, "");
            const isBlock = Boolean(match) || rawCode.includes("\n");
            if (isBlock) {
              return <CodeBlock language={match?.[1] || "text"} code={rawCode} />;
            }
            return (
              <code
                className="rounded-md border border-border/60 bg-muted/80 px-1.5 py-0.5 font-mono text-[0.86em] font-medium text-primary dark:text-sky-300"
                {...props}
              >
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
