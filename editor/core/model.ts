/** Stable in-memory identity of a topic. Not persisted; regenerated on load. */
export type NodeID = number;

let nextID = 1;
export function makeID(): NodeID {
	return nextID++;
}

export interface Topic {
	id: NodeID;
	text: string;
	collapsed: boolean;
	done: boolean;
	bold: boolean;
	note: string;
	children: Topic[];
	extraAttributes: Record<string, string>;
}

export function topic(
	text = "",
	opts: Partial<Omit<Topic, "id" | "text">> & { id?: NodeID } = {},
): Topic {
	return {
		id: opts.id ?? makeID(),
		text,
		collapsed: opts.collapsed ?? false,
		done: opts.done ?? false,
		bold: opts.bold ?? false,
		note: opts.note ?? "",
		children: opts.children ?? [],
		extraAttributes: opts.extraAttributes ?? {},
	};
}

export function cloneTopic(t: Topic): Topic {
	return {
		...t,
		extraAttributes: { ...t.extraAttributes },
		children: t.children.map(cloneTopic),
	};
}

export function withFreshIDs(t: Topic): Topic {
	return { ...cloneTopic(t), id: makeID(), children: t.children.map(withFreshIDs) };
}

export function forEachTopic(t: Topic, depth: number, body: (t: Topic, depth: number) => void): void {
	body(t, depth);
	for (const c of t.children) forEachTopic(c, depth + 1, body);
}

export function subtreeCount(t: Topic): number {
	return t.children.reduce((n, c) => n + subtreeCount(c), 1);
}

export interface HeadElement {
	name: string;
	value: string;
}

export const DEFAULT_ROOT_TEXT = "Central Topic";

export interface MindMap {
	root: Topic;
	headExtras: HeadElement[];
}

export function emptyMap(text = DEFAULT_ROOT_TEXT): MindMap {
	return { root: topic(text), headExtras: [] };
}

export function cloneMap(m: MindMap): MindMap {
	return { root: cloneTopic(m.root), headExtras: m.headExtras.map((h) => ({ ...h })) };
}

export function mapTitle(m: MindMap): string {
	const t = m.root.text.split(/\n/).join(" ").trim();
	return t.length === 0 ? "Untitled" : t;
}

export function pathOf(m: MindMap, id: NodeID): number[] | null {
	if (m.root.id === id) return [];
	const path: number[] = [];
	const walk = (t: Topic): boolean => {
		for (let i = 0; i < t.children.length; i++) {
			path.push(i);
			if (t.children[i].id === id || walk(t.children[i])) return true;
			path.pop();
		}
		return false;
	};
	return walk(m.root) ? path : null;
}

export function topicAt(m: MindMap, path: number[]): Topic {
	let t = m.root;
	for (const i of path) t = t.children[i];
	return t;
}

function modify(m: MindMap, path: number[], body: (t: Topic) => void): void {
	const go = (t: Topic, p: number[]): void => {
		if (p.length === 0) {
			body(t);
			return;
		}
		go(t.children[p[0]], p.slice(1));
	};
	go(m.root, path);
}

export function nodeOf(m: MindMap, id: NodeID): Topic | null {
	const p = pathOf(m, id);
	return p ? topicAt(m, p) : null;
}

export function parentID(m: MindMap, id: NodeID): NodeID | null {
	const p = pathOf(m, id);
	if (!p || p.length === 0) return null;
	return topicAt(m, p.slice(0, -1)).id;
}

export function isDescendant(m: MindMap, id: NodeID, ancestor: NodeID): boolean {
	const a = nodeOf(m, ancestor);
	if (!a) return false;
	let found = false;
	forEachTopic(a, 0, (t) => {
		if (t.id === id) found = true;
	});
	return found;
}

export function allIDs(m: MindMap): NodeID[] {
	const ids: NodeID[] = [];
	forEachTopic(m.root, 0, (t) => ids.push(t.id));
	return ids;
}

/** Removes ids whose ancestor is also in the list, preserving document order. */
export function topLevel(m: MindMap, ids: NodeID[]): NodeID[] {
	const set = new Set(ids);
	const result: NodeID[] = [];
	const walk = (t: Topic): void => {
		if (set.has(t.id)) {
			result.push(t.id);
			return;
		}
		for (const c of t.children) walk(c);
	};
	walk(m.root);
	return result;
}

export class TreeError extends Error {
	constructor(public readonly code: "notFound" | "cannotModifyRoot" | "invalidReparent") {
		super(code);
		this.name = "TreeError";
	}
}

export function addChild(m: MindMap, parent: NodeID, child: Topic, index?: number): void {
	const p = pathOf(m, parent);
	if (!p) throw new TreeError("notFound");
	modify(m, p, (t) => {
		const i = Math.min(Math.max(index ?? t.children.length, 0), t.children.length);
		t.children.splice(i, 0, child);
		t.collapsed = false;
	});
}

export function addSibling(m: MindMap, sibling: NodeID, neu: Topic, before = false): void {
	const p = pathOf(m, sibling);
	if (!p) throw new TreeError("notFound");
	if (p.length === 0) throw new TreeError("cannotModifyRoot");
	const idx = p[p.length - 1];
	modify(m, p.slice(0, -1), (t) => {
		t.children.splice(before ? idx : idx + 1, 0, neu);
	});
}

