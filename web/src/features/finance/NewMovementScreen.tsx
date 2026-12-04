import { island } from "@/components/shell/Providers";
import { Skeleton } from "@/components/ui/skeleton";
import { useMounted } from "@/hooks/use-mounted";
import { todayIn } from "@/lib/time";
import {
	FinanceFrame,
	ReadOnlyNotice,
	ScreenTitle,
} from "./components/FinanceFrame";
import { isMovementTab, MovementForm } from "./components/MovementForm";
import { useSearchState } from "./url";

/** Nuevo movimiento: `?tipo=ingreso|gasto|transferencia|cambio&cuenta=<id>`. */
function NewMovementScreen({ ws }: { ws: string }) {
	const mounted = useMounted();
	const [params, setParams] = useSearchState();
	const tab = isMovementTab(params.tipo) ? params.tipo : "gasto";
	return (
		<FinanceFrame ws={ws} section="nuevo">
			{({ timeZone, writable }) => (
				<div className="flex flex-col gap-6 p-4 sm:p-7">
					<ScreenTitle title="Nuevo movimiento" />
					{!writable ? (
						<ReadOnlyNotice />
					) : mounted ? (
						<MovementForm
							ws={ws}
							today={todayIn(timeZone)}
							timeZone={timeZone}
							initialTab={tab}
							initialAccount={params.cuenta}
							onTabChange={(next) => setParams({ tipo: next })}
						/>
					) : (
						<Skeleton className="h-[420px] w-full max-w-[720px]" />
					)}
				</div>
			)}
		</FinanceFrame>
	);
}

export default island(NewMovementScreen);
