(function(global) {
    'use strict';

    const commonJsFieldSchema = typeof module !== 'undefined' && module.exports
        ? require('./reference-prompt-fields') : null;

    function getFieldSchema() {
        const schema = commonJsFieldSchema || global.ReferencePromptFields;
        if (!Array.isArray(schema?.fields)) throw Error('参考提示词字段尚未加载，请刷新页面后重试');
        return schema;
    }

    function normalizeNodes(nodes, allowStructured = true) {
        const normalized = [];
        function append(node) {
            if (!node || typeof node !== 'object') return;
            if (allowStructured && node.type === 'reference_group') {
                // Restore old drafts as editable prompt text with live image references.
                if (!String(node.id || '').trim()) return;
                const name = String(node.name || '').trim();
                const members = normalizeNodes(node.members, false).filter(child => child.type === 'image_reference');
                const instructions = normalizeNodes(node.instructionDocument, false);
                if (!name && !members.length && !instructions.length) return;
                append({type:'text', text:(normalized.length ? '\n\n' : '') + (name ? '【参考组：' + name + '】\n' : '【参考组】\n')});
                if (members.length) {
                    append({type:'text', text:'包含图片：'});
                    members.forEach((member, index) => {
                        if (index) append({type:'text', text:'、'});
                        append(member);
                    });
                    append({type:'text', text:'\n'});
                }
                instructions.forEach(append);
                return;
            }
            if (allowStructured && node.type === 'structured_prompt') {
                if (!Object.values(node.fields || {}).some(content => Array.isArray(content) && content.length)) return;
                const fields = {};
                for (const field of getFieldSchema().fields) {
                    const content = normalizeNodes(node.fields?.[field.id], false);
                    if (content.length) fields[field.id] = content;
                }
                if (Object.keys(fields).length) normalized.push({ type: 'structured_prompt', version: 1, fields });
                return;
            }
            if (node.type === 'image_reference') {
                const imageItemId = String(node.imageItemId || '').trim();
                const mediaKind = ['video', 'audio'].includes(node.mediaKind) ? node.mediaKind : '';
                if (imageItemId) normalized.push({ type: 'image_reference', imageItemId, ...(mediaKind ? {mediaKind} : {}) });
                return;
            }
            if (node.type === 'text') {
                const text = String(node.text || '').replace(/\u200b/g, '');
                if (!text) return;
                const previous = normalized[normalized.length - 1];
                if (previous?.type === 'text') previous.text += text;
                else normalized.push({ type: 'text', text });
            }
        }
        if (Array.isArray(nodes)) nodes.forEach(append);
        return normalized;
    }

    function isEditableBlock(node) {
        return /^(DIV|P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE)$/.test(node?.tagName || '');
    }

    // Read contenteditable without rewriting it: browser-created blocks carry
    // line boundaries just as literal newlines and BR nodes do. Atomic content
    // (image references or loop variables) can supply its own document node.
    function fromEditableDom(editor, readAtomicNode) {
        // After removing the last item, browsers keep a BR as a caret stop.
        if (editor?.childNodes?.length === 1 && editor.firstChild?.nodeName === 'BR') return [];
        const nodes = [];
        let trailingBlockBreak = false;
        const appendText = value => {
            const text = String(value || '').replace(/\u200b/g, '');
            if (!text) return;
            const previous = nodes[nodes.length - 1];
            if (previous?.type === 'text') previous.text += text;
            else nodes.push({ type: 'text', text });
            trailingBlockBreak = false;
        };
        const atLineStart = () => !nodes.length || (
            nodes[nodes.length - 1]?.type === 'text' && /\n$/.test(nodes[nodes.length - 1].text)
        );
        const visit = node => {
            if (node.nodeType === 3) { appendText(node.nodeValue); return; }
            if (node.nodeType !== 1) return;
            const atomic = readAtomicNode?.(node);
            if (atomic) {
                if (atomic.type === 'text') appendText(atomic.text);
                else { nodes.push(atomic); trailingBlockBreak = false; }
                return;
            }
            if (node.tagName === 'BR') { appendText('\n'); return; }
            const isBlock = node !== editor && isEditableBlock(node);
            if (isBlock && !atLineStart()) appendText('\n');
            // A lone BR inside an empty block is a caret placeholder.
            const emptyBlock = isBlock && (node.childNodes.length === 0 || (
                node.childNodes.length === 1 && node.childNodes[0].tagName === 'BR'
            ));
            if (!emptyBlock) Array.from(node.childNodes).forEach(visit);
            if (isBlock && (emptyBlock || !atLineStart())) {
                appendText('\n');
                trailingBlockBreak = true;
            }
        };
        Array.from(editor?.childNodes || []).forEach(visit);
        const last = nodes[nodes.length - 1];
        if (trailingBlockBreak && last?.type === 'text') last.text = last.text.replace(/\n$/, '');
        return normalizeNodes(nodes);
    }

    function walkNodes(nodes, visitor) {
        for (const node of normalizeNodes(nodes)) {
            visitor(node);
            if (node.type === 'structured_prompt') {
                for (const content of Object.values(node.fields)) for (const child of content) visitor(child);
            }
        }
    }

    function mapNodes(nodes, transform) {
        return normalizeNodes(normalizeNodes(nodes).flatMap(node => {
            if (node.type !== 'structured_prompt') return transform(node);
            const fields = {};
            for (const [id, content] of Object.entries(node.fields)) fields[id] = content.flatMap(transform);
            return [{ ...node, fields }];
        }));
    }

    // Materialize legacy sections in the editable overview without converting chips to labels.
    function expandStructuredFields(nodes) {
        const output = [];
        for (const node of normalizeNodes(nodes)) {
            if (node.type !== 'structured_prompt') {
                output.push(node);
                continue;
            }
            for (const field of getFieldSchema().fields) {
                const content = node.fields[field.id];
                if (!content?.some(part => part.type === 'image_reference' || part.text.trim())) continue;
                output.push({ type: 'text', text: (output.length ? '\n\n' : '') + '【' + field.title + '】\n' }, ...content);
            }
        }
        return normalizeNodes(output);
    }

    function getStructuredFields(nodes) {
        const fields = {};
        for (const node of normalizeNodes(nodes)) {
            if (node.type !== 'structured_prompt') continue;
            for (const [id, content] of Object.entries(node.fields)) {
                fields[id] = normalizeNodes([...(fields[id] || []), ...(fields[id]?.length ? [{ type: 'text', text: '\n' }] : []), ...content], false);
            }
        }
        return fields;
    }

    function hasStructuredPrompt(nodes) {
        return normalizeNodes(nodes).some(node => node.type === 'structured_prompt');
    }

    function setStructuredField(nodes, id, content) {
        if (!getFieldSchema().fields.some(field => field.id === id)) throw Error('不支持的提示词字段');
        const document = normalizeNodes(nodes), fields = getStructuredFields(document);
        fields[id] = normalizeNodes(content, false);
        return normalizeNodes([...document.filter(node => node.type !== 'structured_prompt'), { type: 'structured_prompt', fields }]);
    }

    function buildImagePositionMap(imageItems) {
        const positions = new Map();
        (Array.isArray(imageItems) ? imageItems : []).forEach((item, index) => {
            const imageItemId = String(item?.imageItemId || '').trim();
            if (imageItemId && !positions.has(imageItemId)) positions.set(imageItemId, index + 1);
        });
        (Array.isArray(imageItems) ? imageItems : []).forEach((item, index) => {
            (Array.isArray(item?.aliasImageItemIds) ? item.aliasImageItemIds : []).forEach(alias => {
                const aliasId = String(alias || '').trim();
                if (aliasId && !positions.has(aliasId)) positions.set(aliasId, index + 1);
            });
        });
        return positions;
    }

    function videoReferenceFormat(providerId,model) {
        if(['runninghub','grsai','minimax_h3_local'].includes(providerId) && model==='minimax-h3') return 'h3';
        if(!['jimeng','runninghub'].includes(providerId)) return 'native';
        const family=String(model||'').match(/^seedance-?(2\.[05])(?:fast|mini|_vip|fast_vip)?$/i);
        return family?'seedance'+family[1]:'native';
    }
    function buildReferenceLabelMap(imageItems, target = {}) {
        const labels = new Map();
        const format=videoReferenceFormat(target.provider,target.model);
        const jimengReferences=target.provider==='jimeng'&&target.mode==='multimodal'&&format.startsWith('seedance');
        let imageIndex = 0;
        let videoIndex = 0;
        let audioIndex = 0;
        (Array.isArray(imageItems) ? imageItems : []).forEach(item => {
            const imageItemId = String(item?.imageItemId || '').trim();
            let label = '';
            if (String(item?.kind || '').toLowerCase() === 'video') {
                videoIndex += 1;
                label = `${jimengReferences?'@':''}视频${videoIndex}`;
            } else if (String(item?.kind || '').toLowerCase() === 'audio') {
                audioIndex += 1;
                label = `${jimengReferences?'@':''}音频${audioIndex}`;
            } else {
                imageIndex += 1;
                const prefix=jimengReferences?'@图像':format.startsWith('seedance')?'图片':'图';
                label = prefix+imageIndex;
            }
            const role = item?.role || item?.inputRole;
            if (target.provider === 'jimeng' && target.mode === 'frames') {
                if (role === 'first_frame') label = '首帧';
                if (role === 'last_frame') label = '尾帧';
            } else if (format==='h3') {
                label = item?.kind === 'video' ? `<Video ${videoIndex}>` : item?.kind === 'audio' ? `<Audio ${audioIndex}>` : `<Picture ${imageIndex}>`;
            }
            if (imageItemId && !labels.has(imageItemId)) labels.set(imageItemId, label);
        });
        (Array.isArray(imageItems) ? imageItems : []).forEach(item => {
            const label = labels.get(String(item?.imageItemId || '').trim());
            if (!label) return;
            (Array.isArray(item?.aliasImageItemIds) ? item.aliasImageItemIds : []).forEach(alias => {
                const aliasId = String(alias || '').trim();
                if (aliasId && !labels.has(aliasId)) labels.set(aliasId, label);
            });
        });
        return labels;
    }

    function compileVideo(nodes, slots, target) {
        const result=compile(nodes,slots,target);
        if(target.mode!=='multimodal')return result;
        const groups=new Map(),labels=buildReferenceLabelMap(slots,target);
        for(const item of slots){
            const relation=item.materialRelation;
            if(!relation?.subjectId||item.kind==='audio')continue;
            if(!groups.has(relation.subjectId))groups.set(relation.subjectId,{name:relation.subjectName,sources:[]});
            const use=[relation.role,relation.instruction].filter(Boolean).join(' · ');
            groups.get(relation.subjectId).sources.push(labels.get(item.imageItemId)+(use?'（'+use+'）':''));
        }
        const h3=videoReferenceFormat(target.provider,target.model)==='h3';
        const definitions=[...groups.values()].filter(group=>group.sources.length>1).map(({name,sources},index)=>
            h3?'<Subject '+(index+1)+'> is '+name+' in '+sources.join(', ')+'.':
                '主体'+(index+1)+' '+name+'：'+sources.join('、')+'共同参考同一主体。');
        if(definitions.length)result.text=definitions.join('\n')+'\n\n'+result.text;
        return result;
    }
    function compile(nodes, imageItems, target) {
        const positions = buildImagePositionMap(imageItems);
        const labels = buildReferenceLabelMap(imageItems, target);
        const unresolved = [];
        let text = '';

        const append = node => {
            if (node.type === 'text') {
                text += node.text;
                return;
            }
            if (node.type === 'structured_prompt') {
                for (const field of getFieldSchema().fields) {
                    const result = compile(node.fields[field.id], imageItems, target);
                    unresolved.push(...result.unresolved);
                    if (!result.text.trim() && !result.unresolved.length) continue;
                    text += `${text ? '\n\n' : ''}【${field.title}】\n${result.text}`;
                }
                return;
            }
            const label = labels.get(node.imageItemId);
            if (label) {
                text += label;
            } else {
                unresolved.push(node.imageItemId);
            }
        };
        normalizeNodes(nodes).forEach(append);

        return {
            text,
            unresolved: Array.from(new Set(unresolved)),
            positions,
            labels
        };
    }

    /**
     * 将明确表达素材编号的中英文文字提升为稳定引用节点。
     * 图片、视频、音频分别按当前可见顺序独立编号；其余文字保持原样。
     */
    function parseChineseReferenceNumber(value) {
        const token = String(value || '').trim();
        if (/^[1-9]\d*$/.test(token)) return Number(token);
        const digitMap = { '零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
        if (!/^[零〇一二两三四五六七八九十]+$/.test(token)) return null;
        if (!token.includes('十')) {
            const digits = Array.from(token).map(character => digitMap[character]);
            if (digits.some(number => number == null)) return null;
            return Number(digits.join('')) || null;
        }
        const [tensToken, unitsToken = ''] = token.split('十');
        const tens = tensToken ? digitMap[tensToken] : 1;
        const units = unitsToken ? digitMap[unitsToken] : 0;
        if (tens == null || units == null) return null;
        return tens * 10 + units || null;
    }

    function parseEnglishReferenceNumber(value) {
        const token = String(value || '').trim().toLowerCase().replace(/\s+/g, '-');
        if (/^[1-9]\d*$/.test(token)) return Number(token);
        const direct = {
            one: 1, first: 1,
            two: 2, second: 2,
            three: 3, third: 3,
            four: 4, fourth: 4,
            five: 5, fifth: 5,
            six: 6, sixth: 6,
            seven: 7, seventh: 7,
            eight: 8, eighth: 8,
            nine: 9, ninth: 9,
            ten: 10, tenth: 10,
            eleven: 11, eleventh: 11,
            twelve: 12, twelfth: 12,
            thirteen: 13, thirteenth: 13,
            fourteen: 14, fourteenth: 14,
            fifteen: 15, fifteenth: 15,
            sixteen: 16, sixteenth: 16,
            seventeen: 17, seventeenth: 17,
            eighteen: 18, eighteenth: 18,
            nineteen: 19, nineteenth: 19,
            twenty: 20, twentieth: 20
        };
        if (direct[token]) return direct[token];
        const [tensToken, unitsToken] = token.split('-');
        const tensMap = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
        if (tensMap[tensToken] && direct[unitsToken] && direct[unitsToken] < 10) {
            return tensMap[tensToken] + direct[unitsToken];
        }
        return null;
    }

    function findPlainTextMediaReferenceMatches(source) {
        const candidates = [];
        const collect = (kind, pattern, parser) => {
            let match = pattern.exec(source);
            while (match) {
                const number = parser(match[1]);
                if (number) candidates.push({ index: match.index, end: match.index + match[0].length, kind, number });
                match = pattern.exec(source);
            }
        };

        const chineseNumber = '([1-9]\\d*|[零〇一二两三四五六七八九十]+)';
        const englishNumber = '([1-9]\\d*|[a-z]+(?:-[a-z]+)?)';
        collect('image', new RegExp(`@?第\\s*${chineseNumber}\\s*张(?:图片|图)`, 'g'), parseChineseReferenceNumber);
        // 裸“图N”允许出现在“参考图1”等常用表达里，但不能从“构图1 / 插图2 /
        // 截图3”这类普通词语中间截取。显式 @图N 不受此前缀保护影响。
        collect('image', new RegExp(`@?(?:图像|图片|(?<![构插截])图)\\s*#?\\s*${chineseNumber}(?!\\s*[张幅个])`, 'g'), parseChineseReferenceNumber);
        collect('image', new RegExp(`@?(?:image|img|picture|photo)\\s*(?:(?:number|no\\.?)\\s*)?#?\\s*${englishNumber}\\b`, 'gi'), parseEnglishReferenceNumber);
        collect('image', new RegExp(`@?(?:the\\s+)?${englishNumber}\\s+(?:image|picture|photo)\\b`, 'gi'), parseEnglishReferenceNumber);

        collect('video', new RegExp(`@?第\\s*${chineseNumber}\\s*(?:个|段|条)视频`, 'g'), parseChineseReferenceNumber);
        collect('video', new RegExp(`@?视频\\s*#?\\s*${chineseNumber}(?!\\s*[个段条])`, 'g'), parseChineseReferenceNumber);
        collect('video', new RegExp(`@?(?:video|clip)\\s*(?:(?:number|no\\.?)\\s*)?#?\\s*${englishNumber}\\b`, 'gi'), parseEnglishReferenceNumber);
        collect('video', new RegExp(`@?(?:the\\s+)?${englishNumber}\\s+(?:video|clip)\\b`, 'gi'), parseEnglishReferenceNumber);

        collect('audio', new RegExp(`@?第\\s*${chineseNumber}\\s*(?:个|段|条)音频`, 'g'), parseChineseReferenceNumber);
        collect('audio', new RegExp(`@?音频\\s*#?\\s*${chineseNumber}(?!\\s*[个段条])`, 'g'), parseChineseReferenceNumber);
        collect('audio', new RegExp(`@?(?:audio|sound|track)\\s*(?:(?:number|no\\.?)\\s*)?#?\\s*${englishNumber}\\b`, 'gi'), parseEnglishReferenceNumber);
        collect('audio', new RegExp(`@?(?:the\\s+)?${englishNumber}\\s+(?:audio|sound|track)\\b`, 'gi'), parseEnglishReferenceNumber);

        candidates.sort((left, right) => left.index - right.index || right.end - left.end);
        const matches = [];
        let occupiedUntil = -1;
        candidates.forEach(candidate => {
            if (candidate.index < occupiedUntil) return;
            matches.push(candidate);
            occupiedUntil = candidate.end;
        });
        return matches;
    }

    function findPlainTextImageReferenceMatches(source) {
        return findPlainTextMediaReferenceMatches(source).filter(match => match.kind === 'image');
    }

    function resolvePlainTextMediaReferenceMatches(text, imageItems, allowedKinds = ['image', 'video', 'audio']) {
        const source = String(text ?? '').replace(/\u200b/g, '');
        const allowed = new Set(allowedKinds);
        const itemIds = {
            image: new Map(),
            video: new Map(),
            audio: new Map()
        };
        const counters = { image: 0, video: 0, audio: 0 };
        (Array.isArray(imageItems) ? imageItems : []).forEach(item => {
            const rawKind = String(item?.kind || '').toLowerCase();
            const kind = rawKind === 'video' || rawKind === 'audio' ? rawKind : 'image';
            counters[kind] += 1;
            const imageItemId = String(item?.imageItemId || '').trim();
            if (imageItemId) itemIds[kind].set(counters[kind], imageItemId);
        });

        return findPlainTextMediaReferenceMatches(source).map(match => ({
            ...match,
            imageItemId: allowed.has(match.kind) ? (itemIds[match.kind].get(match.number) || '') : ''
        })).filter(match => match.imageItemId);
    }

    // Match only names supplied by the host. An ambiguous longer name also masks
    // shorter names inside it, so a duplicate cannot silently bind another asset.
    function createAssetNameMatcher(entries) {
        const ids = new Map();
        for (const {name, item} of entries) {
            if (!name || !item?.imageItemId) continue;
            const id = String(item.imageItemId);
            ids.set(name, ids.has(name) && ids.get(name) !== id ? null : id);
        }
        const byFirst = new Map();
        for (const name of [...ids.keys()].sort((a,b) => b.length - a.length)) {
            if (!byFirst.has(name[0])) byFirst.set(name[0], []);
            byFirst.get(name[0]).push(name);
        }
        const word = /[\p{Script=Latin}\p{Number}_]/u;
        return (text, caret = -1, defer = () => {}) => {
            const matches = [];
            for (let index = 0; index < text.length;) {
                const names = byFirst.get(text[index]);
                if (!names) { index++; continue; }
                const name = names.find(value => text.startsWith(value, index));
                // Don't consume 灯 in 放灯女| while 放灯女孩 is still being composed.
                if (caret > index && names.some(value => value.length > caret - index
                    && value.startsWith(text.slice(index, caret)))) {
                    defer(index, caret);
                    index = caret;
                    continue;
                }
                if (!name) { index++; continue; }
                const end = index + name.length;
                const imageItemId = ids.get(name);
                const previous = text[index-1] || '', next = text[end] || '';
                if (imageItemId && !/[@＠]/.test(previous)
                    && !(word.test(name[0]) && word.test(previous))
                    && !(word.test(name.at(-1)) && word.test(next))) {
                    if ((index < caret && caret < end) || (end === caret && word.test(name.at(-1)))) defer(index, end);
                    else matches.push({index, end, imageItemId});
                }
                index = end;
            }
            return matches;
        };
    }

    function promotePlainTextMediaReferences(text, imageItems, allowedKinds = ['image', 'video', 'audio']) {
        const source = String(text ?? '').replace(/\u200b/g, '');

        const nodes = [];
        let cursor = 0;
        resolvePlainTextMediaReferenceMatches(source, imageItems, allowedKinds).forEach(match => {
            if (match.index >= cursor) {
                if (match.index > cursor) nodes.push({ type: 'text', text: source.slice(cursor, match.index) });
                nodes.push({ type: 'image_reference', imageItemId: match.imageItemId });
                cursor = match.end;
            }
        });
        if (cursor < source.length) nodes.push({ type: 'text', text: source.slice(cursor) });
        return normalizeNodes(nodes);
    }

    function promotePlainTextImageReferences(text, imageItems) {
        return promotePlainTextMediaReferences(text, imageItems, ['image']);
    }

    function promotePlainMediaReferences(nodes, imageItems) {
        return mapNodes(nodes, node => node.type === 'image_reference'
            ? [node] : promotePlainTextMediaReferences(node.text, imageItems));
    }

    function promotePlainImageReferences(nodes, imageItems) {
        return mapNodes(nodes, node => node.type === 'image_reference'
            ? [node] : promotePlainTextImageReferences(node.text, imageItems));
    }

    function removeReferenceNodes(nodes, imageItemIds) {
        const removedIds = new Set((Array.isArray(imageItemIds) ? imageItemIds : [imageItemIds])
            .map(value => String(value || '').trim())
            .filter(Boolean));
        if (!removedIds.size) return normalizeNodes(nodes);
        return mapNodes(nodes, node => node.type !== 'image_reference' || !removedIds.has(String(node.imageItemId || '').trim()) ? [node] : []);
    }

    // Resolve aliases only after all live IDs, so a legacy alias cannot steal a live image.
    function referenceIdentityMap(imageItems) {
        const ids = new Map();
        const items = (Array.isArray(imageItems) ? imageItems : []).filter(Boolean);
        items.forEach(item => {
            const id = String(item.imageItemId || '').trim();
            if (id) ids.set(id, id);
        });
        items.forEach(item => (item.aliasImageItemIds || []).forEach(alias => {
            const id = String(alias || '').trim();
            if (id && !ids.has(id)) ids.set(id, String(item.imageItemId));
        }));
        return ids;
    }

    function referenceCounts(nodes, imageItems) {
        const identities = referenceIdentityMap(imageItems);
        const counts = new Map();
        walkNodes(nodes, node => {
            if (node.type !== 'image_reference') return;
            const id = identities.get(node.imageItemId) || node.imageItemId;
            counts.set(id, (counts.get(id) || 0) + 1);
        });
        return counts;
    }

    function rewriteReferences(nodes, imageItems, sourceId, targetId, mode = 'replace') {
        const identities = referenceIdentityMap(imageItems);
        const source = identities.get(String(sourceId)) || String(sourceId || '');
        const target = identities.get(String(targetId)) || String(targetId || '');
        return mapNodes(nodes, node => {
            if (node.type !== 'image_reference') return node;
            const id = identities.get(String(node.imageItemId)) || String(node.imageItemId || '');
            if (id === source) return { type: 'image_reference', imageItemId: target };
            if (mode === 'swap' && id === target) return { type: 'image_reference', imageItemId: source };
            return node;
        });
    }

    // Pure transaction: never mutate the prompt or upload order before validation succeeds.
    function changeReferences(nodes, imageItems, sourceId, targetId, mode = 'replace') {
        const document = normalizeNodes(nodes);
        const items = (Array.isArray(imageItems) ? imageItems : []).filter(Boolean).slice();
        const identities = referenceIdentityMap(items);
        const source = identities.get(String(sourceId)) || String(sourceId || '');
        const target = identities.get(String(targetId));
        const fail = error => ({ ok: false, error, document, imageItems: items });
        if (!['replace', 'swap'].includes(mode)) return fail('不支持的引用操作');
        if (!target) return fail('目标图片已移除，请重新选择');
        if (source === target) return fail('请选择另一张图片');
        const counts = referenceCounts(document, items);
        if (!counts.get(source)) return fail('原引用已改变，请重新打开菜单');
        const sourceIndex = items.findIndex(item => String(item.imageItemId) === source);
        const targetIndex = items.findIndex(item => String(item.imageItemId) === target);
        if (mode === 'swap' && sourceIndex < 0) return fail('原图片已删除，只能替换引用');
        if (mode === 'swap') [items[sourceIndex], items[targetIndex]] = [items[targetIndex], items[sourceIndex]];
        const nextDocument = rewriteReferences(document, items, source, target, mode);
        return { ok: true, mode, document: nextDocument, imageItems: items, sourceId: source, targetId: target,
            affected: counts.get(source) + (mode === 'swap' ? (counts.get(target) || 0) : 0) };
    }

    function createSnapshot(nodes, imageItems) {
        const document = normalizeNodes(nodes);
        const orderedItems = (Array.isArray(imageItems) ? imageItems : [])
            .filter(Boolean)
            .map(item => ({ ...item }));
        const compiled = compile(document, orderedItems);
        const imageOrder = orderedItems
            .map(item => String(item?.imageItemId || '').trim())
            .filter(Boolean);
        const imageMap = {};
        imageOrder.forEach((imageItemId, index) => {
            if (!Object.prototype.hasOwnProperty.call(imageMap, imageItemId)) {
                imageMap[imageItemId] = index + 1;
            }
        });
        return {
            version: 1,
            document,
            compiledPrompt: compiled.text,
            unresolved: compiled.unresolved,
            imageItems: orderedItems,
            imageOrder,
            imageMap
        };
    }

    function annotationPairDescription(sourceNumber, annotationNumber) {
        return `图${sourceNumber}提供原始视觉内容；图${annotationNumber}是图${sourceNumber}的标记副本，两图采用相同裁切、尺寸和坐标。图${annotationNumber}只提供空间定位与辅助说明，被遮挡的原始内容从图${sourceNumber}读取。图片的编辑或参考用途按用户要求确定。`;
    }

    function photoshopSelectionDescription(sourceNumber, annotationNumber) {
        return annotationPairDescription(sourceNumber, annotationNumber) + ' 红色覆盖和描边表示本次选区。按用户提示修改标记区域，保留其余画面和原有红色物体，输出去掉标记的完整画面。';
    }

    const api = Object.freeze({
        annotationPairDescription,
        photoshopSelectionDescription,
        normalizeNodes,
        isEditableBlock,
        fromEditableDom,
        walkNodes,
        getStructuredFields,
        hasStructuredPrompt,
        expandStructuredFields,
        setStructuredField,
        buildImagePositionMap,
        compileVideo,videoReferenceFormat,
        buildReferenceLabelMap,
        findPlainTextMediaReferenceMatches,
        findPlainTextImageReferenceMatches,
        resolvePlainTextMediaReferenceMatches,
        createAssetNameMatcher,
        promotePlainTextMediaReferences,
        promotePlainTextImageReferences,
        promotePlainMediaReferences,
        promotePlainImageReferences,
        removeReferenceNodes,
        referenceIdentityMap,
        referenceCounts,
        rewriteReferences,
        changeReferences,
        compile,
        createSnapshot
    });
    global.PromptImageReferenceDocument = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
