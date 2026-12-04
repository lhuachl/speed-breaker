import type { User, Workspace } from "@/hooks/use-workspaces";
import type { Role } from "../roles";

/** Lo que recibe cada subsección de Ajustes, ya cargado. */
export interface SectionProps {
	ws: string;
	workspace: Workspace;
	me: User;
	role: Role | null;
}
