import { QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType, ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getQueryClient } from "@/lib/query";

/**
 * Proveedores comunes de cada isla React. Todas comparten el mismo
 * `QueryClient` del navegador (ver `lib/query.ts`), aunque sean raíces
 * distintas: el riel, la barra superior y la pantalla ven la misma caché.
 */
export function Providers({ children }: { children: ReactNode }) {
	return (
		<QueryClientProvider client={getQueryClient()}>
			<TooltipProvider delayDuration={300}>{children}</TooltipProvider>
		</QueryClientProvider>
	);
}

/**
 * Convierte un componente en isla lista para Astro:
 * `export default island(HoyScreen)` y en la página `<HoyIsland client:load ws={ws} />`.
 */
export function island<P extends object>(Component: ComponentType<P>) {
	function Island(props: P) {
		return (
			<Providers>
				<Component {...props} />
			</Providers>
		);
	}
	Island.displayName = `Island(${Component.displayName ?? Component.name ?? "Component"})`;
	return Island;
}
