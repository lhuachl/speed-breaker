# ADR 0016: Consultas para los clientes, preferencias, divisas de trabajo y traspaso de propiedad

Estado: aceptado

## Contexto
La web componía varias pantallas con una petición por proyecto o por mes (Hoy, flujo de caja, enlaces a proyectos) y guardaba en el navegador datos que son del usuario o del workspace (capacidad diaria, guía de inicio, divisas de trabajo). Una app móvil va a usar la misma API, así que esos datos y consultas tienen que estar en ella.

## Decisión

### Consultas que sustituyen a muchas peticiones
- **`GET /tasks`** (projects): tareas de todos los proyectos, con filtros combinables y paginación por `(created_at, id)`. `scope=today` es la agenda del día local del workspace (ADR 0012): en curso, por hacer vencidas hasta hoy, y hechas que vencían o se cerraron hoy. La regla vive en el servidor para que todos los clientes vean lo mismo.
- **`GET /finance/cashflow/monthly`**: hasta 24 meses locales con una sola consulta al ledger (`width_bucket` sobre los inicios de mes calculados en Rust, como en el ADR 0012). Devuelve todos los meses y los totales de la serie.
- **`POST /project-transactions/lookup`** (projects): el proyecto de hasta 200 transacciones. Es `POST` porque 200 identificadores no caben con seguridad en una URL; solo lee y basta `viewer`. Finance no lee la tabla de vínculos: el cliente cruza las dos respuestas.

### Preferencias de miembro (identity)
- `GET, PUT /me/preferences`, tabla `workspace_member_preferences`, por usuario **y** workspace. Se borran con la membresía.
- Forma tipada y validada (`daily_capacity_hours`, `onboarding.dismissed`, `onboarding.completed_steps`), no un JSON libre: la API conoce lo que guarda y los clientes comparten el significado. Un ajuste nuevo es un campo y una columna.
- `PUT` reemplaza el objeto entero. `daily_capacity_hours: null` significa «sin elegir»: así un cliente sabe si puede subir el valor que tenía guardado en local.
- Son datos propios: cualquier rol los escribe. Una API key no es una persona (403).
- No se guardan aquí las preferencias de presentación de un solo dispositivo (por ejemplo, la divisa elegida para ver el patrimonio).

### Divisas de trabajo (workspace)
- Columna `workspaces.working_currencies`, hasta 20, en orden de preferencia. `admin` las reemplaza con `PATCH /workspaces/{id}`.
- Son del workspace y no del miembro: describen en qué se cobra y se gasta ahí.
- identity valida los códigos con la fachada `finance::application::currency_scales` (catálogo global o divisas propias del workspace), sin leer las tablas de Finance ni declarar una clave foránea. Las divisas no se pueden borrar, así que un código válido no deja de serlo.
- Son una sugerencia para los clientes: no limitan qué divisa puede tener una cuenta o una tarifa.

### Traspaso de propiedad
- `POST /workspaces/{id}/transfer-ownership {user_id}`: solo el owner con sesión. El destinatario debe ser miembro y pasa a `owner`; el anterior queda como `admin` y ya puede salir. `owner` sigue sin poder asignarse al invitar o al cambiar roles.
- **Un workspace personal no se traspasa (409).** Cada usuario tiene exactamente uno, creado con su cuenta; es suyo, sigue su zona horaria (ADR 0012) y la web lo usa como destino por defecto. Traspasarlo dejaría al dueño sin workspace propio y al destinatario con dos. Para compartir el trabajo se crea un workspace compartido.
- **Nunca hay dos owners, ni ninguno.** El traspaso bloquea las dos membresías y vuelve a comprobar quién es el owner dentro de la transacción; los cambios de rol y las expulsiones no tocan filas `owner`; y un índice único parcial impide un segundo owner.

## Consecuencias
- identity depende ahora de la fachada de finance (y finance ya dependía de la de identity). Es una dependencia entre fachadas, que `tests/architecture.rs` permite.
- Las API keys creadas por el antiguo owner siguen activas con su rol (nunca `owner`).
- La guía de inicio cerrada en un workspace puede volver a ofrecerse en otro: es progreso por workspace.
