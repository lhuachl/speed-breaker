-- Fase 4: páginas tipo Notion, bloques y enlaces entre entidades (ADR 0010).
--
-- Reglas que garantiza el esquema:
-- - Todo cuelga de un workspace y las FK entre tablas de negocio son compuestas
--   (workspace_id, id): una página, un bloque o un padre nunca cruzan workspaces.
-- - Los bloques de un padre se ordenan por `position`, una clave de índice
--   fraccionario en base 62 comparada byte a byte (COLLATE "C").
-- - La búsqueda usa tsvector con la configuración `simple` (sin stemming):
--   el contenido mezcla idiomas, nombres propios y códigos.

CREATE TABLE pages (
    id               uuid        PRIMARY KEY,
    workspace_id     uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    -- Árbol dentro del workspace. Borrar una página borra su subárbol.
    parent_id        uuid,
    title            text        NOT NULL DEFAULT '' CHECK (char_length(title) <= 200),
    icon             text        CHECK (icon IS NULL OR char_length(icon) BETWEEN 1 AND 32),
    -- Entidad a la que pertenece la página (por ejemplo un proyecto). Polimórfica:
    -- sin FK, se valida con el puerto LinkTarget.
    attached_to_type text        CHECK (attached_to_type ~ '^[a-z][a-z0-9_]{0,39}$'),
    attached_to_id   uuid,
    -- Archivado suave. Archivar una página archiva su subárbol con la misma marca.
    archived_at      timestamptz,
    -- NULL si la creó una API key (no tiene usuario) o si el usuario se borró.
    created_by       uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    search           tsvector    GENERATED ALWAYS AS (to_tsvector('simple', title)) STORED,
    UNIQUE (workspace_id, id),
    CONSTRAINT pages_parent_fk FOREIGN KEY (workspace_id, parent_id)
        REFERENCES pages (workspace_id, id) ON DELETE CASCADE,
    CONSTRAINT pages_not_own_parent CHECK (parent_id IS NULL OR parent_id <> id),
    CONSTRAINT pages_attachment_complete
        CHECK ((attached_to_type IS NULL) = (attached_to_id IS NULL))
);

CREATE INDEX pages_parent_idx ON pages (workspace_id, parent_id, created_at, id);
CREATE INDEX pages_attachment_idx ON pages (workspace_id, attached_to_type, attached_to_id)
    WHERE attached_to_id IS NOT NULL;
CREATE INDEX pages_search_idx ON pages USING gin (search);

CREATE TABLE blocks (
    id              uuid        PRIMARY KEY,
    workspace_id    uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    page_id         uuid        NOT NULL,
    -- Anidamiento dentro de la misma página. Borrar un bloque borra sus hijos.
    parent_block_id uuid,
    -- Clave de índice fraccionario: parte entera (letra + dígitos) y fracción
    -- opcional en base 62. El dominio valida la forma exacta.
    position        text        COLLATE "C" NOT NULL
        CHECK (position ~ '^[A-Za-z][0-9A-Za-z]+$' AND char_length(position) <= 1024),
    type            text        NOT NULL CHECK (type IN (
        'paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list',
        'numbered_list', 'checklist', 'quote', 'code', 'divider', 'mention'
    )),
    -- Validado por tipo en el dominio.
    content         jsonb       NOT NULL CHECK (jsonb_typeof(content) = 'object'),
    -- Bloqueo optimista: cada cambio incrementa la versión.
    version         integer     NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    search          tsvector    GENERATED ALWAYS AS
        (to_tsvector('simple', coalesce(content ->> 'text', ''))) STORED,
    UNIQUE (workspace_id, id),
    UNIQUE (workspace_id, page_id, id),
    CONSTRAINT blocks_page_fk FOREIGN KEY (workspace_id, page_id)
        REFERENCES pages (workspace_id, id) ON DELETE CASCADE,
    -- El padre debe estar en la misma página.
    CONSTRAINT blocks_parent_fk FOREIGN KEY (workspace_id, page_id, parent_block_id)
        REFERENCES blocks (workspace_id, page_id, id) ON DELETE CASCADE,
    CONSTRAINT blocks_not_own_parent CHECK (parent_block_id IS NULL OR parent_block_id <> id),
    -- Diferida: un lote puede liberar una posición y reutilizarla antes del commit.
    CONSTRAINT blocks_sibling_position_unique
        UNIQUE NULLS NOT DISTINCT (page_id, parent_block_id, position)
        DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX blocks_page_idx ON blocks (workspace_id, page_id);
CREATE INDEX blocks_search_idx ON blocks USING gin (search);

-- Enlaces dirigidos entre entidades de cualquier módulo. Polimórficos: sin FK
-- hacia el origen ni el destino; se validan con el puerto LinkTarget y los
-- huérfanos los limpia el job `pages.cleanup_links`.
CREATE TABLE entity_links (
    id           uuid        PRIMARY KEY,
    workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    source_type  text        NOT NULL CHECK (source_type ~ '^[a-z][a-z0-9_]{0,39}$'),
    source_id    uuid        NOT NULL,
    target_type  text        NOT NULL CHECK (target_type ~ '^[a-z][a-z0-9_]{0,39}$'),
    target_id    uuid        NOT NULL,
    -- `mention`: lo mantiene la sincronización de bloques de mención.
    -- `manual`: creado con POST /links; solo se borra con DELETE /links/{id}.
    origin       text        NOT NULL CHECK (origin IN ('mention', 'manual')),
    created_by   uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT entity_links_pair_unique
        UNIQUE (workspace_id, source_type, source_id, target_type, target_id),
    CONSTRAINT entity_links_not_self
        CHECK (NOT (source_type = target_type AND source_id = target_id))
);

CREATE INDEX entity_links_target_idx
    ON entity_links (workspace_id, target_type, target_id, created_at, id);
