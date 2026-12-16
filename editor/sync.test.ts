import { assert, mockEditorHost, test } from "orca/testing"
import { mergeOpml, start } from "./sync"

const base = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>Central Topic</title>
  </head>
  <body>
    <outline text="Central Topic"/>
  </body>
</opml>
`

const mine = base.replace("Central Topic", "Mine")
const theirs = base.replace("Central Topic", "Theirs")

test("keeps the map when only this tab edited", () => {
	assert.equal(mergeOpml(base, base, mine), mine)
})

test("takes an outside write when this tab has not edited", () => {
	assert.equal(mergeOpml(base, theirs, base), theirs)
})

test("keeps unsaved map edits when both sides changed", () => {
	assert.equal(mergeOpml(base, theirs, mine), mine)
})

test("merges an outside write that lands while an edit waits", async () => {
	const host = mockEditorHost({ text: base })
	const doc = await start()
	doc.change(mine)
	host.replace(theirs)
	await host.flush()
	assert.equal(host.text, mine)
	doc.dispose()
	host.dispose()
})
