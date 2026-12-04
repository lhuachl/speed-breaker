import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { Project } from "@/hooks/use-projects";
import type { Task } from "@/hooks/use-tasks";
import { api, fetchAllPages, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";
import { localDate } from "@/lib/time";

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
 * Tareas de hoy en todos los proyectos activos: las que están en curso, las
 * que vencen hoy y las atrasadas. La API lista tareas por proyecto, así que se
 * piden dos consultas por proyecto (en curso, y con vencimiento hasta hoy) y
 * se unen. Las hechas solo se muestran si vencían hoy o se cerraron hoy.
 */
export function useTodayTasks(
	ws: string,
	projects: Project[],
	today: string | null,
	timeZone: string,
) {
	const queries = useQueries({
		queries: projects.flatMap((project) => [
			{
				queryKey: qk.tasks(ws, project.id, { status: "in_progress" }),
				queryFn: () =>
					unwrap(
						api.GET("/workspaces/{workspace_id}/projects/{id}/tasks", {
							params: {
								path: { workspace_id: ws, id: project.id },
								query: { status: "in_progress", limit: 100 },
							},
						}),
					),
				enabled: Boolean(today),
			},
			{
				queryKey: qk.tasks(ws, project.id, { due_to: today }),
				queryFn: () =>
					unwrap(
						api.GET("/workspaces/{workspace_id}/projects/{id}/tasks", {
							params: {
								path: { workspace_id: ws, id: project.id },
								query: { due_to: today ?? "", limit: 100 },
							},
						}),
					),
				enabled: Boolean(today),
			},
		]),
	});

	const isLoading = queries.some((q) => q.isLoading);
	const error = queries.find((q) => q.error)?.error ?? null;
	const dataStamp = queries.map((q) => q.dataUpdatedAt).join(",");

	// biome-ignore lint/correctness/useExhaustiveDependencies: dataStamp resume los resultados de todas las consultas
	const tasks = useMemo(() => {
		if (!today) return [];
		const byId = new Map<string, TodayTask>();
		queries.forEach((query, index) => {
			const project = projects[Math.floor(index / 2)];
			if (!project || !query.data) return;
			for (const task of query.data.data) {
				if (task.status === "cancelled") continue;
				if (task.status === "done") {
					const closedToday =
						Boolean(task.completed_at) &&
						localDate(new Date(task.completed_at as string), timeZone) ===
							today;
					if (task.due_date !== today && !closedToday) continue;
				}
				const overdue = Boolean(
					task.due_date && task.due_date < today && task.status !== "done",
				);
				byId.set(task.id, { ...task, project, overdue });
			}
		});
		return [...byId.values()].sort((a, b) => {
			const rank = (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9);
			if (rank !== 0) return rank;
			const due = (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999");
			if (due !== 0) return due;
			return a.position - b.position;
		});
	}, [dataStamp, projects, today, timeZone]);

	return {
		tasks,
		isLoading,
		error,
		refetch: () => queries.forEach((q) => void q.refetch()),
	};
}
