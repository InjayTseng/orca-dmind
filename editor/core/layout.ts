import { type MindMap, type NodeID, type Topic, subtreeCount } from "./model";

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface Size {
	width: number;
	height: number;
}

export interface Point {
	x: number;
	y: number;
}

export function rect(x: number, y: number, width: number, height: number): Rect {
	return { x, y, width, height };
}

export function rectMaxX(r: Rect): number {
	return r.x + r.width;
}
export function rectMaxY(r: Rect): number {
	return r.y + r.height;
}
export function rectMidX(r: Rect): number {
	return r.x + r.width / 2;
}
export function rectMidY(r: Rect): number {
	return r.y + r.height / 2;
}
export function rectContains(r: Rect, p: Point, inset = 0): boolean {
	return p.x >= r.x - inset && p.x <= rectMaxX(r) + inset && p.y >= r.y - inset && p.y <= rectMaxY(r) + inset;
}
export function rectIntersects(a: Rect, b: Rect): boolean {
	return a.x < rectMaxX(b) && rectMaxX(a) > b.x && a.y < rectMaxY(b) && rectMaxY(a) > b.y;
}
export function rectUnion(a: Rect, b: Rect): Rect {
	const x = Math.min(a.x, b.x);
	const y = Math.min(a.y, b.y);
	return rect(x, y, Math.max(rectMaxX(a), rectMaxX(b)) - x, Math.max(rectMaxY(a), rectMaxY(b)) - y);
}
export function rectInset(r: Rect, dx: number, dy: number): Rect {
	return rect(r.x + dx, r.y + dy, r.width - dx * 2, r.height - dy * 2);
}
export function rectOffset(r: Rect, dx: number, dy: number): Rect {
	return rect(r.x + dx, r.y + dy, r.width, r.height);
}

export interface LayoutMetrics {
	horizontalGap: number[];
	verticalGap: number[];
	attachmentIndent: number;
	attachmentGap: number;
	attachmentMargin: number;
}

export const defaultMetrics: LayoutMetrics = {
	horizontalGap: [52, 38, 30],
	verticalGap: [0, 20, 9, 5],
	attachmentIndent: 22,
	attachmentGap: 14,
	attachmentMargin: 12,
};

function hGap(m: LayoutMetrics, parentDepth: number): number {
	return m.horizontalGap[Math.min(parentDepth, m.horizontalGap.length - 1)];
}
function vGap(m: LayoutMetrics, childDepth: number): number {
	return m.verticalGap[Math.min(childDepth, m.verticalGap.length - 1)];
}

export interface LayoutNode {
	id: NodeID;
	parent: NodeID | null;
	depth: number;
	frame: Rect;
	hasChildren: boolean;
	collapsed: boolean;
	hiddenCount: number;
	attachment: Rect | null;
}

export interface LayoutResult {
	nodes: LayoutNode[];
	indexByID: Map<NodeID, number>;
	bounds: Rect;
}

export function layoutNode(result: LayoutResult, id: NodeID): LayoutNode | undefined {
	const i = result.indexByID.get(id);
	return i === undefined ? undefined : result.nodes[i];
}

interface Box {
	id: NodeID;
	size: Size;
	children: Box[];
	childOffsets: number[];
	top: number;
	bottom: number;
	attachment: Size | null;
	topic: Topic;
	depth: number;
}

