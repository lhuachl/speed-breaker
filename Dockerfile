# syntax=docker/dockerfile:1.7
#
# Imagen de producción de Speed-Breaker (ADR 0007).
#   docker build -t speed-breaker .
# Multi-arquitectura (x86_64 y ARM Ampere de OCI), como hace el CI:
#   docker buildx build --platform linux/amd64,linux/arm64 -t <repo>:<tag> --push .

# ---------------------------------------------------------------- build
FROM rust:1-slim-bookworm AS build

# aws-lc-sys (rustls) compila código C: necesita cmake, clang y perl.
RUN apt-get update \
    && apt-get install -y --no-install-recommends cmake clang perl pkg-config \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 1) Dependencias en una capa propia: solo se recompilan si cambia Cargo.lock.
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
RUN mkdir src \
    && echo 'fn main() {}' > src/main.rs \
    && echo '' > src/lib.rs \
    && cargo build --release --locked \
    && rm -rf src target/release/.fingerprint/speed-breaker-* target/release/deps/speed_breaker* \
        target/release/deps/libspeed_breaker* target/release/speed-breaker*

# 2) Código y migraciones (sqlx::migrate! las embebe en el binario).
#    `touch`: COPY conserva fechas antiguas y cargo podría dar por compilado el
#    binario ficticio de la capa anterior.
COPY migrations ./migrations
COPY src ./src
RUN touch src/main.rs src/lib.rs \
    && cargo build --release --locked \
    && strip target/release/speed-breaker \
    && ./target/release/speed-breaker healthcheck; test $? -eq 1

# -------------------------------------------------------------- runtime
FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin speed

COPY --from=build /app/target/release/speed-breaker /usr/local/bin/speed-breaker

ENV APP_ENV=production \
    APP_HOST=0.0.0.0 \
    APP_PORT=8080 \
    LOG_FILTER=info

USER speed
EXPOSE 8080

# El propio binario hace la comprobación: la imagen no necesita curl.
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
    CMD ["speed-breaker", "healthcheck"]

ENTRYPOINT ["speed-breaker"]