export function removeTopics(m: MindMap, ids: NodeID[]): Topic[] {
	const top = topLevel(m, ids);
	if (top.includes(m.root.id)) throw new TreeError("cannotModifyRoot");
	const known = new Set(allIDs(m));
	if (ids.some((id) => !known.has(id))) throw new TreeError("notFound");
	const removed: Topic[] = [];
	const paths = top
		.map((id) => pathOf(m, id)!)
		.sort((a, b) => {
			const n = Math.min(a.length, b.length);
			for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
			return a.length - b.length;
		});
	for (const p of paths.reverse()) {
		const idx = p[p.length - 1];
		modify(m, p.slice(0, -1), (t) => {
			removed.push(t.children.splice(idx, 1)[0]);
		});
	}
	return removed.reverse();
}

export function setText(m: MindMap, id: NodeID, text: string): void {
	const p = pathOf(m, id);
	if (!p) throw new TreeError("notFound");
	modify(m, p, (t) => {
		t.text = text;
	});
}

export function setDone(m: MindMap, id: NodeID, done: boolean): void {
	const p = pathOf(m, id);
	if (!p) throw new TreeError("notFound");
	modify(m, p, (t) => {
		t.done = done;
	});
}

export function setBold(m: MindMap, id: NodeID, bold: boolean): void {
	const p = pathOf(m, id);
	if (!p) throw new TreeError("notFound");
	modify(m, p, (t) => {
		t.bold = bold;
	});
}

export function setNote(m: MindMap, id: NodeID, note: string): void {
	const p = pathOf(m, id);
	if (!p) throw new TreeError("notFound");
	modify(m, p, (t) => {
		t.note = note;
	});
}

export function setCollapsed(m: MindMap, id: NodeID, collapsed: boolean): void {
	const p = pathOf(m, id);
	if (!p) throw new TreeError("notFound");
	modify(m, p, (t) => {
		t.collapsed = collapsed && t.children.length > 0;
	});
}

export function moveTopics(m: MindMap, ids: NodeID[], newParent: NodeID, index?: number): void {
	const top = topLevel(m, ids);
	if (top.length === 0) throw new TreeError("notFound");
	if (top.includes(m.root.id)) throw new TreeError("cannotModifyRoot");
	const parentNode = nodeOf(m, newParent);
	if (!parentNode) throw new TreeError("notFound");
	for (const id of top) if (isDescendant(m, newParent, id)) throw new TreeError("invalidReparent");

	let insertAt = index ?? parentNode.children.length;
	const moving = new Set(top);
	const removedBefore = parentNode.children
		.slice(0, Math.max(0, Math.min(insertAt, parentNode.children.length)))
		.filter((c) => moving.has(c.id)).length;
	insertAt -= removedBefore;

	const copy = cloneMap(m);
	const moved = removeTopics(copy, top);
	const pp = pathOf(copy, newParent);
	if (!pp) throw new TreeError("notFound");
	modify(copy, pp, (t) => {
		const i = Math.min(Math.max(insertAt, 0), t.children.length);
		t.children.splice(i, 0, ...moved);
		t.collapsed = false;
	});
	m.root = copy.root;
	m.headExtras = copy.headExtras;
}

export function reorder(m: MindMap, id: NodeID, delta: number): boolean {
	const p = pathOf(m, id);
	if (!p) throw new TreeError("notFound");
	if (p.length === 0) throw new TreeError("cannotModifyRoot");
	const idx = p[p.length - 1];
	const parentPath = p.slice(0, -1);
	const count = topicAt(m, parentPath).children.length;
	const target = idx + delta;
	if (target < 0 || target >= count || delta === 0) return false;
	modify(m, parentPath, (t) => {
		const [n] = t.children.splice(idx, 1);
		t.children.splice(target, 0, n);
	});
	return true;
}

export function neighbourAfterDeleting(m: MindMap, ids: NodeID[]): NodeID | null {
	const top = topLevel(m, ids);
	const first = top[0];
	if (first === undefined) return null;
	const p = pathOf(m, first);
	if (!p || p.length === 0) return null;
	const idx = p[p.length - 1];
	const moving = new Set(top);
	const parent = topicAt(m, p.slice(0, -1));
	const next = parent.children.slice(idx + 1).find((c) => !moving.has(c.id));
	if (next) return next.id;
	const prev = [...parent.children.slice(0, idx)].reverse().find((c) => !moving.has(c.id));
	if (prev) return prev.id;
	return parent.id;
}

export interface ProgressCount {
	done: number;
	total: number;
}

export interface TaskProgress {
	done: Set<NodeID>;
	counts: Map<NodeID, ProgressCount>;
}

export function taskProgress(m: MindMap): TaskProgress {
	const done = new Set<NodeID>();
	const counts = new Map<NodeID, ProgressCount>();
	const walk = (t: Topic, inherited: boolean): ProgressCount => {
		const isDone = inherited || t.done;
		if (isDone) done.add(t.id);
		if (t.children.length === 0) return { done: isDone ? 1 : 0, total: 1 };
		const count = { done: 0, total: 0 };
		for (const c of t.children) {
			const sub = walk(c, isDone);
			count.done += sub.done;
			count.total += sub.total;
		}
		if (count.done > 0) counts.set(t.id, count);
		return count;
	};
	walk(m.root, false);
	return { done, counts };
}
