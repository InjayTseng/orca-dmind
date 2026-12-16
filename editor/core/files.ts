import {
	DEFAULT_ROOT_TEXT,
	type HeadElement,
	type MindMap,
	type Topic,
	emptyMap,
	mapTitle,
	taskProgress,
	topic,
} from "./model";

const COLLAPSED = "_collapsed";
const DONE = "_done";
const BOLD = "_bold";
const NOTE = "_note";

export function decodeOPML(xml: string): MindMap {
	const trimmed = xml.trim();
	if (trimmed.length === 0) return emptyMap();
	const doc = new DOMParser().parseFromString(trimmed, "text/xml");
	if (doc.querySelector("parsererror")) throw new Error("The file is not valid OPML.");
	if (!doc.querySelector("opml")) throw new Error("The file does not contain an OPML document.");

	const title = doc.querySelector("opml > head > title")?.textContent ?? undefined;
	const headExtras: HeadElement[] = [];
	const head = doc.querySelector("opml > head");
	if (head) {
		for (const el of Array.from(head.children)) {
			if (el.tagName.toLowerCase() === "title") continue;
			headExtras.push({ name: el.tagName, value: el.textContent ?? "" });
		}
	}

	const tops: Topic[] = [];
	const body = doc.querySelector("opml > body");
	if (body) {
		for (const el of Array.from(body.children)) {
			if (el.tagName.toLowerCase() === "outline") tops.push(readOutline(el));
		}
	}

	let root: Topic;
	const t = title?.trim();
	if (tops.length === 0) root = topic(t && t.length > 0 ? t : DEFAULT_ROOT_TEXT);
	else if (tops.length === 1) root = tops[0];
	else root = topic(t && t.length > 0 ? t : "Untitled", { children: tops });
	return { root, headExtras };
}

function readOutline(el: Element): Topic {
	const extras: Record<string, string> = {};
	for (const attr of Array.from(el.attributes)) extras[attr.name] = attr.value;
	const text = extras.text ?? "";
	delete extras.text;
	const collapsed = extras[COLLAPSED] === "true";
	delete extras[COLLAPSED];
	const done = extras[DONE] === "true";
	delete extras[DONE];
	const bold = extras[BOLD] === "true";
	delete extras[BOLD];
	const note = (extras[NOTE] ?? "").trim();
	delete extras[NOTE];
	const children: Topic[] = [];
	for (const child of Array.from(el.children)) {
		if (child.tagName.toLowerCase() === "outline") children.push(readOutline(child));
	}
	return topic(text, {
		collapsed: collapsed && children.length > 0,
		done,
		bold,
		note,
		children,
		extraAttributes: extras,
	});
}

export function encodeOPML(map: MindMap): string {
	let out = '<?xml version="1.0" encoding="UTF-8"?>\n';
	out += '<opml version="2.0">\n';
	out += "  <head>\n";
	out += `    <title>${escapeText(mapTitle(map))}</title>\n`;
	for (const h of map.headExtras) {
		if (!isValidName(h.name)) continue;
		out += `    <${h.name}>${escapeText(h.value)}</${h.name}>\n`;
	}
	out += "  </head>\n";
	out += "  <body>\n";
	out += writeOutline(map.root, 2);
	out += "  </body>\n";
	out += "</opml>\n";
	return out;
}

function writeOutline(t: Topic, indent: number): string {
	const pad = "  ".repeat(indent);
	let line = `${pad}<outline text="${escapeAttribute(t.text)}"`;
	if (t.collapsed && t.children.length > 0) line += ` ${COLLAPSED}="true"`;
	if (t.done) line += ` ${DONE}="true"`;
	if (t.bold) line += ` ${BOLD}="true"`;
	if (t.note.length > 0) line += ` ${NOTE}="${escapeAttribute(t.note)}"`;
	for (const key of Object.keys(t.extraAttributes).sort()) {
		if (!isValidName(key)) continue;
		line += ` ${key}="${escapeAttribute(t.extraAttributes[key])}"`;
	}
	if (t.children.length === 0) return `${line}/>\n`;
	let out = `${line}>\n`;
	for (const c of t.children) out += writeOutline(c, indent + 1);
	out += `${pad}</outline>\n`;
	return out;
}

