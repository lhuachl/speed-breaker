-- Fase 4: registro de tiempo. Las horas no entran al ledger (ADR 0005).

CREATE TABLE time_entries (
    id           UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- Proyecto y tarea son opcionales. La aplicación valida (vía la fachada de
    -- Projects) que existen en el workspace y que la tarea es del proyecto. Las
    -- FKs garantizan la integridad: si se borra el proyecto o la tarea, la
    -- entrada se conserva sin ese vínculo.
    project_id   UUID,
    task_id      UUID,
    started_at   TIMESTAMPTZ NOT NULL,
    stopped_at   TIMESTAMPTZ,                 -- NULL = temporizador en marcha
    note         TEXT CHECK (char_length(note) <= 2000),
    billable     BOOLEAN NOT NULL DEFAULT false,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    FOREIGN KEY (workspace_id, project_id)
        REFERENCES projects (workspace_id, id) ON DELETE SET NULL (project_id),
    FOREIGN KEY (workspace_id, task_id)
        REFERENCES tasks (workspace_id, id) ON DELETE SET NULL (task_id),
    CONSTRAINT time_entries_positive_duration
        CHECK (stopped_at IS NULL OR stopped_at > started_at)
);

-- Un único temporizador en marcha por usuario, en todos sus workspaces (ADR 0005,
-- «Implementación (Fase 4)»). El índice resuelve también la carrera entre dos
-- arranques simultáneos: solo uno inserta.
CREATE UNIQUE INDEX time_entries_one_running_per_user
    ON time_entries (user_id) WHERE stopped_at IS NULL;

CREATE INDEX time_entries_workspace_started_idx
    ON time_entries (workspace_id, started_at, id);
CREATE INDEX time_entries_workspace_user_started_idx
    ON time_entries (workspace_id, user_id, started_at, id);
CREATE INDEX time_entries_project_idx
    ON time_entries (workspace_id, project_id) WHERE project_id IS NOT NULL;
CREATE INDEX time_entries_task_idx
    ON time_entries (workspace_id, task_id) WHERE task_id IS NOT NULL;
