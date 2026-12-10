import { type SubmitEvent, useEffect, useId, useState } from "react";
import { PasswordInput } from "@/components/forms/PasswordInput";
import { TimeZoneField } from "@/components/forms/TimeZoneField";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMounted } from "@/hooks/use-mounted";
import { type DescribedError, describeError } from "@/lib/errors";
import { routes } from "@/lib/routes";
import { browserTimeZone } from "@/lib/time";
import { postSession } from "./api";
import { CheckEmail } from "./CheckEmail";

interface RegisterFormProps {
	next: string | null;
}

/** Longitud máxima que la API acepta en la ruta `next` del enlace de correo. */
const NEXT_MAX = 512;

/**
 * Crear cuenta: nombre, email, contraseña y zona horaria (por defecto, la del
 * navegador). Después pide revisar el correo, igual exista o no ya la cuenta;
 * `next` viaja en el enlace de confirmación (ADR 0015).
 */
export function RegisterForm({ next }: RegisterFormProps) {
	const id = useId();
	// El envío se habilita al hidratar: antes, el formulario no tiene quien lo envíe por JSON.
	const mounted = useMounted();
	const [timezone, setTimezone] = useState("");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<DescribedError | null>(null);
	const [local, setLocal] = useState<Record<string, string>>({});
	const [sentTo, setSentTo] = useState<string | null>(null);

	// La zona del navegador solo se conoce en el cliente.
	useEffect(() => setTimezone((current) => current || browserTimeZone()), []);

	const fieldError = (field: string) => local[field] ?? error?.fields[field];

	// Campos no controlados (salvo la zona): lo escrito antes de hidratar no se pierde.
	const submit = async (event: SubmitEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const name = String(form.get("display_name") ?? "");
		const email = String(form.get("email") ?? "");
		const password = String(form.get("password") ?? "");
		setError(null);
		const errors: Record<string, string> = {};
		if (!name.trim()) errors.display_name = "Escribe tu nombre.";
		if (!email.trim()) errors.email = "Escribe tu email.";
		if (password.length < 12) errors.password = "Usa al menos 12 caracteres.";
		setLocal(errors);
		if (Object.keys(errors).length > 0) return;

		setPending(true);
		try {
			await postSession("/bff/auth/register", {
				display_name: name.trim(),
				email: email.trim(),
				password,
				timezone: timezone || null,
				...(next && next.length <= NEXT_MAX ? { next } : {}),
			});
			setSentTo(email.trim());
			setPending(false);
		} catch (err) {
			setError(describeError(err, "auth.register"));
			setPending(false);
		}
	};

	if (sentTo) {
		return (
			<CheckEmail email={sentTo} next={next} onBack={() => setSentTo(null)} />
		);
	}

	return (
		<div className="flex flex-col gap-7">
			<div className="flex flex-col gap-3">
				<h1 className="display text-[64px] leading-[0.85] sm:text-[80px]">
					Crear cuenta
				</h1>
				<p className="text-paper-3">
					Tu workspace personal empieza vacío. Sin divisa ni zona asumidas: las
					eliges tú.
				</p>
			</div>
			<form
				method="post"
				onSubmit={submit}
				noValidate
				className="flex flex-col gap-5"
			>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-name`}>Nombre</Label>
					<Input
						id={`${id}-name`}
						name="display_name"
						autoComplete="name"
						maxLength={80}
						required
						aria-invalid={Boolean(fieldError("display_name"))}
						aria-describedby={`${id}-name-msg`}
					/>
					<FieldMessage
						id={`${id}-name-msg`}
						error={fieldError("display_name")}
					/>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-email`}>Email</Label>
					<Input
						id={`${id}-email`}
						type="email"
						name="email"
						autoComplete="email"
						inputMode="email"
						required
						aria-invalid={Boolean(fieldError("email"))}
						aria-describedby={`${id}-email-msg`}
					/>
					<FieldMessage id={`${id}-email-msg`} error={fieldError("email")} />
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-password`}>Contraseña</Label>
					<PasswordInput
						id={`${id}-password`}
						name="password"
						autoComplete="new-password"
						required
						minLength={12}
						maxLength={128}
						aria-invalid={Boolean(fieldError("password"))}
						aria-describedby={`${id}-password-msg`}
					/>
					<FieldMessage
						id={`${id}-password-msg`}
						error={fieldError("password")}
						hint="Entre 12 y 128 caracteres. Una frase larga es más fácil de recordar."
					/>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-tz`}>Zona horaria</Label>
					<TimeZoneField
						id={`${id}-tz`}
						value={timezone}
						onChange={setTimezone}
						invalid={Boolean(fieldError("timezone"))}
						describedBy={`${id}-tz-msg`}
					/>
					<FieldMessage
						id={`${id}-tz-msg`}
						error={fieldError("timezone")}
						hint="Tus días empiezan a medianoche en esta zona. Es la de tu navegador; cámbiala si no es la tuya."
					/>
				</div>
				<FormError
					error={error && Object.keys(error.fields).length === 0 ? error : null}
				/>
				<Button type="submit" size="lg" disabled={!mounted || pending}>
					{pending ? "Creando la cuenta…" : "Crear cuenta"}
				</Button>
			</form>
			<p className="text-sm text-paper-3">
				¿Ya tienes cuenta?{" "}
				<a
					href={routes.login(next ?? undefined)}
					className="font-semibold text-ink-amarillo underline"
				>
					Entrar
				</a>
			</p>
		</div>
	);
}
