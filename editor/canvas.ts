import { MapEditor, Selection } from "./core/editor";
import {
	type LayoutResult,
	type Point,
	type Rect,
	computeLayout,
	defaultMetrics,
	layoutNode,
	navTarget,
	rectMaxX,
	rectMaxY,
	rectMidY,
	rectOffset,
	vGapAt,
} from "./core/layout";
import { type MindMap, type NodeID, type Topic, nodeOf, pathOf, taskProgress, topLevel } from "./core/model";
import { parseOutline, tabIndented } from "./core/files";
import { fontMetrics, nodeSize } from "./measure";
import { drawMap, hitFold, hitNode, type RenderInput } from "./render";
import { LAYOUT_DURATION, fallbackTokens, nodeStyle, palette, type Palette, type ThemeTokens } from "./theme";

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	cls: string,
	attrs?: Record<string, string>,
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.className = cls;
	if (attrs) {
		for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
	}
	return node;
}

type DropTarget =
	| { kind: "child"; parent: NodeID }
	| { kind: "sibling"; parent: NodeID; index: number; y: number };

type MouseState =
	| { kind: "idle" }
	| { kind: "pressed"; id: NodeID; start: Point; mods: { shift: boolean; meta: boolean } }
	| { kind: "drag"; ids: NodeID[]; start: Point; current: Point }
	| { kind: "pan"; last: Point }
	| { kind: "marquee"; start: Point; current: Point; base: Selection };

export class MindCanvas {
	readonly el: HTMLDivElement;
	readonly canvas: HTMLCanvasElement;
	private readonly editorEl: HTMLTextAreaElement;
	private ctx: CanvasRenderingContext2D;
	editor: MapEditor;
	onDirty: (() => void) | null = null;

	private layout: LayoutResult = { nodes: [], indexByID: new Map(), bounds: { x: 0, y: 0, width: 0, height: 0 } };
	private displayFrames = new Map<NodeID, Rect>();
	private cam = { x: -80, y: 0, scale: 1 };
	private pal: Palette;
	private dark = false;
	private hoverID: NodeID | null = null;
	private lastVisited = new Map<NodeID, NodeID>();
	private mouse: MouseState = { kind: "idle" };
	private drop: DropTarget | null = null;
	private spaceHeld = false;
	private spaceUsedForPan = false;
	private editingID: NodeID | null = null;
	private composing = false;
	private anim: { from: Map<NodeID, Rect>; start: number; duration: number } | null = null;
	private raf = 0;
	private fittedOnce = false;
	private focusStack: NodeID[] = [];
	private readonly focusBar: HTMLButtonElement;

	constructor(editor: MapEditor) {
		this.editor = editor;
		this.el = el("div", "dmind-view", { tabindex: "0" });
		this.canvas = el("canvas", "dmind-canvas");
		this.el.append(this.canvas);
		this.ctx = this.canvas.getContext("2d")!;
		this.editorEl = el("textarea", "dmind-editor", { spellcheck: "false", rows: "1" });
		this.el.append(this.editorEl);
		this.focusBar = el("button", "dmind-focus-bar", {
			type: "button",
			title: "Show whole map (⇧⌘↩)",
			tabindex: "-1",
		});
		this.el.append(this.focusBar);
		this.focusBar.hidden = true;
		this.focusBar.addEventListener("click", () => {
			this.clearFocus();
			this.focus();
		});
		this.pal = palette(fallbackTokens(false, "#4a8"), false);
		this.bind();
		this.editor.onChange = () => {
			this.validateFocus();
			this.updateFocusBar();
			this.relayout(true);
			this.onDirty?.();
		};
		this.relayout(false);
	}

	get focusID(): NodeID | null {
		return this.focusStack[this.focusStack.length - 1] ?? null;
	}

	get viewRootID(): NodeID {
		return this.focusID ?? this.editor.map.root.id;
	}

	private visibleMap(): MindMap {
		const id = this.focusID;
		if (id === null) return this.editor.map;
		const node = nodeOf(this.editor.map, id);
		if (!node) return this.editor.map;
		return { root: node, headExtras: this.editor.map.headExtras };
	}

	setTheme(tokens: ThemeTokens, dark: boolean): void {
		this.dark = dark;
		this.pal = palette(tokens, dark);
		this.el.style.background = this.pal.canvas;
		this.paint();
	}

	focus(): void {
		this.el.focus();
	}

	isEditing(): boolean {
		return this.editingID !== null;
	}

	destroy(): void {
		window.cancelAnimationFrame(this.raf);
		this.ro.disconnect();
		window.removeEventListener("keyup", this.onKeyUp);
	}

	private ro = new ResizeObserver(() => this.resize());
	private lastEventStamp = -1;
	private lastActionAt = 0;
	private lastActionName = "";

