import { useNow } from "@/hooks/use-mounted";

/** «Ahora allí: jueves 4 dic, 14:32»: la hora local de una zona, para confirmar que es la correcta. */
export function ZoneClock({ zone }: { zone: string }) {
	const now = useNow(30_000);
	let text: string;
	try {
		text = new Intl.DateTimeFormat("es-ES", {
			timeZone: zone,
			weekday: "long",
			day: "numeric",
			month: "short",
			hour: "2-digit",
			minute: "2-digit",
		})
			.format(now)
			.replace(".", "");
	} catch {
		return <span>Zona desconocida</span>;
	}
	return (
		<span>
			Ahora allí: <span className="tabular text-paper">{text}</span>
		</span>
	);
}
