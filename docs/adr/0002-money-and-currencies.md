# ADR 0002: Dinero y divisas

Estado: aceptado

## Contexto
Hace falta soportar divisas ISO, cripto y divisas personalizadas por workspace (por ejemplo "HORAS" como recurso). No se pueden sumar importes de divisas distintas.

## Decisión
- Importe = `rust_decimal::Decimal` persistido como `NUMERIC(38,18)`. Nunca `f64`.
- `Money { amount: Decimal, currency: CurrencyCode }` en `shared/money.rs`. Sumar o restar divisas distintas es un error de dominio.
- Tabla `currencies`: catálogo global ISO 4217 (`workspace_id` NULL) más divisas propias por workspace. `kind` ∈ {fiat, crypto, custom, time}.
- Tipos de cambio en `exchange_rates` con vigencia temporal. Conversión siempre explícita.

## Consecuencias
- El patrimonio total solo se calcula con un tipo de cambio explícito y una fecha.
- Las divisas `time` existen para presupuestos y metas; no generan asientos en el MVP (ver ADR 0005).
