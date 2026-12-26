import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";

const PASTE_MARKER_REGEX = /\[paste #(\d+)(?: (?:\+\d+ lines|\d+ chars))?\]/g;

interface EditorState {
	lines: string[];
	cursorLine: number;
	cursorCol: number;
}

interface EditorInternals {
	state?: EditorState;
	pastes?: Map<number, string>;
	renderedVisibleLineCount?: number;
	preferredVisualCol?: number | null;
	snappedFromCursorCol?: number | null;
	lastAction?: string | null;
	pushUndoSnapshot?: () => void;
}

function withUnfoldPasted(editor: CustomEditor): CustomEditor {
	const originalHandleMouse = editor.handleMouse.bind(editor);

	editor.handleMouse = (event: TuiMouseEvent): TuiMouseEventResult | undefined => {
		const result = originalHandleMouse(event);
		if (event.type !== "click" || event.button !== "left") return result;

		// SAFETY: CustomEditor extends Editor, whose private state/pastes fields exist on the instance at runtime.
		const internals = editor as unknown as EditorInternals;
		const state = internals.state;
		const pastes = internals.pastes;
		if (!state || !pastes) return result;

		// Ignore clicks outside the editor's text rows (borders, autocomplete list).
		const visibleRows = internals.renderedVisibleLineCount ?? 0;
		if (event.y <= 0 || event.y > visibleRows) return result;

		const line = state.lines[state.cursorLine] ?? "";
		const col = state.cursorCol;
		let marker: { id: number; start: number; end: number } | undefined;
		for (const match of line.matchAll(PASTE_MARKER_REGEX)) {
			const idText = match[1];
			if (!idText) continue;
			const id = Number.parseInt(idText, 10);
			if (!pastes.has(id)) continue;
			const start = match.index ?? 0;
			const end = start + match[0].length;
			if (col >= start && col < end) {
				marker = { id, start, end };
				break;
			}
		}
		if (!marker) return result;

		const content = pastes.get(marker.id);
		if (content === undefined) return result;
		internals.pushUndoSnapshot?.();

		const before = line.slice(0, marker.start);
		const after = line.slice(marker.end);
		const insertedLines = content.split("\n");
		insertedLines[0] = before + insertedLines[0];
		const lastIndex = insertedLines.length - 1;
		insertedLines[lastIndex] = (insertedLines[lastIndex] ?? "") + after;

		state.lines.splice(state.cursorLine, 1, ...insertedLines);
		state.cursorCol = before.length;
		pastes.delete(marker.id);
		internals.preferredVisualCol = null;
		internals.snappedFromCursorCol = null;
		internals.lastAction = null;

		editor.invalidate();
		editor.onChange?.(editor.getText());
		return { handled: true, focus: true, render: true };
	};

	return editor;
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		const previous = ctx.ui.getEditorComponent();
		ctx.ui.setEditorComponent((tui, theme, keybindings) => {
			const editor = previous?.(tui, theme, keybindings) ?? new CustomEditor(tui, theme, keybindings);
			return withUnfoldPasted(editor);
		});
	});
}
