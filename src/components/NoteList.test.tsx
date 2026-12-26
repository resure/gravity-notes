import {createRef} from 'react';

import {act, fireEvent, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {loadEmojis, loadIconCatalog} from '../icons';
import type {NoteMeta} from '../storage/types';
import {renderWithProviders} from '../test/render';

import {
    NoteList,
    type NoteListHandle,
    type NoteListProps,
    formatNoteDate,
    noteRowRenders,
} from './NoteList';

const NOTES: NoteMeta[] = [
    {id: 'Alpha.md', title: 'Alpha', updatedAt: 3},
    {id: 'Beta.md', title: 'Beta', updatedAt: 2},
];

function setup(overrides: Partial<NoteListProps> = {}) {
    const props = {
        notes: NOTES,
        selectedId: 'Alpha.md',
        query: '',
        scopeLabel: null,
        showCrumbs: false,
        searchInputRef: createRef<HTMLInputElement>(),
        onBrowse: vi.fn(),
        onCommit: vi.fn(),
        onEscapeList: vi.fn(),
        onCreate: vi.fn(),
        onRequestMove: vi.fn(),
        onDuplicate: vi.fn(),
        onRename: vi.fn(),
        onDelete: vi.fn(),
        sortMode: 'updated',
        onSortChange: vi.fn(),
        pinnedIds: [],
        onTogglePin: vi.fn(),
        icons: {},
        onSetIcon: vi.fn(),
        showIcons: false,
        railOpen: false,
        onToggleRail: vi.fn(),
        onFocusRail: vi.fn(),
        ...overrides,
    };
    const ref = createRef<NoteListHandle>();
    renderWithProviders(<NoteList ref={ref} {...(props as unknown as NoteListProps)} />);
    return {props, ref};
}

describe('NoteList — file types', () => {
    it('distinguishes real text files from Markdown notes with the same displayed title', () => {
        setup({
            notes: [
                {id: 'hello.txt', title: 'hello.txt'},
                {id: 'hello.txt.md', title: 'hello.txt'},
                {id: 'scratchpad', title: 'scratchpad'},
            ],
            selectedId: 'hello.txt',
        });
        const matchingRows = screen.getAllByRole('option', {name: /hello\.txt/});
        expect(matchingRows).toHaveLength(2);
        expect(within(matchingRows[0]).getByText('TXT')).toHaveAttribute('title', 'hello.txt');
        expect(within(matchingRows[1]).queryByText('TXT')).not.toBeInTheDocument();
        const extensionless = screen.getByRole('option', {name: /scratchpad/});
        expect(within(extensionless).getByText('TEXT')).toHaveAttribute('title', 'scratchpad');
    });
});

describe('NoteList — other files', () => {
    it('shows full filenames separately and never opens them as notes', async () => {
        const user = userEvent.setup();
        const onReveal = vi.fn();
        const {props} = setup({
            files: [
                {id: 'Work/report.pdf', name: 'report.pdf'},
                {id: 'README', name: 'README'},
            ],
            onReveal,
        });
        const files = screen.getByRole('list', {name: 'Other files'});
        expect(within(files).getAllByRole('listitem')).toHaveLength(2);
        expect(screen.getAllByRole('option')).toHaveLength(2);
        expect(screen.getByText('2 notes · 2 files')).toBeInTheDocument();
        await user.click(within(files).getByText('report.pdf'));
        expect(props.onBrowse).not.toHaveBeenCalled();
        expect(props.onCommit).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', {name: 'Reveal report.pdf in Finder'}));
        expect(onReveal).toHaveBeenCalledWith('Work/report.pdf');
        expect(props.onDelete).not.toHaveBeenCalled();
    });

    it('shows files in a folder with no notes instead of the empty-state message', () => {
        setup({notes: [], files: [{id: 'README', name: 'README'}]});
        expect(screen.getByText('README')).toBeInTheDocument();
        expect(screen.queryByText('No notes yet')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', {name: /Reveal .* in Finder/})).not.toBeInTheDocument();
    });
});

describe('formatNoteDate', () => {
    // Freeze "now" so the today-vs-other-day branch can't flip if a test crosses midnight.
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 5, 21, 14, 0, 0)); // 21 Jun 2026
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows 24-hour time for today', () => {
        const today = new Date();
        today.setHours(14, 32, 0, 0);
        expect(formatNoteDate(today.getTime())).toBe('14:32');
    });

    it('zero-pads the morning hours', () => {
        const today = new Date();
        today.setHours(9, 5, 0, 0);
        expect(formatNoteDate(today.getTime())).toBe('09:05');
    });

    it('shows DD.MM.YY for any other day', () => {
        const past = new Date(2024, 0, 5, 9, 0, 0); // 5 Jan 2024
        expect(formatNoteDate(past.getTime())).toBe('05.01.24');
    });

    it('returns an empty string when there is no timestamp', () => {
        expect(formatNoteDate(undefined)).toBe('');
    });
});

