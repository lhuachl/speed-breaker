import { OnboardingLink } from "@/features/onboarding/OnboardingLink";
import { CreateProjectForm } from "@/features/projects/components/CreateProjectForm";

/**
 * Hoy de una cuenta nueva: sin proyectos no hay nada que medir, así que la
 * pantalla enseña el primer paso en lugar de decir «no hay nada».
 */
export function FirstProject({ ws }: { ws: string }) {
	return (
		<section
			aria-labelledby="first-project-title"
			className="border border-ink-amarillo p-5 sm:p-7"
		>
			<h2
				id="first-project-title"
				className="display text-[44px] leading-[0.9] sm:text-[56px]"
			>
				Tu primer proyecto
			</h2>
			<p className="mt-3 max-w-[60ch] text-paper-2">
				Un proyecto por cliente o encargo. Con su tarifa, cada hora que
				registres tiene valor y Speed-Breaker te dirá cuánto te rinde de verdad.
				Después, arranca el temporizador: siempre está a un gesto.
			</p>
			<div className="mt-6 max-w-md">
				<CreateProjectForm ws={ws} submitLabel="Crear y empezar" />
			</div>
			<OnboardingLink ws={ws} />
		</section>
	);
}
