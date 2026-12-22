const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");
const { query } = require("../config/db");

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "have", "has", "had", "what", "which", "who", "whom", "where", "when", "why",
  "how", "does", "did", "can", "could", "should", "would", "will", "about",
  "into", "your", "their", "there", "been", "being", "than", "then", "also",
  "tell", "give", "show", "explain", "document", "please", "page", "pages",
  "pdf", "doc", "docx", "file", "notes", "me", "my", "is", "in", "of", "to",
  "on", "at", "by", "as", "an", "or", "be", "it",
]);

const OVERVIEW_RE =
  /\b(analy[sz]e|analysis|explain\s+(?:the\s+|this\s+)?(?:doc|document|pdf|file|content|notes)|summari[sz]e|summary|overview|whole\s+(?:doc|document|pdf|file)|entire\s+(?:doc|document|pdf|file)|full\s+(?:doc|document|pdf|content|notes)|what(?:'s|\s+is)\s+(?:in|inside|this)\s+(?:the\s+|this\s+)?(?:doc|document|pdf|file|notes)|all\s+(?:topics|points|contents|sections|chapters)|table\s+of\s+contents|main\s+(?:objective|idea|topics|points|contents)|give\s+me\s+(?:the\s+)?content)\b/i;

function extractTerms(q) {
  const tokens = String(q || "")
    .toLowerCase()
    .match(/[a-z0-9]{2,}/g) || [];
  return [...new Set(tokens.filter((t) => !STOPWORDS.has(t)))];
}

function detectPageRange(q) {
  const rangeMatch = String(q || "").match(
    /\bpages?\s+(\d{1,4})\s*(?:to|through|-|–)\s*(?:pages?\s+)?(\d{1,4})\b/i
  );
  if (rangeMatch) {
    const a = parseInt(rangeMatch[1], 10);
    const b = parseInt(rangeMatch[2], 10);
    return a <= b ? [a, b] : [b, a];
  }
  const singleMatch = String(q || "").match(/\bon\s+page\s+(\d{1,4})\b/i);
  if (singleMatch) {
    const p = parseInt(singleMatch[1], 10);
    return [p, p];
  }
  return [null, null];
}

function inferHeading(text, fallback = null) {
  for (const raw of String(text || "").split("\n").slice(0, 6)) {
    const line = raw.trim().replace(/^#+\s*/, "");
    if (line.length >= 3 && line.length <= 90 && !line.endsWith(".")) {
      return line;
    }
  }
  return fallback;
}

function countWords(text) {
  const m = String(text || "").match(/\S+/g);
  return m ? m.length : 0;
}

function chunkPagesList(pages, targetChars = 2600, overlapChars = 350) {
  const chunks = [];
  let buffer = "";
  let bufferPages = new Set();
  let currentHeading = null;
  let chunkIndex = 0;

  const flush = () => {
    const clean = buffer.trim();
    if (!clean) return;
    const pageNums = [...bufferPages].sort((a, b) => a - b);
    chunks.push({
      chunkIndex,
      text: clean,
      tokenCount: Math.ceil(clean.length / 4),
      pageNumbers: pageNums,
      sectionHeading: currentHeading,
    });
    chunkIndex += 1;
  };

  for (const p of pages) {
    if (!p.text || !p.text.trim()) continue;
    if (p.sectionHeading) currentHeading = p.sectionHeading;
    const paras = p.text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
    for (const para of paras) {
      if (buffer && buffer.length + para.length + 2 > targetChars) {
        flush();
        const tail = buffer.slice(Math.max(0, buffer.length - overlapChars));
        buffer = tail.trim();
        bufferPages = new Set([p.pageNumber]);
      }
      buffer = buffer ? `${buffer}\n\n${para}` : para;
      bufferPages.add(p.pageNumber);
    }
  }
  flush();
  return chunks;
}

/**
 * Pure-JS fallback document extractor for single-service deployments (e.g. Render free tier)
 * when the Python FastAPI AI microservice is not running.
 * Stores extracted pages & chunks directly inside NeonDB PostgreSQL.
 */
async function processDocumentInNode({ doc, fileBuffer }) {
  await query(
    `UPDATE documents
     SET processing_status = 'extracting',
         processing_progress = 20,
         processing_message = 'Extracting text from document...',
         updated_at = NOW()
     WHERE id = $1::uuid AND user_id = $2::uuid`,
    [doc.id, doc.user_id]
  );

  let pages = [];
  let totalPages = 0;
  let warnings = [];

  if (doc.file_type === "pdf") {
    const pageTexts = [];
    const parsed = await pdfParse(fileBuffer, {
      async pagerender(pageData) {
        const textContent = await pageData.getTextContent({
          normalizeWhitespace: false,
          disableCombineTextItems: false,
        });
        let lastY;
        let text = "";
        for (const item of textContent.items || []) {
          if (lastY === item.transform[5] || lastY === undefined) {
            text += item.str;
          } else {
            text += "\n" + item.str;
          }
          lastY = item.transform[5];
        }
        pageTexts.push(text.replace(/\x00/g, "").trim());
        return text;
      },
    });
    totalPages = parsed.numpages || pageTexts.length;
    let heading = null;
    pages = pageTexts.map((txt, idx) => {
      const cleaned = txt.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      heading = inferHeading(cleaned, heading);
      const words = countWords(cleaned);
      return {
        pageNumber: idx + 1,
        text: cleaned,
        charCount: cleaned.length,
        wordCount: words,
        sectionHeading: heading,
        method: cleaned ? "pdf-parse" : "blank",
        isBlank: words === 0,
      };
    });
  } else if (doc.file_type === "docx") {
    const result = await mammoth.extractRawText({ buffer: fileBuffer });
    const fullText = String(result.value || "").replace(/\r\n/g, "\n").trim();
    const words = fullText.split(/\s+/).filter(Boolean);
    const wordsPerPage = 450;
    let heading = null;
    for (let i = 0; i < Math.max(1, Math.ceil(words.length / wordsPerPage)); i += 1) {
      const slice = words.slice(i * wordsPerPage, (i + 1) * wordsPerPage).join(" ");
      heading = inferHeading(slice, heading);
      pages.push({
        pageNumber: i + 1,
        text: slice,
        charCount: slice.length,
        wordCount: countWords(slice),
        sectionHeading: heading,
        method: slice ? "mammoth" : "blank",
        isBlank: !slice.trim(),
      });
    }
    totalPages = pages.length;
  } else {
    throw new Error(`Unsupported file type: ${doc.file_type}`);
  }

  const totalWords = pages.reduce((s, p) => s + p.wordCount, 0);
  const totalCharacters = pages.reduce((s, p) => s + p.charCount, 0);
  const extractedPages = pages.filter((p) => !p.isBlank).length;
  const blankPages = pages.filter((p) => p.isBlank).map((p) => p.pageNumber);

  if (totalWords === 0) {
    const errMsg =
      "This PDF appears to be scanned/image-only with no selectable text. Start the Python OCR service (or upload a text-based PDF/DOCX) to extract scanned pages.";
    await query(
      `UPDATE documents
       SET processing_status = 'failed',
           processing_progress = 100,
           processing_message = $1,
           processing_error = $1,
           total_pages = $2,
           extracted_pages = 0,
           updated_at = NOW()
       WHERE id = $3::uuid AND user_id = $4::uuid`,
      [errMsg, totalPages, doc.id, doc.user_id]
    );
    return { status: "failed", error: errMsg };
  }

  await query(
    `UPDATE documents
     SET processing_status = 'chunking',
         processing_progress = 60,
         processing_message = 'Indexing pages in NeonDB...',
         updated_at = NOW()
     WHERE id = $1::uuid AND user_id = $2::uuid`,
    [doc.id, doc.user_id]
  );

  // Store pages cleanly inside NeonDB in a single batched multi-row INSERT
  await query(
    `DELETE FROM document_pages WHERE user_id = $1::uuid AND document_id = $2::uuid`,
    [doc.user_id, doc.id]
  );
  if (pages.length > 0) {
    const pageBatchSize = 25;
    for (let i = 0; i < pages.length; i += pageBatchSize) {
      const slice = pages.slice(i, i + pageBatchSize);
      const vals = [];
      const placeholders = slice.map((p, idx) => {
        vals.push(doc.user_id, doc.id, p.pageNumber, p.text, p.charCount, p.wordCount, p.sectionHeading, p.method, p.isBlank);
        const bb = idx * 9;
        return `($${bb + 1}::uuid, $${bb + 2}::uuid, $${bb + 3}, $${bb + 4}, $${bb + 5}, $${bb + 6}, $${bb + 7}, $${bb + 8}, $${bb + 9}, FALSE, FALSE, FALSE, NULL)`;
      });
      await query(
        `INSERT INTO document_pages
           (user_id, document_id, page_number, text, char_count, word_count,
            section_heading, method, is_blank, ocr_required, ocr_succeeded, has_tables, error)
         VALUES ${placeholders.join(", ")}`,
        vals
      );
    }
  }

  // Store chunks inside NeonDB in batched multi-row INSERT (much faster over Neon serverless!)
  const chunks = chunkPagesList(pages);
  await query(
    `DELETE FROM document_chunks WHERE user_id = $1::uuid AND document_id = $2::uuid`,
    [doc.user_id, doc.id]
  );
  if (chunks.length > 0) {
    const chunkBatchSize = 25;
    for (let i = 0; i < chunks.length; i += chunkBatchSize) {
      const slice = chunks.slice(i, i + chunkBatchSize);
      const vals = [];
      const placeholders = slice.map((c, idx) => {
        vals.push(
          doc.user_id,
          doc.id,
          doc.original_file_name,
          c.chunkIndex,
          c.text,
          c.tokenCount,
          c.pageNumbers,
          c.sectionHeading,
          JSON.stringify({ pageStart: c.pageNumbers[0], pageEnd: c.pageNumbers[c.pageNumbers.length - 1] })
        );
        const bb = idx * 9;
        return `($${bb + 1}::uuid, $${bb + 2}::uuid, $${bb + 3}, $${bb + 4}, $${bb + 5}, $${bb + 6}, $${bb + 7}::int[], $${bb + 8}, NULL, $${bb + 9}::jsonb)`;
      });
      await query(
        `INSERT INTO document_chunks
           (user_id, document_id, original_file_name, chunk_index, text,
            token_count, page_numbers, section_heading, embedding, metadata)
         VALUES ${placeholders.join(", ")}`,
        vals
      );
    }
  }

  const report = {
    totalPages,
    extractedPages,
    pagesRequiringOcr: [],
    pagesOcrSucceeded: [],
    blankPages,
    failedPages: [],
    totalWords,
    totalCharacters,
    isComplete: extractedPages + blankPages.length === totalPages,
    ocrAvailable: false,
    warnings,
    pageStatuses: pages.map((p) => ({
      pageNumber: p.pageNumber,
      status: p.isBlank ? "blank" : "extracted",
      method: p.method,
      wordCount: p.wordCount,
      charCount: p.charCount,
      hasTables: false,
      ocrRequired: false,
      ocrSucceeded: false,
      error: null,
    })),
  };

  await query(
    `UPDATE documents
     SET processing_status = 'completed',
         processing_progress = 100,
         processing_message = $1,
         processing_error = NULL,
         total_pages = $2,
         extracted_pages = $3,
         failed_pages = '[]'::jsonb,
         total_words = $4,
         total_characters = $5,
         chunk_count = $6,
         extraction_report = $7::jsonb,
         updated_at = NOW()
     WHERE id = $8::uuid AND user_id = $9::uuid`,
    [
      `Ready (${chunks.length} chunks indexed across ${extractedPages} page(s))`,
      totalPages,
      extractedPages,
      totalWords,
      totalCharacters,
      chunks.length,
      JSON.stringify(report),
      doc.id,
      doc.user_id,
    ]
  );

  return { status: "completed", chunkCount: chunks.length, totalPages, extractedPages };
}

/**
 * Fast, direct NeonDB retrieval (used automatically when Python AI service is unavailable,
 * such as on a single Render Web Service!). Combines:
 * - Page-range extraction ("pages 20 to 40")
 * - Full-document overview sampling ("analyze / summarize / explain the doc")
 * - PostgreSQL Full-Text Search (ts_rank_cd) + exact phrase + keyword + heading scoring
 */
async function retrieveChunksFromNeonDB({ userId, query: userQuery, documentIds, topK = 6 }) {
  if (!documentIds || documentIds.length === 0) {
    return { chunks: [], retrievalMethod: "no_documents" };
  }

  const docRes = await query(
    `SELECT id, original_file_name FROM documents WHERE user_id = $1::uuid AND id = ANY($2::uuid[])`,
    [userId, documentIds]
  );
  if (docRes.rows.length === 0) {
    return { chunks: [], retrievalMethod: "no_owned_documents" };
  }
  const ownedIds = docRes.rows.map((r) => r.id);
  const docNames = Object.fromEntries(docRes.rows.map((r) => [r.id, r.original_file_name]));

  const mapRow = (r, score = 0.75, method = "neondb_fts") => ({
    chunkId: r.id,
    documentId: r.document_id,
    originalFileName: docNames[r.document_id] || r.original_file_name || "Document",
    chunkIndex: Number(r.chunk_index || 0),
    text: r.text || "",
    pageNumbers: Array.isArray(r.page_numbers) ? r.page_numbers : [],
    sectionHeading: r.section_heading || null,
    score: Number(score.toFixed(4)),
    retrievalMethod: method,
  });

  // 1. Explicit page-range query
  const [pStart, pEnd] = detectPageRange(userQuery);
  if (pStart !== null && pEnd !== null) {
    const r = await query(
      `SELECT id, document_id, original_file_name, chunk_index, text, page_numbers, section_heading
       FROM document_chunks
       WHERE user_id = $1::uuid
         AND document_id = ANY($2::uuid[])
         AND EXISTS (SELECT 1 FROM unnest(page_numbers) AS p WHERE p BETWEEN $3 AND $4)
       ORDER BY document_id, chunk_index
       LIMIT $5`,
      [userId, ownedIds, pStart, pEnd, Math.max(topK, 10)]
    );
    if (r.rows.length > 0) {
      return {
        chunks: r.rows.map((row) => mapRow(row, 1.0, "page_range_filter")),
        retrievalMethod: "page_range_filter",
      };
    }
  }

  // 2. Broad overview / analyze / summarize queries
  if (OVERVIEW_RE.test(userQuery)) {
    const r = await query(
      `SELECT id, document_id, original_file_name, chunk_index, text, page_numbers, section_heading
       FROM document_chunks
       WHERE user_id = $1::uuid AND document_id = ANY($2::uuid[])
       ORDER BY document_id, chunk_index`,
      [userId, ownedIds]
    );
    if (r.rows.length > 0) {
      const maxOverview = Math.max(topK, 8);
      let sampled = r.rows;
      if (r.rows.length > maxOverview) {
        const head = r.rows.slice(0, 2);
        const tail = [r.rows[r.rows.length - 1]];
        const middle = r.rows.slice(2, -1);
        const slots = Math.max(1, maxOverview - head.length - tail.length);
        const step = middle.length / slots;
        const picked = Array.from({ length: slots }, (_, i) =>
          middle[Math.min(middle.length - 1, Math.floor(i * step))]
        );
        sampled = [...head, ...picked, ...tail];
      }
      return {
        chunks: sampled.map((row) => mapRow(row, 1.0, "document_overview")),
        retrievalMethod: "document_overview",
      };
    }
  }

  // 3. Hybrid PostgreSQL FTS + keyword/heading scoring
  const terms = extractTerms(userQuery);
  const allRes = await query(
    `SELECT id, document_id, original_file_name, chunk_index, text, page_numbers, section_heading,
            CASE WHEN $3 <> '' THEN ts_rank_cd(to_tsvector('english', text), websearch_to_tsquery('english', $3)) ELSE 0 END AS fts_score
     FROM document_chunks
     WHERE user_id = $1::uuid AND document_id = ANY($2::uuid[])
     ORDER BY fts_score DESC, document_id, chunk_index
     LIMIT 60`,
    [userId, ownedIds, String(userQuery || "").slice(0, 300)]
  );

  if (allRes.rows.length === 0) {
    return { chunks: [], retrievalMethod: "neondb_fts" };
  }

  const lowerQ = String(userQuery || "").trim().toLowerCase();
  const scored = allRes.rows.map((row) => {
    const textLower = String(row.text || "").toLowerCase();
    const headLower = String(row.section_heading || "").toLowerCase();
    const fts = Number(row.fts_score || 0);

    let kw = 0;
    if (lowerQ.length >= 2 && textLower.includes(lowerQ)) {
      kw += 0.55;
    }
    if (terms.length > 0) {
      const hits = terms.filter((t) => textLower.includes(t)).length;
      const headHits = terms.filter((t) => headLower.includes(t)).length;
      kw += 0.65 * (hits / terms.length) + 0.3 * (headHits / terms.length);
    }

    const totalScore = Math.min(1.0, fts * 1.4 + kw);
    return { row, totalScore };
  });

  scored.sort((a, b) => b.totalScore - a.totalScore);
  // Strict relevance filtering: NEVER return unrelated opening chunks when nothing matched!
  const matched = scored.filter((s) => s.totalScore >= 0.12).slice(0, topK);
  if (matched.length === 0) {
    return { chunks: [], retrievalMethod: "neondb_fts_no_match" };
  }

  matched.sort((a, b) => {
    if (a.row.document_id !== b.row.document_id) {
      return a.row.document_id.localeCompare(b.row.document_id);
    }
    return Number(a.row.chunk_index) - Number(b.row.chunk_index);
  });

  return {
    chunks: matched.map((c) => mapRow(c.row, c.totalScore, "neondb_fts")),
    retrievalMethod: "neondb_fts",
  };
}

module.exports = {
  processDocumentInNode,
  retrieveChunksFromNeonDB,
};
