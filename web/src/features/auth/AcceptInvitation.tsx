import { useMutation } from "@tanstack/react-query";
import { island } from "@/components/shell/Providers";
import { FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { api, unwrap } from "@/lib/api/client";
import { describeError } from "@/lib/errors";
import { routes } from "@/lib/routes";

/**
 * Aceptar una invitación con el token del correo. La API la asocia al usuario
 * con sesión; si el correo era para otro email responde 403.
 */
function AcceptInvitation({ token }: { token: string | null }) {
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
			</div>
			<FormError error={error} />
			<div className="flex flex-wrap gap-3">
				<Button
					size="lg"
					onClick={() => accept.mutate(token)}
					disabled={accept.isPending}
				>
					{accept.isPending ? "Aceptando…" : "Aceptar invitación"}
				</Button>
				<Button asChild variant="ghost" size="lg">
					<a href="/">Ahora no</a>
				</Button>
			</div>
		</div>
	);
}

export default island(AcceptInvitation);
