/** JSON con las claves ordenadas: el mismo cuerpo da siempre la misma huella. */
function fingerprint(value: unknown): string {
	return JSON.stringify(value, (_key, inner: unknown) => {
		if (inner && typeof inner === "object" && !Array.isArray(inner)) {
			return Object.fromEntries(
				Object.entries(inner as Record<string, unknown>).sort(([a], [b]) =>
					a.localeCompare(b),
				),
			);
		}
		return inner;
	});
}

/**
 * Una `Idempotency-Key` por intento de la persona (ADR 0009), como en la web:
 * reenviar los mismos datos tras un fallo reutiliza la clave (si la API ya lo
 * registró, no se duplica); cambiar los datos o terminar bien da una nueva.
 */
export class AttemptKeys {
	private current: { key: string; fingerprint: string } | null = null;

	constructor(private readonly newKey: () => string) {}

	keyFor(body: unknown): string {
		const print = fingerprint(body);
		if (this.current?.fingerprint !== print) {
			this.current = { key: this.newKey(), fingerprint: print };
		}
		return this.current.key;
	}

	settle(): void {
		this.current = null;
	}
}
