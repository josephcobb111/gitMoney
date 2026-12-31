#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
PORT="${GITMONEY_PORT:-8000}"

if [ ! -d "$BACKEND_DIR/.venv" ]; then
  echo "Setting up Python virtual environment..."
  python3 -m venv "$BACKEND_DIR/.venv"
  "$BACKEND_DIR/.venv/bin/pip" install -r "$BACKEND_DIR/requirements.txt"
fi

if [ ! -d "$FRONTEND_DIR/dist" ]; then
  echo "Building frontend..."
  (cd "$FRONTEND_DIR" && npm install && npm run build)
fi

echo "Starting gitMoney on http://127.0.0.1:$PORT ..."
(sleep 1.5 && open "http://127.0.0.1:$PORT" 2>/dev/null || true) &
cd "$BACKEND_DIR"
exec "$BACKEND_DIR/.venv/bin/uvicorn" app.main:app --host 127.0.0.1 --port "$PORT" --reload --reload-dir "$BACKEND_DIR/app"
