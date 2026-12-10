# ADR 0017: App Android con Expo que habla directamente con la API

Estado: aceptado

## Contexto
El freelancer trabaja y gasta lejos del escritorio: quiere ver sus horas de hoy, arrancar el temporizador y anotar un gasto desde el teléfono. La web ya existe (ADR 0014), pero detrás de un BFF con cookies que una app nativa no necesita. El usuario eligió Expo / React Native, solo para Android.

## Decisión
- **`mobile/`**: Expo SDK 58, TypeScript estricto, expo-router y pnpm, independiente de `web/`. Los proyectos nativos no se versionan (`expo prebuild` los genera).
- **Sin BFF.** La app llama a `/api/v1` con `Authorization: Bearer`. Un BFF protege los tokens de un navegador; en el teléfono los protege el almacén cifrado (`expo-secure-store`) y no se escriben en ningún otro sitio ni en los logs.
- **Un solo refresco en vuelo.** Reutilizar un refresh token ya rotado revoca la familia (ADR 0006): las peticiones con 401 comparten el refresco, el par nuevo se guarda antes de usarlo, un fallo de red o 5xx conserva la sesión y solo un 401 la borra. Cerrar sesión revoca en el servidor y borra el teléfono.
- **Contrato compartido.** Los tipos salen del mismo `openapi.json` que la web (`openapi-typescript` + `openapi-fetch` + TanStack Query), con comprobación de desfase en CI.
- **Módulos copiados, no importados.** Tintas, fechas y catálogo de errores se copian de `web/src/lib` y se recortan: importar entre proyectos exige configurar Metro, Jest y TypeScript fuera de la raíz. El formato de dinero es distinto a propósito: `Intl.NumberFormat` de Hermes convierte la cadena a `number`, así que se formatea sobre la cadena.
- **Servidor:** HTTPS obligatorio; HTTP solo en desarrollo y contra la red local. `EXPO_PUBLIC_API_URL` y un campo avanzado al entrar lo cambian.
- **Navegación:** barra inferior Material con Hoy, Proyectos, Capturar, Páginas y Más (Finanzas, Tiempo y Ajustes viven tras Más: cinco destinos es el máximo y se usan menos), la franja del temporizador encima y el cambio de workspace en la barra superior. No hay FAB: la acción principal ya es el temporizador.
- **Mismo mundo visual** que la web ([DESIGN.md](../../DESIGN.md)), con Anton y Archivo empaquetadas. Las cifras en franjas se dibujan con los contornos de Anton (`react-native-svg`).
- **CI:** [mobile.yml](../../.github/workflows/mobile.yml) comprueba tipos, lint y pruebas y compila un APK de release con la firma de depuración. No necesita secretos.

## Consecuencias
- El APK de CI no es publicable: para una tienda hará falta una clave de firma propia (secreto) y un AAB.
- El servidor por defecto no tiene todavía certificado TLS: hasta que lo tenga, el APK de release no conecta con él.
- **No hay notificación persistente del temporizador.** `expo-notifications` no ofrece cronómetro en la notificación y mantenerla viva pide un servicio en primer plano (módulo nativo y build de desarrollo, no Expo Go). La franja se calcula desde `started_at`, así que es correcta al volver del segundo plano.
- El gesto Atrás predictivo queda desactivado (valor por defecto de la plantilla); el gesto y el botón Atrás funcionan.
- No hay modo sin conexión: la app necesita red.
- Cambios del contrato obligan a regenerar los tipos de dos clientes (`pnpm gen:api` en `web/` y `mobile/`).
- Aceptar invitaciones y verificar el email siguen pasando por los enlaces web.
