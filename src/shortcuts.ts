/** The set of actions the global keyboard handler can invoke. */
export type ShortcutAction =
    | 'createNote'
    | 'focusSearch'
    | 'selectNextNote'
    | 'selectPrevNote'
    | 'historyBack'
    | 'historyForward'
    | 'toggleSidebar'
    | 'toggleFolderRail'
    | 'peekSidebar'
    | 'toggleEditorMode'
    | 'togglePreview'
    | 'openHelp'
    | 'openSettings'
    | 'openNoteAppearance'
    | 'renameSelected'
    | 'moveSelected'
    | 'duplicateSelected'
    | 'deleteSelected'
    | 'openWorkspaces';

/**
 * The "open in a new window" chord — ⌘ (macOS) or Ctrl (Windows/Linux), no other modifier — on ↵
 * and on click alike. Shared by the note-list rows (⌘↵ / ⌘-click), the orb menu's recents +
 * "Open Folder…" items, and the ⌃R switcher, so the convention stays identical across every
 * surface (and Ctrl works off macOS). Shift is excluded so ⌘⇧↵ (the global new-note chord) still
 * bubbles. Structurally typed on the four modifier flags so it takes a React OR native mouse/
 * keyboard event without importing React's types.
 */
export function isOpenInNewWindowChord(event: {
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
}): boolean {
    return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey;
}

/** How a globally-handled shortcut maps to a key event. */
export interface GlobalBinding {
    /**
     * 'mod' = ⌘/Ctrl combo; 'ctrl' = the Control key specifically (⌘ absent — VS Code-style ⌃
     * chords, distinct from ⌘ on macOS); 'bare' = the key alone.
     */
    trigger: 'mod' | 'ctrl' | 'bare';
    /** `event.key` to match. For the 'mod' trigger the comparison is case-insensitive. */
    key: string;
    /**
     * Physical-key match (`event.code`), preferred over `key` when present. Required for
     * punctuation chords with Shift, where the shifted `event.key` differs from the base char
     * (e.g. ⌘⇧; reports `event.key === ':'`, not ';') — see the macOS shortcut memory.
     */
    code?: string;
    /** Which action to fire. */
    action: ShortcutAction;
    /** For a 'mod'/'ctrl' binding, also require Shift (default: Shift must be absent). */
    shift?: boolean;
    /**
     * Also require Option/Alt (default: it must be absent). On macOS ⌥ REWRITES the character —
     * ⌥[ is “ — so any binding using this must also set {@link code}, or the key match can't hold.
     */
    alt?: boolean;
    /** May fire while a typing surface (input/textarea/contenteditable) is focused. Default: mod/ctrl→true, bare→false. */
    inTyping?: boolean;
    /**
     * Handle in the capture phase and `stopPropagation`, so the key never reaches the editor. For a
     * chord that collides with an editor binding and must win. Nothing sets it today — ⌘[/⌘] did,
     * until history moved to ⌘⌥[/⌘⌥] and left those to the editor outright.
     */
    capture?: boolean;
}

/** One row of the keyboard-shortcut help sheet, and (optionally) its global binding. */
export interface ShortcutDescriptor {
    /** Gravity <Hotkey> value, e.g. 'mod+j' or 'esc esc'. */
    keys: string;
    /** Human description shown in the help dialog. */
    description: string;
    /** Help-dialog grouping. */
    group: 'Navigation' | 'Editing' | 'General';
    /** Present when the global handler (useShortcuts) owns this key; absent for list-scoped keys. */
    global?: GlobalBinding;
    /**
     * Only meaningful in the desktop shell: hidden from the help dialog in the browser build, and
     * a `global` binding (if any) is skipped there by useShortcuts.
     */
    desktopOnly?: boolean;
}

