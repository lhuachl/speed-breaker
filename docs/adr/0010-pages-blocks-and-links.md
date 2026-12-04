# ADR 0010: Páginas, bloques, enlaces y búsqueda

Estado: aceptado

## Contexto
La Fase 4 añade páginas tipo Notion: un árbol de páginas por workspace, cada una con bloques ordenados y anidables, menciones y enlaces hacia entidades de cualquier módulo (páginas, proyectos, tareas, transacciones), backlinks y búsqueda. Sin bases de datos definidas por el usuario ni colaboración en tiempo real en el MVP.

Hay tres problemas de diseño: cómo ordenar bloques sin renumerar, cómo editar varios bloques a la vez sin pisar cambios ajenos y cómo enlazar entidades de otros módulos sin FK ni leer tablas ajenas.

## Decisión

### Modelo
- Tablas `pages`, `blocks` y `entity_links`, todas con `workspace_id` y FK compuestas `(workspace_id, id)`: un padre, un bloque o una página nunca cruzan workspaces.
- `pages`: `parent_id` opcional (árbol), título, icono, `attached_to_type` + `attached_to_id` (página de un proyecto o de una meta), `archived_at`, `created_by` (nulo si la creó una API key).
- `blocks`: `page_id`, `parent_block_id` en la misma página (FK `(workspace_id, page_id, parent_block_id)`), `position`, `type`, `content jsonb` y `version`.
- Tipos de bloque: `paragraph`, `heading_1..3`, `bulleted_list`, `numbered_list`, `quote` (`{"text"}`), `checklist` (`{"text", "checked"}`), `code` (`{"text", "language"?}`), `divider` (`{}`) y `mention` (`{"target_type", "target_id"}`). El dominio valida el contenido por tipo y rechaza campos desconocidos. El texto tiene un máximo de 10.000 caracteres.

### Árbol de páginas
- Mover una página bajo sí misma o bajo un descendiente es 422. Los cambios de forma del árbol (mover, archivar, restaurar, borrar) toman un advisory lock por workspace (`pg_advisory_xact_lock`), así dos movimientos concurrentes no pueden formar un ciclo entre los dos.
- **Archivar** (`DELETE /pages/{id}`, editor) marca la página y todos sus descendientes activos con la misma `archived_at`. Las listas, la búsqueda y los backlinks excluyen lo archivado. Una página archivada se puede leer, pero no editar (409).
- **Restaurar** (`POST /pages/{id}/restore`) devuelve la página y los descendientes archivados con la misma marca; los que se archivaron antes por separado siguen archivados. Si el padre sigue archivado es 409. Restaurar una página activa no cambia nada.
- **Borrado definitivo**: `DELETE /pages/{id}?permanent=true`, solo admin. Se eligió un parámetro en lugar de otra ruta para que el recurso siga siendo uno solo; el rol se comprueba según el parámetro. Borra el subárbol y sus bloques (FK en cascada) y, en la misma transacción, los enlaces que salen o llegan a esas páginas y las adjunciones a ellas.
- `GET /pages?archived=true` es la papelera: las raíces de cada subárbol archivado.

### Orden de bloques: índice fraccionario
- `position` es una clave de texto en base 62 (`0-9A-Za-z`, que en ASCII ya está en orden), comparada byte a byte (`COLLATE "C"`, igual que `str::cmp`).
- Se porta el algoritmo `fractional-indexing` de David Greenspan: parte entera de longitud variable (`a0`, `a1`... `az`, `b00`...) y parte fraccionaria opcional sin `0` final. Entre dos claves cualesquiera siempre hay otra. Añadir al principio o al final crece de forma logarítmica (5.000 bloques seguidos caben en 4 caracteres); insertar siempre en el mismo hueco alarga la fracción en un carácter cada ~6 inserciones.
- Las claves las genera el servidor. El cliente indica el ancla: `after_block_id`, `before_block_id` o nada (al final).
- La unicidad de posiciones entre hermanos es una restricción `UNIQUE NULLS NOT DISTINCT ... DEFERRABLE INITIALLY DEFERRED`: un lote puede liberar una posición y reutilizarla antes del commit.
- Límite de 1.024 caracteres por clave. Si un hueco se agota se responde 422; no hay rebalanceo automático en el MVP.

