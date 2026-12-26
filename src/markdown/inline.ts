/**
 * Inline HTML ↔ inline Markdown, for the span level only (block structure lives in
 * `toMarkdown`/`fromMarkdown`).
 *
 * The editor stores a block's content as the inner HTML of its contentEditable, restricted to a
 * small allowlist (`<strong> <b> <em> <i> <u> <s> <strike> <code> <a> <br>` plus the `<div>`/`<p>`
 * wrappers the browser sometimes normalizes into). Notes on disk are Markdown, so every save
 * converts one to the other.
 *
 * Both directions are hand-rolled rather than DOM-based: they must run in a plain Node test
 * environment (and inside the storage path, where no document is guaranteed), and the grammar is
 * small enough that a scanner is clearer than a parser dependency.
 *
 * Round-trip losses are deliberate and documented in ARCHITECTURE.md:
 * - `<u>` has no Markdown spelling, so it survives as literal inline HTML (Markdown allows it);
 * - unknown tags are dropped by the editor's own sanitizer long before they reach here.
 */

import type {BlockColor} from '../components/blockEditor/types';

import {colorClassFor, colorFromClass, colorFromToken, colorToken} from './color';

const ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
};

/** Decode the handful of entities the editor's own markup can contain. */
export function decodeEntities(text: string): string {
    return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
        if (body[0] === '#') {
            const code =
                body[1] === 'x' || body[1] === 'X'
                    ? Number.parseInt(body.slice(2), 16)
                    : Number.parseInt(body.slice(1), 10);
            // The upper bound matters: `String.fromCodePoint` THROWS a RangeError past U+10FFFF,
            // and this runs on the save path (blocksToMarkdown), where a throw takes the render
            // tree to the root ErrorBoundary instead of failing soft.
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                ? String.fromCodePoint(code)
                : whole;
        }
        return ENTITIES[body.toLowerCase()] ?? whole;
    });
}

export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/** Characters that would otherwise be read back as inline Markdown syntax. */
const ESCAPABLE = /[`*[\]]/g;

const YFM_MARK_CHARS = '=+#~^';

/**
 * A backslash that would otherwise be READ as something: one before ASCII punctuation (CommonMark's
 * escape) or one at the end of a line (a hard break). Every OTHER backslash is already literal, and
 * escaping it anyway doubled it on disk the first time such a note was saved — `\pi` became `\\pi`,
 * `\d+` became `\\d+`, `C:\Users` became `C:\\Users`. Harmless-looking, except `\\` is a line break
 * in LaTeX, so a note edited here rendered differently in every other tool afterwards.
 */
const MEANINGFUL_BACKSLASH = /\\(?=[!-/:-@[-`{-~])|\\(?=\n)|\\$/g;

/**
 * Two or more `~` in a row — the strikethrough delimiter, and the only form of `~` that carries
 * meaning (a lone tilde is literal in CommonMark, exactly like an intra-word `_`). Escaping every
 * `~` rewrote `~4 min` and `~$117` on disk to `\~4 min` / `\~$117` the first time such a note was
 * saved, which is both ugly and a difference the round-trip guard then held against the file.
 */
const STRIKE_RUN = /~{2,}/g;

/** A `[[wiki link]]`, which must reach the file verbatim. */
const WIKI_LINK = /\[\[[^[\]\n]+\]\]/g;

/**
 * Escape a plain-text run so it survives a Markdown round-trip as literal text.
 *
 * Two deliberate exemptions:
 *
 * - **`[[wiki links]]` are never escaped.** They are stored as the literal bytes Obsidian writes,
 *   which is what makes a vault work in both apps — and what the backlink graph scans for. Escaping
 *   their brackets would round-trip fine through *this* parser and be invisible to every other tool.
 * - **`_` is not escaped.** CommonMark ignores intra-word underscores, so escaping them would turn
 *   every `snake_case` identifier into `snake\_case` on disk for no gain. A `_` that genuinely opens
 *   emphasis is re-read as emphasis — a rare, accepted loss in exchange for readable files.
 * - **A lone `~` is not escaped**, for the same reason: only `~~` opens strikethrough, so `~4 min`
 *   is already literal. See {@link STRIKE_RUN}.
 * - **A backslash is escaped only where it would be read as one** — see {@link MEANINGFUL_BACKSLASH}.
 */
