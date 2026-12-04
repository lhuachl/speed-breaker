import type { Schema } from "@/lib/api/client";

export type ProjectStatus = Schema<"ProjectStatus">;
export type TaskStatus = Schema<"TaskStatus">;
export type TaskPriority = Schema<"TaskPriority">;

export const PROJECT_STATUSES: readonly ProjectStatus[] = [
	"active",
	"on_hold",
	"completed",
	"archived",
];

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
	active: "Activo",
	on_hold: "En pausa",
	completed: "Terminado",
	archived: "Archivado",
};

/** Plural para los filtros de la lista. */
export const PROJECT_STATUS_PLURAL: Record<ProjectStatus, string> = {
	active: "Activos",
	on_hold: "En pausa",
	completed: "Terminados",
	archived: "Archivados",
};

export const TASK_STATUSES: readonly TaskStatus[] = [
	"todo",
	"in_progress",
	"done",
	"cancelled",
];

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
	todo: "Pendiente",
	in_progress: "En curso",
	done: "Hecha",
	cancelled: "Cancelada",
};

export const TASK_PRIORITIES: readonly TaskPriority[] = [
	"urgent",
	"high",
	"medium",
	"low",
];

export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = {
	low: "Baja",
	medium: "Media",
	high: "Alta",
	urgent: "Urgente",
};

/** Clase de color del texto de una prioridad: solo las altas piden atención. */
export const TASK_PRIORITY_TONE: Record<TaskPriority, string> = {
	low: "text-paper-4",
	medium: "text-paper-3",
	high: "text-ink-naranja",
	urgent: "text-ink-fucsia",
};

/** `"45,50"` o `"45.50"` → `"45.50"`; `null` si no es un importe positivo válido. */
export function normalizeAmount(text: string): string | null {
	const value = text.trim();
	if (!/^\d{1,12}([.,]\d{1,8})?$/.test(value)) return null;
	return value.replace(",", ".");
}
