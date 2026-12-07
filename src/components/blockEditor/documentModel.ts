import {widestRow} from './types';
import type {Block, TableData} from './types';

export const MAX_BLOCK_DEPTH = 6;

export function blockRangeIds(
    blocks: readonly Block[],
    anchorId: string,
    focusId: string,
): Set<string> {
    const anchor = blocks.findIndex((block) => block.id === anchorId);
    const focus = blocks.findIndex((block) => block.id === focusId);
    if (anchor < 0 || focus < 0) return new Set();
    const start = Math.min(anchor, focus);
    const end = Math.max(anchor, focus);
    return new Set(blocks.slice(start, end + 1).map((block) => block.id));
}

export function expandBlockIds(blocks: readonly Block[], ids: Iterable<string>): Set<string> {
    const expanded = new Set(ids);
    for (let index = 0; index < blocks.length; index++) {
        if (!expanded.has(blocks[index].id)) continue;
        const depth = blocks[index].depth ?? 0;
        let child = index + 1;
        while (child < blocks.length && (blocks[child].depth ?? 0) > depth) {
            expanded.add(blocks[child].id);
            child += 1;
        }
    }
    return expanded;
}

/**
 * The selected blocks that no other selected block contains, in document order — the roots an
 * operation that already carries descendants (indent, outdent) should be applied to.
 */
export function selectionRoots(blocks: readonly Block[], ids: ReadonlySet<string>): string[] {
    const roots: string[] = [];
    let insideRoot = Infinity;
    for (const block of blocks) {
        const depth = block.depth ?? 0;
        if (depth <= insideRoot) insideRoot = Infinity;
        if (!ids.has(block.id) || depth > insideRoot) continue;
        roots.push(block.id);
        insideRoot = depth;
    }
    return roots;
}

export interface ListNumber {
    ordinal: number;
    /** Whether the item opens its run, the one place `listStart` is read. */
    first: boolean;
}

/** Each numbered item's number, counted the way `blocksToMarkdown` writes it. */
export function listNumbers(blocks: readonly Block[]): Map<string, ListNumber> {
    const numbers = new Map<string, ListNumber>();
    const running = new Map<number, number>();
    for (const block of blocks) {
        const depth = block.depth ?? 0;
        const numbered = block.type === 'numbered';
        for (const level of [...running.keys()])
            if (level > depth || (level === depth && !numbered)) running.delete(level);
        if (!numbered) continue;
        const previous = running.get(depth);
        const ordinal = previous === undefined ? (block.listStart ?? 1) : previous + 1;
        running.set(depth, ordinal);
        numbers.set(block.id, {ordinal, first: previous === undefined});
    }
    return numbers;
}

/**
 * Keep a list's numbers when an edit takes away the item its `listStart` lives on: deleting or
 * retyping the `5.` of `5. 6. 7.` otherwise renumbered the rest from 1. The item that now opens the
 * run takes the number it already showed. A list counting from 1 has no number to keep.
 */
export function carryListStarts(previous: readonly Block[], next: Block[]): Block[] {
    if (previous === next) return next;
    let before: Map<string, ListNumber> | null = null;
    let after: Map<string, ListNumber> | null = null;
    const carried = new Map<string, number>();
    for (let index = 0; index < previous.length; index++) {
        const head = previous[index];
        if (head.type !== 'numbered' || (head.listStart ?? 1) === 1) continue;
        // Still in place, still numbered, with the same block before it: nothing can have taken
        // its place as the run's opener. That is every keystroke typed into a list.
        const same = next[index];
        if (
            same?.id === head.id &&
            same.type === 'numbered' &&
            same.depth === head.depth &&
            (index === 0 || next[index - 1] === previous[index - 1])
        ) {
            continue;
        }
        before ??= listNumbers(previous);
        after ??= listNumbers(next);
        if (!before.get(head.id)?.first || after.get(head.id)?.first) continue;
        const depth = head.depth ?? 0;
        const successor = previous
            .slice(index + 1)
            .find((block) => block.type === 'numbered' && (block.depth ?? 0) === depth);
        const shown = successor && before.get(successor.id);
        if (!successor || !shown || shown.first || !after.get(successor.id)?.first) continue;
        carried.set(successor.id, shown.ordinal);
    }
    if (carried.size === 0) return next;
    return next.map((block) =>
        carried.has(block.id) ? {...block, listStart: carried.get(block.id)} : block,
    );
}

/**
 * Restore the depth invariant: the first block sits at 0, and no block is more than one level
 * deeper than the one before it.
 *
 * Structural operations move subtrees around VERBATIM — that is what keeps a delete or a paste from
 * re-indenting what it carries — so any of them can leave a block without the parent its depth
 * implies. Markdown has no way to write that: `blocksToMarkdown` indents from the depth alone, so
 * the file comes back one level flatter than the screen and the two disagree until the note is
 * reopened. Running this afterwards means the screen shows what the file will say.
 */
