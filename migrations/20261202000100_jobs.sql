-- Cola de trabajos en PostgreSQL (ADR 0004). Los workers reclaman con
-- FOR UPDATE SKIP LOCKED, así que nunca procesan el mismo job dos veces a la vez.

CREATE TABLE jobs (
    id           UUID PRIMARY KEY,
    kind         TEXT NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 100),
    payload      JSONB NOT NULL DEFAULT '{}'::jsonb,
    status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'running', 'succeeded', 'failed')),
    attempts     INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
    run_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_at    TIMESTAMPTZ,
    last_error   TEXT,
    -- Evita duplicar un job pendiente (p. ej. una tarea periódica ya programada).
    dedupe_key   TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Lo que el worker busca en cada ciclo: pendientes cuya hora ya llegó.
CREATE INDEX jobs_ready_idx ON jobs (run_at, id) WHERE status = 'pending';
-- Recuperación de jobs abandonados por un proceso que cayó.
CREATE INDEX jobs_running_idx ON jobs (locked_at) WHERE status = 'running';
-- Como mucho un job pendiente por clave de deduplicación.
CREATE UNIQUE INDEX jobs_pending_dedupe_idx ON jobs (dedupe_key)
    WHERE status = 'pending' AND dedupe_key IS NOT NULL;