describe('NoteList — list & a11y', () => {
    it('renders notes as a listbox of options', () => {
        setup();
        expect(screen.getByRole('listbox', {name: 'Notes'})).toBeInTheDocument();
        expect(screen.getAllByRole('option')).toHaveLength(2);
    });

    it('marks the selected option and makes it the roving-tabindex target', () => {
        setup({selectedId: 'Beta.md'});
        const selected = screen.getByRole('option', {name: /Beta/});
        const other = screen.getByRole('option', {name: /Alpha/});
        expect(selected).toHaveAttribute('aria-selected', 'true');
        expect(selected).toHaveAttribute('tabindex', '0');
        expect(other).toHaveAttribute('aria-selected', 'false');
        expect(other).toHaveAttribute('tabindex', '-1');
    });

    it('browses a note on single click', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        await user.click(screen.getByText('Beta'));
        expect(props.onBrowse).toHaveBeenCalledWith('Beta.md');
    });

    it('browses the neighbor on ArrowDown', async () => {
        const user = userEvent.setup();
        const {props} = setup({selectedId: 'Alpha.md'});
        screen.getByRole('option', {name: /Alpha/}).focus();
        await user.keyboard('{ArrowDown}');
        expect(props.onBrowse).toHaveBeenCalledWith('Beta.md');
    });

    it('browses the next note on j (vim-style)', async () => {
        const user = userEvent.setup();
        const {props} = setup({selectedId: 'Alpha.md'});
        screen.getByRole('option', {name: /Alpha/}).focus();
        await user.keyboard('j');
        expect(props.onBrowse).toHaveBeenCalledWith('Beta.md');
    });

    it('browses the previous note on k (vim-style)', async () => {
        const user = userEvent.setup();
        const {props} = setup({selectedId: 'Beta.md'});
        screen.getByRole('option', {name: /Beta/}).focus();
        await user.keyboard('k');
        expect(props.onBrowse).toHaveBeenCalledWith('Alpha.md');
    });

    it('ignores j with a modifier so ⌘⇧J bubbles to the global handler', async () => {
        const user = userEvent.setup();
        const {props} = setup({selectedId: 'Alpha.md'});
        screen.getByRole('option', {name: /Alpha/}).focus();
        await user.keyboard('{Meta>}j{/Meta}');
        expect(props.onBrowse).not.toHaveBeenCalled();
    });

    it('commits the focused note on Enter', async () => {
        const user = userEvent.setup();
        const {props} = setup({selectedId: 'Alpha.md'});
        screen.getByRole('option', {name: /Alpha/}).focus();
        await user.keyboard('{Enter}');
        expect(props.onCommit).toHaveBeenCalledWith('Alpha.md');
    });

    it('escapes the list on Escape over a row', async () => {
        const user = userEvent.setup();
        const {props} = setup({selectedId: 'Alpha.md'});
        screen.getByRole('option', {name: /Alpha/}).focus();
        await user.keyboard('{Escape}');
        expect(props.onEscapeList).toHaveBeenCalledTimes(1);
    });

    it('shows the All-Notes empty state when there are no notes', () => {
        setup({notes: [], scopeLabel: null});
        expect(screen.getByText(/No notes yet/)).toBeInTheDocument();
    });

    it('names the folder in the empty state of an empty selected folder', () => {
        setup({notes: [], scopeLabel: 'Work'});
        expect(screen.getByText(/No notes in/)).toBeInTheDocument();
        expect(screen.getByText(/Work/)).toBeInTheDocument();
    });

    it('shows a body preview snippet and a formatted date', () => {
        const when = new Date(2020, 0, 15).getTime(); // 15 Jan 2020 → renders as 15.01.20
        setup({notes: [{id: 'A.md', title: 'A', updatedAt: when, preview: 'Grocery list'}]});
        expect(screen.getByText('Grocery list')).toBeInTheDocument();
        expect(screen.getByText('15.01.20')).toBeInTheDocument();
    });
});