export function escapeMarkdownText(text: string): string {
    const escape = (run: string) => {
        // Backslashes first: escaping them after the others would also double the ones those
        // rules just added.
        const text = run.replace(MEANINGFUL_BACKSLASH, '\\\\');
        // Literal backticks are escaped below, so they must not open a code span for the mark scan.
        const scan = text.replace(/`/g, '\u0001');
        return text
            .replace(/[=+#~^]/g, (char, index: number) =>
                matchYfmMark(scan, index) ? `\\${char}` : char,
            )
            .replace(ESCAPABLE, (char) => `\\${char}`)
            .replace(STRIKE_RUN, (tildes) => tildes.replace(/~/g, '\\~'));
    };
    let out = '';
    let last = 0;
    for (const match of text.matchAll(WIKI_LINK)) {
        const start = match.index ?? 0;
        out += escape(text.slice(last, start)) + match[0];
        last = start + match[0].length;
    }
    return out + escape(text.slice(last));
}

/** Length of the longest consecutive run of `char` in `text`. */
export function longestRunOf(text: string, char: string): number {
    let longest = 0;
    let current = 0;
    for (const candidate of text) {
        current = candidate === char ? current + 1 : 0;
        if (current > longest) longest = current;
    }
    return longest;
}

/**
 * The delimiters of a code span holding `body`: a fence longer than any backtick run inside it, and
 * padding where the content would otherwise touch the fence or lose its own spaces to the reader.
 */
export function codeSpanDelimiters(body: string): {fence: string; padding: '' | ' '} {
    const padded =
        body.startsWith('`') ||
        body.endsWith('`') ||
        (body.startsWith(' ') && body.endsWith(' ') && body.trim() !== '');
    return {fence: '`'.repeat(longestRunOf(body, '`') + 1), padding: padded ? ' ' : ''};
}

interface Tag {
    name: string;
    closing: boolean;
    selfClosing: boolean;
    attrs: Record<string, string>;
}

/** Parse one `<...>` tag body (already stripped of its angle brackets). */
function parseTag(raw: string): Tag | null {
    const match = /^(\/?)([a-zA-Z][a-zA-Z0-9]*)([\s\S]*?)(\/?)$/.exec(raw);
    if (!match) return null;
    const [, slash, name, rest, selfSlash] = match;
    const attrs: Record<string, string> = {};
    for (const attr of rest.matchAll(
        /([a-zA-Z-]+)\s*=\s*"([^"]*)"|([a-zA-Z-]+)\s*=\s*'([^']*)'/g,
    )) {
        const key = (attr[1] ?? attr[3]).toLowerCase();
        attrs[key] = decodeEntities(attr[2] ?? attr[4]);
    }
    return {
        name: name.toLowerCase(),
        closing: slash === '/',
        selfClosing: selfSlash === '/',
        attrs,
    };
}

/**
 * The class the editor puts on a `[[wiki link]]`'s styling wrapper.
 *
 * The wrapper is STYLE-ONLY: its text content stays the literal `[[Title]]` bytes, so serializing it
 * back is just "drop the tag, keep the text" — which the scanner below already does for any tag it
 * has no Markdown spelling for. That is the whole reason the wrapper is safe: the block engine
 * re-serializes the entire document from the live DOM on every keystroke, so a decoration that HID
 * the brackets would rewrite every `[[Title]]` in the file to a bare `Title` on the first edit
 * anywhere in it. (`NotePreview` hides them because it is read-only and never writes back.)
 */
export const WIKI_LINK_CLASS = 'wiki-link';

/** Markdown delimiters for the tags that have one. */
const WRAPPERS: Record<string, string> = {
    strong: '**',
    b: '**',
    em: '*',
    i: '*',
    s: '~~',
    strike: '~~',
    del: '~~',
    mark: '==',
    ins: '++',
    sub: '~',
    sup: '^',
    samp: '##',
};

/**
 * Serialize a block's inner HTML to inline Markdown.
 *
 * A `<br>` (and the `<div>`/`<p>` boundaries the browser normalizes multi-line content into)
 * becomes a plain newline — a Markdown soft break, which is what Obsidian and friends render as a
 * line break and, crucially, what they leave alone. The block parser folds a soft break back into a
 * `<br>`, so a soft-broken paragraph stays ONE block across a save/load cycle without the file
 * growing backslashes it didn't have.
 */
