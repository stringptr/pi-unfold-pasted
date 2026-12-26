import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";

const PASTE_MARKER_REGEX = /\[paste #(\d+)(?: (?:\+\d+ lines|\d+ chars))?\]/g;

interface EditorState {
	lines: string[];
	cursorLine: number;
	cursorCol: number;
}

interface WrapChunk {
	text: string;
	startIndex: number;
	endIndex: number;
}

interface WrapLine {
	text: string;
	chunks: WrapChunk[] | null;
}

interface WrapCache {
	lines: WrapLine[];
}

interface RenderedText {
	paddingX: number;
	scrollOffset: number;
	visibleLineCount: number;
}

interface EditorInternals {
	state?: EditorState;
	pastes?: Map<number, string>;
	renderedVisibleLineCount?: number;
	renderedText?: RenderedText;
	wrapCache?: WrapCache;
	preferredVisualCol?: number | null;
	snappedFromCursorCol?: number | null;
	lastAction?: string | null;
	pushUndoSnapshot?: () => void;
}

interface MarkerSpan {
	start: number;
	end: number;
}

interface VisibleProjection {
	text: string;
	starts: number[];
	ends: number[];
}

type Background = (text: string) => string;

function findMarkerSpans(line: string, pastes: Map<number, string>): MarkerSpan[] {
	const spans: MarkerSpan[] = [];
	for (const match of line.matchAll(PASTE_MARKER_REGEX)) {
		const idText = match[1];
		if (!idText) continue;
		const id = Number.parseInt(idText, 10);
		if (!pastes.has(id)) continue;
		const start = match.index ?? 0;
		spans.push({ start, end: start + match[0].length });
	}
	return spans;
}

function visibleProjection(line: string): VisibleProjection {
	let text = "";
	const starts: number[] = [];
	const ends: number[] = [];
	let index = 0;

	while (index < line.length) {
		const code = line.charCodeAt(index);
		if (code === 0x1b) {
			const next = line[index + 1];
			if (next === "[") {
				index += 2;
				while (index < line.length) {
					const current = line.charCodeAt(index);
					index++;
					if (current >= 0x40 && current <= 0x7e) break;
				}
				continue;
			}
			if (next === "_" || next === "]") {
				const bell = line.indexOf("\x07", index + 2);
				const terminator = line.indexOf("\x1b\\", index + 2);
				if (bell !== -1 && (terminator === -1 || bell < terminator)) index = bell + 1;
				else if (terminator !== -1) index = terminator + 2;
				else index = line.length;
				continue;
			}
			index += 2;
			continue;
		}

		text += line.charAt(index);
		starts.push(index);
		ends.push(index + 1);
		index++;
	}

	return { text, starts, ends };
}

function styleLine(line: string, spans: MarkerSpan[], paddingX: number, bg: Background): string {
	const projection = visibleProjection(line);
	const pieces: string[] = [];
	let lastIndex = 0;

	for (const span of spans) {
		const visibleStart = paddingX + span.start;
		const visibleEnd = paddingX + span.end;
		if (visibleStart < 0 || visibleEnd > projection.text.length || visibleStart >= visibleEnd) continue;

		const originalStart = projection.starts[visibleStart];
		const originalEnd = projection.ends[visibleEnd - 1];
		if (originalStart === undefined || originalEnd === undefined || originalStart < lastIndex) continue;

		pieces.push(line.slice(lastIndex, originalStart));
		pieces.push(bg(line.slice(originalStart, originalEnd)));
		lastIndex = originalEnd;
	}

	if (pieces.length === 0) return line;
	pieces.push(line.slice(lastIndex));
	return pieces.join("");
}

function stylePasteMarkers(editor: CustomEditor, lines: string[], width: number, bg: Background): string[] {
	// SAFETY: CustomEditor extends Editor, whose private state/pastes/render fields exist on the instance at runtime.
	const internals = editor as unknown as EditorInternals;
	const state = internals.state;
	const pastes = internals.pastes;
	const rendered = internals.renderedText;
	const wrapCache = internals.wrapCache;
	if (!state || !pastes || !rendered || !wrapCache) return lines;

	const visibleRows = rendered.visibleLineCount ?? internals.renderedVisibleLineCount ?? 0;
	if (visibleRows <= 0) return lines;

	const visualRows: Array<{ logicalLine: number; startIndex: number; endIndex: number }> = [];
	for (let logicalLine = 0; logicalLine < wrapCache.lines.length; logicalLine++) {
		const entry = wrapCache.lines[logicalLine];
		if (!entry) continue;
		if (entry.chunks && entry.chunks.length > 0) {
			for (const chunk of entry.chunks) {
				visualRows.push({ logicalLine, startIndex: chunk.startIndex, endIndex: chunk.endIndex });
			}
		} else {
			visualRows.push({ logicalLine, startIndex: 0, endIndex: entry.text.length });
		}
	}

	const scrollOffset = rendered.scrollOffset ?? 0;
	const maxPadding = Math.max(0, Math.floor((width - 1) / 2));
	const paddingX = rendered.paddingX ?? Math.min(editor.getPaddingX(), maxPadding);
	const styled = [...lines];
	const markerCache = new Map<number, MarkerSpan[]>();

	for (let rowIndex = 0; rowIndex < visibleRows; rowIndex++) {
		const visual = visualRows[scrollOffset + rowIndex];
		const lineIndex = rowIndex + 1;
		if (!visual || lineIndex >= styled.length) continue;

		let markerSpans = markerCache.get(visual.logicalLine);
		if (!markerSpans) {
			markerSpans = findMarkerSpans(state.lines[visual.logicalLine] ?? "", pastes);
			markerCache.set(visual.logicalLine, markerSpans);
		}
		if (markerSpans.length === 0) continue;

		const rowStart = visual.startIndex;
		const rowEnd = visual.endIndex;
		const rowSpans: MarkerSpan[] = [];
		for (const span of markerSpans) {
			const start = Math.max(span.start, rowStart);
			const end = Math.min(span.end, rowEnd);
			if (start < end) rowSpans.push({ start: start - rowStart, end: end - rowStart });
		}

		if (rowSpans.length > 0) {
			styled[lineIndex] = styleLine(styled[lineIndex] ?? "", rowSpans, paddingX, bg);
		}
	}

	return styled;
}

function withUnfoldPasted(editor: CustomEditor, bg: Background): CustomEditor {
	const originalHandleMouse = editor.handleMouse.bind(editor);
	const originalRender = editor.render.bind(editor);

	editor.render = (width: number): string[] => stylePasteMarkers(editor, originalRender(width), width, bg);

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
		let marker: (MarkerSpan & { id: number }) | undefined;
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
		const bg = (text: string) => ctx.ui.theme.bg("selectedBg", text);
		ctx.ui.setEditorComponent((tui, theme, keybindings) => {
			const editor = previous?.(tui, theme, keybindings) ?? new CustomEditor(tui, theme, keybindings);
			return withUnfoldPasted(editor, bg);
		});
	});
}
