import type { Task } from "@/hooks/use-tasks";

export interface TaskNode {
	task: Task;
	children: TaskNode[];
}

export interface TaskRow {
	task: Task;
	depth: number;
	/** Hermanas (mismo padre), en orden: para subir y bajar. */
	siblings: Task[];
	index: number;
	childCount: number;
	/** `true` si no cumple el filtro y solo se muestra para dar contexto a una subtarea. */
	contextOnly: boolean;
}

const byPosition = (a: Task, b: Task) =>
	a.position - b.position || a.created_at.localeCompare(b.created_at);

/**
 * Árbol de tareas a partir de la lista plana de la API. Una tarea cuyo padre
 * no está en la lista (borrado a la vez, por ejemplo) se trata como raíz.
 */
export function buildTaskTree(tasks: Task[]): TaskNode[] {
	const ids = new Set(tasks.map((t) => t.id));
	const childrenOf = new Map<string | null, Task[]>();
	for (const task of tasks) {
		const parent =
			task.parent_task_id && ids.has(task.parent_task_id)
				? task.parent_task_id
				: null;
		childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), task]);
	}
	const build = (parent: string | null): TaskNode[] =>
		[...(childrenOf.get(parent) ?? [])]
			.sort(byPosition)
			.map((task) => ({ task, children: build(task.id) }));
	return build(null);
}

/**
 * Filas visibles del árbol, en orden. Con `matches`, solo las tareas que lo
 * cumplen y sus antepasados (como contexto). `collapsed` oculta los hijos.
 */
export function visibleRows(
	nodes: TaskNode[],
	options: {
		matches?: (task: Task) => boolean;
		collapsed?: ReadonlySet<string>;
	} = {},
): TaskRow[] {
	const { matches, collapsed } = options;
	const keep = new Map<string, boolean>();
	const mark = (node: TaskNode): boolean => {
		const childKept = node.children.map(mark).some(Boolean);
		const self = matches ? matches(node.task) : true;
		keep.set(node.task.id, self || childKept);
		return self || childKept;
	};
	nodes.forEach(mark);

	const rows: TaskRow[] = [];
	const walk = (list: TaskNode[], depth: number) => {
		const siblings = list.map((n) => n.task);
		list.forEach((node, index) => {
			if (!keep.get(node.task.id)) return;
			rows.push({
				task: node.task,
				depth,
				siblings,
				index,
				childCount: node.children.length,
				contextOnly: matches ? !matches(node.task) : false,
			});
			if (!collapsed?.has(node.task.id)) walk(node.children, depth + 1);
		});
	};
	walk(nodes, 0);
	return rows;
}

/** Todos los descendientes de una tarea (para avisar al borrarla). */
export function descendantCount(tasks: Task[], id: string): number {
	let count = 0;
	const stack = [id];
	while (stack.length > 0) {
		const current = stack.pop();
		for (const task of tasks) {
			if (task.parent_task_id === current) {
				count++;
				stack.push(task.id);
			}
		}
	}
	return count;
}

/**
 * Cambios para mover una tarea un puesto entre sus hermanas: intercambia las
 * posiciones. Si coinciden (datos antiguos), la que sube queda una unidad por
 * delante de la otra.
 */
export function swapPositions(
	siblings: Task[],
	index: number,
	direction: -1 | 1,
): { id: string; position: number }[] {
	const current = siblings[index];
	const other = siblings[index + direction];
	if (!current || !other) return [];
	if (current.position !== other.position) {
		return [
			{ id: current.id, position: other.position },
			{ id: other.id, position: current.position },
		];
	}
	return [
		{
			id: current.id,
			position: direction < 0 ? other.position - 1 : other.position + 1,
		},
	];
}
