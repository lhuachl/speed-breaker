/** La tinta fija de un proyecto: cuadro o etiqueta con texto negro tinta. */
import { StyleSheet, Text, View } from "react-native";
import { inkFor } from "@/lib/inks";
import { color, font } from "./theme";

type Inked = { id: string; name: string; color?: string | null };

export function Swatch({ project }: { project: Inked | null }) {
	return (
		<View
			style={[
				styles.swatch,
				{ backgroundColor: project ? inkFor(project).hex : color.paper4 },
			]}
		/>
	);
}

export function ProjectTag({ project }: { project: Inked }) {
	return (
		<Text
			numberOfLines={1}
			style={[styles.tag, { backgroundColor: inkFor(project).hex }]}
		>
			{project.name}
		</Text>
	);
}

const styles = StyleSheet.create({
	swatch: { width: 14, height: 14 },
	tag: {
		flexShrink: 1,
		color: color.ground,
		fontFamily: font.bold,
		fontSize: 11,
		lineHeight: 14,
		paddingHorizontal: 7,
		paddingVertical: 2,
	},
});
