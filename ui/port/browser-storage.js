(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) module.exports = factory;
    if (root?.document && !root.BrowserStorage) root.BrowserStorage = factory(root);
})(typeof window === 'undefined' ? null : window, function createBrowserStorage(env) {
    'use strict';
    // Only disposable list caches may be evicted. Drafts, upload ownership and
    // authentication are deliberately absent from this allowlist.
    const CACHE_BUDGET = 768 * 1024;
    const CACHE_ENTRY_BUDGET = 192 * 1024;
    const CACHE_TTL = 10 * 60 * 1000;
    const memory = new Map(), issues = new Map(), retries = new Map();
    const visibleIssues = new Map(), seenNotices = new Set();
    const NOTICE_PREFIX = 'browser-storage:notice-seen:v1:';
    const preferences = new Set([
        'adminSidebarWidth', 'adminSidebarCollapsed', 'modelSettingsNavWidth', 'modelSettingsNavCollapsed',
        'ai-image-agent-navigation-width', 'ai-image-agent-launcher-position', 'image-cache-limit-bytes',
        'ai-image-navbar-layout', 'ai-image-first-paint-visibility', 'ai-image-waterfall-first-paint-window',
        'ai-image-help-guide-page-size',
        'dsh.trajectory.duration', 'dsh.trajectory.jsonStringWrapping',
        'currentGenerateMode', 'aiAppSidebarCollapsed', 'pinnedAiApps', 'aiAppSidebarOrder',
        'favoriteAiModels', 'project_image_view_mode_v1', 'openProjectTabIds_v1', 'activeProjectTabId_v1',
        'sessionId', 'username', 'userId', 'nickname', 'avatar', 'editorSaveMode',
        'promptEditorFontSize', 'promptDiffFontSize', 'promptFindScope', 'promptDiffMode', 'referenceBadgePercent',
        'promptShowDeleted', 'promptSentenceThreshold', 'translateService', 'gridColumns',
        'tabExpanderMode', 'studio_theme', 'canvas_theme', 'iw-theme', 'iw-auto-restore-tabs',
        'aiAppSelectorType', 'recentAiApps', 'comfy:create-workflow-id',
        'id4_accordion_collapsed', 'id4_ai_output_lang', 'rememberedUsername',
        'studio_lang', 'studio_ui_scale_mode', 'canvasSortMode', 'canvas_quick_toolbar_collapsed',
        'canvas_local_viewports_v1', 'quick-image-edit:selected-target-v1', 'theme', 'brushWidth', 'localEditBrushSize', 'localEditBrushFeather', 'localEditBrushHardness',
        'imageEditorBrushColor', 'imageEditorBrushOpacity', 'imageEditorBrushPercent', 'imageEditorBrushArrowStyle'
    ]);
    const isPreference = key => preferences.has(key) || /^(ai-image-(?:workspace|ai-app-sidebar|current-workbench|tool-project|gallery-)|project-folder:|promptTextareaHeight:|comfy-queue-column-widths:|comfy:image-batch:|comfy:prompt-segment:)/.test(key);
    const isVideoCatalog = key => key === 'site_video_catalog_v2' || key.startsWith('video_catalog_v1:');
    const isCache = key => isVideoCatalog(key) || /^(img_cache_v\d+_|community_cache_v\d+(?::|$))/.test(key);
    const ttlFor = key => isVideoCatalog(key) ? 24 * 60 * 60 * 1000 : CACHE_TTL;
    const bytes = (key, value) => (key.length + value.length) * 2; // conservative UTF-16 budget, not a browser quota probe
    const pageId = env.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let notice, noticeTimer, scheduled = false;
    function raw() { return env.localStorage; }
    function hideNotice() {
        visibleIssues.clear();
        if (noticeTimer != null) env.clearTimeout?.(noticeTimer);
        noticeTimer = null; notice?.remove(); notice = null;
    }
    function markNotice(key) {
        if (seenNotices.has(key)) return false;
        seenNotices.add(key);
        try {
            if (env.sessionStorage?.getItem(NOTICE_PREFIX + key)) return false;
            env.sessionStorage?.setItem(NOTICE_PREFIX + key, '1');
        } catch (_) { /* Only the current-page suppression is available. */ }
        return true;
    }
    function draw() {
        scheduled = false;
        if (!env.document?.body) return;
        if (!visibleIssues.size) { hideNotice(); return; }
        if (!notice) {
            notice = env.document.createElement('div');
            notice.setAttribute('role', 'status');
            notice.style.cssText = 'position:fixed;bottom:16px;left:16px;max-width:min(480px,90vw);max-height:35vh;overflow:auto;padding:12px 16px;border:1px solid #b7791f;border-radius:8px;background:#fff8e6;color:#563b10;z-index:2147483000;font:14px/1.5 var(--font-ui, sans-serif)';
            env.document.body.appendChild(notice);
            noticeTimer = env.setTimeout?.(hideNotice, 3000);
        }
        notice.textContent = [...new Set(visibleIssues.values())].join(' ');
        if ([...visibleIssues.keys()].some(key => retries.has(key))) {
            const retry = env.document.createElement('button'); retry.type = 'button'; retry.textContent = '重试保存';
            retry.style.cssText = 'margin-left:8px;font:inherit;cursor:pointer';
            retry.addEventListener('click', () => { maintain(0, '', true); void retrySaves(); });
            notice.appendChild(retry);
        }
        const close = env.document.createElement('button'); close.type = 'button'; close.textContent = '关闭';
        close.style.cssText = 'margin-left:8px;font:inherit;cursor:pointer';
        close.setAttribute('aria-label', '关闭提示');
        close.title = '仅关闭提示，不取消后台重试';
        close.addEventListener('click', hideNotice);
        notice.appendChild(close);
    }

    function refreshNotice() {
        if (!scheduled && env.setTimeout) { scheduled = true; env.setTimeout(draw, 0); }
    }
    function issue(key, message = '部分内容尚未保存，请保留当前页面，释放缓存空间后重试。', retry) {
        issues.set(key, message); if (retry) retries.set(key, retry);
        if (visibleIssues.has(key) || markNotice(key)) visibleIssues.set(key, message);
        refreshNotice();
    }
    function resolved(key) { issues.delete(key); retries.delete(key); visibleIssues.delete(key); refreshNotice(); }
    let retrying = false;
    async function retrySaves() {
        if (retrying) return;
        retrying = true;
        try { for (const retry of [...retries.values()]) { try { await retry(); } catch (_) {} } }
        finally { retrying = false; }
    }
    function cacheEntries() {
        const storage = raw(), entries = [];
        for (let i = 0; i < storage.length; i++) {
            const key = storage.key(i);
            if (!key || !isCache(key)) continue;
            const value = storage.getItem(key) || '';
            let ts = 0;
            try { ts = Number(JSON.parse(value).ts) || 0; } catch (_) {}
            entries.push({ key, size: bytes(key, value), ts });
        }
        return entries.sort((a, b) => a.ts - b.ts);
    }
    function maintain(reserve = 0, except = '', force = false) {
        let released = 0;
        try {
            const entries = cacheEntries();
            let total = entries.filter(entry => entry.key !== except).reduce((sum, entry) => sum + entry.size, 0);
            for (const entry of entries) {
                if (entry.key === except) continue;
                if (force || !entry.ts || Date.now() - entry.ts >= ttlFor(entry.key) || total + reserve > CACHE_BUDGET) {
                    raw().removeItem(entry.key); total -= entry.size; released += entry.size;
                }
            }
        } catch (_) { /* unavailable storage must not block application startup */ }
        return released;
    }
    function setItem(key, input) {
        key = String(key); const value = String(input), cache = isCache(key), preference = isPreference(key);
        if (cache) {
            if (bytes(key, value) > CACHE_ENTRY_BUDGET) { try { raw().removeItem(key); } catch (_) {} return false; }
            maintain(bytes(key, value), key);
        }
        try {
            raw().setItem(key, value); memory.delete(key); resolved(key); return true;
        } catch (error) {
            if (error?.name === 'QuotaExceededError' || error?.code === 22 || error?.code === 1014) {
                maintain(0, key, true);
                try { raw().setItem(key, value); memory.delete(key); resolved(key); return true; } catch (retryError) { error = retryError; }
            }
            if (cache) return false;
            if (preference) { memory.set(key, value); return false; }
            issue(key);
            throw error; // ownership/retry code must never mistake memory for durable storage
        }
    }
    function getItem(key) {
        key = String(key);
        if (isPreference(key) && memory.has(key)) return memory.get(key);
        try {
            const value = raw().getItem(key);
            if (value && isCache(key)) {
                let ts = 0; try { ts = Number(JSON.parse(value).ts) || 0; } catch (_) {}
                if (!ts || Date.now() - ts >= ttlFor(key)) { raw().removeItem(key); return null; }
            }
            return value;
        } catch (error) {
            if (isPreference(key) || isCache(key)) return null;
            throw error;
        }
    }
    const local = { getItem, setItem,
        removeItem(key) {
            memory.delete(String(key));
            try { raw().removeItem(key); resolved(key); }
            catch (error) { if (!isPreference(String(key)) && !isCache(String(key))) { issue(key); throw error; } }
        },
        key: index => raw().key(index), get length() { return raw().length; }
    };
    function accountKey(key, userId = env.currentUser?.id ?? env.currentUser?.userId) {
        return `${key}:account:${encodeURIComponent(String(userId || 'anonymous'))}`;
    }
    // Transient, tab-scoped native UI data (currently Excel's copy fallback).
    // Preserve native storage failure semantics; never promote clipboard text
    // to durable local storage, evict drafts, or claim an in-memory save.
    const sessionKey = key => accountKey(`browser-storage:session:${String(key)}`);
    const session = {
        // These receipts already include the submitting account. Keep their
        // original tab keys so a refresh or upgrade can reconcile an accepted job.
        batchReceipt(kind, owner, project, destination) {
            const key = kind === 'canvas' ? ['image-batch', owner, project, destination].join(':')
                : JSON.stringify(['editor-image-batch', owner, project, destination]);
            return {
                read: () => env.sessionStorage.getItem(key),
                save: id => env.sessionStorage.setItem(key, id),
                clear: () => env.sessionStorage.removeItem(key)
            };
        },
        getItem: key => env.sessionStorage.getItem(sessionKey(key)),
        setItem: (key, value) => env.sessionStorage.setItem(sessionKey(key), String(value)),
        removeItem: key => env.sessionStorage.removeItem(sessionKey(key))
    };

    // Disposable rendition bytes have their own database, separate from drafts.
    // The caller owns current authorization; persisted bytes never grant access.
    const IMAGE_CACHE_LIMIT = 2 * 1024 ** 3;
    let imageDb;
    function imageLimit() {
        const saved = local.getItem('image-cache-limit-bytes');
        const limit = saved === null ? IMAGE_CACHE_LIMIT : Number(saved);
        return Number.isSafeInteger(limit) && limit >= 0 ? limit : IMAGE_CACHE_LIMIT;
    }
    function openImageDb() {
        if (!env.indexedDB) return Promise.resolve(null);
        if (!imageDb) imageDb = new Promise((resolve, reject) => {
            const request = env.indexedDB.open('ai-image-rendition-cache-v1', 1);
            request.onupgradeneeded = () => {
                const store = request.result.createObjectStore('images', { keyPath: 'id' });
                store.createIndex('owner', 'owner');
                store.createIndex('record', ['owner', 'record']);
                store.createIndex('lastUsed', 'lastUsed');
                request.result.createObjectStore('blobs', { keyPath: 'id' });
                request.result.createObjectStore('metadata', { keyPath: 'key' });
            };
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => { db.close(); imageDb = null; };
                resolve(db);
            };
        });
        return imageDb;
    }
    const imageRequest = request => new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    async function imageTransaction(mode, work, fallback) {
        try {
            const db = await openImageDb();
            if (!db) return fallback;
            const tx = db.transaction(['images', 'blobs', 'metadata'], mode);
            const finished = new Promise(resolve => {
                tx.oncomplete = () => resolve(true);
                tx.onabort = () => resolve(false);
            });
            const result = await work(tx).catch(error => {
                if (!tx.error) tx.abort();
                throw error;
            });
            return await finished ? result : fallback;
        } catch (_) { return fallback; } // Cache failure must not become an unsaved draft.
    }
    const imageUsage = tx => imageRequest(tx.objectStore('metadata').get('totals'))
        .then(value => value || { key: 'totals', bytes: 0, entries: 0, owners: {} });
    function changeImageUsage(usage, entry, direction) {
        const ownerKey = 'owner:' + entry.owner;
        const own = usage.owners[ownerKey] ||= { bytes: 0, entries: 0 };
        usage.bytes += direction * entry.bytes; usage.entries += direction;
        own.bytes += direction * entry.bytes; own.entries += direction;
        if (!own.entries) delete usage.owners[ownerKey];
    }
    function pruneImages(tx, usage, target, keep) {
        return new Promise((resolve, reject) => {
            const request = tx.objectStore('images').index('lastUsed').openCursor();
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor || usage.bytes <= target) return resolve();
                if (cursor.primaryKey !== keep) {
                    changeImageUsage(usage, cursor.value, -1);
                    cursor.delete();
                    tx.objectStore('blobs').delete(cursor.primaryKey);
                }
                cursor.continue();
            };
        });
    }
    const images = {
        async get(owner, key) {
            if (!owner || !key || !imageLimit()) return null;
            return imageTransaction('readwrite', async tx => {
                const store = tx.objectStore('images'), id = JSON.stringify([String(owner), String(key)]);
                const [entry, bytes] = await Promise.all([
                    imageRequest(store.get(id)), imageRequest(tx.objectStore('blobs').get(id))
                ]);
                if (!entry) return null;
                entry.lastUsed = Date.now();
                store.put(entry);
                return bytes.blob;
            }, null);
        },
        async put(owner, { key, record, version, blob }) {
            const BlobType = env.Blob || globalThis.Blob;
            if (!owner || !key || !record || !BlobType || !(blob instanceof BlobType)
                || !blob.size || !imageLimit()) return false;
            const entry = { id: JSON.stringify([String(owner), String(key)]), owner: String(owner),
                key: String(key), record: String(record), version: String(version || ''),
                bytes: blob.size, lastUsed: Date.now() };
            return imageTransaction('readwrite', async tx => {
                const store = tx.objectStore('images'), usage = await imageUsage(tx), limit = imageLimit();
                if (!limit || entry.bytes > limit) return false;
                const previous = await imageRequest(store.get(entry.id));
                if (previous) changeImageUsage(usage, previous, -1);
                store.put(entry);
                tx.objectStore('blobs').put({ id: entry.id, blob });
                changeImageUsage(usage, entry, 1);
                if (usage.bytes > limit) await pruneImages(tx, usage, Math.max(entry.bytes, Math.floor(limit * 0.8)), entry.id);
                tx.objectStore('metadata').put(usage);
                return true;
            }, false);
        },
        async remove(owner, record) {
            if (!owner || !record) return false;
            return imageTransaction('readwrite', async tx => {
                const usage = await imageUsage(tx);
                const request = tx.objectStore('images').index('record').openCursor([String(owner), String(record)]);
                await new Promise((resolve, reject) => {
                    request.onerror = () => reject(request.error);
                    request.onsuccess = () => {
                        const cursor = request.result;
                        if (!cursor) return resolve();
                        changeImageUsage(usage, cursor.value, -1); cursor.delete();
                        tx.objectStore('blobs').delete(cursor.primaryKey); cursor.continue();
                    };
                });
                tx.objectStore('metadata').put(usage);
                return true;
            }, false);
        },
        async clearOwner(owner) {
            if (!owner) return false;
            return imageTransaction('readwrite', async tx => {
                const usage = await imageUsage(tx), request = tx.objectStore('images').index('owner').openCursor(String(owner));
                await new Promise((resolve, reject) => {
                    request.onerror = () => reject(request.error);
                    request.onsuccess = () => {
                        const cursor = request.result;
                        if (!cursor) return resolve();
                        changeImageUsage(usage, cursor.value, -1); cursor.delete();
                        tx.objectStore('blobs').delete(cursor.primaryKey); cursor.continue();
                    };
                });
                tx.objectStore('metadata').put(usage);
                return true;
            }, false);
        },
        async configure({ maxBytes }) {
            if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) return { ...await images.diagnostics(), saved: false };
            const saved = local.setItem('image-cache-limit-bytes', String(maxBytes));
            await imageTransaction('readwrite', async tx => {
                if (!maxBytes) {
                    tx.objectStore('images').clear(); tx.objectStore('blobs').clear(); tx.objectStore('metadata').clear();
                } else {
                    const usage = await imageUsage(tx);
                    if (usage.bytes > maxBytes) await pruneImages(tx, usage, Math.floor(maxBytes * 0.8));
                    tx.objectStore('metadata').put(usage);
                }
                return true;
            }, false);
            return { ...await images.diagnostics(), saved };
        },
        async diagnostics(owner) {
            const maxBytes = imageLimit();
            return imageTransaction('readonly', async tx => {
                const usage = await imageUsage(tx), own = owner === undefined ? usage : usage.owners['owner:' + String(owner)];
                return { available: true, bytes: own?.bytes || 0, totalBytes: usage.bytes, maxBytes, entries: own?.entries || 0 };
            }, { available: false, bytes: 0, totalBytes: 0, maxBytes, entries: 0 });
        }
    };
    env.addEventListener?.('beforeunload', event => {
        if (issues.size) { event.preventDefault(); event.returnValue = ''; }
    });
    env.addEventListener?.('storage', event => { if (event.key) memory.delete(event.key); });
    env.addEventListener?.('online', () => { void retrySaves(); });
    env.document?.addEventListener?.('DOMContentLoaded', () => { maintain(); draw(); });
    if (env.document?.readyState !== 'loading') maintain();
    return { local, session, images, accountKey, pageId, issue, resolved,
        clearCaches: () => maintain(0, '', true), maintain,
        diagnostics() {
            try { const entries = cacheEntries(); return { cacheEntries: entries.length, estimatedCacheBytes: entries.reduce((sum, entry) => sum + entry.size, 0), cacheBudgetBytes: CACHE_BUDGET, pendingSaves: issues.size, available: true }; }
            catch (_) { return { available: false, pendingSaves: issues.size }; }
        }
    };
});
