import {useLayoutEffect, useRef, useState} from 'react';
import type {ClipboardEvent, KeyboardEvent, MutableRefObject, ReactNode} from 'react';

import {stripZeroWidth} from './caret';
import {widestRow} from './types';
import type {Block} from './types';

export function tableCellId(blockId: string, row: number, column: number): string {
    return `${blockId}:cell:${row}:${column}`;
}

interface TableBlockProps {
    block: Block;
    onCellRef: (id: string, element: HTMLDivElement | null) => void;
    onCellInput: (blockId: string, row: number, column: number, html: string) => void;
    onCellKeyDown: (
        event: KeyboardEvent<HTMLDivElement>,
        blockId: string,
        row: number,
        column: number,
    ) => void;
    onCellPaste: (
        event: ClipboardEvent<HTMLDivElement>,
        blockId: string,
        row: number,
        column: number,
    ) => void;
    onCellFocus: (cellId: string) => void;
    onAddRow: (blockId: string) => void;
    onAddColumn: (blockId: string) => void;
    onDeleteRow: (blockId: string, row: number) => void;
    onMoveRow: (blockId: string, from: number, to: number, focusColumn: number) => void;
    onDeleteColumn: (blockId: string, column: number) => void;
    onToggleHeaderRow: (blockId: string) => void;
    onToggleHeaderColumn: (blockId: string) => void;
}

interface TableCellProps {
    blockId: string;
    row: number;
    column: number;
    html: string;
    header: boolean;
    props: TableBlockProps;
    onFocusCell: () => void;
    /** The cell an IME composition is open in, shared by the table's cells. */
    composingCell: MutableRefObject<HTMLElement | null>;
    /** The row's drag handle, carried by its first cell. */
    handle?: ReactNode;
}

function TableCell({
    blockId,
    row,
    column,
    html,
    header,
    props,
    onFocusCell,
    composingCell,
    handle,
}: TableCellProps) {
    // Written by the ref callback below, so it is a mutable holder rather than a React-owned ref
    // (React 18's `useRef<T>(null)` types `.current` read-only).
    const ref = useRef<HTMLDivElement | null>(null);
    const composing = useRef(false);
    const id = tableCellId(blockId, row, column);

    useLayoutEffect(() => {
        const element = ref.current;
        // Zero-width-insensitive, as the paragraph path is (see Block.tsx): cell state never carries
        // the caret-escape U+200B, but the DOM can — pasted text from the web often does — and
        // comparing raw then rewrote the element on every render, dropping the caret to its start.
        if (!element || composing.current || stripZeroWidth(element.innerHTML) === html) return;
        element.innerHTML = html;
    }, [html]);

    return (
        <td className={header ? 'table-header-cell' : undefined}>
            {handle}
            <div
                ref={(element) => {
                    ref.current = element;
                    props.onCellRef(id, element);
                }}
                className="table-cell-content"
                contentEditable
                suppressContentEditableWarning
                role="textbox"
                aria-label={`Table row ${row + 1}, column ${column + 1}`}
                aria-multiline="true"
                data-block-id={id}
                data-block-type="text"
                data-table-block-id={blockId}
                data-table-row={row}
                data-table-column={column}
                onCompositionStart={(event) => {
                    composing.current = true;
                    composingCell.current = event.currentTarget;
                }}
                onCompositionEnd={(event) => {
                    composing.current = false;
                    composingCell.current = null;
                    props.onCellInput(blockId, row, column, event.currentTarget.innerHTML);
                }}
                onInput={(event) => {
                    if (!composing.current)
                        props.onCellInput(blockId, row, column, event.currentTarget.innerHTML);
                }}
                onKeyDown={(event) => {
                    if (!composing.current) props.onCellKeyDown(event, blockId, row, column);
                }}
                onPaste={(event) => props.onCellPaste(event, blockId, row, column)}
                onFocus={() => {
                    onFocusCell();
                    props.onCellFocus(id);
                }}
            />
        </td>
    );
}

function rowUnder(body: HTMLTableSectionElement | null, firstMovable: number, y: number) {
    if (!body) return firstMovable;
    const rows = body.rows;
    let low = firstMovable;
    let high = rows.length - 1;
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (y >= rows[middle].getBoundingClientRect().top) low = middle;
        else high = middle - 1;
    }
    return low;
}

