# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in WorkMesh AI, please report it responsibly by opening a private security advisory on GitHub or contacting the repository maintainer directly rather than filing a public issue.

Please include:
- A clear description of the vulnerability and affected component (`frontend`, `backend`, or `ai-service`).
- Steps to reproduce or a minimal proof of concept.
- Any suggested remediation if known.

## Security Architecture & Controls

- **Multi-Tenant Isolation:** Every database query, pgvector similarity search, S3 object key, and audit log entry is strictly scoped by `companyId` from verified JWT claims.
- **Role-Based Access Control (RBAC):** Endpoints enforce `EMPLOYEE`, `MANAGER`, `ADMIN`, and `SUPER_ADMIN` permissions, with read-only isolation for the shared demo workspace (`workmesh-tech`).
- **Service-to-Service Auth:** Internal calls between the Express backend and FastAPI AI service require `X-Internal-Key`.
- **Remote MCP SSRF & Approval Guardrails:** Remote MCP servers must use public HTTPS endpoints (private, localhost, and link-local targets are rejected), and write tool calls require explicit human approval via single-use tokens.
- **AI Input & Output Guardrails:** Pre-LLM prompt-injection validation and post-LLM streaming PII/secret redaction protect RAG and agent responses.
- **Storage & Transport:** Documents and generated reports are stored in private S3-compatible buckets accessed via short-lived presigned URLs, with Helmet headers, rate limiting, and strict `CORS_ORIGINS` allowlists.
