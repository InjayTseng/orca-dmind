import {
	type LayoutNode,
	type LayoutResult,
	type Point,
	type Rect,
	rectContains,
	rectInset,
	rectMaxX,
	rectMaxY,
	rectMidY,
} from "./core/layout";
import { type NodeID } from "./core/model";
import { BADGE_GAP, LINE_GAP, NOTE_MARK_GAP, NOTE_MARK_SIZE, fontMetrics, wrappedLines } from "./measure";
import { fontCSS, nodeStyle, type Palette } from "./theme";

export interface RenderInput {
	layout: LayoutResult;
	frames: Map<NodeID, Rect>;
	text: Map<NodeID, string>;
	selection: Set<NodeID>;
	editingID: NodeID | null;
	hoverID: NodeID | null;
	done: Set<NodeID>;
	bold: Set<NodeID>;
	badges: Map<NodeID, string>;
	noteMarks: Set<NodeID>;
	dragged: Set<NodeID>;
	rootContinues?: boolean;
}

export function textRect(frame: Rect, depth: number): Rect {
	const s = nodeStyle(depth);
	return rectInset(frame, s.paddingX, s.paddingY);
}

export function rightAnchor(f: Rect, depth: number): Point {
	return nodeStyle(depth).shape === "underline"
		? { x: rectMaxX(f), y: rectMaxY(f) }
		: { x: rectMaxX(f), y: rectMidY(f) };
}
export function leftAnchor(f: Rect, depth: number): Point {
	return nodeStyle(depth).shape === "underline" ? { x: f.x, y: rectMaxY(f) } : { x: f.x, y: rectMidY(f) };
}

export function foldButtonRect(f: Rect, depth: number, hiddenCount: number): Rect {
	const a = rightAnchor(f, depth);
	const h = 16;
	const w = hiddenCount > 0 ? Math.max(h, String(hiddenCount).length * 7 + 10) : h;
	return { x: a.x + 4, y: a.y - h / 2, width: w, height: h };
}

function roundRect(ctx: CanvasRenderingContext2D, r: Rect, radius: number): void {
	const rad = Math.max(0, Math.min(radius, r.width / 2, r.height / 2));
	ctx.beginPath();
	ctx.moveTo(r.x + rad, r.y);
	ctx.arcTo(rectMaxX(r), r.y, rectMaxX(r), rectMaxY(r), rad);
	ctx.arcTo(rectMaxX(r), rectMaxY(r), r.x, rectMaxY(r), rad);
	ctx.arcTo(r.x, rectMaxY(r), r.x, r.y, rad);
	ctx.arcTo(r.x, r.y, rectMaxX(r), r.y, rad);
	ctx.closePath();
}

export function drawMap(ctx: CanvasRenderingContext2D, input: RenderInput, pal: Palette): void {
	ctx.lineCap = "round";
	for (const n of input.layout.nodes) {
		if (n.parent === null) continue;
		const pf = input.frames.get(n.parent);
		const f = input.frames.get(n.id);
		if (!pf || !f) continue;
		const from = rightAnchor(pf, n.depth - 1);
		const to = leftAnchor(f, n.depth);
		ctx.globalAlpha = input.dragged.has(n.id) ? 0.35 : 1;
		ctx.strokeStyle = pal.connector;
		ctx.lineWidth = n.depth === 1 ? 1.8 : 1.3;
		ctx.beginPath();
		ctx.moveTo(from.x, from.y);
		const dx = (to.x - from.x) * 0.5;
		ctx.bezierCurveTo(from.x + dx, from.y, to.x - dx, to.y, to.x, to.y);
		ctx.stroke();
	}
	ctx.globalAlpha = 1;

	if (input.rootContinues) {
		const root = input.layout.nodes.find((n) => n.parent === null);
		const f = root ? input.frames.get(root.id) : undefined;
		if (root && f) drawContinuation(ctx, f, root.depth, pal);
	}

	for (const n of input.layout.nodes) {
		const f = input.frames.get(n.id);
		if (!f) continue;
		ctx.save();
		if (input.dragged.has(n.id)) ctx.globalAlpha = 0.35;
		drawNode(ctx, n, f, input, pal);
		ctx.restore();
	}
}

