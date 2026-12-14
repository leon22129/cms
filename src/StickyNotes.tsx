import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import {
  Bold,
  Check,
  GripVertical,
  Heading1,
  Heading2,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Minus,
  Palette,
  Pencil,
  Plus,
  Save,
  StickyNote,
  Table2,
  Trash2,
  Type,
  Underline,
} from 'lucide-react';
import type { StickyNote as StickyNoteRecord, StickyNoteColor } from '../shared/types';
import { stickyNoteColors } from '../shared/types';
import { api } from './api';
import { useToast } from './hooks';
import './sticky-notes.css';

type PanelMode = 'hidden' | 'panel' | 'maximized';
type Command = 'bold' | 'italic' | 'underline' | 'insertUnorderedList' | 'insertOrderedList';
type TableAction = 'add-row' | 'add-column' | 'remove-row' | 'remove-column';
type DropTarget = { id: string; placement: 'before' | 'after' };
type TableControls = {
  visible: boolean;
  top: number;
  left: number;
  width: number;
  height: number;
  rows: number;
  columns: number;
  columnHandles: { index: number; left: number; width: number }[];
  rowHandles: { index: number; top: number; height: number }[];
  columnInsertions: { index: number; left: number }[];
  rowInsertions: { index: number; top: number }[];
};

const colorLabels: Record<StickyNoteColor, string> = {
  yellow: 'Yellow note',
  green: 'Green note',
  blue: 'Blue note',
  purple: 'Purple note',
  pink: 'Pink note',
  white: 'White note',
};
const starterInkColors = ['#263b32', '#7b5b1f', '#2d6b4f', '#285b87', '#7a4a8a', '#9a3d58'];
const starterHighlightColors = ['#fff3a3', '#ffd6d6', '#d9f99d', '#bfdbfe', '#e9d5ff', '#ffffff'];
const inkStorageKey = 'workspace.sticky-note-ink-colors';
const highlightStorageKey = 'workspace.sticky-note-highlight-colors';
const maxInkColors = 6;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeHexColor(value: string) {
  const color = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(color) ? color : '';
}

function normalizeInkColors(values: unknown[], starterColors = starterInkColors) {
  return Array.from({ length: maxInkColors }, (_, index) => {
    const color = normalizeHexColor(String(values[index] ?? ''));
    return color || starterColors[index] || starterColors[0];
  });
}

function readInkColors(storageKey: string, starterColors = starterInkColors) {
  if (typeof window === 'undefined') return normalizeInkColors(starterColors, starterColors);
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored === null) return normalizeInkColors(starterColors, starterColors);
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed)
      ? normalizeInkColors(parsed, starterColors)
      : normalizeInkColors(starterColors, starterColors);
  } catch {
    return normalizeInkColors(starterColors, starterColors);
  }
}

function plainText(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content.textContent?.replace(/\s+/g, ' ').trim() || '';
}

function sanitizeStyle(style: string) {
  return style
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [rawName, ...rawValue] = part.split(':');
      const name = rawName?.trim().toLowerCase();
      const value = rawValue.join(':').trim();
      if (!name || !/^(color|background-color|text-align)$/.test(name)) return '';
      if (!/^(#[0-9a-f]{3,8}|rgb\([^)]+\)|rgba\([^)]+\)|[a-z]+|left|center|right)$/i.test(value))
        return '';
      return `${name}: ${value}`;
    })
    .filter(Boolean)
    .join('; ');
}

function cleanHtml(html: string) {
  const allowed = new Set([
    'P',
    'DIV',
    'BR',
    'STRONG',
    'B',
    'EM',
    'I',
    'U',
    'SPAN',
    'H1',
    'H2',
    'H3',
    'UL',
    'OL',
    'LI',
    'BLOCKQUOTE',
    'PRE',
    'CODE',
    'TABLE',
    'THEAD',
    'TBODY',
    'TR',
    'TH',
    'TD',
  ]);
  const template = document.createElement('template');
  template.innerHTML = html;
  const visit = (node: Node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.COMMENT_NODE) {
        child.remove();
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const element = child as HTMLElement;
      visit(element);
      if (element.tagName === 'FONT') {
        const replacement = document.createElement('span');
        const rawColor = element.getAttribute('color') || '';
        const rawStyle = element.getAttribute('style') || '';
        const cleanStyle = sanitizeStyle(`${rawStyle}; color: ${rawColor}`);
        if (cleanStyle) replacement.setAttribute('style', cleanStyle);
        replacement.replaceChildren(...Array.from(element.childNodes));
        element.replaceWith(replacement);
        continue;
      }
      if (!allowed.has(element.tagName)) {
        element.replaceWith(...Array.from(element.childNodes));
        continue;
      }
      const rawStyle = element.getAttribute('style') || '';
      for (const attribute of [...element.attributes]) element.removeAttribute(attribute.name);
      const cleanStyle = sanitizeStyle(rawStyle);
      if (cleanStyle) element.setAttribute('style', cleanStyle);
    }
  };
  visit(template.content);
  return template.innerHTML;
}

