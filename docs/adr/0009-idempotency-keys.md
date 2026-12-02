# ADR 0009: Idempotency-Key en operaciones que no deben repetirse

Estado: aceptado

## Contexto
Un cliente que pierde la respuesta de un `POST` financiero no sabe si la operación se registró. Si reintenta sin protección, duplica el movimiento. El contrato de la API exige `Idempotency-Key` en las operaciones financieras.

## Decisión
- Cabecera `Idempotency-Key` (1 a 255 caracteres ASCII visibles). Es opcional salvo que el endpoint use el extractor obligatorio. Los endpoints que crean movimientos de dinero la respetan siempre que llega.
- Tabla `idempotency_keys` con clave primaria `(workspace_id, key)`, huella de la petición y respuesta guardada.
- La clave se reclama **en la misma transacción** que la operación de negocio (`infrastructure::idempotency::{claim, store}`):
  - `claim` inserta con `ON CONFLICT DO NOTHING`. Una petición concurrente con la misma clave espera en el índice único hasta que la primera confirme o deshaga.
  - Si la operación falla, el rollback libera la clave y el cliente puede reintentar.
  - Una fila visible siempre tiene su respuesta definitiva.
- La huella es SHA-256 del ámbito (método y ruta) y del cuerpo serializado:
  - Misma clave con la misma petición: se devuelve la respuesta original, con su código y su cuerpo.
  - Misma clave con otro cuerpo o en otra ruta: 422 `IDEMPOTENCY_KEY_REUSED`.
- Solo se guardan respuestas 2xx. Los errores no se guardan: un reintento tras un 4xx vuelve a evaluarse.
- Las respuestas se conservan 24 h. El job `idempotency.purge` las borra cada hora.

## Consecuencias
- Los casos de uso idempotentes devuelven `Idempotent<T>` (`Fresh` o `Replay`), y el handler responde con `into_response_with(status)`.
- La idempotencia no depende de memoria del proceso. Sigue siendo correcta si algún día hay más de una instancia.
- Una petición concurrente queda bloqueada mientras dura la transacción original, como mucho el timeout de 30 s de la petición.
