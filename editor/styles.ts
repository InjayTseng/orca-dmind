const CSS = `
html, body {
	height: 100%;
	margin: 0;
	overflow: hidden;
	background: var(--orca-background, #fefefe);
}

.dmind-view {
	position: relative;
	width: 100%;
	height: 100%;
	outline: none;
	overflow: hidden;
	user-select: none;
	background: var(--orca-background, #fefefe);
}

.dmind-view.is-panning {
	cursor: grab;
}

.dmind-view.is-grabbing {
	cursor: grabbing;
}

.dmind-canvas {
	position: absolute;
	inset: 0;
	display: block;
	touch-action: none;
}

.dmind-editor {
	position: absolute;
	display: none;
	z-index: 2;
	margin: 0;
	padding: 0;
	border: none;
	outline: none;
	resize: none;
	overflow: hidden;
	background: transparent;
	box-shadow: none;
	line-height: normal;
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
	caret-color: var(--orca-primary, #5b7cfa);
}

.dmind-editor.is-editing {
	display: block;
	height: auto;
}

.dmind-editor.is-root {
	color: var(--orca-background, #fefefe);
}

.dmind-focus-bar {
	position: absolute;
	top: 10px;
	left: 10px;
	z-index: 3;
	max-width: min(460px, calc(100% - 20px));
	height: 30px;
	padding: 0 12px 0 10px;
	border: 1px solid color-mix(in srgb, var(--orca-foreground, #1c1c1c) 12%, transparent);
	border-radius: 10px;
	background: color-mix(in srgb, var(--orca-foreground, #1c1c1c) 6%, var(--orca-background, #fefefe));
	color: color-mix(in srgb, var(--orca-foreground, #1c1c1c) 70%, transparent);
	font-size: 12px;
	font-weight: 500;
	line-height: 30px;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	cursor: pointer;
}

.dmind-focus-bar[hidden] {
	display: none;
}
`

export function injectStyles(): void {
	if (document.getElementById("dmind-styles")) return
	const style = document.createElement("style")
	style.id = "dmind-styles"
	style.textContent = CSS
	document.head.append(style)
}
