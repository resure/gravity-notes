import {createRef} from 'react';

import {EditorSelection} from '@codemirror/state';
import {EditorView} from '@codemirror/view';
import {fireEvent, render} from '@testing-library/react';
import {act} from 'react-dom/test-utils';
import {describe, expect, it, vi} from 'vitest';

import SourceEditor from './SourceEditor';
import type {SourceHandle} from './SourceSurface';

function mount(value: string) {
    const ref = createRef<SourceHandle>();
    const onChange = vi.fn();
    render(<SourceEditor ref={ref} readValue={() => value} onChange={onChange} />);
    const content = document.querySelector<HTMLElement>('.cm-content')!;
    return {ref, onChange, content};
}

describe('SourceEditor', () => {
    it('shows the note and labels the surface', () => {
        const {content} = mount('# Title\n\nbody');
        expect(content).toHaveAttribute('aria-label', 'Markdown source');
        expect(content.textContent).toContain('# Title');
    });

    it('reports an empty first line only with the caret alone at its start', () => {
        const {ref} = mount('\nsecond');
        act(() => {
            ref.current!.focus();
            ref.current!.moveCursor('start');
        });
        expect(ref.current!.atEmptyFirstLine()).toBe(true);
        act(() => ref.current!.moveCursor('end'));
        expect(ref.current!.atEmptyFirstLine()).toBe(false);
    });

    it('leaves the app its chords, and keeps the editing ones', () => {
        const {ref, content} = mount('one\ntwo');
        act(() => ref.current!.focus());
        const help = createEventFor(content, {key: '/', metaKey: true});
        expect(help.defaultPrevented).toBe(false);
        const moveLine = createEventFor(content, {key: 'ArrowDown', altKey: true});
        expect(moveLine.defaultPrevented).toBe(true);
    });
});

describe('SourceEditor — backtick over a selection', () => {
    /** Feed typed text through CodeMirror's input handlers, as a keystroke would. */
    function type(view: EditorView, text: string) {
        const {from, to} = view.state.selection.main;
        return view.state
            .facet(EditorView.inputHandler)
            .some((handler) => handler(view, from, to, text, () => view.state.update({})));
    }

    it('wraps the selection in inline code and keeps it selected', () => {
        const {content, onChange} = mount('say hello world');
        const view = EditorView.findFromDOM(content)!;
        act(() => view.dispatch({selection: {anchor: 4, head: 9}}));
        let handled = false;
        act(() => {
            handled = type(view, '`');
        });
        expect(handled).toBe(true);
        expect(onChange).toHaveBeenLastCalledWith('say `hello` world');
        const {from, to} = view.state.selection.main;
        expect(view.state.sliceDoc(from, to)).toBe('hello');
    });

    it.each([
        ['a ` b', '``a ` b``'],
        ['`a', '`` `a ``'],
    ])('sizes and pads the delimiter around %s', (text, expected) => {
        const {content, onChange} = mount(text);
        const view = EditorView.findFromDOM(content)!;
        act(() => view.dispatch({selection: {anchor: 0, head: text.length}}));
        act(() => {
            type(view, '`');
        });
        expect(onChange).toHaveBeenLastCalledWith(expected);
        const {from, to} = view.state.selection.main;
        expect(view.state.sliceDoc(from, to)).toBe(text);
    });

    it.each([
        ['`one`two', 5, 8, '`onetwo`', 'two'],
        ['one`two`', 3, 0, '`onetwo`', 'one'],
        ['`one`two`three`', 5, 8, '`onetwothree`', 'two'],
        ['`` a` ``b', 8, 9, '``a`b``', 'b'],
        ['one\ntwo', 0, 7, '`one`\n`two`', 'one`\n`two'],
    ] as const)(
        'wraps %s without joining delimiter runs',
        (value, anchor, head, expected, selected) => {
            const {content, onChange} = mount(value);
            const view = EditorView.findFromDOM(content)!;
            act(() => view.dispatch({selection: {anchor, head}}));
            act(() => {
                type(view, '`');
            });
            expect(onChange).toHaveBeenLastCalledWith(expected);
            const range = view.state.selection.main;
            expect(view.state.sliceDoc(range.from, range.to)).toBe(selected);
            expect(range.anchor < range.head).toBe(anchor < head);
        },
    );

    it('joins two ranges flanking the same code span once', () => {
        const {content, onChange} = mount('a`b`c');
        const view = EditorView.findFromDOM(content)!;
        act(() =>
            view.dispatch({
                selection: EditorSelection.create([
                    EditorSelection.range(0, 1),
                    EditorSelection.range(4, 5),
                ]),
            }),
        );
        act(() => {
            type(view, '`');
        });
        expect(onChange).toHaveBeenLastCalledWith('`abc`');
        expect(
            view.state.selection.ranges.map(({from, to}) => view.state.sliceDoc(from, to)),
        ).toEqual(['a', 'c']);
    });

    it('types a backtick at an empty cursor beside a wrapped selection', () => {
        const {content, onChange} = mount('one two');
        const view = EditorView.findFromDOM(content)!;
        act(() =>
            view.dispatch({
                selection: EditorSelection.create([
                    EditorSelection.range(0, 3),
                    EditorSelection.cursor(7),
                ]),
            }),
        );
        act(() => {
            type(view, '`');
        });
        expect(onChange).toHaveBeenLastCalledWith('`one` two`');
        expect(view.state.selection.ranges.map(({from, to}) => [from, to])).toEqual([
            [1, 4],
            [10, 10],
        ]);
    });

    it('leaves a bare backtick to type as usual', () => {
        const {content} = mount('say hello world');
        const view = EditorView.findFromDOM(content)!;
        act(() => view.dispatch({selection: {anchor: 4}}));
        expect(type(view, '`')).toBe(false);
    });
});

