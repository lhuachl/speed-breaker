/** El workspace de la URL no existe o el usuario no es miembro (la API responde 404). */
export function WorkspaceMissing() {
	return (
		<div className="flex flex-col gap-4 p-4 sm:p-7">
			<h1 className="display text-[64px] leading-[0.85] sm:text-[96px]">
				Aquí no hay nada
			</h1>
			<p className="max-w-[60ch] text-paper-2">
				Este workspace no existe o ya no eres miembro. Si alguien te invitó,
				abre el enlace del correo de nuevo.
			</p>
			<a href="/" className="w-fit font-semibold text-ink-amarillo underline">
				Volver a mi workspace
			</a>
		</div>
	);
}
