import transform from '@diplodoc/transform';
import {fireEvent, screen} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';

import {openExternalUrl} from '../openExternal';
import {renderWithProviders} from '../test/render';

import {
    NotePreview,
    withBlockColors,
    withCallouts,
    withToggleCuts,
    withWikiLinks,
} from './NotePreview';

// Default export is a vi.fn() so individual tests can delegate to the real
// transform or force a throw; the module is otherwise driven by the real impl.
// (vi.mock is hoisted above the imports above by Vitest.)
vi.mock('@diplodoc/transform', () => ({default: vi.fn()}));
// Link clicks must route through the external opener (never navigate the page).
vi.mock('../openExternal', () => ({openExternalUrl: vi.fn()}));

const transformMock = vi.mocked(transform);

async function realTransform() {
    const actual = await vi.importActual<{default: typeof transform}>('@diplodoc/transform');
    return actual.default;
}

function requireBody(container: HTMLElement): HTMLElement {
    const body = container.querySelector<HTMLElement>('.note-preview__body');
    expect(body).not.toBeNull();
    return body as HTMLElement;
}

describe('NotePreview', () => {
    it('keeps nested Markdown and code safe inside YFM marks', async () => {
        transformMock.mockImplementation(await realTransform());
        const {container} = renderWithProviders(
            <NotePreview markup={'==**bold** and <script>alert(1)</script>==\n\n`==code==`'} />,
        );
        const body = requireBody(container);
        expect(body.querySelector('mark strong')?.textContent).toBe('bold');
        expect(body.querySelector('script')).toBeNull();
        expect(body.querySelector('code')?.textContent).toBe('==code==');
    });
    it.each([
        ['{% note info "Title" %}\n\nBody\n\n{% endnote %}', '.yfm-note'],
        [
            '{% list tabs %}\n\n- First\n\n  One\n\n- Second\n\n  Two\n\n{% endlist %}',
            '[role="tab"]',
        ],
        [
            '{% file src="https://example.com/report.pdf" name="Report" %}',
            'a[href="https://example.com/report.pdf"]',
        ],
        ['#|\n|| a | b ||\n|| c | d ||\n|#', 'table'],
        ['Term\n: Definition', 'dl'],
        ['==marked==', 'mark'],
        ['++underlined++', 'ins'],
        ['H~2~O', 'sub'],
        ['x^2^', 'sup'],
        ['##monospace##', 'samp'],
    ])('renders the existing YFM construct %s', async (markup, selector) => {
        transformMock.mockImplementation(await realTransform());
        const {container} = renderWithProviders(<NotePreview markup={markup} />);
        expect(requireBody(container).querySelector(selector)).not.toBeNull();
    });

    it('renders markup as HTML inside the preview body', async () => {
        transformMock.mockImplementation(await realTransform());

        const {container} = renderWithProviders(<NotePreview markup="# Hi" />);

        const heading = requireBody(container).querySelector('h1');
        expect(heading).not.toBeNull();
        expect(heading?.textContent).toContain('Hi');
    });

    it('draws <br> in a table cell as a line break, not as text', async () => {
        transformMock.mockImplementation(await realTransform());

        const {container} = renderWithProviders(
            <NotePreview markup={'| h |\n| --- |\n| one<br>two |\n\n`<br>` stays code'} />,
        );

        const cell = requireBody(container).querySelector('td');
        expect(cell?.querySelector('br')).not.toBeNull();
        expect(cell?.textContent).not.toContain('<br>');
        expect(requireBody(container).querySelector('code')?.textContent).toBe('<br>');
    });

    it('escapes raw <script> so no script element is created', async () => {
        transformMock.mockImplementation(await realTransform());

        const {container} = renderWithProviders(<NotePreview markup="<script>alert(1)</script>" />);

        const body = requireBody(container);
        expect(body.querySelector('script')).toBeNull();
        // The literal text survives, just escaped to a harmless string.
        expect(body.textContent).toContain('<script>alert(1)</script>');
    });

    it('sanitizes an onerror handler off raw <img>', async () => {
        transformMock.mockImplementation(await realTransform());

        const {container} = renderWithProviders(
            <NotePreview markup="<img src=x onerror=alert(1)>" />,
        );

        const body = requireBody(container);
        // The raw tag is escaped to text, so no live <img> element exists at all;
        // were one rendered, it must not carry an onerror handler attribute.
        const img = body.querySelector('img');
        expect(img?.getAttribute('onerror') ?? null).toBeNull();
        // No DOM node ends up with a live onerror attribute (escaped text is fine).
        expect(body.querySelector('[onerror]')).toBeNull();
    });

    it('renders [[wiki links]] in the preview body as bracket-less link spans', async () => {
        transformMock.mockImplementation(await realTransform());

        const {container} = renderWithProviders(<NotePreview markup="See [[Roadmap]] here" />);

        const body = requireBody(container);
        expect(body.querySelector('.wiki-link')?.textContent).toBe('Roadmap');
        expect(body.textContent).not.toContain('[[');
    });

    it('shows an error message instead of a blank body when transform throws', () => {
        transformMock.mockImplementationOnce(() => {
            throw new Error('boom');
        });

        const {container} = renderWithProviders(<NotePreview markup="# anything" />);

        expect(container.querySelector('.note-preview__body')).toBeNull();
        expect(screen.getByText(/Couldn.t render/)).toBeInTheDocument();
    });

    it('linkifies bare URLs with an explicit scheme', async () => {
        transformMock.mockImplementation(await realTransform());

        const {container} = renderWithProviders(
            <NotePreview markup="see https://example.com/docs for more" />,
        );

        const link = requireBody(container).querySelector('a[href="https://example.com/docs"]');
        expect(link).not.toBeNull();
        expect(link?.textContent).toBe('https://example.com/docs');
    });

    it('never fuzzy-links bare domains (a `Notes.md` mention is text, not a link)', async () => {
        transformMock.mockImplementation(await realTransform());

        const {container} = renderWithProviders(
            <NotePreview markup="rename Notes.md and mail me@example.com about clck.ru/M9iCj" />,
        );

        const body = requireBody(container);
        // .md and .ru are real TLDs — with fuzzy matching all three would become links (and the
        // editor's identical linkify would then rewrite them on disk).
        expect(body.querySelector('a')).toBeNull();
        expect(body.textContent).toContain('Notes.md');
    });

    it('routes link clicks through the external opener instead of navigating', async () => {
        transformMock.mockImplementation(await realTransform());

        const {container} = renderWithProviders(
            <NotePreview markup="[docs](https://example.com/docs)" />,
        );

        const link = requireBody(container).querySelector('a[href="https://example.com/docs"]');
        expect(link).not.toBeNull();
        const click = fireEvent.click(link as HTMLAnchorElement);
        // preventDefault fired (fireEvent returns false) — the surface never navigates…
        expect(click).toBe(false);
        // …and the URL went to the shared opener (OS browser on desktop, new tab on web).
        expect(vi.mocked(openExternalUrl)).toHaveBeenCalledWith('https://example.com/docs');
    });

    it('hands the opener the LITERAL href, so a relative path stays swallowed', async () => {
        transformMock.mockImplementation(await realTransform());

        const {container} = renderWithProviders(<NotePreview markup="[local](foo/bar.md)" />);

        const link = requireBody(container).querySelector('a[href="foo/bar.md"]');
        expect(link).not.toBeNull();
        const click = fireEvent.click(link as HTMLAnchorElement);
        expect(click).toBe(false);
        // The literal (relative) href reaches the opener, which rejects non-absolute URLs —
        // `target.href` would instead resolve it against the document base into an openable
        // http(s) URL and pop a junk tab.
        expect(vi.mocked(openExternalUrl)).toHaveBeenCalledWith('foo/bar.md');
    });
});

