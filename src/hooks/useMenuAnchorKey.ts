import {useRef} from 'react';

export interface MenuAnchor {
    getBoundingClientRect: () => DOMRect;
}

/**
 * The `key` for a menu shared by ⋯ buttons (a real element) and right-clicks (a virtual element at
 * the cursor). Once floating-ui has been given a virtual anchor it ignores real ones, so the ⋯ menu
 * would open where the last right-click was; changing the key gives each kind a popup of its own.
 * While the menu is closed (no anchor) the key stays put, so the closing popup can animate out.
 */
export function useMenuAnchorKey(anchor: MenuAnchor | undefined): 'button' | 'cursor' {
    const kind = useRef<'button' | 'cursor'>('button');
    if (anchor) kind.current = anchor instanceof Element ? 'button' : 'cursor';
    return kind.current;
}
