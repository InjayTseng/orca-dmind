/** Last write wins on conflict: keep unsaved map edits rather than concatenating OPML. */
export function mergeOpml(base: string, outside: string, mine: string): string {
	if (mine === base) return outside
	if (outside === base) return mine
	return mine
}

/** The only code that talks to Orca: sends edits, keeps unsaved typing, merges outside writes. */
export function start() {
	const document = orca.document
	if (!document) {
		throw new Error("this file runs as a custom editor")
	}
	return document.session<string>({ merge: mergeOpml })
}
