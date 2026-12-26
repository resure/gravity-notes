import {useRef} from 'react';

export interface MenuAnchor {
    getBoundingClientRect: () => DOMRect;
}

// Floating UI keeps the cursor anchor until the popup remounts.
export function useMenuAnchorKey(anchor: MenuAnchor | undefined): 'button' | 'cursor' {
    const kind = useRef<'button' | 'cursor'>('button');
    if (anchor) kind.current = anchor instanceof Element ? 'button' : 'cursor';
    return kind.current;
}
