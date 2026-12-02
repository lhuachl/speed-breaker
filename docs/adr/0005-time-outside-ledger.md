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