export function computeLayout(
	map: MindMap,
	size: (t: Topic, depth: number) => Size,
	metrics: LayoutMetrics = defaultMetrics,
	attachment: (t: Topic) => Size | null = () => null,
): LayoutResult {
	const measure = (t: Topic, depth: number): Box => {
		const s = size(t, depth);
		const box: Box = {
			id: t.id,
			size: s,
			children: [],
			childOffsets: [],
			top: -s.height / 2,
			bottom: s.height / 2,
			attachment: null,
			topic: t,
			depth,
		};
		const a = attachment(t);
		if (a) {
			box.attachment = a;
			box.bottom += metrics.attachmentGap + a.height + metrics.attachmentMargin;
		}
		if (t.collapsed || t.children.length === 0) return box;
		box.children = t.children.map((c) => measure(c, depth + 1));
		const gap = vGap(metrics, depth + 1);
		let cursor = 0;
		const offsets: number[] = [];
		for (const c of box.children) {
			const centre = cursor - c.top;
			offsets.push(centre);
			cursor = centre + c.bottom + gap;
		}
		const mid = (offsets[0] + offsets[offsets.length - 1]) / 2;
		box.childOffsets = offsets.map((o) => o - mid);
		for (let i = 0; i < box.children.length; i++) {
			const c = box.children[i];
			const o = box.childOffsets[i];
			box.top = Math.min(box.top, o + c.top);
			box.bottom = Math.max(box.bottom, o + c.bottom);
		}
		return box;
	};

	const rootBox = measure(map.root, 0);
	const nodes: LayoutNode[] = [];
	const index = new Map<NodeID, number>();
	let minX = Infinity,
		minY = Infinity,
		maxX = -Infinity,
		maxY = -Infinity;

	const place = (b: Box, x: number, centreY: number, parent: NodeID | null): void => {
		const f = rect(x, centreY - b.size.height / 2, b.size.width, b.size.height);
		const attached = b.attachment
			? rect(f.x + metrics.attachmentIndent, rectMaxY(f) + metrics.attachmentGap, b.attachment.width, b.attachment.height)
			: null;
		index.set(b.id, nodes.length);
		nodes.push({
			id: b.id,
			parent,
			depth: b.depth,
			frame: f,
			hasChildren: b.topic.children.length > 0,
			collapsed: b.topic.collapsed && b.topic.children.length > 0,
			hiddenCount: b.topic.collapsed ? subtreeCount(b.topic) - 1 : 0,
			attachment: attached,
		});
		const extent = attached ? rectUnion(f, attached) : f;
		minX = Math.min(minX, extent.x);
		minY = Math.min(minY, extent.y);
		maxX = Math.max(maxX, rectMaxX(extent));
		maxY = Math.max(maxY, rectMaxY(extent));
		const childX = rectMaxX(extent) + hGap(metrics, b.depth);
		for (let i = 0; i < b.children.length; i++) {
			place(b.children[i], childX, centreY + b.childOffsets[i], b.id);
		}
	};
	place(rootBox, 0, 0, null);

	return {
		nodes,
		indexByID: index,
		bounds: rect(minX, minY, maxX - minX, maxY - minY),
	};
}

export type NavDirection = "up" | "down" | "left" | "right";

export function navTarget(
	from: NodeID,
	direction: NavDirection,
	layout: LayoutResult,
	lastVisitedChild: Map<NodeID, NodeID> = new Map(),
): NodeID | null {
	const current = layoutNode(layout, from);
	if (!current) return null;
	switch (direction) {
		case "left":
			return current.parent;
		case "right": {
			if (!current.hasChildren || current.collapsed) return null;
			const children = layout.nodes.filter((n) => n.parent === from);
			const remembered = lastVisitedChild.get(from);
			if (remembered !== undefined && children.some((c) => c.id === remembered)) return remembered;
			return children[0]?.id ?? null;
		}
		case "up":
		case "down": {
			if (current.parent !== null) {
				const siblings = layout.nodes.filter((n) => n.parent === current.parent);
				const i = siblings.findIndex((n) => n.id === from);
				const j = direction === "up" ? i - 1 : i + 1;
				if (j >= 0 && j < siblings.length) return siblings[j].id;
			}
			return vertical(current, direction === "up", layout);
		}
	}
}

function vertical(current: LayoutNode, up: boolean, layout: LayoutResult): NodeID | null {
	const f = current.frame;
	let best: { id: NodeID; score: number } | null = null;
	for (const n of layout.nodes) {
		if (n.id === current.id) continue;
		const g = n.frame;
		const dy = up ? rectMidY(f) - rectMidY(g) : rectMidY(g) - rectMidY(f);
		if (dy <= 1) continue;
		const dx = Math.max(0, Math.max(g.x - rectMaxX(f), f.x - rectMaxX(g)));
		const depthPenalty = n.depth === current.depth ? 0 : 40;
		const score = dy + dx * 3 + depthPenalty;
		if (!best || score < best.score) best = { id: n.id, score };
	}
	return best?.id ?? null;
}

export function vGapAt(metrics: LayoutMetrics, depth: number): number {
	return vGap(metrics, depth);
}