export function inlineHtmlToMarkdown(html: string): string {
    // A trailing break (a closing `</div>`, or a stray `<br>` at the end) carries no meaning and
    // would come back as an empty last line.
    return serializeInline(html).replace(/\n+$/, '');
}

/** The closing tags a cell's content may end in. */
const CLOSERS = String.raw`((?:<\/[a-z][a-z0-9]*>)*)$`;
const TRAILING_WRAPPER = /(?:<\/(?:div|p)>)+$/i;
const TRAILING_PLACEHOLDER = new RegExp(String.raw`(?:<br\s*\/?>|\n)${CLOSERS}`, 'i');
const EMPTY_FORMATTING = /<(?!(?:a|div|p)\b)([a-z][a-z0-9]*)\b[^>]*><\/\1>/gi;
const TRAILING_BREAK = new RegExp(String.raw`<br>${CLOSERS}`, 'i');

/**
 * {@link inlineHtmlToMarkdown} for a table cell, whose row is one line of the file: a break is
 * written `<br>`. Two things follow from that spelling:
 *
 * - a break at the END of a cell is kept. The browser draws one only when another break follows it,
 *   so the last break in the DOM is that placeholder and is dropped;
 * - a code span is split around a break, since `<br>` inside backticks is literal text.
 */
export function cellHtmlToMarkdown(html: string): string {
    let source = html.replace(TRAILING_WRAPPER, '').replace(TRAILING_PLACEHOLDER, '$1');
    // WebKit repeats the formatting around the placeholder; left empty, it would write `****`.
    for (let before = ''; before !== source;) {
        before = source;
        source = source.replace(EMPTY_FORMATTING, '');
    }
    const content = source.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, body: string) =>
        body
            .split(/<br\s*\/?>|\n/i)
            .map((line) => (line ? `<code>${line}</code>` : ''))
            .join('<br>'),
    );
    return serializeInline(content).replace(/\n/g, '<br>');
}

/** Inverse of {@link cellHtmlToMarkdown}: puts back the placeholder that makes a last break show. */
export function cellMarkdownToHtml(markdown: string): string {
    const html = inlineMarkdownToHtml(markdown);
    return TRAILING_BREAK.test(html) ? `${html}<br>` : html;
}

