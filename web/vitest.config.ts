/// <reference types="vitest/config" />
import { getViteConfig } from "astro/config";

// Pruebas unitarias y de componentes (Vitest + Testing Library). Usa la
// configuración de Vite de Astro: alias `@/`, React e `import.meta.glob`.
export default getViteConfig({
	test: {
		environment: "jsdom",
		globals: true,
		setupFiles: ["./src/test/setup.ts"],
		include: ["src/**/*.test.{ts,tsx}"],
		css: false,
		restoreMocks: true,
		unstubGlobals: true,
	},
});
