const { connectDB, disconnectDB, query } = require("../config/db");

async function run() {
  console.log("[DB] Connecting to NeonDB PostgreSQL and initializing schema...");
  await connectDB();
  const tables = await query(`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename
  `);
  const exts = await query(`
    SELECT extname, extversion
    FROM pg_extension
    WHERE extname IN ('vector', 'pgcrypto')
    ORDER BY extname
  `);
  console.log("[DB] Extensions ready:", exts.rows.map((e) => `${e.extname}@${e.extversion}`).join(", "));
  console.log("[DB] Tables ready:", tables.rows.map((t) => t.tablename).join(", "));
  await disconnectDB();
}

run().catch((err) => {
  console.error("[DB] Initialization failed:", err.message);
  process.exit(1);
});
