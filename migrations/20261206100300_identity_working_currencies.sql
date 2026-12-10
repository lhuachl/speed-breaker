-- Divisas de trabajo de cada workspace (ADR 0016), en el orden en que se
-- eligieron: las que la interfaz ofrece primero. Los códigos se validan en la
-- aplicación contra el catálogo de Finance (sin clave foránea: es otro módulo).
ALTER TABLE workspaces
    ADD COLUMN working_currencies TEXT[] NOT NULL DEFAULT '{}'
        CHECK (cardinality(working_currencies) <= 20);