describe('NoteList — focus handle', () => {
    it('focusSelected() moves DOM focus to the selected row', () => {
        const {ref} = setup({selectedId: 'Beta.md'});
        ref.current?.focusSelected();
        expect(screen.getByRole('option', {name: /Beta/})).toHaveFocus();
    });

    it('focusSelected() falls back to the search box when the list is empty', () => {
        // The top bar owns the real search input; here we just assert the handle reaches for it.
        const focus = vi.fn();
        const {ref} = setup({
            notes: [],
            selectedId: null,
            searchInputRef: {current: {focus} as unknown as HTMLInputElement},
        });
        ref.current?.focusSelected();
        expect(focus).toHaveBeenCalledTimes(1);
    });
});

describe('NoteList — inline rename', () => {
    // Double-click no longer renames; the context-menu "Rename" item is the mouse path.
    async function openRename(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
        const row = screen.getByRole('option', {name});
        await user.click(within(row).getByRole('button', {name: 'Note actions'}));
        await user.click(await screen.findByRole('menuitem', {name: /Rename/}));
    }

    it('renames via the startRename handle and commits on Enter', async () => {
        const user = userEvent.setup();
        const {ref, props} = setup({selectedId: 'Alpha.md'});
        act(() => {
            ref.current?.startRename('Alpha.md');
        });
        const input = screen.getByDisplayValue('Alpha');
        await user.clear(input);
        await user.type(input, 'Renamed{Enter}');
        expect(props.onRename).toHaveBeenCalledWith('Alpha.md', 'Renamed');
        expect(props.onRename).toHaveBeenCalledTimes(1);
    });

    it('renames from the context menu and commits on blur', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        await openRename(user, /Beta/);
        const input = screen.getByDisplayValue('Beta');
        await user.clear(input);
        await user.type(input, 'Beta 2');
        await user.tab();
        expect(props.onRename).toHaveBeenCalledWith('Beta.md', 'Beta 2');
        expect(props.onRename).toHaveBeenCalledTimes(1);
    });

    it('cancels a rename on Escape', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        await openRename(user, /Beta/);
        const input = screen.getByDisplayValue('Beta');
        await user.clear(input);
        await user.type(input, 'Nope{Escape}');
        expect(props.onRename).not.toHaveBeenCalled();
        expect(screen.getByText('Beta')).toBeInTheDocument();
    });

    it('restores focus to the row after cancelling a rename', async () => {
        const user = userEvent.setup();
        const {ref} = setup({selectedId: 'Alpha.md'});
        act(() => {
            ref.current?.startRename('Alpha.md');
        });
        await user.type(screen.getByDisplayValue('Alpha'), '{Escape}');
        expect(screen.getByRole('option', {name: /Alpha/})).toHaveFocus();
    });

    it('is a no-op when the title is unchanged', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        await openRename(user, /Beta/);
        await user.type(screen.getByDisplayValue('Beta'), '{Enter}');
        expect(props.onRename).not.toHaveBeenCalled();
    });

    it('is a no-op when the title is emptied', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        await openRename(user, /Beta/);
        const input = screen.getByDisplayValue('Beta');
        await user.clear(input);
        await user.type(input, '{Enter}');
        expect(props.onRename).not.toHaveBeenCalled();
    });

    it('does not start a rename on double-click', async () => {
        const user = userEvent.setup();
        setup();
        await user.dblClick(screen.getByText('Beta'));
        expect(screen.queryByDisplayValue('Beta')).toBeNull();
    });
});

describe('NoteList — delete', () => {
    it('shows the Delete chord beside the danger item', async () => {
        const user = userEvent.setup();
        setup();
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Note actions'}));
        const item = await screen.findByRole('menuitem', {name: /Delete/});
        expect(item.querySelector('.gn-menu-hint')?.textContent).toMatch(/⌫/);
    });

    it('deletes a note after confirming', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Note actions'}));
        await user.click(await screen.findByRole('menuitem', {name: /Delete/}));
        await user.click(screen.getByRole('button', {name: 'Move to Trash'}));
        expect(props.onDelete).toHaveBeenCalledWith('Beta.md');
    });

    it('deletes on Enter in the confirmation dialog', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Note actions'}));
        await user.click(await screen.findByRole('menuitem', {name: /Delete/}));
        const dialog = await screen.findByRole('dialog');
        // Wait until the dialog has grabbed focus, else Enter races its focus trap.
        await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
        await user.keyboard('{Enter}');
        expect(props.onDelete).toHaveBeenCalledWith('Beta.md');
    });
});

