import { SlidersHorizontalIcon } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { Project } from "@/hooks/use-projects";
import {
	type CapacitySlice,
	capacityCells,
	MAX_CAPACITY_HOURS,
	MIN_CAPACITY_HOURS,
} from "@/lib/capacity";
import { inkFor, NO_PROJECT_FILL } from "@/lib/inks";
import { formatDurationWords } from "@/lib/time";

interface CapacityBarProps {
	slices: CapacitySlice[];
	capacityHours: number;
	totalSeconds: number;
	projectsById: Map<string, Project>;
	onCapacityChange: (hours: number) => void;
}

/**
 * Capacidad del día como cinta de celdas de una hora: cada proyecto llena su
 * parte con su tinta, en el orden en que se trabajó.
 */
export function CapacityBar({
	slices,
	capacityHours,
	totalSeconds,
	projectsById,
	onCapacityChange,
}: CapacityBarProps) {
	const id = useId();
	const { cells, overflowSeconds } = capacityCells(slices, capacityHours);
	const fill = (projectId: string | null) => {
		const project = projectId ? projectsById.get(projectId) : undefined;
		return project ? inkFor(project).cssVar : NO_PROJECT_FILL;
	};

	return (
		<div className="flex flex-col gap-1.5">
			<div
				className="mt-[18px] flex gap-[2px]"
				role="img"
				aria-label={`${formatDurationWords(totalSeconds)} de ${capacityHours} h de capacidad`}
			>
				{cells.map((cell, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: cada celda es una hora fija del día y nunca se reordena
					<span key={index} className="flex h-[18px] flex-1 bg-well">
						{cell.parts.map((part) => (
							<span
								key={part.projectId ?? "none"}
								className="h-full"
								style={{
									width: `${part.fraction * 100}%`,
									background: fill(part.projectId),
								}}
							/>
						))}
					</span>
				))}
			</div>
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
				<span className="label-caps tabular">
					{formatDurationWords(totalSeconds)} de {capacityHours} h de capacidad
					{overflowSeconds > 0 ? (
						<span className="text-ink-naranja">
							{" "}
							· {formatDurationWords(overflowSeconds)} de más
						</span>
					) : null}
				</span>
				<Popover>
					<PopoverTrigger asChild>
						<Button
							variant="ghost"
							size="xs"
							aria-label="Cambiar la capacidad del día"
						>
							<SlidersHorizontalIcon aria-hidden="true" />
							Ajustar
						</Button>
					</PopoverTrigger>
					<PopoverContent align="start" className="w-72">
						<div className="flex flex-col gap-3">
							<Label htmlFor={`${id}-cap`}>Capacidad del día</Label>
							<div className="flex items-center gap-3">
								<input
									id={`${id}-cap`}
									type="range"
									min={MIN_CAPACITY_HOURS}
									max={MAX_CAPACITY_HOURS}
									step={1}
									value={capacityHours}
									onChange={(e) => onCapacityChange(Number(e.target.value))}
									className="flex-1 accent-[var(--ink-amarillo)]"
									aria-valuetext={`${capacityHours} horas`}
								/>
								<span className="display tabular w-12 text-right text-2xl">
									{capacityHours} h
								</span>
							</div>
							<p className="text-xs text-paper-3">
								Ajuste personal para este workspace: te acompaña en cualquier
								dispositivo.
							</p>
						</div>
					</PopoverContent>
				</Popover>
			</div>
		</div>
	);
}