export default function TableBlock(props: TableBlockProps) {
    const {block} = props;
    const table = block.table;
    const [focusedCell, setFocusedCell] = useState({row: 0, column: 0});
    // A row being dragged by its handle: where it came from and the row the pointer is over.
    const [rowDrag, setRowDrag] = useState<{
        from: number;
        over: number;
        /** The pointer that started the drag; any other one is ignored until it ends. */
        pointerId: number;
        handle: HTMLElement;
    } | null>(null);
    const composingCell = useRef<HTMLElement | null>(null);
    const bodyRef = useRef<HTMLTableSectionElement>(null);
    const pointerY = useRef(0);
    const firstMovable = table?.headerRow ? 1 : 0;

    useLayoutEffect(() => {
        setRowDrag(null);
    }, [table]);

    useLayoutEffect(() => {
        if (!rowDrag) return undefined;
        const onScroll = () => {
            const over = rowUnder(bodyRef.current, firstMovable, pointerY.current);
            if (over !== rowDrag.over) setRowDrag((drag) => drag && {...drag, over});
        };
        window.addEventListener('scroll', onScroll, true);
        return () => window.removeEventListener('scroll', onScroll, true);
    }, [rowDrag, firstMovable]);

    if (!table) return null;

    const rows = table.cells.length;
    const columns = Math.max(1, widestRow(table.cells));
    const preventBlur = (event: React.MouseEvent) => event.preventDefault();
    const canMoveRows = rows - firstMovable > 1;

    // An open composition commits to its cell by row index, so moving rows under it would write
    // the text into another row. (`isConnected`: a removed cell never reports its end.)
    const isComposing = () => composingCell.current?.isConnected ?? false;

    // Pointer events rather than HTML drag-and-drop: the editor's own drop handling reads a native
    // drag over the note as a block or file being moved.
    const rowHandle = (row: number) => (
        <button
            type="button"
            className={
                'table-row-handle' + (rowDrag?.from === row ? ' table-row-handle_dragging' : '')
            }
            contentEditable={false}
            tabIndex={-1}
            aria-label={`Move row ${row + 1}`}
            title="Drag to move the row (⌥↑ / ⌥↓)"
            onMouseDown={preventBlur}
            onPointerDown={(event) => {
                if (event.button !== 0 || isComposing()) return;
                // (A handle that went away mid-drag never reports its end, so it holds no claim.)
                if (rowDrag && rowDrag.pointerId !== event.pointerId && rowDrag.handle.isConnected)
                    return;
                event.currentTarget.setPointerCapture?.(event.pointerId);
                pointerY.current = event.clientY;
                setRowDrag({
                    from: row,
                    over: row,
                    pointerId: event.pointerId,
                    handle: event.currentTarget,
                });
            }}
            onPointerMove={(event) => {
                if (rowDrag?.pointerId !== event.pointerId) return;
                pointerY.current = event.clientY;
                const over = rowUnder(bodyRef.current, firstMovable, event.clientY);
                if (over !== rowDrag.over) setRowDrag((drag) => drag && {...drag, over});
            }}
            onPointerUp={(event) => {
                if (rowDrag?.pointerId !== event.pointerId) return;
                const over = rowUnder(bodyRef.current, firstMovable, event.clientY);
                if (over !== rowDrag.from && !isComposing()) {
                    const column = Math.min(focusedCell.column, columns - 1);
                    props.onMoveRow(block.id, rowDrag.from, over, column);
                }
                setRowDrag(null);
            }}
            onPointerCancel={(event) => {
                if (rowDrag?.pointerId === event.pointerId) setRowDrag(null);
            }}
        />
    );

    const rowClass = (row: number): string | undefined => {
        if (!rowDrag) return undefined;
        if (row === rowDrag.from) return 'table-row_dragging';
        if (row !== rowDrag.over) return undefined;
        // The line marks the edge the row will land on: above when moving up, below when down.
        return rowDrag.over < rowDrag.from ? 'table-row_drop-before' : 'table-row_drop-after';
    };

    return (
        <div className="table-block-shell">
            <div
                className="table-toolbar"
                contentEditable={false}
                role="toolbar"
                aria-label="Table options"
            >
                <button
                    type="button"
                    className={table.headerRow ? 'active' : ''}
                    aria-pressed={Boolean(table.headerRow)}
                    onMouseDown={preventBlur}
                    onClick={() => props.onToggleHeaderRow(block.id)}
                >
                    Header row
                </button>
                <button
                    type="button"
                    className={table.headerColumn ? 'active' : ''}
                    aria-pressed={Boolean(table.headerColumn)}
                    onMouseDown={preventBlur}
                    onClick={() => props.onToggleHeaderColumn(block.id)}
                >
                    Header column
                </button>
                <span className="table-toolbar-divider" />
                <button
                    type="button"
                    disabled={rows <= 1}
                    onMouseDown={preventBlur}
                    onClick={() => props.onDeleteRow(block.id, focusedCell.row)}
                >
                    Delete row
                </button>
                <button
                    type="button"
                    disabled={columns <= 1}
                    onMouseDown={preventBlur}
                    onClick={() => props.onDeleteColumn(block.id, focusedCell.column)}
                >
                    Delete column
                </button>
            </div>

            <div className="table-scroll">
                <table className="simple-table">
                    <tbody ref={bodyRef}>
                        {table.cells.map((cells, row) => (
                            <tr key={row} className={rowClass(row)}>
                                {Array.from({length: columns}, (_, column) => (
                                    <TableCell
                                        key={column}
                                        blockId={block.id}
                                        row={row}
                                        column={column}
                                        html={cells[column] ?? ''}
                                        header={
                                            (Boolean(table.headerRow) && row === 0) ||
                                            (Boolean(table.headerColumn) && column === 0)
                                        }
                                        props={props}
                                        onFocusCell={() => setFocusedCell({row, column})}
                                        composingCell={composingCell}
                                        handle={
                                            column === 0 && canMoveRows && row >= firstMovable
                                                ? rowHandle(row)
                                                : undefined
                                        }
                                    />
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <button
                type="button"
                className="table-add table-add-column"
                aria-label="Add column"
                title="Add column"
                onMouseDown={preventBlur}
                onClick={() => props.onAddColumn(block.id)}
            >
                +
            </button>
            <button
                type="button"
                className="table-add table-add-row"
                aria-label="Add row"
                title="Add row"
                onMouseDown={preventBlur}
                onClick={() => props.onAddRow(block.id)}
            >
                +
            </button>
        </div>
    );
}
