-- Zona horaria de cada workspace (ADR 0012): los informes por días (presupuestos,
-- cashflow, economía de proyectos, resumen de horas) cortan los días en esta zona.
ALTER TABLE workspaces ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';

-- Los workspaces personales heredan la zona de su dueño, si es un nombre IANA
-- que PostgreSQL conoce; si no, se quedan en UTC.
UPDATE workspaces w
SET timezone = u.timezone
FROM users u
WHERE w.created_by = u.id
  AND w.kind = 'personal'
  AND u.timezone IN (SELECT name FROM pg_timezone_names);
