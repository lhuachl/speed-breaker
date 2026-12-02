-- Fase 2: identidad, tenancy, sesiones, API keys y divisas globales mínimas.
-- Todos los tokens (refresh, API key, invitación) se guardan solo como hash SHA-256.

CREATE TABLE users (
    id            UUID PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    display_name  TEXT NOT NULL,
    password_hash TEXT,                       -- NULL si el usuario solo entra con Google
    timezone      TEXT NOT NULL DEFAULT 'UTC',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT users_email_normalized CHECK (email = lower(email)),
    CONSTRAINT users_display_name_len CHECK (char_length(display_name) BETWEEN 1 AND 80)
);

CREATE TABLE oauth_identities (
    id         UUID PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider   TEXT NOT NULL CHECK (provider IN ('google')),
    subject    TEXT NOT NULL,
    email      TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (provider, subject)
);
CREATE INDEX oauth_identities_user_idx ON oauth_identities(user_id);

CREATE TABLE workspaces (
    id         UUID PRIMARY KEY,
    name       TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    kind       TEXT NOT NULL CHECK (kind IN ('personal', 'shared')),
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Regla: cada usuario tiene exactamente un workspace personal.
CREATE UNIQUE INDEX workspaces_one_personal_per_user
    ON workspaces(created_by) WHERE kind = 'personal';

CREATE TABLE workspace_members (
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role         TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user_idx ON workspace_members(user_id);

CREATE TABLE workspace_invitations (
    id           UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    email        TEXT NOT NULL CHECK (email = lower(email)),
    role         TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
    token_hash   TEXT NOT NULL UNIQUE,
    invited_by   UUID NOT NULL REFERENCES users(id),
    expires_at   TIMESTAMPTZ NOT NULL,
    accepted_at  TIMESTAMPTZ,
    revoked_at   TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX workspace_invitations_workspace_idx ON workspace_invitations(workspace_id);

-- Sesiones de refresh. Cada rotación crea una fila nueva en la misma familia;
-- si llega un token ya rotado, se revoca la familia entera (detección de reuso).
CREATE TABLE sessions (
    id                 UUID PRIMARY KEY,
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    family_id          UUID NOT NULL,
    refresh_token_hash TEXT NOT NULL UNIQUE,
    expires_at         TIMESTAMPTZ NOT NULL,
    rotated_at         TIMESTAMPTZ,
    revoked_at         TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sessions_family_idx ON sessions(family_id);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE api_keys (
    id            UUID PRIMARY KEY,
    workspace_id  UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    role          TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
    lookup_prefix TEXT NOT NULL UNIQUE,       -- identificador público de la clave
    secret_hash   TEXT NOT NULL,
    created_by    UUID NOT NULL REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at  TIMESTAMPTZ,
    revoked_at    TIMESTAMPTZ
);
CREATE INDEX api_keys_workspace_idx ON api_keys(workspace_id);

-- Estado temporal del flujo OAuth de Google (PKCE + nonce), de un solo uso.
CREATE TABLE oauth_states (
    state         TEXT PRIMARY KEY,
    nonce         TEXT NOT NULL,
    pkce_verifier TEXT NOT NULL,
    expires_at    TIMESTAMPTZ NOT NULL
);

-- Divisas globales (ISO 4217). Las divisas propias de cada workspace llegan en Fase 3.
CREATE TABLE currencies (
    id           UUID PRIMARY KEY,
    workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE,
    code         TEXT NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]{2,15}$'),
    kind         TEXT NOT NULL CHECK (kind IN ('fiat', 'crypto', 'custom', 'time')),
    scale        SMALLINT NOT NULL CHECK (scale BETWEEN 0 AND 18),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX currencies_global_code ON currencies(code) WHERE workspace_id IS NULL;

INSERT INTO currencies (id, workspace_id, code, kind, scale) VALUES
    ('0196f000-0000-7000-8000-000000000001', NULL, 'USD', 'fiat', 2),
    ('0196f000-0000-7000-8000-000000000002', NULL, 'EUR', 'fiat', 2),
    ('0196f000-0000-7000-8000-000000000003', NULL, 'BOB', 'fiat', 2);