describe('editor blocks the YFM renderer cannot read', () => {
    it('re-spells a <details> toggle as a cut and reports whether it is open', () => {
        const source = '<details open>\n<summary>Title</summary>\n\nBody\n\n</details>';
        const {markup, open} = withToggleCuts(source);
        expect(markup).toBe('{% cut "Title" %}\n\nBody\n\n{% endcut %}');
        expect(open).toEqual([true]);
    });

    it('gives an empty toggle a body, so it renders and the open states stay aligned', () => {
        const source =
            '<details open>\n<summary>Empty</summary>\n\n</details>\n\n<details>\n<summary>Closed</summary>\n\nBody\n\n</details>';
        const {markup, open} = withToggleCuts(source);
        expect(open).toEqual([true, false]);
        expect(markup.match(/\{% cut/g)).toHaveLength(2);
        expect(markup).toContain('{% cut "Empty" %}\n\n&nbsp;\n\n{% endcut %}');
    });

    it('leaves a note the block model cannot hold as written', () => {
        const source = '---\ntitle: x\n---\n\n<details>\n<summary>T</summary>\n\nB\n\n</details>';
        expect(withToggleCuts(source).markup).toBe(source);
    });

    it('draws an Obsidian callout as an icon beside its text', () => {
        const html = withCallouts(
            '<blockquote>\n<p>[!warning] Careful<br>\nhere</p>\n</blockquote>',
        );
        expect(html).toContain('class="note-preview-callout" data-callout="warning"');
        expect(html).toContain('⚠️');
        expect(html).not.toContain('[!warning]');
        expect(html).toContain('Careful<br>');
    });

    it('drops the marker line when it carries no text', () => {
        const html = withCallouts('<blockquote>\n<p>[!note]<br>\nBody</p>\n</blockquote>');
        expect(html).toContain('<p>Body</p>');
    });
});

describe('withBlockColors', () => {
    const bg = '<span class="yfm-colorify yfm-colorify--bg:red">';

    it('moves a colour covering a whole block onto the block', () => {
        expect(withBlockColors(`<ul><li>${bg}Item</span></li></ul>`)).toBe(
            '<ul><li class="yfm-colorify yfm-colorify--bg:red gn-block-color">Item</li></ul>',
        );
        expect(withBlockColors(`<p>${bg}one</span><br>\n${bg}two</span></p>`)).toBe(
            '<p class="yfm-colorify yfm-colorify--bg:red gn-block-color">one<br>\ntwo</p>',
        );
    });

    it("keeps a parent item's colour off its nested list", () => {
        const html = `<ul><li>${bg}Parent</span><ul><li>Child</li></ul></li></ul>`;
        expect(withBlockColors(html)).toBe(html);
    });

    it('leaves a colour over part of a block inline', () => {
        const html = `<p>Some ${bg}words</span> here</p>`;
        expect(withBlockColors(html)).toBe(html);
    });
});

describe('withWikiLinks', () => {
    it('renders [[wiki links]] as bracket-less link spans, preserving surrounding text', () => {
        const out = withWikiLinks('<p>See [[Roadmap]] here</p>');
        expect(out).toContain('<span class="wiki-link">Roadmap</span>');
        expect(out).not.toContain('[[');
        expect(out).toContain('See ');
        expect(out).toContain(' here');
    });

    it('handles several links in one block', () => {
        const out = withWikiLinks('<p>[[A]] and [[B]]</p>');
        expect(out.match(/class="wiki-link"/g) ?? []).toHaveLength(2);
    });

    it('leaves links inside code / pre / existing anchors untouched', () => {
        expect(withWikiLinks('<p><code>[[A]]</code></p>')).toContain('<code>[[A]]</code>');
        expect(withWikiLinks('<pre>[[A]]</pre>')).toContain('<pre>[[A]]</pre>');
        expect(withWikiLinks('<a href="x">[[A]]</a>')).toContain('>[[A]]</a>');
    });

    it('returns the HTML unchanged when there are no wiki links', () => {
        const html = '<p>nothing to see</p>';
        expect(withWikiLinks(html)).toBe(html);
    });
});