/** Single source of truth for both the global handler and the help dialog. */
export const SHORTCUTS: ShortcutDescriptor[] = [
    {keys: 'up', description: 'Preview previous note (or k)', group: 'Navigation'},
    {keys: 'down', description: 'Preview next note (or j)', group: 'Navigation'},
    // ⇧ over the bare chords because ⌘J and ⌘K belong to the body: ⌘K makes a link out of the
    // selection, and stepping notes from under the caret is the rarer of the two.
    {
        keys: 'mod+shift+j',
        description: 'Preview next note (works while editing)',
        group: 'Navigation',
        global: {trigger: 'mod', key: 'j', action: 'selectNextNote', shift: true},
    },
    {
        keys: 'mod+shift+k',
        description: 'Preview previous note (works while editing)',
        group: 'Navigation',
        global: {trigger: 'mod', key: 'k', action: 'selectPrevNote', shift: true},
    },
    {
        keys: 'mod+alt+[',
        description: 'Go back (previously viewed note)',
        group: 'Navigation',
        // ⌥ over ⇧ because Chrome and Safari both reserve ⌘⇧[ / ⌘⇧] for previous/next tab, so the
        // web build would never see them. Plain ⌘[ / ⌘] belong to the editor (outdent/indent).
        // Matched on the physical key: ⌥ REWRITES the character on macOS (⌥[ is “), so `event.key`
        // is useless here — which is also why no capture-phase grab is needed any more.
        global: {
            trigger: 'mod',
            key: '[',
            code: 'BracketLeft',
            action: 'historyBack',
            alt: true,
        },
    },
    {
        keys: 'mod+alt+]',
        description: 'Go forward (next viewed note)',
        group: 'Navigation',
        global: {
            trigger: 'mod',
            key: ']',
            code: 'BracketRight',
            action: 'historyForward',
            alt: true,
        },
    },
    {
        keys: 'enter',
        description: 'Edit the selected note (in the title → jump to the body)',
        group: 'Navigation',
    },
    {
        keys: 'mod+enter',
        description: 'Open the selected note in a new window (or ⌘-click it)',
        group: 'Navigation',
        // List-scoped: handled by the focused row in NoteList, like plain Enter — no global binding.
        desktopOnly: true,
    },
    {
        keys: 'mod+enter',
        description:
            'Follow the [[wiki link]] under the caret (⌘-click does the same); tick a to-do',
        group: 'Editing',
        // Editor-scoped: the block editor's own key handler owns it, like `[[` below.
    },
    {
        keys: 'mod+0',
        description: 'Show this workspace’s main window',
        group: 'Navigation',
        // Bound NATIVELY (Window ▸ Main Window carries the CmdOrCtrl+0 accelerator — see
        // build_menu in src-tauri/src/lib.rs), so it works from any window regardless of focus;
        // this row exists for discoverability only.
        desktopOnly: true,
    },
    {keys: 'esc', description: 'Editor → list, then close (or clear search)', group: 'Navigation'},
    // No global binding: focusing search is the tail of the Esc ladder (escapeList focuses
    // the search box).
    {keys: 'esc esc', description: 'Focus search', group: 'Navigation'},
    {
        keys: 'mod+l',
        description: 'Jump to the search box',
        group: 'Navigation',
        // ⌘L is reserved by browsers (focus the address bar), so it's effective in the desktop app.
        global: {trigger: 'mod', key: 'l', action: 'focusSearch'},
    },
    {
        keys: 'mod+\\',
        description:
            'Show / hide the left panel (the notes list, and the folders when they are on)',
        group: 'Navigation',
        global: {trigger: 'mod', key: '\\', action: 'toggleSidebar'},
    },
    {
        keys: 'mod+shift+\\',
        description: 'Show / hide the folders in the left panel',
        group: 'Navigation',
        // Match the physical Backslash key: with Shift held, event.key is '|' on US/UK layouts,
        // so a key-based match would never fire. Sibling of ⌘\ (which toggles the whole panel).
        global: {
            trigger: 'mod',
            key: '\\',
            code: 'Backslash',
            action: 'toggleFolderRail',
            shift: true,
        },
    },
    {
        keys: "mod+'",
        description: 'Peek the sidebar / focus the list (again to close)',
        group: 'Navigation',
        global: {trigger: 'mod', key: "'", action: 'peekSidebar'},
    },
    {
        keys: 'ctrl+r',
        description: 'Switch workspace (recent folders)',
        group: 'Navigation',
        // The Control key specifically — VS Code's "Open Recent" chord on macOS. ⌘R stays free
        // (it's browser reload in the web build). On Windows/Linux web this shadows the reload
        // shortcut, exactly as VS Code-web does. Match the physical key (layout-independent).
        global: {trigger: 'ctrl', key: 'r', code: 'KeyR', action: 'openWorkspaces', inTyping: true},
    },
    {
        keys: 'mod+shift+enter',
        description: 'New note',
        group: 'Editing',
        global: {trigger: 'mod', key: 'Enter', action: 'createNote', shift: true},
    },
    {
        keys: 'mod+n',
        description: 'New note',
        group: 'Editing',
        // ⌘N is reserved by browsers (new window), so this chord is effective in the desktop app;
        // ⌘⇧↵ is the cross-target equivalent.
        global: {trigger: 'mod', key: 'n', action: 'createNote'},
    },
    {
        keys: 'mod+shift+;',
        description: 'Toggle blocks / Markdown source',
        group: 'Editing',
        // Match the physical Semicolon key: with Shift held, event.key is ':' on US/UK layouts,
        // so a key-based match would never fire.
        global: {
            trigger: 'mod',
            key: ';',
            code: 'Semicolon',
            action: 'toggleEditorMode',
            shift: true,
        },
    },
    {
        keys: 'mod+f',
        description: 'Find and replace in Markdown source',
        group: 'Editing',
    },
    {
        keys: 'mod+shift+p',
        description: 'Toggle read-only preview',
        group: 'Editing',
        global: {trigger: 'mod', key: 'p', action: 'togglePreview', shift: true},
    },
    {
        keys: 'mod+shift+i',
        description: 'This note’s menu (appearance, file actions)',
        group: 'Editing',
        // 'i' is a letter, so the shifted event.key ('I') matches case-insensitively — no code needed.
        global: {trigger: 'mod', key: 'i', action: 'openNoteAppearance', shift: true},
    },
    {
        keys: 'f2',
        description: 'Rename selected note',
        group: 'Editing',
        global: {trigger: 'bare', key: 'F2', action: 'renameSelected', inTyping: true},
    },
    {
        keys: 'mod+shift+m',
        description: 'Move selected note to a folder (from the list)',
        group: 'Editing',
        // 'm' is a letter, so the shifted event.key ('M') matches case-insensitively — no code needed.
        // inTyping:false scopes this to the list: the chord is a typing-surface chord elsewhere, so
        // firing the move dialog from the editor too opened both at once (see the gotcha memory).
        global: {trigger: 'mod', key: 'm', action: 'moveSelected', shift: true, inTyping: false},
    },
    {
        keys: 'mod+d',
        description: 'Duplicate the selected note — in the body, duplicate the block',
        group: 'Editing',
        // ⌘D is reserved by browsers (bookmark); the handler preventDefaults it, so it's most
        // dependable in the desktop app — like ⌘N.
        global: {trigger: 'mod', key: 'd', action: 'duplicateSelected'},
    },
    {
        keys: 'mod+shift+backspace',
        description: 'Delete selected note (asks to confirm)',
        group: 'Editing',
        // Backspace is unaffected by Shift, so a key match is enough; fires while editing too, but
        // the confirm dialog guards against an accidental delete.
        global: {trigger: 'mod', key: 'Backspace', action: 'deleteSelected', shift: true},
    },
    // The block editor owns these itself (its own key handler / input rules), so they carry no
    // `global` binding — but the ⌘/ sheet renders from THIS list, so a chord missing here is a
    // chord the user cannot discover. Keep in sync with docs/shortcuts.md.
    {
        keys: '/',
        description: 'Open the block menu (at the start of a block or after a space)',
        group: 'Editing',
    },
    {
        keys: '[[',
        description:
            'Open the wiki-link note picker (the last row creates a note that doesn’t exist)',
        group: 'Editing',
    },
    {
        keys: '==',
        description:
            'Type ==words== to highlight, ++words++ to underline, ~~words~~ to strike through',
        group: 'Editing',
    },
    {
        keys: 'mod+b',
        description: 'Bold the selection',
        group: 'Editing',
    },
    {
        keys: 'mod+i',
        description: 'Italicise the selection',
        group: 'Editing',
    },
    {
        keys: 'mod+u',
        description: 'Underline the selection',
        group: 'Editing',
    },
    {
        keys: 'mod+shift+s',
        description: 'Strike through the selection',
        group: 'Editing',
    },
    {
        keys: 'mod+e',
        description: 'Inline code',
        group: 'Editing',
    },
    {
        keys: 'mod+k',
        description: 'Link the selection, or edit the link under the caret',
        group: 'Editing',
    },
    {
        keys: 'mod+alt+0',
        description:
            'Turn the block into text (⌘⌥1–3 headings, ⌘⌥4 to-do, ⌘⌥5 bullets, ⌘⌥6 numbers, ⌘⌥7 toggle, ⌘⌥8 code)',
        group: 'Editing',
    },
    {
        keys: 'shift+enter',
        description: 'Line break inside the block or table cell',
        group: 'Editing',
    },
    {
        keys: 'mod+a',
        description: 'Select the block, then every block in the note',
        group: 'Editing',
    },
    {
        keys: 'mod+]',
        description: 'Indent the block (⌘[ outdents)',
        group: 'Editing',
    },
    {
        keys: 'mod+c',
        description: 'Copy the selection as Markdown',
        group: 'Editing',
    },
    {
        keys: 'mod+shift+c',
        description: 'Copy the selection as plain text (Markdown stripped)',
        group: 'Editing',
    },
    {
        keys: 'mod+shift+v',
        description: 'Paste without formatting',
        group: 'Editing',
    },
    {
        keys: 'mod+up',
        description:
            'Jump to the start of the note (⌘↓ to its end); with blocks selected, move them up (⌘↓ down)',
        group: 'Editing',
    },
    {
        keys: 'mod+shift+up',
        description: 'Extend the text selection to the start of the note body',
        group: 'Editing',
    },
    {
        keys: 'mod+shift+down',
        description: 'Extend the text selection to the end of the note body',
        group: 'Editing',
    },
    {
        keys: 'alt+up',
        description: 'In a table, move the row up (⌥↓ down); the header row stays in place',
        group: 'Editing',
    },
    {
        keys: 'tab',
        description:
            'Indent the block (⇧Tab outdents); in a table, move to the next cell; in code, indent the line',
        group: 'Editing',
    },
    {
        keys: 'mod+/',
        description: 'Show this help',
        group: 'General',
        global: {trigger: 'mod', key: '/', action: 'openHelp'},
    },
    {
        keys: 'mod+,',
        description: 'Open settings',
        group: 'General',
        // Match by physical key: ⌘, has no Shift, but `code` is layout-independent and robust.
        global: {trigger: 'mod', key: ',', code: 'Comma', action: 'openSettings'},
    },
];

