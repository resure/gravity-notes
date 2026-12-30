import type {EdgeScroller} from './autoScroll';
import {nearestBlock} from './blockDropTarget';
import {CLAMPS_SELECTION_TO_HOST, edgePosition, positionAtPoint} from './caret';
import {DRAG_SLOP} from './types';

const LIST_ITEM = '[data-type="bulleted"], [data-type="numbered"], [data-type="todo"]';

function besideList(block: Element, content: HTMLElement, y: number): boolean {
    if (block.matches(LIST_ITEM)) return true;
    const rect = block.getBoundingClientRect();
    return (
        ((!content.textContent || y < rect.top) &&
            Boolean(block.previousElementSibling?.matches(LIST_ITEM))) ||
        ((!content.textContent || y > rect.bottom) &&
            Boolean(block.nextElementSibling?.matches(LIST_ITEM)))
    );
}

function plainMousePress(event: PointerEvent): boolean {
    return (
        event.pointerType === 'mouse' &&
        event.button === 0 &&
        !event.defaultPrevented &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey
    );
}

function pointInBlock(block: Element, content: HTMLElement, x: number, y: number): [Node, number] {
    const rect = block.getBoundingClientRect();
    if (!block.previousElementSibling && y < rect.top) return edgePosition(content, 'start');
    if (!block.nextElementSibling && y > rect.bottom) return edgePosition(content, 'end');
    return positionAtPoint(content, x, y, x <= rect.left ? 'start' : 'end');
}

export function listenForTextDrag(
    root: HTMLElement,
    scroller: EdgeScroller,
    extend: (host: HTMLElement, focus: [Node, number], anchor: [Node, number]) => void,
    onSelect: (dragged: boolean) => void,
) {
    const surface = root.closest<HTMLElement>('.editor-pane__body') ?? root;
    let cancel: (() => void) | undefined;

    const start = (event: PointerEvent) => {
        const target = event.target;
        if (
            !plainMousePress(event) ||
            !(target instanceof Element) ||
            (target !== surface && !root.contains(target)) ||
            target.closest('button, input, textarea, .table-block-shell, .divider-wrap, figure')
        )
            return;

        const {clientX, clientY, pointerId} = event;
        const content = target.closest<HTMLElement>('.content');
        const block = content?.closest('.block') ?? nearestBlock(root, clientY);
        const host = content ?? block?.querySelector<HTMLElement>('.content');
        if (!block || !host || (!content && !besideList(block, host, clientY))) return;
        cancel?.();
        const anchor = pointInBlock(block, host, clientX, clientY);
        let nativeDrag = Boolean(content);
        const placeAnchor = (press: MouseEvent) => {
            press.preventDefault();
            nativeDrag = false;
            onSelect(false);
            host.focus({preventScroll: true});
            window.getSelection()?.collapse(...anchor);
        };

        const controller = new AbortController();
        const {signal} = controller;
        if (!content) placeAnchor(event);
        else if (CLAMPS_SELECTION_TO_HOST) {
            // WebKit restarts a host-only selection on every move unless the first mousedown is canceled.
            content.addEventListener(
                'mousedown',
                (press) => {
                    if (press.detail > 1 || press.defaultPrevented) cancel?.();
                    else placeAnchor(press);
                },
                {once: true, signal},
            );
        }
        let frame = 0;
        let moved = false;
        let x = clientX;
        let y = clientY;
        const select = () => {
            frame = 0;
            const endBlock = nearestBlock(root, y);
            const end = endBlock?.querySelector<HTMLElement>('.content');
            if (!endBlock || !end || !host.contains(anchor[0])) return;
            extend(host, pointInBlock(endBlock, end, x, y), anchor);
        };
        const update = (pointer?: PointerEvent) => {
            if (pointer) {
                if (pointer.pointerId !== pointerId) return;
                x = pointer.clientX;
                y = pointer.clientY;
            }
            const released = pointer?.type === 'pointerup';
            if (released) cancel?.();
            if (!moved) {
                if (Math.hypot(x - clientX, y - clientY) < DRAG_SLOP) return;
                if (nativeDrag && nearestBlock(root, y) === block) return;
                moved = true;
                onSelect(true);
            }
            if (released) {
                select();
                return;
            }
            if (pointer) scroller.to(y);
            if (!frame) frame = requestAnimationFrame(select);
        };
        cancel = () => {
            controller.abort();
            cancelAnimationFrame(frame);
            scroller.stop();
            cancel = undefined;
        };
        const cancelPointer = (e: PointerEvent) => {
            if (e.pointerId === pointerId) cancel?.();
        };
        target.setPointerCapture?.(pointerId);
        document.addEventListener('pointermove', update, {signal});
        document.addEventListener('pointerup', update, {signal});
        document.addEventListener('pointercancel', cancelPointer, {signal});
        document.addEventListener('lostpointercapture', cancelPointer, {signal});
        window.addEventListener('blur', cancel, {signal});
        window.addEventListener('scroll', () => update(), {signal, capture: true});
    };

    surface.addEventListener('pointerdown', start);
    return () => {
        surface.removeEventListener('pointerdown', start);
        cancel?.();
    };
}
