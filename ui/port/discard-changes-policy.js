(function (root, factory) {
    'use strict';
    const existing = root?.DiscardChangesPolicy;
    const api = existing || factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && !existing) root.DiscardChangesPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';
    const directReasons = new Set(['explicit', 'saved', 'force']);

    function needsConfirmation(reason, dirty) {
        return Boolean(dirty) && !directReasons.has(String(reason || 'programmatic'));
    }

    async function request({
        reason = 'programmatic', dirty = false, parent = null,
        title = '放弃本次修改？', message = '尚未保存的修改将被放弃。',
        confirmText = '放弃修改', cancelText = '返回编辑', fallbackMessage = message || title
    } = {}) {
        if (!needsConfirmation(reason, dirty)) return true;
        return new Promise(resolve => {
            let settled = false;
            const finish = value => { if (!settled) { settled = true; resolve(value); } };
            const shown = root?.showConfirmModal?.(title, message, confirmText, '', () => finish(true), {
                parent, cancelText, onCancel: () => finish(false)
            });
            if (shown !== false && typeof root?.showConfirmModal === 'function') return;
            finish(Boolean(root?.confirm?.(fallbackMessage)));
        });
    }

    return { needsConfirmation, request };
});
