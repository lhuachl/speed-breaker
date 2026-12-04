/**
 * Horas de reloj en la zona del workspace. Las entradas viajan como instantes
 * (RFC 3339); el formulario las escribe y las lee como «día + hh:mm» locales
 * del workspace (ADR 0012), nunca en la zona del navegador.
 */
import { addDays, localDate } from "@/lib/time";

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
		h: get("hour"),
		min: get("minute"),
		s: get("second"),
	};
}

function offsetAt(instant: number, timeZone: string): number {
	const w = wallClock(instant, timeZone);
	const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s);
	return asUtc - Math.floor(instant / 1000) * 1000;
}

/** `"HH:MM"` válido de 00:00 a 23:59. */
export function isClock(value: string): boolean {
	return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/**
 * Instante de `day` a las `time` (hh:mm) en `timeZone`. Una hora que no
 * existe por un adelanto de reloj cae en la siguiente válida.
 */
export function zonedInstant(
	day: string,
	time: string,
	timeZone: string,
): Date {
	const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
	const [h = 0, min = 0] = time.split(":").map(Number);
	const guess = Date.UTC(y, m - 1, d, h, min);
	let instant = guess - offsetAt(guess, timeZone);
	instant = guess - offsetAt(instant, timeZone);
	return new Date(instant);
}

/** Día y hora local (`{ day: "2026-12-04", time: "09:30" }`) de un instante. */
export function zonedParts(
	instant: Date | string,
	timeZone: string,
): { day: string; time: string } {
	const date = typeof instant === "string" ? new Date(instant) : instant;
	const w = wallClock(date.getTime(), timeZone);
	return {
		day: `${w.y}-${pad(w.m)}-${pad(w.d)}`,
		time: `${pad(w.h)}:${pad(w.min)}`,
	};
}

/** Día local del workspace de un instante. */
export function dayOf(instant: string, timeZone: string): string {
	return localDate(new Date(instant), timeZone);
}

export interface Interval {
	startedAt: Date;
	stoppedAt: Date;
	/** `true` si el fin cae al día siguiente (fin ≤ inicio en el reloj). */
	nextDay: boolean;
}

/**
 * Intervalo de una entrada manual a partir de día, inicio y fin locales. Si
 * el fin no es posterior al inicio, se entiende que termina al día siguiente
 * (una sesión que cruza la medianoche).
 */
export function intervalFrom(
	day: string,
	start: string,
	end: string,
	timeZone: string,
): Interval {
	const nextDay = end <= start;
	return {
		startedAt: zonedInstant(day, start, timeZone),
		stoppedAt: zonedInstant(nextDay ? addDays(day, 1) : day, end, timeZone),
		nextDay,
	};
}

/** «09:30» de un instante en la zona del workspace. */
export function formatClockTime(instant: string, timeZone: string): string {
	return zonedParts(instant, timeZone).time;
}
