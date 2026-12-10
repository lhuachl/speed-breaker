/** Capturar: dinero o tiempo, en pocos toques. */
import { useState } from "react";
import { View } from "react-native";
import { useWorkspace } from "@/state/workspace";
import { Segmented } from "@/ui/controls";
import { Screen } from "@/ui/layout";
import { Txt } from "@/ui/Txt";
import { MoneyForm } from "./MoneyForm";
import { TimeForm } from "./TimeForm";

type Tab = "gasto" | "ingreso" | "transferencia" | "tiempo";

const TABS = [
	["gasto", "Gasto"],
	["ingreso", "Ingreso"],
	["transferencia", "Transferir"],
	["tiempo", "Tiempo"],
] as const;

export function CaptureScreen() {
	const { ws } = useWorkspace();
	const [tab, setTab] = useState<Tab>("gasto");
	// El formulario de dinero es uno: al cambiar de tipo conserva el importe y
	// la clave del intento. El de tiempo se oculta sin perder lo escrito.
	const [money, setMoney] = useState<Exclude<Tab, "tiempo">>("gasto");
	return (
		<Screen>
			<Txt variant="headline">Capturar</Txt>
			<Segmented
				label="Qué registrar"
				options={TABS}
				value={tab}
				onChange={(next) => {
					setTab(next);
					if (next !== "tiempo") setMoney(next);
				}}
			/>
			<View key={ws}>
				<View style={{ display: tab === "tiempo" ? "none" : "flex" }}>
					<MoneyForm kind={money} />
				</View>
				<View style={{ display: tab === "tiempo" ? "flex" : "none" }}>
					<TimeForm />
				</View>
			</View>
		</Screen>
	);
}
