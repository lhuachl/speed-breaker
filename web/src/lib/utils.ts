import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** Une clases de Tailwind resolviendo conflictos (convención de shadcn/ui). */
export function cn(...inputs: ClassValue[]): string {
	return twMerge(clsx(inputs));
}

/**
 * Nombres compuestos «Cliente · encargo»: el «·» queda pegado a la palabra
 * siguiente con un espacio duro, así un titular que se parte nunca deja el
 * punto colgando al final de una línea.
 */
export function bindSeparators(text: string): string {
	return text.replace(/\s+·\s+/g, " · ");
}
