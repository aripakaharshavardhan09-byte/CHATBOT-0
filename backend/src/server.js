const { env, validateRequiredEnv } = require("./config/env");
const { connectDB, disconnectDB } = require("./config/db");
const { createApp } = require("./app");

async function start() {
  const missing = validateRequiredEnv();
  if (missing.length > 0) {
    console.warn(`[WARN] Missing environment variables: ${missing.join(", ")}`);
  }

  if (env.databaseUrl) {
    try {
      await connectDB();
      console.log("[DB] Connected to NeonDB PostgreSQL (pgvector schema verified)");
    } catch (err) {
      console.error(`[DB] NeonDB connection failed: ${err.message}`);
      process.exit(1);
    }
  } else {
    console.warn("[DB] DATABASE_URL not configured. Configure backend/.env before using database features.");
  }

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`[API] CHATBOT + backend listening on http://localhost:${env.port}`);
    console.log(`[AI] Groq configured: ${Boolean(env.groqApiKey)} | Default model: ${env.groqModel}`);
    console.log(`[RAG] AI service URL: ${env.aiServiceUrl}`);
  });

  const shutdown = async (signal) => {
    console.log(`\n[SYS] Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start();
