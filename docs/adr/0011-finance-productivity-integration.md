# ADR 0011: Integración Finance ↔ Productividad

Estado: aceptado

## Contexto
La Fase 4b conecta el ledger (Fase 3) con proyectos, tiempo y páginas (Fase 4):

- imputar transacciones a un proyecto;
- calcular la economía del proyecto: dinero, horas, valor de las horas y neto por hora;
- enlazar y mencionar proyectos, tareas, transacciones y cuentas desde las páginas.

Las reglas del monolito no cambian (`tests/architecture.rs`):

- un módulo solo usa otro a través de su fachada `application`;
- ningún módulo consulta tablas ajenas;
- el dueño de una tabla es el módulo que da nombre a su migración.

## Decisión

### Vínculos proyecto ↔ transacción: por referencia, nunca por copia
- Tabla `project_transactions(workspace_id, project_id, transaction_id, linked_at, linked_by)`, de **projects** (migración `20261204000100_projects_finance_links.sql`).
  - FK compuesta `(workspace_id, project_id)` a `projects` con `ON DELETE CASCADE`: borrar el proyecto quita sus vínculos, nunca las transacciones.
  - Clave primaria `(workspace_id, transaction_id)`: una transacción pertenece como mucho a un proyecto.
  - **Sin FK hacia tablas de Finance.** La existencia se valida con la fachada `finance::application::transaction_refs` al vincular. Las transacciones no se borran (ADR 0003), así que el vínculo solo desaparece con el proyecto o con el workspace.
  - `linked_by` es el usuario que vinculó (nulo con API key), con FK a `users` y `ON DELETE SET NULL`.
- Solo se guarda la referencia. El importe, la fecha, el estado y la descripción se leen de Finance en cada consulta. Si la transacción se revierte, el vínculo muestra `status = reversed` sin tocar nada en projects.
- Rutas bajo `/projects/{id}/transactions` (tag `projects`):
  - `GET` (viewer): lista paginada por cursor `(linked_at, transaction_id)`. Cada elemento lleva el `TransactionSummary` actual de Finance, obtenido en lote con `transaction_summaries`: tres consultas fijas, sin N+1.
  - `POST {transaction_id}` (editor): vincula.
  - `DELETE /{transaction_id}` (editor): desvincula.
- Errores:
  - proyecto inexistente o de otro workspace: 404;
  - transacción inexistente o de otro workspace: **422 en `transaction_id`**. Es la convención de projects y time_tracking para las referencias que llegan en el cuerpo (`assignee_id`, `project_id`, `task_id`). No revela si la transacción existe en otro workspace.
  - una **reversión** no se vincula (422): cuenta la transacción original, que al revertirse deja de contar sola. Una transacción ya revertida sí se puede vincular; no suma, pero queda registrada.
  - vincular otra vez, al mismo proyecto o a otro: 409 con el `project_id` actual en `details`. Lo garantiza la clave primaria, sin carreras.
  - desvincular algo que no está vinculado a ese proyecto: 404.
- Vincular no mueve dinero, así que no usa `Idempotency-Key` (ADR 0009). Repetir la petición da 409, nunca un duplicado.
- Cualquier tipo de transacción se puede vincular salvo `reversal`. Las transferencias, cambios y aperturas no son ingreso ni gasto, así que no suman en la economía.

### Módulo `analytics`: solo lectura, sin tablas
- `src/modules/analytics` no tiene migraciones ni tablas. Lee de projects, finance y time_tracking solo a través de sus fachadas y nunca guarda copias de datos ajenos. La Fase 6 lo amplía con más informes.
- Reglas puras en `analytics::domain` (`EconomicsWindow::resolve`, `compute`), con pruebas unitarias. El caso de uso solo reúne los datos:
  - `projects::find_project_ref` y `projects::linked_transaction_ids`;
  - `finance::transactions_for_economics`, que hace una sola consulta para todos los ids;
  - `time_tracking::hours_by_project`;
  - `finance::currency_scales`, para redondear cada divisa con sus decimales.

### Economía de un proyecto
`GET /analytics/projects/{project_id}/economics?from=&to=`, tag `analytics`. Exige viewer; un proyecto de otro workspace es 404.

Fórmulas, por divisa:

- `income` = créditos − débitos en la cuenta de sistema de ingresos, sumando las transacciones vinculadas **vigentes** (`posted`) de la ventana. `expense` = débitos − créditos en la de gastos. Es el mismo criterio que el cashflow de Finance.
- `net = income − expense`.
- Las transacciones **revertidas** no cuentan. Revertir una transacción vinculada la quita de la economía sin crear ni duplicar vínculos, porque la reversión nunca se vincula. La respuesta indica cuántas se sumaron (`transactions_counted`) y cuántas se excluyeron por revertidas (`transactions_reversed`).
- `net_per_hour = net / horas`, con todas las horas y no solo las facturables. Es `null` si no hay horas.
- `labor_value` = horas × tarifa del proyecto, en la divisa de la tarifa, con `total` (todas las horas) y `billable` (horas facturables). Es `null` si el proyecto no tiene tarifa.
  - Parte de los segundos exactos de `hours_by_project` y no de las horas redondeadas (ADR 0005).
  - No entra en ninguna línea de divisa, aunque la divisa coincida: es un valor teórico, no dinero del ledger.
