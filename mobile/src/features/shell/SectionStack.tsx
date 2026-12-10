import { Stack } from "expo-router";
import { color } from "@/ui/theme";

/** Pila de una pestaña, con deslizamiento horizontal. */
export function SectionStack() {
	return (
		<Stack
			screenOptions={{
				headerShown: false,
				animation: "slide_from_right",
				contentStyle: { backgroundColor: color.ground },
			}}
		/>
	);
}
