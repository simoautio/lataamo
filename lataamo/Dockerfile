# Stage 1: Build React + Vite + Tailwind frontend
FROM node:22-alpine AS frontend-build
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Python 3.12 runtime serving FastAPI + OCPP 1.6J / 2.x + built static UI
FROM python:3.12-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    LATAAMO_DB_PATH=/data/lataamo.db \
    LATAAMO_STATIC_DIR=/app/static \
    LATAAMO_HTTP_HOST=0.0.0.0 \
    LATAAMO_HTTP_PORT=7070 \
    LATAAMO_OCPP_HOST=0.0.0.0 \
    LATAAMO_OCPP_PORT=8887

COPY backend/pyproject.toml backend/constraints.txt ./backend/
COPY backend/app ./backend/app
RUN pip install --no-cache-dir -c ./backend/constraints.txt ./backend && python -c "from app.drivers.ocpp.server import OcppChargerDriver"

COPY --from=frontend-build /frontend/dist /app/static
COPY run.sh /app/run.sh
RUN chmod +x /app/run.sh

VOLUME ["/data"]
EXPOSE 7070 8887

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:7070/api/health', timeout=3)"

CMD ["/app/run.sh"]
