const TELUGU_CHAR_RE = /[\u0C00-\u0C7F]/g;
const LATIN_CHAR_RE = /[A-Za-z]/g;

const SUPPORTED_LANGUAGES = [
  { code: "auto", label: "Auto Detect", nativeLabel: "Auto (EN + TE)" },
  { code: "en-IN", label: "English (India)", nativeLabel: "English (India)" },
  { code: "te-IN", label: "Telugu (India)", nativeLabel: "తెలుగు (భారతదేశం)" },
];

/**
 * Inspects Unicode script distribution to distinguish English, Telugu, and mixed Telugu-English.
 */
function detectTextLanguage(text) {
  const s = String(text || "").trim();
  if (!s) {
    return { languageCode: "en-IN", scriptMix: "english", teluguRatio: 0, latinRatio: 0, hasTelugu: false };
  }
  const teluguCount = (s.match(TELUGU_CHAR_RE) || []).length;
  const latinCount = (s.match(LATIN_CHAR_RE) || []).length;
  const totalLetters = teluguCount + latinCount;

  if (totalLetters === 0) {
    return { languageCode: "en-IN", scriptMix: "english", teluguRatio: 0, latinRatio: 0, hasTelugu: false };
  }

  const teluguRatio = teluguCount / totalLetters;
  const latinRatio = latinCount / totalLetters;
  const hasTelugu = teluguCount > 0;

  if (teluguCount > 0 && latinCount > 0 && latinRatio >= 0.12 && teluguRatio >= 0.12) {
    return {
      languageCode: "te-IN",
      scriptMix: "mixed",
      teluguRatio: Number(teluguRatio.toFixed(3)),
      latinRatio: Number(latinRatio.toFixed(3)),
      hasTelugu: true,
    };
  }
  if (teluguRatio >= 0.2) {
    return {
      languageCode: "te-IN",
      scriptMix: "telugu",
      teluguRatio: Number(teluguRatio.toFixed(3)),
      latinRatio: Number(latinRatio.toFixed(3)),
      hasTelugu: true,
    };
  }
  return {
    languageCode: "en-IN",
    scriptMix: "english",
    teluguRatio: Number(teluguRatio.toFixed(3)),
    latinRatio: Number(latinRatio.toFixed(3)),
    hasTelugu: false,
  };
}

function normalizeLanguageCode(raw) {
  const v = String(raw || "auto").trim().toLowerCase();
  if (v === "te" || v === "te-in" || v === "telugu") return "te-IN";
  if (v === "en" || v === "en-in" || v === "en-us" || v === "english") return "en-IN";
  return "auto";
}

function hasTeluguScript(text) {
  return /[\u0C00-\u0C7F]/.test(String(text || ""));
}

/**
 * Converts a Markdown AI response into natural speech-friendly text WITHOUT altering the displayed answer.
 * - Replaces fenced code blocks with a polite spoken notice
 * - Strips table separators, raw Markdown symbols, HTML tags, URLs, and inline citation tags
 * - Preserves headings, list phrasing, technical names, numbers, and Telugu script
 */
