/**
 * Hoy: las horas del día a escala de cartel (en la zona del workspace) y las
 * tareas en curso, que vencen hoy o van atrasadas.
 */
import { router } from "expo-router";
import { StyleSheet, View } from "react-native";
import {
	formatHoursMinutes,
	formatLongDay,
	localDate,
	runningSecondsWithin,
} from "@/lib/time";
import { useWorkspace } from "@/state/workspace";
import { BandedFigure } from "@/ui/banded";
import { Button } from "@/ui/controls";
import { Screen } from "@/ui/layout";
import { Empty, ErrorNotice, Loading, Skeleton } from "@/ui/states";
import { Txt } from "@/ui/Txt";
import { color, space } from "@/ui/theme";
import { useMe, useProjects, useTimeSummary, useTodayTasks } from "../data";
import { TaskRow } from "../tasks/TaskRow";
import { useElapsedSeconds, useTimer } from "../timer/TimerProvider";

export function HoyScreen() {
	const { workspace } = useWorkspace();
	const zone = workspace.timezone;
	const timer = useTimer();
	const elapsed = useElapsedSeconds();
	const today = localDate(new Date(), zone);
	const me = useMe();
	const projects = useProjects();
	const active = projects.data?.filter((p) => p.status === "active") ?? [];
	const tasks = useTodayTasks(active, today, zone);
	const summary = useTimeSummary(today, today, me.data?.id);

	// La API solo suma entradas cerradas: se añade la parte de hoy de la que
	// corre, medida con el reloj del servidor (inicio + transcurrido).
	const entry = timer.entry;
	const live = entry
		? runningSecondsWithin(
				entry.started_at,
				today,
				zone,
				new Date(Date.parse(entry.started_at) + elapsed * 1000),
			)
		: 0;
	const total = (summary.data?.total_seconds ?? 0) + live;
	const noProjects = projects.data?.length === 0;

	return (
		<Screen
			onRefresh={() => {
				timer.retry();
				return Promise.all([
					projects.refetch(),
					summary.refetch(),
					tasks.refetch(),
				]);
			}}
		>
			<View>
				<View style={styles.head}>
					<Txt variant="headline" style={styles.hoy}>
						Hoy
					</Txt>
					<View style={styles.date}>
						<Txt variant="strong">{formatLongDay(today)}</Txt>
						<Txt variant="small" style={{ color: color.paper4 }}>
							{zone.replace(/_/g, " ")}
						</Txt>
					</View>
				</View>
				{me.error || summary.error ? (
					<ErrorNotice
						error={me.error ?? summary.error}
						onRetry={() => void (me.error ? me : summary).refetch()}
					/>
				) : !summary.data ? (
					<Skeleton height={112} width={240} />
				) : noProjects && total === 0 ? null : (
					<BandedFigure
						value={formatHoursMinutes(total)}
						size={136}
						label={`Horas registradas hoy: ${formatHoursMinutes(total)}`}
					/>
				)}
			</View>

			{projects.error ? (
				<ErrorNotice
					error={projects.error}
					scope="projects.list"
					onRetry={() => projects.refetch()}
				/>
			) : noProjects ? (
				<Empty
					title="Empieza por un proyecto."
					action={
						<Button
							label="Ir a Proyectos"
							onPress={() => router.navigate("/proyectos")}
						/>
					}
				>
					Un proyecto reúne tus tareas, tus horas y lo que cobras por ellas.
				</Empty>
			) : (
				<View>
					<Txt variant="title" style={styles.section}>
						Tareas de hoy
					</Txt>
					{tasks.error ? (
						<ErrorNotice error={tasks.error} onRetry={() => tasks.refetch()} />
					) : projects.isLoading || tasks.isLoading ? (
						<Loading label="Cargando las tareas de hoy" />
					) : tasks.tasks.length === 0 ? (
						<Empty title="Nada vence hoy.">
							Aquí aparecen las tareas en curso, las que vencen hoy y las
							atrasadas de tus proyectos activos.
						</Empty>
					) : (
						tasks.tasks.map((task) => (
							<TaskRow
								key={task.id}
								task={task}
								project={task.project}
								today={today}
							/>
						))
					)}
				</View>
			)}
		</Screen>
	);
}

const styles = StyleSheet.create({
	head: {
		flexDirection: "row",
		flexWrap: "wrap",
		alignItems: "flex-end",
		columnGap: space.lg,
	},
	hoy: { fontSize: 68, lineHeight: 84 },
	date: { paddingBottom: space.md },
	section: { borderBottomWidth: 1, borderColor: color.rule, paddingBottom: 4 },
});
