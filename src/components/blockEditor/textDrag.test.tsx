import {createRef} from 'react';

import {act, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, assert, describe, expect, it, vi} from 'vitest';

import Editor from './Editor';
import {setCaret} from './caret';

const pointer = (clientX: number, clientY: number) => ({
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    clientX,
    clientY,
});

function setup(value = '- Alpha\n- Beta\n- Gamma') {
    const paneRef = createRef<HTMLDivElement>();
    const onChange = vi.fn();
    const {container} = render(
        <div className="editor-pane__body" ref={paneRef}>
            <Editor value={value} onChange={onChange} scrollContainerRef={paneRef} />
        </div>,
    );
    const pane = paneRef.current;
    assert(pane);
    const page = screen.getByRole('main');
    const blocks = [...container.querySelectorAll<HTMLElement>('.blocks > .block')];
    const hosts = screen.getAllByRole('textbox');
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 700, 300));
    blocks.forEach((block, i) => {
        const top = () => 100 + i * 40 - pane.scrollTop;
        vi.spyOn(block, 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(100, top(), 500, 30),
        );
        vi.spyOn(hosts[i], 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(124, top(), 476, 30),
        );
    });
    Object.defineProperty(document, 'caretRangeFromPoint', {
        configurable: true,
        value: (x: number, y: number) => {
            const host = hosts[Math.floor((y + pane.scrollTop - 100) / 40)];
            if (!host?.firstChild) return null;
            const offset = Math.min(Math.round((x - 126) / 10), host.textContent?.length ?? 0);
            const range = document.createRange();
            range.setStart(host.firstChild, offset);
            return range;
        },
    });
    const select = (
        target: Element,
        from: ReturnType<typeof pointer>,
        to: ReturnType<typeof pointer>,
    ) => {
        fireEvent.pointerDown(target, from);
        fireEvent.pointerMove(target, to);
        fireEvent.pointerUp(target, to);
    };
    return {pane, page, hosts, onChange, select};
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'caretRangeFromPoint');
    window.getSelection()?.removeAllRanges();
});

