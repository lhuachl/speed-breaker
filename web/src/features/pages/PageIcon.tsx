import {
	BookOpenIcon,
	BriefcaseIcon,
	CalendarIcon,
	FileTextIcon,
	FlagIcon,
	LightbulbIcon,
	ListChecksIcon,
	type LucideIcon,
	NotebookIcon,
	ReceiptIcon,
	StarIcon,
	UsersIcon,
	WalletIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Iconos de página. La API guarda un texto corto (`icon`, hasta 32
 * caracteres): la web guarda el nombre de un icono de esta lista y pinta
 * cualquier otro valor (por ejemplo, uno puesto con la API) como texto.
 */
export const PAGE_ICONS: { name: string; label: string; icon: LucideIcon }[] = [
	{ name: "file-text", label: "Documento", icon: FileTextIcon },
	{ name: "notebook", label: "Cuaderno", icon: NotebookIcon },
	{ name: "briefcase", label: "Cliente", icon: BriefcaseIcon },
	{ name: "users", label: "Reunión", icon: UsersIcon },
	{ name: "list-checks", label: "Pendientes", icon: ListChecksIcon },
	{ name: "calendar", label: "Agenda", icon: CalendarIcon },
	{ name: "lightbulb", label: "Idea", icon: LightbulbIcon },
	{ name: "receipt", label: "Factura", icon: ReceiptIcon },
	{ name: "wallet", label: "Finanzas", icon: WalletIcon },
	{ name: "flag", label: "Meta", icon: FlagIcon },
	{ name: "book-open", label: "Lectura", icon: BookOpenIcon },
	{ name: "star", label: "Destacada", icon: StarIcon },
];

const BY_NAME = new Map(PAGE_ICONS.map((i) => [i.name, i]));

export function PageIcon({
	icon,
	className,
}: {
	icon: string | null | undefined;
	className?: string;
}) {
	const known = icon ? BY_NAME.get(icon) : undefined;
	if (known) {
		return (
			<known.icon
				aria-hidden="true"
				className={cn("size-4 shrink-0", className)}
			/>
		);
	}
	if (icon) {
		return (
			<span
				aria-hidden="true"
				className={cn("shrink-0 leading-none", className)}
			>
				{icon}
			</span>
		);
	}
	return (
		<FileTextIcon
			aria-hidden="true"
			className={cn("size-4 shrink-0 text-paper-4", className)}
		/>
	);
}