function serializeInline(html: string): string {
    let out = '';
    let index = 0;
    // Inside a <code> span nothing is escaped and no nested markup applies.
    let codeDepth = 0;
    // The delimiter the open <code> chose, held so the matching close can repeat it.
    let codeFence = '`';
    // The open span's padding, repeated by its close.
    let codePadding = '';
    // `start` is where this anchor's content begins in `out`, so an autolink whose label has been
    // EDITED can rewind and re-emit itself in the `[label](href)` form (see the closing tag below).
    const openLinks: {
        href: string;
        title?: string;
        autolink: boolean;
        start: number;
        text: string;
    }[] = [];
    // One entry per open `<span>`: its colour token, or null for a span that writes nothing.
    const openSpans: (string | null)[] = [];
    // Parallel to `openSpans`: whether each is a `[[wiki link]]` wrapper. Text inside one is written
    // verbatim — the editor splits the brackets into spans of their own, and escaping a lone `[[`
    // would put `\[\[` on disk where Obsidian expects the literal link.
    const wikiSpans: boolean[] = [];
    let wikiDepth = 0;
    // The delimiter a closing tag just wrote, so an identical opener right after it can merge into
    // one span: `**a****b**` and `==a====b==` do not read back as two adjacent spans.
    let closed: {wrapper: string; end: number} | null = null;
    // Where the last text run ended, so a literal marker character touching a wrapper is escaped.
    let textEnd = -1;

    const pushText = (text: string) => {
        const after = closed;
        closed = null;
        const decoded = decodeEntities(text);
        const open = openLinks[openLinks.length - 1];
        // An autolink's label IS its destination, so while it still matches the href the text
        // carries no information and must not be emitted twice — but it is a live contentEditable,
        // and text typed inside one has to survive. Collect it and let the close decide.
        if (open?.autolink) {
            open.text += decoded;
            return;
        }
        if (codeDepth > 0) {
            out += decoded;
            return;
        }
        if (wikiDepth > 0) {
            out += decoded;
            textEnd = out.length;
            return;
        }
        const escaped = escapeMarkdownText(decoded);
        const touches = after?.end === out.length && YFM_MARK_CHARS.includes(after.wrapper[0]);
        out += touches && escaped.startsWith(after.wrapper[0]) ? `\\${escaped}` : escaped;
        textEnd = out.length;
    };

    while (index < html.length) {
        const lt = html.indexOf('<', index);
        if (lt === -1) {
            pushText(html.slice(index));
            break;
        }
        if (lt > index) pushText(html.slice(index, lt));
        const gt = html.indexOf('>', lt);
        if (gt === -1) {
            pushText(html.slice(lt));
            break;
        }
        const tag = parseTag(html.slice(lt + 1, gt));
        index = gt + 1;
        if (!tag) continue;
        const previous = closed;
        closed = null;

        if (tag.name === 'br') {
            pushText('\n');
            continue;
        }
        if (tag.name === 'div' || tag.name === 'p') {
            // A wrapper boundary is a line break, but only between content (never leading/trailing).
            if (out && !out.endsWith('\n')) out += '\n';
            continue;
        }
        if (tag.name === 'code') {
            if (tag.closing) {
                codeDepth = Math.max(0, codeDepth - 1);
                out += codePadding + codeFence;
                codeFence = '`';
                codePadding = '';
                continue;
            }
            // Size the fence to the content BEFORE opening it: a span holding a backtick needs a
            // longer delimiter, exactly as the block-level writer does for fenced code. A fixed
            // single backtick truncated the span at its first interior one, spilling the rest into
            // the prose as literal text plus a dangling backtick — which anyone writing about
            // Markdown or shell quoting hits immediately.
            const close = html.toLowerCase().indexOf('</code>', index);
            const body = decodeEntities(html.slice(index, close === -1 ? html.length : close));
            ({fence: codeFence, padding: codePadding} = codeSpanDelimiters(body));
            codeDepth += 1;
            out += codeFence + codePadding;
            continue;
        }
        if (tag.name === 'u') {
            // No Markdown equivalent — keep the literal tag (Markdown passes inline HTML through).
            out += tag.closing ? '</u>' : '<u>';
            continue;
        }
        if (tag.name === 'span') {
            // EVERY span pushes, so a close can always tell which one it is closing: the
            // `[[wiki link]]` wrapper contributes no characters (its text is already the literal
            // brackets), a coloured one contributes the wrapper the reader above matches.
            if (tag.closing) {
                if (wikiSpans.pop()) wikiDepth--;
                if (openSpans.pop()) out += ')';
                continue;
            }
            const isWiki = (tag.attrs.class ?? '').split(/\s+/).includes(WIKI_LINK_CLASS);
            wikiSpans.push(isWiki);
            if (isWiki) wikiDepth++;
            const token = colorToken(colorFromClass(tag.attrs.class ?? '') ?? undefined);
            openSpans.push(token);
            if (token) out += `{${token}}(`;
            continue;
        }
        if (tag.name === 'a') {
            if (tag.closing) {
                const link = openLinks.pop();
                // `<https://…>` — the autolink form, flagged on the anchor at parse time so the two
                // spellings never trade places on disk. Without the flag every autolink would
                // re-serialize as `[url](url)`, which is a different (and uglier) file than the one
                // that was opened, on a surface that rewrites the whole note per keystroke.
                if (link?.autolink) {
                    // The caret can sit inside a rendered link, so its label is editable. Once it
                    // stops matching the href it is no longer an autolink and has to be written in
                    // the form that can hold both halves — otherwise every character typed inside
                    // one would be dropped on the next serialize, which is per keystroke here.
                    out = out.slice(0, link.start);
                    if (link.text === '' || link.text === link.href) out += `<${link.href}>`;
                    else {
                        out += `[${escapeMarkdownText(link.text)}](${encodeLinkDestination(link.href)})`;
                    }
                } else {
                    // CommonMark's optional title rides after the destination. Without this it was
                    // read as part of the href, which then contained a space — so the writer wrapped
                    // the lot in `<>` and the link was rewritten on every save.
                    const title = link?.title ? ` "${link.title}"` : '';
                    out += `](${encodeLinkDestination(link?.href ?? '')}${title})`;
                }
            } else {
                const autolink = tag.attrs['data-autolink'] !== undefined;
                openLinks.push({
                    href: tag.attrs.href ?? '',
                    title: tag.attrs.title,
                    autolink,
                    start: out.length,
                    text: '',
                });
                if (!autolink) out += '[';
            }
            continue;
        }
        const wrapper = WRAPPERS[tag.name];
        if (!wrapper) continue;
        if (tag.closing) {
            out += wrapper;
            closed = {wrapper, end: out.length};
            continue;
        }
        if (previous?.wrapper === wrapper && previous.end === out.length) {
            out = out.slice(0, -wrapper.length);
            continue;
        }
        const char = wrapper[0];
        if (
            YFM_MARK_CHARS.includes(char) &&
            textEnd === out.length &&
            out.endsWith(char) &&
            !isEscaped(out, out.length - 1)
        ) {
            out = `${out.slice(0, -1)}\\${char}`;
        }
        out += wrapper;
    }
    return out;
}

