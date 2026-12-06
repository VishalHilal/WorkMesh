<div align="center">

<img src="frontend/src/assets/workmesh-logo.png" width="84" alt="WorkMesh AI logo" />

# WorkMesh AI

**Multi-tenant AI workspace: grounded RAG, multi-agent orchestration, and human-approved actions.**

[![CI](https://img.shields.io/github/actions/workflow/status/VishalHilal/WorkMesh/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/VishalHilal/WorkMesh/actions)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.11+-3776AB?style=flat-square&logo=python&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![LangGraph](https://img.shields.io/badge/LangGraph-multi--agent-1C3C3C?style=flat-square)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?style=flat-square&logo=docker&logoColor=white)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square)](CONTRIBUTING.md)

[Features](#-features) ·
[Usage Guide](#-usage-guide) ·
[Architecture](#-architecture) ·
[Quickstart](#-quickstart) ·
[Testing](#-testing) ·
[Runbook](docs/OPERATIONS_RUNBOOK.md) ·
[Live Demo](https://work-mesh-sigma.vercel.app)

</div>

---

## 💡 Why WorkMesh?

Company knowledge is scattered across PDFs, docs, and inboxes, and teams that adopt AI often do it without tenant isolation, approvals, or audit trails.

WorkMesh AI puts search, agents, and report generation in one workspace where **every answer is cited, every action is human-approved, and every event is logged**, with strict per-company data isolation.

---

## ✨ Features

| | Feature | What it does |
| :-: | :--- | :--- |
| 🔒 | **Multi-tenant auth & RBAC** | `EMPLOYEE`, `MANAGER`, `ADMIN`, `SUPER_ADMIN` roles. JWT `companyId` isolation on every query, vector search, S3 key, and audit log. |
| 🧪 | **Isolated demo sandbox** | Self-serve workspace signup plus per-device isolated read-only Quick Demo sessions (`POST /api/v1/auth/demo-session`) with scoped chat, reports, and analytics. |
| 📄 | **Document Hub** | Drag-and-drop PDF/DOCX/TXT upload to private S3, pgvector chunking (768-dim), retry endpoint, and live status polling. |
| 🔎 | **Grounded RAG + SSE streaming** | Semantic search with inline citations, Source Drawer, persistent multi-session threads, long-term user memory, and live Agent Steps timeline. |
| 🧠 | **LangGraph supervisor & fast paths** | Routes intent between `knowledge_agent` and `office_agent` (`MAX_SUPERVISOR_ITERATIONS = 3`) with zero-LLM fast paths and token-budget trimming. |
| 🔌 | **Remote MCP connectors (OAuth 2.1)** | Connect GitHub, Notion (Dynamic Client Registration + PKCE), Slack, Atlassian, and Custom HTTPS MCP servers with SSRF validation and per-tool permissions. |
| ✉️ | **Human-in-the-loop approvals** | Email drafts and write MCP tool calls pause for inline user review, argument editing, approval, or rejection via single-use tokens. |
| 📊 | **Report generation** | Grounded `.pdf` and `.docx` reports stored privately in S3 and delivered via short-lived presigned URLs. |
| 🛡️ | **Guardrails, observability & audit** | Pre-LLM prompt-injection defense, streaming PII/secret redaction, LangSmith tracing, golden RAG evals, `X-Request-Id`, and admin audit logs. |

---

## 📖 Usage Guide

Visit the [Live Demo](https://work-mesh-sigma.vercel.app) and sign in using either option:

- **1-Click Quick Demo (`Manager` / `Employee`)**: Launches an isolated per-device session (`POST /api/v1/auth/demo-session`) over seeded company documents. Your chat history and generated reports stay private to your browser, while uploads, memory, and connectors remain read-only.
- **Create a Free Workspace (`/signup`)**: Provisions your own isolated tenant (`companyId`) with separate users, documents, vectors, memories, and connector tokens—never shared with demo users or other workspaces.

| Feature | How it works |
| :--- | :--- |
| **Document Hub** (`/documents`) | Upload PDF, DOCX, or TXT files (up to 10 MB) to private S3, monitor `PENDING → PROCESSING → READY` ingestion into `pgvector`, or download via presigned URLs. |
| **AI Assistant** (`/assistant`) | Ask questions (or use voice input), scope queries to specific documents, toggle long-term memory, inspect clickable `[Source: ...]` citations in the Source Drawer, and watch live Agent Steps. |
| **Remote MCP Connectors** (`/connectors`) | Connect **GitHub**, **Notion** (OAuth 2.1 DCR + PKCE), **Slack**, **Atlassian** (Jira & Confluence), or any **Custom HTTPS MCP server**. Discover live tools, set per-tool policies (`Auto`, `Require Approval`, `Deny`), and review/edit write actions inline before execution. |
| **Reports** (`/reports`) | Generate grounded `.pdf` or `.docx` reports from company documents (with pre-generation guardrail & topic validation) and download them via short-lived presigned URLs. |
| **Admin & Audit** (`/admin/users`, `/admin/audit-logs`) | Manage workspace member roles (`EMPLOYEE`, `MANAGER`, `ADMIN`, `SUPER_ADMIN`) and review immutable audit logs for auth, document, report, and MCP events. |

---

## 🏗️ Architecture

### System overview

```mermaid
flowchart LR
    User([User])

    subgraph Client
        FE["<b>Frontend</b><br/>React 19 · Vite · Tailwind v4"]
    end

    subgraph Services
        BE["<b>Backend API</b><br/>Express 5 · TypeScript<br/>JWT · RBAC · Prisma"]
        AI["<b>AI Service</b><br/>FastAPI · LangGraph<br/>MCP tools"]
    end

    subgraph Data["Data layer (Neon)"]
        PG[("PostgreSQL<br/>+ pgvector 768-dim")]
        S3[("S3-compatible<br/>object storage")]
    end

    GEM{{"Google Gemini<br/>LLM + embeddings"}}

    User --> FE
    FE -->|"HTTPS /api/v1"| BE
    BE -->|"X-Internal-Key"| AI
    BE --> PG
    BE --> S3
    AI --> PG
    AI --> S3
    AI --> GEM
```

### Multi-agent supervisor

```mermaid
flowchart TD
    REQ([User request]) --> FP{"Fast paths<br/>(zero-LLM)"}
    FP -->|greeting / utility / off-topic / unsafe| END([Final response])
    FP -->|needs reasoning| MCP{"Remote MCP Router<br/>(if connectors enabled)"}

    MCP -->|read tool auto| EXEC["Execute MCP tool"]
    MCP -->|write tool| HA{{"Human approval<br/>(single-use token)"}}
    HA -->|approved| EXEC
    HA -->|rejected| END
    EXEC --> END

    MCP -->|no tool match| SUP{"Supervisor<br/>(max 3 iterations)"}
    SUP -->|company knowledge| KA["knowledge_agent<br/>RAG + citations"]
    SUP -->|drafting / spreadsheets| OA["office_agent<br/>Drafts & analytics"]
    SUP -->|done or limit reached| END

    KA --> SUP
    OA --> SUP
```

### Human-in-the-loop MCP tool approval

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Frontend
    participant BE as Backend
    participant AI as AI Service
    participant MCP as Remote MCP Server

    U->>FE: "Create a GitHub issue for the login bug"
    FE->>BE: POST /api/v1/rag/stream
    BE->>AI: Forward query + enabled MCP servers
    AI->>AI: Select tool & check policy (auto / approve / deny)
    AI-->>BE: Pause write action + approval_token + arguments
    BE-->>FE: Render inline MCP approval card
    U->>FE: Review / edit arguments and click Approve
    FE->>BE: POST /api/v1/connectors/mcp/actions/approve
    BE->>AI: POST /api/v1/mcp/execute (approved arguments)
    AI->>MCP: tools/call over HTTPS
    MCP-->>AI: Tool output
    AI-->>BE: Result + summary
    BE-->>FE: Display result + write audit log
```

### Tech stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Vitest, Playwright |
| **Backend** | Node.js, Express 5, TypeScript, Prisma ORM v7, Zod, Helmet, rate limiter, Vitest + Supertest |
| **AI service** | Python 3.11+, FastAPI, LangGraph, Google Gemini, LangSmith, MCP SDK (`streamable_http` / `sse`), SQLAlchemy + pgvector, python-docx, pypdf, Ruff, Pytest |
| **Infrastructure** | Neon PostgreSQL (pgvector), Neon S3-compatible storage, multi-stage Dockerfiles, Docker Compose |

---

## 🚀 Quickstart

### Option A: Docker Compose (recommended)

```bash
git clone https://github.com/VishalHilal/WorkMesh.git
cd WorkMesh

cp .env.docker.example .env
# Add GEMINI_API_KEY and storage credentials in .env

docker compose up --build -d
```

| Service | URL | Health check |
| :--- | :--- | :--- |
| Frontend | http://localhost:3000 | n/a |
| Backend API | http://localhost:4000 | `/api/v1/health/ready` |
| AI Service | http://localhost:8000 | `/api/v1/health` |

<details>
<summary><b>Option B: Local development (without Docker for app services)</b></summary>

<br />

**1. Database.** Start local pgvector, or point `DATABASE_URL` at Neon:

```bash
docker compose -f docker-compose.dev.yml up -d
```

**2. Backend**

```bash
cd backend
npm install
npx prisma migrate deploy
npm run db:seed
npm run dev
```

**3. AI service**

```bash
cd ai-service
python -m venv venv
source venv/Scripts/activate   # Windows Git Bash (Linux/macOS: source venv/bin/activate)
pip install -r requirements.txt
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

**4. Frontend** (runs on `http://localhost:5173`)

```bash
cd frontend
npm install
npm run dev
```

</details>

---

## 🧪 Testing

| Suite | Tests | Result |
| :--- | :-: | :--- |
| AI Service | 162 | Fast paths, RAG, supervisor, guardrails, MCP client, evals, reports |
| Backend | 128 | Auth, RBAC, documents, threads, MCP connectors, approvals, audit, health |
| Frontend | 42+ | Component and integration tests |
| E2E (Playwright) | 4 | Auth redirect, navigation, email approval, report generation |

<details>
<summary><b>Run the test suites</b></summary>

<br />

```bash
# AI Service
cd ai-service && ruff check . && pytest

# Backend
cd backend && npm run typecheck && npm run build && npm test

# Frontend
cd frontend && npm run lint && npm test && npm run build

# E2E (Chromium)
cd frontend && npm run test:e2e
```

</details>

---

## 🔐 Security

- Tenant isolation enforced at the query, vector, storage, and audit layers
- JWT auth with role-based access control
- Helmet headers, rate limiting, strict CORS allowlist, 1 MB JSON limit
- Private S3 storage with short-lived presigned URLs
- Immutable audit log for security-relevant events
- Internal service calls authenticated with `X-Internal-Key`

To report a vulnerability, see [SECURITY.md](SECURITY.md).

---

## 🗺️ Roadmap

- [x] Multi-tenant auth and RBAC
- [x] Document ingestion and grounded RAG with citations
- [x] SSE streaming responses with live Agent Steps timeline
- [x] LangGraph supervisor with human-in-the-loop approvals
- [x] Remote MCP connectors (GitHub, Notion DCR + PKCE, Slack, Atlassian, Custom HTTPS)
- [x] Zero-LLM fast paths, token-budget trimming, guardrails, and LangSmith evals
- [x] PDF/DOCX report generation
- [x] Audit logging, isolated demo sandbox, and production hardening
- [ ] Enterprise SSO (SAML / OIDC)
- [ ] Workspace billing and quota metering

---

## 📚 Documentation

- [Operational Runbook](docs/OPERATIONS_RUNBOOK.md): health probes, Neon point-in-time recovery, secret rotation, incident triage

---

## 🤝 Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first, then open an issue or pull request.

## 📄 License

Released under the [MIT License](LICENSE).

---

<div align="center">

Built by [Vishal](https://github.com/VishalHilal) · Created for learning and portfolio demonstration purposes only.

</div>