describe('NoteList — search display', () => {
    it('highlights the matched substring in titles', () => {
        setup({query: 'lph'});
        const mark = document.querySelector('mark');
        expect(mark?.textContent).toBe('lph');
    });

    it('highlights every query term in the title (multi-term)', () => {
        setup({notes: [{id: 'G.md', title: 'Gamma beta', updatedAt: 1}], query: 'gamma beta'});
        const marks = [...document.querySelectorAll('mark')].map((m) => m.textContent);
        expect(marks).toEqual(expect.arrayContaining(['Gamma', 'beta']));
    });

    it('highlights the longer term when one query term is a prefix of another', () => {
        // "java" is a prefix of "javascript"; longest-first ordering marks the whole word.
        setup({
            notes: [{id: 'J.md', title: 'I love javascript', updatedAt: 1}],
            query: 'java javascript',
        });
        const mark = [...document.querySelectorAll('mark')].find(
            (m) => m.textContent === 'javascript',
        );
        expect(mark).toBeTruthy();
    });

    it('shows a body snippet in place of the preview, with the term highlighted', () => {
        setup({
            notes: [{id: 'A.md', title: 'A', updatedAt: 1, preview: 'head of note'}],
            query: 'needle',
            snippetById: new Map([['A.md', '…around the needle here…']]),
        });
        // The full-text snippet replaces the standard head-of-note preview.
        expect(screen.queryByText(/head of note/)).toBeNull();
        expect(screen.getByText(/around the/)).toBeInTheDocument();
        const mark = [...document.querySelectorAll('mark')].find((m) => m.textContent === 'needle');
        expect(mark).toBeTruthy();
    });

    it('shows a folder-path crumb on a nested note in search mode', () => {
        setup({
            showCrumbs: true,
            notes: [{id: 'Work/Sub/Plan.md', title: 'Plan', updatedAt: 1}],
        });
        expect(screen.getByText('Work / Sub')).toBeInTheDocument();
    });

    it('gives a row with a folder line the taller fixed height', () => {
        setup({
            showCrumbs: true,
            notes: [
                {id: 'Top.md', title: 'Top', updatedAt: 2},
                {id: 'Work/Plan.md', title: 'Plan', updatedAt: 1},
            ],
        });
        const height = (name: RegExp) =>
            (screen.getByRole('option', {name}).parentElement as HTMLElement).style.height;
        expect(height(/Top/)).toBe('48px');
        expect(height(/Plan/)).toBe('64px');
    });

    it('hints note creation when filtered to empty with a query', () => {
        setup({notes: [], query: 'zzz'});
        expect(screen.getByText(/create .zzz./i)).toBeInTheDocument();
    });
});

describe('NoteList — toolbar', () => {
    it('creates an untitled note from the New button', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        await user.click(screen.getByRole('button', {name: 'New'}));
        expect(props.onCreate).toHaveBeenCalledWith();
    });

    it('changes the sort mode via the sort control', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        await user.click(screen.getByRole('combobox', {name: 'Sort notes'}));
        await user.click(await screen.findByRole('option', {name: 'Title (A→Z)'}));
        expect(props.onSortChange).toHaveBeenCalledWith('title');
    });

    it('toggles the folder rail from the toolbar button', async () => {
        const user = userEvent.setup();
        const {props} = setup({railOpen: false});
        await user.click(screen.getByRole('button', {name: 'Folders'}));
        expect(props.onToggleRail).toHaveBeenCalledTimes(1);
    });

    it('reflects the rail state on the toggle via aria-pressed (the label stays "Folders")', () => {
        // Constant label + aria-pressed is the toggle-button pattern; Gravity's `selected` prop
        // renders both the aria state and the pressed look.
        setup({railOpen: true});
        expect(screen.getByRole('button', {name: 'Folders'})).toHaveAttribute(
            'aria-pressed',
            'true',
        );
    });

    it('reads unpressed while the rail is closed', () => {
        setup({railOpen: false});
        expect(screen.getByRole('button', {name: 'Folders'})).toHaveAttribute(
            'aria-pressed',
            'false',
        );
    });
});

describe('NoteList — rail focus handoff', () => {
    it('moves focus to the rail on ArrowLeft when the rail is open', async () => {
        const user = userEvent.setup();
        const {props} = setup({railOpen: true, selectedId: 'Alpha.md'});
        screen.getByRole('option', {name: /Alpha/}).focus();
        await user.keyboard('{ArrowLeft}');
        expect(props.onFocusRail).toHaveBeenCalledTimes(1);
    });

    it('ignores ArrowLeft when the rail is closed', async () => {
        const user = userEvent.setup();
        const {props} = setup({railOpen: false, selectedId: 'Alpha.md'});
        screen.getByRole('option', {name: /Alpha/}).focus();
        await user.keyboard('{ArrowLeft}');
        expect(props.onFocusRail).not.toHaveBeenCalled();
    });
});

