import { MindCanvas } from "./canvas"
import { MapEditor } from "./core/editor"
import { decodeOPML, encodeOPML } from "./core/files"
import { emptyMap } from "./core/model"
import { injectStyles } from "./styles"
import { start } from "./sync"
import { fallbackTokens, type ThemeTokens } from "./theme"

injectStyles()

document.documentElement.style.height = "100%"
document.body.style.cssText = "margin:0;height:100%;overflow:hidden"

function loadMap(text: string) {
	try {
		return decodeOPML(text)
	} catch {
		return emptyMap()
	}
}

function themeFromHost(): { tokens: ThemeTokens; dark: boolean } {
	const root = document.documentElement
	const dark = root.classList.contains("dark")
	const cs = getComputedStyle(root)
	const css = (name: string) => cs.getPropertyValue(name).trim()
	const accent = css("--orca-primary") || "#5b7cfa"
	const fb = fallbackTokens(dark, accent)
	return {
		dark,
		tokens: {
			canvas: css("--orca-background") || fb.canvas,
			secondary: fb.secondary,
			text: css("--orca-foreground") || fb.text,
			muted: fb.muted,
			faint: fb.faint,
			border: fb.border,
			accent,
			onAccent: fb.onAccent,
		},
	}
}

const doc = await start()
const editor = new MapEditor(loadMap(doc.value))
const canvas = new MindCanvas(editor)
document.body.append(canvas.el)

function applyTheme(): void {
	const { tokens, dark } = themeFromHost()
	canvas.setTheme(tokens, dark)
}

applyTheme()
orca.on("theme", () => applyTheme())

if (!doc.readOnly) {
	canvas.onDirty = () => doc.change(encodeOPML(canvas.editor.map))
}

doc.onReplace((value) => {
	canvas.editor.replaceMap(loadMap(value))
	canvas.relayout(false)
})

canvas.focus()
