---
version: 1
slug: "web"
primary_target: "web"
related_targets: []
---

# Superficie: app web de Speed-Breaker (`web/`)

Modo: Operate. Público y trabajo: freelancers que facturan por horas organizan su día (tareas, temporizador, páginas) y revisan la rentabilidad por proyecto y sus finanzas. Restricciones: la UI no calcula negocio, todo viene de la API `/api/v1`; español; sin divisa ni zona por defecto; WCAG 2.2 AA.

## Direction contract

THESIS: El día de trabajo impreso como afiche chicha: lo que el freelancer hace ahora (temporizador, horas de hoy, proyecto activo) se imprime en tinta fluorescente a escala de cartel; todo lo demás espera, legible, sobre negro. Rechaza el panel gris de tarjetas con un acento azul (Notion/Linear) y su contrario crema-con-serif.

OWN-WORLD: Fondo negro tinta (#0B0B0F, riel #000), papel hueso para texto (#F4F1EA). Tintas fluorescentes con trabajo asignado: fucsia #FF2E93, amarillo #FFE600, verde #00E676, naranja #FF7A00, cian #00C2FF; cada proyecto recibe una tinta fija en todas las vistas. Display Anton en mayúsculas condensadas; UI Archivo; cifras tabulares. Tinta en franjas de corte duro (split-fountain) solo en cifras titulares, marca y temporizador. Reglas a 1 px, sin sombras difusas, radios 0–4 px. Estados como marca en celda fija: hueco pendiente, lleno verde hecho, tachado fucsia revertido. Controles shadcn estándar recoloreados.

STORY: Entiende en un vistazo qué hace hoy y cuánto lleva; arranca o detiene el temporizador desde cualquier pantalla; salta a la página, la tarea o la transacción enlazada; confía en las cifras porque cada una enlaza a su origen.

FIRST VIEWPORT: Riel negro de 232 px a la izquierda (marca en franjas, selector de workspace con rol, navegación Hoy/Proyectos/Tiempo/Páginas/Finanzas/Ajustes con el activo en bloque amarillo, proyectos activos con su tinta). Barra superior de 64 px: buscador ⌘K a la izquierda y, a la derecha, la franja del temporizador (fucsia-naranja-amarillo) con proyecto, tarea, cronómetro en Anton y botón Detener: es la acción primaria. Centro "HOY": fecha y zona, la palabra HOY a ~130 px y las horas del día a ~200 px en tinta en franjas, barra de capacidad del día por proyecto, tabla de tareas con marca de estado y tiempo corrido a la derecha. Columna derecha: la semana en barras apiladas por tinta de proyecto y "<Proyecto> rinde" con neto por hora y transacciones vinculadas (revertidas tachadas).

FORM: Afiche chicha andino (serigrafía fluorescente), candidato 3 de la lista ordenada de siete, asignado por la tirada; seed:568ad1ef55bb2aab. Raises: contraste de escala sobre retícula de línea base (espécimen variable); estado como marca en celda fija (horario aéreo); reglas a un píxel (edición con raíl central); tiempo corrido por fila y capacidad del día (carátula de casete); tinta fija por proyecto como personaje (catálogo de personajes). Interacción firma: arrancar el temporizador "imprime" la franja: la tinta barre de izquierda a derecha por bandas de corte duro en ~420 ms (ease-out exponencial) y el cronómetro late una vez por minuto; con prefers-reduced-motion aparece sin barrido. Gramática de movimiento: solo barridos horizontales de tinta y cambios de estado instantáneos; nada rebota.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
