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

## Implementación (Fase 3)
- Migración `20261203000100_finance.sql`. `currencies` gana `name`; el código es único por ámbito (índice global ya existente + `UNIQUE (workspace_id, code)` para las propias). Un trigger impide que una divisa propia repita un código global y un `CHECK` reserva `fiat` al catálogo global. Las divisas propias pueden ser `custom`, `time` o `crypto` (`POST /finance/currencies`).
- Las tablas del ledger guardan el **código** de divisa (texto). Como las divisas globales no tienen workspace, no hay FK posible: un trigger (`finance_check_currency_visible`) comprueba que la divisa es global o del mismo workspace.
- Importes en la API: cadenas decimales con exactamente la escala de su divisa (`"12.50"`); un número JSON se rechaza. La entrada debe ser positiva, menor que 10^15 y no tener más decimales que la escala de la divisa. Al leer `NUMERIC(38,18)` se usa `trim_scale` para que el valor quepa en `Decimal`.
- Las divisas `time` no pueden tener cuentas (ADR 0005); sí presupuestos.
- `exchange_rates`: `1 base = rate quote`, vigente desde `valid_at` hasta el siguiente tipo del mismo par. Sirven para informes, nunca para registrar movimientos.
- Patrimonio convertido (`GET /finance/net-worth?target=USD&at=...`): para cada divisa con saldo distinto de cero se usa el tipo directo `divisa -> objetivo` vigente en `at` o, si no existe, el inverso de `objetivo -> divisa` (se marca `inverse: true`). No se triangula a través de una tercera divisa. Si falta algún tipo, `total` es `null` y `missing_rates` lista las divisas: un total parcial engañaría.
- Cambio de divisa: el cliente indica `from_amount` y `fx_rate`; el importe de destino es `from_amount × fx_rate` redondeado a la escala de la divisa destino (mitad alejándose de cero). Así el efecto en el patrimonio depende solo del `fx_rate` registrado en la transacción.
