# Speed-Breaker para Android

App en español hecha con Expo (SDK 58) y React Native. Habla directamente con la API `/api/v1` con `Authorization: Bearer` ([ADR 0017](../docs/adr/0017-mobile-app.md)). Es un proyecto aparte de `web/`, con su propio `package.json`. Solo Android: la plataforma `web` existe para pruebas visuales de desarrollo.

Requisitos: Node 22.13+ (26 recomendado) y pnpm 12.

## En un teléfono con Expo Go y la API en tu red

1. Averigua la IP del ordenador en la red local (`ip -4 addr`), por ejemplo `192.168.1.20`. El teléfono debe estar en la misma red.
2. Levanta la API escuchando en la red, no solo en `localhost`:

   ```bash
   cp .env.example .env                      # si aún no existe
   make up                                   # PostgreSQL y Mailpit
   APP_HOST=0.0.0.0 cargo run                # API en :8080
   ```

   Para **crear una cuenta** hay que confirmar el correo ([ADR 0015](../docs/adr/0015-email-verification-and-no-enumeration.md)): el mensaje llega a Mailpit (<http://localhost:8025>) y su enlace lo abre la web (`make web-dev`, con `APP_BASE_URL=http://localhost:4321`) en el ordenador. Después ya se puede entrar desde el teléfono.

3. Arranca la app:

   ```bash
   EXPO_PUBLIC_API_URL=http://192.168.1.20:8080 make mobile-start
   ```

4. En el teléfono, instala **Expo Go** y escanea el QR. Expo Go solo abre un SDK: si la de Play Store no es la del SDK 58, instala la que corresponde desde <https://expo.dev/go>.

Si no llega a conectar, revisa el cortafuegos (puertos 8080 y 8081). La dirección también se puede cambiar en la pantalla Entrar, en «Servidor (avanzado)».

## Servidor

| Dónde | Valor |
|---|---|
| Por defecto | `https://147-224-231-141.sslip.io` |
| `EXPO_PUBLIC_API_URL` (al arrancar o compilar) | sustituye al anterior |
| Campo «Servidor» al entrar | sustituye a ambos y se recuerda |

HTTPS es obligatorio. Sin él solo se acepta, y solo en builds de desarrollo, `localhost`, `10.0.2.2`, `*.local` o una IP privada.

**El servidor por defecto aún no tiene certificado TLS**, así que hoy un APK de release no puede conectarse a él. Hasta que lo tenga, desarrolla contra una API local o compila con otro servidor HTTPS.

## APK

GitHub Actions ([mobile.yml](../.github/workflows/mobile.yml)) lo compila y lo deja como artefacto `speed-breaker-apk-N`. La variable de repositorio `MOBILE_API_URL` cambia el servidor. Va firmado con la clave de depuración de Expo: sirve para instalarlo a mano, no para publicarlo.

En una máquina con Android SDK y Java 17:

```bash
pnpm install
pnpm exec expo prebuild --platform android   # genera android/ (no se versiona)
cd android && ./gradlew assembleRelease
adb install app/build/outputs/apk/release/app-release.apk
```

## Comandos

| Comando | Qué hace |
|---|---|
| `pnpm start` | Metro para Expo Go |
| `pnpm check` | contrato al día, `tsc` y Biome |
| `pnpm test` | Jest + React Native Testing Library |
| `pnpm format` | Biome con `--write` |
| `pnpm gen:api` | `generated/api.d.ts` desde `web/src/lib/api/openapi.json` |
| `pnpm doctor` | `expo-doctor` |
| `node scripts/gen-brand.mjs` | contornos de Anton, iconos y arranque (necesita `magick`) |
| `make mobile-test` (raíz) | instala, `check` y `test` |

Si cambia el contrato (`make openapi`), ejecuta `pnpm gen:api`: la CI falla si no.

## Estructura

```
src/
  app/            rutas de expo-router: una línea por pantalla
  api/            sesión (tokens y refresco), cliente tipado, errores en español, servidor
  state/          sesión, workspace, QueryClient, almacén cifrado
  features/<área>/ pantallas; data.ts tiene las consultas compartidas
  ui/             el mundo «Afiche chicha»: tema, texto, controles, franjas, hojas
  lib/            dinero, fechas, tintas, claves de idempotencia
test/             pruebas
```

## Convenciones para quien siga

- **Mis áreas pendientes** son los marcadores de `features/more/screens.tsx` (Páginas, Finanzas, Tiempo, Ajustes). Crea `features/<área>/`, apunta la ruta de `src/app/…` a tu pantalla y borra el marcador. No metas pruebas ni utilidades dentro de `src/app/`: expo-router las trataría como rutas.
- **Pantalla:** envuélvela en `Screen` (`back="…"` en las de detalle). Un solo titular `<Txt variant="headline">`.
- **Datos:** `useAuth().api` con `unwrap`/`fetchAllPages`; claves que empiecen por `qk.area(ws, "<área>")`.
- **Errores:** `describeError(error, "área.acción")`; añade el ámbito en `api/errors.ts`. Nunca se muestra el texto de la API.
- **Dinero:** cadenas siempre. `formatAmount` y `checkAmount` de `lib/money.ts` (no uses `Intl.NumberFormat`: Hermes pasa la cadena a `number`). No sumes divisas distintas. Todo `POST` que mueve dinero lleva `Idempotency-Key` con `AttemptKeys`.
- **Fechas:** en la zona del workspace (`workspace.timezone`), con `lib/time.ts`.
- **Visual** ([DESIGN.md](../DESIGN.md)): Anton solo en mayúsculas para titulares, cifras y reloj; tinta fija por proyecto (`ui/ink.tsx`); estado como marca (`StateMark`); franjas solo en cifras titulares (`BandedFigure`), marca y temporizador; reglas de 1 px, sin sombras; movimiento solo horizontal.
- **Android:** objetivos de 48 dp (`TOUCH`), nombre accesible en cada control, no fijes alturas a texto que escala, y todo `Modal` con `onRequestClose` (gesto Atrás).
- **Iconos:** expórtalos uno a uno en `ui/icons.ts`.

## Capturas sin Android

`pnpm web` abre la app en el navegador (los tokens quedan solo en memoria). La API no envía cabeceras CORS: hace falta un proxy que sirva la app y reenvíe `/api` desde el mismo origen. Es una aproximación: no sustituye a un teléfono.
