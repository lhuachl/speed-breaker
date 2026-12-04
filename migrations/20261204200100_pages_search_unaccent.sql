-- Búsqueda de páginas sin distinguir acentos ni mayúsculas (ADR 0010).
--
-- `credito` debe encontrar `Crédito` y al revés. Se mantiene la configuración
-- `simple` (sin stemming ni stopwords: el contenido mezcla idiomas), pero las
-- palabras pasan antes por el diccionario `unaccent`, que quita los acentos y
-- deja el resultado al diccionario `simple`, que pasa a minúsculas.
--
-- Se usa una configuración de búsqueda propia y no una función envoltorio
-- `unaccent()` sobre el texto indexado por dos motivos:
-- - `to_tsvector(regconfig, text)` ya es IMMUTABLE, así que sirve en una
--   columna generada sin declarar inmutable una función que no lo es.
-- - `ts_headline` analiza el texto original con la misma configuración: marca
--   `Crédito` cuando se busca `credito` y el fragmento conserva los acentos.
--   Con un envoltorio habría que resaltar el texto ya sin acentos.
--
-- `unaccent` viene en contrib, incluido en la imagen `postgres:17`, y es una
-- extensión de confianza: basta el privilegio CREATE sobre la base de datos.
--
-- Si cambian las reglas de `unaccent` (actualización de PostgreSQL), los
-- tsvector guardados pueden quedar desfasados: se recalculan reescribiendo las
-- columnas como hace esta migración.

CREATE EXTENSION IF NOT EXISTS unaccent;

-- Copia de `simple` (todas las fichas pasan por el diccionario `simple`).
-- Solo las palabras con letras no ASCII pueden llevar acentos; las fichas
-- ASCII, números, correos o URLs siguen igual que antes.
CREATE TEXT SEARCH CONFIGURATION pages_search (COPY = simple);
ALTER TEXT SEARCH CONFIGURATION pages_search
    ALTER MAPPING FOR word, numword, hword, numhword, hword_part, hword_numpart
    WITH unaccent, simple;

-- Las expresiones de una columna generada no se pueden cambiar sin recrearla.
-- Al borrar la columna se borra su índice GIN; se vuelven a crear los dos.
ALTER TABLE pages DROP COLUMN search;
ALTER TABLE pages ADD COLUMN search tsvector
    GENERATED ALWAYS AS (to_tsvector('pages_search', title)) STORED;
CREATE INDEX pages_search_idx ON pages USING gin (search);

ALTER TABLE blocks DROP COLUMN search;
ALTER TABLE blocks ADD COLUMN search tsvector
    GENERATED ALWAYS AS (to_tsvector('pages_search', coalesce(content ->> 'text', ''))) STORED;
CREATE INDEX blocks_search_idx ON blocks USING gin (search);
