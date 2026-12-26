# CHATBOT +

LINK TO OPEN -https://chatbot-0-1akf.onrender.com

> **Your Documents. Your AI. Your Answers.**

**CHATBOT +** is a multi-user AI chatbot and Retrieval-Augmented Generation (RAG) workspace built with **React + TypeScript + Tailwind + shadcn/ui**, **Node.js + Express + NeonDB PostgreSQL (`pgvector`) + Groq SDK**, and a **Python FastAPI** document extraction, OCR, embedding, and vector search microservice.

## Quick Start

Start **backend + frontend** together from the project root:

```bash
npm start
```

- **Frontend:** http://localhost:5173
- **Backend API:** http://localhost:5001/api
- **Health Check:** http://localhost:5001/api/health

To start **backend + frontend + Python FastAPI AI service** together (once Python deps are installed):

```bash
npm run start:all
```

## Database & Commands

- Initialize / verify **NeonDB PostgreSQL + `pgvector`** schema:
  ```bash
  npm run db:init
  ```
- Run live integration, multi-user isolation, `pgvector`, and Groq API tests:
  ```bash
  npm test
  ```
- Build frontend for production:
  ```bash
  npm run build
  ```

## Architecture & Docs

- [NeonDB + pgvector Schema Guide](./docs/NEONDB_PGVECTOR.md)
- [System Architecture](./docs/ARCHITECTURE.md)

## Environment Files

- `backend/.env` — `DATABASE_URL` (NeonDB), `JWT_SECRET`, `JWT_REFRESH_SECRET`, `GROQ_API_KEY`, `GROQ_MODEL`, `AI_SERVICE_SECRET`
- `ai-service/.env` — `DATABASE_URL` (NeonDB), `AI_SERVICE_SECRET`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSION=384`
- `frontend/.env` — `VITE_API_URL=http://localhost:5001/api` (no secrets exposed to browser)

> All `.env` files are ignored by `.gitignore`. Rotate credentials before deploying publicly.
