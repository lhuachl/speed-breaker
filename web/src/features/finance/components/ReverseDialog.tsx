import { Undo2Icon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { FormError } from "@/components/states/FormError";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { describeError } from "@/lib/errors";
import { moneyCalls, useInvalidateFinance } from "../hooks";
import { useIdempotentMutation } from "../idempotency";
import type { Transaction } from "../movement";

/**
 * Revertir con confirmación: explica qué pasa (una transacción espejo, una
 * sola vez) antes de hacerlo. La reversión mueve dinero: `Idempotency-Key`
 * por intento, y un 409 se explica (ya revertida).
 */
export function ReverseDialog({
	ws,
	transaction,
	title,
	onReversed,
}: {
	ws: string;
	transaction: Transaction;
	title: string;
	onReversed?: (reversal: Transaction) => void;
}) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const [note, setNote] = useState("");
	const invalidate = useInvalidateFinance(ws);
	const reverse = useIdempotentMutation<
		{ id: string; note: string | null },
		Transaction
	>({
		mutationFn: (body, key) => moneyCalls.reverse(ws, body, key),
		onSuccess: async (reversal) => {
			setOpen(false);
			setNote("");
			await invalidate();
			toast.success("Reverso registrado. La transacción queda tachada.");
			onReversed?.(reversal);
		},
	});
	const error = reverse.error
		? describeError(reverse.error, "finance.reverse")
		: null;
	const conflict = error?.status === 409;
	useEffect(() => {
		// Ya revertida (por otra pestaña u otra persona): refresca para tacharla.
		if (conflict) void invalidate();
	}, [conflict, invalidate]);

	return (
		<AlertDialog
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (!next) reverse.reset();
			}}
		>
			<Button variant="destructive" onClick={() => setOpen(true)}>
				<Undo2Icon aria-hidden="true" />
				Revertir
			</Button>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Revertir «{title}»</AlertDialogTitle>
					<AlertDialogDescription asChild>
						<div className="flex flex-col gap-2">
							<p>
								Se registra un <strong className="text-paper">reverso</strong>:
								una transacción nueva con los mismos asientos al lado contrario
								y la fecha de la original. Los saldos, el flujo de caja y los
								presupuestos vuelven a como estaban.
							</p>
							<p>
								Esta transacción no se borra: queda tachada y enlazada a su
								reverso. Solo se revierte una vez y el reverso no se puede
								revertir.
							</p>
							<p>
								¿El importe estaba mal? Revierte y registra el movimiento de
								nuevo con el importe correcto.
							</p>
						</div>
					</AlertDialogDescription>
				</AlertDialogHeader>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-note`}>Motivo (opcional)</Label>
					<Textarea
						id={`${id}-note`}
						value={note}
						onChange={(e) => setNote(e.target.value)}
						maxLength={2000}
						placeholder="p. ej. importe duplicado, cuenta equivocada…"
					/>
				</div>
				<FormError error={error} />
				<AlertDialogFooter>
					<AlertDialogCancel disabled={reverse.isPending}>
						Cancelar
					</AlertDialogCancel>
					<Button
						variant="destructive"
						disabled={reverse.isPending}
						onClick={() =>
							void reverse.submit({
								id: transaction.id,
								note: note.trim() || null,
							})
						}
					>
						{reverse.isPending ? "Revirtiendo…" : "Revertir transacción"}
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
