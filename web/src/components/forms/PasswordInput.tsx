import { EyeIcon, EyeOffIcon } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { Input } from "@/components/ui/input";

/** Campo de contraseña con botón para mostrarla u ocultarla. */
export function PasswordInput(
	props: Omit<ComponentProps<typeof Input>, "type">,
) {
	const [visible, setVisible] = useState(false);
	return (
		<div className="relative">
			<Input
				{...props}
				type={visible ? "text" : "password"}
				className="pr-11"
			/>
			<button
				type="button"
				onClick={() => setVisible((v) => !v)}
				className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-paper-3 hover:text-paper focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink-amarillo"
				aria-label={visible ? "Ocultar la contraseña" : "Mostrar la contraseña"}
				aria-pressed={visible}
			>
				{visible ? (
					<EyeOffIcon aria-hidden="true" className="size-4" />
				) : (
					<EyeIcon aria-hidden="true" className="size-4" />
				)}
			</button>
		</div>
	);
}
