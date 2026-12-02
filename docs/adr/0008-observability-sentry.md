# ADR 0008: Observabilidad con tracing y Sentry

Estado: aceptado

## Contexto
Con un solo servidor y una sola persona operando, hace falta enterarse de los errores sin leer logs a mano.

## Decisión
- **Logs:** `tracing` con salida JSON en producción. Cada línea de una petición lleva su `request_id`.
- **Errores y trazas:** Sentry, mediante el SDK oficial de Rust con integración de `tracing` y de `tower`.
  - Se activa solo si existe `SENTRY_DSN`. Sin DSN, la app funciona igual y no envía nada.
  - Cada evento lleva el `request_id` como tag, para cruzar Sentry con los logs.
  - Los errores internos (500) y los pánicos se reportan. Los errores de cliente (4xx) no.
  - Muestreo de trazas configurable (`SENTRY_TRACES_SAMPLE_RATE`, 0 por defecto).
- **Datos sensibles:** nunca se envían cuerpos de petición, cabeceras `Authorization` ni tokens. `send_default_pii` desactivado.

## Consecuencias
- Dependencia de un servicio externo (Sentry SaaS o self-hosted). Si no está disponible, la app no se ve afectada.
- El `request_id` permite pasar de una alerta de Sentry a los logs completos de esa petición.
