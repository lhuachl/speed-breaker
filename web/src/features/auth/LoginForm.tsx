import { type SubmitEvent, useId, useState } from "react";
import { PasswordInput } from "@/components/forms/PasswordInput";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMounted } from "@/hooks/use-mounted";
import { type DescribedError, describeError } from "@/lib/errors";
import { routes, safeNext } from "@/lib/routes";
import { postSession } from "./api";
import { ResendVerification } from "./ResendVerification";

interface LoginFormProps {
	next: string | null;
}

/** Entrar con email y contraseña. El BFF guarda la sesión en cookies httpOnly. */
export function LoginForm({ next }: LoginFormProps) {
	const id = useId();
	// El envío se habilita al hidratar: antes, el formulario no tiene quien lo envíe por JSON.
	const mounted = useMounted();
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<DescribedError | null>(null);
	// El email cuya contraseña era correcta pero que falta por confirmar.
	const [unverified, setUnverified] = useState<string | null>(null);
	const forInvitation = next?.startsWith("/invitacion") ?? false;

	// Campos no controlados: lo que se escribe antes de hidratar no se pierde.
	const submit = async (event: SubmitEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const email = String(form.get("email") ?? "").trim();
		const password = String(form.get("password") ?? "");
		if (!email || !password) {
			setError({
				title: "Escribe tu email y tu contraseña.",
				fields: {},
				requestId: null,
				isServerError: false,
				code: "LOCAL",
				status: 0,
			});
			return;
		}
		setPending(true);
		setError(null);
		setUnverified(null);
		try {
			await postSession("/bff/auth/login", { email, password });
			window.location.assign(safeNext(next, "/"));
		} catch (err) {
			const described = describeError(err, "auth.login");
			setError(described);
			if (described.code === "EMAIL_NOT_VERIFIED") setUnverified(email);
			setPending(false);
		}
	};

	return (
		<div className="flex flex-col gap-7">
			<div className="flex flex-col gap-3">
				<h1 className="display text-[64px] leading-[0.85] sm:text-[80px]">
					Entrar
				</h1>
				<p className="text-paper-3">
					{forInvitation
						? "Entra o crea tu cuenta para aceptar la invitación."
						: "Vuelve a tu día: tareas, temporizador y horas."}
				</p>
			</div>
			<form
				method="post"
				onSubmit={submit}
				noValidate
				className="flex flex-col gap-5"
			>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-email`}>Email</Label>
					<Input
						id={`${id}-email`}
						type="email"
						name="email"
						autoComplete="email"
						inputMode="email"
						required
						aria-invalid={Boolean(error?.fields.email)}
						aria-describedby={`${id}-email-msg`}
					/>
					<FieldMessage id={`${id}-email-msg`} error={error?.fields.email} />
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-password`}>Contraseña</Label>
					<PasswordInput
						id={`${id}-password`}
						name="password"
						autoComplete="current-password"
						required
						aria-invalid={Boolean(error?.fields.password)}
						aria-describedby={`${id}-password-msg`}
					/>
					<FieldMessage
						id={`${id}-password-msg`}
						error={error?.fields.password}
					/>
				</div>
				<FormError
					error={error && Object.keys(error.fields).length === 0 ? error : null}
				/>
				<Button type="submit" size="lg" disabled={!mounted || pending}>
					{pending ? "Entrando…" : "Entrar"}
				</Button>
			</form>
			{unverified ? (
				<ResendVerification key={unverified} email={unverified} />
			) : null}
			<p className="text-sm text-paper-3">
				¿Aún no tienes cuenta?{" "}
				<a
					href={routes.register(next ?? undefined)}
					className="font-semibold text-ink-amarillo underline"
				>
					Crear una cuenta
				</a>
			</p>
		</div>
	);
}
