const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Readable } = require("stream");
const { env } = require("../config/env");
const { query } = require("../config/db");

function resolveLocalPath(storageKey) {
  const root = path.resolve(env.storageRoot);
  const target = path.resolve(root, String(storageKey || "").replace(/^[/\\]+/, ""));
  if (!target.startsWith(root + path.sep)) {
    throw new Error("Invalid storage key: path traversal blocked.");
  }
  return target;
}

/**
 * Fast dual-path upload storage:
 * 1. Writes local mirror immediately (~5ms) when running alongside local Python AI service so extraction starts instantly.
 * 2. Persists binary inside NeonDB (`document_files` BYTEA) so files survive Render restarts and never rely on disk.
 */
async function storeUploadedFile({
  tempFilePath,
  userId,
  fileType,
  documentId,
  mimeType,
  storageKey,
}) {
  const key = storageKey || `${userId}/${crypto.randomUUID()}.${fileType}`;
  const shouldMirrorLocal =
    !env.isProd && /localhost|127\.0\.0\.1/i.test(env.aiServiceUrl || "");

  const buffer = await fs.promises.readFile(tempFilePath);

  if (shouldMirrorLocal) {
    const destPath = resolveLocalPath(key);
    await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
    await fs.promises.rename(tempFilePath, destPath).catch(async () => {
      await fs.promises.writeFile(destPath, buffer);
      await fs.promises.unlink(tempFilePath).catch(() => {});
    });
  } else {
    await fs.promises.unlink(tempFilePath).catch(() => {});
  }

  const persistDbPromise = query(
    `INSERT INTO document_files (document_id, user_id, content, mime_type, file_size)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5)
     ON CONFLICT (document_id) DO UPDATE
     SET content = EXCLUDED.content, mime_type = EXCLUDED.mime_type, file_size = EXCLUDED.file_size`,
    [documentId, userId, buffer, mimeType || "", buffer.length]
  );

  // Locally, persist BYTEA right away in background so extraction starts in ~5ms; on Render await to guarantee durability
  if (shouldMirrorLocal) {
    persistDbPromise.catch((err) => {
      console.warn(`[STORAGE] Background NeonDB BYTEA backup failed for ${documentId}: ${err.message}`);
    });
  } else {
    await persistDbPromise;
  }

  return {
    storageDriver: "postgres",
    storageKey: key,
    buffer,
  };
}

async function getStoredFileBuffer(doc) {
  const dbRes = await query(
    `SELECT content FROM document_files WHERE document_id = $1::uuid AND user_id = $2::uuid`,
    [doc.id, doc.user_id]
  );
  if (dbRes.rows.length > 0 && dbRes.rows[0].content) {
    return dbRes.rows[0].content;
  }
  const absPath = resolveLocalPath(doc.storage_key);
  return fs.promises.readFile(absPath);
}

async function openFileReadStream(doc) {
  const buffer = await getStoredFileBuffer(doc);
  return Readable.from(buffer);
}

async function deleteStoredFile(doc) {
  if (!doc) return;
  await query(
    `DELETE FROM document_files WHERE document_id = $1::uuid AND user_id = $2::uuid`,
    [doc.id, doc.user_id]
  ).catch(() => {});
  if (doc.storage_key) {
    try {
      const absPath = resolveLocalPath(doc.storage_key);
      await fs.promises.unlink(absPath);
    } catch {
      // Ignore ENOENT
    }
  }
}

module.exports = {
  resolveLocalPath,
  storeUploadedFile,
  getStoredFileBuffer,
  openFileReadStream,
  deleteStoredFile,
};
