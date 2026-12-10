/** Carga, error y vacío. Nada gira: la carga es una banda que barre. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
	AccessibilityInfo,
	Animated,
	Easing,
	StyleSheet,
	View,
} from "react-native";
import { describeError } from "@/api/errors";
import { Button } from "./controls";
import { Txt } from "./Txt";
import { color, space } from "./theme";

/** `true` si Android pide quitar animaciones. */
export function useReducedMotion(): boolean {
	const [reduced, setReduced] = useState(false);
	useEffect(() => {
		let alive = true;
		void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
			if (alive) setReduced(Boolean(value));
		});
		const sub = AccessibilityInfo.addEventListener(
			"reduceMotionChanged",
			setReduced,
		);
		return () => {
			alive = false;
			sub?.remove();
		};
	}, []);
	return reduced;
}

export function Skeleton({
	height = 20,
	width = "100%",
}: {
	height?: number;
	width?: number | `${number}%`;
}) {
	const x = useRef(new Animated.Value(0)).current;
	const reduced = useReducedMotion();
	const [w, setW] = useState(0);
	useEffect(() => {
		if (reduced) return;
		const loop = Animated.loop(
			Animated.timing(x, {
				toValue: 1,
				duration: 1400,
				easing: Easing.linear,
				useNativeDriver: true,
			}),
		);
		loop.start();
		return () => loop.stop();
	}, [reduced, x]);
	return (
		<View
			style={[styles.skeleton, { height, width }]}
			onLayout={(e) => setW(e.nativeEvent.layout.width)}
		>
			{reduced || !w ? null : (
				<Animated.View
					style={[
						styles.band,
						{
							width: w * 0.4,
							transform: [
								{
									translateX: x.interpolate({
										inputRange: [0, 1],
										outputRange: [-w * 0.4, w],
									}),
								},
							],
						},
					]}
				/>
			)}
		</View>
	);
}

export function Loading({ label, rows = 3 }: { label: string; rows?: number }) {
	return (
		<View accessible accessibilityLabel={label} style={styles.stack}>
			{Array.from({ length: rows }, (_, i) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: filas de carga sin identidad
				<Skeleton key={i} height={44} />
			))}
		</View>
	);
}

export function ErrorNotice({
	error,
	scope,
	onRetry,
}: {
	error: unknown;
	scope?: string;
	onRetry?: () => void;
}) {
	const described = describeError(error, scope);
	return (
		<View accessibilityRole="alert" style={styles.error}>
			<Txt variant="strong">{described.title}</Txt>
			{described.isServerError && described.requestId ? (
				<Txt variant="small" selectable>
					Código de la petición: {described.requestId}
				</Txt>
			) : null}
			{onRetry ? (
				<Button label="Reintentar" variant="outline" onPress={onRetry} />
			) : null}
		</View>
	);
}

/** Estado vacío que enseña el siguiente paso. */
export function Empty({
	title,
	children,
	action,
}: {
	title: string;
	children: string;
	action?: ReactNode;
}) {
	return (
		<View style={styles.empty}>
			<Txt variant="strong">{title}</Txt>
			<Txt variant="small">{children}</Txt>
			{action}
		</View>
	);
}

const styles = StyleSheet.create({
	skeleton: { backgroundColor: color.well, overflow: "hidden" },
	band: { height: "100%", backgroundColor: "#2e2e38" },
	stack: { gap: space.sm },
	error: {
		gap: space.md,
		borderWidth: 1,
		borderColor: color.fucsia,
		padding: space.lg,
	},
	empty: {
		gap: space.sm,
		borderWidth: 1,
		borderColor: color.rule,
		padding: space.lg,
	},
});
