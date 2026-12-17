# dmind

A keyboard-first mind map for [Orca](https://orca.dev).

![A product launch plan open as a mind map](images/cover.png)

Open an `.opml` file and it becomes a map. Tab adds a child, Return adds a sibling, and the layout arranges itself. The file on disk stays a plain OPML outline — the same format the [macOS dmind app](https://github.com/InjayTseng/dmind) and the [Obsidian plugin](https://github.com/InjayTseng/obsidian-dmind) open.

## In the workspace

- Click an `.opml` file to open it as a map (Source stays available in the view toggle).
- **New mind map** in the tab-bar + menu creates an untitled `.opml`.
- **Cmd-Return** focuses one branch; Esc steps back out; the trail in the corner returns to the whole map.

## Keys

Select a topic, then:

| Do this | Press |
|---|---|
| Add a child | `Tab` |
| Add a sibling below / above | `Return` / `Shift-Return` |
| Rename | start typing (replaces), or `Space` (keeps the text) |
| Finish typing | `Return`; `Tab` finishes and adds a child; `Esc` cancels |
| Delete a topic and its branch | `Delete` |
| Parent / child / sibling | `←` `→` `↑` `↓` |
| Fold / unfold one branch | `Cmd-/` or click the circle |
| Collapse to one level / expand the whole map | `Option-Cmd-/` |
| Move among siblings | `Cmd-↑` / `Cmd-↓` |
| Indent / outdent | `Cmd-→` / `Cmd-←` |
| Mark done | `Cmd-D` |
| Bold | `Cmd-B` |
| Undo / redo | `Cmd-Z` / `Shift-Cmd-Z` |
| Zoom / actual size / fit | `Cmd-=` `Cmd--` / `Cmd-0` / `Cmd-9` |
| Focus on the selected branch | `Cmd-Return` (nested; on the focused topic it steps out) |
| Step out of focus | `Esc` (after clearing a multi-selection) |
| Show the whole map | `Shift-Cmd-Return`, or click the trail |
| Wrap in a new parent | `Option-Cmd-Return` |

On Windows and Linux, `Ctrl` is used in place of `Cmd`. Right on a folded topic unfolds it. Drag a topic onto another to make it a child, or onto the top or bottom edge to reorder as a sibling. Two-finger scroll pans; pinch or `Cmd`-scroll zooms.

## Install

From Orca: **Settings → Plugins → Community**, then dmind, or open https://orca.dev/plugins/InjayTseng/orca-dmind.

From this folder, for development:

```sh
orca plugin validate .
orca plugin check .
orca plugin test .
orca plugin dev load .    # prints --approve <fingerprint> the first time
```

The plugin runs in an isolated sandboxed frame. It asks for no extra capabilities.

## File format

OPML attributes match the macOS app: `_collapsed`, `_done`, `_bold`, `_note`. The same `.opml` file can move between Orca, Obsidian, and the Mac app.

## Develop

TypeScript with no build step. `editor/main.ts` is the view; `editor/sync.ts` keeps the file in step through `orca.document.session`. `orca plugin test .` runs `editor/sync.test.ts` in Node with `mockEditorHost`. `"frame": "isolated"` keeps it to the Orca desktop app.