- **Nunca se suman divisas distintas.** Hay una línea por divisa con movimientos y no hay total convertido.
- Redondeo:
  - importes y valores derivados se redondean a los decimales de su divisa, con redondeo bancario como Finance;
  - una divisa que Finance no conoce usa 2 decimales;
  - las horas llevan 2 decimales, como el resumen de Time Tracking.

Fechas: `from` y `to` son días ISO 8601, en UTC e inclusivos. El ADR 0012 los pasa a días locales de la zona horaria del workspace y añade `timezone` a la respuesta.

- **Transacciones:** se filtran por `occurred_at`, en `[from 00:00 UTC, to + 1 día 00:00 UTC)`. Un extremo ausente queda abierto. Sin ninguno de los dos se usa todo el histórico.
- **Horas:** se cuentan por día UTC con `hours_by_project`, que tiene un tope de 366 días. La ventana de horas se define así:
  - termina en `to`; sin `to`, hoy (o `from`, si `from` es futuro);
  - empieza en `from`; sin `from`, 365 días antes del final, así son 366 días contados;
  - si supera 366 días, es 422 en `to` (o en `from` si no se dio `to`). Por eso un rango explícito no puede pasar de 366 días.
- La respuesta devuelve ambas ventanas: `from`/`to` para las transacciones y `hours_from`/`hours_to` para las horas. Sin parámetros no coinciden (histórico completo frente a los últimos 366 días), y el cliente lo ve. Para comparar dinero y horas del mismo periodo, se pasan `from` y `to`.
- `to < from` es 422.

### Capa de integración (composición) para `LinkTarget`
- ADR 0010 preveía que cada módulo registrara su `LinkTarget`. Así, projects o finance tendrían que depender de pages para implementar su puerto. En su lugar, los adaptadores viven en una **capa de composición fuera de `src/modules`**: `src/integration/link_targets.rs`.
  - pages define el puerto y no conoce projects ni finance;
  - projects y finance no conocen pages;
  - la capa de integración solo usa fachadas `application`. `tests/architecture.rs` no se relaja: solo revisa `src/modules`, y la capa no usa `repository` de nadie.
- Tipos registrados:

  | Tipo | Fachada | Título | Archivado |
  |---|---|---|---|
  | `project` | `projects::find_project_refs` | nombre | estado `archived` |
  | `task` | `projects::find_task_refs` | título | nunca |
  | `finance_transaction` | `finance::transaction_refs` | descripción o tipo | nunca (una revertida sigue visible) |
  | `finance_account` | `finance::account_summaries` | nombre | cuenta archivada |

- Cada adaptador resuelve un lote con **una consulta por tipo**, sobre la conexión o la transacción del caso de uso. Para eso, las fachadas de búsqueda aceptan cualquier `PgExecutor`.
- Los backlinks ocultan los orígenes archivados (ADR 0010). Un proyecto archivado que enlaza una página deja de verse en sus backlinks; se acepta.
- `integration::link_targets()` construye el registro completo. Lo usan `bootstrap`, para la API y el job `pages.cleanup_links`, y el helper de pruebas `tests/common`. Así el job también borra los enlaces a proyectos y tareas borrados.
- Para ver los backlinks desde el lado de cualquier entidad (por ejemplo, las páginas que mencionan un proyecto), pages añade `GET /backlinks?type=&id=`. Sigue las reglas de `GET /pages/{id}/backlinks`: tipo no registrado 422, entidad de otro workspace 404.

## Consecuencias
- Ningún dato de Finance se duplica en projects ni en analytics. Revertir, recategorizar o describir una transacción se refleja al momento en los vínculos y en la economía.
- La validación de la transacción al vincular la hace la aplicación, no la base de datos. Es seguro porque las transacciones son inmutables en tipo y workspace y nunca se borran.
- La economía hace unas pocas consultas fijas por petición, sin N+1:
  - proyecto;
  - vínculos;
  - transacciones, en una consulta;
  - horas;
  - decimales de divisa.

  `hours_by_project` agrega todos los proyectos del workspace en la ventana. Es suficiente para el MVP; si pesa, se añade un filtro por proyecto a la fachada.
- Un rango explícito de más de 366 días es 422 mientras la fachada de horas tenga ese tope.
- Añadir otro tipo enlazable (metas, inversiones) es un adaptador más en `src/integration`, sin tocar pages ni el módulo dueño.
