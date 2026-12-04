import { island } from "@/components/shell/Providers";
import {
	FinanceFrame,
	ReadOnlyNotice,
	ScreenTitle,
} from "./components/FinanceFrame";
import { LedgerView } from "./components/LedgerView";

/** Movimientos: el ledger entero con filtros, detalle y reversos. */
function LedgerScreen({ ws }: { ws: string }) {
	return (
		<FinanceFrame ws={ws} section="movimientos">
			{({ timeZone, writable }) => (
				<div className="flex flex-col gap-6 p-4 sm:p-7">
					<ScreenTitle
						title="Movimientos"
						aside={
							<>
								Días de {timeZone.replaceAll("_", " ")}. Corregir es revertir:
								los importes registrados no se editan.
							</>
						}
					/>
					{!writable ? <ReadOnlyNotice /> : null}
					<LedgerView ws={ws} timeZone={timeZone} writable={writable} />
				</div>
			)}
		</FinanceFrame>
	);
}

export default island(LedgerScreen);
