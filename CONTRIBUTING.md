# Contributing to WorkMesh AI

Thank you for your interest in contributing to WorkMesh AI!

## Local Development Setup

1. **Start PostgreSQL (pgvector):**
   ```bash
   docker compose -f docker-compose.dev.yml up -d
   ```
2. **Backend (`http://localhost:4000`):**
   ```bash
   cd backend
   npm install
   npx prisma migrate deploy
   npm run db:seed
   npm run dev
   ```
3. **AI Service (`http://localhost:8000`):**
   ```bash
   cd ai-service
   python -m venv venv
   source venv/Scripts/activate   # Windows Git Bash (Linux/macOS: source venv/bin/activate)
   pip install -r requirements.txt
   alembic upgrade head
   uvicorn app.main:app --reload --port 8000
   ```
4. **Frontend (`http://localhost:5173`):**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

## Quality Checks Before Opening a PR

Run all checks for the services you modified:

```bash
# AI Service
cd ai-service && ruff check . && pytest

# Backend
cd backend && npm run typecheck && npm run build && npm test

# Frontend
cd frontend && npm run lint && npm test && npm run build
```

## Pull Request Guidelines

- Branch from up-to-date `origin/main` using `feat/...`, `fix/...`, or `docs/...`.
- Never commit secrets, `.env` files, or real API tokens (use synthetic test fixtures).
- Include tests for new endpoints, agents, or UI flows.
