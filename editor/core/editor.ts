import {
	type MindMap,
	type NodeID,
	type Topic,
	addChild,
	addSibling,
	cloneMap,
	moveTopics,
	neighbourAfterDeleting,
	nodeOf,
	parentID,
	pathOf,
	removeTopics,
	reorder,
	setBold,
	setCollapsed,
	setDone,
	setNote,
	setText,
	topLevel,
	topic,
	withFreshIDs,
} from "./model";

export class Selection {
	ids: NodeID[] = [];
	primary: NodeID | null = null;

	constructor(ids: NodeID[] = [], primary: NodeID | null = null) {
		for (const id of ids) if (!this.ids.includes(id)) this.ids.push(id);
		this.primary = primary ?? ids[ids.length - 1] ?? null;
	}

	static single(id: NodeID): Selection {
		return new Selection([id], id);
	}

	get isEmpty(): boolean {
		return this.ids.length === 0;
	}

	contains(id: NodeID): boolean {
		return this.ids.includes(id);
	}

	toggle(id: NodeID): void {
		const i = this.ids.indexOf(id);
		if (i >= 0) {
			this.ids.splice(i, 1);
			if (this.primary === id) this.primary = this.ids[this.ids.length - 1] ?? null;
		} else {
			this.ids.push(id);
			this.primary = id;
		}
	}

	pruned(map: MindMap): Selection {
		const known = new Set<NodeID>();
		const walk = (t: Topic) => {
			known.add(t.id);
			for (const c of t.children) walk(c);
		};
		walk(map.root);
		const kept = this.ids.filter((id) => known.has(id));
		const p = this.primary !== null && known.has(this.primary) ? this.primary : (kept[kept.length - 1] ?? null);
		return new Selection(kept, p);
	}

	clone(): Selection {
		return new Selection([...this.ids], this.primary);
	}
}

interface Snapshot {
	map: MindMap;
	selection: Selection;
}

/** Owns the map and selection; every mutation is one undo step. */
export class MapEditor {
	map: MindMap;
	selection: Selection;
	onChange: (() => void) | null = null;

	private undoStack: Snapshot[] = [];
	private redoStack: Snapshot[] = [];
	private provisionalBase: Snapshot | null = null;

	constructor(map: MindMap) {
		this.map = map;
		this.selection = Selection.single(map.root.id);
	}

	get hasProvisionalChange(): boolean {
		return this.provisionalBase !== null;
	}

	replaceMap(newMap: MindMap): void {
		this.map = newMap;
		this.provisionalBase = null;
		this.undoStack = [];
		this.redoStack = [];
		this.selection = Selection.single(newMap.root.id);
		this.onChange?.();
	}

	private snapshot(): Snapshot {
		return { map: cloneMap(this.map), selection: this.selection.clone() };
	}

	private restore(s: Snapshot): void {
		this.map = cloneMap(s.map);
		this.selection = s.selection.pruned(this.map);
	}

	perform(_name: string, body: (m: MindMap, s: Selection) => void): void {
		const before = this.snapshot();
		const m = cloneMap(this.map);
		const s = this.selection.clone();
		body(m, s);
		if (mapsEqual(m, this.map) && selectionsEqual(s, this.selection)) {
			this.selection = s;
			return;
		}
		this.map = m;
		this.selection = s.pruned(m);
		if (!this.provisionalBase) {
			this.undoStack.push(before);
			this.redoStack = [];
		}
		this.onChange?.();
	}

	performProvisional(body: (m: MindMap, s: Selection) => void): void {
		if (!this.provisionalBase) this.provisionalBase = this.snapshot();
		const m = cloneMap(this.map);
		const s = this.selection.clone();
		body(m, s);
		this.map = m;
		this.selection = s.pruned(m);
		this.onChange?.();
	}

	commitProvisional(_name: string): void {
		const base = this.provisionalBase;
		if (!base) return;
		this.provisionalBase = null;
		if (!mapsEqual(base.map, this.map)) {
			this.undoStack.push(base);
			this.redoStack = [];
		}
	}

	rollbackProvisional(): void {
		const base = this.provisionalBase;
		if (!base) return;
		this.provisionalBase = null;
		this.restore(base);
		this.onChange?.();
	}