### Edición por lotes y bloqueo optimista
- `PATCH /pages/{id}/blocks` recibe una lista ordenada de operaciones `insert`, `update`, `move` y `delete` (1 a 200). `update`, `move` y `delete` llevan la `version` que conoce el cliente.
- El lote es atómico. La aplicación es una función pura del dominio (`apply_batch`) sobre los bloques de la página en memoria. Si una operación falla, no se escribe nada:
  - versión distinta de la guardada, o bloque que ya no existe: 409;
  - operación mal formada (contenido inválido, padre ajeno, ciclo, ancla que no es hermana, uso de un bloque borrado antes en el lote): 422 con el índice de la operación en `details`.
- La transacción bloquea la fila de la página (`FOR UPDATE`): dos lotes sobre la misma página se serializan y el segundo ve las versiones del primero. De dos ediciones concurrentes del mismo bloque, una gana y la otra recibe 409.
- Cada bloque tocado sube su versión una vez por lote. Un bloque insertado en el lote tiene versión 1 y se puede referenciar en operaciones posteriores con el `id` que elija el cliente.
- Borrar un bloque borra sus descendientes. La respuesta es el árbol completo resultante.

### Enlaces y el puerto `LinkTarget`
- `entity_links` guarda `source_type/source_id → target_type/target_id`, único por par. Al ser polimórficos no tienen FK.
- `pages::application` define el puerto `LinkTarget`: nombre del tipo de entidad y `resolve(conn, workspace_id, id) -> Option<ResolvedTarget { title, archived }>`, más `resolve_many` para resolver en lote. Devuelve futuros en caja (`Pin<Box<dyn Future + Send>>`) para poder usarse como `dyn LinkTarget`. Recibe la conexión o la transacción del caso de uso, así ve el mismo estado.
- `LinkTargets` es el registro por tipo. `LinkTargets::default()` solo conoce `page`. `bootstrap` lo construye y lo comparte con `AppState` (`with_link_targets`) y con el job de limpieza. En la Fase 4b cada módulo (projects, tasks, finance) registra su implementación con `.with(...)` sin tocar pages.
- Reglas al enlazar, mencionar o adjuntar: tipo no registrado 422; entidad que no existe **en este workspace** 404. Así una entidad de otro workspace se rechaza igual que una inexistente y no revela que existe.
- Origen del enlace (`origin`):
  - `mention`: lo mantienen los bloques de mención. Tras cada lote se sincronizan los enlaces `mention` de la página con sus menciones (origen = la página). Una mención a sí misma no crea enlace. `DELETE /links/{id}` de un enlace `mention` es 409: se quita borrando la mención.
  - `manual`: `POST /links` y `DELETE /links/{id}`. Si ya existe un enlace manual para el mismo par, la sincronización de menciones no lo toca.
- `GET /pages/{id}/backlinks` lista los enlaces que llegan a la página con el título del origen, resuelto con el puerto.

### Huérfanos: limpieza por job y resolución perezosa
Una entidad de otro módulo puede desaparecer sin que pages se entere. Se combinan dos mecanismos:
- **Perezoso:** los backlinks resuelven el origen al leer y ocultan los que no existen o están archivados. Por eso una página de backlinks puede traer menos elementos que `limit` y seguir teniendo `next_cursor`. La sincronización de menciones tampoco vuelve a crear enlaces hacia destinos que ya no resuelven.
- **Job `pages.cleanup_links`** (cada hora, con `infrastructure::jobs`): recorre `entity_links` en lotes, borra los enlaces cuyo origen o destino ya no existe y quita las adjunciones a entidades desaparecidas. Los tipos no registrados se conservan: sin su puerto no se puede saber si la entidad existe.

