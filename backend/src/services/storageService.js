const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { env } = require("../config/env");

function resolveLocalPath(storageKey) {
  const root = path.resolve(env.storageRoot);
  const target = path.resolve(root, String(storageKey || "").replace(/^[/\\]+/, ""));
  if (!target.startsWith(root + path.sep)) {
    throw new Error("Invalid storage key: path traversal blocked.");
  }
  return target;
}

async function storeUploadedFile({ tempFilePath, userId, fileType }) {
  const key = `${userId}/${crypto.randomUUID()}.${fileType}`;
  const destPath = resolveLocalPath(key);
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  await fs.promises.rename(tempFilePath, destPath);
  return {
    storageDriver: "local",
    storageKey: key,
    absolutePath: destPath,
  };
}

async function openFileReadStream(doc) {
  const absPath = resolveLocalPath(doc.storage_key);
  await fs.promises.access(absPath, fs.constants.R_OK);
  return fs.createReadStream(absPath);
}

async function deleteStoredFile(doc) {
  if (!doc || !doc.storage_key) return;
  try {
    const absPath = resolveLocalPath(doc.storage_key);
    await fs.promises.unlink(absPath);
  } catch {
    // Ignore ENOENT
  }
}

module.exports = {
  resolveLocalPath,
  storeUploadedFile,
  openFileReadStream,
  deleteStoredFile,
};