	undo(): boolean {
		if (this.provisionalBase) {
			this.rollbackProvisional();
			return true;
		}
		const prev = this.undoStack.pop();
		if (!prev) return false;
		this.redoStack.push(this.snapshot());
		this.restore(prev);
		this.onChange?.();
		return true;
	}

	redo(): boolean {
		const next = this.redoStack.pop();
		if (!next) return false;
		this.undoStack.push(this.snapshot());
		this.restore(next);
		this.onChange?.();
		return true;
	}

	addChildForEditing(): NodeID | null {
		const parent = this.selection.primary;
		if (parent === null) return null;
		const neu = topic("");
		try {
			this.performProvisional((m, s) => {
				addChild(m, parent, neu);
				s.ids = [neu.id];
				s.primary = neu.id;
			});
		} catch {
			return null;
		}
		return neu.id;
	}

	addSiblingForEditing(before = false): NodeID | null {
		const anchor = this.selection.primary;
		if (anchor === null) return null;
		if (anchor === this.map.root.id) return this.addChildForEditing();
		const neu = topic("");
		try {
			this.performProvisional((m, s) => {
				addSibling(m, anchor, neu, before);
				s.ids = [neu.id];
				s.primary = neu.id;
			});
		} catch {
			return null;
		}
		return neu.id;
	}

	commitText(text: string, id: NodeID): void {
		if (this.hasProvisionalChange) {
			this.performProvisional((m) => setText(m, id, text));
			this.commitProvisional("Add Topic");
		} else if (nodeOf(this.map, id)?.text !== text) {
			this.perform("Edit Text", (m) => setText(m, id, text));
		}
	}

	commitNote(note: string, id: NodeID): void {
		const cleaned = note.replace(/^\s+|\s+$/g, "");
		const current = nodeOf(this.map, id)?.note;
		if (current === undefined || current === cleaned) return;
		this.perform(cleaned.length === 0 ? "Delete Note" : current.length === 0 ? "Add Note" : "Edit Note", (m) =>
			setNote(m, id, cleaned),
		);
	}

	cancelText(_id: NodeID): void {
		if (this.hasProvisionalChange) this.rollbackProvisional();
	}

	deleteSelection(): void {
		const targets = topLevel(this.map, this.selection.ids).filter((id) => id !== this.map.root.id);
		if (targets.length === 0) return;
		const next = neighbourAfterDeleting(this.map, targets);
		this.perform("Delete Topic", (m, s) => {
			removeTopics(m, targets);
			const keep = next ?? m.root.id;
			s.ids = [keep];
			s.primary = keep;
		});
	}

	toggleDoneSelection(): void {
		const topics = this.selection.ids.map((id) => nodeOf(this.map, id)).filter((t): t is Topic => t !== null);
		if (topics.length === 0) return;
		const clear = topics.every((t) => t.done);
		const ids = [...this.selection.ids];
		this.perform(clear ? "Mark Not Done" : "Mark Done", (m) => {
			for (const id of ids) setDone(m, id, !clear);
		});
	}

	toggleBoldSelection(): void {
		const topics = this.selection.ids.map((id) => nodeOf(this.map, id)).filter((t): t is Topic => t !== null);
		if (topics.length === 0) return;
		const clear = topics.every((t) => t.bold);
		const ids = [...this.selection.ids];
		this.perform(clear ? "Remove Bold" : "Bold", (m) => {
			for (const id of ids) setBold(m, id, !clear);
		});
	}

	toggleFoldSelection(): void {
		const targets = this.selection.ids.filter((id) => (nodeOf(this.map, id)?.children.length ?? 0) > 0);
		if (targets.length === 0) return;
		const collapse = !(nodeOf(this.map, targets[0])?.collapsed ?? false);
		this.perform(collapse ? "Collapse" : "Expand", (m) => {
			for (const id of targets) setCollapsed(m, id, collapse);
		});
	}

	toggleFold(id: NodeID): void {
		const n = nodeOf(this.map, id);
		if (!n || n.children.length === 0) return;
		this.perform(n.collapsed ? "Expand" : "Collapse", (m) => setCollapsed(m, id, !n.collapsed));
	}

