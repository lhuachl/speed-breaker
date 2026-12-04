import { qk } from "@/lib/query";

/**
 * Claves propias de Proyectos. Las de proyectos cuelgan de `"projects"`, las
 * de tareas de `"tasks"` (como `useUpdateTask`), así cada mutación invalida
 * su área sin conocer los detalles.
 */
export const projectKeys = {
	/** Lista paginada por cursor (pantalla Proyectos). */
	pages: (ws: string, filter: Record<string, unknown>) =>
		[...qk.area(ws, "projects"), "pages", filter] as const,
	detail: qk.project,
	/** Todas las tareas de un proyecto, de cualquier nivel. */
	allTasks: (ws: string, projectId: string) =>
		qk.tasks(ws, projectId, { all: true }),
	members: (ws: string) => [...qk.area(ws, "members"), "list"] as const,
	/** Todas las transacciones vinculadas (Hoy pide solo las 6 primeras). */
	linked: (ws: string, projectId: string) =>
		[...qk.projectTransactions(ws, projectId), "all"] as const,
	transactionPicker: (ws: string, filter: Record<string, unknown>) =>
		[...qk.area(ws, "finance"), "transactions", "picker", filter] as const,
	backlinks: (ws: string, projectId: string) =>
		[...qk.area(ws, "pages"), "backlinks", "project", projectId] as const,
	attachedPages: (ws: string, projectId: string) =>
		[...qk.area(ws, "pages"), "attached", "project", projectId] as const,
};
