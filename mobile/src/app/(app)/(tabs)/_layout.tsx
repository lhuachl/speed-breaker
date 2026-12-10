import { Tabs } from "expo-router/js-tabs";
import { BottomBar, SECTIONS } from "@/features/shell/BottomBar";
import { color } from "@/ui/theme";

export default function TabsLayout() {
	return (
		<Tabs
			tabBar={(props) => <BottomBar {...props} />}
			screenOptions={{
				headerShown: false,
				sceneStyle: { backgroundColor: color.ground },
			}}
		>
			{SECTIONS.map((section) => (
				<Tabs.Screen
					key={section.name}
					name={section.name}
					options={{ title: section.label }}
				/>
			))}
		</Tabs>
	);
}