function escapeAttribute(s: string): string {
	let r = "";
	for (const ch of s) {
		switch (ch) {
			case "&":
				r += "&amp;";
				break;
			case "<":
				r += "&lt;";
				break;
			case ">":
				r += "&gt;";
				break;
			case '"':
				r += "&quot;";
				break;
			case "\n":
				r += "&#10;";
				break;
			case "\r":
				r += "&#13;";
				break;
			case "\t":
				r += "&#9;";
				break;
			default:
				r += ch;
		}
	}
	return r;
}

function escapeText(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function isValidName(n: string): boolean {
	return /^[A-Za-z_][\w\-.:]*$/.test(n);
}

export interface SplitMarkdown {
	frontmatter: string;
	body: string;
}

export function splitFrontmatter(text: string): SplitMarkdown {
	if (!text.startsWith("---")) return { frontmatter: "", body: text };
	const rest = text.startsWith("---\n") ? text.slice(4) : text.startsWith("---\r\n") ? text.slice(5) : null;
	if (rest === null) return { frontmatter: "", body: text };
	const match = rest.match(/\n---(?:\r?\n|$)/);
	if (!match || match.index === undefined) return { frontmatter: "", body: text };
	const fm = text.slice(0, 4 + match.index + match[0].length);
	return { frontmatter: fm, body: text.slice(fm.length) };
}

export function parseOutline(text: string): Topic[] {
	const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
	interface Line {
		depthHint: number;
		isHeading: boolean;
		indent: number;
		text: string;
		done: boolean | null;
		bold: boolean;
	}
	const parsed: Line[] = [];
	let inFence = false;
	for (const raw of lines) {
		const trimmedFull = raw.trim();
		if (trimmedFull.startsWith("```")) {
			inFence = !inFence;
			continue;
		}
		if (inFence || trimmedFull.length === 0) continue;
		const indent = indentColumns(raw);
		let body = trimmedFull;
		const h = heading(body);
		if (h) {
			parsed.push({ depthHint: h.level, isHeading: true, indent: 0, text: h.text, done: null, bold: false });
			continue;
		}
		const stripped = stripListMarker(body);
		parsed.push({
			depthHint: 0,
			isHeading: false,
			indent,
			text: stripped.text,
			done: stripped.done,
			bold: stripped.bold,
		});
	}
	if (parsed.length === 0) return [];

	const headingLevels = parsed.filter((l) => l.isHeading).map((l) => l.depthHint);
	const minHeading = headingLevels.length > 0 ? Math.min(...headingLevels) : 1;
	const depths: number[] = [];
	let headingDepth: number | null = null;
	const indentStack: number[] = [];
	let lastDepth = -1;
	for (const l of parsed) {
		let d: number;
		if (l.isHeading) {
			d = l.depthHint - minHeading;
			indentStack.length = 0;
		} else {
			while (indentStack.length > 0 && l.indent < indentStack[indentStack.length - 1]) indentStack.pop();
			const top = indentStack[indentStack.length - 1];
			if (top === undefined || l.indent > top) indentStack.push(l.indent);
			const level = indentStack.length - 1;
			d = (headingDepth !== null ? headingDepth + 1 : 0) + level;
		}
		d = Math.min(d, lastDepth + 1);
		d = Math.max(d, 0);
		if (l.isHeading) headingDepth = d;
		depths.push(d);
		lastDepth = d;
	}

	const forest: Topic[] = [];
	const stack: Topic[] = [];
	const popTo = (depth: number) => {
		while (stack.length > depth) {
			const done = stack.pop()!;
			if (stack.length === 0) forest.push(done);
			else stack[stack.length - 1].children.push(done);
		}
	};
	for (let i = 0; i < parsed.length; i++) {
		const l = parsed[i];
		popTo(depths[i]);
		stack.push(topic(l.text, { done: l.done === true, bold: l.bold }));
	}
	popTo(0);
	return forest;
}

function indentColumns(s: string): number {
	let col = 0;
	for (const ch of s) {
		if (ch === " ") col += 1;
		else if (ch === "\t") col = (Math.floor(col / 4) + 1) * 4;
		else if (ch === "\u3000") col += 2;
		else break;
	}
	return col;
}

function heading(s: string): { level: number; text: string } | null {
	let level = 0;
	while (level < s.length && s[level] === "#" && level < 7) level++;
	if (level < 1 || level > 6 || s[level] !== " ") return null;
	let rest = s.slice(level + 1).trim();
	while (rest.endsWith("#")) rest = rest.slice(0, -1);
	return { level, text: rest.trim() };
}

function stripListMarker(s: string): { text: string; done: boolean | null; bold: boolean } {
	let body = s;
	if ("-*+•".includes(body[0] ?? "") && body[1] === " ") body = body.slice(2);
	else {
		const m = body.match(/^(\d{1,9})[.)] /);
		if (m) body = body.slice(m[0].length);
	}
	let done: boolean | null = null;
	if (body.startsWith("[ ] ")) {
		done = false;
		body = body.slice(4);
	} else if (body.startsWith("[x] ") || body.startsWith("[X] ")) {
		done = true;
		body = body.slice(4);
	}
	let bold = false;
	const bm = body.match(/^\*\*(.*)\*\*$/);
	if (bm) {
		bold = true;
		body = bm[1];
	}
	return { text: body.trim(), done, bold };
}

