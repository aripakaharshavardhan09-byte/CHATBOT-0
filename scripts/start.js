const { spawn } = require("node:child_process");

const isProduction =
  process.env.RENDER === "true" || process.env.NODE_ENV === "production";

if (isProduction) {
  console.log("[START] Production mode detected -> starting CHATBOT + server (API + Frontend SPA)");
  const child = spawn("node", ["backend/src/server.js"], {
    stdio: "inherit",
    env: process.env,
  });
  child.on("exit", (code) => process.exit(code ?? 0));
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  process.on("SIGINT", () => child.kill("SIGINT"));
} else {
  console.log("[START] Development mode -> starting BACKEND, FRONTEND, and AI Service");
  const child = spawn(
    "npx",
    [
      "concurrently",
      "-n",
      "BACKEND,FRONTEND,AI",
      "-c",
      "blue,green,magenta",
      "npm --prefix backend start",
      "npm --prefix frontend run dev",
      "cd ai-service && .venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8001",
    ],
    {
      stdio: "inherit",
      shell: true,
      env: process.env,
    }
  );
  child.on("exit", (code) => process.exit(code ?? 0));
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  process.on("SIGINT", () => child.kill("SIGINT"));
}