describe('NoteList — pinning', () => {
    it('shows a pin icon on pinned notes only', () => {
        setup({pinnedIds: ['Alpha.md']});
        const alpha = screen.getByRole('option', {name: /Alpha/});
        const beta = screen.getByRole('option', {name: /Beta/});
        expect(alpha.querySelector('.note-list__pin')).toBeTruthy();
        expect(beta.querySelector('.note-list__pin')).toBeFalsy();
    });

    it('pins an unpinned note from the menu', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        const alpha = screen.getByRole('option', {name: /Alpha/});
        await user.click(within(alpha).getByRole('button', {name: 'Note actions'}));
        await user.click(await screen.findByRole('menuitem', {name: /Pin to top/}));
        expect(props.onTogglePin).toHaveBeenCalledWith('Alpha.md');
    });

    it('unpins a pinned note from the menu', async () => {
        const user = userEvent.setup();
        const {props} = setup({pinnedIds: ['Alpha.md']});
        const alpha = screen.getByRole('option', {name: /Alpha/});
        await user.click(within(alpha).getByRole('button', {name: 'Note actions'}));
        await user.click(await screen.findByRole('menuitem', {name: /Unpin/}));
        expect(props.onTogglePin).toHaveBeenCalledWith('Alpha.md');
    });
});

describe('NoteList — move picker', () => {
    it('requests a move via the row "Move to…" menu (the workspace owns the picker)', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Note actions'}));
        await user.click(await screen.findByRole('menuitem', {name: /Move to/}));
        expect(props.onRequestMove).toHaveBeenCalledWith('Beta.md');
    });
});

describe('NoteList — duplicate', () => {
    it('duplicates a note via the row menu', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Note actions'}));
        await user.click(await screen.findByRole('menuitem', {name: /Duplicate/}));
        expect(props.onDuplicate).toHaveBeenCalledWith('Beta.md');
    });
});

describe('NoteList — reveal in Finder', () => {
    it('reveals a note via the row menu when the backend supports it', async () => {
        const user = userEvent.setup();
        const onReveal = vi.fn();
        setup({onReveal});
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Note actions'}));
        await user.click(await screen.findByRole('menuitem', {name: /Reveal in Finder/}));
        expect(onReveal).toHaveBeenCalledWith('Beta.md');
    });

    it('omits the reveal item when the backend cannot (no onReveal)', async () => {
        const user = userEvent.setup();
        setup();
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Note actions'}));
        // The menu opened (Rename is present) but Reveal is not.
        expect(await screen.findByRole('menuitem', {name: /Rename/})).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', {name: /Reveal in Finder/})).not.toBeInTheDocument();
    });
});

describe('NoteList — open in new window (desktop)', () => {
    it('opens a note in a new window via the row menu', async () => {
        const user = userEvent.setup();
        const onOpenInNewWindow = vi.fn();
        setup({onOpenInNewWindow});
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Note actions'}));
        await user.click(await screen.findByRole('menuitem', {name: /Open in New Window/}));
        expect(onOpenInNewWindow).toHaveBeenCalledWith('Beta.md');
    });

    it('omits the item on targets without windows (no onOpenInNewWindow)', async () => {
        const user = userEvent.setup();
        setup();
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Note actions'}));
        expect(await screen.findByRole('menuitem', {name: /Rename/})).toBeInTheDocument();
        expect(
            screen.queryByRole('menuitem', {name: /Open in New Window/}),
        ).not.toBeInTheDocument();
    });

    it('⌘↵ on a focused row opens that note in a new window (no commit)', () => {
        const onOpenInNewWindow = vi.fn();
        const {props} = setup({onOpenInNewWindow});
        const beta = screen.getByRole('option', {name: /Beta/});
        beta.focus();
        fireEvent.keyDown(beta, {key: 'Enter', metaKey: true});
        expect(onOpenInNewWindow).toHaveBeenCalledWith('Beta.md');
        expect(props.onCommit).not.toHaveBeenCalled();
    });

    it('⌘⇧↵ (the global new-note chord) is left to bubble, not treated as open-in-window', () => {
        const onOpenInNewWindow = vi.fn();
        setup({onOpenInNewWindow});
        const beta = screen.getByRole('option', {name: /Beta/});
        beta.focus();
        fireEvent.keyDown(beta, {key: 'Enter', metaKey: true, shiftKey: true});
        expect(onOpenInNewWindow).not.toHaveBeenCalled();
    });

    it('⌘↵ stays inert without the callback (web build)', () => {
        const {props} = setup();
        const beta = screen.getByRole('option', {name: /Beta/});
        beta.focus();
        fireEvent.keyDown(beta, {key: 'Enter', metaKey: true});
        expect(props.onCommit).not.toHaveBeenCalled();
    });

    it('⌘-click on a row opens it in a new window, leaving this window’s selection alone', () => {
        const onOpenInNewWindow = vi.fn();
        const {props} = setup({onOpenInNewWindow});
        fireEvent.click(screen.getByRole('option', {name: /Beta/}), {metaKey: true});
        expect(onOpenInNewWindow).toHaveBeenCalledWith('Beta.md');
        expect(props.onBrowse).not.toHaveBeenCalled();
    });

    it('a plain click still browses even when the callback is present', () => {
        const onOpenInNewWindow = vi.fn();
        const {props} = setup({onOpenInNewWindow});
        fireEvent.click(screen.getByRole('option', {name: /Beta/}));
        expect(props.onBrowse).toHaveBeenCalledWith('Beta.md');
        expect(onOpenInNewWindow).not.toHaveBeenCalled();
    });

    it('⌘-click without the callback (web build) falls back to a normal browse', () => {
        const {props} = setup();
        fireEvent.click(screen.getByRole('option', {name: /Beta/}), {metaKey: true});
        expect(props.onBrowse).toHaveBeenCalledWith('Beta.md');
    });

    it('double-click on a row opens it in a new window', () => {
        const onOpenInNewWindow = vi.fn();
        setup({onOpenInNewWindow});
        fireEvent.doubleClick(screen.getByRole('option', {name: /Beta/}));
        expect(onOpenInNewWindow).toHaveBeenCalledWith('Beta.md');
    });

    it('double-click stays inert without the callback (web build)', () => {
        setup();
        // No throw, no crash — just nothing to open a window with.
        fireEvent.doubleClick(screen.getByRole('option', {name: /Beta/}));
    });
});

