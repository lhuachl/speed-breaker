import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { type Role, roleName } from "./roles";

const ROLE_INK: Record<Role, string> = {
	owner: "text-ink-amarillo",
	admin: "text-ink-naranja",
	editor: "text-ink-verde",
	viewer: "text-paper-3",
};

/**
 * Rol como sello: contorno y texto en la tinta del rol (los proyectos llevan
 * la tinta de relleno; los roles, solo el trazo, para no confundirlos).
 */
export function RoleBadge({
	role,
	className,
}: {
	role: Role;
	className?: string;
}) {
	return (
		<span
			className={cn(
				"inline-flex items-center border border-current px-1.5 py-0.5 text-[11px] leading-none font-extrabold tracking-[0.08em] whitespace-nowrap uppercase",
				ROLE_INK[role],
				className,
			)}
		>
			{roleName(role)}
		</span>
	);
}

/** Encabezado de cada sección de Ajustes: titular en Anton y una frase que dice para qué sirve. */
export function SectionHeader({
	id,
	title,
	children,
	action,
}: {
	id: string;
	title: string;
	children?: ReactNode;
	action?: ReactNode;
}) {
	return (
		<div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
			<div className="flex min-w-0 flex-col gap-2">
				<h2
					id={id}
					className="display text-[40px] leading-[0.9] sm:text-[52px]"
				>
					{title}
				</h2>
				{children ? (
					<p className="max-w-[64ch] text-paper-2">{children}</p>
				) : null}
			</div>
			{action}
		</div>
	);
}

/**
 * Estado de permiso: qué puede ver o hacer con su rol y quién puede hacer el
 * resto. No es un error: es la explicación de por qué no hay controles.
 */
export function ReadOnlyNotice({
	role,
	children,
}: {
	role: Role | null | undefined;
	children: ReactNode;
}) {
	return (
		<div
			className="flex max-w-2xl items-start gap-3 border border-rule p-4 text-sm"
			data-testid="read-only-notice"
		>
			<LockIcon
				aria-hidden="true"
				className="mt-0.5 size-4 shrink-0 text-paper-3"
			/>
			<div className="flex flex-col gap-1.5">
				<p className="font-semibold text-paper">
					Solo lectura
					{role ? (
						<>
							{" "}
							· tu rol es <RoleBadge role={role} className="ml-1" />
						</>
					) : null}
				</p>
				<p className="text-paper-2">{children}</p>
			</div>
		</div>
	);
}

/** Filas de carga de una tabla: bandas de tinta con la forma de las filas. */
export function TableSkeleton({
	rows = 3,
	label,
}: {
	rows?: number;
	label: string;
}) {
	return (
		<div role="status" aria-label={label} className="flex flex-col">
			{Array.from({ length: rows }, (_, i) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: filas fijas de relleno
					key={i}
					className="flex items-center gap-4 border-b border-rule-soft py-3.5"
				>
					<Skeleton className="h-4 w-40" />
					<Skeleton className="hidden h-4 w-56 sm:block" />
					<Skeleton className="ml-auto h-4 w-16" />
				</div>
			))}
		</div>
	);
}

/** «Cargar más» al final de una lista paginada por cursor. */
export function LoadMore({
	hasNextPage,
	isFetchingNextPage,
	onLoadMore,
}: {
	hasNextPage: boolean;
	isFetchingNextPage: boolean;
	onLoadMore: () => void;
}) {
	if (!hasNextPage) return null;
	return (
		<div className="pt-4">
			<Button
				variant="outline"
				size="sm"
				onClick={onLoadMore}
				disabled={isFetchingNextPage}
			>
				{isFetchingNextPage ? "Cargando…" : "Cargar más"}
			</Button>
		</div>
	);
}

/**
 * Confirmación de una acción que no se deshace (quitar, revocar, salir). Se
 * queda abierta mientras la acción corre y la cierra quien la usa al terminar.
 */
export function ConfirmDialog({
	open,
	onOpenChange,
	title,
	description,
	confirmLabel,
	pendingLabel,
	pending,
	onConfirm,
	error,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	description: ReactNode;
	confirmLabel: string;
	pendingLabel: string;
	pending: boolean;
	onConfirm: () => void;
	error?: ReactNode;
}) {
	return (
		<AlertDialog
			open={open}
			onOpenChange={(next) => !pending && onOpenChange(next)}
		>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle className="display text-3xl leading-none font-normal">
						{title}
					</AlertDialogTitle>
					<AlertDialogDescription asChild>
						<div className="text-sm text-paper-2">{description}</div>
					</AlertDialogDescription>
				</AlertDialogHeader>
				{error}
				<AlertDialogFooter>
					<AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
					<Button variant="destructive" onClick={onConfirm} disabled={pending}>
						{pending ? pendingLabel : confirmLabel}
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/** Estado del confirmador: qué elemento se va a tocar y su error, en un solo hook. */
export function useConfirm<T>() {
	const [target, setTarget] = useState<T | null>(null);
	return {
		target,
		open: target !== null,
		ask: (value: T) => setTarget(value),
		close: () => setTarget(null),
	};
}

const DATE = new Intl.DateTimeFormat("es-ES", {
	day: "numeric",
	month: "short",
	year: "numeric",
});

/** «4 dic 2026» (en la zona del navegador: es una fecha de alta, no un corte de informe). */
export function formatDay(iso: string | null | undefined): string {
	if (!iso) return "";
	return DATE.format(new Date(iso)).replace(".", "");
}