/** Help-dialog group order. */
export const SHORTCUT_GROUPS: ShortcutDescriptor['group'][] = ['Navigation', 'Editing', 'General'];

const KEY_ALIASES: Record<string, string> = {
    cmd: 'mod',
    command: 'mod',
    meta: 'mod',
    '⌘': 'mod',
    control: 'ctrl',
    '⌃': 'ctrl',
    opt: 'alt',
    option: 'alt',
    '⌥': 'alt',
    '⇧': 'shift',
    return: 'enter',
    '↵': 'enter',
    '⏎': 'enter',
    escape: 'esc',
    '⎋': 'esc',
    delete: 'backspace',
    '⌫': 'backspace',
    '↑': 'up',
    arrowup: 'up',
    '↓': 'down',
    arrowdown: 'down',
};

const MODIFIERS = new Set(['mod', 'ctrl', 'alt', 'shift']);

/** A typed chord's keys: `cmd+k`, `cmd-k`, `⌘K` and `Command K` all read as `mod`, `k`. */
function queryKeys(query: string): string[] {
    return query
        .toLowerCase()
        .replace(/[⌘⌃⌥⇧↵⏎⎋⌫↑↓]/g, (symbol) => ` ${symbol} `)
        .split(/[\s+]+|(?<=\w)-(?=\S)/)
        .filter(Boolean)
        .map((key) => KEY_ALIASES[key] ?? key);
}

