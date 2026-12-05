import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from "lucide-react";
import { type SubmitEvent, useId, useState } from "react";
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
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
	roleLabel,
	useCreateWorkspace,
	useWorkspaces,
} from "@/hooks/use-workspaces";
import { type DescribedError, describeError } from "@/lib/errors";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";

/** Selector de workspace del riel: nombre, rol y «Crear workspace». */
export function WorkspaceSwitcher({ ws }: { ws: string }) {
	const { data, isLoading } = useWorkspaces();
	const [creating, setCreating] = useState(false);
	const current = data?.find((w) => w.id === ws);

	if (isLoading) return <Skeleton className="h-[42px] w-full" />;

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						className="flex w-full items-center justify-between gap-2 border border-rule px-3 py-2 text-left font-semibold text-paper hover:border-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-amarillo"
						aria-label={`Workspace: ${current?.name ?? "desconocido"}. Cambiar de workspace`}
					>
						{/* El nombre ocupa todo el ancho (hasta dos líneas); el rol va debajo. */}
						<span className="flex min-w-0 flex-col gap-0.5">
							<span className="line-clamp-2 leading-snug break-words">
								{current?.name ?? "Workspace"}
							</span>
							<span className="text-[11px] leading-tight font-bold tracking-[0.08em] text-ink-verde uppercase">
								{roleLabel(current?.role)}
							</span>
						</span>
						<ChevronsUpDownIcon
							aria-hidden="true"
							className="size-3.5 shrink-0 text-paper-4"
						/>
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent
					align="start"
					className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-56"
				>
					<DropdownMenuLabel className="label-caps">
						Tus workspaces
					</DropdownMenuLabel>
					{(data ?? []).map((w) => (
						<DropdownMenuItem key={w.id} asChild>
							<a
								href={routes.hoy(w.id)}
								className="flex items-center justify-between gap-2"
							>
								<span className="truncate">{w.name}</span>
								<span className="flex items-center gap-1.5 text-[11px] text-paper-3 uppercase">
									{roleLabel(w.role)}
									{w.id === ws ? (
										<CheckIcon
											aria-label="actual"
											className="size-3.5 text-ink-amarillo"
										/>
									) : null}
								</span>
							</a>
						</DropdownMenuItem>
					))}
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={() => setCreating(true)}>
						<PlusIcon aria-hidden="true" />
						Crear workspace
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
		</>
	);
}

function CreateWorkspaceDialog({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const id = useId();
	const [name, setName] = useState("");
	const [error, setError] = useState<DescribedError | null>(null);
	const create = useCreateWorkspace();

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setError(null);
		create.mutate(name.trim(), {
			onSuccess: (workspace) => {
				onOpenChange(false);
				setName("");
				void go(routes.hoy(workspace.id));
			},
			onError: (err) => setError(describeError(err, "workspaces.create")),
		});
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<form onSubmit={submit} className="flex flex-col gap-5" noValidate>
					<DialogHeader>
						<DialogTitle className="display text-3xl">
							Nuevo workspace
						</DialogTitle>
						<DialogDescription className="text-paper-3">
							Un espacio compartido con sus propios proyectos, páginas y
							finanzas. Toma tu zona horaria; podrás cambiarla en Ajustes.
						</DialogDescription>
					</DialogHeader>
					<div className="flex flex-col gap-2">
						<Label htmlFor={`${id}-name`}>Nombre</Label>
						<Input
							id={`${id}-name`}
							value={name}
							onChange={(e) => setName(e.target.value)}
							maxLength={120}
							required
							autoComplete="off"
							aria-invalid={Boolean(error?.fields.name)}
							aria-describedby={`${id}-name-msg`}
						/>
						<FieldMessage id={`${id}-name-msg`} error={error?.fields.name} />
					</div>
					<FormError
						error={
							error && Object.keys(error.fields).length === 0 ? error : null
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
						<Button type="submit" disabled={!name.trim() || create.isPending}>
							{create.isPending ? "Creando…" : "Crear workspace"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
