const TELUGU_RE = /[\u0C00-\u0C7F]/g;
const LATIN_RE = /[A-Za-z]/g;

export function detectSpeechLanguage(text: string): {
  languageCode: "en-IN" | "te-IN";
  scriptMix: "english" | "telugu" | "mixed";
  hasTelugu: boolean;
} {
  const s = String(text || "").trim();
  if (!s) return { languageCode: "en-IN", scriptMix: "english", hasTelugu: false };
  const te = (s.match(TELUGU_RE) || []).length;
  const en = (s.match(LATIN_RE) || []).length;
  const total = te + en;
  if (total === 0) return { languageCode: "en-IN", scriptMix: "english", hasTelugu: false };
  const teRatio = te / total;
  const enRatio = en / total;
  if (te > 0 && en > 0 && teRatio >= 0.12 && enRatio >= 0.12) {
    return { languageCode: "te-IN", scriptMix: "mixed", hasTelugu: true };
  }
  if (teRatio >= 0.2) {
    return { languageCode: "te-IN", scriptMix: "telugu", hasTelugu: true };
  }
  return { languageCode: "en-IN", scriptMix: "english", hasTelugu: false };
}

/**
 * Strips Markdown symbols, raw code blocks, table separators, HTML tags, URLs, and citation IDs
 * so the voice assistant sounds natural without altering what is shown on screen.
 */
export function formatTextForSpeech(markdown: string, lang: "en-IN" | "te-IN" = "en-IN"): string {
  let text = String(markdown || "");
  if (!text.trim()) return "";

  const codeNotice =
    lang === "te-IN"
      ? " కోడ్ ఉదాహరణ మీ స్క్రీన్‌పై చూపబడింది. "
      : " The code example is displayed on your screen. ";
  const tableNotice =
    lang === "te-IN"
      ? " పట్టిక మీ స్క్రీన్‌పై చూపబడింది. "
      : " The table is displayed on your screen. ";

  let codeReplaced = false;
  text = text.replace(/```[\s\S]*?```/g, () => {
    codeReplaced = true;
    return codeNotice;
  });
  text = text.replace(/```[\s\S]*$/g, () => (codeReplaced ? "" : codeNotice));

  text = text.replace(/\$\$[\s\S]*?\$\$/g, " ");
  text = text.replace(/\$([^$\n]{1,120})\$/g, "$1");
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1");
  text = text.replace(/https?:\/\/\S+/g, "");
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/【[^】]+】/g, " ");
  text = text.replace(/\[\s*(?:Doc|Knowledge|Source|Ref)\s*\d+\s*\]/gi, " ");
  text = text.replace(/\(\s*(?:Pages?|Source:)\s*[^)]{1,60}\)/gi, " ");

  const lines = text.split("\n");
  const out: string[] = [];
  let inTable = false;
  let tableNoticed = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^\|?[\s:-]+\|[\s|:-]+\|?$/.test(line)) {
      inTable = true;
      if (!tableNoticed) {
        out.push(tableNotice.trim());
        tableNoticed = true;
      }
      continue;
    }
    if (line.startsWith("|") && line.endsWith("|") && line.split("|").length >= 3) {
      if (inTable) {
        const cells = line
          .split("|")
          .map((c) => c.trim())
          .filter(Boolean);
        if (cells.length <= 4) {
          out.push(`${cells.join(", ")}.`);
        }
        continue;
      }
      inTable = true;
      continue;
    }
    inTable = false;
    tableNoticed = false;

    if (!line) {
      out.push("");
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      const heading = line.replace(/^#{1,6}\s+/, "").replace(/[*_`~]/g, "").trim();
      if (heading) out.push(heading.endsWith(".") ? heading : `${heading}.`);
      continue;
    }
    if (/^>\s*/.test(line)) {
      out.push(line.replace(/^>\s*/, "").trim());
      continue;
    }
    if (/^([-*_]){3,}$/.test(line)) continue;

    let normalized = line.replace(/^[-*•]\s+/, "").replace(/^\d+[.)]\s+/, "");
    if (normalized && !/[.!?।:;,]$/.test(normalized)) normalized += ".";
    out.push(normalized);
  }

  return out
    .join(" ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/[*_`#>|]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+([.,!?;:])/g, "$1")
    .trim();
}

/**
 * Splits speech text into natural ordered sentences (bounded length) for low-latency streaming TTS.
 */
export function splitIntoSentences(text: string): string[] {
  const cleaned = String(text || "").trim();
  if (!cleaned) return [];

  const raw = cleaned.match(/[^.!?।\n]+[.!?।]+|[^.!?।\n]+$/g) || [cleaned];
  const sentences: string[] = [];
  let buffer = "";

  for (const part of raw) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    // Merge very short fragments so prosody stays smooth
    if ((buffer + " " + trimmed).trim().length < 48) {
      buffer = buffer ? `${buffer} ${trimmed}` : trimmed;
    } else if (buffer) {
      sentences.push(buffer);
      buffer = trimmed;
    } else {
      buffer = trimmed;
    }
    if (buffer.length >= 220) {
      sentences.push(buffer);
      buffer = "";
    }
  }
  if (buffer) sentences.push(buffer);
  return sentences;
}

/**
 * Extracts completed sentences from a growing streaming buffer, returning the ready sentences
 * and the leftover incomplete tail.
 */
export function extractCompletedSentences(buffer: string): {
  ready: string[];
  remainder: string;
} {
  // Don't split inside an unclosed triple-backtick code fence
  const fenceMatches = buffer.match(/```/g);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    return { ready: [], remainder: buffer };
  }

  const ready: string[] = [];
  let remaining = buffer;

  while (true) {
    // Match sentence boundary (. ! ? । or double newline) followed by whitespace/newline
    const match = remaining.match(/^([\s\S]{18,}?(?:[.!?।](?=\s|$)|\n\n))/);
    if (!match) break;
    const chunk = match[1].trim();
    if (chunk) {
      ready.push(chunk);
    }
    remaining = remaining.slice(match[1].length);
  }

  return { ready, remainder: remaining };
}
