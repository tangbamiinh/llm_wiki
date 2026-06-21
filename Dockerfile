# ── Stage 1: Build Rust server binary ──────────────────────────
FROM rust:1.83-slim AS builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential protobuf-compiler libssl-dev pkg-config \
    libayatana-appindicator3-dev libdbus-1-dev \
    cmake gcc g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/src-tauri

# Layer 1: deps only (cached across source changes)
COPY src-tauri/Cargo.toml src-tauri/Cargo.lock ./
RUN mkdir src && \
    echo '#![allow(unused)]' > src/lib.rs && \
    cargo fetch --no-default-features 2>/dev/null || cargo fetch

# Layer 2: build
COPY src-tauri/ .
RUN cargo build --release --no-default-features --bin llm-wiki-server

# ── Stage 2: Build Vite frontend ───────────────────────────────
FROM node:20-slim AS frontend-builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY src/ ./src/
COPY index.html tsconfig*.json vite.config.* ./

# VITE_API_BASE_URL is injected at build time (see docker-compose)
# Default: same-origin (/api/v1)
RUN npm run build

# ── Stage 3: Runtime ───────────────────────────────────────────
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* && \
    groupadd -r llmwiki && useradd -r -g llmwiki -s /sbin/nologin llmwiki

COPY --from=builder /app/src-tauri/target/release/llm-wiki-server /usr/local/bin/
COPY --from=frontend-builder /app/dist /srv/llmwiki

RUN chown -R llmwiki:llmwiki /srv/llmwiki

USER llmwiki
WORKDIR /data

ENV LLM_WIKI_API_BIND=0.0.0.0 \
    LLM_WIKI_API_PORT=19828 \
    LLM_WIKI_DATA_DIR=/data

EXPOSE 19828

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -sf http://localhost:19828/api/v1/health || exit 1

ENTRYPOINT ["llm-wiki-server"]
