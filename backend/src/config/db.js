const dns = require("dns");
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const { env } = require("./env");

// Prefer IPv4 DNS resolution to avoid intermittent IPv6 ENOTFOUND errors on local networks
if (typeof dns.setDefaultResultOrder === "function") {
  dns.setDefaultResultOrder("ipv4first");
}

let pool = null;
let connected = false;

const TRANSIENT_DB_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "57P01",
  "08001",
  "08006",
  "08003",
]);

function isTransientDbError(err) {
  if (!err) return false;
  if (TRANSIENT_DB_CODES.has(err.code)) return true;
  const msg = String(err.message || "");
  return /ENOTFOUND|EAI_AGAIN|ECONNRESET|Connection terminated|timeout/i.test(msg);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeConnectionString(rawUrl) {
  if (!rawUrl) return rawUrl;
  // Explicitly preserve verify-full semantics to avoid pg v9 deprecation warning
  return rawUrl
    .replace(/([?&])sslmode=require(&|$)/, "$1sslmode=verify-full$2")
    .replace(/([?&])sslmode=prefer(&|$)/, "$1sslmode=verify-full$2");
}

function getPool() {
  if (!pool) {
    const raw = env.databaseUrl;
    if (!raw) {
      throw new Error("DATABASE_URL is not set. Add your NeonDB URL to backend/.env.");
    }
    const connectionString = normalizeConnectionString(raw);
    const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
    pool = new Pool({
      connectionString,
      max: 15,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ssl: isLocal ? false : { rejectUnauthorized: true },
    });
    pool.on("error", (err) => {
      console.error("[DB] Unexpected idle client error:", err.message);
      connected = false;
    });
  }
  return pool;
}

async function query(text, params = []) {
  const maxAttempts = 3;
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await getPool().query(text, params);
      connected = true;
      return result;
    } catch (err) {
      lastErr = err;
      if (!isTransientDbError(err) || attempt === maxAttempts) {
        if (isTransientDbError(err)) connected = false;
        throw err;
      }
      await sleep(attempt * 300);
    }
  }
  throw lastErr;
}

async function initSchema() {
  const schemaPath = path.resolve(__dirname, "../db/schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  await getPool().query(sql);
}

async function connectDB(urlOverride) {
  if (urlOverride) {
    env.databaseUrl = urlOverride;
    if (pool) {
      await pool.end().catch(() => {});
      pool = null;
    }
  }
  const res = await getPool().query("SELECT 1 AS ok");
  connected = res.rows?.[0]?.ok === 1;
  await initSchema();
  return getPool();
}

async function disconnectDB() {
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
  }
  connected = false;
}

function getDBStatus() {
  return {
    connected,
    state: connected ? "connected" : "disconnected",
    engine: "neondb-postgresql-pgvector",
  };
}

module.exports = {
  getPool,
  query,
  initSchema,
  connectDB,
  disconnectDB,
  getDBStatus,
};
