// Creation navigation uses the Anime.js runtime already shipped in vendor.js.
(function (global) {
    const indicators = new WeakMap();
    const foregrounds = new WeakMap();
    const panelIds = ['ai-generate-panel', 'video-generate-panel', 'ai-app-panel', 'comfy-workflow-panel',
        'modelscope-generate-panel', 'unifiedImageInputArea', 'unifiedExtraImageComponents'];
    const reduced = () => global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let panelTransition;

    // Duplicate only the navigation visuals. The clipped white layer never handles input.
    // https://emilkowal.ski/ui/the-magic-of-clip-path#tabs-transition
    function foreground(tablist, axis = 'horizontal') {
        let entry = foregrounds.get(tablist);
        if (!entry) {
            const layer = document.createElement('div');
            layer.className = 'mode-tabs-foreground';
            layer.setAttribute('aria-hidden', 'true');
            layer.inert = true;
            entry = { layer, tabs: new Map(), nodes: new WeakMap() };
            foregrounds.set(tablist, entry);
            tablist.append(layer);
        }
        const vertical = axis === 'vertical';
        const projectViews = tablist.classList.contains('project-image-view-switch');
        const tabClass = vertical ? 'workbench-rail-item' : projectViews ? 'project-image-view-option' : 'mode-tab';
        const iconSelector = vertical ? '.workbench-rail-icon' : projectViews ? 'svg' : '.mode-tab-icon';
        const tabs = Array.from(tablist.querySelectorAll(`:scope > .${tabClass}`));
        for (const [tab, mirror] of entry.tabs) if (!tabs.includes(tab)) { mirror.remove(); entry.tabs.delete(tab); }
        for (const tab of tabs) {
            let mirror = entry.tabs.get(tab);
            if (!mirror) {
                mirror = document.createElement('span');
                mirror.append(...Array.from(tab.children, node => node.cloneNode(true)));
                for (const node of mirror.querySelectorAll('[id]')) node.removeAttribute('id');
                entry.tabs.set(tab, mirror);
                entry.layer.append(mirror);
                for (const part of [iconSelector, '.mode-tab-label']) {
                    const node = tab.querySelector(part);
                    if (node) entry.nodes.set(node, mirror.querySelector(part));
                }
            }
            mirror.className = vertical ? 'workbench-rail-mirror' : projectViews
                ? 'project-image-view-option project-view-tab-mirror' : `${tab.className} mode-tab-mirror`;
            const hidden = tab.hidden || !tab.offsetWidth;
            if (mirror.hidden !== hidden) mirror.hidden = hidden;
            Object.assign(mirror.style, { left: `${tab.offsetLeft}px`, top: `${tab.offsetTop}px`,
                width: `${tab.offsetWidth}px`, height: `${tab.offsetHeight}px` });
            const icon = tab.querySelector(iconSelector), copy = entry.nodes.get(icon);
            if (copy && copy.innerHTML !== icon.innerHTML) copy.innerHTML = icon.innerHTML;
        }
        return entry;
    }

    function indicator(tablist, active, axis = 'horizontal') {
        let entry = indicators.get(tablist);
        if (!active?.offsetWidth) {
            if (entry) global.anime.remove(entry.state);
            indicators.delete(tablist);
            delete tablist.dataset.modeIndicatorReady;
            return;
        }
        foreground(tablist, axis);
        const next = { left: active.offsetLeft, right: active.offsetLeft + active.offsetWidth,
            top: active.offsetTop, bottom: active.offsetTop + active.offsetHeight };
        const render = state => {
            tablist.style.setProperty('--mode-indicator-x', `${state.left}px`);
            tablist.style.setProperty('--mode-indicator-y', `${state.top}px`);
            tablist.style.setProperty('--mode-indicator-width', `${Math.max(1, state.right - state.left)}px`);
            tablist.style.setProperty('--mode-indicator-height', `${Math.max(1, state.bottom - state.top)}px`);
        };
        if (!entry) {
            entry = { state: { ...next }, target: next };
            indicators.set(tablist, entry);
            render(entry.state);
        } else if (Object.keys(next).some(key => next[key] !== entry.target[key])) {
            global.anime.remove(entry.state);
            entry.target = next;
            if (reduced()) {
                Object.assign(entry.state, next);
                render(entry.state);
            } else {
                const [start, end] = axis === 'vertical' ? ['top', 'bottom'] : ['left', 'right'];
                const forward = next[start] > entry.state[start];
                global.anime({
                    targets: entry.state,
                    ...next,
                    [start]: { value: next[start], delay: forward ? 28 : 0 },
                    [end]: { value: next[end], delay: forward ? 0 : 28 },
                    easing: 'spring(0.45, 100, 11, 0)',
                    update: () => render(entry.state)
                });
            }
        }
        tablist.dataset.modeIndicatorReady = 'true';
    }

    function labels(tablist, compact) {
        if (tablist.classList.contains('is-icon-only') === compact) return;
        const entry = foreground(tablist);
        const nodes = Array.from(tablist.querySelectorAll(':scope > .mode-tab:not([hidden]) :is(.mode-tab-icon, .mode-tab-label)'));
        const before = nodes.map(node => ({ rect: node.getBoundingClientRect(), opacity: Number(getComputedStyle(node).opacity) }));
        const allNodes = nodes.flatMap(node => [node, entry.nodes.get(node)]);
        global.anime.remove(allNodes);
        for (const node of allNodes) { node.style.removeProperty('transform'); node.style.removeProperty('opacity'); }
        tablist.classList.toggle('is-icon-only', compact);
        if (reduced()) return;
        nodes.forEach((node, index) => {
            const rect = node.getBoundingClientRect();
            const targets = [node, entry.nodes.get(node)];
            global.anime({ targets,
                translateX: [before[index].rect.left - rect.left, 0],
                translateY: [before[index].rect.top - rect.top, 0],
                opacity: [before[index].opacity, compact && node.classList.contains('mode-tab-label') ? 0 : 1],
                duration: 200, easing: 'easeOutCubic',
                complete: () => targets.forEach(target => { target.style.removeProperty('transform'); target.style.removeProperty('opacity'); })
            });
        });
    }

    function panels(previous, next, commit) {
        if (previous === next || reduced() || !document.startViewTransition) {
            commit();
            return;
        }
        panelTransition?.skipTransition();
        const root = document.documentElement;
        const panels = new Set();
        const namePanels = () => panelIds.forEach((id, index) => {
            const panel = document.getElementById(id);
            if (!panel) return;
            panel.style.viewTransitionName = `creation-panel-${index}`;
            panels.add(panel);
        });
        namePanels();
        root.classList.add('workbench-mode-transition');
        const transition = document.startViewTransition(() => {
            if (panelTransition !== transition) return;
            commit();
            namePanels();
        });
        panelTransition = transition;
        const cleanup = () => {
            if (panelTransition !== transition) return;
            panelTransition = null;
            root.classList.remove('workbench-mode-transition');
            for (const panel of panels) panel.style.removeProperty('view-transition-name');
        };
        transition.finished.then(cleanup, cleanup);
    }

    global.WorkbenchMotion = { indicator, labels, panels };
})(window);
