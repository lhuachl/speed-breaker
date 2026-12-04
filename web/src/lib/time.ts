/**
 * Fechas y duraciones. Los días se cortan en la zona IANA del workspace
 * (ADR 0012), nunca en la del navegador: «hoy» es el día local del workspace.
 */

/** Día local `YYYY-MM-DD` de un instante en una zona IANA. */
export function localDate(instant: Date, timeZone: string): string {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(instant);
	const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
	return `${get("year")}-${get("month")}-${get("day")}`;
}

export function todayIn(timeZone: string, now: Date = new Date()): string {
	return localDate(now, timeZone);
}

function parseDay(day: string): { y: number; m: number; d: number } {
	const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
	return { y, m, d };
}

/** Suma días a un `YYYY-MM-DD` (aritmética de calendario, sin zonas). */
export function addDays(day: string, days: number): string {
	const { y, m, d } = parseDay(day);
	const date = new Date(Date.UTC(y, m - 1, d + days));
	return date.toISOString().slice(0, 10);
}

/** Día de la semana ISO (1 = lunes … 7 = domingo) de un `YYYY-MM-DD`. */
export function isoWeekday(day: string): number {
	const { y, m, d } = parseDay(day);
	const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	return weekday === 0 ? 7 : weekday;
}

/** Lunes a domingo de la semana que contiene `day`. */
export function weekOf(day: string): {
	from: string;
	to: string;
	days: string[];
} {
	const from = addDays(day, 1 - isoWeekday(day));
	const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
	return { from, to: days[6] ?? from, days };
}

/** Desfase en ms de `timeZone` respecto a UTC en un instante. */
function offsetMs(instant: number, timeZone: string): number {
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
	const asUtc = Date.UTC(
		get("year"),
		get("month") - 1,
		get("day"),
		get("hour"),
		get("minute"),
		get("second"),
	);
	return asUtc - Math.floor(instant / 1000) * 1000;
}

/** Instante de la medianoche local de `day` en `timeZone`. */
export function startOfLocalDay(day: string, timeZone: string): Date {
	const { y, m, d } = parseDay(day);
	const guess = Date.UTC(y, m - 1, d);
	let instant = guess - offsetMs(guess, timeZone);
	// Segunda pasada por si el desfase cambia ese día (horario de verano).
	instant = guess - offsetMs(instant, timeZone);
	return new Date(instant);
}

/**
 * Segundos de una entrada en marcha que caen dentro de `day` (zona del
 * workspace). El resumen de horas de la API solo cuenta entradas cerradas; la
 * UI añade la parte de hoy del temporizador para que la cifra corra en vivo.
 */
export function runningSecondsWithin(
	startedAt: string,
	day: string,
	timeZone: string,
	now: Date = new Date(),
): number {
	const dayStart = startOfLocalDay(day, timeZone).getTime();
	const dayEnd = startOfLocalDay(addDays(day, 1), timeZone).getTime();
	const start = Math.max(new Date(startedAt).getTime(), dayStart);
	const end = Math.min(now.getTime(), dayEnd);
	return Math.max(0, Math.floor((end - start) / 1000));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `6432` → `"01:47:12"` (cronómetro del temporizador). */
export function formatClock(totalSeconds: number): string {
	const s = Math.max(0, Math.floor(totalSeconds));
	return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** `20520` → `"5:42"` (horas titulares y tiempo por fila). */
export function formatHoursMinutes(totalSeconds: number): string {
	const minutes = Math.max(0, Math.floor(totalSeconds / 60));
	return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;
}

/** `20520` → `"5 h 42 min"`; `2700` → `"45 min"`; `0` → `"0 min"`. */
export function formatDurationWords(totalSeconds: number): string {
	const minutes = Math.max(0, Math.floor(totalSeconds / 60));
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	if (h === 0) return `${m} min`;
	if (m === 0) return `${h} h`;
	return `${h} h ${m} min`;
}

/** «Jueves 4 de diciembre» en la zona del workspace. */
export function formatLongDate(instant: Date, timeZone: string): string {
	const text = new Intl.DateTimeFormat("es-ES", {
		timeZone,
		weekday: "long",
		day: "numeric",
		month: "long",
	}).format(instant);
	const clean = text.replace(",", "");
	return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** Vencimiento corto relativo a hoy: «Hoy», «Mañana», «Ayer», «Vie 5», «12 nov». */
export function formatDue(due: string, today: string): string {
	if (due === today) return "Hoy";
	if (due === addDays(today, 1)) return "Mañana";
	if (due === addDays(today, -1)) return "Ayer";
	const { y, m, d } = parseDay(due);
	const date = new Date(Date.UTC(y, m - 1, d));
	const sameWeek =
		weekOf(today).days.includes(due) || weekOf(addDays(today, 7)).from === due;
	const fmt = new Intl.DateTimeFormat("es-ES", {
		timeZone: "UTC",
		...(sameWeek
			? { weekday: "short", day: "numeric" }
			: { day: "numeric", month: "short" }),
	});
	const text = fmt.format(date).replace(",", "").replace(".", "");
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Zonas IANA que conoce el navegador, para los selectores de zona horaria. */
export function supportedTimeZones(): string[] {
	const intl = Intl as unknown as {
		supportedValuesOf?: (key: string) => string[];
	};
	const zones = intl.supportedValuesOf?.("timeZone") ?? [];
	return zones.includes("UTC") ? zones : ["UTC", ...zones];
}

/** Zona IANA del navegador, o `UTC` si no se puede saber. */
export function browserTimeZone(): string {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	} catch {
		return "UTC";
	}
}