function noteTitle(note: StickyNoteRecord) {
  return note.title || plainText(note.bodyHtml).slice(0, 40) || 'Untitled note';
}

function hasValidNoteId(note: Pick<StickyNoteRecord, 'id'> | null) {
  return Boolean(note?.id && uuidPattern.test(note.id));
}

export function StickyNotes() {
  const toast = useToast();
  const editorRef = useRef<HTMLDivElement>(null);
  const selectionRange = useRef<Range | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const creatingNote = useRef(false);
  const loadedOnce = useRef(false);
  const suppressNoteClick = useRef(false);
  const [mode, setMode] = useState<PanelMode>('hidden');
  const [notes, setNotes] = useState<StickyNoteRecord[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<StickyNoteRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [draggedNoteId, setDraggedNoteId] = useState('');
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [inkColors, setInkColors] = useState<string[]>(() => readInkColors(inkStorageKey));
  const [highlightColors, setHighlightColors] = useState<string[]>(() =>
    readInkColors(highlightStorageKey, starterHighlightColors),
  );
  const [tableControls, setTableControls] = useState<TableControls>({
    visible: false,
    top: 0,
    left: 0,
    width: 0,
    height: 0,
    rows: 0,
    columns: 0,
    columnHandles: [],
    rowHandles: [],
    columnInsertions: [],
    rowInsertions: [],
  });

  const selectedNote = useMemo(
    () => notes.find((note) => note.id === selectedId) || null,
    [notes, selectedId],
  );
  const onlyNoteSelected = notes.length <= 1;

  function clearPendingSave() {
    if (!saveTimer.current) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
  }

  function draftFromEditor(note: StickyNoteRecord) {
    return {
      ...note,
      bodyHtml: cleanHtml(editorRef.current?.innerHTML || note.bodyHtml),
    };
  }

  async function createNote(
    input: Partial<Pick<StickyNoteRecord, 'title' | 'bodyHtml' | 'color'>> = {},
  ) {
    if (creatingNote.current) return null;
    creatingNote.current = true;
    setCreating(true);
    clearPendingSave();
    hideTableControls();
    const previousDraft = draft && hasValidNoteId(draft) ? draftFromEditor(draft) : null;
    if (previousDraft) void saveNote(previousDraft);
    try {
      const created = await api<StickyNoteRecord>('/sticky-notes', {
        method: 'POST',
        body: JSON.stringify({
          title: input.title || '',
          bodyHtml: input.bodyHtml || '<p></p>',
          color: input.color || 'yellow',
        }),
      });
      if (!hasValidNoteId(created)) throw new Error('The new note was not created correctly.');
      setNotes((current) =>
        current.some((note) => note.id === created.id) ? current : [created, ...current],
      );
      setSelectedId(created.id);
      setDraft(created);
      return created;
    } catch (error) {
      toast((error as Error).message, 'error');
      return null;
    } finally {
      creatingNote.current = false;
      setCreating(false);
    }
  }

  async function loadNotes() {
    loadedOnce.current = true;
    setLoading(true);
    try {
      const rows = await api<StickyNoteRecord[]>('/sticky-notes');
      setNotes(rows);
      if (rows.length) {
        setSelectedId(rows[0].id);
        setDraft(rows[0]);
      } else {
        await createNote();
      }
    } catch (error) {
      loadedOnce.current = false;
      toast((error as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (mode !== 'hidden' && !loadedOnce.current) void loadNotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    if (!selectedNote) return;
    hideTableControls();
    setDraft(selectedNote);
    selectionRange.current = null;
    if (editorRef.current) editorRef.current.innerHTML = selectedNote.bodyHtml || '<p></p>';
  }, [selectedNote?.id]);

  useEffect(() => {
    if (mode === 'hidden' || !draft || loading || !editorRef.current) return;
    hideTableControls();
    selectionRange.current = null;
    editorRef.current.innerHTML = draft.bodyHtml || '<p></p>';
  }, [draft?.id, loading, mode]);

  useEffect(() => {
    const cleanColors = normalizeInkColors(inkColors, starterInkColors);
    const isClean =
      cleanColors.length === inkColors.length &&
      cleanColors.every((color, index) => color === inkColors[index]);
    if (!isClean) {
      setInkColors(cleanColors);
      return;
    }
    localStorage.setItem(inkStorageKey, JSON.stringify(cleanColors));
  }, [inkColors]);

  useEffect(() => {
    const cleanColors = normalizeInkColors(highlightColors, starterHighlightColors);
    const isClean =
      cleanColors.length === highlightColors.length &&
      cleanColors.every((color, index) => color === highlightColors[index]);
    if (!isClean) {
      setHighlightColors(cleanColors);
      return;
    }
    localStorage.setItem(highlightStorageKey, JSON.stringify(cleanColors));
  }, [highlightColors]);

  useEffect(() => {
    return () => clearPendingSave();
  }, []);

  function queueSave(next: StickyNoteRecord) {
    setDraft(next);
    setSaved(false);
    setNotes((current) => current.map((note) => (note.id === next.id ? next : note)));
    clearPendingSave();
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      void saveNote(next);
    }, 650);
  }

  async function saveNote(note: StickyNoteRecord) {
    if (!hasValidNoteId(note)) return;
    setSaving(true);
    try {
      const savedNote = await api<StickyNoteRecord>(`/sticky-notes/${note.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: note.title,
          bodyHtml: cleanHtml(note.bodyHtml),
          color: note.color,
        }),
      });
      setNotes((current) => current.map((item) => (item.id === savedNote.id ? savedNote : item)));
      setDraft((current) => (current?.id === savedNote.id ? savedNote : current));
      setSaved(true);
      setTimeout(() => setSaved(false), 1400);
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  function flushSave() {
    if (!draft || !hasValidNoteId(draft)) return;
    clearPendingSave();
    void saveNote(draftFromEditor(draft));
  }

  function updateDraft(update: Partial<Pick<StickyNoteRecord, 'title' | 'bodyHtml' | 'color'>>) {
    if (!draft) return;
    queueSave({ ...draft, ...update });
  }

  function saveEditorFromDom() {
    updateDraft({ bodyHtml: cleanHtml(editorRef.current?.innerHTML || '') });
  }

  function hideTableControls() {
    editorRef.current
      ?.querySelectorAll('.sticky-active-table')
      .forEach((element) => element.classList.remove('sticky-active-table'));
    setTableControls((current) => ({
      ...current,
      visible: false,
      columnHandles: [],
      rowHandles: [],
      columnInsertions: [],
      rowInsertions: [],
    }));
  }

  function rememberSelection() {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) selectionRange.current = range.cloneRange();
  }

  function restoreEditorSelection() {
    const editor = editorRef.current;
    const range = selectionRange.current;
    if (!editor || !range || !editor.contains(range.commonAncestorContainer)) return;
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  function focusEditorForCommand() {
    editorRef.current?.focus();
    restoreEditorSelection();
  }

  function activeTableCell() {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.anchorNode) return null;
    const anchor =
      selection.anchorNode.nodeType === Node.ELEMENT_NODE
        ? selection.anchorNode
        : selection.anchorNode.parentElement;
    const cell = anchor instanceof Element ? anchor.closest('td,th') : null;
    return cell instanceof HTMLTableCellElement && editor.contains(cell) ? cell : null;
  }

  function tableColumnCount(table: HTMLTableElement) {
    return Math.max(...Array.from(table.rows).map((tableRow) => tableRow.cells.length), 1);
  }

  function syncTableSelection(cell = activeTableCell()) {
    const editor = editorRef.current;
    const table = cell?.closest('table');
    editor
      ?.querySelectorAll('.sticky-active-table')
      .forEach((element) => element.classList.remove('sticky-active-table'));
    if (!editor || !cell || !(table instanceof HTMLTableElement)) {
      hideTableControls();
      return;
    }
    table.classList.add('sticky-active-table');
    const tableRect = table.getBoundingClientRect();
    const editorRect = editor.getBoundingClientRect();
    const firstRow = table.rows[0];
    const columnHandles = firstRow
      ? Array.from(firstRow.cells).map((tableCell, index) => {
          const rect = tableCell.getBoundingClientRect();
          return { index, left: rect.left - tableRect.left, width: rect.width };
        })
      : [];
    const columnInsertions = firstRow
      ? [
          { index: 0, left: 0 },
          ...Array.from(firstRow.cells).map((tableCell, index) => {
            const rect = tableCell.getBoundingClientRect();
            return { index: index + 1, left: rect.right - tableRect.left };
          }),
        ]
      : [];
    const rowHandles = Array.from(table.rows).map((tableRow, index) => {
      const rect = tableRow.getBoundingClientRect();
      return { index, top: rect.top - tableRect.top, height: rect.height };
    });
    const rowInsertions = [
      { index: 0, top: 0 },
      ...Array.from(table.rows).map((tableRow, index) => {
        const rect = tableRow.getBoundingClientRect();
        return { index: index + 1, top: rect.bottom - tableRect.top };
      }),
    ];
    setTableControls({
      visible: true,
      top: tableRect.top - editorRect.top,
      left: tableRect.left - editorRect.left,
      width: tableRect.width,
      height: tableRect.height,
      rows: table.rows.length,
      columns: tableColumnCount(table),
      columnHandles,
      rowHandles,
      columnInsertions,
      rowInsertions,
    });
  }

  function focusTableCell(cell: HTMLTableCellElement | null) {
    if (!cell) return;
    editorRef.current?.focus();
    if (!cell.textContent?.trim() && !cell.querySelector('br'))
      cell.append(document.createElement('br'));
    const range = document.createRange();
    range.selectNodeContents(cell);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    requestAnimationFrame(() => syncTableSelection(cell));
  }

  function editorCommand(command: Command, value?: string) {
    focusEditorForCommand();
    document.execCommand(command, false, value);
    saveEditorFromDom();
    rememberSelection();
  }

  function formatBlock(block: 'p' | 'h1' | 'h2') {
    focusEditorForCommand();
    document.execCommand('formatBlock', false, block);
    saveEditorFromDom();
    rememberSelection();
  }

  function applyInk(color: string) {
    focusEditorForCommand();
    document.execCommand('foreColor', false, color);
    saveEditorFromDom();
    rememberSelection();
  }

  function applyHighlight(color: string) {
    focusEditorForCommand();
    if (!document.execCommand('hiliteColor', false, color)) {
      document.execCommand('backColor', false, color);
    }
    saveEditorFromDom();
    rememberSelection();
  }

  function updateInkColor(index: number, color: string) {
    const normalized = normalizeHexColor(color);
    if (!normalized) return;
    applyInk(normalized);
    setInkColors((current) => {
      const next = normalizeInkColors(current, starterInkColors);
      next[index] = normalized;
      return next;
    });
  }

  function updateHighlightColor(index: number, color: string) {
    const normalized = normalizeHexColor(color);
    if (!normalized) return;
    applyHighlight(normalized);
    setHighlightColors((current) => {
      const next = normalizeInkColors(current, starterHighlightColors);
      next[index] = normalized;
      return next;
    });
  }

  function insertTable() {
    focusEditorForCommand();
    const cells = Array.from({ length: 3 }, () => '<td><br></td>').join('');
    const rows = Array.from({ length: 3 }, () => `<tr>${cells}</tr>`).join('');
    document.execCommand('insertHTML', false, `<table><tbody>${rows}</tbody></table><p><br></p>`);
    const tables = editorRef.current?.querySelectorAll('table');
    const table = tables?.[tables.length - 1];
    focusTableCell(table?.querySelector('td,th') ?? null);
    saveEditorFromDom();
  }

  function editTable(action: TableAction, targetIndex?: number) {
    const cell = activeTableCell();
    const row = cell?.parentElement;
    const table = cell?.closest('table');
    if (!cell || !(row instanceof HTMLTableRowElement) || !table) {
      toast('Put your cursor inside a table cell first.', 'error');
      return;
    }
    const rows = Array.from(table.rows);
    const rowIndex = rows.indexOf(row);
    const selectedColumnIndex = Math.max(0, Array.from(row.cells).indexOf(cell));
    const columnIndex =
      targetIndex !== undefined && action === 'remove-column' ? targetIndex : selectedColumnIndex;
    const columnCount = tableColumnCount(table);
    let nextFocus: HTMLTableCellElement | null = cell;

    if (action === 'add-row') {
      const insertionIndex =
        targetIndex !== undefined
          ? Math.max(0, Math.min(targetIndex, rows.length))
          : Math.min(rowIndex + 1, rows.length);
      const newRow = document.createElement('tr');
      for (let index = 0; index < columnCount; index += 1) {
        const nextCell = document.createElement('td');
        nextCell.innerHTML = '<br>';
        newRow.append(nextCell);
      }
      if (insertionIndex >= rows.length) rows[rows.length - 1]?.after(newRow);
      else rows[insertionIndex]?.before(newRow);
      nextFocus = newRow.cells[Math.min(selectedColumnIndex, newRow.cells.length - 1)] ?? null;
    }

    if (action === 'add-column') {
      const insertionIndex =
        targetIndex !== undefined
          ? Math.max(0, Math.min(targetIndex, columnCount))
          : Math.min(selectedColumnIndex + 1, columnCount);
      for (const tableRow of rows) {
        const nextCell = document.createElement('td');
        nextCell.innerHTML = '<br>';
        tableRow.insertBefore(nextCell, tableRow.cells[insertionIndex] ?? null);
        if (tableRow === row) nextFocus = nextCell;
      }
    }

    if (action === 'remove-row') {
      const removeIndex = targetIndex ?? rowIndex;
      if (rows.length <= 1) {
        const paragraph = document.createElement('p');
        paragraph.innerHTML = '<br>';
        table.after(paragraph);
        table.remove();
        nextFocus = null;
      } else {
        const rowToRemove = rows[removeIndex] ?? row;
        const nextRow = rows[removeIndex + 1] ?? rows[removeIndex - 1];
        rowToRemove.remove();
        nextFocus = nextRow?.cells[Math.min(columnIndex, nextRow.cells.length - 1)] ?? null;
      }
    }

    if (action === 'remove-column') {
      if (columnCount <= 1) {
        const paragraph = document.createElement('p');
        paragraph.innerHTML = '<br>';
        table.after(paragraph);
        table.remove();
        nextFocus = null;
      } else {
        for (const tableRow of rows) {
          tableRow.cells[columnIndex]?.remove();
        }
        const focusRow = table.rows[Math.min(rowIndex, table.rows.length - 1)];
        nextFocus = focusRow?.cells[Math.min(columnIndex, focusRow.cells.length - 1)] ?? null;
      }
    }

    focusTableCell(nextFocus);
    saveEditorFromDom();
  }

  function moveTableFocus(backward = false) {
    const cell = activeTableCell();
    const row = cell?.parentElement;
    const table = cell?.closest('table');
    if (!cell || !(row instanceof HTMLTableRowElement) || !(table instanceof HTMLTableElement)) {
      return false;
    }
    const cells = Array.from(table.querySelectorAll('td,th')).filter(
      (item): item is HTMLTableCellElement => item instanceof HTMLTableCellElement,
    );
    const currentIndex = cells.indexOf(cell);
    const target = cells[currentIndex + (backward ? -1 : 1)];
    if (target) {
      focusTableCell(target);
      return true;
    }
    if (backward) return true;
    const columnIndex = Math.max(0, Array.from(row.cells).indexOf(cell));
    editTable('add-row');
    const nextRow = table.rows[table.rows.length - 1];
    focusTableCell(nextRow?.cells[Math.min(columnIndex, nextRow.cells.length - 1)] ?? null);
    return true;
  }

  function handleEditorKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return;
    if (!activeTableCell()) return;
    event.preventDefault();
    moveTableFocus(event.shiftKey);
  }

  async function removeNote() {
    if (!draft || !hasValidNoteId(draft)) return;
    if (onlyNoteSelected) {
      toast('Keep at least one note. Create another note before deleting this one.', 'error');
      return;
    }
    if (!window.confirm('Delete this note?')) return;
    clearPendingSave();
    hideTableControls();
    try {
      await api(`/sticky-notes/${draft.id}`, { method: 'DELETE' });
      const remaining = notes.filter((note) => note.id !== draft.id);
      setNotes(remaining);
      setSelectedId(remaining[0].id);
      setDraft(remaining[0]);
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  }

  function moveNoteInList(
    current: StickyNoteRecord[],
    draggedId: string,
    targetId: string,
    placement: 'before' | 'after',
  ) {
    const draggedIndex = current.findIndex((note) => note.id === draggedId);
    const targetIndex = current.findIndex((note) => note.id === targetId);
    if (draggedIndex < 0 || targetIndex < 0 || draggedIndex === targetIndex) return current;
    const next = [...current];
    const [dragged] = next.splice(draggedIndex, 1);
    const nextTargetIndex = next.findIndex((note) => note.id === targetId);
    next.splice(placement === 'after' ? nextTargetIndex + 1 : nextTargetIndex, 0, dragged);
    return next.map((note, index) => ({ ...note, sortOrder: index }));
  }

  async function reorderNotes(draggedId: string, targetId: string, placement: 'before' | 'after') {
    if (!uuidPattern.test(draggedId) || !uuidPattern.test(targetId) || draggedId === targetId)
      return;
    const previous = notes;
    const next = moveNoteInList(previous, draggedId, targetId, placement);
    if (next === previous) return;
    setNotes(next);
    try {
      const savedOrder = await api<StickyNoteRecord[]>('/sticky-notes/reorder', {
        method: 'PUT',
        body: JSON.stringify({ ids: next.map((note) => note.id) }),
      });
      setNotes(savedOrder);
    } catch (error) {
      setNotes(previous);
      toast((error as Error).message, 'error');
    }
  }

  const launcher = (
    <button
      type="button"
      className="sticky-launcher"
      aria-label="Open sticky notes"
      title="Open sticky notes"
      onClick={() => setMode('panel')}
    >
      <StickyNote size={23} aria-hidden="true" />
    </button>
  );

  if (mode === 'hidden') return launcher;

  return (
    <section
      className={`sticky-notes sticky-notes-${mode}${draft ? ` sticky-note-${draft.color}` : ''}`}
      aria-label="Sticky notes"
    >
      <header className="sticky-header">
        <div>
          <StickyNote size={18} aria-hidden="true" />
          <strong>Notes</strong>
        </div>
        <div className="sticky-window-actions">
          {saving && <Save size={15} className="spin-soft" aria-hidden="true" />}
          {saved && <Check size={15} aria-hidden="true" />}
          {mode === 'maximized' ? (
            <button
              type="button"
              className="icon-button"
              aria-label="Restore sticky notes"
              title="Restore sticky notes"
              onClick={() => setMode('panel')}
            >
              <Minimize2 size={17} />
            </button>
          ) : (
            <button
              type="button"
              className="icon-button"
              aria-label="Maximize sticky notes"
              title="Maximize sticky notes"
              onClick={() => setMode('maximized')}
            >
              <Maximize2 size={17} />
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="Minimize sticky notes"
            title="Minimize sticky notes"
            onClick={() => {
              hideTableControls();
              flushSave();
              setMode('hidden');
            }}
          >
            <Minus size={18} />
          </button>
        </div>
      </header>

      <div className="sticky-body">
        <aside className="sticky-note-list" aria-label="Saved notes">
          <button
            type="button"
            className="sticky-new-note"
            aria-label="Create note"
            title="Create note"
            onClick={() => void createNote()}
            disabled={loading || creating}
          >
            <Plus size={17} />
            <span>New</span>
          </button>
          <div className="sticky-note-tabs">
            {notes.map((note) => (
              <Fragment key={note.id}>
                {dropTarget && dropTarget.id === note.id && dropTarget.placement === 'before' && (
                  <div
                    className="sticky-note-drop-slot"
                    aria-hidden="true"
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const draggedId = draggedNoteId || event.dataTransfer.getData('text/plain');
                      setDraggedNoteId('');
                      setDropTarget(null);
                      void reorderNotes(draggedId, note.id, 'before');
                    }}
                  />
                )}
                <button
                  type="button"
                  className={`${note.id === selectedId ? 'active' : ''}${
                    note.id === draggedNoteId ? ' dragging' : ''
                  }`}
                  draggable={notes.length > 1}
                  onDragStart={(event) => {
                    flushSave();
                    suppressNoteClick.current = true;
                    setDraggedNoteId(note.id);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', note.id);
                  }}
                  onDragOver={(event) => {
                    const draggedId = draggedNoteId || event.dataTransfer.getData('text/plain');
                    if (!draggedId || draggedId === note.id) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    const rect = event.currentTarget.getBoundingClientRect();
                    const placement =
                      event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
                    setDropTarget({ id: note.id, placement });
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const draggedId = draggedNoteId || event.dataTransfer.getData('text/plain');
                    const target = dropTarget?.id === note.id ? dropTarget : null;
                    const rect = event.currentTarget.getBoundingClientRect();
                    const placement =
                      target?.placement ||
                      (event.clientY > rect.top + rect.height / 2 ? 'after' : 'before');
                    setDraggedNoteId('');
                    setDropTarget(null);
                    void reorderNotes(draggedId, note.id, placement);
                  }}
                  onDragEnd={() => {
                    setDraggedNoteId('');
                    setDropTarget(null);
                    window.setTimeout(() => {
                      suppressNoteClick.current = false;
                    }, 120);
                  }}
                  onClick={() => {
                    if (suppressNoteClick.current) {
                      suppressNoteClick.current = false;
                      return;
                    }
                    hideTableControls();
                    flushSave();
                    setSelectedId(note.id);
                  }}
                >
                  <GripVertical size={14} aria-hidden="true" />
                  <span className={`sticky-tab-swatch sticky-note-${note.color}`} />
                  <strong>{noteTitle(note)}</strong>
                </button>
                {dropTarget && dropTarget.id === note.id && dropTarget.placement === 'after' && (
                  <div
                    className="sticky-note-drop-slot"
                    aria-hidden="true"
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const draggedId = draggedNoteId || event.dataTransfer.getData('text/plain');
                      setDraggedNoteId('');
                      setDropTarget(null);
                      void reorderNotes(draggedId, note.id, 'after');
                    }}
                  />
                )}
              </Fragment>
            ))}
          </div>
        </aside>

        <div className="sticky-editor-shell">
          {loading || !draft ? (
            <div className="sticky-loading">Loading notes...</div>
          ) : (
            <>
              <div className="sticky-title-row">
                <input
                  aria-label="Note title"
                  placeholder="Untitled note"
                  value={draft.title}
                  onChange={(event) => updateDraft({ title: event.target.value })}
                />
                <div className="sticky-note-colors" aria-label="Note color">
                  {stickyNoteColors.map((color) => (
                    <button
                      type="button"
                      key={color}
                      className={`sticky-color sticky-note-${color}${draft.color === color ? ' active' : ''}`}
                      aria-label={colorLabels[color]}
                      title={colorLabels[color]}
                      onClick={() => updateDraft({ color })}
                    />
                  ))}
                </div>
              </div>

              <div className="sticky-toolbar" aria-label="Editor tools">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Paragraph"
                  title="Paragraph"
                  onClick={() => formatBlock('p')}
                >
                  <Type size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Heading 1"
                  title="Heading 1"
                  onClick={() => formatBlock('h1')}
                >
                  <Heading1 size={17} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Heading 2"
                  title="Heading 2"
                  onClick={() => formatBlock('h2')}
                >
                  <Heading2 size={17} />
                </button>
                <span className="sticky-toolbar-divider" />
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Bold"
                  title="Bold"
                  onClick={() => editorCommand('bold')}
                >
                  <Bold size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Italic"
                  title="Italic"
                  onClick={() => editorCommand('italic')}
                >
                  <Italic size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Underline"
                  title="Underline"
                  onClick={() => editorCommand('underline')}
                >
                  <Underline size={16} />
                </button>
                <span className="sticky-toolbar-divider" />
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Bulleted list"
                  title="Bulleted list"
                  onClick={() => editorCommand('insertUnorderedList')}
                >
                  <List size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Numbered list"
                  title="Numbered list"
                  onClick={() => editorCommand('insertOrderedList')}
                >
                  <ListOrdered size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Insert table"
                  title="Insert table"
                  onClick={insertTable}
                >
                  <Table2 size={16} />
                </button>
                <span className="sticky-toolbar-divider" />
                <span className="sticky-ink" aria-label="Text color">
                  <Palette size={15} aria-hidden="true" />
                  {inkColors.map((color, index) => (
                    <span className="sticky-saved-ink" key={index}>
                      <button
                        type="button"
                        className="sticky-ink-swatch"
                        style={{ '--ink-color': color } as CSSProperties}
                        aria-label={`Apply text color slot ${index + 1}`}
                        title={`Apply ${color}`}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          rememberSelection();
                        }}
                        onClick={() => applyInk(color)}
                      />
                      <label
                        className="sticky-saved-ink-edit"
                        aria-label={`Edit text color slot ${index + 1}`}
                        title={`Edit slot ${index + 1}`}
                        onMouseDown={() => rememberSelection()}
                      >
                        <Pencil size={9} aria-hidden="true" />
                        <input
                          type="color"
                          value={color}
                          aria-label={`Choose text color for slot ${index + 1}`}
                          onChange={(event) => updateInkColor(index, event.currentTarget.value)}
                        />
                      </label>
                    </span>
                  ))}
                </span>
                <span className="sticky-ink" aria-label="Text background color">
                  <Highlighter size={15} aria-hidden="true" />
                  {highlightColors.map((color, index) => (
                    <span className="sticky-saved-ink" key={index}>
                      <button
                        type="button"
                        className="sticky-ink-swatch"
                        style={{ '--ink-color': color } as CSSProperties}
                        aria-label={`Apply text background color slot ${index + 1}`}
                        title={`Apply background ${color}`}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          rememberSelection();
                        }}
                        onClick={() => applyHighlight(color)}
                      />
                      <label
                        className="sticky-saved-ink-edit"
                        aria-label={`Edit text background color slot ${index + 1}`}
                        title={`Edit background slot ${index + 1}`}
                        onMouseDown={() => rememberSelection()}
                      >
                        <Pencil size={9} aria-hidden="true" />
                        <input
                          type="color"
                          value={color}
                          aria-label={`Choose text background color for slot ${index + 1}`}
                          onChange={(event) =>
                            updateHighlightColor(index, event.currentTarget.value)
                          }
                        />
                      </label>
                    </span>
                  ))}
                </span>
                <button
                  type="button"
                  className="icon-button sticky-delete"
                  aria-label="Delete note"
                  title={
                    onlyNoteSelected
                      ? 'Create another note before deleting this one'
                      : 'Delete note'
                  }
                  onClick={() => void removeNote()}
                  disabled={onlyNoteSelected}
                >
                  <Trash2 size={16} />
                </button>
              </div>

              <div className="sticky-editor-wrap">
                {tableControls.visible && (
                  <div
                    className="sticky-table-overlay"
                    style={
                      {
                        '--table-top': `${tableControls.top}px`,
                        '--table-left': `${tableControls.left}px`,
                        '--table-width': `${tableControls.width}px`,
                        '--table-height': `${tableControls.height}px`,
                      } as CSSProperties
                    }
                  >
                    <div className="sticky-table-menu" aria-label="Table controls">
                      <span>
                        {tableControls.rows} x {tableControls.columns}
                      </span>
                    </div>
                    {tableControls.columnHandles.map((handle) => (
                      <button
                        type="button"
                        key={`column-${handle.index}`}
                        className="sticky-table-handle sticky-table-column-handle"
                        style={
                          {
                            '--handle-left': `${handle.left}px`,
                            '--handle-width': `${handle.width}px`,
                          } as CSSProperties
                        }
                        aria-label={`Remove column ${handle.index + 1}`}
                        title={`Remove column ${handle.index + 1}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => editTable('remove-column', handle.index)}
                      >
                        <Trash2 size={12} />
                      </button>
                    ))}
                    {tableControls.rowHandles.map((handle) => (
                      <button
                        type="button"
                        key={`row-${handle.index}`}
                        className="sticky-table-handle sticky-table-row-handle"
                        style={
                          {
                            '--handle-top': `${handle.top}px`,
                            '--handle-height': `${handle.height}px`,
                          } as CSSProperties
                        }
                        aria-label={`Remove row ${handle.index + 1}`}
                        title={`Remove row ${handle.index + 1}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => editTable('remove-row', handle.index)}
                      >
                        <Trash2 size={12} />
                      </button>
                    ))}
                    {tableControls.columnInsertions.map((handle) => (
                      <button
                        type="button"
                        key={`insert-column-${handle.index}`}
                        className="sticky-table-insert sticky-table-column-insert"
                        style={
                          {
                            '--insert-left': `${handle.left}px`,
                          } as CSSProperties
                        }
                        aria-label={`Insert column at position ${handle.index + 1}`}
                        title={`Insert column at position ${handle.index + 1}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => editTable('add-column', handle.index)}
                      >
                        <Plus size={13} />
                      </button>
                    ))}
                    {tableControls.rowInsertions.map((handle) => (
                      <button
                        type="button"
                        key={`insert-row-${handle.index}`}
                        className="sticky-table-insert sticky-table-row-insert"
                        style={
                          {
                            '--insert-top': `${handle.top}px`,
                          } as CSSProperties
                        }
                        aria-label={`Insert row at position ${handle.index + 1}`}
                        title={`Insert row at position ${handle.index + 1}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => editTable('add-row', handle.index)}
                      >
                        <Plus size={13} />
                      </button>
                    ))}
                  </div>
                )}
                <div
                  ref={editorRef}
                  className="sticky-editor"
                  contentEditable
                  role="textbox"
                  aria-label="Note body"
                  suppressContentEditableWarning
                  onInput={() => saveEditorFromDom()}
                  onKeyDown={handleEditorKeyDown}
                  onKeyUp={() => {
                    rememberSelection();
                    syncTableSelection();
                  }}
                  onMouseUp={() => {
                    rememberSelection();
                    syncTableSelection();
                  }}
                  onFocus={() => {
                    rememberSelection();
                    syncTableSelection();
                  }}
                  onScroll={() => syncTableSelection()}
                  onPaste={(event) => {
                    event.preventDefault();
                    const html =
                      event.clipboardData.getData('text/html') ||
                      event.clipboardData.getData('text/plain');
                    document.execCommand('insertHTML', false, cleanHtml(html));
                    saveEditorFromDom();
                    rememberSelection();
                    syncTableSelection();
                  }}
                  onBlur={() => {
                    hideTableControls();
                    flushSave();
                  }}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
