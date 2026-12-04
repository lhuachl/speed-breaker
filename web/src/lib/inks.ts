/**
 * Tintas de proyecto. Cada proyecto recibe una tinta fija en todas las vistas
 * (contrato de dirección): la más cercana a su `color` si lo tiene, o una
 * elegida por hash de su id. Así un proyecto nunca cambia de tinta entre
 * pantallas ni entre sesiones, y la paleta nunca sale de las cinco tintas.
 */

export type InkName = "fucsia" | "cian" | "verde" | "naranja" | "amarillo";

export interface Ink {
	name: InkName;
	/** Nombre para lectores de pantalla y leyendas. */
	label: string;
	hex: string;
	/** Variable CSS (`var(--ink-fucsia)`). */
	cssVar: string;
}

/** Orden estable: el hash indexa esta lista, así que no se reordena nunca. */
export const INKS: readonly Ink[] = [
	{
		name: "fucsia",
		label: "fucsia",
		hex: "#ff2e93",
		cssVar: "var(--ink-fucsia)",
	},
	{ name: "cian", label: "cian", hex: "#00c2ff", cssVar: "var(--ink-cian)" },
	{ name: "verde", label: "verde", hex: "#00e676", cssVar: "var(--ink-verde)" },
	{
		name: "naranja",
		label: "naranja",
		hex: "#ff7a00",
		cssVar: "var(--ink-naranja)",
	},
	{
		name: "amarillo",
		label: "amarillo",
		hex: "#ffe600",
		cssVar: "var(--ink-amarillo)",
	},
] as const;

/** Texto sobre cualquier tinta: negro tinta (contraste ≥5,6:1 con todas). */
export const ON_INK = "var(--ground)";

/** FNV-1a de 32 bits: estable, rápido y sin dependencias. */
export function hashString(value: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < value.length; i++) {
		hash ^= value.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

function rgb(hex: string): [number, number, number] | null {
	const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	if (!match?.[1]) return null;
	const n = Number.parseInt(match[1], 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Tinta más cercana a un color `#rrggbb` (distancia euclídea en RGB). */
export function nearestInk(hex: string): Ink | null {
	const target = rgb(hex);
	if (!target) return null;
	let best: Ink | null = null;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (const ink of INKS) {
		const candidate = rgb(ink.hex);
		if (!candidate) continue;
		const distance =
			(candidate[0] - target[0]) ** 2 +
			(candidate[1] - target[1]) ** 2 +
			(candidate[2] - target[2]) ** 2;
		if (distance < bestDistance) {
			best = ink;
			bestDistance = distance;
		}
	}
	return best;
}

export interface InkSource {
	id: string;
	color?: string | null;
}

/** Tinta fija de un proyecto. */
export function inkFor(project: InkSource): Ink {
	const fromColor = project.color ? nearestInk(project.color) : null;
	if (fromColor) return fromColor;
	return INKS[hashString(project.id) % INKS.length] ?? (INKS[0] as Ink);
}

/** Tinta por nombre, para guardar en `color` al crear un proyecto. */
export function inkByName(name: InkName): Ink {
	return INKS.find((ink) => ink.name === name) ?? (INKS[0] as Ink);
}

/** Gris para el tiempo sin proyecto (no es una tinta). */
export const NO_PROJECT_FILL = "var(--paper-4)";
