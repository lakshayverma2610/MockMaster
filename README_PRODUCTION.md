# MockMaster AI - Production Guide

## Running Locally

To run the application locally in a production-like setting:

1. **Copy the Environment Template**
   ```bash
   cp .env.example .env
   ```
2. **Fill in the Secrets**
   Open `.env` and fill in:
   - `SECRET_KEY` (Generate with `openssl rand -hex 32`)
   - `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
   - `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`
   - `OPENROUTER_API_KEY`
   - Database credentials.

3. **Build and Start Docker**
   ```bash
   docker compose up --build -d
   ```

## Required Environment Variables

All configuration is driven entirely via the `.env` file. Do NOT hardcode secrets in `docker-compose.yml`.
- `POSTGRES_USER`
- `POSTGRES_PASSWORD`
- `POSTGRES_DB`
- `SECRET_KEY`
- `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`
- `OPENROUTER_API_KEY`
- `CACHE_REDIS_URL`

## Rotating Secrets

1. Update the variable in `.env`.
2. Restart the affected container:
   ```bash
   docker compose up -d web ai-worker
   ```
   **Note**: If you rotate the `SECRET_KEY`, all existing user sessions (JWT tokens) will immediately become invalid, effectively forcing a global logout.

## Running Tests and Linting

We use `pytest` for unit/integration tests and `ruff` for static analysis.

To run tests:
```bash
# Inside the virtual environment or web container:
pytest
```

To run linting:
```bash
ruff check .
```

## How to Deploy Safely (Staging / Production)

1. **Reverse Proxy & SSL**: Do not expose port 8080 directly. Use an AWS ALB, Cloudflare, or an Nginx instance with Let's Encrypt `certbot` to enforce HTTPS.
2. **Database Backups**: Use managed PostgreSQL (e.g. AWS RDS) rather than the local Docker container in production, or ensure frequent `pg_dump` jobs are running.
3. **Database Migrations (TODO)**: 
   - **CRITICAL**: The application currently manages schemas via SQLAlchemy `create_all()`.
   - **TODO**: Add Alembic for safe, versioned database migrations before a true production launch.
   - For now, safe schema patches (e.g., adding `token_version` for JWT hardening) are executed via startup scripts in `database.py`.
