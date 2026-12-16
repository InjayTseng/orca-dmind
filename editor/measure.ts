import { type Size } from "./core/layout";
import { fontCSS, nodeStyle, type NodeStyle } from "./theme";

const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d")!;

const cache = new Map<string, Size>();

function wrapLines(text: string, maxWidth: number): string[] {
	const paragraphs = text.length === 0 ? [""] : text.split("\n");
	const lines: string[] = [];
	for (const para of paragraphs) {
		if (ctx.measureText(para).width <= maxWidth) {
			lines.push(para);
			continue;
		}
		let line = "";
		for (const ch of para) {
			const trial = line + ch;
			if (line.length > 0 && ctx.measureText(trial).width > maxWidth) {
				const lastSpace = line.lastIndexOf(" ");
				if (lastSpace > 0 && /[A-Za-z0-9]/.test(line[lastSpace - 1] ?? "")) {
					lines.push(line.slice(0, lastSpace));
					line = line.slice(lastSpace + 1) + ch;
				} else {
					lines.push(line);
					line = ch;
				}
			} else {
				line = trial;
			}
		}
		lines.push(line);
	}
	return lines;
}

export interface FontMetrics {
	ascent: number;
	descent: number;
	lineHeight: number;
}

/** Extra gap between wrapped lines, matching the native app's lineSpacing. */
export const LINE_GAP = 1;

export function fontMetrics(style: NodeStyle): FontMetrics {
	ctx.font = fontCSS(style);
	const m = ctx.measureText("Hg漢");
	const ascent = m.fontBoundingBoxAscent || style.fontSize * 0.8;
	const descent = m.fontBoundingBoxDescent || style.fontSize * 0.2;
	return { ascent, descent, lineHeight: ascent + descent };
}

export function textBlockHeight(lineCount: number, style: NodeStyle): number {
	const { lineHeight } = fontMetrics(style);
	return lineCount * lineHeight + Math.max(0, lineCount - 1) * LINE_GAP;
}

export function textSize(text: string, style: NodeStyle): Size {
	const key = `${style.level}|${style.bold}|${text}`;
	const hit = cache.get(key);
	if (hit) return hit;
	if (cache.size > 50_000) cache.clear();
	ctx.font = fontCSS(style);
	const measured = text.length === 0 || text.endsWith("\n") ? text + "\u200b" : text;
	const lines = wrapLines(measured, style.maxTextWidth);
	const widths = lines.map((l) => ctx.measureText(l).width);
	const width = Math.max(style.minTextWidth, Math.min(style.maxTextWidth, Math.ceil(Math.max(0, ...widths) + 1)));
	const size = { width, height: Math.ceil(textBlockHeight(lines.length, style)) };
	cache.set(key, size);
	return size;
}

export function wrappedLines(text: string, style: NodeStyle): string[] {
	ctx.font = fontCSS(style);
	return wrapLines(text, style.maxTextWidth);
}

export const NOTE_MARK_SIZE = 12;
export const NOTE_MARK_GAP = 6;
export const NOTE_MARK_WIDTH = NOTE_MARK_GAP + NOTE_MARK_SIZE;
export const BADGE_GAP = 8;

export function badgeWidth(label: string): number {
	ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, Monaco, "Courier New", monospace';
	return Math.ceil(ctx.measureText(label).width);
}

export function nodeSize(text: string, depth: number, badge: string | null, hasNote: boolean, bold: boolean): Size {
	const style = nodeStyle(depth, bold);
	const t = textSize(text, style);
	let width = t.width + style.paddingX * 2;
	const height = t.height + style.paddingY * 2;
	if (hasNote) width += NOTE_MARK_WIDTH;
	if (badge) width += BADGE_GAP + badgeWidth(badge);
	return { width, height };
}
