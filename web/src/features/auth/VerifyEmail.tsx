import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMounted } from "@/hooks/use-mounted";
import { type DescribedError, describeError } from "@/lib/errors";
import { routes, safeNext } from "@/lib/routes";
import { postSession } from "./api";

interface VerifyEmailProps {
	token: string | null;
	next: string | null;
}

const HEADING =
	"display pt-[0.12em] text-[64px] leading-[0.9] outline-none sm:text-[80px]";

/**
 * Destino del enlace del correo (`/verificar?token=…`). Confirmar exige pulsar el
 * botón: los escáneres de enlaces abren las URL, y confirmar al cargar activaría
 * cuentas que nadie pidió (ADR 0015). Al confirmar entra y va a `next` o a Hoy.
 */
export function VerifyEmail({ token, next }: VerifyEmailProps) {
	const mounted = useMounted();
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<DescribedError | null>(null);

	const confirm = async () => {
		setPending(true);
		setError(null);
		try {
			await postSession("/bff/auth/verify-email", { token });
			window.location.assign(safeNext(next, "/"));
		} catch (err) {
			setError(describeError(err, "auth.verify"));
			setPending(false);
		}
	};

	if (!token || error?.code === "VERIFICATION_TOKEN_INVALID") {
		return <NewLink missing={!token} next={next} />;
	}

	return (
		<div className="flex flex-col gap-7">
			<div className="flex flex-col gap-3">
				<h1 className={HEADING}>Confirma tu correo</h1>
				<p className="text-paper-3">
					Un clic confirma que esta dirección es tuya y abre tu sesión.
				</p>
			</div>
			<FormError error={error} />
			<Button size="lg" onClick={confirm} disabled={!mounted || pending}>
				{pending ? "Confirmando…" : "Confirmar y entrar"}
			</Button>
		</div>
	);
}

/** El enlace no sirve: entrar (si ya se confirmó) o pedir otro. */
function NewLink({ missing, next }: { missing: boolean; next: string | null }) {
	const id = useId();
	const mounted = useMounted();
	const heading = useRef<HTMLHeadingElement>(null);
	const [pending, setPending] = useState(false);
	const [sent, setSent] = useState(false);
	const [error, setError] = useState<DescribedError | null>(null);

	// Al fallar la confirmación el botón desaparece: el foco pasa al titular.
	useEffect(() => {
		if (!missing) heading.current?.focus();
	}, [missing]);

	const submit = async (event: SubmitEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const email = String(form.get("email") ?? "").trim();
		setPending(true);
		setSent(false);
		setError(null);
		try {
			await postSession("/bff/auth/resend-verification", { email });
			setSent(true);
		} catch (err) {
			setError(describeError(err, "auth.resend"));
		}
		setPending(false);
	};

	return (
		<div className="flex flex-col gap-7">
			<div className="flex flex-col gap-3">
				<h1 ref={heading} tabIndex={-1} className={HEADING}>
					{missing ? "Falta el enlace" : "Este enlace ya no sirve"}
				</h1>
				<p className="text-paper-3">
					{missing
						? "La dirección no trae el código. Ábrela de nuevo desde el correo o pide otro enlace."
						: "Caducó o ya se usó. Si ya confirmaste tu cuenta, entra; si no, pide otro enlace."}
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
				<FormError
					error={error && Object.keys(error.fields).length === 0 ? error : null}
				/>
				<Button type="submit" size="lg" disabled={!mounted || pending}>
					{pending ? "Enviando…" : "Enviar otro enlace"}
				</Button>
				<p role="status" className="text-sm text-paper-2 empty:sr-only">
					{sent
						? "Pedido. Si la cuenta está sin confirmar, te llegará un enlace en un momento."
						: ""}
				</p>
			</form>
			<p className="text-sm text-paper-3">
				¿Ya la confirmaste?{" "}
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