describe('SourceEditor — plain text', () => {
    it('keeps Markdown punctuation literal and does not continue lists', () => {
        const ref = createRef<SourceHandle>();
        const onChange = vi.fn();
        render(
            <SourceEditor
                ref={ref}
                plainText
                readValue={() => '# Title\n[[Target]]\n- item'}
                onChange={onChange}
            />,
        );
        const content = document.querySelector<HTMLElement>('.cm-content')!;
        expect(content).toHaveAttribute('aria-label', 'Plain text');
        expect(content.querySelector('.cm-wiki-link')).toBeNull();
        act(() => {
            ref.current!.focus();
            ref.current!.moveCursor('end');
        });
        createEventFor(content, {key: 'Enter'});
        expect(onChange).toHaveBeenLastCalledWith('# Title\n[[Target]]\n- item\n');
    });

    it('preserves BOM, mixed line endings and trailing blank lines across edits', () => {
        const onChange = vi.fn();
        render(
            <SourceEditor
                plainText
                readValue={() => '\uFEFFone\r\ntwo\nthree\r\n\r\n'}
                onChange={onChange}
            />,
        );
        const view = EditorView.findFromDOM(document.querySelector('.cm-content')!)!;
        act(() => {
            view.dispatch({
                changes: [
                    {from: 1, to: 4, insert: 'ONE'},
                    {from: 9, to: 14, insert: 'THREE'},
                ],
            });
        });
        expect(onChange).toHaveBeenLastCalledWith('\uFEFFONE\r\ntwo\nTHREE\r\n\r\n');
        act(() => view.dispatch({changes: {from: view.state.doc.length, insert: 'tail\n'}}));
        expect(onChange).toHaveBeenLastCalledWith('\uFEFFONE\r\ntwo\nTHREE\r\n\r\ntail\r\n');
    });
});

function createEventFor(target: HTMLElement, init: KeyboardEventInit) {
    const event = new KeyboardEvent('keydown', {bubbles: true, cancelable: true, ...init});
    act(() => {
        fireEvent(target, event);
    });
    return event;
}

describe('SourceEditor — review regressions', () => {
    it('starts from the buffer as it is when it mounts, not when its element was created', () => {
        let buffer = 'typed before';
        const element = <SourceEditor readValue={() => buffer} onChange={vi.fn()} />;
        buffer = 'typed before and after';
        render(element);
        expect(document.querySelector('.cm-content')!.textContent).toBe('typed before and after');
    });

    it('does not offer the title a Backspace that deleted a selection', async () => {
        const {ref, content} = mount('first\nsecond');
        await act(async () => {
            ref.current!.focus();
            const range = document.createRange();
            range.selectNodeContents(content);
            window.getSelection()!.removeAllRanges();
            window.getSelection()!.addRange(range);
            document.dispatchEvent(new Event('selectionchange'));
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        let atEmpty: boolean | null = null;
        content.parentElement!.parentElement!.addEventListener('keydown', () => {
            atEmpty = ref.current!.atEmptyFirstLine();
        });
        createEventFor(content, {key: 'Backspace'});
        expect(content.textContent).toBe('');
        expect(atEmpty).toBe(false);
    });

    it('follows the spelling setting while it is open', async () => {
        const ref = createRef<SourceHandle>();
        const {container} = render(
            <div spellCheck={false}>
                <SourceEditor ref={ref} readValue={() => 'text'} onChange={vi.fn()} />
            </div>,
        );
        const content = () => document.querySelector('.cm-content')!;
        expect(content()).toHaveAttribute('spellcheck', 'false');
        await act(async () => {
            container.firstElementChild!.setAttribute('spellcheck', 'true');
            await Promise.resolve();
        });
        expect(content()).toHaveAttribute('spellcheck', 'true');
    });
});
