-- Un workspace tiene como mucho un owner. Hasta ahora lo garantizaba solo la
-- aplicación; con el traspaso de propiedad (ADR 0016) lo garantiza también la
-- base de datos.
CREATE UNIQUE INDEX workspace_members_one_owner
    ON workspace_members (workspace_id) WHERE role = 'owner';
