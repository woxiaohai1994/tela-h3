(function (root) {
    'use strict';
    // One short-lived lock per parameter gesture. Ordinary painting never locks.
    root.BrushPointerLock = {
        begin(element, { onMove, onEnd }) {
            const doc = element.ownerDocument;
            if (!doc || !element.requestPointerLock || doc.pointerLockElement) return null;
            let active = true, pending = true, acquired = false, dx = 0, dy = 0;
            const remove = () => {
                doc.removeEventListener('pointerlockchange', changed);
                doc.removeEventListener('pointerlockerror', failed);
                doc.removeEventListener('mousemove', moved, true);
                doc.removeEventListener('mouseup', released, true);
            };
            const finish = () => {
                if (!active) return;
                active = false;
                if (doc.pointerLockElement === element) doc.exitPointerLock();
                if (!pending) remove();
                onEnd();
            };
            const changed = () => {
                if (doc.pointerLockElement === element) {
                    pending = false;
                    acquired = true;
                    if (!active) { doc.exitPointerLock(); remove(); }
                } else if (acquired) { finish(); remove(); }
            };
            const failed = () => { pending = false; remove(); };
            const moved = event => {
                if (!active || doc.pointerLockElement !== element) return;
                event.preventDefault(); event.stopImmediatePropagation();
                dx += Number(event.movementX) || 0; dy += Number(event.movementY) || 0;
                onMove(dx, dy, event);
            };
            const released = event => {
                if (!active || doc.pointerLockElement !== element) return;
                event.preventDefault(); event.stopImmediatePropagation();
                finish();
            };
            doc.addEventListener('pointerlockchange', changed);
            doc.addEventListener('pointerlockerror', failed);
            doc.addEventListener('mousemove', moved, true);
            doc.addEventListener('mouseup', released, true);
            const session = {
                get locked() { return acquired; },
                get pending() { return pending; },
                dispose() {
                    active = false;
                    if (doc.pointerLockElement === element) doc.exitPointerLock();
                    // Keep the change listener until a delayed grant can be released.
                    if (!pending) remove();
                }
            };
            try {
                const request = element.requestPointerLock();
                request?.then?.(changed, failed);
            } catch { failed(); }
            return session;
        }
    };
})(typeof window === 'undefined' ? globalThis : window);
