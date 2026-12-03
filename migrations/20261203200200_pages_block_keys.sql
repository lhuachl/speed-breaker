-- Los ids de bloque pueden venir del cliente. Con una clave primaria global, un
-- id ya usado en otro workspace devolvía 409 y revelaba que existía allí. La
-- unicidad pasa a ser por workspace, como en el resto de tablas de negocio.
ALTER TABLE blocks DROP CONSTRAINT blocks_pkey;
ALTER TABLE blocks DROP CONSTRAINT blocks_workspace_id_id_key;
ALTER TABLE blocks ADD CONSTRAINT blocks_pkey PRIMARY KEY (workspace_id, id);
