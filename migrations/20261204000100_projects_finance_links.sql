-- Fase 4b: vínculos entre proyectos y transacciones del ledger (ADR 0011).
--
-- Projects guarda solo la referencia: el importe, la fecha y el estado de la
-- transacción siguen en Finance y se leen por su fachada. No hay FK hacia las
-- tablas de Finance (cada módulo es dueño de las suyas); la existencia de la
-- transacción en el workspace se valida en la aplicación al vincular. Las
-- transacciones nunca se borran (ADR 0003), así que el vínculo no puede quedar
-- huérfano salvo al borrar el workspace, que arrastra ambas tablas.

CREATE TABLE project_transactions (
    workspace_id   UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id     UUID NOT NULL,
    transaction_id UUID NOT NULL,
    linked_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Usuario que vinculó; nulo si fue una API key o si el usuario se borró.
    linked_by      UUID REFERENCES users(id) ON DELETE SET NULL,
    -- Una transacción pertenece como mucho a un proyecto.
    PRIMARY KEY (workspace_id, transaction_id),
    -- Borrar el proyecto quita sus vínculos; las transacciones no se tocan.
    FOREIGN KEY (workspace_id, project_id)
        REFERENCES projects (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX project_transactions_project_idx
    ON project_transactions (workspace_id, project_id, linked_at, transaction_id);