### Búsqueda
- `GET /search?q=&limit=`: texto completo en PostgreSQL sobre títulos (`pages.search`) y texto de bloques (`blocks.search`), columnas `tsvector` generadas con índice GIN. Solo el workspace del path y páginas no archivadas.
- Resultado por página, ordenado por `ts_rank` con el título al doble de peso que un bloque, y con un fragmento (`ts_headline`) del bloque más relevante.
- Base **`simple`**, no `spanish`: el contenido mezcla idiomas (español, inglés), nombres propios, códigos y cifras. `spanish` aplicaría stemming y stopwords del español, que encajan mal con texto en inglés y con nombres, y harían que una búsqueda exacta no encontrara la palabra escrita. `simple` solo pasa a minúsculas.
- **Sin acentos** (migración `pages_search_unaccent`): los usuarios escriben en español sin acentos o con ellos (`credito`, `Crédito`, `CRÉDITO`). La configuración `pages_search` es una copia de `simple` en la que las palabras pasan antes por el diccionario `unaccent` (extensión de contrib, incluida en `postgres:17`). Se eligió una configuración y no una función envoltorio `unaccent()` inmutable sobre el texto porque `to_tsvector(regconfig, text)` ya es inmutable (vale en la columna generada) y porque `ts_headline` analiza el texto original con la misma configuración: marca `<b>Crédito</b>` al buscar `credito` y el fragmento conserva los acentos. Con un envoltorio habría que resaltar el texto ya sin acentos.
- **Prefijos en lugar de stemming:** cada término de la consulta busca por prefijo (`gasto` encuentra `gastos` y `Gastó`, `cred` encuentra `crédito`). Cubre plurales y conjugaciones regulares sin las reglas de un idioma concreto, así el texto en inglés no se rompe. No cubre cambios en la raíz (`presupuesto` no encuentra `presupuestar`) y un prefijo corto trae más resultados; la relevancia ordena.
- **Construcción de la consulta en SQL**, nunca concatenando texto del usuario: `websearch_to_tsquery('pages_search', q)` acepta cualquier entrada sin error, quita acentos, pasa a minúsculas, combina los términos con AND y mantiene `"frase exacta"`, `-excluir` y `or`. Su forma de texto lleva cada lexema entre comillas simples (con `''` dentro); un `regexp_replace` añade `:*` tras cada literal y el resultado vuelve a `tsquery`. Los metacaracteres de `tsquery` (`&|!:*()'\`) que escriba el usuario se tratan como separadores, nunca como operadores. Una consulta sin palabras (solo signos) da una lista vacía, como antes; vacía o de más de 200 caracteres es 422. Se descartó construir el `tsquery` en Rust: habría que reimplementar la sintaxis de buscador web y el análisis de palabras de PostgreSQL, y cualquier diferencia con el índice haría fallar coincidencias.
- Si cambian las reglas de `unaccent` (actualización mayor de PostgreSQL), los `tsvector` guardados pueden quedar desfasados; se recalculan recreando las columnas como hace la migración. Una configuración por workspace se podría añadir más adelante sin cambiar la API.
- Paginación por límite (1 a 50, 20 por defecto), no por cursor: el orden por relevancia no es estable para keyset.

### Permisos
Lectura `viewer`, escritura `editor`, borrado definitivo `admin`. El `workspace_id` siempre sale de `WorkspaceCtx` (ADR 0001): un no miembro recibe 404 y una API key de otro workspace 403.

## Consecuencias
- Reordenar o insertar un bloque toca una sola fila; no hay renumeraciones.
- La edición concurrente de una misma página se serializa por la fila de la página. Es suficiente sin colaboración en tiempo real; con ella haría falta CRDT u OT.
- El lote carga todos los bloques de la página en memoria (máximo 5.000 por página).
- Otros módulos se integran implementando `LinkTarget`; pages no lee sus tablas, como exige `tests/architecture.rs`.
- Un enlace a una entidad borrada puede existir hasta la siguiente pasada del job, pero nunca se muestra.
- Sin rebalanceo de claves: un hueco muy usado puede agotarse (422) en casos patológicos.