/**
 * Wrap a URL in `<>` when it contains characters that would break the `(...)` destination.
 *
 * Whitespace always needs the wrapper. Parentheses only need it when they are UNBALANCED: the reader
 * counts nesting, so `…/Rust_(programming_language)` closes correctly on its own, and wrapping it
 * anyway meant every note holding a Wikipedia link was rewritten the first time it was saved.
 *
 * The one whitespace exception is a YFM image SIZE suffix (`url =206x116`). That space is part of
 * the image syntax rather than part of the URL, both halves of this module read it back correctly,
 * and it is what this app itself writes for a sized image — so wrapping it rewrote the file for a
 * problem that wasn't there.
 */
// At least one dimension: `=x` is degenerate, and `fromMarkdown` deliberately REFUSES to read it
// as an image so the note falls back to source. Allowing it here made that refusal round-trip
// byte-identically, so the guard blessed it and the note opened with a literal `!` and a link.
const SIZED_IMAGE = /^\S+ =(?:\d+x\d*|\d*x\d+)$/;

export function encodeLinkDestination(href: string): string {
    if (SIZED_IMAGE.test(href)) return href;
    return /\s/.test(href) || !hasBalancedParens(href) ? `<${href}>` : href;
}

function hasBalancedParens(text: string): boolean {
    let depth = 0;
    for (const char of text) {
        if (char === '(') depth++;
        else if (char === ')' && --depth < 0) return false;
    }
    return depth === 0;
}

/**
 * A CommonMark autolink whose scheme is one `openExternalUrl` will actually follow. Anything else
 * (`file:`, `javascript:`, a bare domain) stays literal text, exactly as before.
 */
const AUTOLINK = /^<((?:https?|mailto|tel):[^<>\s]+)>/i;

/** Inline Markdown → the editor's inner HTML. Inverse of {@link inlineHtmlToMarkdown}. */
export function inlineMarkdownToHtml(markdown: string): string {
    return parseInline(markdown);
}

/** True at `index` when the character is not escaped by a preceding backslash. */
function isEscaped(text: string, index: number): boolean {
    let backslashes = 0;
    for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) backslashes++;
    return backslashes % 2 === 1;
}

