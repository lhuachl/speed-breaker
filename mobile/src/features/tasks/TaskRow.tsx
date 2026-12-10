/**
 * Fila de tarea: marca (un toque = hecha), título, proyecto y vencimiento, y
 * arrancar el temporizador. El cambio de estado se pinta al instante y se
 * deshace si la API falla.
 */
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { describeError } from "@/api/errors";
import { formatDue } from "@/lib/time";
import { useWorkspace } from "@/state/workspace";
import { IconButton, markForTask, StateMarkToggle } from "@/ui/controls";
import { Play } from "@/ui/icons";
import { ProjectTag } from "@/ui/ink";
import { useSnackbar } from "@/ui/overlays";
import { Txt } from "@/ui/Txt";
import { color, space, TOUCH } from "@/ui/theme";
import { type Project, type Task, useUpdateTask } from "../data";
import { useTimer } from "../timer/TimerProvider";

export function TaskRow({
	task,
	today,
	project,
	indent = false,
}: {
	task: Task;
	today: string;
	/** Se muestra como etiqueta (en Hoy). */
	project?: Project;
	indent?: boolean;
}) {
	const { canWrite } = useWorkspace();
	const update = useUpdateTask();
	const timer = useTimer();
	const snack = useSnackbar();
	const [override, setOverride] = useState<Task["status"] | null>(null);
	const status = override ?? task.status;
	const running = timer.entry?.task_id === task.id;
	const overdue = Boolean(
		task.due_date && task.due_date < today && status !== "done",
	);

	const toggle = (done: boolean) => {
		const next = done ? "done" : "todo";
		setOverride(next);
		update.mutate(
			{ id: task.id, changes: { status: next } },
			{
				onError: (error) => snack(describeError(error, "tasks.update").title),
				onSettled: () => setOverride(null),
			},
		);
	};

	return (
		<View style={[styles.row, indent && styles.indent]}>
			<StateMarkToggle
				state={markForTask(status)}
				subject={task.title}
				disabled={!canWrite}
				onToggle={toggle}
			/>
			<View style={styles.text}>
				<Txt
					variant="strong"
					style={status === "done" ? { color: color.paper3 } : undefined}
				>
					{task.title}
				</Txt>
				{project || task.due_date ? (
					<View style={styles.meta}>
						{project ? <ProjectTag project={project} /> : null}
						{task.due_date ? (
							<Txt variant="small" style={overdue ? styles.overdue : undefined}>
								{overdue ? "Atrasada · " : ""}
								{formatDue(task.due_date, today)}
							</Txt>
						) : null}
					</View>
				) : null}
			</View>
			{running ? (
				<View
					style={styles.runningCell}
					accessible
					accessibilityLabel="Temporizador en marcha en esta tarea"
				>
					<View style={styles.runningMark} />
				</View>
			) : canWrite && status !== "done" ? (
				<IconButton
					label={`Iniciar el temporizador en «${task.title}»`}
					disabled={timer.isBusy}
					onPress={() =>
						timer.start({ project_id: task.project_id, task_id: task.id })
					}
				>
					<Play size={20} color={color.amarillo} fill={color.amarillo} />
				</IconButton>
			) : null}
		</View>
	);
}

const styles = StyleSheet.create({
	row: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.xs,
		paddingVertical: space.xs,
		borderBottomWidth: 1,
		borderColor: color.ruleSoft,
		minHeight: TOUCH + 8,
	},
	indent: { paddingLeft: space.xl },
	text: { flex: 1, paddingVertical: space.xs, gap: 2 },
	meta: {
		flexDirection: "row",
		alignItems: "center",
		flexWrap: "wrap",
		gap: space.sm,
	},
	overdue: { color: color.fucsia },
	runningCell: {
		width: TOUCH,
		height: TOUCH,
		alignItems: "center",
		justifyContent: "center",
	},
	runningMark: { width: 10, height: 10, backgroundColor: color.fucsia },
});