export function mapFromOutline(text: string, fallbackTitle = DEFAULT_ROOT_TEXT): MindMap {
	const { body } = splitFrontmatter(text);
	const forest = parseOutline(body);
	if (forest.length === 0) return emptyMap(fallbackTitle);
	if (forest.length === 1) return { root: forest[0], headExtras: [] };
	return { root: topic(fallbackTitle, { children: forest }), headExtras: [] };
}

export function encodeMarkdown(map: MindMap, frontmatter = ""): string {
	const progress = taskProgress(map);
	const tasks = progress.done.size > 0;
	let out = `# ${singleLine(map.root.text)}\n`;
	if (map.root.note.length > 0) {
		out += "\n";
		for (const line of map.root.note.split("\n")) out += line.length === 0 ? ">\n" : `> ${line}\n`;
	}
	if (map.root.children.length > 0) out += "\n";
	const write = (t: Topic, level: number) => {
		const pad = "  ".repeat(level);
		let lines = t.text.split("\n");
		if (t.bold) lines = lines.map((l) => (l.length === 0 ? l : `**${l}**`));
		const box = !tasks ? "" : progress.done.has(t.id) ? "[x] " : "[ ] ";
		out += `${pad}- ${box}${lines[0] ?? ""}\n`;
		for (const extra of lines.slice(1)) out += `${pad}  ${extra}\n`;
		if (t.note.length > 0) {
			for (const line of t.note.split("\n")) out += `${pad}  ${line.length === 0 ? ">" : `> ${line}`}\n`;
		}
		for (const c of t.children) write(c, level + 1);
	};
	for (const c of map.root.children) write(c, 0);
	return frontmatter + out;
}

export function tabIndented(topics: Topic[]): string {
	let out = "";
	for (const t of topics) {
		const walk = (node: Topic, depth: number) => {
			out += "\t".repeat(depth) + singleLine(node.text) + "\n";
			for (const c of node.children) walk(c, depth + 1);
		};
		walk(t, 0);
	}
	return out;
}

function singleLine(s: string): string {
	return s.split(/\n/).join(" ");
}

export function isOPMLPath(path: string): boolean {
	return path.toLowerCase().endsWith(".opml");
}

export function decodeFile(path: string, data: string, fallbackTitle?: string): MindMap {
	if (isOPMLPath(path) || data.trimStart().startsWith("<?xml") || data.trimStart().startsWith("<opml")) {
		return decodeOPML(data);
	}
	return mapFromOutline(data, fallbackTitle);
}

export function encodeFile(path: string, map: MindMap, original?: string): string {
	if (isOPMLPath(path)) return encodeOPML(map);
	const fm = original ? splitFrontmatter(original).frontmatter : "";
	return encodeMarkdown(map, fm);
}
