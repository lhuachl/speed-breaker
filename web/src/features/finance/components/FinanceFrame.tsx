import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
import { Button } from "@/components/ui/button";
import { canWrite, useWorkspace } from "@/hooks/use-workspaces";
import { cn } from "@/lib/utils";
import { financeRoutes } from "../routes";

export type FinanceSection =
	| "resumen"
	| "movimientos"
	| "cuentas"
	| "presupuestos"
	| "categorias"
	| "divisas"
	| "nuevo";

const SECTIONS: {
	id: FinanceSection;
	label: string;
	href: (ws: string) => string;
}[] = [
	{ id: "resumen", label: "Resumen", href: financeRoutes.overview },
	{
		id: "movimientos",
		label: "Movimientos",
		href: (ws) => financeRoutes.ledger(ws),
	},
	{ id: "cuentas", label: "Cuentas", href: financeRoutes.accounts },
	{ id: "presupuestos", label: "Presupuestos", href: financeRoutes.budgets },
	{ id: "categorias", label: "Categorías", href: financeRoutes.categories },
	{
		id: "divisas",
		label: "Divisas",
		href: (ws) => financeRoutes.currencies(ws),
	},
];

export interface FinanceContext {
	timeZone: string;
	writable: boolean;
	role: string;
}

interface FinanceFrameProps {
	ws: string;
	section: FinanceSection;
	children: (context: FinanceContext) => ReactNode;
}

/**
 * Marco de cada pantalla de Finanzas: navegación del área (pestañas estándar)
 * con «Nuevo movimiento» a la derecha, y el workspace resuelto (zona horaria y
 * rol). Un workspace ajeno pinta `WorkspaceMissing`.
 */
export function FinanceFrame({ ws, section, children }: FinanceFrameProps) {
	const { workspace, notFound, error, refetch, isLoading } = useWorkspace(ws);

	if (notFound) return <WorkspaceMissing />;
	if (error) {
		return (
			<div className="p-4 sm:p-7">
				<ErrorNotice error={error} onRetry={() => refetch()} />
			</div>
		);
	}

	const writable = canWrite(workspace?.role);

	return (
		<div className="flex min-w-0 flex-col">
			<div className="flex items-stretch gap-3 border-b border-rule px-4 sm:px-7">
				<nav
					aria-label="Secciones de Finanzas"
					className="-mb-px min-w-0 flex-1 overflow-x-auto"
				>
					<ul className="flex w-max">
						{SECTIONS.map((item) => {
							const active = item.id === section;
							return (
								<li key={item.id}>
									<a
										href={item.href(ws)}
										aria-current={active ? "page" : undefined}
										className={cn(
											"flex h-12 items-center border-b-2 px-3 text-sm font-semibold whitespace-nowrap transition-colors duration-150",
											active
												? "border-ink-amarillo text-paper"
												: "border-transparent text-paper-3 hover:text-paper",
										)}
									>
										{item.label}
									</a>
								</li>
							);
						})}
					</ul>
				</nav>
				{writable && section !== "nuevo" ? (
					<div className="hidden items-center sm:flex">
						<Button asChild size="sm">
							<a href={financeRoutes.newMovement(ws)}>
								<PlusIcon aria-hidden="true" />
								Nuevo movimiento
							</a>
						</Button>
					</div>
				) : null}
			</div>
			{isLoading || !workspace ? (
				<FrameSkeleton />
			) : (
				children({
					timeZone: workspace.timezone ?? "UTC",
					writable,
					role: workspace.role ?? "viewer",
				})
			)}
			{writable && section !== "nuevo" ? (
				<a
					href={financeRoutes.newMovement(ws)}
					className="fixed right-4 bottom-[76px] z-20 flex size-14 items-center justify-center bg-ink-amarillo text-ground sm:hidden"
					aria-label="Nuevo movimiento"
				>
					<PlusIcon aria-hidden="true" className="size-6" />
				</a>
			) : null}
		</div>
	);
}

function FrameSkeleton() {
	return (
		<div
			className="flex flex-col gap-4 p-4 sm:p-7"
			role="status"
			aria-label="Cargando Finanzas"
		>
			<div className="skeleton-ink h-[72px] w-[280px]" />
			<div className="skeleton-ink h-[120px] w-full max-w-[620px]" />
		</div>
	);
}

/** Aviso para el rol lector: ve todo, no cambia nada. */
export function ReadOnlyNotice({ className }: { className?: string }) {
	return (
		<p
			className={cn(
				"border border-rule px-4 py-3 text-sm text-paper-3",
				className,
			)}
		>
			Tu rol en este workspace es de lectura: puedes ver cuentas, movimientos y
			presupuestos, pero no registrar ni corregir nada.
		</p>
	);
}

/** Titular de pantalla en Anton, con su texto de apoyo al lado (nunca encima). */
export function ScreenTitle({
	title,
	aside,
	actions,
}: {
	title: string;
	aside?: ReactNode;
	actions?: ReactNode;
}) {
	return (
		<div className="flex flex-wrap items-end gap-x-5 gap-y-3">
			<h1 className="display text-[56px] leading-[0.85] sm:text-[80px] xl:text-[96px]">
				{title}
			</h1>
			{aside ? (
				<div className="pb-1 text-[13px] leading-snug text-paper-3">
					{aside}
				</div>
			) : null}
			{actions ? (
				<div className="ml-auto flex flex-wrap gap-2 pb-1">{actions}</div>
			) : null}
		</div>
	);
}
