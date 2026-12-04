import { Switch as SwitchPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** Interruptor: pista hueca con borde de control; encendido, tinta verde. */
function Switch({
	className,
	...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
	return (
		<SwitchPrimitive.Root
			data-slot="switch"
			className={cn(
				"peer inline-flex h-5 w-9 shrink-0 items-center rounded-sm border border-field bg-transparent p-[2px] transition-colors duration-150 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-ink-verde data-[state=checked]:bg-ink-verde",
				className,
			)}
			{...props}
		>
			<SwitchPrimitive.Thumb
				data-slot="switch-thumb"
				className="pointer-events-none block size-3.5 bg-paper-3 transition-transform duration-150 data-[state=checked]:translate-x-4 data-[state=checked]:bg-ground"
			/>
		</SwitchPrimitive.Root>
	);
}

export { Switch };
