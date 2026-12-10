# ADR 0015: Verificación de email y registro sin enumeración de cuentas

Estado: aceptado

## Contexto
`POST /auth/register` respondía 409 cuando el email ya existía, así que cualquiera podía averiguar qué direcciones tenían cuenta, aunque el login ya lo ocultaba. Para no revelarlo, el registro no puede devolver una sesión: la respuesta tiene que ser la misma en todos los casos, y la prueba de que la petición es del dueño del email llega por el propio correo.

## Decisión
- **Misma respuesta siempre.** `POST /auth/register` responde 202 `{"status":"verification_sent"}`. La validación de la entrada ocurre antes de mirar si el email existe, el hash argon2 se calcula en todos los casos y el correo lo envía el worker, así que ni el contenido ni el tiempo de SMTP delatan nada.
  - Email nuevo: usuario sin verificar (`users.email_verified_at IS NULL`), workspace personal y enlace de verificación.
  - Email sin verificar: no se crea nada; gana el último registro (nombre, zona, contraseña) y se envía otro enlace.
  - Email verificado: no cambia nada; su dueño recibe un aviso («alguien intentó crear una cuenta con tu correo»).
- **Enlace.** `${APP_BASE_URL}/verificar?token=sbv_…[&next=…]`. El token son 32 bytes aleatorios, de un solo uso, válido 24 horas. Se genera en el job de envío y solo se guarda su hash SHA-256 (`email_verifications.token_hash`): nunca está en claro en la base de datos, en la cola ni en los logs. Los vencidos los borra la purga de identidad.
- **La contraseña va ligada al enlace.** Cada fila de `email_verifications` guarda el hash de la contraseña de su registro, y al confirmar queda activa esa. Así, quien registra el email de otro (antes o después que su dueño) no consigue que su contraseña quede activa cuando el dueño confirma desde su propio registro (pre-secuestro de cuentas). Al confirmar se borran todos los enlaces de la cuenta.
- **`POST /auth/verify-email` `{token}`** marca la cuenta como verificada e inicia sesión: devuelve el mismo `AuthOutcome` que el login. Un token desconocido, vencido o usado responde 422 `VERIFICATION_TOKEN_INVALID`, sin distinguir.
- **La web no confirma con un GET.** `/verificar` muestra un botón; el token solo se consume con ese `POST`. Los escáneres de enlaces de los servidores de correo abren las URL, y confirmar al cargar activaría cuentas que nadie pidió.
- **`POST /auth/resend-verification` `{email}`** responde siempre 202. La petición solo encola un job con el email: hace el mismo trabajo exista o no la cuenta, y es el worker quien decide si envía algo.
- **Login.** Con la contraseña correcta de una cuenta sin confirmar responde 403 `EMAIL_NOT_VERIFIED`; con una incorrecta, el 401 de siempre. Solo ve la diferencia quien ya conoce la contraseña.
- **`next`.** El registro acepta una ruta relativa de la web (máximo 512 caracteres; ni `//host`, ni barras invertidas, ni `/bff/`) que viaja en el enlace, para que un invitado vuelva a su invitación tras confirmar. Aceptar una invitación sigue exigiendo sesión con el email invitado.
- **Google.** Las cuentas creadas con Google nacen verificadas. Si Google (con email verificado) coincide con una cuenta sin confirmar, se enlaza, pero esa cuenta pierde la contraseña, el nombre y los enlaces pendientes de quien la creó.
- **Cuentas existentes.** La migración las marca todas como verificadas.
- **Límites.** Registro, reenvío y verificación comparten el límite por IP de las rutas de autenticación. Registro y reenvío tienen además un límite por email recibido (el mismo cupo que el login, contado aparte), que cuenta igual exista o no la cuenta.
- **Sin correo no hay registro.** Sin SMTP, registro y reenvío responden 503 para cualquier email, antes de crear nada.

## Clientes que no son un navegador
El contrato no depende de cookies: `verify-email` devuelve el par de tokens en el cuerpo, como el login. Para una app móvil:

1. Registrar con `POST /auth/register` sin `next` (es una ruta de la web) y mostrar «revisa tu correo» con la opción de reenviar.
2. Abrir el enlace en la app: publicar `/.well-known/apple-app-site-association` y `/.well-known/assetlinks.json` en el dominio de `APP_BASE_URL` para que `/verificar` sea un Universal Link / App Link (pendiente: esos ficheros aún no existen). La app lee `token` de la URL, llama a `POST /auth/verify-email` y guarda los tokens en el almacén seguro del sistema. No usar un esquema propio (`miapp://`): cualquier otra app puede reclamarlo y quedarse con el token.
3. Si el enlace se abre en el navegador, la web confirma la cuenta y el token queda consumido; la app inicia sesión con `POST /auth/login`. Mientras tanto ese login responde 403 `EMAIL_NOT_VERIFIED`, que la app muestra con el botón de reenviar.

## Consecuencias
- Registrarse requiere acceso al correo: la entrega (OCI Email Delivery) pasa a ser parte crítica del alta.
- Queda una diferencia de tiempos de milisegundos entre las escrituras de cada rama del registro, muy por debajo del coste y la variación de argon2. No se persigue el tiempo constante.
- La ruta `next` se guarda en claro hasta que se confirma o vence el enlace y, si es una invitación, incluye su token (ADR 0006). Se acepta porque ese token solo sirve con una sesión del email invitado.
- Si un tercero registra el email de alguien y este abre ese enlace sin haberlo pedido, activa la contraseña del tercero. El correo avisa de que no se abra si no creó la cuenta.
- Las cuentas nunca confirmadas permanecen (sin sesiones ni acceso posible). Borrarlas pasado un tiempo queda para más adelante.
- Cambio incompatible para clientes de la API: `register` ya no devuelve 201 con tokens ni 409.