describe('NoteList — folder scope chip (rail closed)', () => {
    const scoped = {scopeLabel: 'Work', railOpen: false, onClearScope: vi.fn()};

    it('names the invisible folder scope and clears it via ×', async () => {
        const user = userEvent.setup();
        const onClearScope = vi.fn();
        setup({...scoped, onClearScope});
        expect(screen.getByText('Work')).toBeInTheDocument();
        await user.click(screen.getByRole('button', {name: 'Show all notes'}));
        expect(onClearScope).toHaveBeenCalledTimes(1);
    });

    it('clicking the chip opens the folder rail', async () => {
        const user = userEvent.setup();
        const {props} = setup({...scoped});
        await user.click(screen.getByText('Work'));
        expect(props.onToggleRail).toHaveBeenCalledTimes(1);
    });

    it('hides the chip when the rail already shows the scope', () => {
        setup({...scoped, railOpen: true});
        expect(screen.queryByText('Work')).not.toBeInTheDocument();
    });

    it('hides the chip while a search is live (the list is global then)', () => {
        setup({...scoped, query: 'find me'});
        expect(screen.queryByText('Work')).not.toBeInTheDocument();
    });

    it('renders no chip at All Notes (no scope)', () => {
        setup({...scoped, scopeLabel: null});
        expect(screen.queryByText('Work')).not.toBeInTheDocument();
    });
});