	private bind(): void {
		this.ro.observe(this.el);
		this.el.addEventListener("keydown", (e) => {
			if (this.handleAppKey(e)) {
				e.preventDefault();
				e.stopPropagation();
			}
		});
		window.addEventListener("keyup", this.onKeyUp);
		this.canvas.addEventListener("pointerdown", (e) => this.onPointerDown(e));
		this.canvas.addEventListener("pointermove", (e) => this.onPointerMove(e));
		this.canvas.addEventListener("pointerup", (e) => this.onPointerUp(e));
		this.canvas.addEventListener("pointercancel", (e) => this.onPointerUp(e));
		this.canvas.addEventListener("dblclick", (e) => this.onDblClick(e));
		this.el.addEventListener(
			"wheel",
			(e) => {
				e.preventDefault();
				this.onWheel(e);
			},
			{ passive: false },
		);
		this.editorEl.addEventListener("compositionstart", () => {
			this.composing = true;
		});
		this.editorEl.addEventListener("compositionend", () => {
			this.composing = false;
		});
		this.editorEl.addEventListener("keydown", (e) => this.onEditorKey(e));
		this.editorEl.addEventListener("input", () => this.syncEditorSize());
		this.el.addEventListener("copy", (e) => this.onCopy(e));
		this.el.addEventListener("cut", (e) => this.onCut(e));
		this.el.addEventListener("paste", (e) => this.onPaste(e));
	}

	private resize(): void {
		const dpr = window.devicePixelRatio || 1;
		const w = this.el.clientWidth;
		const h = this.el.clientHeight;
		this.canvas.width = Math.max(1, Math.floor(w * dpr));
		this.canvas.height = Math.max(1, Math.floor(h * dpr));
		this.canvas.style.width = `${w}px`;
		this.canvas.style.height = `${h}px`;
		this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		if (!this.fittedOnce && w > 0 && h > 0) {
			this.fit(false);
			this.fittedOnce = true;
		}
		this.paint();
		this.positionEditor();
	}

	relayout(animated: boolean): void {
		const progress = taskProgress(this.editor.map);
		const size = (t: Topic, depth: number) => {
			const badge = progress.counts.get(t.id);
			return nodeSize(t.text, depth, badge ? `${badge.done}/${badge.total}` : null, t.note.length > 0, t.bold);
		};
		const from = animated ? new Map(this.displayFrames) : null;
		this.layout = computeLayout(this.visibleMap(), (t, d) => size(t, d));
		if (from && from.size > 0 && LAYOUT_DURATION > 0) {
			this.anim = { from, start: performance.now(), duration: LAYOUT_DURATION * 1000 };
			this.tick();
		} else {
			this.anim = null;
			this.displayFrames = new Map(this.layout.nodes.map((n) => [n.id, n.frame]));
			this.paint();
		}
		this.revealPrimary();
		this.positionEditor();
	}

	private tick = (): void => {
		if (!this.anim) return;
		const t = Math.min(1, (performance.now() - this.anim.start) / this.anim.duration);
		const ease = 1 - (1 - t) * (1 - t);
		const frames = new Map<NodeID, Rect>();
		for (const n of this.layout.nodes) {
			const a = this.anim.from.get(n.id) ?? n.frame;
			const b = n.frame;
			frames.set(n.id, {
				x: a.x + (b.x - a.x) * ease,
				y: a.y + (b.y - a.y) * ease,
				width: a.width + (b.width - a.width) * ease,
				height: a.height + (b.height - a.height) * ease,
			});
		}
		this.displayFrames = frames;
		this.paint();
		this.positionEditor();
		if (t < 1) this.raf = window.requestAnimationFrame(this.tick);
		else this.anim = null;
	};

	private screenSize(): { w: number; h: number } {
		return { w: this.el.clientWidth || 1, h: this.el.clientHeight || 1 };
	}

	private mapToScreen(p: Point): Point {
		return { x: (p.x - this.cam.x) * this.cam.scale, y: (p.y - this.cam.y) * this.cam.scale };
	}
	private screenToMap(p: Point): Point {
		return { x: p.x / this.cam.scale + this.cam.x, y: p.y / this.cam.scale + this.cam.y };
	}

