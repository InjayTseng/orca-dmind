import { assert, test } from "orca/testing"
import { MapEditor } from "./core/editor"
import { emptyMap, nodeOf, topic } from "./core/model"

test("collapses every branch under the root, then expands them all", () => {
	const leaf = topic("leaf")
	const inner = topic("inner", { children: [leaf] })
	const a = topic("a", { children: [inner] })
	const b = topic("b")
	const editor = new MapEditor(emptyMap("root"))
	editor.map.root.children = [a, b]
	const rootID = editor.map.root.id

	editor.toggleFoldSubtopics(rootID)
	assert.equal(editor.map.root.collapsed, false)
	assert.equal(nodeOf(editor.map, a.id)?.collapsed, true)
	assert.equal(nodeOf(editor.map, inner.id)?.collapsed, true)
	assert.equal(nodeOf(editor.map, b.id)?.collapsed, false)

	editor.toggleFoldSubtopics(rootID)
	assert.equal(nodeOf(editor.map, a.id)?.collapsed, false)
	assert.equal(nodeOf(editor.map, inner.id)?.collapsed, false)
})