function drawNode(
	ctx: CanvasRenderingContext2D,
	n: LayoutNode,
	f: Rect,
	input: RenderInput,
	pal: Palette,
): void {
	const bold = input.bold.has(n.id);
	const style = nodeStyle(n.depth, bold);
	const selected = input.selection.has(n.id);
	const editing = n.id === input.editingID;

	switch (style.shape) {
		case "pill":
			roundRect(ctx, f, f.height / 2);
			ctx.fillStyle = pal.rootFill;
			ctx.fill();
			break;
		case "box":
			roundRect(ctx, rectInset(f, 0.5, 0.5), style.cornerRadius);
			ctx.fillStyle = pal.boxFill;
			ctx.fill();
			ctx.strokeStyle = pal.boxStroke;
			ctx.lineWidth = 1;
			ctx.stroke();
			break;
		case "underline":
			if (editing) {
				roundRect(ctx, rectInset(f, -3, 0), style.cornerRadius);
				ctx.fillStyle = hexAlpha(pal.accent, 0.14);
				ctx.fill();
			}
			ctx.beginPath();
			ctx.moveTo(f.x, rectMaxY(f) - 0.5);
			ctx.lineTo(rectMaxX(f), rectMaxY(f) - 0.5);
			ctx.lineWidth = 1.3;
			ctx.strokeStyle = editing ? pal.accent : pal.underline;
			ctx.stroke();
			if (selected && !editing) {
				roundRect(ctx, rectInset(f, -3.25, -0.75), style.cornerRadius);
				ctx.lineWidth = 1.5;
				ctx.strokeStyle = pal.accent;
				ctx.stroke();
			}
			break;
	}

	if (selected && style.shape !== "underline") {
		const ring = rectInset(f, -3.5, -3.5);
		roundRect(ctx, ring, style.shape === "pill" ? ring.height / 2 : style.cornerRadius + 3.5);
		ctx.lineWidth = 2.2;
		ctx.strokeStyle = pal.accent;
		ctx.stroke();
	}

	const tr = textRect(f, n.depth);
	const isDone = input.done.has(n.id);
	const text = input.text.get(n.id) ?? "";
	if (n.id !== input.editingID && text.length > 0) {
		ctx.font = fontCSS(style);
		ctx.fillStyle =
			style.shape === "pill" ? pal.rootText : isDone ? hexAlpha(pal.label, 0.42) : pal.label;
		ctx.textBaseline = "alphabetic";
		const lines = wrappedLines(text, style);
		const { ascent, descent, lineHeight } = fontMetrics(style);
		const step = lineHeight + LINE_GAP;
		const block = lines.length * lineHeight + Math.max(0, lines.length - 1) * LINE_GAP;
		const start = tr.y + (tr.height - block) / 2;
		lines.forEach((line, i) => {
			const baseline = start + ascent + i * step;
			ctx.fillText(line, tr.x, baseline);
			if (isDone) {
				const w = ctx.measureText(line).width;
				const mid = baseline - (ascent - descent) / 2;
				ctx.beginPath();
				ctx.moveTo(tr.x, mid);
				ctx.lineTo(tr.x + w, mid);
				ctx.strokeStyle = ctx.fillStyle;
				ctx.lineWidth = 1;
				ctx.stroke();
			}
		});
	}

	if (n.hasChildren && (n.collapsed || n.id === input.hoverID || selected)) {
		drawFold(ctx, n, f, pal);
	}

	const badge = input.badges.get(n.id);
	if (badge && n.id !== input.editingID) {
		ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, Monaco, "Courier New", monospace';
		ctx.fillStyle = style.shape === "pill" ? hexAlpha(pal.rootText, 0.7) : hexAlpha(pal.label, 0.55);
		ctx.textBaseline = "middle";
		const tw = ctx.measureText(text.split("\n")[0] ?? "").width;
		ctx.fillText(badge, tr.x + tw + (input.noteMarks.has(n.id) ? NOTE_MARK_SIZE + NOTE_MARK_GAP : 0) + BADGE_GAP, rectMidY(f));
	}
}

