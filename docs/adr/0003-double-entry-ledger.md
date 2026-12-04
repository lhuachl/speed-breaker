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

## Implementación (Fase 3)
- Migraciones `20261203000100_finance.sql` (esquema) y `20261203000200_finance_ledger_guards.sql` (invariantes).
- **Cuentas contables** (`ledger_accounts`): `asset` y `liability` respaldan 1:1 una cuenta del usuario (`financial_accounts`; `card` y `loan` son pasivos). `income`, `expense`, `equity` y `conversion` son cuentas de sistema, una por divisa y workspace, creadas al primer uso.
- **Categorías como dimensión**, no como cuentas: la categoría vive en la cabecera de la transacción. Así recategorizar (un metadato) no exige tocar asientos inmutables, y una misma categoría sirve para cualquier divisa.
- **Asientos**: `side` (`debit`/`credit`) e importe `> 0`. Una FK compuesta `(workspace_id, ledger_account_id, currency)` garantiza que la divisa del asiento es la de su cuenta. Todas las FK entre tablas de negocio son compuestas con `workspace_id`.
- **Invariantes en la base**:
  - constraint trigger diferido: débitos = créditos por transacción y por divisa al hacer commit;
  - constraint trigger diferido: toda transacción tiene al menos dos asientos;
  - los asientos solo se insertan en la misma transacción de base de datos que su cabecera;
  - `ledger_entries` no admite UPDATE ni DELETE; de `transactions` solo cambian `description`, `note`, `category_id`, `tags` y el paso `posted -> reversed`, que exige que exista su reversión (y viceversa, comprobado de forma diferida);
  - excepción: borrar el workspace sigue funcionando en cascada (los triggers lo detectan porque la fila del workspace ya no existe).
- **Operaciones**: ingreso (Dr cuenta / Cr ingresos), gasto (Dr gastos / Cr cuenta), transferencia (Dr destino / Cr origen, misma divisa), cambio (Dr destino / Cr conversión-destino y Dr conversión-origen / Cr origen, guarda `fx_rate`), saldo inicial al crear la cuenta (contra `equity`), reversión (mismos asientos con el lado contrario; hereda categoría y etiquetas; por defecto con la fecha de la original).
- **Reversión una sola vez**: `UNIQUE (reverses_id)` más un bloqueo `FOR UPDATE` de la original; la segunda responde 409. Una reversión no se revierte (409): se registra el movimiento de nuevo.
- Una cuenta con movimientos no se borra (409): se archiva. Una cuenta archivada no admite movimientos nuevos.
- **Informes**: el flujo de caja suma solo cuentas `income`/`expense` (transferencias, cambios y saldos iniciales no aparecen; las reversiones restan); el patrimonio suma débitos menos créditos de `asset` y `liability` por divisa; el gasto de un presupuesto es el neto de la cuenta de gastos para su categoría y divisa en la ventana del periodo (en UTC; desde el ADR 0012, en días locales de la zona del workspace).
- **Idempotencia**: crear cuentas, transacciones, transferencias, cambios y reversiones acepta `Idempotency-Key` (ADR 0009); la huella se calcula sobre la petición ya interpretada, así que los campos desconocidos no cuentan.
- **Fachada para otros módulos**: `finance::application::{transaction_summary, account_summary}` devuelven `Option` con un resumen para enlazar desde Projects o Pages sin leer tablas de Finance.
- **Pruebas**: `tests/finance.rs` (API), `tests/finance_ledger_db.rs` (SQL directo contra los triggers) y `tests/finance_properties.rs` (proptest: secuencias aleatorias comparadas con un modelo en memoria).