describe('NoteList — right-click context menu', () => {
    it('opens the row action menu on right-click and runs an action', async () => {
        const user = userEvent.setup();
        const {props} = setup();
        fireEvent.contextMenu(screen.getByRole('option', {name: /Alpha/}));
        await user.click(await screen.findByRole('menuitem', {name: /Move to/}));
        expect(props.onRequestMove).toHaveBeenCalledWith('Alpha.md');
    });

    it('right-click leaves the selection/preview untouched (the menu carries its own target)', async () => {
        const user = userEvent.setup();
        const {props} = setup({selectedId: 'Alpha.md'});
        fireEvent.contextMenu(screen.getByRole('option', {name: /Beta/}));
        expect(props.onBrowse).not.toHaveBeenCalled();
        // …and the menu still acts on the note that was right-clicked, not the selected one.
        await user.click(await screen.findByRole('menuitem', {name: /Duplicate/}));
        expect(props.onDuplicate).toHaveBeenCalledWith('Beta.md');
    });

    it('right-click on empty list space offers New and Reload, not the per-note actions', async () => {
        const user = userEvent.setup();
        const onReload = vi.fn();
        const {props} = setup({onReload});
        // The scroll viewport around the rows — the list's empty space.
        const viewport = screen.getByRole('listbox', {name: 'Notes'}).closest('.note-list__items');
        fireEvent.contextMenu(viewport as HTMLElement);
        await user.click(await screen.findByRole('menuitem', {name: /New/}));
        expect(props.onCreate).toHaveBeenCalledTimes(1);

        fireEvent.contextMenu(viewport as HTMLElement);
        expect(screen.queryByRole('menuitem', {name: /Rename/})).not.toBeInTheDocument();
        await user.click(await screen.findByRole('menuitem', {name: /Reload/}));
        expect(onReload).toHaveBeenCalledTimes(1);
    });

    it('leaves a right-click on a file row, or its Reveal button, alone', () => {
        setup({
            files: [{id: 'report.pdf', name: 'report.pdf'}],
            onReveal: vi.fn(),
            onReload: vi.fn(),
        });
        for (const target of [
            screen.getByText('report.pdf'),
            screen.getByRole('button', {name: 'Reveal report.pdf in Finder'}),
        ]) {
            // `true`: nothing called preventDefault.
            expect(fireEvent.contextMenu(target)).toBe(true);
            expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
        }
    });

    it('the empty-space menu also opens on an empty list, without Reload when not wired', async () => {
        setup({notes: []});
        fireEvent.contextMenu(screen.getByRole('listbox', {name: 'Notes'}));
        expect(await screen.findByRole('menuitem', {name: /New/})).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', {name: /Reload/})).not.toBeInTheDocument();
    });

    it('opens the ⋯ menu at its button after a right-click opened it at the cursor', async () => {
        const user = userEvent.setup();
        setup();
        const button = screen.getAllByRole('button', {name: 'Note actions'})[0];
        vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 40, 20, 20));
        const position = async () => {
            const popup = (await screen.findByRole('menuitem', {name: /Rename/})).closest(
                '[data-floating-ui-placement]',
            ) as HTMLElement;
            return popup.style.transform;
        };
        fireEvent.contextMenu(screen.getByRole('option', {name: /Beta/}), {
            clientX: 90,
            clientY: 500,
        });
        await position();
        await user.keyboard('{Escape}');
        await user.click(button);
        await waitFor(async () => expect(await position()).toContain('translate(204px'));
    });
});

describe('NoteList — row memoization (perf)', () => {
    // A stable prop set reused across rerenders, so only the data that *should* change (selectedId)
    // does. Callbacks/refs keep their identity (mirroring how Workspace passes them) — otherwise the
    // memo would re-render every row and this test couldn't measure the win.
    function memoSetup(count: number) {
        const notes: NoteMeta[] = Array.from({length: count}, (_, i) => ({
            id: `N${i}.md`,
            title: `Note ${i}`,
            updatedAt: count - i,
            preview: `Body of note ${i}`,
        }));
        const props: NoteListProps = {
            notes,
            selectedId: notes[0].id,
            query: '',
            scopeLabel: null,
            showCrumbs: false,
            searchInputRef: createRef<HTMLInputElement>(),
            onBrowse: vi.fn(),
            onCommit: vi.fn(),
            onEscapeList: vi.fn(),
            onCreate: vi.fn(),
            onRequestMove: vi.fn(),
            onDuplicate: vi.fn(),
            onRename: vi.fn(),
            onDelete: vi.fn(),
            sortMode: 'updated',
            onSortChange: vi.fn(),
            pinnedIds: [],
            onTogglePin: vi.fn(),
            icons: {},
            onSetIcon: vi.fn(),
            showIcons: false,
            railOpen: false,
            onToggleRail: vi.fn(),
            onFocusRail: vi.fn(),
        };
        const {rerender} = renderWithProviders(<NoteList {...props} />);
        return {notes, props, rerender};
    }

    it('re-renders only the two affected rows when the selection changes', () => {
        const {notes, props, rerender} = memoSetup(60);
        noteRowRenders.count = 0; // ignore the initial full render
        rerender(<NoteList {...props} selectedId={notes[30].id} />);
        // Just the row losing selection + the row gaining it — never all 60.
        expect(noteRowRenders.count).toBeLessThanOrEqual(2);
        expect(noteRowRenders.count).toBeGreaterThan(0);
    });

    it('re-renders no rows when the parent re-renders with identical props', () => {
        const {props, rerender} = memoSetup(60);
        noteRowRenders.count = 0;
        rerender(<NoteList {...props} />);
        expect(noteRowRenders.count).toBe(0);
    });
});

