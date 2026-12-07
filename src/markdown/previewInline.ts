import {matchYfmMark} from './inline';

interface InlineState {
    src: string;
    pos: number;
    posMax: number;
    tokens: unknown[];
    env: unknown;
    md: {inline: {parse(text: string, md: unknown, env: unknown, tokens: unknown[]): void}};
    push(type: string, tag: string, nesting: number): unknown;
}

export function previewInline(md: {
    inline: {
        ruler: {
            before(
                name: string,
                rule: string,
                parse: (state: InlineState, silent: boolean) => boolean,
            ): void;
        };
    };
}): void {
    // `<br>` is how a line break inside a table cell is written (a row is one line of the file).
    // The transform escapes raw HTML, so without this the tag would show as text.
    md.inline.ruler.before('emphasis', 'gravity_line_break', (state, silent) => {
        if (state.src.charCodeAt(state.pos) !== 0x3c /* < */) return false;
        const match = /^<br\s*\/?>/i.exec(state.src.slice(state.pos, state.pos + 8));
        if (!match) return false;
        if (!silent) state.push('hardbreak', 'br', 0);
        state.pos += match[0].length;
        return true;
    });

    md.inline.ruler.before('emphasis', 'gravity_yfm_marks', (state, silent) => {
        const match = matchYfmMark(state.src, state.pos);
        if (!match || match.end > state.posMax) return false;
        if (!silent) {
            state.push('gravity_yfm_open', match.tag, 1);
            state.md.inline.parse(match.inner, state.md, state.env, state.tokens);
            state.push('gravity_yfm_close', match.tag, -1);
        }
        state.pos = match.end;
        return true;
    });
}
