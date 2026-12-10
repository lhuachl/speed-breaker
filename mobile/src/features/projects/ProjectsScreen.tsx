/** Lista de proyectos, con la cifra de activos y el alta rápida. */
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { describeError } from "@/api/errors";
import { INKS, type InkName } from "@/lib/inks";
import { formatAmount } from "@/lib/money";
import { useWorkspace } from "@/state/workspace";
import { BandedFigure } from "@/ui/banded";
import { Button, Field } from "@/ui/controls";
import { ChevronRight } from "@/ui/icons";
import { Swatch } from "@/ui/ink";
import { Screen } from "@/ui/layout";
import { Sheet } from "@/ui/overlays";
import { Empty, ErrorNotice, Loading } from "@/ui/states";
import { Txt } from "@/ui/Txt";
import { color, space, TOUCH } from "@/ui/theme";
import { type Project, useCreateProject, useProjects } from "../data";

export const STATUS_LABELS: Record<string, string> = {
	active: "Activo",
	on_hold: "En pausa",
	completed: "Completado",
	archived: "Archivado",
};

function NewProject({ open, onClose }: { open: boolean; onClose: () => void }) {
	const create = useCreateProject();
	const [name, setName] = useState("");
	const [ink, setInk] = useState<InkName>("fucsia");
	const error = create.error
		? describeError(create.error, "projects.create")
		: null;

	const submit = () => {
		if (!name.trim() || create.isPending) return;
		create.mutate(
			{ name: name.trim(), color: INKS.find((i) => i.name === ink)?.hex },
			{
				onSuccess: (project) => {
					setName("");
					create.reset();
					onClose();
					router.push(`/proyectos/${project.id}`);
				},
			},
		);
	};

	return (
		<Sheet open={open} onClose={onClose} title="Nuevo proyecto">
			<Field
				label="Nombre"
				value={name}
				onChangeText={setName}
				placeholder="p. ej. Web de la panadería"
				error={error?.fields.name}
				onSubmitEditing={submit}
			/>
			<Txt variant="label">Tinta</Txt>
			<View accessibilityRole="radiogroup" style={styles.inks}>
				{INKS.map((option) => (
					<Pressable
						key={option.name}
						accessibilityRole="radio"
						accessibilityLabel={`Tinta ${option.name}`}
						accessibilityState={{ checked: ink === option.name }}
						onPress={() => setInk(option.name)}
						style={[styles.inkCell, ink === option.name && styles.inkSelected]}
					>
						<View style={[styles.inkBlock, { backgroundColor: option.hex }]} />
					</Pressable>
				))}
			</View>
			{error && !error.fields.name ? (
				<Txt accessibilityRole="alert" style={{ color: color.fucsia }}>
					{error.title}
				</Txt>
			) : null}
			<Button
				label="Crear proyecto"
				busy={create.isPending}
				disabled={!name.trim()}
				onPress={submit}
			/>
		</Sheet>
	);
}

function Row({ project }: { project: Project }) {
	const rate = project.hourly_rate;
	const detail = [
		STATUS_LABELS[project.status] ?? project.status,
		rate ? `${formatAmount(rate.amount)} ${rate.currency}/h` : null,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={`${project.name}, ${detail}`}
			android_ripple={{ color: color.well }}
			onPress={() => router.push(`/proyectos/${project.id}`)}
			style={styles.row}
		>
			<Swatch project={project} />
			<View style={styles.rowText}>
				<Txt variant="strong" numberOfLines={2}>
					{project.name}
				</Txt>
				<Txt variant="small">{detail}</Txt>
			</View>
			<ChevronRight size={20} color={color.paper4} />
		</Pressable>
	);
}

export function ProjectsScreen() {
	const projects = useProjects();
	const { canWrite } = useWorkspace();
	const [creating, setCreating] = useState(false);
	const list = [...(projects.data ?? [])].sort(
		(a, b) => Number(a.status !== "active") - Number(b.status !== "active"),
	);
	const activeCount = list.filter((p) => p.status === "active").length;
	const newButton = canWrite ? (
		<Button label="Nuevo proyecto" onPress={() => setCreating(true)} />
	) : null;

	return (
		<Screen onRefresh={() => projects.refetch()}>
			<View>
				<Txt variant="headline">Proyectos</Txt>
				{projects.data && list.length > 0 ? (
					<View style={styles.count}>
						<BandedFigure
							value={String(activeCount)}
							size={72}
							label={`${activeCount} proyectos activos`}
						/>
						<Txt variant="small" style={styles.countText}>
							{activeCount === 1 ? "activo" : "activos"}
						</Txt>
					</View>
				) : null}
			</View>
			{projects.error ? (
				<ErrorNotice
					error={projects.error}
					scope="projects.list"
					onRetry={() => projects.refetch()}
				/>
			) : !projects.data ? (
				<Loading label="Cargando proyectos" rows={4} />
			) : list.length === 0 ? (
				<Empty title="Todavía no hay proyectos." action={newButton}>
					Crea uno por cliente o por encargo: cada uno lleva su tinta, sus
					tareas y sus horas.
				</Empty>
			) : (
				<>
					<View>
						{list.map((project) => (
							<Row key={project.id} project={project} />
						))}
					</View>
					{newButton}
				</>
			)}
			<NewProject open={creating} onClose={() => setCreating(false)} />
		</Screen>
	);
}

const styles = StyleSheet.create({
	count: { flexDirection: "row", alignItems: "flex-end", gap: space.md },
	countText: { paddingBottom: space.md },
	row: {
		minHeight: TOUCH + 16,
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		borderBottomWidth: 1,
		borderColor: color.ruleSoft,
		paddingVertical: space.sm,
	},
	rowText: { flex: 1 },
	inks: { flexDirection: "row", gap: space.sm },
	inkCell: {
		width: TOUCH,
		height: TOUCH,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: 2,
		borderColor: "transparent",
	},
	inkSelected: { borderColor: color.paper },
	inkBlock: { width: 32, height: 32 },
});
