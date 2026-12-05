import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** Une clases de Tailwind resolviendo conflictos (convención de shadcn/ui). */
export function cn(...inputs: ClassValue[]): string {
	return twMerge(clsx(inputs));
}

/**
 * Nombres compuestos «Cliente · encargo»: el «·» queda pegado a la palabra
 * anterior con un espacio duro, así un titular que se parte nunca empieza
 * una línea con el punto: se corta como «Cliente · / encargo».
 */
export function bindSeparators(text: string): string {
	return text.replace(/\s+·\s+/g, " · ");
}
