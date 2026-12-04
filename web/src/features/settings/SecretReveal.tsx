import { CheckIcon, CopyIcon, TriangleAlertIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

interface SecretRevealProps {
	/** Token completo. Solo vive en el estado del diálogo: nunca en caché ni en almacenamiento. */
	token: string;
	name: string;
	onDone: () => void;
}

/**
 * La API key recién creada, mostrada una sola vez: el token entero, un botón
 * para copiarlo y el aviso de que no se volverá a ver. Al cerrar, desaparece.
 */
export function SecretReveal({ token, name, onDone }: SecretRevealProps) {
	const id = useId();
	const field = useRef<HTMLInputElement>(null);
	const [copied, setCopied] = useState<"yes" | "no" | null>(null);

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(token);
			setCopied("yes");
		} catch {
			// Sin permiso de portapapeles: se selecciona para copiarlo a mano.
			field.current?.select();
			setCopied("no");
		}
	};

	return (
		<div className="flex flex-col gap-5" data-testid="api-key-secret">
			<div
				role="alert"
				className="flex items-start gap-3 border border-ink-amarillo p-3 text-sm"
			>
				<TriangleAlertIcon
					aria-hidden="true"
					className="mt-0.5 size-4 shrink-0 text-ink-amarillo"
				/>
				<p className="text-paper">
					<strong className="font-semibold">Cópiala ahora.</strong> Es la única
					vez que verás esta clave entera: Speed-Breaker solo guarda su huella y
					no puede enseñártela de nuevo. Si la pierdes, revócala y crea otra.
				</p>
			</div>

			<div className="flex flex-col gap-2">
				<label htmlFor={`${id}-token`} className="text-sm font-medium">
					Clave «{name}»
				</label>
				<div className="flex gap-2">
					<input
						ref={field}
						id={`${id}-token`}
						readOnly
						value={token}
						spellCheck={false}
						autoComplete="off"
						onFocus={(e) => e.currentTarget.select()}
						className="h-9 min-w-0 flex-1 rounded-sm border border-field bg-well px-3 font-mono text-sm text-paper outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-amarillo"
					/>
					<Button type="button" variant="outline" onClick={copy}>
						{copied === "yes" ? (
							<CheckIcon aria-hidden="true" className="text-ink-verde" />
						) : (
							<CopyIcon aria-hidden="true" />
						)}
						{copied === "yes" ? "Copiada" : "Copiar"}
					</Button>
				</div>
				<p className="text-xs text-paper-3" aria-live="polite">
					{copied === "no"
						? "El navegador no dejó copiar: la clave está seleccionada, cópiala con Ctrl+C."
						: "Úsala en la cabecera Authorization: Bearer <clave>."}
				</p>
			</div>

			<Button type="button" className="self-end" onClick={onDone}>
				Ya la he guardado
			</Button>
		</div>
	);
}
