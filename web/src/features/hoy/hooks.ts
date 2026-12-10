import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { Project } from "@/hooks/use-projects";
import type { Task } from "@/hooks/use-tasks";
import { api, fetchAllPages, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";

/** Resumen de horas de la API (solo entradas cerradas) entre dos días locales. */
export function useTimeSummary(
	ws: string,
	from: string | null,
	to: string | null,
) {
	return useQuery({
		queryKey: qk.timeSummary(ws, from ?? "", to ?? ""),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/time/summary", {
					params: {
						path: { workspace_id: ws },
						query: { from: from ?? "", to: to ?? "" },
					},
				}),
			),
		enabled: Boolean(from && to),
	});
}

/** Entradas propias de un día local, para el tiempo corrido de cada tarea. */
export function useDayEntries(ws: string, day: string | null) {
	return useQuery({
		queryKey: qk.timeEntries(ws, { from: day, to: day }),
		queryFn: () =>
			fetchAllPages(
				(cursor) =>
					unwrap(
						api.GET("/workspaces/{workspace_id}/time/entries", {
							params: {
								path: { workspace_id: ws },
								query: {
									from: day ?? "",
									to: day ?? "",
									limit: 100,
									...(cursor ? { cursor } : {}),
								},
							},
						}),
					),
				5,
			),
		enabled: Boolean(day),
	});
}

export interface TodayTask extends Task {
	project: Project;
	/** `true` si vence antes de hoy y no está hecha. */
	overdue: boolean;
}

const RANK: Record<string, number> = {
	in_progress: 0,
	todo: 1,
	done: 2,
	cancelled: 3,
};

/**
 * Tareas de hoy en todos los proyectos activos, en una sola consulta: la
 * agenda del día de la API (en curso, por hacer vencidas hasta hoy, y hechas
 * que vencían o se cerraron hoy). `today` solo ordena y marca los atrasos.
 */
export function useTodayTasks(
	ws: string,
	projects: Project[],
	today: string | null,
) {
	const query = useQuery({
		queryKey: [...qk.area(ws, "tasks"), "agenda", today],
		queryFn: () =>
			fetchAllPages(
				(cursor) =>
					unwrap(
						api.GET("/workspaces/{workspace_id}/tasks", {
							params: {
								path: { workspace_id: ws },
								query: {
									scope: "today",
									project_status: "active",
									limit: 100,
									...(cursor ? { cursor } : {}),
								},
							},
						}),
					),
				5,
			),
		enabled: Boolean(today),
	});

	const tasks = useMemo(() => {
		if (!today) return [];
		const byId = new Map(projects.map((project) => [project.id, project]));
		return (query.data ?? [])
			.flatMap((task): TodayTask[] => {
				const project = byId.get(task.project_id);
				if (!project) return [];
				const overdue = Boolean(
					task.due_date && task.due_date < today && task.status !== "done",
				);
				return [{ ...task, project, overdue }];
			})
			.sort((a, b) => {
				const rank = (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9);
				if (rank !== 0) return rank;
				const due = (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999");
				if (due !== 0) return due;
				return a.position - b.position;
			});
	}, [query.data, projects, today]);

	return {
		tasks,
		isLoading: query.isLoading,
		error: query.error,
		refetch: () => void query.refetch(),
	};
}