export function normalizeDepths(blocks: readonly Block[]): Block[] {
    // The ancestor chain of the block being emitted, as (depth as written → depth being written).
    // Renumbering off the chain rather than off the previous block alone is what keeps SIBLINGS
    // siblings: two list items orphaned by a delete both pop back to the same ancestor and both
    // land at the same depth, where promoting each relative to its predecessor would have nested
    // the second under the first.
    const ancestors: {raw: number; depth: number}[] = [];
    let changed = false;
    const output = blocks.map((block) => {
        const raw = block.depth ?? 0;
        while (ancestors.length > 0 && ancestors[ancestors.length - 1].raw >= raw) ancestors.pop();
        const depth = Math.min(
            MAX_BLOCK_DEPTH,
            ancestors.length === 0 ? 0 : ancestors[ancestors.length - 1].depth + 1,
        );
        ancestors.push({raw, depth});
        if (depth === raw) return block;
        changed = true;
        return {...block, depth};
    });
    return changed ? output : (blocks as Block[]);
}

export function duplicateBlockGroups(
    blocks: readonly Block[],
    ids: Iterable<string>,
    createId: () => string,
): {blocks: Block[]; copies: Block[]} {
    const expanded = expandBlockIds(blocks, ids);
    const output: Block[] = [];
    const copies: Block[] = [];

    for (let index = 0; index < blocks.length;) {
        if (!expanded.has(blocks[index].id)) {
            output.push(blocks[index]);
            index += 1;
            continue;
        }
        const group: Block[] = [];
        while (index < blocks.length && expanded.has(blocks[index].id)) {
            group.push(blocks[index]);
            index += 1;
        }
        const groupCopies = group.map((block) => ({...block, id: createId()}));
        output.push(...group, ...groupCopies);
        copies.push(...groupCopies);
    }

    return {blocks: output, copies};
}

/**
 * Move one or more subtrees to either side of `targetId`, landing the group's FIRST root at the
 * target's own depth — which is where the drop indicator is drawn, since it spans the target's
 * indented box.
 *
 * Re-levelling that root is what keeps the move from disturbing anything else: a subtree that kept
 * its own depth could land between a parent and its children and adopt them (`- A` / `  - B` /
 * `  - C` with a top-level `D` dropped before `B` left B and C nested under D), or land deeper than
 * its new neighbourhood can hold. The whole run shifts by that ONE delta, so what the drag carries
 * keeps its shape — several roots included, however scattered they were before.
 */
export function moveBlockSubtrees(
    blocks: readonly Block[],
    sourceIds: readonly string[],
    targetId: string,
    edge: 'before' | 'after',
): Block[] {
    const roots = selectionRoots(blocks, new Set(sourceIds));
    if (roots.length === 0 || roots.includes(targetId)) return blocks as Block[];

    const output = [...blocks];
    const moved: Block[] = [];
    // Read off the input, before anything moves: this is the depth the whole group is levelled by.
    const firstDepth = blocks.find((block) => block.id === roots[0])?.depth ?? 0;
    // Back to front, so removing one group cannot shift the index of the next one to remove.
    for (let at = roots.length - 1; at >= 0; at--) {
        const index = output.findIndex((block) => block.id === roots[at]);
        if (index < 0) return blocks as Block[];
        const depth = output[index].depth ?? 0;
        let end = index + 1;
        while (end < output.length && (output[end].depth ?? 0) > depth) end += 1;
        const group = output.slice(index, end);
        if (group.some((block) => block.id === targetId)) return blocks as Block[];
        moved.unshift(...group);
        output.splice(index, group.length);
    }

    let targetIndex = output.findIndex((block) => block.id === targetId);
    if (targetIndex < 0) return blocks as Block[];
    const targetDepth = output[targetIndex].depth ?? 0;
    if (edge === 'after') {
        targetIndex += 1;
        while (targetIndex < output.length && (output[targetIndex].depth ?? 0) > targetDepth)
            targetIndex += 1;
    }

    const deepest = moved.reduce((max, block) => Math.max(max, block.depth ?? 0), 0);
    const delta = Math.min(targetDepth - firstDepth, MAX_BLOCK_DEPTH - deepest);
    output.splice(
        targetIndex,
        0,
        ...(delta === 0
            ? moved
            : moved.map((block) => ({...block, depth: (block.depth ?? 0) + delta}))),
    );
    return output;
}

