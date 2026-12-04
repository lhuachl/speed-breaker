# ADR 0012: Zona horaria del workspace para los informes por días

Estado: aceptado

## Contexto
Todos los informes por periodo cortaban los días a medianoche UTC: presupuestos (`/budgets/{id}/status`), cashflow, economía de proyectos (`/analytics/projects/{id}/economics`) y resumen de horas (`/time/summary`). Un usuario en Bolivia (UTC-4) que gasta a las 21:00 del 31 de enero veía el gasto en febrero. `users.timezone` existía, pero nadie lo usaba.

Un informe es del workspace, no de quien lo mira: dos miembros en países distintos deben ver los mismos totales. Por eso la zona va en el workspace y no en el usuario.

## Decisión
- **Columna `workspaces.timezone`** (`TEXT NOT NULL DEFAULT 'UTC'`, migración de identity). Guarda un nombre IANA validado con `chrono-tz`. Un nombre desconocido es 422.
  - Un workspace nuevo, personal o compartido, toma la zona de quien lo crea. El registro acepta un `timezone` opcional (por defecto `UTC`).
  - Cambiar la propia zona (`PATCH /users/me`) mueve también el workspace personal, que es de una sola persona. Los compartidos conservan la suya.
  - La migración copia la zona del dueño a los workspaces personales existentes si PostgreSQL la conoce (`pg_timezone_names`). Si no, quedan en UTC.
  - `admin` u `owner` la cambian con `PATCH /workspaces/{id}`, que ahora acepta `name` y `timezone` opcionales. `WorkspaceView` la expone.
  - Fachada: `identity::application::workspace_timezone(exec, workspace_id) -> Tz`.
- **Días locales.** Un día `d` del workspace es `[inicio de d, inicio de d + 1)` en UTC. El inicio es la medianoche local (`shared::time`):
  - Una medianoche que no existe por un adelanto de reloj (por ejemplo, `America/Santiago`) empieza en el primer instante válido posterior, el del salto.
  - Una medianoche ambigua se resuelve al instante más temprano.
  - Los días son contiguos y no se solapan. Un día con cambio de hora dura 23 o 25 horas.
- **Dónde se aplica:**
  - Presupuestos: la ventana semanal, mensual o anual que contiene `at` empieza y termina a medianoche local.
  - Cashflow: `from` y `to` aceptan un instante RFC 3339 (límite exacto, `to` excluido) o un día `YYYY-MM-DD`. Un día en `from` empieza a su medianoche local. Un día en `to` se incluye entero. La respuesta devuelve los instantes resueltos.
  - Economía de proyectos: las transacciones se filtran por el día local de `occurred_at`, y las horas por días locales.
  - Resumen de horas y filtros `from`/`to` del listado de entradas: días locales. Una entrada que cruza la medianoche local se reparte entre los dos días.
- **Las respuestas por periodo dicen cómo se cortaron los días.** Llevan un campo `timezone`: estado de presupuesto, cashflow, economía y resumen de horas.
- **«Hoy» es el día local del workspace.** Lo usan los valores por defecto, como el final de la ventana de horas de la economía. Las reglas puras reciben el día (`EconomicsWindow::resolve(.., today, tz)`). La aplicación lo calcula a partir de `Utc::now()`. `analytics::application::project_economics_at` recibe el reloj explícito para que las pruebas no dependan de la hora a la que se ejecutan.
- **Rendimiento:** `time_tracking::application::hours_by_project` acepta un `project_id` opcional. La economía de un proyecto lee solo las entradas de ese proyecto, no las de todo el workspace.

## Consecuencias
- Cambiar la zona de un workspace cambia retroactivamente cómo se agrupan los informes. No hay datos que migrar: el ledger y las entradas guardan instantes (`TIMESTAMPTZ`).
- Los límites de los días se calculan en Rust y viajan a SQL como instantes (o como arrays de días con sus límites en el resumen de horas). Así PostgreSQL y la aplicación no pueden discrepar sobre el horario de verano.
- La base de datos de zonas viene compilada en `chrono-tz`. Un cambio de reglas de un país exige actualizar el crate.
- Los parámetros que ya eran instantes (`at` de presupuestos y patrimonio, filtros de transacciones) no cambian.
- Sustituye la regla «días UTC» de los ADR 0003, 0005 y 0011.
