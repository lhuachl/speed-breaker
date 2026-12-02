# ADR 0001: El workspace va en el path

Estado: aceptado

Supersede: nada (primer ADR). Enlazado desde `docs/adr/README.md`.

## Contexto
Todo recurso de negocio pertenece a un workspace (personal o compartido). El cliente debe indicar sobre qué workspace opera cada petición.

## Decisión
Las rutas de negocio cuelgan de `/api/v1/workspaces/{workspace_id}/...`. Rutas sin workspace: `/auth/*`, `/users/me`, `/workspaces` (listar/crear los propios) y `/workspaces/{id}` (miembros e invitaciones).

Una API key queda ligada a un workspace. Si el `{workspace_id}` del path no coincide con el de la key, la respuesta es 403.

## Consecuencias
- El workspace es visible en logs, cachés y URLs; facilita depuración.
- Un handler obtiene el `workspace_id` solo mediante el extractor `WorkspaceCtx`.
- Las rutas son más largas que con un header.
