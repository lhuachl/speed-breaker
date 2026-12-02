# ADR 0003: Ledger de doble entrada

Estado: aceptado

## Contexto
Finance administra dinero, ingresos, gastos y transferencias. Guardar solo "ingreso" y "gasto" impide trazar transferencias y corregir errores sin perder información.

## Decisión
- Cada operación es una `transactions` (cabecera) con `ledger_entries` (débito/crédito en una divisa).
- Restricciones en PostgreSQL: débitos = créditos **por transacción y por divisa** (constraint trigger diferido).
- `ledger_entries` y transacciones `posted` no admiten UPDATE ni DELETE (triggers).
- Corrección = transacción nueva con `reverses_id`. Solo se revierte una vez.
- Transferencias usan cuentas de balance; no tocan ingreso ni gasto.
- Cambio de divisa = una transacción con asientos en dos divisas y cuentas puente `conversion`; guarda `fx_rate`.

## Consecuencias
- Más tablas y más tests (proptest sobre invariantes).
- Editar un importe equivale a reversar y registrar de nuevo.
