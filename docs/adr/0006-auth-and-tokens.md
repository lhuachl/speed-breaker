# ADR 0006: Autenticación, sesiones y API keys

Estado: aceptado

## Contexto
Fase 2 introduce cuentas, sesiones, API keys, invitaciones y Google OAuth. Los datos son financieros, así que la revocación y el aislamiento entre workspaces importan más que la conveniencia.

## Decisión
- **Access token:** JWT HS256 firmado con `JWT_SECRET` (mínimo 32 caracteres), TTL corto (15 min por defecto). Cada petición comprueba que su sesión (`sid`) sigue activa, así que cerrar sesión invalida el access token de inmediato.
- **Refresh token:** opaco (`sbr_` + 32 bytes aleatorios). Solo se guarda su hash SHA-256. Cada uso lo rota en la misma familia. Reutilizar un token ya rotado revoca toda la familia (detección de robo).
- **API key:** `sbk_<16 hex>_<secreto>`. El prefijo hex es el identificador público y se busca por él; el secreto se guarda como hash. Cada clave pertenece a un workspace y su rol nunca supera el del creador. Una API key no gestiona claves ni invita: esas acciones exigen un usuario con sesión.
- **Contraseñas:** argon2 (parámetros por defecto). Si el email no existe, se verifica igualmente un hash ficticio para igualar el tiempo de respuesta.
- **Registro y verificación (ADR 0015):** el registro responde igual exista o no el email, y la cuenta no obtiene sesión hasta confirmar el correo con un token de un solo uso (`sbv_`, 24 h, guardado como hash). Con la contraseña correcta de una cuenta sin confirmar, el login responde 403 `EMAIL_NOT_VERIFIED`.
- **Google (to-do, fuera de la primera versión):** OpenID Connect con authorization code, PKCE y nonce. El código existe pero nunca se probó contra Google; sin `GOOGLE_CLIENT_ID` las rutas responden 503. Requiere un smoke test con un cliente OAuth real antes de activarse. El `state` es de un solo uso y expira en 10 minutos. Solo se enlaza una cuenta existente cuando Google confirma el email (`email_verified`); si esa cuenta no había confirmado su correo, pierde la contraseña y los enlaces pendientes (ADR 0015).
- **Invitaciones:** el token viaja solo por correo. Crear una invitación encola el job `identity.send_invitation` en la misma transacción (outbox). El job genera el token al enviar y guarda solo su hash, así que el token no aparece en la respuesta, en la cola ni en los logs. Cada envío invalida el token anterior. Sin SMTP configurado, crear invitaciones responde 503.
- **Ruta de API keys:** `/api/v1/workspaces/{id}/api-keys`, no `/api-keys` global. Así se cumple la regla de ADR 0001: todo recurso de negocio cuelga de un workspace.
- **Acceso a workspaces:** un no miembro recibe 404 (no revela que el workspace existe). Un miembro sin rol suficiente recibe 403. Una API key de otro workspace recibe 403.
- **Owner no asignable:** la propiedad no se transfiere por la API en el MVP; los owners no se modifican ni se quitan por esta vía.

## Consecuencias
- Un access token robado sigue válido hasta expirar, salvo que se cierre su sesión (ventana de 15 min).
- Cada petición autenticada consulta `sessions`. Es un coste aceptable en el MVP; se puede cachear más adelante.
- La comparación del hash de la API key no es de tiempo constante. Es aceptable porque el hash es de 256 bits y el atacante no puede influir en él.
- **Rate limiting** en memoria (una sola instancia, ADR 0007): 20 peticiones por minuto y por IP en registro, verificación, reenvío, login, refresh y aceptar invitación; 10 intentos de login por email cada 15 minutos y, contados aparte, 10 registros o reenvíos por email. Responde 429 con `Retry-After`. La IP sale de `X-Forwarded-For` solo con `TRUST_FORWARDED_FOR=true` (detrás de Caddy); si no, se usa la dirección del peer, para que la cabecera no se pueda falsificar. Los contadores se pierden al reiniciar, lo que es aceptable.
