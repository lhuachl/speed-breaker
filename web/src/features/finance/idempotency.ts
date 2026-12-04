import { useMutation } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { idempotencyKey } from "@/lib/api/client";

/** JSON con las claves ordenadas: el mismo cuerpo da siempre la misma huella. */
export function fingerprint(value: unknown): string {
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
 * Una `Idempotency-Key` por intento del usuario (ADR 0009):
 *
 * - el primer envío de unos datos crea la clave;
 * - reenviar los mismos datos tras un fallo (red, 5xx, tiempo agotado) es el
 *   mismo intento y reutiliza la clave: si la API ya lo registró, devuelve la
 *   respuesta original en vez de duplicar el movimiento;
 * - cambiar los datos es otro intento (clave nueva, sin 422 por reutilizarla);
 * - tras un éxito se olvida: registrar otra vez lo mismo (dos cafés iguales)
 *   es un movimiento nuevo.
 */
export class AttemptKeys {
	private current: { key: string; fingerprint: string } | null = null;

	constructor(private readonly newKey: () => string = idempotencyKey) {}

	keyFor(body: unknown): string {
		const print = fingerprint(body);
		if (this.current?.fingerprint !== print) {
			this.current = { key: this.newKey(), fingerprint: print };
		}
		return this.current.key;
	}

	/** El intento terminó bien: el siguiente envío lleva clave nueva. */
	settle(): void {
		this.current = null;
	}
}

interface IdempotentMutationOptions<TBody, TData> {
	mutationFn: (body: TBody, key: string) => Promise<TData>;
	onSuccess?: (data: TData, body: TBody) => void | Promise<void>;
}

/**
 * Mutación que mueve dinero: cabecera `Idempotency-Key` por intento y a
 * prueba de doble envío (un segundo clic mientras la primera petición está en
 * vuelo se ignora antes incluso de que React vuelva a pintar el botón).
 */
export function useIdempotentMutation<TBody, TData>(
	options: IdempotentMutationOptions<TBody, TData>,
) {
	const [keys] = useState(() => new AttemptKeys());
	const inFlight = useRef(false);
	const latest = useRef(options);
	latest.current = options;

	const mutation = useMutation({
		mutationFn: ({ body, key }: { body: TBody; key: string }) =>
			latest.current.mutationFn(body, key),
	});
	const { mutateAsync } = mutation;

	const submit = useCallback(
		async (body: TBody): Promise<TData | undefined> => {
			if (inFlight.current) return undefined;
			inFlight.current = true;
			try {
				const data = await mutateAsync({ body, key: keys.keyFor(body) });
				keys.settle();
				await latest.current.onSuccess?.(data, body);
				return data;
			} catch {
				// El error queda en `mutation.error`; la clave se conserva para reintentar.
				return undefined;
			} finally {
				inFlight.current = false;
			}
		},
		[keys, mutateAsync],
	);

	return {
		submit,
		isPending: mutation.isPending,
		error: mutation.error,
		reset: mutation.reset,
		data: mutation.data,
	};
}
