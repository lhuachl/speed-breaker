import { useEffect, useRef } from "react";
import { routes } from "@/lib/routes";
import { ResendVerification } from "./ResendVerification";

interface CheckEmailProps {
	email: string;
	next: string | null;
	onBack: () => void;
}

/**
 * Tras pedir el registro. El texto es el mismo para un email nuevo y para uno que
 * ya tenía cuenta: la diferencia solo la ve quien lee ese buzón (ADR 0015).
 */
export function CheckEmail({ email, next, onBack }: CheckEmailProps) {
	const heading = useRef<HTMLHeadingElement>(null);
	// Sustituye al formulario: el foco pasa al titular para no perderse.
	useEffect(() => heading.current?.focus(), []);

	return (
		<div className="flex flex-col gap-7">
			<div className="flex flex-col gap-3">
				<h1
					ref={heading}
					tabIndex={-1}
					className="display pt-[0.12em] text-[64px] leading-[0.9] outline-none sm:text-[80px]"
				>
					Revisa tu correo
				</h1>
				<p className="text-paper-2">
					Escribimos a{" "}
					<strong className="font-semibold text-paper [overflow-wrap:anywhere]">
						{email}
					</strong>
					. Abre el enlace del correo para continuar.
				</p>
				<p className="text-sm text-paper-3">
					El enlace caduca en 24 horas. Si ya tenías una cuenta con ese email,
					el correo te lo dice. ¿No lo ves? Mira en el correo no deseado.
				</p>
			</div>
			<ResendVerification email={email} />
			<div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-rule pt-5 text-sm">
				<button
					type="button"
					onClick={onBack}
					className="font-semibold text-ink-amarillo underline"
				>
					Usar otro email
				</button>
				<a
					href={routes.login(next ?? undefined)}
					className="font-semibold text-ink-amarillo underline"
				>
					Entrar
				</a>
			</div>
		</div>
	);
}
