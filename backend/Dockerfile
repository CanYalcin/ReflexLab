# syntax=docker/dockerfile:1
FROM python:3.13-slim

# Pinned to the uv version used locally, for reproducible installs from uv.lock.
COPY --from=ghcr.io/astral-sh/uv:0.11.2 /uv /usr/local/bin/uv

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PYTHONUNBUFFERED=1 \
    PATH="/app/.venv/bin:$PATH"

WORKDIR /app

# Dependencies first, so code changes don't invalidate this layer.
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

COPY alembic.ini ./
COPY alembic ./alembic
COPY app ./app

RUN useradd --system --uid 10001 --no-create-home app
USER app

# Listen on $PORT when the platform sets one (Render does), otherwise on 8000. The shell expands
# the variable; exec makes uvicorn PID 1, so it receives stop signals directly. Uvicorn's default
# proxy-header handling stays: forwarded headers are trusted only from 127.0.0.1, so nothing a
# client sends through a remote proxy can change the scheme or client address (D26).
# Migrations are not run here; that is a separate deployment decision.
# docker-compose.yml overrides this command for local development (port 8000, reload).
EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn app.main:create_app --factory --host 0.0.0.0 --port \"${PORT:-8000}\""]