export function changeBlockDepth(
    blocks: readonly Block[],
    id: string,
    direction: -1 | 1,
    maxDepth = MAX_BLOCK_DEPTH,
): Block[] {
    const index = blocks.findIndex((block) => block.id === id);
    if (index < 0) return blocks as Block[];
    const currentDepth = blocks[index].depth ?? 0;
    let nextDepth = currentDepth - 1;
    if (direction > 0) {
        if (index === 0) return blocks as Block[];
        const previousDepth = blocks[index - 1].depth ?? 0;
        nextDepth = Math.min(maxDepth, currentDepth + 1, previousDepth + 1);
    }
    if (nextDepth < 0 || nextDepth === currentDepth) return blocks as Block[];

    let end = index + 1;
    while (end < blocks.length && (blocks[end].depth ?? 0) > currentDepth) end += 1;
    const delta = nextDepth - currentDepth;
    // Indenting is refused outright when a descendant is already at the limit: clamping it while
    // the parent still moved flattened the child into its sibling, losing a level of the user's
    // nesting with no sign that anything had been dropped.
    if (delta > 0) {
        for (let at = index; at < end; at++) {
            if ((blocks[at].depth ?? 0) + delta > maxDepth) return blocks as Block[];
        }
    }
    return blocks.map((block, blockIndex) =>
        blockIndex >= index && blockIndex < end
            ? {...block, depth: Math.max(0, Math.min(maxDepth, (block.depth ?? 0) + delta))}
            : block,
    );
}

export function setTableCell(
    table: TableData,
    row: number,
    column: number,
    html: string,
): TableData {
    if (!table.cells[row] || column < 0 || column >= table.cells[row].length) return table;
    return {
        ...table,
        cells: table.cells.map((cells, rowIndex) =>
            rowIndex === row
                ? cells.map((cell, columnIndex) => (columnIndex === column ? html : cell))
                : cells,
        ),
    };
}

export function addTableRowData(table: TableData): TableData {
    const columns = table.cells[0]?.length ?? 1;
    return {...table, cells: [...table.cells, Array(columns).fill('')]};
}

export function addTableColumnData(table: TableData): TableData {
    return {
        ...table,
        cells: table.cells.map((row) => [...row, '']),
        // Per-column metadata is positional, so it has to move with the columns — otherwise the
        // alignment and written width of every column past the edit slide onto its neighbour.
        align: table.align && [...table.align, null],
        widths: table.widths && [...table.widths, 0],
    };
}

export function deleteTableRowData(table: TableData, row: number): TableData {
    if (table.cells.length <= 1 || row < 0 || row >= table.cells.length) return table;
    return {...table, cells: table.cells.filter((_, index) => index !== row)};
}

/**
 * Move a row to another position. A header row stays where it is: it neither moves nor gives up
 * the top slot, since in a pipe table it is the line above the separator.
 */
export function moveTableRowData(table: TableData, from: number, to: number): TableData {
    const first = table.headerRow ? 1 : 0;
    const rows = table.cells.length;
    if (from === to || from < first || to < first || from >= rows || to >= rows) return table;
    const cells = [...table.cells];
    const [moved] = cells.splice(from, 1);
    cells.splice(to, 0, moved);
    return {...table, cells};
}

export function deleteTableColumnData(table: TableData, column: number): TableData {
    const columns = table.cells[0]?.length ?? 0;
    if (columns <= 1 || column < 0 || column >= columns) return table;
    const without = <T>(list: T[] | undefined) => list?.filter((_, index) => index !== column);
    return {
        ...table,
        cells: table.cells.map((row) => row.filter((_, index) => index !== column)),
        align: without(table.align),
        widths: without(table.widths),
    };
}

export function pasteTableGrid(
    table: TableData,
    startRow: number,
    startColumn: number,
    matrix: readonly (readonly string[])[],
): TableData {
    if (!matrix.length || !matrix.some((row) => row.length)) return table;
    const targetRows = Math.max(table.cells.length, startRow + matrix.length);
    const widestPaste = widestRow(matrix);
    const targetColumns = Math.max(table.cells[0]?.length ?? 1, startColumn + widestPaste);
    const grow = <T>(list: T[] | undefined, fill: T) =>
        list && Array.from({length: targetColumns}, (_, index) => list[index] ?? fill);
    return {
        ...table,
        cells: Array.from({length: targetRows}, (_, rowIndex) =>
            Array.from({length: targetColumns}, (_, columnIndex) => {
                const pasted = matrix[rowIndex - startRow]?.[columnIndex - startColumn];
                return pasted === undefined ? (table.cells[rowIndex]?.[columnIndex] ?? '') : pasted;
            }),
        ),
        align: grow(table.align, null),
        widths: grow(table.widths, 0),
    };
}
