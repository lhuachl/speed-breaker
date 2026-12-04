import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useProjects } from "@/hooks/use-projects";
import { useTimer } from "@/hooks/use-timer";
import { api, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";
import type { StepFacts } from "./steps";
import {
	EMPTY_STATE,
	type OnboardingState,
	readState,
	writeState,
} from "./storage";

export const onboardingKeys = {
	anyEntry: (ws: string) =>
		[...qk.area(ws, "time"), "onboarding", "any-entry"] as const,
	anyAccount: (ws: string) =>
		[...qk.area(ws, "finance"), "onboarding", "any-account"] as const,
};

/** Estado local de la guía para un usuario, con escritura inmediata. */
export function useOnboardingState(userId: string | undefined) {
	const [state, setState] = useState<OnboardingState>(EMPTY_STATE);
	const [loaded, setLoaded] = useState(false);
	const current = useRef<OnboardingState>(EMPTY_STATE);

	useEffect(() => {
		current.current = readState(userId);
		setState(current.current);
		setLoaded(Boolean(userId));
	}, [userId]);

	// Se escribe en el acto, no dentro de un `setState`: «Saltar la guía» navega
	// enseguida y el componente puede desmontarse antes de volver a pintar.
	const update = useCallback(
		(change: (current: OnboardingState) => OnboardingState) => {
			const next = change(current.current);
			current.current = next;
			if (userId) writeState(userId, next);
			setState(next);
		},
		[userId],
	);

	return { state, loaded, update };
}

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

/** Hechos de la guía: lo que dicen la API y el estado local. */
export function useStepFacts(ws: string, state: OnboardingState) {
	const projects = useProjects(ws);
	const timer = useTimer(ws);
	const entries = useAnyTimeEntry(ws);
	const accounts = useAnyAccount(ws);

	const picked = new Set(state.currencies[ws] ?? []);
	for (const project of projects.data ?? []) {
		if (project.hourly_rate?.currency) picked.add(project.hourly_rate.currency);
	}

	const facts: StepFacts = {
		zoneConfirmed: Boolean(state.zones[ws]),
		currencyCount: picked.size,
		projectCount: projects.data?.length ?? 0,
		hasTime: Boolean(timer.data?.running) || entries.data === true,
		accountCount: accounts.data ?? 0,
		accountSkipped: Boolean(state.accountSkipped[ws]),
	};

	const isLoading =
		projects.isLoading ||
		timer.isLoading ||
		entries.isLoading ||
		accounts.isLoading;
	const error = projects.error ?? timer.error ?? entries.error ?? null;
	const refetch = () => {
		void projects.refetch();
		void timer.refetch();
		void entries.refetch();
		void accounts.refetch();
	};

	return {
		facts,
		isLoading,
		error,
		refetch,
		projects: projects.data ?? [],
		running: timer.data?.running ?? null,
		accountsError: accounts.error,
	};
}
