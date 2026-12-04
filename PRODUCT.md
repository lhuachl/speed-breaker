# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
Astro con islas React y componentes shadcn/ui, como cliente agnóstico de la API REST `/api/v1` del monolito Rust (axum + PostgreSQL). La UI no contiene lógica de negocio: todo lo calcula la API. Cliente tipado generado desde el OpenAPI (`/api/v1/openapi.json`). Decidido por el usuario (Astro + React + shadcn); los detalles de integración (BFF, librerías de datos y gráficos) están delegados.

## Users
Freelancers y consultores que facturan por horas. Abren la app a diario para organizar su trabajo: proyectos y tareas de cada cliente, el temporizador mientras trabajan, notas y páginas del proyecto. Con menos frecuencia, revisan cuánto rinde cada proyecto (horas, ingresos, gastos) y el estado de sus finanzas personales y del negocio.

## Product Purpose
Un "Life OS" estilo Notion donde la productividad es el eje y las finanzas se integran con ella. Éxito: el freelancer sabe en qué trabaja hoy, registra su tiempo sin fricción y puede responder "¿cuánto me rinde de verdad este cliente por hora?" sin hojas de cálculo.

## Positioning
Productividad primero, con un ledger de doble entrada real debajo. Las horas, las tareas y las páginas de un proyecto se cruzan con las transacciones vinculadas a él (por referencia, sin duplicar) para calcular la rentabilidad por hora. Una app de notas no tiene contabilidad fiable; una app de finanzas no sabe en qué se fue el tiempo.

## Operating Context
- Sesiones de trabajo largas con el temporizador corriendo (uno activo por usuario).
- Workspaces: uno personal por usuario y N compartidos, con roles owner/admin/editor/viewer. Todo recurso pertenece a un workspace, que va en la URL.
- Cada workspace tiene una zona horaria IANA; los informes cortan los días a medianoche local.
- Multi-divisa: catálogo ISO global más divisas propias por workspace (p. ej. "horas"). Nunca se suman divisas distintas; la conversión solo usa tipos de cambio registrados.
- Las correcciones financieras son reversos, no ediciones: los importes de una transacción registrada son inmutables.

## Capabilities and Constraints
Lo que la API ya permite (y por tanto la UI puede mostrar):
- Identidad: registro/login con email y contraseña (Google OAuth programado, sin probar), sesiones con refresh rotativo, perfil y zona horaria, workspaces, miembros, invitaciones por email, API keys.
- Proyectos (estado, color, tarifa por hora con divisa), tareas con estado, prioridad, fechas, responsable y subtareas.
- Tiempo: temporizador, entradas manuales, resumen de horas por proyecto y día.
- Páginas: árbol de páginas, bloques (párrafo, encabezados, listas, checklist, cita, código, divisor, mención) editados por lotes con versión optimista, menciones a páginas/proyectos/tareas/transacciones/cuentas, backlinks, búsqueda sin tildes y por prefijo.
- Finanzas: divisas, tipos de cambio, cuentas con saldo inicial, categorías, ingresos, gastos, transferencias, cambios de divisa, reversos, presupuestos con estado, flujo de caja y patrimonio neto.
- Analytics: rentabilidad de un proyecto (ingresos, gastos, neto, neto por hora, valor de las horas según tarifa).
- Errores: el contrato es `error.code` y el campo; los mensajes vienen en inglés y la UI los traduce (ADR 0013).
- Aún no existen: inversiones, metas, panel general agregado, simulaciones, notificaciones en tiempo real, colaboración en tiempo real.

## Brand Commitments
- Nombre: Speed-Breaker.
- Interfaz en español. Sin divisa ni zona horaria asumidas por defecto: se eligen por workspace.
- Dirección visual pedida por el usuario: **muy maximalista**.

## Evidence on Hand
No hay usuarios reales, testimonios, logos ni capturas. Los datos de ejemplo de `scripts/e2e/smoke.py` y `scripts/perf/seed.py` son sintéticos. No inventar clientes, cifras ni testimonios.

## Product Principles
1. El trabajo de hoy primero: lo que el freelancer hace ahora (tareas, temporizador, página abierta) está siempre a un gesto.
2. Cada hora cuenta y cada número es verificable: las cifras vienen de la API y enlazan a su origen (transacciones, entradas de tiempo).
3. Todo se enlaza: proyectos, tareas, páginas y transacciones se mencionan entre sí y muestran sus backlinks.
4. Nunca mezclar divisas ni adivinar tipos de cambio; mostrar lo que falta en vez de inventarlo.
5. Corregir es revertir: la UI respeta la inmutabilidad del ledger.

## Accessibility & Inclusion
Sin requisito específico confirmado; aplica WCAG 2.2 AA como mínimo, también con una dirección visual maximalista.
