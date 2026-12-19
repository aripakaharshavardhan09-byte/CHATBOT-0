const Groq = require("groq-sdk");
const { env } = require("../config/env");
const ApiError = require("../utils/ApiError");
const { compactMessages } = require("../utils/promptBuilder");

let groqClient = null;

function getGroqClient() {
  if (!env.groqApiKey) {
    throw new ApiError(
      503,
      "Groq API key is not configured on the backend. Add GROQ_API_KEY to backend/.env.",
      "GROQ_NOT_CONFIGURED"
    );
  }
  if (!groqClient) {
    groqClient = new Groq({ apiKey: env.groqApiKey });
  }
  return groqClient;
}

const AVAILABLE_MODELS = [
  {
    id: "openai/gpt-oss-120b",
    name: "GPT-OSS 120B",
    description: "Best quality for complex reasoning, RAG synthesis, and coding.",
    contextWindow: 131072,
  },
  {
    id: "openai/gpt-oss-20b",
    name: "GPT-OSS 20B",
    description: "Fast responses for quick Q&A and summaries.",
    contextWindow: 131072,
  },
  {
    id: "qwen/qwen3.8-27b",
    name: "Qwen 3.8 27B",
    description: "Balanced reasoning, coding, and multilingual understanding.",
    contextWindow: 131072,
  },
];

function resolveModel(requestedModel) {
  const allowed = new Set([
    env.groqModel,
    env.groqFallbackModel,
    ...AVAILABLE_MODELS.map((m) => m.id),
  ]);
  if (requestedModel && allowed.has(requestedModel)) {
    return requestedModel;
  }
  return env.groqModel;
}

function isRetryableGroqError(err) {
  const status = err?.status || err?.statusCode || err?.response?.status;
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function isTokenLimitError(err) {
  const status = err?.status || err?.statusCode || err?.response?.status;
  const msg = String(err?.message || "").toLowerCase();
  return (
    status === 413 ||
    msg.includes("request too large") ||
    msg.includes("reduce your message size") ||
    msg.includes("tokens per minute")
  );
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createCompletionWithRetry({
  messages,
  model,
  temperature = env.groqTemperature,
  maxTokens = Math.min(env.groqMaxTokens || 1500, 1500),
  stream = false,
  signal,
}) {
  const client = getGroqClient();
  const primaryModel = resolveModel(model);
  // Rotate across all available model buckets so each 8,000 TPM pool backs up the others
  const modelsToTry = [
    primaryModel,
    ...["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"].filter(
      (m) => m !== primaryModel
    ),
  ];

  let activeMessages = messages;
  let activeMaxTokens = maxTokens;
  let lastError = null;

  for (const activeModel of modelsToTry) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const result = await client.chat.completions.create(
          {
            model: activeModel,
            messages: activeMessages,
            temperature,
            max_tokens: activeMaxTokens,
            stream,
            ...(stream ? { stream_options: { include_usage: true } } : {}),
          },
          signal ? { signal } : undefined
        );
        return { result, model: activeModel };
      } catch (err) {
        if (err?.name === "AbortError" || signal?.aborted) {
          throw err;
        }
        lastError = err;
        const status = err?.status || err?.statusCode;

        // Auto-compact prompt immediately on 413 / TPM oversize errors and retry!
        if (isTokenLimitError(err)) {
          if (attempt === 0) {
            activeMessages = compactMessages(activeMessages, 9500);
            activeMaxTokens = Math.min(activeMaxTokens, 1200);
            continue;
          }
          if (attempt === 1) {
            activeMessages = compactMessages(activeMessages, 5800);
            activeMaxTokens = Math.min(activeMaxTokens, 950);
            continue;
          }
          // Try next model bucket
          break;
        }

        if (isRetryableGroqError(err) && attempt < 2) {
          const delayMs = 700 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
          await sleep(delayMs);
          continue;
        }
        if (status === 404 || status === 400 || status === 429) {
          break;
        }
        break;
      }
    }
  }

  const status = lastError?.status || lastError?.statusCode;
  if (status === 401) {
    throw new ApiError(502, "Invalid Groq API key configured on the server.", "GROQ_AUTH_ERROR");
  }
  if (status === 413 || isTokenLimitError(lastError)) {
    throw ApiError.tooMany(
      "That document excerpt is temporarily above the AI rate limit. Please wait a few seconds or ask a more specific question (for example, about a chapter or page range)."
    );
  }
  if (status === 429) {
    throw ApiError.tooMany("AI rate limit reached. Please wait a few seconds and try again.");
  }
  throw new ApiError(
    502,
    lastError?.message || "Failed to generate response from AI service.",
    "GROQ_ERROR"
  );
}

async function generateChatCompletion(params) {
  const { result, model } = await createCompletionWithRetry({ ...params, stream: false });
  const content = result.choices?.[0]?.message?.content || "";
  const usage = result.usage || {};
  return {
    content,
    model,
    tokenUsage: {
      promptTokens: usage.prompt_tokens || 0,
      completionTokens: usage.completion_tokens || 0,
      totalTokens: usage.total_tokens || 0,
    },
  };
}

async function streamChatCompletion({
  messages,
  model,
  temperature,
  maxTokens,
  signal,
  onDelta,
}) {
  const { result: stream, model: activeModel } = await createCompletionWithRetry({
    messages,
    model,
    temperature,
    maxTokens,
    stream: true,
    signal,
  });

  let fullContent = "";
  let tokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  for await (const chunk of stream) {
    if (signal?.aborted) break;
    const delta = chunk.choices?.[0]?.delta?.content || "";
    if (delta) {
      fullContent += delta;
      if (onDelta) onDelta(delta);
    }
    if (chunk.usage) {
      tokenUsage = {
        promptTokens: chunk.usage.prompt_tokens || 0,
        completionTokens: chunk.usage.completion_tokens || 0,
        totalTokens: chunk.usage.total_tokens || 0,
      };
    } else if (chunk.x_groq?.usage) {
      const u = chunk.x_groq.usage;
      tokenUsage = {
        promptTokens: u.prompt_tokens || 0,
        completionTokens: u.completion_tokens || 0,
        totalTokens: u.total_tokens || 0,
      };
    }
  }

  return { content: fullContent, model: activeModel, tokenUsage };
}

module.exports = {
  AVAILABLE_MODELS,
  resolveModel,
  generateChatCompletion,
  streamChatCompletion,
};
