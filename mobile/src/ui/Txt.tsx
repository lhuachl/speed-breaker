import { StyleSheet, Text, type TextProps } from "react-native";
import { color, font } from "./theme";

/**
 * Escala tipográfica. Anton solo en mayúsculas y para lo impreso a escala de
 * cartel; Archivo para todo lo demás. Los tamaños siguen la escala de fuente
 * del sistema; los carteles la limitan para no salirse de la pantalla.
 */
const styles = StyleSheet.create({
	headline: {
		fontFamily: font.display,
		fontSize: 52,
		lineHeight: 66,
		textTransform: "uppercase",
		color: color.paper,
	},
	title: {
		fontFamily: font.display,
		fontSize: 26,
		lineHeight: 34,
		textTransform: "uppercase",
		color: color.paper,
	},
	body: {
		fontFamily: font.body,
		fontSize: 15,
		lineHeight: 22,
		color: color.paper,
	},
	strong: {
		fontFamily: font.semibold,
		fontSize: 15,
		lineHeight: 22,
		color: color.paper,
	},
	small: {
		fontFamily: font.body,
		fontSize: 13,
		lineHeight: 18,
		color: color.paper3,
	},
	label: {
		fontFamily: font.semibold,
		fontSize: 11,
		lineHeight: 15,
		letterSpacing: 1.3,
		textTransform: "uppercase",
		color: color.paper4,
	},
});

export type TxtVariant = keyof typeof styles;

export function Txt({
	variant = "body",
	style,
	...props
}: TextProps & { variant?: TxtVariant }) {
	const poster = variant === "headline" || variant === "title";
	return (
		<Text
			maxFontSizeMultiplier={poster ? 1.3 : undefined}
			accessibilityRole={poster ? "header" : undefined}
			{...props}
			style={[styles[variant], { fontVariant: ["tabular-nums"] }, style]}
		/>
	);
}
