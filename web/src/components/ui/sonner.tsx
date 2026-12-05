import {
	CircleCheckIcon,
	InfoIcon,
	OctagonXIcon,
	TriangleAlertIcon,
} from "lucide-react";
import type * as React from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/** Avisos efímeros. El mundo es oscuro siempre: no depende del tema del sistema. */
const Toaster = ({ ...props }: ToasterProps) => {
	return (
		<Sonner
			theme="dark"
			className="toaster group"
			position="bottom-right"
			icons={{
				success: <CircleCheckIcon className="size-4 text-ink-verde" />,
				info: <InfoIcon className="size-4 text-ink-cian" />,
				warning: <TriangleAlertIcon className="size-4 text-ink-naranja" />,
				error: <OctagonXIcon className="size-4 text-ink-fucsia" />,
				// Sin spinner (el mundo solo barre en horizontal): una banda que barre.
				loading: <span aria-hidden="true" className="ink-sweep-bar" />,
			}}
			toastOptions={{
				classNames: {
					toast: "font-sans",
					description: "!text-paper-3",
				},
			}}
			style={
				{
					"--normal-bg": "var(--raised)",
					"--normal-text": "var(--paper)",
					"--normal-border": "var(--field)",
					"--border-radius": "var(--radius)",
				} as React.CSSProperties
			}
			{...props}
		/>
	);
};

export { Toaster };
