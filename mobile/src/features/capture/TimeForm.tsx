/** Entrada de tiempo manual: día e inicio y fin en la zona del workspace. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import { type Schema, unwrap } from "@/api/client";
import { describeError } from "@/api/errors";
import { clockTime, formatDuration, intervalFrom, localDate } from "@/lib/time";
import { useAuth } from "@/state/auth";
import { qk } from "@/state/query";
import { useWorkspace } from "@/state/workspace";
import { Button, Field, SelectRow } from "@/ui/controls";
import { Swatch } from "@/ui/ink";
import { Sheet, SheetOption, useSnackbar } from "@/ui/overlays";
import { Empty } from "@/ui/states";
import { Txt } from "@/ui/Txt";
import { color, space, TOUCH } from "@/ui/theme";
import { useProjects } from "../data";
import { DayField, TimeField } from "./pickers";

export function TimeForm() {
	const { api } = useAuth();
	const { ws, workspace, canWrite } = useWorkspace();
	const zone = workspace.timezone;
	const client = useQueryClient();
	const snack = useSnackbar();
	const projects = useProjects();
	const today = localDate(new Date(), zone);

	const [projectId, setProjectId] = useState("");
	// `null` es el valor por defecto (hoy, la última hora), calculado al pintar:
	// la pestaña puede llevar horas abierta.
	const [pickedDay, setDay] = useState<string | null>(null);
	const [pickedStart, setStart] = useState<string | null>(null);
	const [pickedEnd, setEnd] = useState<string | null>(null);
	const day = pickedDay ?? today;
	const start =
		pickedStart ?? clockTime(new Date(Date.now() - 3_600_000), zone);
	const end = pickedEnd ?? clockTime(new Date(), zone);
	const [billable, setBillable] = useState(false);
	const [note, setNote] = useState("");
	const [picking, setPicking] = useState(false);

	const active = projects.data?.filter((p) => p.status === "active") ?? [];
	const project = active.find((p) => p.id === projectId);
	const same = start === end;
	const { nextDay, startedAt, stoppedAt } = intervalFrom(day, start, end, zone);
	const minutes = Math.round(
		(stoppedAt.getTime() - startedAt.getTime()) / 60_000,
	);
	const duration = formatDuration(minutes * 60);

	const mutation = useMutation({
		mutationFn: (body: Schema<"CreateEntry">) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/time/entries", {
					params: { path: { workspace_id: ws } },
					body,
				}),
			),
		onSuccess: () => {
			snack(`Tiempo guardado: ${duration}`);
			setNote("");
			setStart(null);
			setEnd(null);
			void client.invalidateQueries({ queryKey: qk.area(ws, "time") });
			void client.invalidateQueries({ queryKey: qk.area(ws, "analytics") });
		},
	});
	const failed = mutation.error
		? describeError(mutation.error, "time.entry")
		: null;

	if (!canWrite) {
		return (
			<Empty title="Solo lectura.">
				Tu rol en este workspace no permite registrar tiempo.
			</Empty>
		);
	}

	return (
		<View style={styles.form}>
			<SelectRow
				label="Proyecto"
				value={project?.name}
				placeholder="Sin proyecto"
				leading={project ? <Swatch project={project} /> : undefined}
				error={failed?.fields.project_id}
				onPress={() => setPicking(true)}
			/>
			<DayField
				today={today}
				value={day}
				onChange={(next) => setDay(next === today ? null : next)}
			/>
			<View style={styles.times}>
				<TimeField
					label="Inicio"
					value={start}
					onChange={setStart}
					error={failed?.fields.started_at}
				/>
				<TimeField
					label="Fin"
					value={end}
					onChange={setEnd}
					error={
						same
							? "El fin debe ser distinto del inicio."
							: failed?.fields.stopped_at
					}
				/>
			</View>
			{same ? null : (
				<Txt variant="small">
					{duration}
					{nextDay ? " · termina al día siguiente" : ""}
				</Txt>
			)}
			<View style={styles.switchRow}>
				<Txt>Facturable</Txt>
				<Switch
					accessibilityLabel="Facturable"
					value={billable}
					onValueChange={setBillable}
					trackColor={{ false: color.well, true: color.verde }}
					thumbColor={billable ? color.paper : color.paper3}
				/>
			</View>
			<Field
				label="Nota (opcional)"
				value={note}
				onChangeText={setNote}
				placeholder="p. ej. Revisión con el cliente"
				maxLength={2000}
				error={failed?.fields.note}
			/>
			{failed ? (
				<Txt accessibilityRole="alert" style={{ color: color.fucsia }}>
					{failed.title}
				</Txt>
			) : null}
			<Button
				label="Guardar tiempo"
				busy={mutation.isPending}
				disabled={same}
				onPress={() => {
					if (mutation.isPending) return;
					mutation.mutate({
						started_at: startedAt.toISOString(),
						stopped_at: stoppedAt.toISOString(),
						project_id: project?.id,
						billable,
						note: note.trim() || undefined,
					});
				}}
			/>
			<Sheet open={picking} onClose={() => setPicking(false)} title="Proyecto">
				<SheetOption
					label="Sin proyecto"
					leading={<Swatch project={null} />}
					selected={!project}
					onPress={() => {
						setProjectId("");
						setPicking(false);
					}}
				/>
				{active.map((p) => (
					<SheetOption
						key={p.id}
						label={p.name}
						leading={<Swatch project={p} />}
						selected={p.id === project?.id}
						onPress={() => {
							setProjectId(p.id);
							setPicking(false);
						}}
					/>
				))}
			</Sheet>
		</View>
	);
}

const styles = StyleSheet.create({
	form: { gap: space.lg },
	times: { flexDirection: "row", gap: space.md },
	switchRow: {
		minHeight: TOUCH,
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
	},
});
