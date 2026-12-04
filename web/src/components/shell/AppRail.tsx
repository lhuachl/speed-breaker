import { usePathname } from "@/lib/navigation";
import { island } from "./Providers";
import { RailContent } from "./RailContent";

/** Riel negro de 232 px (escritorio). En < 1024 px lo sustituye el panel de la barra superior. */
function AppRail({ ws, initialPath }: { ws: string; initialPath: string }) {
	const pathname = usePathname(initialPath);
	return <RailContent ws={ws} pathname={pathname} />;
}

export default island(AppRail);
