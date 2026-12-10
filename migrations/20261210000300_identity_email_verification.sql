-- Verificación de email y registro sin enumeración de cuentas (ADR 0015).

ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ;

-- Las cuentas que ya existen se dan por verificadas: nadie pierde el acceso.
UPDATE users SET email_verified_at = created_at;

-- Un registro pendiente de confirmar. El token solo viaja por correo: aquí queda
-- su hash. `password_hash` es el de la petición que originó este enlace y es el
-- que queda activo al usarlo, para que quien confirma el correo reciba la
-- contraseña de su propio registro y no la de otro intento posterior.
CREATE TABLE email_verifications (
    id            UUID PRIMARY KEY,
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash    TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    -- Ruta interna de la web a la que volver tras confirmar (por ejemplo, una invitación).
    next_path     TEXT CHECK (char_length(next_path) <= 512),
    expires_at    TIMESTAMPTZ NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX email_verifications_user_idx ON email_verifications(user_id, created_at);
CREATE INDEX email_verifications_expires_idx ON email_verifications(expires_at);
