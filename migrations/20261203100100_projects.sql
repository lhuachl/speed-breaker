-- Fase 4: proyectos y tareas. Todo cuelga de un workspace; las claves foráneas
-- entre tablas de negocio son compuestas `(workspace_id, id)`, así una fila
-- nunca puede apuntar a otra de un workspace distinto.

CREATE TABLE projects (
    id                   UUID PRIMARY KEY,
    workspace_id         UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name                 TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
    description          TEXT CHECK (char_length(description) <= 100000),  -- markdown
    status               TEXT NOT NULL DEFAULT 'active'
                         CHECK (status IN ('active', 'on_hold', 'completed', 'archived')),
    start_date           DATE,
    due_date             DATE,
    -- Tarifa por hora para valorar el tiempo (ADR 0005). La divisa es un código
    -- validado, sin clave foránea a `currencies`: ese catálogo es de Finance.
    hourly_rate_amount   NUMERIC(38, 18) CHECK (hourly_rate_amount >= 0),
    hourly_rate_currency TEXT CHECK (hourly_rate_currency ~ '^[A-Z][A-Z0-9_]{2,15}$'),
    color                TEXT CHECK (color ~ '^#[0-9a-f]{6}$'),
    icon                 TEXT CHECK (char_length(icon) BETWEEN 1 AND 64),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    CONSTRAINT projects_dates_ordered
        CHECK (start_date IS NULL OR due_date IS NULL OR due_date >= start_date),
    CONSTRAINT projects_rate_complete
        CHECK ((hourly_rate_amount IS NULL) = (hourly_rate_currency IS NULL))
);
CREATE INDEX projects_workspace_created_idx ON projects (workspace_id, created_at, id);

CREATE TABLE tasks (
    id             UUID PRIMARY KEY,
    workspace_id   UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id     UUID NOT NULL,
    -- Subtarea: el padre es otra tarea del mismo proyecto (lo exige la FK de abajo).
    parent_task_id UUID,
    title          TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 500),
    description    TEXT CHECK (char_length(description) <= 100000),  -- markdown
    status         TEXT NOT NULL DEFAULT 'todo'
                   CHECK (status IN ('todo', 'in_progress', 'done', 'cancelled')),
    priority       TEXT NOT NULL DEFAULT 'medium'
                   CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    start_date     DATE,
    due_date       DATE,
    assignee_id    UUID,
    -- Lo fija la aplicación al pasar a `done` y lo borra al salir de ese estado.
    completed_at   TIMESTAMPTZ,
    -- Orden entre hermanos (mismo proyecto y mismo padre). Se crean con huecos
    -- para poder intercalar sin renumerar.
    position       BIGINT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    UNIQUE (workspace_id, project_id, id),
    FOREIGN KEY (workspace_id, project_id)
        REFERENCES projects (workspace_id, id) ON DELETE CASCADE,
    -- Borrar una tarea borra sus subtareas.
    FOREIGN KEY (workspace_id, project_id, parent_task_id)
        REFERENCES tasks (workspace_id, project_id, id) ON DELETE CASCADE,
    -- El responsable es miembro del workspace; si deja de serlo, la tarea queda sin asignar.
    FOREIGN KEY (workspace_id, assignee_id)
        REFERENCES workspace_members (workspace_id, user_id) ON DELETE SET NULL (assignee_id),
    CONSTRAINT tasks_not_own_parent CHECK (parent_task_id IS DISTINCT FROM id),
    CONSTRAINT tasks_dates_ordered
        CHECK (start_date IS NULL OR due_date IS NULL OR due_date >= start_date),
    CONSTRAINT tasks_completed_iff_done CHECK ((status = 'done') = (completed_at IS NOT NULL))
);
CREATE INDEX tasks_project_position_idx ON tasks (workspace_id, project_id, position, id);
CREATE INDEX tasks_parent_position_idx ON tasks (workspace_id, parent_task_id, position, id)
    WHERE parent_task_id IS NOT NULL;
CREATE INDEX tasks_assignee_idx ON tasks (workspace_id, assignee_id) WHERE assignee_id IS NOT NULL;
