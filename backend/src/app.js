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

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new Error("CORS origin not allowed"));
      },
      credentials: true,
      methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    })
  );

  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true, limit: "2mb" }));
  app.use(cookieParser());
  app.use(mongoSanitizeMiddleware);

  if (env.nodeEnv !== "test") {
    app.use(morgan("tiny"));
  }

  app.use("/api", apiLimiter);

  app.use("/api", systemRoutes);
  app.use("/api/auth", authRoutes);
  app.use("/api/documents", documentRoutes);
  app.use("/api/chat", chatRoutes);

  // Serve built React SPA when frontend/dist exists (Render / single-service production)
  const frontendDist = path.resolve(__dirname, "../../frontend/dist");
  const indexHtml = path.join(frontendDist, "index.html");
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(frontendDist));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api")) return next();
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