	private eventPoint(e: PointerEvent | MouseEvent | WheelEvent): Point {
		const r = this.canvas.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	/** Screen-px gap left of the view root; extra room when a continuation line is drawn. */
	private leftGutter(): number {
		return this.focusStack.length > 0 ? 80 : 56;
	}

	private alignLeft(anchorX: number, anchorMidY: number): void {
		const { h } = this.screenSize();
		this.cam.x = anchorX - this.leftGutter() / this.cam.scale;
		this.cam.y = anchorMidY - h / (2 * this.cam.scale);
	}

	private viewAnchor(): { x: number; midY: number } {
		const f = this.displayFrames.get(this.viewRootID) ?? this.layout.nodes[0]?.frame;
		if (f) return { x: f.x, midY: rectMidY(f) };
		const b = this.layout.bounds;
		return { x: b.x, midY: b.y + b.height / 2 };
	}

	fit(animated = true): void {
		const { w, h } = this.screenSize();
		const b = this.layout.bounds;
		if (b.width <= 0 || b.height <= 0) return;
		const left = this.leftGutter();
		const pad = 40;
		this.cam.scale = Math.max(0.2, Math.min(1, (w - left - pad) / b.width, (h - pad * 2) / b.height));
		const a = this.viewAnchor();
		this.alignLeft(a.x, a.midY);
		if (animated) this.paint();
	}

	actualSize(): void {
		this.cam.scale = 1;
		const a = this.viewAnchor();
		this.alignLeft(a.x, a.midY);
		this.paint();
	}

	zoomIn(): void {
		this.zoomAt({ x: this.screenSize().w / 2, y: this.screenSize().h / 2 }, 1.1);
	}

	zoomOut(): void {
		this.zoomAt({ x: this.screenSize().w / 2, y: this.screenSize().h / 2 }, 1 / 1.1);
	}

	private zoomAt(screen: Point, factor: number): void {
		const before = this.screenToMap(screen);
		this.cam.scale = Math.min(3, Math.max(0.2, this.cam.scale * factor));
		const after = this.screenToMap(screen);
		this.cam.x += before.x - after.x;
		this.cam.y += before.y - after.y;
		this.paint();
		this.positionEditor();
	}

	private revealPrimary(): void {
		const id = this.editor.selection.primary;
		if (id === null) return;
		const f = this.displayFrames.get(id) ?? layoutNode(this.layout, id)?.frame;
		if (!f) return;
		const { w, h } = this.screenSize();
		const pad = 48 / this.cam.scale;
		const leftPad =
			this.focusStack.length > 0 && id === this.viewRootID ? 96 / this.cam.scale : pad;
		const sl = this.cam.x + leftPad;
		const st = this.cam.y + pad;
		const sr = this.cam.x + w / this.cam.scale - pad;
		const sb = this.cam.y + h / this.cam.scale - pad;
		if (f.x < sl) this.cam.x -= sl - f.x;
		if (rectMaxX(f) > sr) this.cam.x += rectMaxX(f) - sr;
		if (f.y < st) this.cam.y -= st - f.y;
		if (rectMaxY(f) > sb) this.cam.y += rectMaxY(f) - sb;
		this.paint();
	}

	private paint(): void {
		const { w, h } = this.screenSize();
		this.ctx.save();
		this.ctx.setTransform((window.devicePixelRatio || 1), 0, 0, (window.devicePixelRatio || 1), 0, 0);
		this.ctx.clearRect(0, 0, w, h);
		this.ctx.fillStyle = this.pal.canvas;
		this.ctx.fillRect(0, 0, w, h);
		this.ctx.translate(-this.cam.x * this.cam.scale, -this.cam.y * this.cam.scale);
		this.ctx.scale(this.cam.scale, this.cam.scale);

		const progress = taskProgress(this.editor.map);
		const badges = new Map<NodeID, string>();
		for (const [id, c] of progress.counts) badges.set(id, `${c.done}/${c.total}`);
		const text = new Map<NodeID, string>();
		const noteMarks = new Set<NodeID>();
		const bold = new Set<NodeID>();
		const walk = (t: Topic) => {
			text.set(t.id, t.text);
			if (t.note.length > 0) noteMarks.add(t.id);
			if (t.bold) bold.add(t.id);
			for (const c of t.children) walk(c);
		};
		walk(this.editor.map.root);

		const dragged = new Set<NodeID>();
		if (this.mouse.kind === "drag") {
			for (const id of this.mouse.ids) {
				const n = nodeOf(this.editor.map, id);
				if (n) {
					const mark = (t: typeof n) => {
						dragged.add(t.id);
						for (const c of t.children) mark(c);
					};
					mark(n);
				}
			}
		}

		const input: RenderInput = {
			layout: this.layout,
			frames: this.displayFrames,
			text,
			selection: new Set(this.editor.selection.ids),
			editingID: this.editingID,
			hoverID: this.hoverID,
			done: progress.done,
			bold,
			badges,
			noteMarks,
			dragged,
			rootContinues: this.focusStack.length > 0,
		};
		drawMap(this.ctx, input, this.pal);
		this.drawDrop(this.ctx);
		this.drawGhost(this.ctx);
		this.ctx.restore();
	}

	private drawDrop(ctx: CanvasRenderingContext2D): void {
		if (!this.drop) return;
		ctx.strokeStyle = this.pal.accent;
		ctx.fillStyle = this.pal.accent;
		if (this.drop.kind === "child") {
			const f = this.displayFrames.get(this.drop.parent);
			if (!f) return;
			ctx.globalAlpha = 0.18;
			ctx.beginPath();
			ctx.arc(rectMaxX(f) + 10, rectMidY(f), 6, 0, Math.PI * 2);
			ctx.fill();
			ctx.globalAlpha = 1;
		} else {
			const f = this.displayFrames.get(this.drop.parent);
			if (!f) return;
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.moveTo(f.x, this.drop.y);
			ctx.lineTo(rectMaxX(f) + 80, this.drop.y);
			ctx.stroke();
		}
	}

	private drawGhost(ctx: CanvasRenderingContext2D): void {
		if (this.mouse.kind !== "drag") return;
		const dx = this.mouse.current.x - this.mouse.start.x;
		const dy = this.mouse.current.y - this.mouse.start.y;
		ctx.globalAlpha = 0.18;
		ctx.fillStyle = this.pal.accent;
		for (const id of this.mouse.ids) {
			const f = this.displayFrames.get(id);
			if (!f) continue;
			const g = rectOffset(f, dx, dy);
			ctx.beginPath();
			const rad = 7;
			ctx.moveTo(g.x + rad, g.y);
			ctx.arcTo(g.x + g.width, g.y, g.x + g.width, g.y + g.height, rad);
			ctx.arcTo(g.x + g.width, g.y + g.height, g.x, g.y + g.height, rad);
			ctx.arcTo(g.x, g.y + g.height, g.x, g.y, rad);
			ctx.arcTo(g.x, g.y, g.x + g.width, g.y, rad);
			ctx.closePath();
			ctx.fill();
		}
		ctx.globalAlpha = 1;
	}

	private once(name: string): boolean {
		const now = performance.now();
		if (this.lastActionName === name && now - this.lastActionAt < 50) return false;
		this.lastActionName = name;
		this.lastActionAt = now;
		return true;
	}

	private beginEditing(id: NodeID, replacing: boolean, initialChar?: string): void {
		if (this.isEditing()) this.commitEditing();
		const t = nodeOf(this.editor.map, id);
		const n = layoutNode(this.layout, id);
		if (!t || !n) return;
		this.editor.selection = Selection.single(id);
		this.editingID = id;
		this.editorEl.value = replacing ? (initialChar ?? "") : t.text;
		this.editorEl.classList.toggle("is-root", n.depth === 0);
		this.editorEl.classList.toggle("is-box", n.depth === 1);
		this.positionEditor();
		this.setEditorOpen(true);
		this.syncEditorSize();
		this.editorEl.focus();
		const len = this.editorEl.value.length;
		this.editorEl.setSelectionRange(len, len);
		this.relayout(true);
	}

	private commitEditing(): void {
		const id = this.editingID;
		if (id === null) return;
		const text = this.editorEl.value;
		this.editingID = null;
		this.setEditorOpen(false);
		this.editor.commitText(text, id);
		this.el.focus();
	}

	private cancelEditing(): void {
		const id = this.editingID;
		if (id === null) return;
		this.editingID = null;
		this.setEditorOpen(false);
		this.editor.cancelText(id);
		this.el.focus();
		this.relayout(true);
	}

	private setEditorOpen(open: boolean): void {
		this.editorEl.classList.toggle("is-editing", open);
		if (!open) this.editorEl.style.removeProperty("height");
	}

	private setGrabCursor(mode: "none" | "grab" | "grabbing"): void {
		this.el.classList.toggle("is-panning", mode === "grab");
		this.el.classList.toggle("is-grabbing", mode === "grabbing");
	}

	private positionEditor(): void {
		if (this.editingID === null) {
			this.setEditorOpen(false);
			return;
		}
		const n = layoutNode(this.layout, this.editingID);
		const f = this.displayFrames.get(this.editingID);
		if (!n || !f) return;
		const s = nodeStyle(n.depth);
		const p = this.mapToScreen({ x: f.x + s.paddingX, y: f.y + s.paddingY });
		this.editorEl.style.left = `${p.x}px`;
		this.editorEl.style.top = `${p.y}px`;
		this.editorEl.style.width = `${Math.max(40, (f.width - s.paddingX * 2) * this.cam.scale)}px`;
		this.editorEl.style.fontSize = `${s.fontSize * this.cam.scale}px`;
		this.editorEl.style.fontWeight = String(s.fontWeight);
		this.editorEl.style.lineHeight = `${fontMetrics(s).lineHeight * this.cam.scale}px`;
		this.editorEl.style.color = n.depth === 0 ? this.pal.rootText : this.pal.label;
		this.setEditorOpen(true);
	}

	private syncEditorSize(): void {
		this.editorEl.style.removeProperty("height");
		this.editorEl.style.height = `${this.editorEl.scrollHeight}px`;
	}

	private onEditorKey(e: KeyboardEvent): void {
		if (this.composing) return;
		if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
			e.preventDefault();
			e.stopPropagation();
			this.commitEditing();
			return;
		}
		if (e.key === "Tab") {
			e.preventDefault();
			e.stopPropagation();
			this.commitEditing();
			this.addChildAndEdit();
			return;
		}
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			this.cancelEditing();
			return;
		}
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
			e.preventDefault();
			this.commitEditing();
			this.editor.toggleDoneSelection();
			return;
		}
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
			e.preventDefault();
			this.editor.toggleBoldSelection();
		}
	}

	private mod(e: KeyboardEvent | PointerEvent | MouseEvent): boolean {
		return e.metaKey || e.ctrlKey;
	}

	handleAppKey(e: KeyboardEvent): boolean {
		if (this.isEditing()) return false;
		if (e.isComposing) return false;
		if (e.timeStamp === this.lastEventStamp) return true;
		const mod = this.mod(e);
		const shift = e.shiftKey;
		const alt = e.altKey;
		let handled = false;

		if (e.key === "Tab" && !mod && !alt) {
			if (this.once("child")) this.addChildAndEdit();
			handled = true;
		} else if (e.key === "Enter" && mod && alt) {
			if (this.once("parent")) this.wrapParentAndEdit();
			handled = true;
		} else if (e.key === "Enter" && mod) {
			if (shift) {
				if (this.once("clear-focus")) this.clearFocus();
			} else if (this.once("focus")) this.toggleFocus();
			handled = true;
		} else if (e.key === "Enter" && !mod) {
			if (alt) {
				if (this.once("parent")) this.wrapParentAndEdit();
			} else if (this.once(shift ? "sib-before" : "sib")) this.addSiblingAndEdit(shift);
			handled = true;
		} else if ((e.key === "Backspace" || e.key === "Delete") && !alt) {
			if (this.once("delete")) this.deleteSelected();
			handled = true;
		} else if (e.key === " " && !mod && !alt && !e.repeat) {
			this.spaceHeld = true;
			this.spaceUsedForPan = false;
			this.setGrabCursor("grab");
			handled = true;
		} else if (e.key === "F2") {
			if (this.editor.selection.primary !== null) this.beginEditing(this.editor.selection.primary, false);
			handled = true;
		} else if (e.key === "Escape") {
			if (this.editor.selection.ids.length > 1 && this.editor.selection.primary !== null) {
				this.editor.selection = Selection.single(this.editor.selection.primary);
				this.paint();
			} else if (this.focusStack.length > 0) {
				this.popFocus();
			}
			handled = true;
		} else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
			this.handleArrow(e);
			handled = true;
		} else if (mod && alt && (e.code === "Slash" || e.key === "/" || e.key === "?" || e.key === "÷")) {
			if (this.once("fold-all")) {
				this.editor.toggleFoldSubtopics(this.viewRootID);
				this.revealPrimary();
			}
			handled = true;
		} else if (mod && (e.key === "/" || e.code === "Slash" || e.key === "?")) {
			if (this.once("fold")) this.toggleFold();
			handled = true;
		} else if (mod && e.key.toLowerCase() === "d" && !shift) {
			if (this.once("done")) this.toggleDone();
			handled = true;
		} else if (mod && e.key.toLowerCase() === "b") {
			if (this.once("bold")) this.toggleBold();
			handled = true;
		} else if (mod && e.key.toLowerCase() === "z") {
			if (this.once("undo")) {
				if (shift) this.redo();
				else this.undo();
			}
			handled = true;
		} else if (mod && (e.key === "=" || e.key === "+" || e.code === "Equal")) {
			this.zoomAt({ x: this.screenSize().w / 2, y: this.screenSize().h / 2 }, 1.1);
			handled = true;
		} else if (mod && (e.key === "-" || e.code === "Minus")) {
			this.zoomAt({ x: this.screenSize().w / 2, y: this.screenSize().h / 2 }, 1 / 1.1);
			handled = true;
		} else if (mod && e.key === "0") {
			this.actualSize();
			handled = true;
		} else if (mod && e.key === "9") {
			this.fit(true);
			handled = true;
		} else if (mod && e.key.toLowerCase() === "c" && !shift) {
			if (this.once("copy")) void this.copySelection();
			handled = true;
		} else if (mod && e.key.toLowerCase() === "x" && !shift) {
			if (this.once("cut")) void this.cutSelection();
			handled = true;
		} else if (mod && e.key.toLowerCase() === "v" && !shift) {
			if (this.once("paste")) void this.pasteClipboard();
			handled = true;
		} else if (!mod && !alt && !e.ctrlKey && e.key.length === 1 && !e.metaKey) {
			if (this.editor.selection.primary !== null) this.beginEditing(this.editor.selection.primary, true, e.key);
			handled = true;
		}

		if (handled) this.lastEventStamp = e.timeStamp;
		return handled;
	}

	addChildAndEdit(): void {
		if (this.editor.selection.primary === null) this.editor.selection = Selection.single(this.viewRootID);
		const id = this.editor.addChildForEditing();
		if (id !== null) this.beginEditing(id, true);
	}

	addSiblingAndEdit(before: boolean): void {
		if (this.editor.selection.primary === null) this.editor.selection = Selection.single(this.viewRootID);
		if (this.editor.selection.primary === this.viewRootID) {
			this.addChildAndEdit();
			return;
		}
		const id = this.editor.addSiblingForEditing(before);
		if (id !== null) this.beginEditing(id, true);
	}

	wrapParentAndEdit(): void {
		const id = this.editor.insertParentForEditing(this.viewRootID);
		if (id !== null) this.beginEditing(id, true);
	}

	deleteSelected(): void {
		if (this.focusID !== null && this.editor.selection.contains(this.focusID)) return;
		this.editor.deleteSelection();
		this.revealPrimary();
	}

	toggleFocus(): void {
		const id = this.editor.selection.primary;
		if (id === null) return;
		if (id === this.focusID) this.popFocus();
		else if (id !== this.editor.map.root.id) this.changeFocus([...this.focusStack, id], id);
	}

	popFocus(): void {
		const leaving = this.focusStack[this.focusStack.length - 1];
		if (leaving === undefined) return;
		this.changeFocus(this.focusStack.slice(0, -1), leaving);
	}

	clearFocus(): void {
		const outermost = this.focusStack[0];
		if (outermost === undefined) return;
		this.changeFocus([], this.editor.selection.primary ?? outermost);
	}

	private changeFocus(stack: NodeID[], select: NodeID): void {
		if (stack.length === this.focusStack.length && stack.every((id, i) => id === this.focusStack[i])) return;
		if (this.isEditing()) this.commitEditing();
		this.focusStack = stack;
		if (nodeOf(this.editor.map, select)) this.editor.selection = Selection.single(select);
		this.updateFocusBar();
		this.relayout(true);
	}

	private validateFocus(): void {
		if (this.focusStack.length === 0) return;
		const valid: NodeID[] = [];
		let outerPath: number[] = [];
		for (const id of this.focusStack) {
			const path = pathOf(this.editor.map, id);
			if (!path || path.length === 0 || !pathStartsWith(path, outerPath)) break;
			valid.push(id);
			outerPath = path;
		}
		if (valid.length !== this.focusStack.length || valid.some((id, i) => id !== this.focusStack[i])) {
			this.focusStack = valid;
		}
		const focusID = this.focusStack[this.focusStack.length - 1];
		const primary = this.editor.selection.primary;
		if (focusID !== undefined && primary !== null) {
			const path = pathOf(this.editor.map, primary);
			if (!path || !pathStartsWith(path, outerPath)) {
				this.editor.selection = Selection.single(focusID);
			}
		}
	}

	private updateFocusBar(): void {
		const trail = this.focusTrail();
		this.focusBar.hidden = trail.length === 0;
		this.focusBar.textContent = trail.length === 0 ? "" : `←  ${trail.join("  ›  ")}`;
	}

	private focusTrail(): string[] {
		const id = this.focusID;
		if (id === null) return [];
		const path = pathOf(this.editor.map, id);
		if (!path) return [];
		const titles = [oneLine(this.editor.map.root.text)];
		let t = this.editor.map.root;
		for (const index of path) {
			t = t.children[index];
			titles.push(oneLine(t.text));
		}
		return titles;
	}

	toggleFold(): void {
		this.editor.toggleFoldSelection();
		this.revealPrimary();
	}

	toggleDone(): void {
		this.editor.toggleDoneSelection();
	}

	toggleBold(): void {
		this.editor.toggleBoldSelection();
	}

	undo(): void {
		this.editor.undo();
		this.revealPrimary();
	}

	redo(): void {
		this.editor.redo();
		this.revealPrimary();
	}

	indent(): void {
		this.editor.indentSelection();
		this.revealPrimary();
	}

	outdent(): void {
		this.editor.outdentSelection(this.viewRootID);
		this.revealPrimary();
	}

	moveBy(delta: number): void {
		if (this.editor.selection.primary === this.viewRootID) return;
		this.editor.reorderSelection(delta);
		this.revealPrimary();
	}

	async copySelection(): Promise<void> {
		const text = tabIndented(this.editor.selectedSubtrees());
		if (text) await navigator.clipboard.writeText(text);
	}

	async cutSelection(): Promise<void> {
		await this.copySelection();
		this.deleteSelected();
	}

	async pasteClipboard(): Promise<void> {
		const text = await navigator.clipboard.readText();
		if (!text) return;
		const forest = parseOutline(text);
		if (forest.length > 0) this.editor.paste(forest);
	}

	private onKeyUp = (e: KeyboardEvent): void => {
		if (e.key === " " && this.spaceHeld) {
			this.spaceHeld = false;
			this.setGrabCursor("none");
			if (!this.spaceUsedForPan && this.editor.selection.primary !== null) {
				this.beginEditing(this.editor.selection.primary, false);
			}
		}
	}

	private handleArrow(e: KeyboardEvent): void {
		const dir =
			e.key === "ArrowLeft" ? "left" : e.key === "ArrowRight" ? "right" : e.key === "ArrowUp" ? "up" : "down";
		if (this.mod(e) && (dir === "up" || dir === "down")) {
			if (this.once("move")) this.moveBy(dir === "up" ? -1 : 1);
			return;
		}
		if (this.mod(e) && dir === "right") {
			if (this.once("indent")) this.indent();
			return;
		}
		if (this.mod(e) && dir === "left") {
			if (this.once("outdent")) this.outdent();
			return;
		}
		let current = this.editor.selection.primary;
		if (current === null) {
			this.editor.selection = Selection.single(this.viewRootID);
			this.revealPrimary();
			return;
		}
		if (dir === "right" && layoutNode(this.layout, current)?.collapsed) {
			this.editor.toggleFold(current);
			this.revealPrimary();
			return;
		}
		const target = navTarget(current, dir, this.layout, this.lastVisited);
		if (target === null) return;
		if (dir === "left") this.lastVisited.set(target, current);
		if (e.shiftKey) {
			const s = this.editor.selection.clone();
			if (!s.contains(target)) s.toggle(target);
			else s.primary = target;
			this.editor.selection = s;
			this.paint();
		} else {
			this.editor.selection = Selection.single(target);
			this.paint();
		}
		this.revealPrimary();
	}

	private onWheel(e: WheelEvent): void {
		if (e.ctrlKey || e.metaKey) {
			const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
			this.zoomAt(this.eventPoint(e), factor);
			return;
		}
		this.cam.x += e.deltaX / this.cam.scale;
		this.cam.y += e.deltaY / this.cam.scale;
		this.paint();
		this.positionEditor();
	}

	private onPointerDown(e: PointerEvent): void {
		if (this.isEditing()) this.commitEditing();
		this.el.focus();
		this.canvas.setPointerCapture(e.pointerId);
		const screen = this.eventPoint(e);
		const p = this.screenToMap(screen);
		if (this.spaceHeld || e.button === 1) {
			this.spaceUsedForPan = true;
			this.mouse = { kind: "pan", last: screen };
			this.setGrabCursor("grabbing");
			return;
		}
		const selected = new Set(this.editor.selection.ids);
		const fold = hitFold(this.layout, this.displayFrames, p, this.hoverID, selected);
		if (fold) {
			this.editor.selection = Selection.single(fold.id);
			this.editor.toggleFold(fold.id);
			this.revealPrimary();
			this.mouse = { kind: "idle" };
			return;
		}
		const n = hitNode(this.layout, this.displayFrames, p, 2);
		if (n) {
			if (e.shiftKey || this.mod(e)) {
				const s = this.editor.selection.clone();
				s.toggle(n.id);
				this.editor.selection = s;
				this.paint();
			} else if (!this.editor.selection.contains(n.id)) {
				this.editor.selection = Selection.single(n.id);
				this.paint();
			} else {
				const s = this.editor.selection.clone();
				s.primary = n.id;
				this.editor.selection = s;
			}
			this.mouse = { kind: "pressed", id: n.id, start: p, mods: { shift: e.shiftKey, meta: this.mod(e) } };
		} else {
			if (!e.shiftKey) this.editor.selection = new Selection();
			this.mouse = { kind: "marquee", start: p, current: p, base: this.editor.selection.clone() };
			this.paint();
		}
	}

	private onPointerMove(e: PointerEvent): void {
		const screen = this.eventPoint(e);
		const p = this.screenToMap(screen);
		if (this.mouse.kind === "idle" || this.mouse.kind === "pressed") {
			const n = hitNode(this.layout, this.displayFrames, p, 24);
			if (n?.id !== this.hoverID) {
				this.hoverID = n?.id ?? null;
				this.paint();
			}
		}
		switch (this.mouse.kind) {
			case "pan": {
				this.cam.x -= (screen.x - this.mouse.last.x) / this.cam.scale;
				this.cam.y -= (screen.y - this.mouse.last.y) / this.cam.scale;
				this.mouse = { kind: "pan", last: screen };
				this.paint();
				break;
			}
			case "pressed": {
				const dx = p.x - this.mouse.start.x;
				const dy = p.y - this.mouse.start.y;
				if (Math.hypot(dx, dy) > 4 / this.cam.scale) {
					const ids = topLevel(
						this.editor.map,
						this.editor.selection.contains(this.mouse.id) ? this.editor.selection.ids : [this.mouse.id],
					).filter((id) => id !== this.editor.map.root.id && id !== this.viewRootID);
					if (ids.length === 0) {
						this.mouse = { kind: "idle" };
						break;
					}
					this.mouse = { kind: "drag", ids, start: this.mouse.start, current: p };
					this.updateDrop(p);
					this.paint();
				}
				break;
			}
			case "drag": {
				this.mouse = { ...this.mouse, current: p };
				this.updateDrop(p);
				this.paint();
				break;
			}
			case "marquee": {
				this.mouse = { ...this.mouse, current: p };
				const x = Math.min(this.mouse.start.x, p.x);
				const y = Math.min(this.mouse.start.y, p.y);
				const r = { x, y, width: Math.abs(p.x - this.mouse.start.x), height: Math.abs(p.y - this.mouse.start.y) };
				const s = this.mouse.base.clone();
				for (const n of this.layout.nodes) {
					const f = this.displayFrames.get(n.id);
					if (!f) continue;
					const hit =
						f.x < r.x + r.width && f.x + f.width > r.x && f.y < r.y + r.height && f.y + f.height > r.y;
					if (hit && !s.contains(n.id)) s.toggle(n.id);
				}
				this.editor.selection = s;
				this.paint();
				break;
			}
			default:
				break;
		}
	}

	private onPointerUp(e: PointerEvent): void {
		try {
			this.canvas.releasePointerCapture(e.pointerId);
		} catch {
			/* already released */
		}
		if (this.mouse.kind === "pan") {
			this.setGrabCursor(this.spaceHeld ? "grab" : "none");
		} else if (this.mouse.kind === "pressed") {
			if (!this.mouse.mods.shift && !this.mouse.mods.meta && this.editor.selection.ids.length > 1) {
				this.editor.selection = Selection.single(this.mouse.id);
			}
		} else if (this.mouse.kind === "drag" && this.drop) {
			if (this.drop.kind === "child") this.editor.move(this.mouse.ids, this.drop.parent, null);
			else this.editor.move(this.mouse.ids, this.drop.parent, this.drop.index);
		}
		this.mouse = { kind: "idle" };
		this.drop = null;
		this.paint();
	}

	private onDblClick(e: MouseEvent): void {
		const p = this.screenToMap(this.eventPoint(e));
		const n = hitNode(this.layout, this.displayFrames, p, 2);
		if (n) this.beginEditing(n.id, false);
	}

	private updateDrop(p: Point): void {
		if (this.mouse.kind !== "drag") return;
		const excluded = new Set<NodeID>();
		for (const id of this.mouse.ids) {
			const n = nodeOf(this.editor.map, id);
			if (!n) continue;
			const mark = (t: typeof n) => {
				excluded.add(t.id);
				for (const c of t.children) mark(c);
			};
			mark(n);
		}
		let found: DropTarget | null = null;
		for (const n of this.layout.nodes) {
			if (excluded.has(n.id)) continue;
			const gap = vGapAt(defaultMetrics, n.depth);
			const zone = { x: n.frame.x - 10, y: n.frame.y - gap / 2 - 1, width: n.frame.width + 20, height: n.frame.height + gap + 2 };
			if (!(p.x >= zone.x && p.x <= zone.x + zone.width && p.y >= zone.y && p.y <= zone.y + zone.height)) continue;
			if (n.parent === null) {
				found = { kind: "child", parent: n.id };
				break;
			}
			const parent = n.parent;
			const siblings = nodeOf(this.editor.map, parent)?.children ?? [];
			const idx = siblings.findIndex((c) => c.id === n.id);
			const rel = (p.y - n.frame.y) / Math.max(n.frame.height, 1);
			if (rel < 0.28) found = { kind: "sibling", parent, index: idx, y: n.frame.y - gap / 2 };
			else if (rel > 0.72) found = { kind: "sibling", parent, index: idx + 1, y: rectMaxY(n.frame) + gap / 2 };
			else found = { kind: "child", parent: n.id };
			break;
		}
		this.drop = found;
	}

	private onCopy(e: ClipboardEvent): void {
		if (this.isEditing()) return;
		const trees = this.editor.selectedSubtrees();
		if (trees.length === 0) return;
		e.preventDefault();
		e.clipboardData?.setData("text/plain", tabIndented(trees));
	}

	private onCut(e: ClipboardEvent): void {
		this.onCopy(e);
		if (this.isEditing()) return;
		this.deleteSelected();
	}

	private onPaste(e: ClipboardEvent): void {
		if (this.isEditing()) return;
		const text = e.clipboardData?.getData("text/plain");
		if (!text) return;
		e.preventDefault();
		const forest = parseOutline(text);
		if (forest.length > 0) this.editor.paste(forest);
	}
}

function pathStartsWith(path: number[], prefix: number[]): boolean {
	if (prefix.length > path.length) return false;
	return prefix.every((v, i) => path[i] === v);
}

function oneLine(text: string): string {
	const line = text.split(/\n/).join(" ").trim();
	return line.length === 0 ? "Untitled" : line;
}
