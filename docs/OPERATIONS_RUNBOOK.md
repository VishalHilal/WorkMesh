# WorkMesh AI — Operational Runbook

## 1. Health & Readiness Probes

| Endpoint | Purpose | Expected `200 OK` | `503` Meaning |
| :--- | :--- | :--- | :--- |
| `GET /` | Liveness check (Railway/load balancer) | `{ status: "ok" }` | Process down |
| `GET /api/v1/health` | Backend + PostgreSQL check | `services.database === "ok"` | Neon DB unreachable |
| `GET /api/v1/health/ready` | Deep readiness (PostgreSQL + Python AI service) | `database === "ok"` & `aiService === "ok"` | DB or AI service degraded |

---

## 2. Database Backup & Restore (Neon PostgreSQL)

- **Point-in-time recovery**: Use Neon Console → **Branches → Restore** to create a recovery branch from any timestamp before a bad migration or incident.
- **Schema migrations**:
  ```bash
  cd backend
  npx prisma migrate deploy
  ```
- **AI service vector schema (Alembic)**:
  ```bash
  cd ai-service
  alembic upgrade head
  ```

---

## 3. Secret Rotation Plan

| Secret | Services | Zero-Downtime Rotation Steps |
| :--- | :--- | :--- |
| `JWT_ACCESS_SECRET` | `backend` | Update env var in Railway and redeploy; existing 15m access tokens expire naturally, forcing clean re-login. |
| `INTERNAL_API_KEY` | `backend`, `ai-service` | Update `INTERNAL_API_KEY` in both Railway `ai-service` and `backend` together, then redeploy both services. |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | `backend`, `ai-service` | Create new Neon Object Storage key pair, deploy to both services, verify document/report upload & download, then revoke old key. |
| `GITHUB_*` / `SLACK_*` / `ATLASSIAN_*` | `backend` | Rotate OAuth client secrets in provider dashboards, update Railway `backend` env vars, and verify `PUBLIC_BACKEND_URL` callback URLs. |
| `CORS_ORIGINS` | `backend` | Comma-separated allowlist of trusted frontend origins (e.g., `https://work-mesh-sigma.vercel.app`). |

---

## 4. Incident Triage Checklist

1. **Check `/api/v1/health/ready`**: Identify whether `database` or `aiService` is reporting `"error"`.
2. **Trace with `X-Request-Id`**: Every HTTP response and error envelope (`meta.requestId`) carries the correlation ID; grep structured `HTTP_REQUEST` logs by `requestId`.
3. **Audit Trail Inspection**: Admins can inspect `MCP_*`, `REPORT_*`, `DOCUMENT_*`, and `AUTH_*` events via **Audit Logs** (`/admin/audit-logs`).

---

## 5. Full-Stack Docker Compose Quickstart

```bash
cp .env.docker.example .env
docker compose up --build -d
```

- **Frontend**: `http://localhost:3000`
- **Backend API**: `http://localhost:4000` (`/api/v1/health/ready`)
- **AI Service**: `http://localhost:8000` (`/api/v1/health`)
