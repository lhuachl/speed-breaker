import { ArrowRightIcon } from "lucide-react";
import { settingsRoutes } from "@/features/settings/nav";
import { useMe } from "@/hooks/use-workspaces";
import { useOnboardingState } from "./hooks";

/**
 * Entrada a la guía de inicio desde el estado vacío de Hoy. Desaparece si el
 * usuario la cerró o la terminó (se guarda por usuario en este navegador).
 */
export function OnboardingLink({ ws }: { ws: string }) {
	const me = useMe();
	const { state, loaded } = useOnboardingState(me.data?.id);
	if (!loaded || state.dismissed) return null;
	return (
		<p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-rule pt-4 text-sm text-paper-3">
			¿Prefieres ir paso a paso, con zona horaria y divisas?
			<a
				href={settingsRoutes.onboarding(ws)}
				className="inline-flex items-center gap-1 font-semibold text-ink-amarillo underline underline-offset-4"
			>
				Abrir la guía de inicio
				<ArrowRightIcon aria-hidden="true" className="size-3.5" />
			</a>
		</p>
	);
}