	/** Folds every branch under `rootID`, leaving that topic open so only its
	 *  direct children show. If anything under it is already folded, unfolds
	 *  the whole subtree instead. */
	toggleFoldSubtopics(rootID: NodeID): void {
		const root = nodeOf(this.map, rootID);
		if (!root || root.children.length === 0) return;
		const branches = branchesBelow(root);
		if (branches.length === 0) return;
		const unfold = root.collapsed || branches.some((t) => t.collapsed);
		this.perform(unfold ? "Expand All Subtopics" : "Collapse Subtopics", (m) => {
			setCollapsed(m, rootID, false);
			for (const t of branches) setCollapsed(m, t.id, !unfold);
		});
	}

	reorderSelection(by: number): void {
		const id = this.selection.primary;
		if (id === null || id === this.map.root.id) return;
		this.perform(by < 0 ? "Move Up" : "Move Down", (m) => {
			reorder(m, id, by);
		});
	}

	private selectedSiblings(): { parent: Topic; ids: NodeID[]; firstIndex: number } | null {
		const ids = topLevel(this.map, this.selection.ids);
		const first = ids[0];
		if (first === undefined) return null;
		const pid = parentID(this.map, first);
		if (pid === null) return null;
		const parent = nodeOf(this.map, pid);
		if (!parent) return null;
		if (!ids.every((id) => parentID(this.map, id) === pid)) return null;
		const index = parent.children.findIndex((c) => c.id === first);
		if (index < 0) return null;
		return { parent, ids, firstIndex: index };
	}

	indentTarget(): NodeID | null {
		const group = this.selectedSiblings();
		if (!group) return null;
		return group.parent.children.slice(0, group.firstIndex).at(-1)?.id ?? null;
	}

	indentSelection(): void {
		const group = this.selectedSiblings();
		const target = this.indentTarget();
		if (!group || target === null) return;
		this.perform("Indent", (m) => moveTopics(m, group.ids, target));
	}

	canOutdentSelection(viewRoot: NodeID): boolean {
		const group = this.selectedSiblings();
		if (!group) return false;
		return group.parent.id !== viewRoot && group.parent.id !== this.map.root.id;
	}

	outdentSelection(viewRoot: NodeID): void {
		if (!this.canOutdentSelection(viewRoot)) return;
		const group = this.selectedSiblings();
		if (!group) return;
		const parentPath = pathOf(this.map, group.parent.id);
		if (!parentPath || parentPath.length === 0) return;
		const grandparent = parentID(this.map, group.parent.id);
		if (grandparent === null) return;
		const parentIndex = parentPath[parentPath.length - 1];
		this.perform("Outdent", (m) => moveTopics(m, group.ids, grandparent, parentIndex + 1));
	}

	insertParentForEditing(viewRoot: NodeID): NodeID | null {
		const group = this.selectedSiblings();
		if (!group || group.ids.includes(viewRoot)) return null;
		const neu = topic("");
		try {
			this.performProvisional((m, s) => {
				addChild(m, group.parent.id, neu, group.firstIndex);
				moveTopics(m, group.ids, neu.id);
				s.ids = [neu.id];
				s.primary = neu.id;
			});
		} catch {
			return null;
		}
		return neu.id;
	}

	move(ids: NodeID[], parent: NodeID, index: number | null): boolean {
		try {
			this.perform("Move Topic", (m, s) => {
				moveTopics(m, ids, parent, index ?? undefined);
				const kept = topLevel(m, ids);
				s.ids = kept;
				if (s.primary === null || !kept.includes(s.primary)) s.primary = kept[0] ?? null;
			});
			return true;
		} catch {
			return false;
		}
	}

	paste(topics: Topic[]): void {
		const parent = this.selection.primary;
		if (parent === null || topics.length === 0) return;
		const fresh = topics.map(withFreshIDs);
		this.perform("Paste", (m, s) => {
			for (const t of fresh) addChild(m, parent, t);
			s.ids = fresh.map((t) => t.id);
			s.primary = fresh[0]?.id ?? parent;
		});
	}

	selectedSubtrees(): Topic[] {
		return topLevel(this.map, this.selection.ids)
			.map((id) => nodeOf(this.map, id))
			.filter((t): t is Topic => t !== null);
	}
}

/** Descendants that have children of their own. */
function branchesBelow(topic: Topic): Topic[] {
	const out: Topic[] = [];
	for (const child of topic.children) {
		if (child.children.length > 0) out.push(child);
		out.push(...branchesBelow(child));
	}
	return out;
}

function mapsEqual(a: MindMap, b: MindMap): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

function selectionsEqual(a: Selection, b: Selection): boolean {
	return a.primary === b.primary && a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i]);
}
