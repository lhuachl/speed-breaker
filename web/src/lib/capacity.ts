/**
 * Capacidad del día: ajuste personal (no del workspace) guardado en este
 * navegador mientras la API no tenga dónde guardarlo. Por defecto, 8 h.
 */
export const DEFAULT_CAPACITY_HOURS = 8;
export const MIN_CAPACITY_HOURS = 1;
export const MAX_CAPACITY_HOURS = 16;

const key = (userId: string) => `sb.capacity.${userId}`;

export function readCapacity(userId: string | undefined): number {
	if (!userId) return DEFAULT_CAPACITY_HOURS;
	try {
		const raw = window.localStorage.getItem(key(userId));
		const value = raw === null ? Number.NaN : Number(raw);
		if (
			Number.isFinite(value) &&
			value >= MIN_CAPACITY_HOURS &&
			value <= MAX_CAPACITY_HOURS
		) {
			return value;
		}
	} catch {
		// Almacenamiento bloqueado (modo privado): se usa el valor por defecto.
	}
	return DEFAULT_CAPACITY_HOURS;
}

export function writeCapacity(userId: string, hours: number): void {
	try {
		window.localStorage.setItem(key(userId), String(hours));
	} catch {
		// Sin almacenamiento, el ajuste dura lo que dure la página.
	}
}

export interface CapacitySlice {
	/** Proyecto (o `null` para tiempo sin proyecto). */
	projectId: string | null;
	seconds: number;
}

/** Relleno de una celda de una hora: tramos por proyecto, en fracción de la hora. */
export interface CapacityCell {
	parts: { projectId: string | null; fraction: number }[];
}

/**
 * Reparte las horas del día en celdas de una hora, en orden, como una cinta:
 * cada proyecto ocupa la parte de la celda que le toca. Las horas por encima
 * de la capacidad se devuelven aparte (`overflowSeconds`).
 */
export function capacityCells(
	slices: CapacitySlice[],
	capacityHours: number,
): { cells: CapacityCell[]; overflowSeconds: number } {
	const cells: CapacityCell[] = Array.from({ length: capacityHours }, () => ({
		parts: [],
	}));
	let cell = 0;
	let room = 3600;
	let overflowSeconds = 0;
	for (const slice of slices) {
		let left = slice.seconds;
		while (left > 0) {
			const current = cells[cell];
			if (!current) {
				overflowSeconds += left;
				break;
			}
			const take = Math.min(left, room);
			current.parts.push({ projectId: slice.projectId, fraction: take / 3600 });
			left -= take;
			room -= take;
			if (room === 0) {
				cell += 1;
				room = 3600;
			}
		}
	}
	return { cells, overflowSeconds };
}
