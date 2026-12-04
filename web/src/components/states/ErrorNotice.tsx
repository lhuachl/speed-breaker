import { CheckIcon, CopyIcon, RotateCwIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { describeError } from "@/lib/errors";
import { cn } from "@/lib/utils";

interface ErrorNoticeProps {
	error: unknown;
	/** Ámbito del catálogo de errores (`"hoy.tasks"`); ver `lib/errors.ts`. */
	scope?: string;
	onRetry?: () => void;
	className?: string;
}

/**
 * Error en su sitio (no un modal): la frase en español, un reintento y, si el
 * fallo es del servidor, el código de la petición para copiarlo.
 */
export function ErrorNotice({
	error,
	scope,
	onRetry,
	className,
}: ErrorNoticeProps) {
	const described = describeError(error, scope);
	return (
		<div
			role="alert"
			className={cn(
				"flex flex-col gap-3 border border-ink-fucsia/60 p-4 text-sm",
				className,
			)}
		>
			<p className="font-semibold text-paper">{described.title}</p>
			<div className="flex flex-wrap items-center gap-3">
				{onRetry ? (
					<Button variant="outline" size="sm" onClick={onRetry}>
						<RotateCwIcon aria-hidden="true" />
						Reintentar
					</Button>
				) : null}
				{described.isServerError && described.requestId ? (
					<RequestId value={described.requestId} />
				) : null}
			</div>
		</div>
	);
}

/** Código de petición copiable (`req_…`), para errores 5xx. */
export function RequestId({ value }: { value: string }) {
	const [copied, setCopied] = useState(false);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(value);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 2000);
		} catch {
			setCopied(false);
		}
	};
	return (
		<span className="inline-flex items-center gap-2 text-xs text-paper-3">
			Código de petición
			<code className="bg-well px-1.5 py-0.5 font-mono text-paper">
				{value}
			</code>
			<Button
				variant="ghost"
				size="icon-xs"
				onClick={copy}
				aria-label={
					copied ? "Código copiado" : "Copiar el código de la petición"
				}
			>
				{copied ? (
					<CheckIcon aria-hidden="true" className="text-ink-verde" />
				) : (
					<CopyIcon aria-hidden="true" />
				)}
			</Button>
		</span>
	);
}
