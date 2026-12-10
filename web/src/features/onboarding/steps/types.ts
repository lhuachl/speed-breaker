import type { OnboardingStep } from "@/hooks/use-preferences";
import type { Project } from "@/hooks/use-projects";
import type { TimeEntry } from "@/hooks/use-timer";
import type { User, Workspace } from "@/hooks/use-workspaces";

export interface StepProps {
	ws: string;
	workspace: Workspace;
	me: User;
	/** Guarda en las preferencias que el usuario dio un paso por hecho. */
	completeStep: (step: OnboardingStep) => void;
	projects: Project[];
	running: TimeEntry | null;
	/** El paso terminó: la guía abre el siguiente pendiente. */
	onDone: () => void;
}

/** Divisas de trabajo de este workspace, en orden, con las de las tarifas existentes. */
export function workingCurrencies(
	props: Pick<StepProps, "workspace" | "projects">,
): string[] {
	const codes = [...props.workspace.working_currencies];
	for (const project of props.projects) {
		const code = project.hourly_rate?.currency;
		if (code && !codes.includes(code)) codes.push(code);
	}
	return codes;
}

const names = (() => {
	try {
		return new Intl.DisplayNames(["es"], { type: "currency" });
	} catch {
		return null;
	}
})();

/** Nombre de una divisa en español si es ISO («dólar estadounidense»); si no, el de la API. */
export function currencyName(code: string, fallback: string): string {
	if (!/^[A-Z]{3}$/.test(code)) return fallback;
	try {
		const name = names?.of(code);
		if (!name || name === code) return fallback;
		return name.charAt(0).toUpperCase() + name.slice(1);
	} catch {
		return fallback;
	}
}
