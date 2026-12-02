-- Respuestas guardadas por Idempotency-Key (ADR 0009). La clave se reclama en
-- la misma transacción que la operación de negocio, así que una fila visible
-- siempre lleva su respuesta: o la operación se confirmó entera o no existe.

CREATE TABLE idempotency_keys (
    workspace_id    uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    key             text        NOT NULL CHECK (char_length(key) BETWEEN 1 AND 255),
    -- SHA-256 del ámbito (método + ruta) y del cuerpo canónico de la petición.
    fingerprint     text        NOT NULL,
    response_status smallint    NOT NULL CHECK (response_status BETWEEN 200 AND 299),
    response_body   jsonb       NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, key)
);

-- La purga periódica borra por antigüedad.
CREATE INDEX idempotency_keys_created_at_idx ON idempotency_keys (created_at);
