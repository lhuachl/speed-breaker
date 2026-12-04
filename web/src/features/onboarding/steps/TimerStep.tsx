import { PlayIcon } from "lucide-react";
import { useId, useState } from "react";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { useStartTimerFlow } from "@/components/timer/useStartTimerFlow";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { StepProps } from "./types";

/**
 * Arrancar el primer temporizador: el momento en que Speed-Breaker empieza a
 * medir. Desde aquí, la franja de arriba lo muestra en todas las pantallas.
 */
export function TimerStep({ ws, projects, running }: StepProps) {
	const id = useId();
	const flow = useStartTimerFlow(ws);
	const active = projects.filter((p) => p.status === "active");
	const [projectId, setProjectId] = useState(
		active[active.length - 1]?.id ?? "",
	);
	const chosen =
		active.find((p) => p.id === projectId) ?? active[active.length - 1];
	const runningProject = projects.find((p) => p.id === running?.project_id);

	if (running) {
		return (
			<p className="flex flex-wrap items-center gap-2 text-paper">
				Corriendo
				{runningProject ? (
					<>
						{" "}
						en <ProjectInk project={runningProject} variant="tag" />
					</>
				) : null}
				. Lo ves y lo detienes en la franja de arriba, desde cualquier pantalla.
			</p>
		);
	}

	if (!chosen) {
		return (
			<p className="text-paper-2">
				Primero crea un proyecto: el temporizador mide el tiempo de uno.
			</p>
		);
	}

	return (
		<div className="flex flex-col gap-4">
			<p className="max-w-[62ch] text-paper-2">
				Arráncalo ahora, aunque sea un minuto: la franja de arriba se imprime
				con tu proyecto y el cronómetro, y lo detienes cuando quieras. Las horas
				aparecen en Hoy con su tinta.
			</p>
			{active.length > 1 ? (
				<div className="flex max-w-xs flex-col gap-2">
					<Label htmlFor={`${id}-project`}>Proyecto</Label>
					<Select value={chosen.id} onValueChange={setProjectId}>
						<SelectTrigger id={`${id}-project`} className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{active.map((p) => (
								<SelectItem key={p.id} value={p.id}>
									<ProjectInk project={p} />
									{p.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
			) : null}
			<Button
				size="lg"
				className="self-start"
				disabled={flow.isPending}
				onClick={() => flow.start({ project_id: chosen.id, task_id: null })}
			>
				<PlayIcon aria-hidden="true" />
				{flow.isPending ? "Arrancando…" : `Iniciar en ${chosen.name}`}
			</Button>
			{flow.dialog}
		</div>
	);
}