function formatForSpeech(markdown, options = {}) {
  const lang = options.languageCode === "te-IN" ? "te-IN" : "en-IN";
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

  // 1. Replace fenced code blocks before stripping symbols
  let codeReplaced = false;
  text = text.replace(/```[\s\S]*?```/g, () => {
    codeReplaced = true;
    return codeNotice;
  });
  // Handle unclosed streaming fence at end
  text = text.replace(/```[\s\S]*$/g, () => (codeReplaced ? "" : codeNotice));

  // 2. Replace LaTeX display math blocks
  text = text.replace(/\$\$[\s\S]*?\$\$/g, " ");
  text = text.replace(/\$([^$\n]{1,120})\$/g, "$1");

  // 3. Convert Markdown links [label](url) -> label; drop bare URLs
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1");
  text = text.replace(/https?:\/\/\S+/g, "");

  // 4. Remove HTML tags and raw citation brackets like [Doc 1] or 【Excerpt 2】
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/【[^】]+】/g, " ");
  text = text.replace(/\[\s*(?:Doc|Knowledge|Source|Ref)\s*\d+\s*\]/gi, " ");
  text = text.replace(/\(\s*(?:Pages?|Source:)\s*[^)]{1,60}\)/gi, " ");

  // 5. Handle Markdown tables gracefully: collapse separator lines and excessive pipes
  const lines = text.split("\n");
  const cleanedLines = [];
  let inTable = false;
  let tableNoticed = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^\|?[\s:-]+\|[\s|:-]+\|?$/.test(line)) {
      inTable = true;
      if (!tableNoticed) {
        cleanedLines.push(tableNotice.trim());
        tableNoticed = true;
      }
      continue;
    }
    if (line.startsWith("|") && line.endsWith("|") && line.split("|").length >= 3) {
      if (inTable) {
        // Keep short row text read naturally, skipping divider pipes
        const cells = line
          .split("|")
          .map((c) => c.trim())
          .filter(Boolean);
        if (cells.length <= 4) {
          cleanedLines.push(`${cells.join(", ")}.`);
        }
        continue;
      }
      inTable = true;
      continue;
    }
    inTable = false;
    tableNoticed = false;

    if (!line) {
      cleanedLines.push("");
      continue;
    }

    // Headings become clean spoken sentences with a pause
    if (/^#{1,6}\s+/.test(line)) {
      const heading = line.replace(/^#{1,6}\s+/, "").replace(/[*_`~]/g, "").trim();
      if (heading) cleanedLines.push(heading.endsWith(".") ? heading : `${heading}.`);
      continue;
    }

    // Blockquotes
    if (/^>\s*/.test(line)) {
      cleanedLines.push(line.replace(/^>\s*/, "").trim());
      continue;
    }

    // Horizontal rules
    if (/^([-*_]){3,}$/.test(line)) {
      continue;
    }

    // Bullet / numbered lists: add crisp pause punctuation
    let normalized = line.replace(/^[-*•]\s+/, "").replace(/^\d+[.)]\s+/, "");
    if (normalized && !/[.!?।:;,]$/.test(normalized)) {
      normalized += ".";
    }
    cleanedLines.push(normalized);
  }

  text = cleanedLines.join(" ");

  // 6. Strip remaining Markdown emphasis/backticks (keep inner text!)
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/__([^_]+)__/g, "$1");
  text = text.replace(/\*([^*]+)\*/g, "$1");
  text = text.replace(/~~([^~]+)~~/g, "$1");
  text = text.replace(/[*_`#>|]/g, " ");

  // 7. Collapse whitespace and duplicate periods
  text = text
    .replace(/\s+/g, " ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+([.,!?;:])/g, "$1")
    .trim();

  return text;
}

/**
 * Escapes XML special characters for safe SSML construction.
 */
function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Segments mixed Telugu + English text into ordered language runs while preserving technical words
 * (e.g., "Node.js అనేది JavaScript runtime environment.") for natural multilingual SSML playback.
 */
function segmentMixedLanguageText(text, defaultLang = "en-IN") {
  const input = String(text || "").trim();
  if (!input) return [];

  const tokens = input.match(/\s+|[^\s]+/g) || [];
  const runs = [];

  let currentLang = null;
  let buffer = "";

  const classifyToken = (tok) => {
    if (/^\s+$/.test(tok)) return "ws";
    const te = (tok.match(TELUGU_CHAR_RE) || []).length;
    const en = (tok.match(LATIN_CHAR_RE) || []).length;
    if (te > 0 && en === 0) return "te-IN";
    if (en > 0 && te === 0) return "en-IN";
    if (te > 0 && en > 0) return te >= en ? "te-IN" : "en-IN";
    // Numbers / punctuation inherit current language
    return "neutral";
  };

  for (const tok of tokens) {
    const cls = classifyToken(tok);
    if (cls === "ws" || cls === "neutral") {
      if (currentLang) {
        buffer += tok;
      } else {
        currentLang = defaultLang;
        buffer += tok;
      }
      continue;
    }
    if (currentLang === null) {
      currentLang = cls;
      buffer = tok;
    } else if (cls === currentLang) {
      buffer += tok;
    } else {
      const trimmed = buffer.trim();
      if (trimmed) runs.push({ lang: currentLang, text: trimmed });
      currentLang = cls;
      buffer = tok;
    }
  }

  const tail = buffer.trim();
  if (tail) runs.push({ lang: currentLang || defaultLang, text: tail });
  return runs;
}

/**
 * Builds Azure AI Speech SSML supporting mixed Telugu-English neural voices and speaking rate.
 */
function buildMultilingualSsml({
  text,
  defaultLang = "en-IN",
  voiceEn = "en-IN-AashiNeural",
  voiceTe = "te-IN-ShrutiNeural",
  speed = 1.0,
}) {
  const clampedSpeed = Math.max(0.5, Math.min(2.0, Number(speed) || 1.0));
  const ratePercent = Math.round((clampedSpeed - 1.0) * 100);
  const rateStr = `${ratePercent >= 0 ? "+" : ""}${ratePercent}%`;

  const runs = segmentMixedLanguageText(text, defaultLang);
  if (runs.length === 0) return "";

  const voiceBlocks = runs.map((run) => {
    const voiceName = run.lang === "te-IN" ? voiceTe : voiceEn;
    return `<voice name="${escapeXml(voiceName)}"><prosody rate="${rateStr}">${escapeXml(
      run.text
    )}</prosody></voice>`;
  });

  const rootLang = defaultLang === "te-IN" ? "te-IN" : "en-IN";
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${rootLang}">${voiceBlocks.join(
    '<break time="90ms"/>'
  )}</speak>`;
}

module.exports = {
  SUPPORTED_LANGUAGES,
  detectTextLanguage,
  normalizeLanguageCode,
  hasTeluguScript,
  formatForSpeech,
  segmentMixedLanguageText,
  buildMultilingualSsml,
  escapeXml,
};
