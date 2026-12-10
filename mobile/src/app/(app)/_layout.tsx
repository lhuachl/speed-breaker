import { Stack } from "expo-router";
import { TimerProvider } from "@/features/timer/TimerProvider";
import { WorkspaceProvider } from "@/state/workspace";
import { color } from "@/ui/theme";

export default function AppLayout() {
	return (
		<WorkspaceProvider>
			<TimerProvider>
				<Stack
					screenOptions={{
						headerShown: false,
						contentStyle: { backgroundColor: color.ground },
					}}
				/>
			</TimerProvider>
		</WorkspaceProvider>
	);
}
