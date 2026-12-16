export type Shape = "pill" | "box" | "underline";

export interface NodeStyle {
	level: number;
	shape: Shape;
	fontSize: number;
	fontWeight: number;
	paddingX: number;
	paddingY: number;
	maxTextWidth: number;
	minTextWidth: number;
	cornerRadius: number;
	bold: boolean;
}

const root: NodeStyle = {
	level: 0,
	shape: "pill",
	fontSize: 22,
	fontWeight: 600,
	paddingX: 22,
	paddingY: 11,
	maxTextWidth: 360,
	minTextWidth: 24,
	cornerRadius: 0,
	bold: false,
};
const first: NodeStyle = {
	level: 1,
	shape: "box",
	fontSize: 15.5,
	fontWeight: 500,
	paddingX: 13,
	paddingY: 8,
	maxTextWidth: 300,
	minTextWidth: 18,
	cornerRadius: 8,
	bold: false,
};
const deep: NodeStyle = {
	level: 2,
	shape: "underline",
	fontSize: 14,
	fontWeight: 400,
	paddingX: 3,
	paddingY: 5,
	maxTextWidth: 280,
	minTextWidth: 18,
	cornerRadius: 5,
	bold: false,
};

function withWeight(s: NodeStyle, weight: number): NodeStyle {
	return { ...s, fontWeight: weight, bold: true };
}

export function nodeStyle(depth: number, bold = false): NodeStyle {
	switch (depth) {
		case 0:
			return bold ? withWeight(root, 800) : root;
		case 1:
			return bold ? withWeight(first, 700) : first;
		default:
			return bold ? withWeight(deep, 700) : deep;
	}
}

export function fontCSS(s: NodeStyle): string {
	return `${s.fontWeight} ${s.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`;
}

export interface Palette {
	canvas: string;
	rootFill: string;
	rootText: string;
	boxFill: string;
	boxStroke: string;
	underline: string;
	connector: string;
	continuation: string;
	foldStroke: string;
	accent: string;
	label: string;
	search: string;
}

/** Colors taken from the host theme so the map follows light and dark. */
export interface ThemeTokens {
	canvas: string;
	secondary: string;
	text: string;
	muted: string;
	faint: string;
	border: string;
	accent: string;
	onAccent: string;
}

export function fallbackTokens(dark: boolean, accent: string): ThemeTokens {
	return {
		canvas: dark ? "rgb(29,29,29)" : "rgb(254,254,254)",
		secondary: dark ? "rgb(40,40,40)" : "rgb(242,242,242)",
		text: dark ? "rgb(236,236,236)" : "rgb(28,28,28)",
		muted: dark ? "rgb(170,170,170)" : "rgb(110,110,110)",
		faint: dark ? "rgb(130,130,130)" : "rgb(150,150,150)",
		border: dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.10)",
		accent: accent || "#5b7cfa",
		onAccent: dark ? "rgb(20,20,20)" : "rgb(252,252,252)",
	};
}

export function palette(tokens: ThemeTokens, dark: boolean): Palette {
	const t = {
		canvas: tokens.canvas || fallbackTokens(dark, tokens.accent).canvas,
		secondary: tokens.secondary,
		text: tokens.text || fallbackTokens(dark, tokens.accent).text,
		muted: tokens.muted,
		faint: tokens.faint,
		border: tokens.border,
		accent: tokens.accent || "#5b7cfa",
		onAccent: tokens.onAccent,
	};
	const ink = t.text;
	const boxFill =
		t.secondary && t.secondary !== t.canvas ? t.secondary : alpha(ink, dark ? 0.075 : 0.05);
	return {
		canvas: t.canvas,
		rootFill: ink,
		rootText: t.canvas,
		boxFill,
		boxStroke: t.border || alpha(ink, dark ? 0.12 : 0.1),
		underline: alpha(t.muted || ink, dark ? 0.55 : 0.45),
		connector: alpha(ink, dark ? 0.32 : 0.26),
		continuation: alpha(t.muted || ink, dark ? 0.85 : 0.72),
		foldStroke: alpha(t.muted || ink, dark ? 0.8 : 0.65),
		accent: t.accent,
		label: ink,
		search: alpha(t.accent, dark ? 0.42 : 0.5),
	};
}

function rgbParts(color: string): [number, number, number] | null {
	const m = color.trim().match(/^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/i);
	if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
	const hex6 = color.trim().match(/^#([0-9a-f]{6})$/i);
	if (hex6) {
		const n = parseInt(hex6[1], 16);
		return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
	}
	const hex3 = color.trim().match(/^#([0-9a-f]{3})$/i);
	if (hex3) {
		const [r, g, b] = hex3[1].split("");
		return [parseInt(r + r, 16), parseInt(g + g, 16), parseInt(b + b, 16)];
	}
	return null;
}

export function alpha(color: string, a: number): string {
	const p = rgbParts(color);
	if (!p) return color;
	return `rgba(${p[0]}, ${p[1]}, ${p[2]}, ${a})`;
}

export const LAYOUT_DURATION = 0.18;
