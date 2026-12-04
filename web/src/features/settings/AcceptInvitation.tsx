import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { island } from "@/components/shell/Providers";
import { FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/hooks/use-workspaces";
import { api, unwrap } from "@/lib/api/client";
import { describeError } from "@/lib/errors";
import { getQueryClient } from "@/lib/query";
import { routes } from "@/lib/routes";

/**
 * Aceptar una invitación con el token del correo (`/invitacion?token=…`).
 *
 * - Sin sesión, el middleware lleva a `/entrar?next=/invitacion?token=…`; entrar
 *   o crear la cuenta devuelve aquí con el token en la URL (nunca se guarda en
 *   el navegador).
 * - Con sesión, dice con qué cuenta se va a aceptar: la API solo la acepta si
 *   el email coincide (403). Si no, ofrece salir y entrar con la cuenta correcta
 *   sin perder el enlace.
 * - Aceptada, lleva a Hoy del workspace nuevo.
 */
function AcceptInvitation({ token }: { token: string | null }) {
	const me = useMe();
	const [switching, setSwitching] = useState(false);
	const accept = useMutation({
		mutationFn: (value: string) =>
			unwrap(api.POST("/invitations/accept", { body: { token: value } })),
		onSuccess: (workspace) => window.location.assign(routes.hoy(workspace.id)),
	});

	if (!token) {
		return (
			<div className="flex flex-col gap-4">
				<h1 className="display text-[56px] leading-[0.85]">
					Falta la invitación
				</h1>
				<p className="text-paper-3">
					Este enlace no trae ningún código de invitación. Ábrelo de nuevo desde
					el correo que recibiste.
				</p>
				<a href="/" className="font-semibold text-ink-amarillo underline">
					Ir a mi workspace
				</a>
			</div>
		);
	}

	const error = accept.error
		? describeError(accept.error, "invitation.accept")
		: null;
	const wrongAccount = error?.code === "FORBIDDEN";

	const switchAccount = async () => {
		setSwitching(true);
		try {
			await fetch("/bff/auth/logout", {
				method: "POST",
				credentials: "same-origin",
			});
		} finally {
			getQueryClient().clear();
			window.location.assign(routes.login(routes.invitation(token)));
		}
	};

	return (
		<div className="flex flex-col gap-6">
			<div className="flex flex-col gap-3">
				<h1 className="display text-[56px] leading-[0.85] sm:text-[72px]">
					Te invitaron
				</h1>
				<p className="text-paper-3">
					Al aceptar entras en el workspace con el rol que te dieron y lo verás
					en tu selector de workspaces.
				</p>
				{me.isLoading ? (
					<Skeleton className="h-4 w-64" />
				) : me.data ? (
					<p className="text-sm text-paper-2">
						Vas a aceptar como{" "}
						<strong className="font-semibold text-paper">
							{me.data.email}
						</strong>
						. La invitación solo vale para el email al que llegó.
					</p>
				) : null}
			</div>
			<FormError error={error} />
			<div className="flex flex-wrap gap-3">
				{wrongAccount ? (
					<Button size="lg" onClick={switchAccount} disabled={switching}>
						{switching ? "Saliendo…" : "Entrar con otra cuenta"}
					</Button>
				) : (
					<Button
						size="lg"
						onClick={() => accept.mutate(token)}
						disabled={accept.isPending}
					>
						{accept.isPending ? "Aceptando…" : "Aceptar invitación"}
					</Button>
				)}
				<Button asChild variant="ghost" size="lg">
					<a href="/">Ahora no</a>
				</Button>
			</div>
		</div>
	);
}

export default island(AcceptInvitation);
