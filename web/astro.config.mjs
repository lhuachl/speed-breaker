// @ts-check
import node from "@astrojs/node";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// SSR completo: Astro es el BFF de la API Rust (ADR 0014). Ninguna página se
// prerenderiza porque todas dependen de la sesión.
export default defineConfig({
	output: "server",
	adapter: node({ mode: "standalone" }),
	integrations: [react()],
	server: {
		host: process.env.HOST ?? "127.0.0.1",
		port: Number(process.env.PORT ?? 4321),
	},
	// La protección CSRF propia del BFF (src/middleware.ts) cubre también JSON;
	// la de Astro solo mira formularios y no sabe que detrás de Caddy el
	// protocolo real es https.
	security: { checkOrigin: false },
	devToolbar: { enabled: false },
	prefetch: { prefetchAll: false, defaultStrategy: "hover" },
	vite: {
		plugins: [tailwindcss()],
	},
});