describe('dragging text across the list', () => {
    it('extends the WebKit selection within and across items while the mouse is down', () => {
        vi.useFakeTimers();
        const {hosts, onChange} = setup();
        const start = pointer(136, 115);
        expect(fireEvent.pointerDown(hosts[0], start)).toBe(true);
        expect(fireEvent.mouseDown(hosts[0], {...start, detail: 1})).toBe(false);
        expect(document.activeElement).toBe(hosts[0]);
        const selection = window.getSelection();
        expect(selection?.anchorOffset).toBe(1);

        fireEvent.pointerMove(hosts[0], pointer(166, 115));
        act(() => vi.advanceTimersByTime(20));
        expect(selection?.toString()).toBe('lph');

        fireEvent.pointerMove(hosts[0], pointer(146, 155));
        act(() => vi.advanceTimersByTime(20));
        expect(selection?.focusNode).toBe(hosts[1].firstChild);
        fireEvent.pointerMove(hosts[0], pointer(156, 155));
        act(() => vi.advanceTimersByTime(100));
        expect(selection?.anchorNode).toBe(hosts[0].firstChild);
        expect(selection?.anchorOffset).toBe(1);
        expect(selection?.focusNode).toBe(hosts[1].firstChild);
        expect(selection?.focusOffset).toBe(3);
        expect(onChange).not.toHaveBeenCalled();
    });

    it('leaves a WebKit double-click to native word selection', () => {
        const {hosts} = setup();
        const start = pointer(136, 115);
        expect(fireEvent.pointerDown(hosts[0], start)).toBe(true);
        expect(fireEvent.mouseDown(hosts[0], {...start, detail: 2})).toBe(true);
        window.getSelection()?.selectAllChildren(hosts[0]);
        fireEvent.pointerUp(hosts[0], start);
        expect(window.getSelection()?.toString()).toBe('Alpha');
    });

    it.each([
        ['text', '.content', 126, 115],
        ['marker', '.list-marker', 112, 115],
        ['gutter', '.handle-slot_left', 95, 115],
        ['gap', '.blocks', 110, 132],
    ] as const)('selects from the %s to partway through an item', (_from, selector, x, y) => {
        const {page, hosts, onChange, select} = setup();
        const target = page.querySelector(selector);
        assert(target);
        hosts[0].focus();
        select(target, pointer(x, y), pointer(146, 195));
        const selection = window.getSelection();
        expect(selection?.anchorNode).toBe(hosts[0].firstChild);
        expect(selection?.anchorOffset).toBe(0);
        expect(selection?.focusNode).toBe(hosts[2].firstChild);
        expect(selection?.focusOffset).toBe(2);
        expect(page.querySelector('.selected')).toBeNull();
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.keyDown(hosts[0], {key: 'X'});
        expect(onChange).toHaveBeenLastCalledWith('- Xmma');
    });

    it.each(['page', 'pane'])(
        'drags up from below the list in the %s without adding a line',
        (from) => {
            const {pane, page, hosts, onChange, select} = setup();
            const target = from === 'page' ? page : pane;
            select(target, pointer(110, 255), pointer(146, 115));
            fireEvent.click(target, {clientX: 110, clientY: 255});
            const selection = window.getSelection();
            expect(selection?.anchorNode).toBe(hosts[2].firstChild);
            expect(selection?.anchorOffset).toBe(5);
            expect(selection?.focusNode).toBe(hosts[0].firstChild);
            expect(selection?.focusOffset).toBe(2);
            expect(onChange).not.toHaveBeenCalled();
            expect(screen.getAllByRole('textbox')).toHaveLength(3);
        },
    );

    it('keeps the original anchor when reversing and uses the position on release', () => {
        vi.useFakeTimers();
        const {hosts, onChange} = setup();
        const middle = hosts[1];
        middle.focus();
        fireEvent.pointerDown(middle, pointer(146, 155));
        fireEvent.pointerMove(middle, pointer(136, 115));
        act(() => vi.advanceTimersByTime(20));
        const selection = window.getSelection();
        expect(selection?.focusNode).toBe(hosts[0].firstChild);
        fireEvent.pointerMove(middle, pointer(136, 195));
        fireEvent.pointerUp(middle, pointer(156, 195));
        act(() => vi.advanceTimersByTime(20));
        expect(selection?.anchorNode).toBe(middle.firstChild);
        expect(selection?.anchorOffset).toBe(2);
        expect(selection?.focusNode).toBe(hosts[2].firstChild);
        expect(selection?.focusOffset).toBe(3);
        fireEvent.keyDown(middle, {key: 'Backspace'});
        expect(onChange).toHaveBeenLastCalledWith('- Alpha\n- Bema');
    });

    it('tracks a stationary pointer as the pane scrolls and stops on cancellation', () => {
        vi.useFakeTimers();
        const {pane, hosts, page} = setup('1. Alpha\n2. Beta\n3. Gamma');
        const marker = page.querySelector('.number-marker');
        assert(marker);
        fireEvent.pointerDown(marker, pointer(112, 115));
        fireEvent.pointerMove(marker, pointer(146, 155));
        act(() => vi.advanceTimersByTime(20));
        expect(window.getSelection()?.focusNode).toBe(hosts[1].firstChild);
        pane.scrollTop = 40;
        fireEvent.scroll(pane);
        act(() => vi.advanceTimersByTime(20));
        expect(window.getSelection()?.focusNode).toBe(hosts[2].firstChild);
        fireEvent.pointerMove(marker, pointer(146, 295));
        fireEvent.pointerCancel(marker, pointer(146, 295));
        pane.scrollTop = 0;
        fireEvent.scroll(pane);
        act(() => vi.advanceTimersByTime(40));
        expect(pane.scrollTop).toBe(0);
        expect(window.getSelection()?.focusNode).toBe(hosts[2].firstChild);
    });

    it('leaves the checkbox, drag handle and touch gestures alone', () => {
        const {page, hosts, onChange} = setup('- [ ] Alpha\n- Beta');
        const handle = page.querySelector('.drag-btn');
        assert(handle);
        hosts[0].focus();
        setCaret(hosts[0], 2);
        for (const target of [handle, screen.getByRole('checkbox')]) {
            expect(fireEvent.pointerDown(target, pointer(112, 115))).toBe(true);
            fireEvent.pointerMove(target, pointer(146, 155));
            fireEvent.pointerUp(target, pointer(146, 155));
        }
        fireEvent.pointerDown(hosts[0], {...pointer(146, 115), pointerType: 'touch'});
        fireEvent.pointerMove(hosts[0], {...pointer(146, 155), pointerType: 'touch'});
        fireEvent.pointerUp(hosts[0], {...pointer(146, 155), pointerType: 'touch'});
        expect(window.getSelection()?.isCollapsed).toBe(true);
        expect(window.getSelection()?.anchorOffset).toBe(2);
        expect(onChange).not.toHaveBeenCalled();
    });
});
