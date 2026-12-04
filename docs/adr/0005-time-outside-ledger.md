# ADR 0005: El tiempo no entra al ledger en el MVP

Estado: aceptado

## Contexto
El tiempo es un recurso valorable (horas × tarifa), y puede modelarse como divisa `kind=time`.

## Decisión
- Las horas registradas en Time Tracking no generan asientos en el ledger.
- Projects y Analytics valoran las horas con una tarifa.
- La divisa `kind=time` existe para presupuestos y metas en horas.

## Consecuencias
- El ledger queda limitado a dinero real.
- Si más adelante se quiere contabilizar horas, se añade una fachada nueva sin cambiar el esquema actual.

## Implementación (Fase 4)

Módulos `projects` (proyectos, tareas y subtareas) y `time_tracking` (temporizador y entradas).

**Un temporizador en marcha por usuario, global.** Decisión confirmada con el usuario («uno por usuario»): como mucho una entrada con `stopped_at IS NULL` por usuario, sumando todos sus workspaces, no una por workspace.
- Motivo: una persona no trabaja en dos cosas a la vez. Con un temporizador por workspace, olvidar uno en marcha en otro workspace contaría horas dobles.
- Lo garantiza el índice único parcial `time_entries_one_running_per_user ON time_entries (user_id) WHERE stopped_at IS NULL`. El arranque es un `INSERT ... ON CONFLICT DO NOTHING`, así que la carrera entre peticiones simultáneas la resuelve PostgreSQL: solo una inserta y el resto recibe 409.
- El 409 (`CONFLICT`) lleva en `details` el `running_entry_id` y el `workspace_id` del temporizador que bloquea. Ese workspace es siempre uno del propio usuario, así que no revela datos ajenos.
- `GET /time/timer` responde siempre 200 con `{"running": entrada | null}` y solo muestra un temporizador de **ese** workspace. Uno que corre en otro workspace no aparece ahí ni se puede parar desde ahí (404 en `POST /time/timer/stop`); el cliente lo localiza con el 409.
- El temporizador exige un usuario con sesión: una API key recibe 403.

**Horas y tarifa.**
- La duración se deriva de `started_at` y `stopped_at`; no se guarda. El CHECK exige `stopped_at > started_at`.
- El resumen (`GET /time/summary`) y la fachada `time_tracking::application::hours_by_project` cuentan solo entradas cerradas, por día UTC (desde el ADR 0012, por día local de la zona del workspace). Una entrada que cruza la medianoche se reparte entre los dos días. El rango máximo es de 366 días.
- La fachada devuelve segundos exactos; la valoración (horas × tarifa, Fase 4b) debe partir de ellos y no de las horas redondeadas que muestra la API.
- La tarifa vive en el proyecto (`hourly_rate_amount NUMERIC(38,18)` + `hourly_rate_currency`). El código de divisa se valida con `CurrencyCode`, sin FK a `currencies`, porque ese catálogo es de Finance. `projects::application::{find_project_ref, find_project_refs, project_hourly_rate}` la exponen como `Money`.

**Integridad entre módulos.** El código de `time_tracking` solo consulta `time_entries` y valida proyecto y tarea con `projects::application`. Además, la base tiene FKs compuestas `(workspace_id, project_id)` y `(workspace_id, task_id)` con `ON DELETE SET NULL`: borrar un proyecto o una tarea conserva las horas sin ese vínculo.

**Visibilidad.** Cada miembro ve y gestiona solo sus entradas, y también solo su resumen. Admin y owner ven las de todos y pueden imputar tiempo a otro miembro (`user_id` en la entrada manual).
