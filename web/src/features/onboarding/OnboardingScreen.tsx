import { ChevronDownIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { StateMark } from "@/components/ink/StateMark";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { settingsRoutes } from "@/features/settings/nav";
import { useUpdatePreferences, withStep } from "@/hooks/use-preferences";
import { useMe, useWorkspace } from "@/hooks/use-workspaces";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { useStepFacts } from "./hooks";
import {
	isActivated,
	isDone,
	nextStep,
	progress,
	STEPS,
	type StepFacts,
	type StepId,
} from "./steps";
import { AccountStep } from "./steps/AccountStep";
import { CurrenciesStep } from "./steps/CurrenciesStep";
import { ProjectStep } from "./steps/ProjectStep";
import { TimerStep } from "./steps/TimerStep";
import type { StepProps } from "./steps/types";
import { ZoneStep } from "./steps/ZoneStep";

/**
 * Guía de inicio de una cuenta nueva. La activación es el primer proyecto con
 * tarifa y el primer temporizador; zona y divisas lo preparan y la cuenta es
 * opcional. Cada paso hace la acción real (no es un tutorial aparte) y se
 * marca solo cuando los datos lo confirman. Se puede saltar en cualquier
 * momento y volver desde la paleta (⌘K, «Guía de inicio»).
 */
function OnboardingScreen({ ws }: { ws: string }) {
	const { workspace, notFound, error, refetch } = useWorkspace(ws);
	const me = useMe();
	const data = useStepFacts(ws);
	const updatePreferences = useUpdatePreferences(ws);
	const [open, setOpen] = useState<StepId | null>(null);
	const [touched, setTouched] = useState(false);

	const ready = workspace && me.data && data.preferences && !data.isLoading;
	const suggested = nextStep(data.facts);

	// Al cargar (y tras cada paso), se abre el siguiente pendiente.
	useEffect(() => {
		if (ready && !touched) setOpen(suggested);
	}, [ready, suggested, touched]);

	if (notFound) return <WorkspaceMissing />;
	const loadError = error ?? me.error ?? data.error;
	if (loadError) {
		return (
			<div className="p-4 sm:p-7">
				<ErrorNotice
					error={loadError}
					onRetry={() => {
						void refetch();
						void me.refetch();
						data.refetch();
					}}
				/>
			</div>
		);
	}

	const dismiss = () => {
		void updatePreferences((current) => ({
			...current,
			onboarding: { ...current.onboarding, dismissed: true },
		})).then(() => go(routes.hoy(ws)));
	};

	const { done, total } = progress(data.facts);
	const activated = isActivated(data.facts);
	const finished = suggested === null;

	return (
		<div className="grid gap-8 p-4 sm:p-7 xl:grid-cols-[minmax(0,1fr)_320px]">
			<div className="flex min-w-0 flex-col gap-7">
				<div className="flex flex-col gap-3">
					<h1 className="display text-[64px] leading-[0.9] sm:text-[96px] sm:leading-[0.82]">
						Primeros pasos
					</h1>
					<p className="max-w-[60ch] text-paper-2">
						Cinco pasos, unos tres minutos. Al terminar tendrás un proyecto con
						su tarifa y el temporizador midiendo: desde ahí, Speed-Breaker te
						dice cuánto vale cada hora.
					</p>
				</div>

				{/* Móvil y tablet: el progreso, compacto, antes de los pasos. */}
				<div className="flex max-w-[760px] flex-col gap-2 xl:hidden">
					<div className="flex items-center justify-between gap-4">
						<p className="text-sm text-paper-2">
							<span className="tabular font-semibold text-paper">
								{ready ? done : 0}/{total}
							</span>{" "}
							pasos hechos
						</p>
						<Button
							variant="ghost"
							size="sm"
							className="-mr-3"
							onClick={dismiss}
						>
							{finished ? "Ir a Hoy" : "Saltar la guía"}
						</Button>
					</div>
					<ProgressCells facts={data.facts} />
				</div>

				{finished && ready ? <Finished ws={ws} onClose={dismiss} /> : null}

				{ready ? (
					<ol className="flex max-w-[760px] flex-col border-t border-rule">
						{STEPS.map((step) => (
							<StepRow
								key={step.id}
								id={step.id}
								title={step.title}
								optional={step.optional}
								facts={data.facts}
								expanded={open === step.id}
								current={suggested === step.id}
								onToggle={() => {
									setTouched(true);
									setOpen(open === step.id ? null : step.id);
								}}
							>
								<StepBody
									id={step.id}
									props={{
										ws,
										workspace,
										me: me.data,
										completeStep: (step) =>
											void updatePreferences((current) =>
												withStep(current, step),
											),
										projects: data.projects,
										running: data.running,
										onDone: () => setTouched(false),
									}}
								/>
							</StepRow>
						))}
					</ol>
				) : (
					<div
						role="status"
						aria-label="Cargando la guía"
						className="flex max-w-[760px] flex-col gap-3"
					>
						{STEPS.map((step) => (
							<Skeleton key={step.id} className="h-14 w-full" />
						))}
					</div>
				)}
			</div>

			<aside
				aria-label="Progreso"
				className="hidden flex-col gap-4 self-start border border-rule p-[18px] xl:sticky xl:top-[88px] xl:flex"
			>
				<p className="flex items-end gap-3">
					<span
						className="display ink-bands tabular text-[96px] leading-[0.8]"
						data-testid="onboarding-progress"
					>
						{ready ? done : 0}/{total}
					</span>
					<span className="mb-1 text-sm text-paper-2">pasos hechos</span>
				</p>
				<ProgressCells facts={data.facts} />
				<p className="text-sm text-paper-2">
					{activated
						? "Ya estás midiendo: proyecto con tarifa y tiempo en marcha. Lo demás puede esperar."
						: "Lo esencial es el proyecto y el temporizador. La cuenta es opcional."}
				</p>
				<Button variant="ghost" className="-ml-4 self-start" onClick={dismiss}>
					{finished ? "Ir a Hoy" : "Saltar la guía"}
				</Button>
				<p className="text-xs text-paper-3">
					Vuelve cuando quieras desde la paleta: ⌘K, «Guía de inicio».
				</p>
			</aside>
		</div>
	);
}

/** Celdas de progreso, como la capacidad del día: una por paso, llena de tinta al hacerse. */
function ProgressCells({ facts }: { facts: StepFacts }) {
	return (
		<div className="flex gap-0.5" aria-hidden="true">
			{STEPS.map((step) => (
				<span
					key={step.id}
					className={cn(
						"h-3 flex-1",
						isDone(step.id, facts) ? "bg-ink-verde" : "bg-well",
					)}
				/>
			))}
		</div>
	);
}

function StepRow({
	id,
	title,
	optional,
	facts,
	expanded,
	current,
	onToggle,
	children,
}: {
	id: StepId;
	title: string;
	optional?: boolean;
	facts: StepFacts;
	expanded: boolean;
	current: boolean;
	onToggle: () => void;
	children: ReactNode;
}) {
	const done = isDone(id, facts);
	const skipped =
		id === "cuenta" && facts.accountSkipped && facts.accountCount === 0;
	const panelId = `step-${id}-panel`;
	const state = done
		? skipped
			? "struck"
			: "done"
		: current
			? "in_progress"
			: "pending";
	const label = done
		? skipped
			? "Saltado"
			: "Hecho"
		: current
			? "Siguiente"
			: "Pendiente";
	return (
		<li className="border-b border-rule" data-step={id} data-done={done}>
			<h2>
				<button
					type="button"
					onClick={onToggle}
					aria-expanded={expanded}
					aria-controls={panelId}
					className="flex w-full items-center gap-4 py-4 text-left hover:text-paper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-amarillo"
				>
					<StateMark state={state} label={label} />
					<span
						className={cn(
							"flex-1 text-lg font-semibold",
							done ? "text-paper-3" : "text-paper",
						)}
					>
						{title}
						{optional ? (
							<span className="ml-2 text-xs font-normal text-paper-3">
								opcional
							</span>
						) : null}
					</span>
					<ChevronDownIcon
						aria-hidden="true"
						className={cn(
							"size-4 text-paper-3 transition-transform duration-150",
							expanded && "rotate-180",
						)}
					/>
				</button>
			</h2>
			<div id={panelId} hidden={!expanded} className="pb-6 pl-[30px]">
				{expanded ? children : null}
			</div>
		</li>
	);
}

function StepBody({ id, props }: { id: StepId; props: StepProps }) {
	switch (id) {
		case "zona":
			return <ZoneStep {...props} />;
		case "divisas":
			return <CurrenciesStep {...props} />;
		case "proyecto":
			return <ProjectStep {...props} />;
		case "temporizador":
			return <TimerStep {...props} />;
		case "cuenta":
			return <AccountStep {...props} />;
	}
}

function Finished({ ws, onClose }: { ws: string; onClose: () => void }) {
	return (
		<section
			aria-labelledby="finished-title"
			className="flex max-w-[760px] flex-col gap-4 border border-ink-verde p-5 sm:p-7"
		>
			<h2
				id="finished-title"
				className="display text-[44px] leading-[0.9] sm:text-[56px]"
			>
				Ya estás midiendo
			</h2>
			<p className="max-w-[60ch] text-paper-2">
				Tu tiempo corre con tinta de proyecto. En Hoy ves las horas del día y la
				semana; en Ajustes puedes invitar a alguien o crear un workspace para un
				cliente.
			</p>
			<div className="flex flex-wrap gap-3">
				<Button size="lg" onClick={onClose}>
					Ir a Hoy
				</Button>
				<Button asChild size="lg" variant="ghost">
					<a href={settingsRoutes.action(ws, "invitaciones", "invitar")}>
						Invitar a alguien
					</a>
				</Button>
			</div>
		</section>
	);
}

export default island(OnboardingScreen);
