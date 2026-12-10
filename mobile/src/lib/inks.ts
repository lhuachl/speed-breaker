/**
 * Tintas de proyecto: cada proyecto lleva una fija en todas las vistas, la más
 * cercana a su `color` o una por hash de su id. Copiado de
 * `web/src/lib/inks.ts`; el orden y el hash deben coincidir con la web.
 */

export type InkName = "fucsia" | "cian" | "verde" | "naranja" | "amarillo";

export interface Ink {
	name: InkName;
	hex: string;
}

export const INKS: readonly Ink[] = [
	{ name: "fucsia", hex: "#ff2e93" },
	{ name: "cian", hex: "#00c2ff" },
	{ name: "verde", hex: "#00e676" },
	{ name: "naranja", hex: "#ff7a00" },
	{ name: "amarillo", hex: "#ffe600" },
];

function hashString(value: string): number {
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

function nearestInk(hex: string): Ink | null {
	const target = rgb(hex);
	if (!target) return null;
	let best: Ink | null = null;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (const ink of INKS) {
		const [r, g, b] = rgb(ink.hex) as [number, number, number];
		const distance =
			(r - target[0]) ** 2 + (g - target[1]) ** 2 + (b - target[2]) ** 2;
		if (distance < bestDistance) {
			best = ink;
			bestDistance = distance;
		}
	}
	return best;
}

export function inkFor(project: { id: string; color?: string | null }): Ink {
	const fromColor = project.color ? nearestInk(project.color) : null;
	return fromColor ?? (INKS[hashString(project.id) % INKS.length] as Ink);
}
