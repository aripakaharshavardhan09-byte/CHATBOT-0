const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const { env } = require("./env");

let pool = null;
let connected = false;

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
  return getPool().query(text, params);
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
