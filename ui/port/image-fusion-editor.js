(function (global) {
    'use strict';
    const M = () => global.ImageLayerDocument;
    const base = '/api/studio/asset-library';
    const node = (tag, text, className = '') => {
        const el = document.createElement(tag); el.className = className;
        if (text != null) el.textContent = text;
        if (tag === 'button') el.type = 'button';
        return el;
    };
    function folders(library) {
        const result = [];
        const walk = (items, libraryId, path) => {
            for (const item of items || []) {
                const label = [...path, item.name];
                if (item.type !== 'video') result.push({ ...item, libraryId, label: label.join(' / ') });
                walk(item.children, libraryId, label);
            }
        };
        for (const lib of library?.libraries || []) walk(lib.categories, lib.id, [lib.name]);
        return result;
    }
    function setBackground(doc, id) {
        const selected = doc.layers.find(item => item.id === id);
        if (!selected) throw Error('请先选中一张图片');
        const scale = Math.max(doc.width / selected.width, doc.height / selected.height);
        const transform = [scale, 0, 0, scale, (doc.width - selected.width * scale) / 2, (doc.height - selected.height * scale) / 2];
        const background = doc.layers[0];
        doc.layers = [selected, ...doc.layers.filter(item => item !== selected && item !== background)];
        Object.assign(selected, { transform, maskTransform: [...transform], locked: false, visible: true, opacity: 1 });
        doc.activeId = id;
    }
    function configure(s, api) {
        const { change, refresh, render: redraw, layer, fit, finishTransform } = api;
        const canvas = global.ImageCanvasSurface;
        const surface = canvas.mount(s.stage);
        let guides = [], snapping = true;
        const owner = String(global.currentUser?.id || ''), controller = new AbortController();
        const current = () => !s.closed && s.dialog.isConnected && owner === String(global.currentUser?.id || '');
        const q = selector => s.dialog.querySelector(selector);
        let loading = false, library = null, folderId = '', filter = '', selectedId = '';
        let pageItems = [], nextCursor = null, pageController, searchTimer;
        s.showTransformControls = true; s.transformLinked = true;
        s.doc.canvasBackground = '#ffffff';
        s.dialog.classList.add('ile-fusion'); s.dialog.setAttribute('aria-label', '融合拼贴工作台');
        q('header strong').textContent = '融合拼贴';
        q('[data-action=close]').setAttribute('aria-label', '关闭融合拼贴');
        q('canvas').setAttribute('aria-label', '拼贴画布');
        q('[data-action=confirm]').textContent = '使用这张拼贴';
        q('[data-action=confirm]').setAttribute('aria-label', '使用这张拼贴');
        const tools = node('div', null, 'fusion-tools');
        const importHost = node('div');
        importHost.innerHTML = global.ReferenceSourceMenu.addButtonHTML();
        const importer = importHost.firstElementChild;
        importer.title = '添加拼贴图片';
        importer.onclick = () => s.workspace.openImport(importer);
        const background = node('button', '设为背景');
        background.onclick = () => { if (!s.busy && !s.drag) { try { change(s, () => setBackground(s.doc, s.doc.activeId)); } catch (error) { report(error); } } };
        tools.append(importer);
        if (s.options.backgroundContainer) { background.innerHTML = global.PhotoEditIcons?.render('landscape') || ''; background.append(node('span','设为背景')); background.dataset.fusionBackground = ''; s.options.backgroundContainer.insertBefore(background,s.options.backgroundContainer.querySelector('[data-center]')); } else tools.append(background);
        for (const [action, title] of [['copy', '复制'], ['up', '向前'], ['down', '向后'], ['delete', '删除']]) {
            const button = q(`[data-action=${action}]`); button.textContent = title; button.setAttribute('aria-label', title); tools.append(button);
        }
        const angleLabel = node('label', '旋转 '), angle = node('input');
        angle.type = 'number'; angle.step = '1'; angle.setAttribute('aria-label', '旋转角度');
        angleLabel.append(angle, node('span', '°')); tools.append(angleLabel);
        angle.onchange = () => {
            if (s.busy || s.drag || !Number.isFinite(angle.valueAsNumber)) return;
            const degrees = angle.valueAsNumber;
            try { change(s, () => {
                const item = layer(s), center = M().point(item.transform, item.width / 2, item.height / 2);
                const delta = M().around(center.x, center.y, 1, degrees * Math.PI / 180 - Math.atan2(item.transform[1], item.transform[0]));
                item.transform = M().multiply(delta, item.transform);
                item.maskTransform = M().multiply(delta, item.maskTransform);
            }); } catch (error) { report(error); }
        };
        if (s.options.container) {
            for (const [action,label] of [['undo','撤销'],['redo','重做']]) { const button=q(`[data-action=${action}]`); button.textContent=label; tools.append(button); }
            s.dialog.addEventListener('keydown',event => {
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' || event.key === 'Escape' && !s.drag && !s.transforming) { event.preventDefault(); event.stopPropagation(); }
            },true);
        }
        const alignHost = node('div', null, 'fusion-align');
        const alignSelect = global.CustomSelect.create({value:'',placeholder:'对齐',options:[
            {value:'left',label:'左对齐画布'}, {value:'center',label:'水平居中'}, {value:'right',label:'右对齐画布'},
            {value:'top',label:'顶部对齐画布'}, {value:'middle',label:'垂直居中'}, {value:'bottom',label:'底部对齐画布'}
        ], onSelect(mode) {
            alignSelect.setValue('');
            if (s.busy || s.drag || !layer(s) || layer(s).locked) return;
            change(s, () => {
                const item = layer(s), delta = canvas.alignment(canvas.bounds(item), {x:0,y:0,width:s.doc.width,height:s.doc.height}, mode);
                for (const key of ['transform','maskTransform']) if (item[key]) { item[key][4] += delta.x; item[key][5] += delta.y; }
            });
        }});
        alignSelect.el.querySelector('button').setAttribute('aria-label','对齐画布');
        alignHost.append(alignSelect.el); tools.append(alignHost);
        (s.dialog.closest('dialog') || s.dialog).append(alignSelect.dropdown);
        const snapButton = node('button','吸附'); snapButton.setAttribute('aria-pressed','true');
        snapButton.title = '拖动时吸附到画布或其他图片的边缘与中心；按住 Alt 临时关闭';
        snapButton.onclick = () => { snapping = !snapping; guides = []; snapButton.setAttribute('aria-pressed',String(snapping)); redraw(s); };
        tools.append(snapButton);
        q('.ile-options').after(tools);
        const toolbarResize = s.options.backgroundContainer ? new ResizeObserver(() => {
            s.dialog.style.setProperty('--fusion-toolbar-space', `${Math.ceil(s.options.backgroundContainer.getBoundingClientRect().height + 24)}px`);
        }) : null;
        toolbarResize?.observe(s.options.backgroundContainer);
        const aside = q('aside'); aside.setAttribute('aria-label', '融合素材库');
        const panel = node('section', null, 'fusion-library');
        const toolbar = node('div', null, 'fusion-library-toolbar');
        const location = node('div', null, 'fusion-library-location');
        const actions = node('div', null, 'fusion-library-add');
        toolbar.append(location, actions);
        const searchBox = node('div', null, 'fusion-library-search');
        const search = node('input'); search.type = 'search'; search.placeholder = '搜索当前文件夹'; search.setAttribute('aria-label', '搜索素材');
        searchBox.append(search);
        const form = node('form', null, 'fusion-folder-form'); form.hidden = true;
        const folderName = node('input'); folderName.maxLength = 100; folderName.required = true; folderName.placeholder = '文件夹名称'; folderName.setAttribute('aria-label', '新文件夹名称');
        const parent = node('div', null, 'fusion-folder-parent');
        let locationSelect, actionSelect, parentSelect, controlsKey = '';
        const popupRoot = (s.options.libraryContainer || s.dialog).closest('dialog') || s.dialog;
        function selectControl(host, label, options) {
            const control = global.CustomSelect.create(options);
            control.el.querySelector('button').setAttribute('aria-label', label);
            control.dropdown.setAttribute('aria-label', label);
            control.dropdown.classList.add('fusion-library-dropdown');
            host.append(control.el); popupRoot.append(control.dropdown);
            return control;
        }
        const saveFolder = node('button', '创建'); saveFolder.type = 'submit';
        const cancelFolder = node('button', '取消'); cancelFolder.onclick = () => { form.hidden = true; parentSelect?.close(); actionSelect?.el.querySelector('button').focus(); };
        form.append(folderName, parent, saveFolder, cancelFolder);
        const message = node('p', '', 'fusion-library-status'); message.setAttribute('role', 'status');
        const grid = node('div', null, 'fusion-material-grid'); grid.setAttribute('aria-label', '文件夹素材');
        const file = node('input'); file.type = 'file'; file.multiple = true; file.accept = 'image/png,image/jpeg,image/webp'; file.hidden = true;
        const footer = node('div', null, 'fusion-material-actions'), add = node('button', '添加到画布'), useBackground = node('button', '设为背景');
        const more = node('button', '加载更多素材'); more.hidden = true;
        more.onclick = () => { void loadPage(true).catch(report); };
        footer.append(add, useBackground);
        panel.append(toolbar, searchBox, form, message, grid, more, footer, file); (s.options.libraryContainer || aside).append(panel);
        const selectedFolder = () => folders(library).find(item => item.id === folderId);
        const selected = () => pageItems.find(item => item.id === selectedId);
        const report = error => { if (current()) message.textContent = error.message || String(error); };
        async function request(path, options = {}) {
            if (!current()) throw Error('账号或页面已切换');
            const response = await fetch(path, { credentials: 'same-origin', signal: controller.signal, ...options });
            const result = await response.json();
            if (!current()) throw Error('账号或页面已切换');
            if (!response.ok || result.success === false) throw Error(result.error || result.detail || '素材操作失败，请重试');
            return result;
        }
        const write = (path, body) => request(base + path + '?response=compact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        function render() {
            const all = folders(library), previous = folderId;
            folderId = all.some(item => item.id === previous) ? previous : all[0]?.id || '';
            // Keep controls stable while searching; rebuild only when directory choices change.
            const nextKey = JSON.stringify([all.map(item => [item.id, item.label]), Boolean(folderId), Boolean(library?.libraries?.length)]);
            if (controlsKey !== nextKey) {
                locationSelect?.destroy(); actionSelect?.destroy(); controlsKey = nextKey;
                locationSelect = selectControl(location, '素材文件夹', {
                    value: 'folder:' + folderId, placeholder: '选择文件夹',
                    options: [...all.map(item => ({ value: 'folder:' + item.id, label: item.label })), { value: 'refresh', label: '刷新素材库' }],
                    onSelect(value) {
                        if (loading || s.busy) { locationSelect.setValue('folder:' + folderId); return; }
                        if (value === 'refresh') { locationSelect.setValue('folder:' + folderId); void operation(load); return; }
                        folderId = value.slice(7); selectedId = ''; filter = ''; search.value = ''; void loadPage().catch(report);
                    }
                });
                actionSelect = selectControl(actions, '添加素材', {
                    placeholder: '＋ 添加', options: [
                        { value: 'upload', label: '上传素材', disabled: !folderId },
                        { value: 'folder', label: '新建文件夹', disabled: !library?.libraries?.length }
                    ],
                    onSelect(value) {
                        actionSelect.setValue('');
                        if (loading || s.busy) return;
                        if (value === 'upload') { file.value = ''; file.click(); }
                        else showFolderForm();
                    }
                });
            }
            locationSelect.setValue('folder:' + folderId);
            locationSelect.el.querySelector('button').title = selectedFolder()?.label || '选择文件夹';
            for (const control of [locationSelect, actionSelect]) control.el.querySelector('button').disabled = loading;
            grid.replaceChildren();
            const items = pageItems; more.hidden = !nextCursor; more.disabled = loading || Boolean(pageController);
            if (!items.some(item => item.id === selectedId)) selectedId = '';
            for (const item of items) {
                const button = node('button', null, 'fusion-material'); button.setAttribute('aria-label', item.name || '素材'); button.setAttribute('aria-pressed', String(item.id === selectedId));
                const image = node('img');
                const source = window.SystemImageDisplay.studioMedia(item);
                const thumbnail = window.SystemImageDisplay.resolve(source, {purpose: 'grid', width: 96, dpr: Math.min(window.devicePixelRatio || 1, 2)});
                if (thumbnail) image.src = thumbnail;
                image.alt = ''; image.loading = 'lazy';
                button.append(image, node('span', item.name || '素材'));
                button.title = '点击添加，或拖到画布'; button.draggable = true;
                button.onclick = () => { selectedId = item.id; render(); void insert(false, item); };
                button.ondragstart = event => { selectedId = item.id; event.dataTransfer.effectAllowed = 'copy'; event.dataTransfer.setData('application/x-fusion-material',item.id); };
                image.draggable = false;
                grid.append(button);
            }
            if (!items.length) grid.append(node('p', pageController ? '正在加载素材…' : filter ? '没有匹配的素材' : '上传图片到文件夹，或直接导入图片开始拼贴。', 'fusion-empty'));
            add.disabled = useBackground.disabled = loading || !selectedId;
        }
        async function operation(fn) {
            if (loading || s.busy || !current()) return;
            loading = true; panel.setAttribute('aria-busy', 'true');
            for (const control of [locationSelect, actionSelect, parentSelect]) control?.close();
            panel.querySelectorAll('button,input,select').forEach(el => { el.disabled = true; });
            try { await fn(); } catch (error) { report(error); }
            finally { loading = false; if (current()) { refresh(s); panel.removeAttribute('aria-busy'); panel.querySelectorAll('button,input,select').forEach(el => { el.disabled = false; }); render(); } }
        }
        function resetPage() {
            clearTimeout(searchTimer);
            pageController?.abort(); pageController = null;
            pageItems = []; nextCursor = null; selectedId = '';
        }
        async function loadPage(append = false) {
            if (!append) resetPage();
            else if (!nextCursor || pageController) return;
            const folder = selectedFolder();
            if (!current() || !folder) { if (current()) render(); return; }
            const active = new AbortController(); pageController = active;
            const params = new URLSearchParams({libraryId:folder.libraryId, categoryId:folder.id, mediaType:'image', limit:'60'});
            if (filter) params.set('q',filter);
            if (append) params.set('cursor',nextCursor);
            render();
            try {
                const page = await request(base + '/items?' + params, {signal: active.signal});
                if (pageController !== active || !current()) return;
                pageItems = append ? pageItems.concat(page.items) : page.items;
                nextCursor = page.pagination?.hasMore ? page.pagination.nextCursor : null;
            } catch (error) { if (!active.signal.aborted) throw error; }
            finally { if (pageController === active) { pageController = null; if (current()) render(); } }
        }
        async function load() {
            library = (await request(base + '/directory')).library;
            message.textContent = ''; resetPage(); render(); await loadPage();
        }
        search.oninput = () => {
            filter = search.value.trim(); resetPage(); render();
            searchTimer = setTimeout(() => { void loadPage().catch(report); }, 180);
        };
        function showFolderForm() {
            parentSelect?.destroy();
            const options = [
                ...(library?.libraries || []).map(lib => ({ value: 'library:' + lib.id, label: lib.name + ' / 根目录' })),
                ...folders(library).map(item => ({ value: 'folder:' + item.id, label: item.label }))
            ];
            parentSelect = selectControl(parent, '新文件夹位置', {
                value: selectedFolder() ? 'library:' + selectedFolder().libraryId : options[0]?.value,
                options
            });
            form.hidden = false; folderName.value = ''; folderName.focus();
        }
        form.onsubmit = event => {
            event.preventDefault(); const name = folderName.value.trim(); if (!name) return;
            const target = parentSelect?.getValue() || '';
            void operation(async () => {
                const before = new Set(folders(library).map(item => item.id));
                const folder = folders(library).find(item => 'folder:' + item.id === target);
                const libraryId = folder?.libraryId || target.replace(/^library:/, '') || (library?.libraries || [])[0]?.id;
                if (!libraryId) throw Error('素材库尚未加载，请刷新后重试');
                const result = await write('/categories', { library_id: libraryId, parent_id: folder?.id || null, name, type: 'image' });
                library = (await request(base + '/directory')).library;
                folderId = result.categoryId || folders(library).find(item => !before.has(item.id) && item.libraryId === libraryId && item.name === name)?.id || folderId;
                filter = ''; search.value = ''; await loadPage();
                form.hidden = true; message.textContent = '文件夹已创建';
                global.dispatchEvent(new CustomEvent('reference-materials-change'));
            });
        };
        file.onchange = () => {
            const files = Array.from(file.files || []), folder = selectedFolder(); file.value = '';
            if (!files.length || !folder) return;
            void operation(async () => {
                // Save each successful item immediately so a later failed file does not discard earlier uploads.
                let saved = 0;
                try { for (const image of files) {
                    if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.type) || image.size > 40 * 1024 * 1024) throw Error(`已保存 ${saved} 张；${image.name} 需为 40 MiB 以内的 PNG、JPEG 或 WebP`);
                    const body = new FormData(); body.append('images', image);
                    const result = global.GenerationReference?.uploadFile
                        ? await global.GenerationReference.uploadFile('/api/upload',body).then(async response => {
                            const data = await response.json();
                            if (!response.ok) throw Error(data.error || '素材上传失败');
                            return data;
                        }) : await request('/api/upload', { method: 'POST', body });
                    const url = result.files?.[0]?.url || result.files?.[0]?.path;
                    if (!url) throw Error(`已保存 ${saved} 张；未收到上传结果，请重试`);
                    await write('/items', { library_id: folder.libraryId, category_id: folder.id, url, name: image.name });
                    saved++; global.dispatchEvent(new CustomEvent('reference-materials-change'));
                }
                } finally { if (saved && current()) await loadPage(); }
                message.textContent = `已保存 ${saved} 张素材，选择后添加到画布`;
            });
        };
        async function insert(asBackground, item = selected(), position = null) {
            if (!item) return;
            await operation(async () => {
                const response = await fetch(item.url || item.thumbnail_url, { credentials: 'same-origin', signal: controller.signal });
                if (!response.ok) throw Error('素材读取失败，请重试');
                const blob = await response.blob(); if (!current()) return;
                const before = new Set(s.doc.layers.map(layer => layer.id));
                await s.workspace.importFiles([new File([blob], item.name || '素材', { type: blob.type })]);
                if (!current()) return;
                if (!s.doc.layers.some(layer => !before.has(layer.id))) throw Error('素材未能加入画布，请检查格式及图片大小');
                if (asBackground) change(s, () => setBackground(s.doc, s.doc.activeId));
                else if (position) change(s, () => {
                    const image = layer(s), center = M().point(image.transform,image.width/2,image.height/2);
                    for (const key of ['transform','maskTransform']) { image[key][4] += position.x-center.x; image[key][5] += position.y-center.y; }
                });
                message.textContent = asBackground ? '已铺满画布并设为背景' : '已添加，可拖动、缩放或旋转';
            });
        }
        add.onclick = () => insert(false); useBackground.onclick = () => insert(true);
        if (s.options.container) footer.hidden = true;
        s.stage.addEventListener('dragover',event => {
            if (Array.from(event.dataTransfer?.types || []).includes('application/x-fusion-material')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }
        });
        s.stage.addEventListener('drop',event => {
            const id = event.dataTransfer?.getData('application/x-fusion-material'); if (!id) return;
            event.preventDefault(); event.stopPropagation();
            const item = pageItems.find(item=>item.id===id); if (!item) return;
            const rect = s.stage.getBoundingClientRect();
            void insert(false,item,canvas.point(event,rect,s));
        });
        // Keep only composition shortcuts; hidden Photoshop-style commands must not mutate pixels.
        s.dialog.addEventListener('keydown', event => { if (event.key === 'Escape' && !form.hidden && form.contains(event.target)) { event.preventDefault(); event.stopPropagation(); form.hidden = true; } }, true);
        void Promise.resolve().then(() => operation(load));
        return {
            clearGuides() { guides = []; },
            drawSurface() { surface.render({x:0,y:0,width:s.doc.width,height:s.doc.height},s); },
            drawBoundary(ctx) {
                if (s.drag?.type !== 'move' || !guides.length) return;
                ctx.save(); ctx.lineWidth = 1/s.zoom; ctx.strokeStyle = '#e11d80'; ctx.setLineDash([5/s.zoom,3/s.zoom]);
                for (const guide of guides) {
                    ctx.beginPath();
                    if (guide.axis === 'x') { ctx.moveTo(guide.value,guide.from-12/s.zoom); ctx.lineTo(guide.value,guide.to+12/s.zoom); }
                    else { ctx.moveTo(guide.from-12/s.zoom,guide.value); ctx.lineTo(guide.to+12/s.zoom,guide.value); }
                    ctx.stroke();
                }
                ctx.restore();
            },
            snapMove(delta, drag, event) {
                guides = [];
                if (!snapping || event.altKey || drag.rotate || drag.handle >= 0) return delta;
                const box = canvas.bounds({...drag.base,transform:M().multiply(delta,drag.base.transform)});
                const targets = [{x:0,y:0,width:s.doc.width,height:s.doc.height},...s.doc.layers.filter(item=>item.id!==drag.base.id && item.visible && item.opacity>0).map(canvas.bounds)];
                const axes = event.shiftKey ? {x:Math.abs(delta[4])>=Math.abs(delta[5]),y:Math.abs(delta[4])<Math.abs(delta[5])} : {x:true,y:true};
                const snapped = canvas.snap(box,targets,6/s.zoom,axes);
                guides = snapped.guides;
                return [...delta.slice(0,4),delta[4]+snapped.x,delta[5]+snapped.y];
            },
            setRatio(ratio) {
                if (!ratio || ratio === 'auto') return;
                if (s.busy || s.drag) throw Error('请先完成当前素材操作');
                finishTransform(s);
                const next = resizeCanvas(s.doc, ratio);
                if (next.width === s.doc.width && next.height === s.doc.height) return;
                s.doc = next;
                // History edits stay in the model's selected canvas geometry.
                s.undo = s.undo.map(doc => resizeCanvas(doc, ratio));
                s.redo = s.redo.map(doc => resizeCanvas(doc, ratio));
                s.dirty = true; fit(s); refresh(s);
            },
            capture() {
                if (loading || s.busy || s.drag) throw Error('请先完成当前素材操作');
                const canvas = s.workspace.composite();
                try { return {imageUrl:canvas.toDataURL('image/png'), document:s.workspace.serialize(), width:canvas.width, height:canvas.height}; }
                finally { canvas.width = canvas.height = 1; }
            },
            fit() { fit(s); },
            refresh() {
                const item = layer(s), index = s.doc.layers.indexOf(item);
                for (const button of tools.querySelectorAll('button')) button.disabled = s.busy || loading || Boolean(s.drag) || !item;
                if (s.options.container) { tools.querySelector('[data-action=undo]').disabled ||= !s.undo.length; tools.querySelector('[data-action=redo]').disabled ||= !s.redo.length; }
                background.disabled = s.busy || loading || Boolean(s.drag) || !item;
                tools.querySelector('[data-action=delete]').disabled ||= index === 0;
                tools.querySelector('[data-action=up]').disabled ||= index === 0 || index === s.doc.layers.length - 1;
                tools.querySelector('[data-action=down]').disabled ||= index <= 1;
                alignSelect.el.querySelector('button').disabled ||= !item || item.locked;
                angle.disabled = s.busy || loading || Boolean(s.drag) || !item || item.locked;
                if (item && document.activeElement !== angle) angle.value = String(Math.round(Math.atan2(item.transform[1], item.transform[0]) * 180 / Math.PI));
            },
            destroy() { resetPage(); toolbarResize?.disconnect(); surface.destroy(); alignSelect.destroy(); controller.abort(); for (const control of [locationSelect, actionSelect, parentSelect]) control?.destroy(); panel.remove(); background.remove(); }
        };
    }
    function resizeCanvas(document, ratio) {
        const [a,b] = String(ratio).split(':').map(Number);
        if (!(a > 0 && b > 0 && Number.isFinite(a / b))) throw Error('画布比例无效');
        const doc = JSON.parse(JSON.stringify(document));
        const unit = Math.max(1, Math.round(Math.max(doc.width,doc.height) / Math.max(a,b)));
        const width = Math.round(a * unit), height = Math.round(b * unit);
        if (width * height > 36000000 || Math.max(width,height) > 8192) throw Error('画布尺寸过大');
        const dx = (width-doc.width)/2, dy = (height-doc.height)/2;
        for (const item of doc.layers) for (const key of ['transform','maskTransform']) {
            if (item[key]) { item[key][4] += dx; item[key][5] += dy; }
        }
        doc.width = width; doc.height = height; doc.selection = null;
        const activeId = doc.activeId;
        if (doc.layers.length) setBackground(doc,doc.layers[0].id);
        doc.activeId = activeId;
        return doc;
    }
    async function open(options) {
        if (!global.ImageLayerEditor) await (global.ensureWorkbenchEditors || global.ensureFeaturesLoaded)?.();
        if (!global.ImageLayerEditor) throw Error('拼贴工具尚未加载，请刷新后重试');
        return global.ImageLayerEditor.open({ ...options, models: [], toolProfile: 'fusion', applyLabel: '使用这张拼贴' });
    }
    global.ImageFusionEditor = { open, configure, folders, setBackground, resizeCanvas };
})(window);