describe('NoteList — note icons (one shared picker)', () => {
    it('renders a glyph button per row; the stored emoji shows right in the button', () => {
        setup({showIcons: true, icons: {'Alpha.md': '🔥'}});
        const alpha = screen.getByRole('option', {name: /Alpha/});
        expect(within(alpha).getByRole('button', {name: 'Change note icon'})).toHaveTextContent(
            '🔥',
        );
        // A row without an icon gets the default affordance…
        const beta = screen.getByRole('option', {name: /Beta/});
        expect(within(beta).getByRole('button', {name: 'Set note icon'})).toBeInTheDocument();
        // …and no picker popup exists until a button is clicked (it used to mount per row).
        expect(screen.queryByRole('listbox', {name: 'Pick an icon'})).toBeNull();
    });

    it('clicking a row button opens the shared popup; a pick goes to that row’s note', async () => {
        // Preload both catalogs (memoized module-level): they otherwise resolve in two async
        // steps after the popup opens, and the second one prepends entries — remounting every
        // option out from under a just-located element mid-click.
        await Promise.all([loadEmojis(), loadIconCatalog()]);
        const user = userEvent.setup();
        const onSetIcon = vi.fn();
        setup({showIcons: true, onSetIcon});
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Set note icon'}));
        const grid = await screen.findByRole('listbox', {name: 'Pick an icon'});
        const options = await within(grid).findAllByRole('option');
        expect(options.length).toBeGreaterThan(0);
        await user.click(options[0]);
        expect(onSetIcon).toHaveBeenCalledTimes(1);
        const [id, value] = onSetIcon.mock.calls[0] as [string, string];
        expect(id).toBe('Beta.md');
        expect(value.length).toBeGreaterThan(0);
        // Picking closes the popup.
        await waitFor(() =>
            expect(screen.queryByRole('listbox', {name: 'Pick an icon'})).toBeNull(),
        );
    });

    it('does not browse the row when its icon button is clicked', async () => {
        const user = userEvent.setup();
        const {props} = setup({showIcons: true});
        const beta = screen.getByRole('option', {name: /Beta/});
        await user.click(within(beta).getByRole('button', {name: 'Set note icon'}));
        expect(props.onBrowse).not.toHaveBeenCalled();
    });

    it('a second click on the same button toggles the picker closed', async () => {
        const user = userEvent.setup();
        setup({showIcons: true});
        const beta = screen.getByRole('option', {name: /Beta/});
        const button = within(beta).getByRole('button', {name: 'Set note icon'});
        await user.click(button);
        await screen.findByRole('listbox', {name: 'Pick an icon'});
        await user.click(button);
        await waitFor(() =>
            expect(screen.queryByRole('listbox', {name: 'Pick an icon'})).toBeNull(),
        );
    });

    it('opening the shared picker re-renders no rows (memo parity)', async () => {
        const user = userEvent.setup();
        setup({showIcons: true});
        const beta = screen.getByRole('option', {name: /Beta/});
        const button = within(beta).getByRole('button', {name: 'Set note icon'});
        noteRowRenders.count = 0;
        await user.click(button);
        await screen.findByRole('listbox', {name: 'Pick an icon'});
        expect(noteRowRenders.count).toBe(0);
    });

    it('Enter on a focused row icon button opens the picker, not the note', async () => {
        // The row's keydown handler used to preventDefault bare Enter unconditionally, cancelling
        // the button's click synthesis and opening the note — Enter was dead on row buttons.
        const user = userEvent.setup();
        const {props} = setup({showIcons: true});
        const beta = screen.getByRole('option', {name: /Beta/});
        const button = within(beta).getByRole('button', {name: 'Set note icon'});
        button.focus();
        await user.keyboard('{Enter}');
        await screen.findByRole('listbox', {name: 'Pick an icon'});
        expect(props.onCommit).not.toHaveBeenCalled();
    });

    it('the shared popup starts clean on reopen (tab choice does not leak across notes)', async () => {
        await Promise.all([loadEmojis(), loadIconCatalog()]);
        const user = userEvent.setup();
        setup({showIcons: true});
        const beta = screen.getByRole('option', {name: /Beta/});
        const betaButton = within(beta).getByRole('button', {name: 'Set note icon'});
        await user.click(betaButton);
        await screen.findByRole('listbox', {name: 'Pick an icon'});
        await user.click(screen.getByRole('radio', {name: 'Emoji'}));
        // Close via the same button (the toggle path), then open another row's picker.
        await user.click(betaButton);
        await waitFor(() =>
            expect(screen.queryByRole('listbox', {name: 'Pick an icon'})).toBeNull(),
        );
        const alpha = screen.getByRole('option', {name: /Alpha/});
        await user.click(within(alpha).getByRole('button', {name: /note icon/i}));
        await screen.findByRole('listbox', {name: 'Pick an icon'});
        expect(screen.getByRole('radio', {name: 'All'})).toBeChecked();
    });
});
