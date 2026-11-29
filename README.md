<div align="center">

<!-- Replace with your logo: docs/assets/logo.png -->
<img src="docs/assets/logo.png" width="96" alt="WorkMesh AI logo" />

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

[Quickstart](#-quickstart) ·
[Architecture](#-architecture) ·
[Features](#-features) ·
[Testing](#-testing) ·
[Runbook](docs/OPERATIONS_RUNBOOK.md) ·
[Live Demo](https://your-demo-url)

<!-- Replace with a real demo GIF: docs/assets/demo.gif -->
<img src="docs/assets/demo.gif" width="800" alt="WorkMesh AI demo" />

</div>

---

## 💡 Why WorkMesh?

Company knowledge is scattered across PDFs, docs, and inboxes, and teams that adopt AI often do it without tenant isolation, approvals, or audit trails.

WorkMesh AI puts search, agents, and report generation in one workspace where **every answer is cited, every action is human-approved, and every event is logged**, with strict per-company data isolation.

---

## ✨ Features

| | Feature | What it does |
| :-: | :--- | :--- |
| 🔒 | **Multi-tenant auth and RBAC** | `EMPLOYEE`, `MANAGER`, `ADMIN`, `SUPER_ADMIN` roles. JWT `companyId` isolation on every query, vector search, S3 key, and audit log. |
| 📄 | **Document Hub** | Drag-and-drop PDF/DOCX/TXT upload to private S3, pgvector chunking, retry endpoint, live status polling. |
| 🔎 | **Grounded RAG assistant** | Semantic search with inline citations, a Source Drawer, and persistent multi-session threads. |
| 🧠 | **LangGraph supervisor** | Routes intent between `knowledge_agent` and `office_agent` with cycle guardrails (`MAX_SUPERVISOR_ITERATIONS = 3`). |
| ✉️ | **Human-in-the-loop email (MCP)** | Drafts pause at `human_approval_node` with a UUID4 `approval_token`. Review, approve, or reject inline. |
| 📊 | **Report generation** | Grounded `.pdf` and `.docx` reports stored privately in S3 and delivered via short-lived presigned URLs. |
| 🛡️ | **Production hardening** | `X-Request-Id` tracing, strict CORS allowlist, 1 MB payload limit, readiness probe, graceful shutdown, admin audit log viewer. |

<!-- Add screenshots here -->
<!--
<p align="center">
  <img src="docs/assets/chat.png" width="32%" alt="Chat with citations" />
  <img src="docs/assets/approval.png" width="32%" alt="Email approval" />
  <img src="docs/assets/audit.png" width="32%" alt="Audit log" />
</p>
-->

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
    REQ([User request]) --> SUP{"Supervisor<br/>(max 3 iterations)"}

    SUP -->|company knowledge| KA["knowledge_agent<br/>RAG + citations"]
    SUP -->|drafting / actions| OA["office_agent<br/>MCP email tools"]
    SUP -->|done or limit reached| END([Final response])

    KA --> SUP
    OA --> HA{{"human_approval_node"}}

    HA -->|approved| SEND["Send email"]
    HA -->|rejected| SUP
    SEND --> END
```

### Human-in-the-loop email approval

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Frontend
    participant BE as Backend
    participant AI as AI Service
    participant DB as PostgreSQL

    U->>FE: "Draft an email to the vendor"
    FE->>BE: POST /api/v1/chat
    BE->>AI: Forward request + tenant context
    AI->>AI: office_agent drafts email
    AI->>DB: Persist draft + approval_token (UUID4)
    AI-->>BE: Draft pending approval
    BE-->>FE: EmailDraftPanel data
    U->>FE: Review and approve
    FE->>BE: POST approve (approval_token)
    BE->>AI: Resume graph
    AI->>DB: Mark approved + write audit log
    AI-->>FE: Email sent
```

### Tech stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Vitest, Playwright |
| **Backend** | Node.js, Express 5, TypeScript, Prisma ORM v7, Zod, Helmet, rate limiter, Vitest + Supertest |
| **AI service** | Python 3.11+, FastAPI, LangGraph, Google Gemini, SQLAlchemy + pgvector, python-docx, pypdf, Ruff, Pytest |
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

**4. Frontend**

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
| AI Service | 90 | RAG, supervisor, MCP email, reports |
| Backend | 104 | Auth, RBAC, documents, threads, approvals, audit, security, health |
| Frontend | 42 | Component and integration tests |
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
- [x] LangGraph supervisor with human-in-the-loop email approval
- [x] PDF/DOCX report generation
- [x] Audit logging and production hardening
- [ ] Streaming responses
- [ ] Additional MCP tools (calendar, tickets)
- [ ] SSO (SAML / OIDC)
- [ ] Usage analytics dashboard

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

Built by [Vishal](https://github.com/VishalHilal)

</div>
