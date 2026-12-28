const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const cookieParser = require("cookie-parser");

const { env } = require("./config/env");
const { apiLimiter } = require("./middleware/rateLimiter");
const { mongoSanitizeMiddleware } = require("./middleware/validate");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");

const authRoutes = require("./routes/authRoutes");
const documentRoutes = require("./routes/documentRoutes");
const chatRoutes = require("./routes/chatRoutes");
const knowledgeRoutes = require("./routes/knowledgeRoutes");
const voiceRoutes = require("./routes/voiceRoutes");
const systemRoutes = require("./routes/systemRoutes");

function createApp() {
  const app = express();

  app.set("trust proxy", 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      contentSecurityPolicy: false,
    })
  );

  const allowedOrigins = [
    ...env.frontendUrl.split(","),
    process.env.RENDER_EXTERNAL_URL || "",
  ]
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const host = req.headers.host;
    const sameOriginHttp = host ? `http://${host}` : "";
    const sameOriginHttps = host ? `https://${host}` : "";
    const isAllowed =
      !origin ||
      allowedOrigins.includes(origin) ||
      origin === sameOriginHttp ||
      origin === sameOriginHttps;

    return cors({
      origin: isAllowed ? origin || true : false,
      credentials: true,
      methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      exposedHeaders: [
        "X-Voice-Provider",
        "X-Voice-Language",
        "X-Voice-Id",
        "X-TTS-Latency-Ms",
      ],
    })(req, res, next);
  });

  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true, limit: "2mb" }));
  app.use(cookieParser());
  app.use(mongoSanitizeMiddleware);

  if (env.nodeEnv !== "test") {
    app.use(morgan("tiny"));
  }

  // Lightweight wake-up / uptime ping endpoint (no DB hit)
  app.get("/api/ping", (req, res) => {
    res.json({ ok: true, service: "chatbot-plus", timestamp: new Date().toISOString() });
  });

  app.use("/api", apiLimiter);

  app.use("/api", systemRoutes);
  app.use("/api/auth", authRoutes);
  app.use("/api/documents", documentRoutes);
  app.use("/api/knowledge", knowledgeRoutes);
  app.use("/api/voice", voiceRoutes);
  app.use("/api/chat", chatRoutes);

  // Serve built React SPA when frontend/dist exists (Render / single-service production)
  const frontendDist = path.resolve(__dirname, "../../frontend/dist");
  const indexHtml = path.join(frontendDist, "index.html");
  if (fs.existsSync(indexHtml)) {
    app.use(
      "/assets",
      express.static(path.join(frontendDist, "assets"), {
        maxAge: "1y",
        immutable: true,
      })
    );
    app.use(
      express.static(frontendDist, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-store");
          }
        },
      })
    );
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api") || req.path.startsWith("/assets")) return next();
      res.setHeader("Cache-Control", "no-store");
      return res.sendFile(indexHtml);
    });
  } else {
    app.get("/", (req, res) => {
      res.json({
        name: "CHATBOT + API",
        status: "running",
        health: "/api/health",
      });
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
