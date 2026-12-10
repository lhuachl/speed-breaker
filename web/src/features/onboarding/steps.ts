/**
 * Pasos de la guía de inicio. La activación es «primer proyecto con tarifa y
 * primer temporizador» (PRODUCT.md: productividad primero); zona y divisas lo
 * preparan, y la cuenta es opcional.
 */
export type StepId =
	| "zona"
	| "divisas"
	| "proyecto"
	| "temporizador"
	| "cuenta";

export interface StepFacts {
	zoneConfirmed: boolean;
	currencyCount: number;
	/** Quien no puede elegir las divisas del workspace las dio por vistas. */
	currenciesConfirmed: boolean;
	projectCount: number;
	/** Hay un temporizador en marcha o alguna entrada de tiempo. */
	hasTime: boolean;
	accountCount: number;
	accountSkipped: boolean;
}

export interface StepDef {
	id: StepId;
	title: string;
	optional?: boolean;
}

export const STEPS: readonly StepDef[] = [
	{ id: "zona", title: "Confirma tu zona horaria" },
	{ id: "divisas", title: "Elige tus divisas" },
	{ id: "proyecto", title: "Crea tu primer proyecto" },
	{ id: "temporizador", title: "Arranca el temporizador" },
	{ id: "cuenta", title: "Abre una cuenta", optional: true },
];

export function isDone(id: StepId, facts: StepFacts): boolean {
	switch (id) {
		case "zona":
			return facts.zoneConfirmed;
		case "divisas":
			// Un proyecto con tarifa o una cuenta ya implican una divisa elegida.
			return facts.currencyCount > 0 || facts.currenciesConfirmed;
		case "proyecto":
			return facts.projectCount > 0;
		case "temporizador":
			return facts.hasTime;
		case "cuenta":
			return facts.accountCount > 0 || facts.accountSkipped;
	}
}

/** Primer paso sin hacer, en orden; `null` si está todo. */
export function nextStep(facts: StepFacts): StepId | null {
	return STEPS.find((step) => !isDone(step.id, facts))?.id ?? null;
}

/** Pasos hechos y total, contando el opcional solo si se hizo o se saltó. */
export function progress(facts: StepFacts): { done: number; total: number } {
	const done = STEPS.filter((step) => isDone(step.id, facts)).length;
	return { done, total: STEPS.length };
}

/** La activación: hay proyecto y ya corrió el tiempo. */
export function isActivated(facts: StepFacts): boolean {
	return isDone("proyecto", facts) && isDone("temporizador", facts);
}
