# ADR 0013: Idioma de los mensajes de error de la API

Estado: aceptado

## Contexto
La documentación, los ADR y las descripciones de OpenAPI están en español. Los mensajes de error de la API (`error.message` y los textos por campo de `error.details`) están en inglés, por ejemplo `"must be a member of the workspace"`. La mezcla parecía un descuido. Además, la primera interfaz (fase 7) necesita mostrar los errores al usuario en su idioma.

## Decisión
- El contrato estable de un error es su **código** (`error.code`: `VALIDATION_FAILED`, `CONFLICT`, `RESOURCE_NOT_FOUND`, …) y, en errores de validación, el **nombre del campo** en `error.details`. Los clientes deciden con ellos, nunca comparando textos.
- `error.message` y los textos por campo son mensajes para desarrolladores: están en **inglés**, son cortos y pueden cambiar sin que cambie la versión de la API.
- La API no traduce: no lee `Accept-Language` ni la zona o el idioma del usuario. Cada interfaz traduce a partir del código y del campo, y puede mostrar el mensaje original como respaldo.
- Si una interfaz necesita distinguir dos errores que hoy comparten código y campo, se añade un código o un detalle estructurado nuevo. Nunca se resuelve analizando el texto del mensaje.
- La documentación en prosa (rustdoc, ADR, descripciones de OpenAPI, README) sigue en español.

## Consecuencias
- Sin trabajo inmediato: el código actual ya sigue esta regla.
- Las pruebas pueden comprobar `code` y el campo con exactitud. Comprobar el texto del mensaje solo es aceptable cuando el propio texto es lo que se prueba.
- La fase 7 necesita un catálogo de traducciones por código y campo en el cliente web.
