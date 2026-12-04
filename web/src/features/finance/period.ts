/**
 * Ventanas de días locales del workspace para los informes. Son fechas de
 * calendario (`YYYY-MM-DD`); la API las corta en la zona del workspace.
 */

export interface MonthWindow {
	/** `YYYY-MM` */
	key: string;
	/** Primer día del mes. */
	from: string;
	/** Último día del mes, o hoy en el mes en curso (incluido entero). */
	to: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

function lastDayOfMonth(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Los últimos `count` meses hasta el de `today`, del más antiguo al actual. */
export function lastMonths(today: string, count = 12): MonthWindow[] {
	const [y = 1970, m = 1] = today.split("-").map(Number);
	const months: MonthWindow[] = [];
	for (let back = count - 1; back >= 0; back--) {
		const index = y * 12 + (m - 1) - back;
		const year = Math.floor(index / 12);
		const month = (index % 12) + 1;
		const key = `${year}-${pad(month)}`;
		const end =
			back === 0 ? today : `${key}-${pad(lastDayOfMonth(year, month))}`;
		months.push({ key, from: `${key}-01`, to: end });
	}
	return months;
}

/** `"2026-03"` → `"mar"`; con `withYear`, `"mar 2026"`. */
export function monthLabel(key: string, withYear = false): string {
	const [y = 1970, m = 1] = key.split("-").map(Number);
	const text = new Intl.DateTimeFormat("es-ES", {
		timeZone: "UTC",
		month: "short",
		...(withYear ? { year: "numeric" } : {}),
	}).format(new Date(Date.UTC(y, m - 1, 1)));
	return text.replace(".", "");
}

/** Día local de un instante de la API, en corto: «4 dic 2026». */
export function shortDate(instant: string, timeZone: string): string {
	return new Intl.DateTimeFormat("es-ES", {
		timeZone,
		day: "numeric",
		month: "short",
		year: "numeric",
	})
		.format(new Date(instant))
		.replace(".", "");
}

/**
 * Periodo `[inicio, fin)` de un presupuesto en días locales: el fin es la
 * medianoche siguiente al último día, así que se muestra el día anterior.
 */
export function periodRange(
	start: string,
	end: string,
	timeZone: string,
): string {
	const last = new Date(new Date(end).getTime() - 1);
	const fmt = new Intl.DateTimeFormat("es-ES", {
		timeZone,
		day: "numeric",
		month: "short",
	});
	return `${fmt.format(new Date(start)).replace(".", "")} – ${fmt.format(last).replace(".", "")}`;
}
