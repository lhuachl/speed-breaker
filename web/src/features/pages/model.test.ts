import { describe, expect, it } from "vitest";
import {
	append,
	type BlockView,
	diff,
	emptyDoc,
	flatten,
	fromTree,
	indent,
	insertNear,
	makeBlock,
	moveBlock,
	outdent,
	remoteChanges,
	removeBlock,
	setText,
	shift,
	unsavedTexts,
	updateBlock,
} from "./model";

const id = (n: number) =>
	`00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

function view(
	n: number,
	text: string,
	children: BlockView[] = [],
	extra: Partial<BlockView> = {},
): BlockView {
	return {
		id: id(n),
		type: "paragraph",
		content: { text } as unknown as BlockView["content"],
		position: `a${n}`,
		version: 3,
		children,
		...extra,
	};
}

const server = () =>
	fromTree({
		blocks: [
			view(1, "uno", [view(11, "uno.uno")]),
			view(2, "dos"),
			view(3, "tres"),
		],
	});

describe("fromTree / flatten", () => {
	it("keeps order, nesting, versions and normalized content", () => {
		const state = fromTree({
			blocks: [
				view(1, "a", [view(2, "b")]),
				{
					...view(3, ""),
					type: "checklist",
					content: { text: "c" } as unknown as BlockView["content"],
				},
			],
		});
		expect(flatten(state.doc).map((f) => [f.block.id, f.depth])).toEqual([
			[id(1), 0],
			[id(2), 1],
			[id(3), 0],
		]);
		expect(state.versions[id(2)]).toBe(3);
		expect(state.doc.blocks[id(3)]?.content).toEqual({
			text: "c",
			checked: false,
		});
	});

	it("numbers consecutive numbered items and restarts after another type", () => {
		const n = (k: number) => ({
			...view(k, ""),
			type: "numbered_list" as const,
		});
		const flat = flatten(
			fromTree({ blocks: [n(1), n(2), view(3, "x"), n(4)] }).doc,
		);
		expect(flat.map((f) => f.number)).toEqual([1, 2, 0, 1]);
	});
});

describe("diff → batch operations", () => {
	it("is empty when nothing changed", () => {
		const s = server();
		expect(diff(s, s.doc)).toEqual([]);
	});

	it("updates text with the server version", () => {
		const s = server();
		expect(diff(s, setText(s.doc, id(2), "DOS"))).toEqual([
			{ op: "update", id: id(2), version: 3, content: { text: "DOS" } },
		]);
	});

	it("sends the new type with the full content shape", () => {
		const s = server();
		const doc = updateBlock(s.doc, id(2), { type: "checklist" });
		expect(diff(s, doc)).toEqual([
			{
				op: "update",
				id: id(2),
				version: 3,
				type: "checklist",
				content: { text: "dos", checked: false },
			},
		]);
	});

	it("inserts after the previous sibling, nested under its parent", () => {
		const s = server();
		const block = makeBlock("heading_1", { text: "nuevo" }, id(50));
		const child = makeBlock("paragraph", { text: "hijo" }, id(51));
		let doc = insertNear(s.doc, id(2), block);
		doc = append(doc, child, id(50));
		expect(diff(s, doc)).toEqual([
			{
				op: "insert",
				id: id(50),
				type: "heading_1",
				content: { text: "nuevo" },
				parent_block_id: null,
				after_block_id: id(2),
			},
			{
				op: "insert",
				id: id(51),
				type: "paragraph",
				content: { text: "hijo" },
				parent_block_id: id(50),
			},
		]);
	});

	it("inserts before the first stable sibling when it goes first", () => {
		const s = server();
		const doc = insertNear(
			s.doc,
			id(1),
			makeBlock("paragraph", {}, id(60)),
			"before",
		);
		expect(diff(s, doc)).toEqual([
			{
				op: "insert",
				id: id(60),
				type: "paragraph",
				content: { text: "" },
				parent_block_id: null,
				before_block_id: id(1),
			},
		]);
	});

	it("moves only the block that changed place (reorder)", () => {
		const s = server();
		const doc = shift(s.doc, id(3), -1); // 1, 3, 2
		expect(diff(s, doc)).toEqual([
			{
				op: "move",
				id: id(3),
				version: 3,
				parent_block_id: null,
				after_block_id: id(1),
			},
		]);
	});

	it("maps Tab / Shift+Tab to a move under the new parent", () => {
		const s = server();
		const nested = indent(s.doc, id(2)); // 2 becomes last child of 1
		expect(diff(s, nested)).toEqual([
			{
				op: "move",
				id: id(2),
				version: 3,
				parent_block_id: id(1),
				after_block_id: id(11),
			},
		]);
		const out = outdent(s.doc, id(11)); // 11 goes right after 1
		expect(diff(s, out)).toEqual([
			{
				op: "move",
				id: id(11),
				version: 3,
				parent_block_id: null,
				after_block_id: id(1),
			},
		]);
	});

	it("deletes at the end, only the root of a removed subtree", () => {
		const s = server();
		const doc = {
			blocks: Object.fromEntries(
				Object.entries(s.doc.blocks).filter(
					([k]) => k !== id(1) && k !== id(11),
				),
			),
			children: { ...s.doc.children, "": [id(2), id(3)] },
		};
		expect(diff(s, doc)).toEqual([{ op: "delete", id: id(1), version: 3 }]);
	});

	it("keeps children when a block is removed: they move up before the delete", () => {
		const s = server();
		const doc = removeBlock(s.doc, id(1));
		expect(flatten(doc).map((f) => f.block.id)).toEqual([id(11), id(2), id(3)]);
		const ops = diff(s, doc);
		expect(ops).toEqual([
			{
				op: "move",
				id: id(11),
				version: 3,
				parent_block_id: null,
				before_block_id: id(2),
			},
			{ op: "delete", id: id(1), version: 3 },
		]);
	});

	it("never moves a block inside its own subtree", () => {
		const s = server();
		expect(moveBlock(s.doc, id(1), id(11), null)).toBe(s.doc);
	});

	it("builds a whole document from scratch in document order", () => {
		let doc = emptyDoc();
		doc = append(doc, makeBlock("heading_1", { text: "A" }, id(1)));
		doc = append(doc, makeBlock("divider", {}, id(2)));
		doc = append(
			doc,
			makeBlock(
				"mention",
				{ target_type: "project", target_id: id(9).toUpperCase() },
				id(3),
			),
		);
		const ops = diff({ doc: emptyDoc(), versions: {} }, doc);
		expect(ops.map((o) => o.op)).toEqual(["insert", "insert", "insert"]);
		expect(ops[1]).toMatchObject({
			type: "divider",
			content: {},
			after_block_id: id(1),
		});
		expect(ops[2]).toMatchObject({
			content: { target_type: "project", target_id: id(9) },
		});
	});
});

describe("unsavedTexts", () => {
	it("lists only the local text the server does not have", () => {
		const s = server();
		let doc = setText(s.doc, id(2), "dos editado");
		doc = append(doc, makeBlock("checklist", { text: "nuevo" }, id(70)));
		doc = append(doc, makeBlock("paragraph", { text: "   " }, id(71)));
		expect(unsavedTexts(s.doc, doc)).toEqual([
			{ id: id(2), type: "paragraph", text: "dos editado" },
			{ id: id(70), type: "checklist", text: "nuevo" },
		]);
	});
});

describe("remoteChanges", () => {
	it("is false when the response only reflects our own batch", () => {
		const before = server();
		const ops = diff(
			before,
			setText(removeBlock(before.doc, id(3)), id(2), "x"),
		);
		const after = fromTree({
			blocks: [
				view(1, "uno", [view(11, "uno.uno")]),
				{ ...view(2, "x"), version: 4 },
			],
		});
		expect(remoteChanges(before, after, ops)).toBe(false);
	});

	it("detects a block someone else changed, added or removed", () => {
		const before = server();
		const ops = diff(before, setText(before.doc, id(2), "x"));
		const edited = fromTree({
			blocks: [
				view(1, "uno", [view(11, "uno.uno")]),
				{ ...view(2, "x"), version: 4 },
				{ ...view(3, "otra pestaña"), version: 4 },
			],
		});
		expect(remoteChanges(before, edited, ops)).toBe(true);
		const removed = fromTree({
			blocks: [
				view(1, "uno", [view(11, "uno.uno")]),
				{ ...view(2, "x"), version: 4 },
			],
		});
		expect(remoteChanges(before, removed, ops)).toBe(true);
	});

	it("ignores descendants removed with a block we deleted", () => {
		const before = server();
		const ops = [{ op: "delete" as const, id: id(1), version: 3 }];
		const after = fromTree({ blocks: [view(2, "dos"), view(3, "tres")] });
		expect(remoteChanges(before, after, ops)).toBe(false);
	});
});
