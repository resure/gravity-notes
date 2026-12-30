import {createRef} from 'react';

import {fireEvent, render, screen} from '@testing-library/react';
import {assert, describe, expect, it, vi} from 'vitest';

import Editor from './Editor';
import {setCaret, textOffsetOf} from './caret';

function extend(key: 'ArrowUp' | 'ArrowDown') {
    const target = document.activeElement ?? document.body;
    expect(fireEvent.keyDown(target, {key, metaKey: true, shiftKey: true})).toBe(false);
}

function expectFocus(block: HTMLElement, offset: number) {
    const selection = window.getSelection();
    assert(selection?.focusNode);
    expect(block.contains(selection.focusNode)).toBe(true);
    expect(textOffsetOf(block, selection.focusNode, selection.focusOffset)).toBe(offset);
}

describe('⌘⇧↑ and ⌘⇧↓ in the note body', () => {
    it('keeps the original anchor when reversing across list items and replaces only the selection', () => {
        const onChange = vi.fn();
        render(<Editor value={'- first\n- middle\n- last'} onChange={onChange} />);
        const [first, middle, last] = document.querySelectorAll<HTMLElement>('.content');
        middle.focus();
        setCaret(middle, 3);
        const selection = window.getSelection();
        assert(selection);

        extend('ArrowUp');
        expect(selection.anchorNode).toBe(middle.firstChild);
        expect(selection.anchorOffset).toBe(3);
        expectFocus(first, 0);

        extend('ArrowDown');
        expect(selection.anchorNode).toBe(middle.firstChild);
        expect(selection.anchorOffset).toBe(3);
        expectFocus(last, 4);
        expect(onChange).not.toHaveBeenCalled();

        fireEvent.keyDown(document.activeElement ?? document.body, {key: 'X'});
        expect(onChange).toHaveBeenLastCalledWith('- first\n- midX');
    });

    it('extends within a single block', () => {
        render(<Editor value="- middle" onChange={vi.fn()} />);
        const only = screen.getByRole('textbox');
        only.focus();
        setCaret(only, 3);
        extend('ArrowDown');
        expect(window.getSelection()?.toString()).toBe('dle');
        extend('ArrowUp');
        expect(window.getSelection()?.toString()).toBe('mid');
    });

    it('keeps the first selected line in view when a tall image comes before it', () => {
        const paneRef = createRef<HTMLDivElement>();
        render(
            <div ref={paneRef}>
                <Editor
                    value={'![](Attachments/photo.png)\n\n- first\n- last'}
                    scrollContainerRef={paneRef}
                    onChange={vi.fn()}
                />
            </div>,
        );
        const pane = paneRef.current;
        assert(pane);
        const first = screen.getByText('first');
        const last = screen.getByText('last');
        Object.defineProperty(pane, 'clientHeight', {value: 400});
        pane.scrollTop = 1400;
        first.getBoundingClientRect = () => new DOMRect(10, 1000 - pane.scrollTop, 500, 24);
        last.focus();
        setCaret(last, 2);
        extend('ArrowUp');
        expectFocus(first, 0);
        expect(first.getBoundingClientRect().top).toBeGreaterThan(40);
        expect(first.getBoundingClientRect().bottom).toBeLessThan(pane.clientHeight);
    });

    it('leaves no empty Markdown marks when replacing a formatted list', () => {
        const onChange = vi.fn();
        render(<Editor value={'- **first**\n- middle\n- **last**'} onChange={onChange} />);
        const first = screen.getByText('first').closest<HTMLElement>('.content');
        assert(first);
        first.focus();
        setCaret(first, 0);
        extend('ArrowDown');
        fireEvent.keyDown(first, {key: 'X'});
        expect(onChange).toHaveBeenLastCalledWith('- X');
    });

    it('keeps the text anchor when WebKit gives focus to a leading table cell', () => {
        const selected = '| A | B |\n| --- | --- |\n| C | D |\n\n- first';
        render(<Editor value={`${selected}\n- last`} onChange={vi.fn()} />);
        const first = screen.getByText('first');
        const last = screen.getByText('last');
        const cell = screen.getByRole('textbox', {name: 'Table row 1, column 1'});
        first.focus();
        setCaret(first, 2);
        extend('ArrowUp');
        expectFocus(cell, 0);

        const data = {setData: vi.fn()};
        fireEvent.copy(cell, {clipboardData: data});
        expect(data.setData).toHaveBeenCalledWith('text/plain', selected);
        fireEvent.keyDown(cell, {key: 'ArrowDown', metaKey: true, shiftKey: true});
        expect(window.getSelection()?.anchorNode).toBe(first.firstChild);
        expect(window.getSelection()?.anchorOffset).toBe(2);
        expectFocus(last, 4);
    });

    it('stops at a collapsed summary and keeps the unshifted jump to the start', () => {
        const value = 'intro\n\n<details>\n<summary>Last</summary>\n\nhidden\n\n</details>';
        render(<Editor value={value} onChange={vi.fn()} />);
        const [intro, summary] = document.querySelectorAll<HTMLElement>('.content');
        intro.focus();
        setCaret(intro, 2);

        extend('ArrowDown');
        expectFocus(summary, 4);

        fireEvent.keyDown(document.activeElement ?? document.body, {key: 'ArrowUp', metaKey: true});
        expect(document.activeElement).toBe(intro);
        expect(window.getSelection()?.isCollapsed).toBe(true);
        expectFocus(intro, 0);
    });
});
