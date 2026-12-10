-- Listado de tareas de todo el workspace (`GET /tasks`): paginación por
-- `(created_at, id)` y las condiciones de «Hoy» (en curso, o vencimiento hasta
-- el día local).
CREATE INDEX tasks_workspace_created_idx ON tasks (workspace_id, created_at, id);
CREATE INDEX tasks_workspace_status_due_idx ON tasks (workspace_id, status, due_date);
