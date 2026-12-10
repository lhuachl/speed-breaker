/**
 * Andamio de pantalla: barra superior (cambio de workspace o volver), cuerpo
 * desplazable con márgenes de 16 dp y paneles con regla de 1 px.
 */
import { router } from "expo-router";
import { type ReactNode, useState } from "react";
import {
	KeyboardAvoidingView,
	Pressable,
	RefreshControl,
	ScrollView,
	StyleSheet,
	View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useWorkspace } from "@/state/workspace";
import { IconButton } from "./controls";
import { ArrowLeft, ChevronDown } from "./icons";
import { Sheet, SheetOption } from "./overlays";
import { Txt } from "./Txt";
import { color, space, TOUCH } from "./theme";

const ROLES: Record<string, string> = {
	owner: "propietario",
	admin: "admin",
	editor: "editor",
	viewer: "lector",
};

function WorkspaceSwitcher() {
	const { workspace, workspaces, select } = useWorkspace();
	const [open, setOpen] = useState(false);
	const role = ROLES[workspace.role ?? ""] ?? "";
	return (
		<>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={`Workspace ${workspace.name}, ${role}. Cambiar de workspace`}
				onPress={() => setOpen(true)}
				android_ripple={{ color: color.well }}
				style={styles.switcher}
			>
				<Txt variant="strong" numberOfLines={1} style={styles.shrink}>
					{workspace.name}
				</Txt>
				<ChevronDown size={16} color={color.paper3} />
				<Txt variant="label" style={{ color: color.verde }}>
					{role}
				</Txt>
			</Pressable>
			<Sheet open={open} onClose={() => setOpen(false)} title="Workspaces">
				{workspaces.map((w) => (
					<SheetOption
						key={w.id}
						label={w.name}
						detail={`${w.kind === "personal" ? "Personal" : "Compartido"} · ${ROLES[w.role ?? ""] ?? ""}`}
						selected={w.id === workspace.id}
						onPress={() => {
							select(w.id);
							setOpen(false);
							// Lo que hubiera abierto era del workspace anterior.
							if (router.canDismiss()) router.dismissAll();
						}}
					/>
				))}
			</Sheet>
		</>
	);
}

/** Barra superior. Sin `back`, muestra el cambio de workspace. */
export function AppBar({ back }: { back?: string }) {
	const insets = useSafeAreaInsets();
	return (
		<View style={[styles.bar, { paddingTop: insets.top }]}>
			{back ? (
				<View style={styles.row}>
					<IconButton label="Volver" onPress={() => router.back()}>
						<ArrowLeft size={22} color={color.paper} />
					</IconButton>
					<Txt variant="strong" numberOfLines={1} style={styles.shrink}>
						{back}
					</Txt>
				</View>
			) : (
				<View style={[styles.row, { paddingLeft: space.sm }]}>
					<WorkspaceSwitcher />
				</View>
			)}
		</View>
	);
}

export function Screen({
	back,
	children,
	onRefresh,
}: {
	back?: string;
	children: ReactNode;
	onRefresh?: () => Promise<unknown>;
}) {
	const [refreshing, setRefreshing] = useState(false);
	return (
		<KeyboardAvoidingView behavior="padding" style={styles.screen}>
			<AppBar back={back} />
			<ScrollView
				keyboardShouldPersistTaps="handled"
				contentContainerStyle={styles.content}
				refreshControl={
					onRefresh ? (
						<RefreshControl
							refreshing={refreshing}
							colors={[color.amarillo]}
							progressBackgroundColor={color.raised}
							onRefresh={() => {
								setRefreshing(true);
								void onRefresh().finally(() => setRefreshing(false));
							}}
						/>
					) : undefined
				}
			>
				{children}
			</ScrollView>
		</KeyboardAvoidingView>
	);
}

/** Panel: contorno de 1 px y título en Anton. */
export function Panel({
	title,
	children,
}: {
	title: string;
	children: ReactNode;
}) {
	return (
		<View style={styles.panel}>
			<Txt variant="title">{title}</Txt>
			{children}
		</View>
	);
}

const styles = StyleSheet.create({
	screen: { flex: 1, backgroundColor: color.ground },
	content: { padding: space.lg, paddingBottom: space.xxl, gap: space.xl },
	bar: {
		backgroundColor: color.ground,
		borderBottomWidth: 1,
		borderColor: color.rule,
	},
	row: { height: 56, flexDirection: "row", alignItems: "center" },
	switcher: {
		minHeight: TOUCH,
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		paddingHorizontal: space.sm,
		flexShrink: 1,
	},
	shrink: { flexShrink: 1 },
	panel: {
		borderWidth: 1,
		borderColor: color.rule,
		padding: space.lg,
		gap: space.md,
	},
});
