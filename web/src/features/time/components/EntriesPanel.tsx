import { useState } from "react";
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
import type { Project } from "@/hooks/use-projects";
import type { TimeEntry } from "@/hooks/use-timer";
import { describeError } from "@/lib/errors";
import { formatDurationWords } from "@/lib/time";
import { useDeleteEntry, useUpdateEntry } from "../hooks";
import { EntryDialog } from "./EntryDialog";
import { EntryList } from "./EntryList";

interface EntriesPanelProps {
	ws: string;
	entries: TimeEntry[];
	projects: Project[];
	projectsById: Map<string, Project>;
	timeZone: string;
	today: string;
	writable: boolean;
	memberName?: Map<string, string>;
	hideProject?: boolean;
}

/** Lista de entradas con su edición, borrado (con confirmación) y facturable. */
export function EntriesPanel({
	ws,
	entries,
	projects,
	projectsById,
	timeZone,
	today,
	writable,
	memberName,
	hideProject,
}: EntriesPanelProps) {
	const [editing, setEditing] = useState<TimeEntry | null>(null);
	const [deleting, setDeleting] = useState<TimeEntry | null>(null);
	const update = useUpdateEntry(ws);
	const remove = useDeleteEntry(ws);

	return (
		<>
			<EntryList
				ws={ws}
				entries={entries}
				timeZone={timeZone}
				projectsById={projectsById}
				writable={writable}
				memberName={memberName}
				hideProject={hideProject}
				onEdit={setEditing}
				onDelete={setDeleting}
				onToggleBillable={(entry, billable) =>
					update.mutate(
						{ id: entry.id, changes: { billable } },
						{
							onError: (e) =>
								toast.error(describeError(e, "time.update").title),
						},
					)
				}
			/>
			<EntryDialog
				ws={ws}
				open={editing !== null}
				onOpenChange={(open) => !open && setEditing(null)}
				entry={editing}
				projects={projects}
				timeZone={timeZone}
				today={today}
			/>
			<Dialog
				open={deleting !== null}
				onOpenChange={(open) => !open && setDeleting(null)}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle className="display text-3xl">
							¿Eliminar la entrada?
						</DialogTitle>
						<DialogDescription className="text-paper-2">
							{deleting
								? `Se borran ${formatDurationWords(deleting.duration_seconds)} de tiempo registrado${
										deleting.running ? " y se detiene el temporizador" : ""
									}. No se puede deshacer.`
								: null}
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="ghost" onClick={() => setDeleting(null)}>
							Conservarla
						</Button>
						<Button
							variant="destructive"
							disabled={remove.isPending}
							onClick={() =>
								deleting &&
								remove.mutate(deleting.id, {
									onSuccess: () => {
										toast.success("Entrada eliminada.");
										setDeleting(null);
									},
									onError: (e) =>
										toast.error(describeError(e, "time.delete").title),
								})
							}
						>
							{remove.isPending ? "Eliminando…" : "Eliminar entrada"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
