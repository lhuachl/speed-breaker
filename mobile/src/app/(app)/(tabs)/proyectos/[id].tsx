import { useLocalSearchParams } from "expo-router";
import { ProjectScreen } from "@/features/projects/ProjectScreen";

export default function Route() {
	const { id } = useLocalSearchParams<{ id: string }>();
	return <ProjectScreen key={id} id={id} />;
}
