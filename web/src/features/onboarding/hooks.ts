import { useQuery } from "@tanstack/react-query";
import { usePreferences } from "@/hooks/use-preferences";
import { useProjects } from "@/hooks/use-projects";
import { useTimer } from "@/hooks/use-timer";
import { useWorkspace } from "@/hooks/use-workspaces";
import { api, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";
import type { StepFacts } from "./steps";

export const onboardingKeys = {
	anyEntry: (ws: string) =>
		[...qk.area(ws, "time"), "onboarding", "any-entry"] as const,
	anyAccount: (ws: string) =>
		[...qk.area(ws, "finance"), "onboarding", "any-account"] as const,
};

/** ¿Hay alguna entrada de tiempo del usuario en este workspace? (una sola fila basta). */
function useAnyTimeEntry(ws: string) {
	return useQuery({
		queryKey: onboardingKeys.anyEntry(ws),
		queryFn: async () => {
			const page = await unwrap(
				api.GET("/workspaces/{workspace_id}/time/entries", {
					params: { path: { workspace_id: ws }, query: { limit: 1 } },
				}),
			);
			return page.data.length > 0;
		},
	});
}

/** ¿Hay alguna cuenta en este workspace? */
function useAnyAccount(ws: string) {
	return useQuery({
		queryKey: onboardingKeys.anyAccount(ws),
		queryFn: async () => {
			const page = await unwrap(
				api.GET("/workspaces/{workspace_id}/finance/accounts", {
					params: {
						path: { workspace_id: ws },
						query: { limit: 1, include_archived: true },
					},
				}),
			);
			return page.data.length;
		},
	});
}

/** Hechos de la guía: los datos del workspace y lo que el usuario confirmó. */
export function useStepFacts(ws: string) {
	const { workspace } = useWorkspace(ws);
	const preferences = usePreferences(ws);
	const projects = useProjects(ws);
	const timer = useTimer(ws);
	const entries = useAnyTimeEntry(ws);
	const accounts = useAnyAccount(ws);

	const confirmed = new Set(preferences.data?.onboarding.completed_steps ?? []);
	const picked = new Set(workspace?.working_currencies ?? []);
	for (const project of projects.data ?? []) {
		if (project.hourly_rate?.currency) picked.add(project.hourly_rate.currency);
	}

	const facts: StepFacts = {
		zoneConfirmed: confirmed.has("timezone"),
		currencyCount: picked.size,
		currenciesConfirmed: confirmed.has("currencies"),
		projectCount: projects.data?.length ?? 0,
		hasTime: Boolean(timer.data?.running) || entries.data === true,
		accountCount: accounts.data ?? 0,
		accountSkipped: confirmed.has("account"),
	};

	const isLoading =
		preferences.isLoading ||
		projects.isLoading ||
		timer.isLoading ||
		entries.isLoading ||
		accounts.isLoading;
	const error =
		preferences.error ?? projects.error ?? timer.error ?? entries.error ?? null;
	const refetch = () => {
		void preferences.refetch();
		void projects.refetch();
		void timer.refetch();
		void entries.refetch();
		void accounts.refetch();
	};

	return {
		preferences: preferences.data,
		facts,
		isLoading,
		error,
		refetch,
		projects: projects.data ?? [],
		running: timer.data?.running ?? null,
		accountsError: accounts.error,
	};
}
