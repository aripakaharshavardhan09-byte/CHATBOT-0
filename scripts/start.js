const { spawn } = require("node:child_process");

const isProduction =
  process.env.RENDER === "true" || process.env.NODE_ENV === "production";

if (isProduction) {
  console.log("[START] Production mode detected -> starting CHATBOT + server (API + Frontend SPA)");
  const child = spawn(process.execPath, ["backend/src/server.js"], {
    stdio: "inherit",
    env: process.env,
  });
  child.on("exit", (code) => process.exit(code ?? 0));
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  process.on("SIGINT", () => child.kill("SIGINT"));
} else {
  console.log("[START] Development mode -> starting BACKEND, FRONTEND, and AI Service");
  const { concurrently } = require("concurrently");
  const { result } = concurrently(
    [
      { command: "npm --prefix backend start", name: "BACKEND", prefixColor: "blue" },
      { command: "npm --prefix frontend run dev", name: "FRONTEND", prefixColor: "green" },
      {
        command:
          "cd ai-service && .venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8001",
        name: "AI",
        prefixColor: "magenta",
      },
    ],
    {
      killOthersOn: ["failure", "success"],
      restartTries: 0,
    }
  );
  result.then(
    () => process.exit(0),
    () => process.exit(1)
  );
}
