# syntax=docker/dockerfile:1.7
#
# Imagen de la interfaz web (Astro SSR + BFF, ADR 0014). Contexto: web/.
#   docker build -t speed-breaker-web web
# Multi-arquitectura, como hace release.yml:
#   docker buildx build --platform linux/amd64,linux/arm64 -t <repo>-web:<tag> --push web
#
# En ejecución necesita API_URL (la API Rust, p. ej. http://app:8080) y, detrás
# de Caddy, TRUST_FORWARDED_FOR=true. No guarda estado: la sesión vive en las
# cookies del navegador.

ARG NODE_IMAGE=node:26-bookworm-slim
ARG PNPM_VERSION=12.15.0

# ----------------------------------------------------------------- deps
FROM ${NODE_IMAGE} AS deps
ARG PNPM_VERSION
RUN npm install -g "pnpm@${PNPM_VERSION}" && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# ---------------------------------------------------------------- build
FROM deps AS build
COPY . .
RUN pnpm build

# ------------------------------------------------------------ prod deps
FROM deps AS prod-deps
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod

# -------------------------------------------------------------- runtime
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4321 \
    API_URL=http://app:8080
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./

# Usuario sin privilegios de la imagen oficial de Node (uid 1000).
USER node
EXPOSE 4321

# Salud del proceso web; no depende de la API.
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4321)+'/bff/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "dist/server/entry.mjs"]
