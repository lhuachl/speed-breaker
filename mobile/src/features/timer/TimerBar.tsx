/**
 * Franja del temporizador, encima de la barra de navegación. En marcha son tres
 * bloques de tinta; al arrancar aquí, la franja se «imprime» de izquierda a
 * derecha (sin barrido si Android pide quitar animaciones).
 */

import { useEffect, useRef, useState } from "react";
import {
	Animated,
	Easing,
	Pressable,
	StyleSheet,
	useWindowDimensions,
	View,
} from "react-native";
import { inkFor } from "@/lib/inks";
import { formatClock } from "@/lib/time";
import { useWorkspace } from "@/state/workspace";
import { Button } from "@/ui/controls";
import { Play } from "@/ui/icons";
import { Sheet, SheetOption } from "@/ui/overlays";
import { useReducedMotion } from "@/ui/states";
import { Txt } from "@/ui/Txt";
import { color, space, TOUCH } from "@/ui/theme";
import { useProjects, useTask } from "../data";
import { useElapsedSeconds, useTimer } from "./TimerProvider";

const BANDS = [
	{ ink: color.fucsia, flex: 30 },
	{ ink: color.naranja, flex: 32 },
	{ ink: color.amarillo, flex: 38 },
];
/** `cubic-bezier(0.16, 1, 0.3, 1)`: la curva de tinta de la web. */
const INK_EASE = Easing.bezier(0.16, 1, 0.3, 1);

function Bands({ printKey }: { printKey: number }) {
	const { width } = useWindowDimensions();
	const reduced = useReducedMotion();
	const sweeps = useRef(BANDS.map(() => new Animated.Value(1))).current;
	const printed = useRef(0);

	useEffect(() => {
		if (printKey === printed.current) return;
		printed.current = printKey;
		if (reduced) return;
		for (const value of sweeps) value.setValue(0);
		Animated.parallel(
			sweeps.map((value, i) =>
				Animated.timing(value, {
					toValue: 1,
					duration: 260,
					delay: i * 80,
					easing: INK_EASE,
					useNativeDriver: true,
				}),
			),
		).start();
	}, [printKey, reduced, sweeps]);

	return (
		<View style={[StyleSheet.absoluteFill, styles.bands]}>
			{BANDS.map((band, i) => (
				<View key={band.ink} style={{ flex: band.flex, overflow: "hidden" }}>
					<Animated.View
						style={{
							flex: 1,
							backgroundColor: band.ink,
							transform: [
								{
									translateX: (sweeps[i] as Animated.Value).interpolate({
										inputRange: [0, 1],
										outputRange: [-width * (band.flex / 100), 0],
									}),
								},
							],
						}}
					/>
				</View>
			))}
		</View>
	);
}

export function TimerBar() {
	const timer = useTimer();
	const seconds = useElapsedSeconds();
	const { canWrite } = useWorkspace();
	const projects = useProjects();
	const task = useTask(timer.entry?.task_id);
	const [picking, setPicking] = useState(false);
	const entry = timer.entry;
	const project = projects.data?.find((p) => p.id === entry?.project_id);
	const active = projects.data?.filter((p) => p.status === "active") ?? [];

	if (entry) {
		const what = [
			project?.name ?? (entry.project_id ? "…" : "Sin proyecto"),
			task.data?.title,
		]
			.filter(Boolean)
			.join(" · ");
		return (
			<View style={styles.running} testID="timer-running">
				<Bands printKey={timer.printKey} />
				<Txt
					variant="strong"
					numberOfLines={2}
					maxFontSizeMultiplier={1.3}
					style={styles.what}
				>
					{what}
				</Txt>
				<Txt
					variant="title"
					accessibilityRole="timer"
					maxFontSizeMultiplier={1.2}
					style={styles.clock}
				>
					{formatClock(seconds)}
				</Txt>
				<Button
					label="Detener"
					variant="ink"
					busy={timer.isBusy}
					onPress={timer.stop}
					style={styles.stop}
				/>
			</View>
		);
	}

	if (!canWrite) return null;

	return (
		<>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel="Iniciar temporizador"
				disabled={timer.isBusy || timer.isLoading}
				onPress={() => setPicking(true)}
				android_ripple={{ color: color.well }}
				style={styles.idle}
			>
				<Play size={18} color={color.amarillo} fill={color.amarillo} />
				<Txt style={styles.idleText}>Iniciar temporizador</Txt>
				<Txt
					variant="title"
					maxFontSizeMultiplier={1.2}
					style={styles.idleClock}
				>
					00:00:00
				</Txt>
			</Pressable>
			<Sheet
				open={picking}
				onClose={() => setPicking(false)}
				title="¿En qué trabajas?"
			>
				{active.map((p) => (
					<SheetOption
						key={p.id}
						label={p.name}
						leading={
							<View
								style={[styles.swatch, { backgroundColor: inkFor(p).hex }]}
							/>
						}
						onPress={() => {
							setPicking(false);
							timer.start({ project_id: p.id });
						}}
					/>
				))}
				<SheetOption
					label="Sin proyecto"
					leading={
						<View style={[styles.swatch, { backgroundColor: color.paper4 }]} />
					}
					onPress={() => {
						setPicking(false);
						timer.start({});
					}}
				/>
			</Sheet>
		</>
	);
}

const styles = StyleSheet.create({
	running: {
		minHeight: 60,
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		paddingLeft: space.lg,
		paddingRight: space.sm,
		paddingVertical: 6,
		backgroundColor: color.ground,
	},
	bands: { flexDirection: "row" },
	what: { flex: 1, color: color.ground, fontSize: 14, lineHeight: 18 },
	clock: { color: color.ground },
	stop: { paddingHorizontal: space.md },
	idle: {
		minHeight: TOUCH,
		marginHorizontal: space.sm,
		marginVertical: 6,
		borderWidth: 1,
		borderColor: color.amarillo,
		borderRadius: 2,
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		paddingHorizontal: space.md,
	},
	idleText: { flex: 1 },
	idleClock: { color: color.paper4, fontSize: 22 },
	swatch: { width: 14, height: 14 },
});
