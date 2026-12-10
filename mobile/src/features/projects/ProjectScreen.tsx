/** Ficha de proyecto: tareas, alta de tarea y «<Proyecto> rinde». */
import { useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import type { Schema } from "@/api/client";
import { describeError } from "@/api/errors";
import { formatAmount, signOf } from "@/lib/money";
import { addDays, localDate } from "@/lib/time";
import { useWorkspace } from "@/state/workspace";
import { BandedFigure } from "@/ui/banded";
import { Button, Field, Segmented } from "@/ui/controls";
import { Swatch } from "@/ui/ink";
import { Panel, Screen } from "@/ui/layout";
import { Empty, ErrorNotice, Loading } from "@/ui/states";
import { Txt } from "@/ui/Txt";
import { color, space, TOUCH } from "@/ui/theme";
import {
	type Project,
	type Task,
	useCreateTask,
	useCurrencies,
	useEconomics,
	useProject,
	useProjectTasks,
} from "../data";
import { TaskRow } from "../tasks/TaskRow";
import { STATUS_LABELS } from "./ProjectsScreen";

const RANK: Record<string, number> = {
	in_progress: 0,
	todo: 1,
	done: 2,
	cancelled: 3,
};

/** Tareas de primer nivel ordenadas por estado, cada una con sus subtareas. */
export function sortTasks(tasks: Task[]): { task: Task; indent: boolean }[] {
	const order = [...tasks].sort(
		(a, b) =>
			(RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) || a.position - b.position,
	);
	const ids = new Set(order.map((t) => t.id));
	const roots = order.filter(
		(t) => !t.parent_task_id || !ids.has(t.parent_task_id),
	);
	const out: { task: Task; indent: boolean }[] = [];
	const seen = new Set<string>();
	const walk = (task: Task, indent: boolean) => {
		if (seen.has(task.id)) return;
		seen.add(task.id);
		out.push({ task, indent });
		for (const child of order) {
			if (child.parent_task_id === task.id) walk(child, true);
		}
	};
	for (const root of roots) walk(root, false);
	return out;
}

function Tasks({ project }: { project: Project }) {
	const { workspace, canWrite } = useWorkspace();
	const today = localDate(new Date(), workspace.timezone);
	const tasks = useProjectTasks(project.id);
	const create = useCreateTask(project.id);
	const [title, setTitle] = useState("");
	const [dueToday, setDueToday] = useState(false);
	const error = create.error
		? describeError(create.error, "tasks.create")
		: null;

	const add = () => {
		if (!title.trim() || create.isPending) return;
		create.mutate(
			{ title: title.trim(), due_date: dueToday ? today : undefined },
			{ onSuccess: () => setTitle("") },
		);
	};

	return (
		<Panel title="Tareas">
			{tasks.error ? (
				<ErrorNotice error={tasks.error} onRetry={() => tasks.refetch()} />
			) : !tasks.data ? (
				<Loading label="Cargando tareas" />
			) : tasks.data.length === 0 ? (
				<Txt variant="small">
					Sin tareas todavía. La primera es la que vas a hacer hoy.
				</Txt>
			) : (
				<View>
					{sortTasks(tasks.data).map(({ task, indent }) => (
						<TaskRow key={task.id} task={task} indent={indent} today={today} />
					))}
				</View>
			)}
			{canWrite ? (
				<View style={styles.add}>
					<Field
						label="Nueva tarea"
						value={title}
						onChangeText={setTitle}
						placeholder="p. ej. Maquetar el checkout"
						error={error ? (error.fields.title ?? error.title) : undefined}
						onSubmitEditing={add}
						returnKeyType="done"
					/>
					<View style={styles.switchRow}>
						<Txt>Vence hoy</Txt>
						<Switch
							accessibilityLabel="Vence hoy"
							value={dueToday}
							onValueChange={setDueToday}
							trackColor={{ false: color.well, true: color.verde }}
							thumbColor={dueToday ? color.paper : color.paper3}
						/>
					</View>
					<Button
						label="Añadir tarea"
						variant="outline"
						busy={create.isPending}
						disabled={!title.trim()}
						onPress={add}
					/>
				</View>
			) : null}
		</Panel>
	);
}

type Period = "month" | "90" | "365";
const PERIODS = [
	["month", "Este mes"],
	["90", "90 días"],
	["365", "12 meses"],
] as const;

export function periodRange(period: Period, today: string) {
	if (period === "month") return { from: `${today.slice(0, 8)}01`, to: today };
	return { from: addDays(today, period === "90" ? -89 : -365), to: today };
}

function Figure({ label, value }: { label: string; value: string }) {
	return (
		<View style={styles.figureRow}>
			<Txt variant="label">{label}</Txt>
			<Txt variant="strong">{value}</Txt>
		</View>
	);
}

function Money({
	label,
	amount,
	currency,
	scale,
	ink,
}: {
	label: string;
	amount: string;
	currency: string;
	scale: number | undefined;
	ink?: string;
}) {
	return (
		<View style={styles.figureRow}>
			<Txt variant="label">{label}</Txt>
			<Txt variant="strong" style={ink ? { color: ink } : undefined}>
				{formatAmount(amount, { scale, signDisplay: "exceptZero" })} {currency}
			</Txt>
		</View>
	);
}

function Currency({
	line,
	scale,
}: {
	line: Schema<"CurrencyEconomicsView">;
	scale: number | undefined;
}) {
	const net = line.net_per_hour;
	const negative = net ? signOf(net) < 0 : false;
	return (
		<View style={styles.currency}>
			{net ? (
				<View>
					<BandedFigure
						value={formatAmount(net, { scale })}
						size={72}
						maxWidth={280}
						ink={negative ? color.fucsia : color.verde}
						label={`${formatAmount(net, { scale })} ${line.currency} por hora neta`}
					/>
					<Txt variant="small">{line.currency} por hora neta</Txt>
				</View>
			) : (
				<Txt variant="small">
					Sin horas en este periodo: no hay neto por hora en {line.currency}.
				</Txt>
			)}
			<View>
				<Money
					label="Ingresos"
					amount={line.income}
					currency={line.currency}
					scale={scale}
					ink={color.verde}
				/>
				<Money
					label="Gastos"
					// El gasto llega en positivo: aquí se muestra restando.
					amount={signOf(line.expense) > 0 ? `-${line.expense}` : line.expense}
					currency={line.currency}
					scale={scale}
					ink={color.fucsia}
				/>
				<Money
					label="Neto"
					amount={line.net}
					currency={line.currency}
					scale={scale}
				/>
			</View>
		</View>
	);
}

function Economics({ project }: { project: Project }) {
	const { workspace } = useWorkspace();
	const today = localDate(new Date(), workspace.timezone);
	const [period, setPeriod] = useState<Period>("365");
	const { from, to } = periodRange(period, today);
	const economics = useEconomics(project.id, from, to);
	const currencies = useCurrencies();
	const data = economics.data;
	const value = data?.labor_value;

	return (
		<Panel title={`${project.name} rinde`}>
			<Segmented
				label="Periodo"
				options={PERIODS}
				value={period}
				onChange={setPeriod}
			/>
			{economics.error ? (
				<ErrorNotice
					error={economics.error}
					scope="projects.economics"
					onRetry={() => economics.refetch()}
				/>
			) : !data ? (
				<Loading label="Cargando la rentabilidad" rows={2} />
			) : (
				<>
					{data.currencies.length === 0 ? (
						<Txt variant="small">
							Sin ingresos ni gastos vinculados en este periodo. Vincula las
							transacciones del proyecto desde la web para ver el neto por hora.
						</Txt>
					) : (
						data.currencies.map((line) => (
							<Currency
								key={line.currency}
								line={line}
								scale={currencies.scaleOf(line.currency)}
							/>
						))
					)}
					<View>
						<Figure
							label="Horas"
							value={`${formatAmount(data.hours.total_hours)} h`}
						/>
						<Figure
							label="Facturables"
							value={`${formatAmount(data.hours.billable_hours)} h`}
						/>
						<Figure
							label="Valor a tu tarifa"
							value={
								value
									? `${formatAmount(value.total, { scale: currencies.scaleOf(value.currency) })} ${value.currency}`
									: "Sin tarifa"
							}
						/>
					</View>
					<Txt variant="small" style={{ color: color.paper4 }}>
						Del {data.hours_from} al {data.hours_to}, días de{" "}
						{data.timezone.replace(/_/g, " ")}. Cada divisa por separado.
					</Txt>
				</>
			)}
		</Panel>
	);
}

export function ProjectScreen({ id }: { id: string }) {
	const project = useProject(id);
	const data = project.data;
	return (
		<Screen back="Proyectos" onRefresh={() => project.refetch()}>
			{project.error ? (
				<ErrorNotice
					error={project.error}
					scope="projects.detail"
					onRetry={() => project.refetch()}
				/>
			) : !data ? (
				<Loading label="Cargando el proyecto" rows={4} />
			) : (
				<>
					<View style={styles.head}>
						<View style={styles.headSwatch}>
							<Swatch project={data} />
						</View>
						<View style={styles.headText}>
							<Txt variant="headline" numberOfLines={3} style={styles.name}>
								{data.name}
							</Txt>
							<Txt variant="small">
								{STATUS_LABELS[data.status] ?? data.status}
								{data.hourly_rate
									? ` · ${formatAmount(data.hourly_rate.amount)} ${data.hourly_rate.currency}/h`
									: ""}
							</Txt>
						</View>
					</View>
					<Tasks project={data} />
					<Economics project={data} />
					{data.status === "archived" ? (
						<Empty title="Proyecto archivado.">
							Se conserva con sus horas y sus movimientos.
						</Empty>
					) : null}
				</>
			)}
		</Screen>
	);
}

const styles = StyleSheet.create({
	head: { flexDirection: "row", gap: space.md },
	headSwatch: { paddingTop: 20 },
	headText: { flex: 1 },
	name: { fontSize: 36, lineHeight: 48 },
	add: { gap: space.md },
	switchRow: {
		minHeight: TOUCH,
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
	},
	currency: { gap: space.md },
	figureRow: {
		flexDirection: "row",
		flexWrap: "wrap",
		justifyContent: "space-between",
		alignItems: "center",
		gap: space.sm,
		paddingVertical: space.sm,
		borderBottomWidth: 1,
		borderColor: color.ruleSoft,
	},
});
