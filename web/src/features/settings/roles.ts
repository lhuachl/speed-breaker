import type { Schema } from "@/lib/api/client";

/**
 * Reglas de roles de la API (ADR 0001 y 0006), repetidas en la UI solo para no
 * ofrecer lo que la API va a rechazar. La API sigue siendo quien decide: un
 * 403 se traduce igual.
 *
 * - Jerarquía: viewer < editor < admin < owner.
 * - `owner` no se asigna nunca (ni por invitación, ni por API key, ni por cambio de rol).
 * - Nadie concede un rol por encima del suyo, ni toca a un owner, ni a alguien por encima.
 * - Miembros, invitaciones, API keys y el propio workspace se gestionan desde admin.
 * - Cualquiera puede salir de un workspace salvo su owner.
 */
export type Role = Schema<"Role">;

export const ROLES: readonly Role[] = ["viewer", "editor", "admin", "owner"];

/** Roles asignables, de menor a mayor privilegio. */
export const ASSIGNABLE_ROLES: readonly Role[] = ["viewer", "editor", "admin"];

export function rank(role: Role | null | undefined): number {
	return role ? ROLES.indexOf(role) : -1;
}

/** `true` si `role` llega al mínimo `required`. */
export function atLeast(
	role: Role | null | undefined,
	required: Role,
): boolean {
	return rank(role) >= rank(required);
}

/** Puede gestionar miembros, invitaciones, API keys y el workspace (admin u owner). */
export function canAdminister(role: Role | null | undefined): boolean {
	return atLeast(role, "admin");
}

/**
 * Roles que `actor` puede conceder (invitar, crear una API key, cambiar el rol
 * de alguien): los asignables que no superan el suyo. Vacío si no es admin.
 */
export function grantableRoles(actor: Role | null | undefined): Role[] {
	if (!canAdminister(actor)) return [];
	return ASSIGNABLE_ROLES.filter((role) => rank(role) <= rank(actor));
}

/**
 * `actor` puede cambiar el rol de `target` o quitarlo: es admin, `target` no
 * es owner y no está por encima de `actor`. Uno mismo se gestiona saliendo
 * (ver `canLeave`), no aquí.
 */
export function canManageMember(
	actor: Role | null | undefined,
	target: Role,
	isSelf = false,
): boolean {
	if (isSelf) return false;
	if (!canAdminister(actor)) return false;
	if (target === "owner") return false;
	return rank(target) <= rank(actor);
}

/** Puede salir del workspace: todos menos el owner, que se quedaría sin dueño. */
export function canLeave(role: Role | null | undefined): boolean {
	return Boolean(role) && role !== "owner";
}

const LABELS: Record<Role, string> = {
	owner: "Propietario",
	admin: "Admin",
	editor: "Editor",
	viewer: "Lector",
};

const DESCRIPTIONS: Record<Role, string> = {
	owner: "Todo, también gestionar a los admins. No se puede quitar.",
	admin: "Gestiona miembros, invitaciones, API keys y la zona del workspace.",
	editor: "Crea y edita proyectos, tareas, páginas y finanzas.",
	viewer: "Solo lee. No cambia nada.",
};

export function roleName(role: Role): string {
	return LABELS[role];
}

export function roleDescription(role: Role): string {
	return DESCRIPTIONS[role];
}
