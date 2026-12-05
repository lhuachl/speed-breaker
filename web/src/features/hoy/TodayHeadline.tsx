import { formatHoursMinutes, formatLongDate } from "@/lib/time";

interface TodayHeadlineProps {
	now: Date;
	timeZone: string;
	totalSeconds: number;
	/** `false` mientras carga: la cifra se sustituye por un hueco del mismo tamaño. */
	ready: boolean;
	/**
	 * `false` en una cuenta sin proyectos ni horas: un «0:00» a 200 px sería lo
	 * más ruidoso de la pantalla y empujaría el primer paso fuera de la vista.
	 */
	showFigure?: boolean;
}

/**
 * HOY y las horas del día a escala de cartel. La fecha y la zona van junto a la
 * palabra HOY, no encima: el titular no lleva antetítulo.
 */
export function TodayHeadline({
	now,
	timeZone,
	totalSeconds,
	ready,
	showFigure = true,
}: TodayHeadlineProps) {
	const hours = formatHoursMinutes(totalSeconds);
	return (
		<div>
			<div className="flex flex-wrap items-end gap-x-5 gap-y-2">
				<h1 className="display text-[76px] leading-[0.82] tracking-[-0.01em] sm:text-[104px] xl:text-[132px]">
					Hoy
				</h1>
				<p className="flex flex-col pb-1 text-[13px] leading-snug">
					<span className="font-semibold text-paper">
						{formatLongDate(now, timeZone)}
					</span>
					<span className="text-paper-4">{timeZone.replaceAll("_", " ")}</span>
				</p>
			</div>
			{!showFigure ? null : ready ? (
				<p
					className="display ink-bands tabular mt-1.5 w-fit text-[120px] leading-[0.8] sm:text-[160px] xl:text-[200px]"
					data-testid="today-hours"
				>
					<span className="sr-only">Horas registradas hoy: </span>
					{hours}
				</p>
			) : (
				<div className="skeleton-ink mt-3 h-[96px] w-[240px] sm:h-[128px] xl:h-[160px] xl:w-[380px]" />
			)}
		</div>
	);
}
