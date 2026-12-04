import { type SubmitEvent, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { type Project, useProjects } from "@/hooks/use-projects";
import { type DescribedError, describeError } from "@/lib/errors";
import { inkFor } from "@/lib/inks";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import { useCreateTask } from "../hooks";

interface QuickTaskDialogProps {
	ws: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Proyecto preseleccionado. */
	projectId?: string | null;
}

/** Nueva tarea desde la paleta ⌘K: elegir proyecto y título, y abrir el proyecto. */
export function QuickTaskDialog({
	ws,
	open,
	onOpenChange,
	projectId,
}: QuickTaskDialogProps) {
	const id = useId();
	const projects = useProjects(ws, "active");
	const [project, setProject] = useState(projectId ?? "");
	const [title, setTitle] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [apiError, setApiError] = useState<DescribedError | null>(null);
	const create = useCreateTask(ws, project);

	useEffect(() => {
		if (open) {
			setProject(projectId ?? "");
			setTitle("");
			setError(null);
			setApiError(null);
		}
	}, [open, projectId]);

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setApiError(null);
		if (!project) return setError("Elige el proyecto de la tarea.");
		if (!title.trim()) return setError("Escribe el título de la tarea.");
		setError(null);
		create.mutate(
			{ title: title.trim() },
			{
				onSuccess: () => {
					toast.success("Tarea creada.");
					onOpenChange(false);
					void go(`${routes.project(ws, project)}?tab=tareas`);
				},
				onError: (e) => setApiError(describeError(e, "tasks.create")),
			},
		);
	};

	const list: Project[] = projects.data ?? [];

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="grid-cols-[minmax(0,1fr)]">
				<DialogHeader>
					<DialogTitle className="display text-3xl">Nueva tarea</DialogTitle>
					<DialogDescription className="text-paper-3">
						La tarea se crea al final de la lista del proyecto.
					</DialogDescription>
				</DialogHeader>
				<form onSubmit={submit} noValidate className="flex flex-col gap-4">
					<div className="flex flex-col gap-2">
						<Label htmlFor={`${id}-project`}>Proyecto</Label>
						<Select value={project} onValueChange={setProject}>
							<SelectTrigger id={`${id}-project`} className="w-full">
								<SelectValue
									placeholder={
										projects.isLoading
											? "Cargando…"
											: list.length
												? "Elegir proyecto"
												: "No hay proyectos activos"
									}
								/>
							</SelectTrigger>
							<SelectContent className="max-h-72">
								{list.map((p) => (
									<SelectItem key={p.id} value={p.id}>
										<span
											aria-hidden="true"
											className="size-3"
											style={{ background: inkFor(p).cssVar }}
										/>
										{p.name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<div className="flex flex-col gap-2">
						<Label htmlFor={`${id}-title`}>Título</Label>
						<Input
							id={`${id}-title`}
							value={title}
							onChange={(e) => setTitle(e.target.value)}
							maxLength={500}
							autoComplete="off"
							aria-invalid={Boolean(error || apiError?.fields.title)}
							aria-describedby={`${id}-msg`}
						/>
						<FieldMessage
							id={`${id}-msg`}
							error={error ?? apiError?.fields.title}
						/>
					</div>
					<FormError
						error={
							apiError && Object.keys(apiError.fields).length === 0
								? apiError
								: null
						}
					/>
					<DialogFooter>
						<Button
							type="button"
							variant="ghost"
							onClick={() => onOpenChange(false)}
						>
							Cancelar
						</Button>
						<Button type="submit" disabled={create.isPending}>
							{create.isPending ? "Creando…" : "Crear tarea"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