function parseInline(text: string): string {
    let out = '';
    let i = 0;
    let plain = '';

    const flush = () => {
        out += escapeHtml(plain);
        plain = '';
    };

    while (i < text.length) {
        const char = text[i];

        // A line break inside one block's text — soft (plain newline, what we write) or hard
        // (backslash, which foreign files may use) — is the editor's <br>.
        if (char === '\n') {
            flush();
            out += '<br>';
            i++;
            continue;
        }

        if (char === '\\') {
            const next = text[i + 1];
            if (next === '\n') {
                flush();
                out += '<br>';
                i += 2;
                continue;
            }
            // CommonMark lets ANY ASCII punctuation be backslash-escaped, so unescape all of it.
            // A narrower set was actively harmful: a character it missed left the backslash as
            // literal text, and the serializer then escaped THAT — `\<` came back as `\\<` and
            // `\[\^1\]` as `\[\\^1\]`, visible backslashes the user never typed, multiplying on
            // every save.
            if (next !== undefined && /[!-/:-@[-`{-~]/.test(next)) {
                plain += next;
                i += 2;
                continue;
            }
            plain += char;
            i++;
            continue;
        }

        // A wiki link is opaque: its brackets are content, not link syntax. It gets a style-only
        // wrapper (see WIKI_LINK_CLASS) whose text is still the literal `[[Title]]`, so the editor
        // can colour it without the serializer having anything to undo.
        if (char === '[' && text[i + 1] === '[') {
            const end = text.indexOf(']]', i + 2);
            if (end !== -1) {
                const raw = text.slice(i, end + 2);
                // `[[]]` / `[[a]b]]` aren't links (same rule as wikiLinks.ts) — leave them as text.
                if (/^\[\[[^[\]\n]+\]\]$/.test(raw)) {
                    flush();
                    out += `<span class="${WIKI_LINK_CLASS}">${escapeHtml(raw)}</span>`;
                } else {
                    plain += raw;
                }
                i = end + 2;
                continue;
            }
        }

        // `{red}(text)` / `{bg:red}(text)` — a colour, the one piece of markup this app writes that
        // no other Markdown tool reads (see color.ts).
        if (char === '{') {
            const colored = matchColor(text, i);
            if (colored) {
                flush();
                out += `<span class="${colorClassFor(colored.color)}">${parseInline(colored.inner)}</span>`;
                i = colored.end;
                continue;
            }
        }

        if (char === '`') {
            const fence = /^`+/.exec(text.slice(i))![0];
            const close = text.indexOf(fence, i + fence.length);
            if (close !== -1) {
                flush();
                let body = text.slice(i + fence.length, close);
                // CommonMark: one leading AND trailing space is padding (it is what lets a span
                // start or end with a backtick), not content. The writer adds it for exactly that.
                if (body.length > 2 && body.startsWith(' ') && body.endsWith(' ')) {
                    body = body.slice(1, -1);
                }
                out += `<code>${escapeHtml(body)}</code>`;
                i = close + fence.length;
                continue;
            }
        }

        if (char === '<') {
            // Inline HTML the writer emits verbatim (`<u>`, `<br>`).
            const match = /^<(\/?)(u|br)\s*\/?>/i.exec(text.slice(i));
            if (match) {
                flush();
                out += match[2].toLowerCase() === 'br' ? '<br>' : match[1] ? '</u>' : '<u>';
                i += match[0].length;
                continue;
            }
            // CommonMark autolink: `<https://example.com>` renders as a real link. Restricted to the
            // schemes the app will actually open, so the editor's sanitizer can never strip the href
            // out from under a link the round-trip guard already blessed (a stripped href would
            // serialize back as `[text]()` and rewrite the file on the first keystroke).
            const autolink = AUTOLINK.exec(text.slice(i));
            if (autolink) {
                flush();
                const href = escapeHtml(autolink[1]);
                out += `<a href="${href}" data-autolink="" rel="noopener noreferrer">${href}</a>`;
                i += autolink[0].length;
                continue;
            }
        }

        if (char === '[') {
            const link = matchLink(text, i);
            if (link) {
                flush();
                const title = link.title ? ` title="${escapeHtml(link.title)}"` : '';
                out += `<a href="${escapeHtml(link.href)}"${title} rel="noopener noreferrer">${parseInline(link.label)}</a>`;
                i = link.end;
                continue;
            }
        }

        const yfm = matchYfmMark(text, i);
        if (yfm) {
            flush();
            out += `<${yfm.tag}>${parseInline(yfm.inner)}</${yfm.tag}>`;
            i = yfm.end;
            continue;
        }

        if (char === '*' || char === '~' || char === '_') {
            const emphasis = matchEmphasis(text, i);
            if (emphasis) {
                flush();
                out += `<${emphasis.tag}>${parseInline(emphasis.inner)}</${emphasis.tag}>`;
                i = emphasis.end;
                continue;
            }
        }

        plain += char;
        i++;
    }
    flush();
    return out;
}

const YFM_MARKS: Record<string, string> = {
    '==': 'mark',
    '++': 'ins',
    '##': 'samp',
    '~': 'sub',
    '^': 'sup',
};

export function matchYfmMark(text: string, start: number) {
    const char = text[start];
    if (!YFM_MARK_CHARS.includes(char ?? '') || !char || isEscaped(text, start)) return null;
    const marker = '~^'.includes(char) ? char : char + char;
    if (!text.startsWith(marker, start)) return null;
    if (text[start - 1] === char && !isEscaped(text, start - 1)) return null;
    if (text[start + marker.length] === char) return null;
    const from = start + marker.length;
    if (!text[from] || /\s/.test(text[from])) return null;
    for (let end = from; end < text.length; end++) {
        if (text[end] === '`' && !isEscaped(text, end)) {
            const fence = /^`+/.exec(text.slice(end))![0];
            const close = text.indexOf(fence, end + fence.length);
            end = (close === -1 ? end : close) + fence.length - 1;
            continue;
        }
        if (!text.startsWith(marker, end) || isEscaped(text, end)) continue;
        if (text[end - 1] === char || text[end + marker.length] === char) continue;
        const inner = text.slice(from, end);
        if (/\s$/.test(inner)) continue;
        if (marker.length === 1 && /\s/.test(inner)) return null;
        if (inner.includes('\n')) return null;
        return {tag: YFM_MARKS[marker], inner, end: end + marker.length};
    }
    return null;
}

interface ColorMatch {
    color: BlockColor;
    inner: string;
    end: number;
}

const COLOR_OPEN = /^\{([a-z:]+)\}\(/;

/**
 * Match `{red}(text)` starting at `start` (which must be the `{`).
 *
 * Parentheses are counted, not escaped — which is what the colour extension's own reader does, so
 * the two agree on where a wrapper ends. Content holding an unbalanced `)` therefore closes the
 * wrapper early in BOTH, which shifts the colour's extent by a character or two and writes back the
 * same bytes: a visible oddity, never a lost or rewritten word.
 */
function matchColor(text: string, start: number): ColorMatch | null {
    const open = COLOR_OPEN.exec(text.slice(start));
    if (!open) return null;
    const color = colorFromToken(open[1]);
    if (!color) return null;
    let depth = 1;
    let i = start + open[0].length;
    while (i < text.length) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')' && --depth === 0) {
            return {color, inner: text.slice(start + open[0].length, i), end: i + 1};
        }
        i++;
    }
    return null;
}

interface LinkMatch {
    label: string;
    href: string;
    /** CommonMark's optional link title — the `"…"` after the destination. */
    title?: string;
    end: number;
}

/** Match `[label](destination)` starting at `start` (which must be the `[`). */
function matchLink(text: string, start: number): LinkMatch | null {
    let depth = 0;
    let i = start;
    for (; i < text.length; i++) {
        if (isEscaped(text, i)) continue;
        if (text[i] === '[') depth++;
        else if (text[i] === ']') {
            depth--;
            if (depth === 0) break;
        }
    }
    if (depth !== 0 || text[i + 1] !== '(') return null;
    const destination = matchDestination(text, i + 2);
    if (!destination) return null;
    return {
        label: text.slice(start + 1, i),
        href: destination.href,
        title: destination.title,
        end: destination.end,
    };
}

/**
 * Read a link destination starting just after the `(`, returning the href and the index past the `)`.
 *
 * Two forms, and getting the first one wrong was silently destroying links. `encodeLinkDestination`
 * wraps any URL containing whitespace or parentheses in `<>` — so a naive `indexOf(')')` truncated
 * exactly the URLs the writer had gone out of its way to protect, leaving the tail (`>)`) behind as
 * literal body text. Wikipedia, JIRA and MSDN URLs routinely carry parens, and because the mangled
 * form re-serialized to a *different* mangled form, every save chewed further into the link.
 *
 * The bare form now balances nested parens instead of stopping at the first one, which is what
 * CommonMark does and what makes `…/Foo_(bar)` survive without the `<>` wrapper at all.
 */
function matchDestination(
    text: string,
    start: number,
): {href: string; title?: string; end: number} | null {
    let i = start;
    while (i < text.length && /\s/.test(text[i])) i++;

    if (text[i] === '<') {
        const close = text.indexOf('>', i + 1);
        if (close === -1) return null;
        const href = text.slice(i + 1, close);
        const tail = matchTitle(text, close + 1);
        if (!tail) return null;
        return {href, title: tail.title, end: tail.end};
    }

    let depth = 0;
    const from = i;
    for (; i < text.length; i++) {
        if (isEscaped(text, i)) continue;
        const char = text[i];
        if (char === '(') depth++;
        else if (char === ')') {
            if (depth === 0) {
                // The destination may be followed by a TITLE. Splitting it off here is what keeps
                // `[x](url "Title")` from folding the whole thing into the href — which then had a
                // space in it, so the writer wrapped it in `<>` and rewrote the link on every save.
                const raw = text.slice(from, i).trim();
                const quoted = /^(\S+)\s+"([^"]*)"$/.exec(raw);
                if (quoted) return {href: quoted[1], title: quoted[2], end: i + 1};
                return {href: raw, end: i + 1};
            }
            depth--;
        }
    }
    return null;
}

/** After a `<…>` destination: optional whitespace, an optional `"title"`, then the closing `)`. */
function matchTitle(text: string, start: number): {title?: string; end: number} | null {
    let i = start;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === '"') {
        const close = text.indexOf('"', i + 1);
        if (close === -1) return null;
        const title = text.slice(i + 1, close);
        let after = close + 1;
        while (after < text.length && /\s/.test(text[after])) after++;
        if (text[after] !== ')') return null;
        return {title, end: after + 1};
    }
    if (text[i] !== ')') return null;
    return {end: i + 1};
}

interface EmphasisMatch {
    tag: 'strong' | 'em' | 's';
    inner: string;
    end: number;
}

/** Match `**strong**`, `*em*`, `_em_`, or `~~strike~~` starting at `start`. */
function matchEmphasis(text: string, start: number): EmphasisMatch | null {
    const char = text[start];
    const double = text[start + 1] === char;
    const marker = double ? char + char : char;
    if (char === '~' && !double) return null; // single ~ is literal
    if (char === '_' && !double) {
        // Intra-word underscores are literal (matching the escape policy in escapeMarkdownText).
        const before = text[start - 1];
        if (before && /[\w]/.test(before)) return null;
    }
    const from = start + marker.length;
    if (text[from] === undefined || /\s/.test(text[from])) return null;
    let i = from;
    while (i < text.length) {
        const next = text.indexOf(marker, i);
        if (next === -1) return null;
        if (isEscaped(text, next)) {
            i = next + marker.length;
            continue;
        }
        if (/\s/.test(text[next - 1] ?? '')) {
            i = next + marker.length;
            continue;
        }
        let run = 0;
        while (text[next + run] === char) run++;
        // A closing run longer than this marker is shared with a NESTED span, and which end of it we
        // take decides who gets the surplus. Settle it by asking whether the content would be left
        // holding an unpaired marker:
        //
        //   `**bold *and italic***` — content `bold *and italic` has one unpaired `*`, so that `*`
        //   must close it: the outer `**` takes the LAST two markers.
        //   `**a***b*` — content `a` is balanced, so the surplus belongs to the span that FOLLOWS:
        //   the `**` takes the FIRST two and leaves a `*` to open the italic.
        //
        // Taking the last N unconditionally (the previous rule) got the second case wrong, closing
        // the bold one marker late: `<strong>a*</strong>b*`, a stray asterisk inside the bold and the
        // italic lost. Since that re-serialized to a *different* broken string, every save chewed
        // further in — three cycles turned all the formatting into literal asterisks.
        let unpaired = 0;
        for (let at = from; at < next; at++) {
            if (text[at] === char && !isEscaped(text, at)) unpaired++;
        }
        const closeAt =
            unpaired % 2 === 1 && run > marker.length ? next + run - marker.length : next;
        const tag = char === '~' ? 's' : double ? 'strong' : 'em';
        return {tag, inner: text.slice(from, closeAt), end: closeAt + marker.length};
    }
    return null;
}

/** Plain text of a block's inner HTML — for titles, previews, and table-free comparisons. */
export function inlineHtmlToText(html: string): string {
    return decodeEntities(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ''));
}

/**
 * Plain text of a block's inner HTML, preserving line structure — for CODE blocks, whose content is
 * literal text spread over real lines.
 *
 * {@link inlineHtmlToText} flattens a `<br>` to a space, which is right for a title or a preview and
 * catastrophic here: `Turn into ▸ Code` copies a paragraph's html verbatim, `<br>`s included, so
 * serializing through the flattening version collapsed a multi-line snippet onto one line and
 * autosaved it that way. Code blocks loaded from disk hold real newlines and were unaffected, which
 * is why the round trip looked stable while the edit path quietly destroyed line breaks.
 */
export function inlineHtmlToCodeText(html: string): string {
    return decodeEntities(
        html
            .replace(/<br\s*\/?>/gi, '\n')
            // The browser normalizes multi-line contentEditable content into wrappers; each boundary
            // is a line break, the same reading `inlineHtmlToMarkdown` gives them.
            .replace(/<\/(?:div|p)>/gi, '\n')
            .replace(/<[^>]*>/g, ''),
    ).replace(/\n$/, '');
}