/**
 * Whether the help sheet's filter keeps `shortcut`: every word of `query` in its description, or
 * `query` read as a chord that is part of the shortcut's own.
 */
export function shortcutMatches(shortcut: ShortcutDescriptor, query: string): boolean {
    const text = query.trim().toLowerCase();
    if (!text) return true;
    const description = shortcut.description.toLowerCase();
    if (text.split(/\s+/).every((word) => description.includes(word))) return true;
    const typed = queryKeys(text);
    // A bare letter is a word, not a key: `k` would otherwise list every chord ending in K.
    if (typed.length === 1 && !MODIFIERS.has(typed[0]) && /^\w$/.test(typed[0])) return false;
    return shortcut.keys.split(' ').some((combo) => {
        const keys = combo.toLowerCase().split('+');
        // Off macOS the sheet shows `mod` as Ctrl, so that is what gets typed.
        if (!IS_MAC && keys.includes('mod')) keys.push('ctrl');
        return typed.every((key) => keys.includes(key));
    });
}

const IS_MAC = /Mac|iPhone|iPad|iPod/i.test(
    typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent,
);

/** A chord as one comparable string, however its keys are spelled or ordered. */
export function normalizeChord(keys: string[]): string {
    return keys
        .map((key) => key.toLowerCase())
        .map((key) => KEY_ALIASES[key] ?? key)
        .sort()
        .join('+');
}

