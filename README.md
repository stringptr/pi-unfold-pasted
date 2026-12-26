# pi-unfold-pasted

A Pi extension that unfolds folded pasted text in the prompt editor when its `[paste #N ...]` marker is clicked, and highlights folded paste markers with a background color.

### Features

- Left-click a folded paste marker to expand its original pasted content inline at that position.
- Places the cursor at the start of the unfolded content; other folded markers remain folded.
- Supports undo (`Ctrl+Z`) to restore the folded marker and its paste registry entry.
- Highlights valid folded paste markers using the active Pi theme's `selectedBg` background, including markers wrapped across visual rows and when the cursor is on a marker.
- Only markers whose paste ID exists in the editor's folded-paste registry are styled or unfolded; literal marker-like text is left untouched.
- Composes with other editor extensions through `getEditorComponent` / `setEditorComponent`, so it can coexist with extensions such as `pi-editor-scroll`.

### Install

Install directly from the origin repository: [github.com/stringptr/pi-unfold-pasted](https://github.com/stringptr/pi-unfold-pasted).

```bash
pi install git:github.com/stringptr/pi-unfold-pasted
```

For local development, copy or symlink this directory into a Pi extensions directory or a project's `.pi/extensions/` directory. Restart Pi or run `/reload` to activate it.

For a quick one-off test from a checkout:

```bash
pi -e ./index.ts
```

### Limitations

- Mouse click-to-unfold only works in Pi's fullscreen TUI mode; regular mode leaves mouse input to the terminal.
- There is no keyboard shortcut for unfolding a marker.
- Unfolded pastes cannot be re-folded directly; use undo to restore the folded state.
- Relies on Pi's runtime-private Editor internals (`state`, `pastes`, `renderedText`, `wrapCache`, `pushUndoSnapshot`); future Pi internals changes may break it.
- Only left clicks within the editor's text rows are handled; border and autocomplete clicks are ignored.
- Background styling is skipped if the required editor render internals are unavailable.
- No configuration options for colors or behavior.
