import { CheckIcon, ClipboardCopyIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { describeError } from "@/lib/errors";
import { BLOCK_INFO } from "./blockTypes";
import type { ConflictInfo } from "./useBlockSync";

/**
 * Conflicto de versión (409): la página ya muestra lo guardado por otra
 * persona o pestaña, y aquí queda el texto propio que no llegó a guardarse,
 * para copiarlo o volver a añadirlo al final. Nada se descarta sin que el
 * usuario lo pida.
 */
export function ConflictNotice({
	conflict,
	onRestore,
	onDismiss,
}: {
	conflict: ConflictInfo;
	onRestore: () => void;
	onDismiss: () => void;
}) {
	const [copied, setCopied] = useState(false);
	const described = describeError(conflict.error, "pages.blocks");
	const hasTexts = conflict.texts.length > 0;
	const all = conflict.texts.map((t) => t.text).join("\n\n");

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(all);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 2000);
		} catch {
			setCopied(false);
		}
	};

	return (
		<section
			role="alert"
			aria-labelledby="conflict-title"
			className="mb-6 border-2 border-ink-fucsia bg-ground p-4 sm:p-5"
		>
			<div className="flex items-start gap-3">
				<TriangleAlertIcon
					aria-hidden="true"
					className="mt-0.5 size-5 shrink-0 text-ink-fucsia"
				/>
				<div className="flex min-w-0 flex-1 flex-col gap-3">
					<h2
						id="conflict-title"
						className="text-[16px] font-extrabold text-paper"
					>
						{described.title}
					</h2>
					{hasTexts ? (
						<>
							<p className="text-sm text-paper-2">
								Esto escribiste y no llegó a guardarse:
							</p>
							<ul className="flex max-h-56 flex-col gap-2 overflow-y-auto border border-rule p-3">
								{conflict.texts.map((item) => (
									<li key={item.id} className="flex flex-col gap-0.5">
										<span className="label-caps">
											{BLOCK_INFO[item.type]?.label}
										</span>
										<span className="text-[15px] whitespace-pre-wrap text-paper">
											{item.text}
										</span>
									</li>
								))}
							</ul>
						</>
					) : (
						<p className="text-sm text-paper-2">
							No había texto tuyo sin guardar: solo se recargó la página.
						</p>
					)}
					<div className="flex flex-wrap gap-2">
						{hasTexts ? (
							<>
								<Button size="sm" onClick={onRestore}>
									Añadir mi texto al final
								</Button>
								<Button size="sm" variant="outline" onClick={copy}>
									{copied ? (
										<CheckIcon aria-hidden="true" className="text-ink-verde" />
									) : (
										<ClipboardCopyIcon aria-hidden="true" />
									)}
									{copied ? "Copiado" : "Copiar mi texto"}
								</Button>
							</>
						) : null}
						<Button size="sm" variant="ghost" onClick={onDismiss}>
							{hasTexts ? "Descartar mi texto" : "Entendido"}
						</Button>
					</div>
				</div>
			</div>
		</section>
	);
}
