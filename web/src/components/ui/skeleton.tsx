import { cn } from "@/lib/utils";

/** Hueco de carga del mundo: una banda que barre, sin spinner. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="skeleton"
			className={cn("skeleton-ink rounded-none", className)}
			{...props}
		/>
	);
}

export { Skeleton };
