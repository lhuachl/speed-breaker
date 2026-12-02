# ADR 0004: Cola de trabajos en PostgreSQL

Estado: aceptado

## Contexto
Las simulaciones pueden tardar y deben ejecutarse fuera de la petición HTTP. Hace falta una cola.

## Decisión
Cola en PostgreSQL con `SELECT ... FOR UPDATE SKIP LOCKED`, en `infrastructure/jobs`. Sin Redis en el MVP.

## Consecuencias
- Los jobs se encolan en la misma transacción que el cambio de dominio que los origina.
- Escalado limitado a la capacidad de una base. Si se necesita más, se introduce un broker detrás del mismo puerto.

## Implementación (Fase 2)
- Tabla `jobs` con estado `pending | running | succeeded | failed`, `attempts`, `max_attempts` (5), `run_at` y `last_error`.
- Reclamo con `FOR UPDATE SKIP LOCKED`: un job nunca lo toman dos workers a la vez.
- Fallos con backoff exponencial (10 s, 20 s, 40 s… máximo 1 h). Agotados los intentos, el job queda en `failed` con su último error.
- Un pánico o un timeout (5 min) del handler cuenta como fallo y no detiene el worker.
- Un job en `running` durante más de 15 min se considera abandonado y vuelve a `pending`.
- `dedupe_key` garantiza como mucho un job pendiente por clave: así se programan las tareas periódicas.
- Los jobs terminados con éxito se borran a los 7 días.
- Primer consumidor: `identity.purge_expired`, cada hora, borra estados OAuth vencidos y sesiones vencidas hace más de un día.
