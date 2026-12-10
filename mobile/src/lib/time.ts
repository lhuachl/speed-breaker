/**
 * Fechas y duraciones. Los días se cortan en la zona IANA del workspace
 * (ADR 0012), nunca en la del teléfono. Copiado de `web/src/lib/time.ts` y
 * `features/time/zoned.ts`, con `hora % 24` por si Hermes ignora `hourCycle`.
 */

const pad = (n: number) => String(n).padStart(2, "0");

function wallClock(instant: number, timeZone: string) {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		hourCycle: "h23",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	}).formatToParts(new Date(instant));
	const get = (type: string) =>
		Number(parts.find((p) => p.type === type)?.value ?? 0);
	return {
		y: get("year"),
		m: get("month"),
		d: get("day"),
		h: get("hour") % 24,
		min: get("minute"),
		s: get("second"),
	};
}

function offsetAt(instant: number, timeZone: string): number {
	const w = wallClock(instant, timeZone);
	const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s);
	return asUtc - Math.floor(instant / 1000) * 1000;
}

/** Día local `YYYY-MM-DD` de un instante en una zona IANA. */
export function localDate(instant: Date, timeZone: string): string {
	const w = wallClock(instant.getTime(), timeZone);
	return `${w.y}-${pad(w.m)}-${pad(w.d)}`;
}

function parseDay(day: string): { y: number; m: number; d: number } {
	const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
	return { y, m, d };
}

/** Suma días a un `YYYY-MM-DD` (aritmética de calendario, sin zonas). */
export function addDays(day: string, days: number): string {
	const { y, m, d } = parseDay(day);
	return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Instante de `day` a las `time` (hh:mm) en `timeZone`. Una hora que no existe
 * por un adelanto de reloj cae en la siguiente válida.
 */
export function zonedInstant(
	day: string,
	time: string,
	timeZone: string,
): Date {
	const { y, m, d } = parseDay(day);
	const [h = 0, min = 0] = time.split(":").map(Number);
	const guess = Date.UTC(y, m - 1, d, h, min);
	let instant = guess - offsetAt(guess, timeZone);
	// Segunda pasada por si el desfase cambia ese día (horario de verano).
	instant = guess - offsetAt(instant, timeZone);
	return new Date(instant);
}

export function startOfLocalDay(day: string, timeZone: string): Date {
	return zonedInstant(day, "00:00", timeZone);
}

/** `"HH:MM"` en la zona del workspace. */
export function clockTime(instant: Date, timeZone: string): string {
	const w = wallClock(instant.getTime(), timeZone);
	return `${pad(w.h)}:${pad(w.min)}`;
}

/** Entrada manual: si el fin no es posterior al inicio, acaba al día siguiente. */
export function intervalFrom(
	day: string,
	start: string,
	end: string,
	timeZone: string,
): { startedAt: Date; stoppedAt: Date; nextDay: boolean } {
	const nextDay = end <= start;
	return {
		startedAt: zonedInstant(day, start, timeZone),
		stoppedAt: zonedInstant(nextDay ? addDays(day, 1) : day, end, timeZone),
		nextDay,
	};
}

/**
 * Segundos de una entrada en marcha que caen dentro de `day`. El resumen de la
 * API solo cuenta entradas cerradas; la app añade la parte de hoy.
 */
export function runningSecondsWithin(
	startedAt: string,
	day: string,
	timeZone: string,
	now: Date,
): number {
	const dayStart = startOfLocalDay(day, timeZone).getTime();
	const dayEnd = startOfLocalDay(addDays(day, 1), timeZone).getTime();
	const start = Math.max(new Date(startedAt).getTime(), dayStart);
	const end = Math.min(now.getTime(), dayEnd);
	return Math.max(0, Math.floor((end - start) / 1000));
}

/** `6432` → `"01:47:12"`. */
export function formatClock(totalSeconds: number): string {
	const s = Math.max(0, Math.floor(totalSeconds));
	return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** `20520` → `"5:42"`. */
export function formatHoursMinutes(totalSeconds: number): string {
	const minutes = Math.max(0, Math.floor(totalSeconds / 60));
	return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;
}

const MONTHS = [
	"enero",
	"febrero",
	"marzo",
	"abril",
	"mayo",
	"junio",
	"julio",
	"agosto",
	"septiembre",
	"octubre",
	"noviembre",
	"diciembre",
];
const WEEKDAYS = [
	"Domingo",
	"Lunes",
	"Martes",
	"Miércoles",
	"Jueves",
	"Viernes",
	"Sábado",
];

/** «Viernes 4 de diciembre» para un `YYYY-MM-DD`. */
export function formatLongDay(day: string): string {
	const { y, m, d } = parseDay(day);
	const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	return `${WEEKDAYS[weekday]} ${d} de ${MONTHS[m - 1]}`;
}

const short = (month: number) =>
	(MONTHS[month - 1] ?? "").slice(0, month === 9 ? 4 : 3);

/** Fecha corta relativa a hoy: «Hoy», «Mañana», «Ayer», «12 nov». */
export function formatDue(due: string, today: string): string {
	if (due === today) return "Hoy";
	if (due === addDays(today, 1)) return "Mañana";
	if (due === addDays(today, -1)) return "Ayer";
	const { y, m, d } = parseDay(due);
	const year = y === parseDay(today).y ? "" : ` ${y}`;
	return `${d} ${short(m)}${year}`;
}

/** Zona IANA del teléfono, o `UTC` si no se puede saber. */
export function deviceTimeZone(): string {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	} catch {
		return "UTC";
	}
}

/** `2700` → "45 min"; `3600` → "1 h"; `5400` → "1 h 30 min". */
export function formatDuration(totalSeconds: number): string {
	const minutes = Math.max(0, Math.floor(totalSeconds / 60));
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	if (h === 0) return `${m} min`;
	return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
