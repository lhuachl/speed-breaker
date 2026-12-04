import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	runningElsewhere,
	type StartTimerInput,
	useStartTimer,
} from "@/hooks/use-timer";
import { useWorkspaces } from "@/hooks/use-workspaces";
import { describeError } from "@/lib/errors";

/**
 * Arrancar el temporizador desde cualquier sitio (franja, paleta, fila de
 * tarea). Si la API responde 409 porque ya hay uno en marcha, ofrece
 * detenerlo y empezar el nuevo; nunca lo detiene sin preguntar.
 *
 * Devuelve `start(input)` y el diálogo de conflicto, que el llamador pinta.
 */
export function useStartTimerFlow(ws: string): {
	start: (input: StartTimerInput) => void;
	isPending: boolean;
	dialog: ReactNode;
} {
	const mutation = useStartTimer(ws);
	const workspaces = useWorkspaces();
	const [conflict, setConflict] = useState<{
		input: StartTimerInput;
		workspaceId: string | null;
	} | null>(null);

	const start = (input: StartTimerInput) => {
		mutation.mutate(
			{ input },
			{
				onError: (error) => {
					const elsewhere = runningElsewhere(error);
					if (elsewhere) {
						setConflict({ input, workspaceId: elsewhere.workspaceId });
						return;
					}
					toast.error(describeError(error, "time.start").title);
				},
			},
		);
	};

	const replace = () => {
		if (!conflict) return;
		mutation.mutate(
			{ input: conflict.input, replaceRunning: true },
			{
				onSuccess: () => setConflict(null),
				onError: (error) => {
					setConflict(null);
					toast.error(describeError(error, "time.start").title);
				},
			},
		);
	};

	const otherName =
		conflict?.workspaceId && conflict.workspaceId !== ws
			? workspaces.data?.find((w) => w.id === conflict.workspaceId)?.name
			: null;

	const dialog = (
		<Dialog
			open={conflict !== null}
			onOpenChange={(open) => !open && setConflict(null)}
		>
			<DialogContent>
				<DialogHeader>
					<DialogTitle className="display text-3xl">
						Ya hay un temporizador en marcha
					</DialogTitle>
					<DialogDescription className="text-paper-3">
						{otherName
							? `Está corriendo en «${otherName}». Solo puede haber uno a la vez.`
							: "Solo puede haber uno a la vez."}{" "}
						Si lo detienes, su tiempo queda guardado hasta ahora y empieza el
						nuevo.
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button variant="ghost" onClick={() => setConflict(null)}>
						Dejarlo como está
					</Button>
					<Button onClick={replace} disabled={mutation.isPending}>
						{mutation.isPending ? "Cambiando…" : "Detenerlo y empezar este"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);

	return { start, isPending: mutation.isPending, dialog };
}