/** The chords the global handler acts on, which an embedded editor must leave alone. */
export const GLOBAL_CHORDS = new Set(
    SHORTCUTS.flatMap(({global}) => {
        if (!global || global.trigger === 'bare' || global.inTyping === false) return [];
        const keys = [global.trigger, global.key];
        if (global.shift) keys.push('shift');
        if (global.alt) keys.push('alt');
        return [normalizeChord(keys)];
    }),
);

/** Platform substitution: `mod` is ⌘ on a Mac and Ctrl everywhere else. */
const KEY_GLYPHS: Record<string, string> = {
    mod: IS_MAC ? '⌘' : 'Ctrl',
    ctrl: IS_MAC ? '⌃' : 'Ctrl',
    shift: '⇧',
    alt: IS_MAC ? '⌥' : 'Alt',
    enter: '↵',
    backspace: '⌫',
    esc: 'Esc',
    up: '↑',
    down: '↓',
    left: '←',
    right: '→',
    f2: 'F2',
};

/**
 * Split a descriptor's `keys` into the caps the help sheet renders: space separates CHORDS
 * (`'esc esc'` = press it twice), `+` separates keys within one chord. Unknown tokens render
 * as-is, upper-cased for single letters — so a new binding needs no table entry to look right.
 */
export function shortcutChords(keys: string): string[][] {
    return keys.split(' ').map((chord) =>
        chord.split('+').map((part) => {
            const glyph = KEY_GLYPHS[part];
            if (glyph) return glyph;
            return part.length === 1 ? part.toUpperCase() : part;
        }),
    );
}

/** A descriptor's `keys` as one menu hint: `mod+shift+m` → `⌘⇧M` (`Ctrl+⇧+M` off a Mac). */
export function shortcutHint(keys: string): string {
    return shortcutChords(keys)
        .map((chord) => chord.join(IS_MAC ? '' : '+'))
        .join(' ');
}