function drawContinuation(ctx: CanvasRenderingContext2D, f: Rect, depth: number, pal: Palette): void {
	const end = leftAnchor(f, depth);
	const length = 76;
	const startX = end.x - length;
	ctx.save();
	ctx.lineCap = "round";
	ctx.lineWidth = 2.5;
	ctx.setLineDash([8, 6]);
	const grad = ctx.createLinearGradient(startX, end.y, end.x, end.y);
	grad.addColorStop(0, withAlpha(pal.continuation, 0));
	grad.addColorStop(0.22, pal.continuation);
	grad.addColorStop(1, pal.continuation);
	ctx.strokeStyle = grad;
	ctx.beginPath();
	ctx.moveTo(startX, end.y);
	ctx.lineTo(end.x, end.y);
	ctx.stroke();
	ctx.restore();
}

function withAlpha(color: string, a: number): string {
	const m = color.match(/rgba?\(([^)]+)\)/);
	if (m) {
		const parts = m[1].split(",").map((s) => s.trim());
		return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${a})`;
	}
	return hexAlpha(color, a);
}

function drawFold(ctx: CanvasRenderingContext2D, n: LayoutNode, f: Rect, pal: Palette): void {
	const r = foldButtonRect(f, n.depth, n.collapsed ? n.hiddenCount : 0);
	ctx.strokeStyle = pal.foldStroke;
	ctx.fillStyle = pal.canvas;
	ctx.lineWidth = 1.2;
	if (n.collapsed && n.hiddenCount > 0) {
		roundRect(ctx, r, r.height / 2);
		ctx.fill();
		ctx.stroke();
		ctx.fillStyle = pal.foldStroke;
		ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, Monaco, "Courier New", monospace';
		ctx.textBaseline = "middle";
		ctx.textAlign = "center";
		ctx.fillText(String(n.hiddenCount), r.x + r.width / 2, r.y + r.height / 2 + 0.5);
		ctx.textAlign = "start";
	} else {
		ctx.beginPath();
		ctx.arc(r.x + r.width / 2, r.y + r.height / 2, 5, 0, Math.PI * 2);
		ctx.fill();
		ctx.stroke();
		if (n.collapsed) {
			ctx.beginPath();
			ctx.moveTo(r.x + 5, r.y + r.height / 2);
			ctx.lineTo(rectMaxX(r) - 5, r.y + r.height / 2);
			ctx.moveTo(r.x + r.width / 2, r.y + 5);
			ctx.lineTo(r.x + r.width / 2, rectMaxY(r) - 5);
			ctx.stroke();
		}
	}
}

function hexAlpha(color: string, a: number): string {
	if (color.startsWith("rgb(")) return color.replace("rgb(", "rgba(").replace(")", `,${a})`);
	if (color.startsWith("#") && color.length === 7) {
		const n = parseInt(color.slice(1), 16);
		const r = (n >> 16) & 255,
			g = (n >> 8) & 255,
			b = n & 255;
		return `rgba(${r},${g},${b},${a})`;
	}
	return color;
}

export function hitNode(layout: LayoutResult, frames: Map<NodeID, Rect>, p: Point, inset = 2): LayoutNode | null {
	for (let i = layout.nodes.length - 1; i >= 0; i--) {
		const n = layout.nodes[i];
		const f = frames.get(n.id);
		if (f && rectContains(f, p, inset)) return n;
	}
	return null;
}

export function hitFold(
	layout: LayoutResult,
	frames: Map<NodeID, Rect>,
	p: Point,
	hoverID: NodeID | null,
	selected: Set<NodeID>,
): LayoutNode | null {
	for (const n of layout.nodes) {
		if (!n.hasChildren) continue;
		const f = frames.get(n.id);
		if (!f) continue;
		const show = n.collapsed || n.id === hoverID || selected.has(n.id);
		if (!show) continue;
		const r = foldButtonRect(f, n.depth, n.collapsed ? n.hiddenCount : 0);
		if (rectContains(rectInset(r, -3, -3), p)) return n;
	}
	return null;
}


