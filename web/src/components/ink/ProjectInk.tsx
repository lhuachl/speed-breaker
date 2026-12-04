import type { CSSProperties, ReactNode } from "react";
import { type InkSource, inkFor, ON_INK } from "@/lib/inks";
import { cn } from "@/lib/utils";

type Variant = "swatch" | "tag" | "text";

interface ProjectInkProps {
	project: InkSource & { name?: string };
	/**
	 * - `swatch`: cuadro de tinta de 14 px (riel, leyendas).
	 * - `tag`: el nombre sobre su tinta, en negro (tablas).
	 * - `text`: el nombre en su tinta sobre negro.
	 */
	variant?: Variant;
	children?: ReactNode;
	className?: string;
}

/**
 * La tinta fija de un proyecto. Úsalo en todas partes donde aparezca un
 * proyecto: así su color es el mismo en cada vista (contrato de dirección).
 */
export function ProjectInk({
	project,
	variant = "swatch",
	children,
	className,
}: ProjectInkProps) {
	const ink = inkFor(project);
	const label = children ?? project.name;

	if (variant === "swatch") {
		return (
			<span
				aria-hidden="true"
				data-ink={ink.name}
				className={cn("inline-block size-3.5 shrink-0", className)}
				style={{ background: ink.cssVar }}
			/>
		);
	}

	if (variant === "tag") {
		return (
			<span
				data-ink={ink.name}
				className={cn(
					"inline-block max-w-full truncate px-[7px] py-[2px] align-middle text-[11px] font-extrabold leading-tight",
					className,
				)}
				style={{ background: ink.cssVar, color: ON_INK } as CSSProperties}
			>
				{label}
			</span>
		);
	}

	return (
		<span
			data-ink={ink.name}
			className={className}
			style={{ color: ink.cssVar }}
		>
			{label}
		</span>
	);
}
