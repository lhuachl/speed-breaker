import { useState } from "react";
import { FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { type DescribedError, describeError } from "@/lib/errors";
import { postSession } from "./api";

/**
 * Pide otro enlace de verificación para `email`. La API responde igual exista o
 * no una cuenta pendiente, así que el aviso tampoco lo dice.
 */
export function ResendVerification({ email }: { email: string }) {
	const [status, setStatus] = useState<"idle" | "pending" | "sent">("idle");
	const [error, setError] = useState<DescribedError | null>(null);

	const resend = async () => {
		setStatus("pending");
		setError(null);
		try {
			await postSession("/bff/auth/resend-verification", { email });
			setStatus("sent");
		} catch (err) {
			setError(describeError(err, "auth.resend"));
			setStatus("idle");
		}
	};

	return (
		<div className="flex flex-col items-start gap-3">
			<Button
				type="button"
				variant="outline"
				size="lg"
				onClick={resend}
				disabled={status === "pending"}
			>
				{status === "pending" ? "Enviando…" : "Reenviar el correo"}
			</Button>
			<p role="status" className="text-sm text-paper-2 empty:sr-only">
				{status === "sent"
					? "Pedido. Si la cuenta está sin confirmar, te llegará otro enlace en un momento."
					: ""}
			</p>
			<FormError error={error} />
		</div>
	);
}
