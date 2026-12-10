
(function (HF) {
    HF.select_rendered_item_by_path = function select_rendered_item_by_path(path) {
        if (!path) {
            return false;
        }
        var nodes = document.querySelectorAll('.fm-item[data-path]');
        for (var i = 0; i < nodes.length; i++) {
            if (nodes[i].getAttribute('data-path') === path) {
                HF.set_selected(nodes[i]._fmItem || null, nodes[i]);
                return true;
            }
        }
        return false;
    }

    HF.wm_restore_recovery_view = function wm_restore_recovery_view(payload, view, restoreCursor) {
        payload = payload || {};
        if (restoreCursor) restoreCursor(payload);
        view.scrollTop = Number(payload.scrollTop) || 0;
        view.scrollLeft = Number(payload.scrollLeft) || 0;
    };

    HF.wm_window_action = function wm_window_action(label, primary) {
        var button = HF.Util.createElement('button', 'fm-window-action' + (primary ? ' primary' : ''), label);
        button.type = 'button';
        return button;
    }

    HF.wm_document_column = function wm_document_column() {
        return HF.Util.createElement('div', 'fm-window-document-column');
    }

    HF.wm_set_tip = function wm_set_tip(node, message, type) {
        node.className = 'fm-window-doc-tip' + (type ? ' is-' + type : '');
        node.textContent = message || '';
        node.style.display = message ? 'block' : 'none';
    }

    HF.wm_indent_profiles = {
        c:      { quotes: '"\'`', line: '//', block: true, open: /[{([]\s*$/, cont: /[,&|+]\s*$|\\\s*$/, close: /^[})\]]/ },
        shell:  { quotes: '"\'', line: '#', block: false, open: /[{([]\s*$|(^|\s)(then|do|else)\s*$|\bin\s*$/, cont: /\\\s*$|&&\s*$|\|\|\s*$|&\s*$/, close: /^(fi|done|esac|else|elif)\b|^\}|^\)/ },
        lua:    { quotes: '"\'', line: '--', block: false, open: /[{([]\s*$|(^|\s)(then|do|else|repeat|function)\s*$/, cont: false, close: /^(end|until|else|elseif)\b|^\}|^\)/ },
        python: { quotes: '"\'', line: '#', block: false, open: /:\s*$/, cont: /\\\s*$/, close: false },
        yaml:   { quotes: '"\'', line: '#', block: false, open: /:\s*$/, cont: false, close: false },
        ini:    { quotes: '', line: '#', block: false, open: false, cont: false, close: false },
        html:   { quotes: '"\'', line: false, block: false, open: /<[^/!?][^>]*[^/]>\s*$|[{([]\s*$/, cont: false, close: /^<\/|^-->|^[})\]]/ }
    };

    HF.wm_editor_language = function wm_editor_language(path, text) {
        var p = String(path || '').toLowerCase(), name = p.split('/').pop();
        var ext = name.indexOf('.') >= 0 ? name.split('.').pop() : '';
        var first = String(text || '').slice(0, 4096).split(/\r?\n/, 1)[0].replace(/^\uFEFF/, '');
        var words;
        var command = '';
        if (/^#!/.test(first)) {
            words = first.slice(2, 4096).trim().match(/"[^"]*"|'[^']*'|[^\s]+/g) || [];
            words = words.map(function(word) { return word.replace(/^(?:"(.*)"|'(.*)')$/, function(_, a, b) { return a === undefined ? b : a; }); });
            command = (words.shift() || '').split('/').pop();
            if (command === 'env') {
                command = '';
                while (words.length) {
                    var word = words.shift();
                    if (word === '-u' || word === '--unset' || word === '-C' || word === '--chdir') { words.shift(); continue; }
                    if (word === '-S' || word === '--split-string') { words = (words.shift() || '').split(/\s+/).concat(words); continue; }
                    if (word === '--') { command = (words.shift() || '').split('/').pop(); break; }
                    if (word[0] === '-' || /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) continue;
                    command = word.split('/').pop(); break;
                }
            }
        }
        if (command === 'busybox') command = words.shift() || '';
        var interpreted = /^(?:ba|a|z|da|k)?sh$/.test(command) ? 'bash' : /^python(?:[0-9.]+)?$/.test(command) ? 'python' : /^lua(?:[0-9.]+)?$/.test(command) ? 'lua' : command === 'ucode' ? 'ucode' : /^(node|nodejs)$/.test(command) ? 'javascript' : '';
        var language = interpreted;
        if (!language && !command) {
            if (p.indexOf('/etc/init.d/') === 0 || ['.bashrc', '.profile', '.bash_profile', '.zshrc'].indexOf(name) >= 0) language = 'bash';
            else if (/^\/etc\/config\/[^/]+$/.test(p)) language = 'uci';
            else if (/(^|\/)nginx(\.conf$|\/)/.test(p)) language = 'nginx';
            else language = ({ uc:'ucode', js:'javascript', mjs:'javascript', cjs:'javascript', json:'json', jsonc:'json', css:'css',
                htm:'markup', html:'markup', xml:'markup', svg:'markup', sh:'bash', bash:'bash', zsh:'bash', lua:'lua', py:'python', yaml:'yaml', yml:'yaml', ini:'ini' })[ext] || '';
        }
        var indent = ({ ucode:'c', javascript:'c', json:'c', css:'c', markup:'html', bash:'shell', lua:'lua', python:'python', yaml:'yaml', ini:'ini', uci:'ini', nginx:'ini' })[language];
        if (!indent) indent = ({ ts:'c', scss:'c', c:'c', h:'c', cpp:'c', cc:'c', hpp:'c', java:'c', go:'c', rs:'c', php:'c', ut:'html', awk:'shell', conf:'ini', cfg:'ini', toml:'ini' })[ext];
        return { language: language, indent: indent || '' };
    };

    HF.wm_indent_profile_for = function wm_indent_profile_for(path, first_line) {
        return HF.wm_indent_profiles[HF.wm_editor_language(path, first_line).indent] || null;
    };

    HF.wm_indent_unit = function wm_indent_unit(text) {
        var lines = String(text || '').split('\n'), tabs = 0, counts = {};
        for (var i = 0; i < lines.length && i < 400; i++) {
            var m = lines[i].match(/^(\t+| +)/);
            if (!m) continue;
            if (m[1][0] === '\t') tabs++;
            else counts[m[1].length] = (counts[m[1].length] || 0) + 1;
        }
        var spaced = 0, best = 0, w;
        for (w in counts) if (counts[w] > spaced) { spaced = counts[w]; best = +w; }
        if (!tabs && !spaced) return '    ';
        if (tabs >= spaced) return '\t';
        return new Array(Math.min(8, Math.max(2, best)) + 1).join(' ');
    }

    HF.wm_mask_line = function wm_mask_line(line, profile) {
        var out = '', q = null, i = 0, n = line.length;
        var lc = profile.line;
        while (i < n) {
            var c = line[i];
            if (q) {
                if (c === '\\') { out += '  '; i += 2; continue; }
                if (c === q) { q = null; out += c; }
                else out += ' ';
                i++;
                continue;
            }
            if (profile.quotes.indexOf(c) >= 0) { q = c; out += c; i++; continue; }
            if (lc && (lc.length === 1 ? c === lc[0] : c === lc[0] && line[i + 1] === lc[1])) {
                if (c === '#' && out.length && !/\s/.test(out.slice(-1))) { out += c; i++; continue; }
                break;
            }
            if (profile.block && c === '/' && line[i + 1] === '*') {
                var end = line.indexOf('*/', i + 2);
                if (end < 0) break;
                for (var k = 0; k <= end + 1 - i; k++) out += ' ';
                i = end + 2;
                continue;
            }
            out += c;
            i++;
        }
        return out;
    }

    HF.wm_line_delta = function wm_line_delta(masked) {
        var opens = (masked.match(/[{([]/g) || []).length;
        var closes = (masked.match(/[})\]]/g) || []).length;
        return opens - closes;
    }

    HF.wm_clean_text = function wm_clean_text(text) {
        return String(text == null ? '' : text).replace(/\u200b/g, '');
    };

    HF.wm_clean_editor = function wm_clean_editor(editor) {
        var selection = window.getSelection();
        var inside = selection && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode);
        var ends = inside ? [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset] : null;
        var walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        var node, changed = false;
        while ((node = walker.nextNode())) {
            if (node.data.indexOf('\u200b') < 0) continue;
            if (ends) {
                if (ends[0] === node) ends[1] = HF.wm_clean_text(node.data.slice(0, ends[1])).length;
                if (ends[2] === node) ends[3] = HF.wm_clean_text(node.data.slice(0, ends[3])).length;
            }
            node.data = HF.wm_clean_text(node.data);
            changed = true;
        }
        if (changed && ends && selection.setBaseAndExtent) selection.setBaseAndExtent(ends[0], ends[1], ends[2], ends[3]);
    };

    HF.wm_sync_editor_tail = function wm_sync_editor_tail(editor) {
        var tail = editor.querySelector('br[data-fm-editor-tail]');
        var text = editor.textContent || '';
        if (!text || text.charAt(text.length - 1) === '\n') {
            if (!tail) {
                tail = document.createElement('br');
                tail.setAttribute('data-fm-editor-tail', '');
            }
            if (!text) editor.textContent = '';
            if (editor.lastChild !== tail) editor.appendChild(tail);
        } else if (tail) tail.remove();
    };

    HF.wm_insert_editor_text = function wm_insert_editor_text(editor, text) {
        text = HF.wm_clean_text(text).replace(/\r/g, '');
        var selection = window.getSelection && window.getSelection();
        var range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
        if (!range || !editor.contains(range.commonAncestorContainer)) {
            range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
        }
        range.deleteContents();
        var node = document.createTextNode(text);
        range.insertNode(node);
        var after = document.createRange();
        after.setStart(node, text.length);
        after.collapse(true);
        if (selection) {
            selection.removeAllRanges();
            selection.addRange(after);
        }
        editor.dispatchEvent(new Event('input', { bubbles: true }));
    };

    HF.wm_paste_plain_text = function wm_paste_plain_text(event, editor) {
        var data = event.clipboardData || window.clipboardData;
        if (!data || typeof data.getData !== 'function' || (data.files && data.files.length)) return false;
        var text = HF.wm_clean_text(data.getData('text/plain') || data.getData('text') || '');
        event.preventDefault();
        if (text) HF.wm_insert_editor_text(editor, text);
        return true;
    };

    HF.wm_editor_dom_is_plain = function wm_editor_dom_is_plain(node) {
        for (var child = node ? node.firstChild : null; child; child = child.nextSibling) {
            if (child.nodeType === 3) {
                continue;
            }
            if (child.nodeType === 1 && child.tagName === 'BR' && child.hasAttribute('data-fm-editor-tail')) continue;
            if (child.nodeType !== 1 || child.tagName !== 'SPAN' ||
                    String(child.className).indexOf('fm-memory-text-match') !== 0) {
                return false;
            }
            for (var inner = child.firstChild; inner; inner = inner.nextSibling) {
                if (inner.nodeType !== 3) {
                    return false;
                }
            }
        }
        return true;
    }

    HF.wm_editor_text = function wm_editor_text(node) {
        if (!node) {
            return '';
        }
        if (HF.wm_editor_dom_is_plain(node)) {
            return HF.wm_clean_text(node.textContent || '').replace(/\r/g, '');
        }
        return HF.wm_clean_text(node.innerText || node.textContent || '').replace(/\r/g, '');
    }

    HF.wm_edit_change_offset = function wm_edit_change_offset(before, after) {
        var a = String(before === null || before === undefined ? '' : before);
        var b = String(after === null || after === undefined ? '' : after);
        if (a === b) {
            return null;
        }
        var shared = Math.min(a.length, b.length);
        var i = 0;
        while (i < shared && a.charCodeAt(i) === b.charCodeAt(i)) {
            i++;
        }
        return i;
    }

    HF.wm_scroll_selection_into_view = function wm_scroll_selection_into_view(editor, margin) {
        if (!editor) {
            return false;
        }
        var selection = window.getSelection && window.getSelection();
        if (!selection || !selection.rangeCount) {
            return false;
        }
        if (!editor.contains(selection.focusNode)) return false;
        editor._fmScrollAnimation = (editor._fmScrollAnimation || 0) + 1;
        var range = document.createRange();
        range.setStart(selection.focusNode, selection.focusOffset);
        range.collapse(true);
        var box = range.getBoundingClientRect();
        if (!box.height) {
            if (!selection.isCollapsed) return false;
            var saved = selection.getRangeAt(0).cloneRange();
            var marker = document.createElement('span');
            marker.style.cssText = 'display:inline-block;width:0;height:1em;padding:0;margin:0;pointer-events:none';
            range.insertNode(marker);
            box = marker.getBoundingClientRect();
            marker.remove();
            selection.removeAllRanges();
            selection.addRange(saved);
        }
        if (!box.height) return false;
        var host = editor.getBoundingClientRect();
        var pad = margin === undefined ? 10 : margin;
        var moved = false;
        if (box.top < host.top + pad) {
            editor.scrollTop -= host.top + pad - box.top;
            moved = true;
        } else if (box.bottom > host.bottom - pad) {
            editor.scrollTop += box.bottom - host.bottom + pad;
            moved = true;
        }
        if (box.left < host.left + pad) {
            editor.scrollLeft -= host.left + pad - box.left;
            moved = true;
        } else if (box.right > host.right - pad) {
            editor.scrollLeft += box.right - host.right + pad;
            moved = true;
        }
        return moved;
    }

    HF.wm_add_history_buttons = function wm_add_history_buttons(record, on_undo, on_redo) {
        var header = record.element.querySelector('.fm-window-titlebar');
        var controls = header && header.querySelector('.fm-window-controls');
        var undo = HF.Util.createElement('button', 'fm-window-title-history');
        var redo = HF.Util.createElement('button', 'fm-window-title-history');
        undo.type = 'button';
        redo.type = 'button';
        undo.textContent = '↶';
        redo.textContent = '↷';
        undo.title = HF.labels.undo;
        redo.title = HF.labels.redo;
        undo.setAttribute('aria-label', HF.labels.undo);
        redo.setAttribute('aria-label', HF.labels.redo);
        undo.addEventListener('click', on_undo);
        redo.addEventListener('click', on_redo);
        if (header) {
            header.insertBefore(undo, controls || null);
            header.insertBefore(redo, controls || null);
        }
        return {
            refresh: function (canUndo, canRedo) {
                undo.disabled = !canUndo;
                redo.disabled = !canRedo;
            }
        };
    }

    HF.wm_create_recover_banner = function wm_create_recover_banner(content, on_recover, on_discard) {
        var banner = HF.Util.createElement('div', 'fm-editor-recover');
        var copy = HF.Util.createElement('span', 'fm-editor-recover-copy', HF.labels.recover_unsaved);
        var actions = HF.Util.createElement('div', 'fm-editor-recover-actions');
        var recover_btn = HF.Util.createElement('button', 'fm-window-action primary', HF.labels.recover);
        var discard_btn = HF.Util.createElement('button', 'fm-window-action', HF.labels.discard_changes);
        recover_btn.type = 'button';
        discard_btn.type = 'button';
        recover_btn.addEventListener('click', function () {
            banner.remove();
            on_recover();
        });
        discard_btn.addEventListener('click', function () {
            banner.remove();
            on_discard();
        });
        actions.appendChild(recover_btn);
        actions.appendChild(discard_btn);
        banner.appendChild(copy);
        banner.appendChild(actions);
        content.appendChild(banner);
        return banner;
    }

    HF.wm_open_text_window = function wm_open_text_window(item, initial_data) {
        return HF.wm_open_memory_text_window(item);
    }

    HF.wm_open_image_window = function wm_open_image_window(item) {
        item = Object.assign({}, item);
        var key = HF.file_key(item), directory = HF.parent_directory(item.path);
        var images = HF.rendered_file_items().map(function(entry) { return entry.item; }).filter(function(candidate) {
            return candidate.type !== 'directory' && (candidate.device_id || '') === (item.device_id || '') &&
                (candidate.device_revision || '') === (item.device_revision || '') && HF.parent_directory(candidate.path) === directory &&
                (candidate.preview === 'image' || HF.file_key(candidate) === key ||
                    HF.state.open_type_map && HF.state.open_type_map[HF.file_key(candidate)] === 'image');
        }).map(function(candidate) { return Object.assign({}, candidate); });
        var index = images.findIndex(function(candidate) { return HF.file_key(candidate) === key; });
        if (index < 0) { images = [item]; index = 0; }
        else images[index] = item;
        var prefix = item.device_id && HF.remote_device_name ? HF.remote_device_name(item.device_id) + ' · ' : '';
        var stage = HF.Util.createElement('div', 'fm-window-media-stage');
        var viewport = HF.Util.createElement('div', 'fm-image-viewport');
        var scale = 1, x = 0, y = 0, pointers = new Map();
        var swipe = { id: null, startX: 0, dx: 0, active: false };
        var tap = { id: null, x: 0, y: 0, t: 0 };
        var zoom_badge = HF.Util.createElement('div', 'fm-image-zoom-badge');
        var zoom_timer = null;
        var error = HF.Util.createElement('div', 'fm-window-media-error', HF.labels.request_failed);
        var image = null;
        stage.appendChild(viewport);
        stage.appendChild(zoom_badge);
        viewport.appendChild(error);
        var content = HF.wm_document_column();
        content.classList.add('fm-media-shell');
        var list_ui = HF.wm_create_list_panel({
            title: HF.labels.contents || HF.tr('Contents'),
            numbered: true
        });
        content.appendChild(stage);
        content.appendChild(list_ui.panel);
        function paint() {
            if (!image || !image.naturalWidth || image.style.display === 'none' || !viewport.clientWidth || !viewport.clientHeight) return;
            var fitScale = Math.min(viewport.clientWidth / image.naturalWidth, viewport.clientHeight / image.naturalHeight);
            var fitWidth = image.naturalWidth * fitScale;
            var fitHeight = image.naturalHeight * fitScale;
            image.style.width = fitWidth + 'px';
            image.style.height = fitHeight + 'px';
            var limitX = Math.max(0, (fitWidth * scale - viewport.clientWidth) / 2);
            var limitY = Math.max(0, (fitHeight * scale - viewport.clientHeight) / 2);
            x = Math.max(-limitX, Math.min(limitX, x)); y = Math.max(-limitY, Math.min(limitY, y));
            image.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
            viewport.classList.toggle('is-zoomed', limitX > 0 || limitY > 0);
            viewport.classList.toggle('is-dragging', pointers.size > 0);
        }
        function point(clientX, clientY) {
            var rect = viewport.getBoundingClientRect();
            return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
        }
        function show_zoom() {
            var value = Math.round((scale - 1) * 100);
            zoom_badge.textContent = (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value) + '%';
            zoom_badge.classList.add('is-visible');
            if (zoom_timer) clearTimeout(zoom_timer);
            zoom_timer = setTimeout(function() { zoom_badge.classList.remove('is-visible'); }, 900);
        }
        function transform(value, from, to) {
            var nextScale = Math.max(.1, Math.min(16, value)), ratio = nextScale / scale;
            x = to.x - (from.x - x) * ratio; y = to.y - (from.y - y) * ratio;
            scale = nextScale; paint(); show_zoom();
        }
        function gesture() {
            var points = Array.from(pointers.values()), first = points[0], second = points[1] || first;
            return { center: point((first.x + second.x) / 2, (first.y + second.y) / 2),
                distance: Math.hypot(first.x - second.x, first.y - second.y) };
        }
        viewport.addEventListener('wheel', function(event) {
            event.preventDefault(); event.stopPropagation();
            if (!image || image.style.display === 'none') return;
            var delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1);
            var anchor = point(event.clientX, event.clientY);
            transform(scale * Math.exp(-Math.max(-240, Math.min(240, delta)) * .002), anchor, anchor);
        }, { passive: false });
        viewport.addEventListener('pointerdown', function(event) {
            if (event.button !== 0 || pointers.size >= 2 || !image || image.style.display === 'none') return;
            event.preventDefault();
            pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
            if (pointers.size > 1) {
                tap.id = null;
                swipe.id = null; swipe.dx = 0; swipe.active = false;
            } else {
                tap.id = event.pointerId;
                tap.x = event.clientX;
                tap.y = event.clientY;
                tap.t = Date.now();
                if (scale === 1) {
                    swipe.id = event.pointerId;
                    swipe.startX = event.clientX;
                    swipe.dx = 0;
                    swipe.active = false;
                }
            }
            viewport.setPointerCapture(event.pointerId); paint();
        });
        viewport.addEventListener('pointermove', function(event) {
            if (!pointers.has(event.pointerId)) return;
            event.preventDefault();
            if (swipe.id === event.pointerId && pointers.size === 1 && scale === 1) {
                swipe.dx = event.clientX - swipe.startX;
                swipe.active = true;
                if (image && image.style.display !== 'none') {
                    image.style.transform = 'translate(' + swipe.dx + 'px,0px) scale(1)';
                }
                return;
            }
            var before = gesture();
            pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
            var after = gesture();
            transform(scale * (before.distance > 0 ? after.distance / before.distance : 1), before.center, after.center);
        });
        function release(event) {
            var swipe_ended = swipe.id === event.pointerId;
            var tapped = tap.id === event.pointerId;
            pointers.delete(event.pointerId);
            if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
            if (tapped) {
                tap.id = null;
                var move_x = event.clientX - tap.x;
                var move_y = event.clientY - tap.y;
                if (pointers.size === 0 && Date.now() - tap.t < 400 && Math.hypot(move_x, move_y) < 12) {
                    var rect = viewport.getBoundingClientRect();
                    var rel = event.clientX - rect.left;
                    var zone = rect.width * 0.22;
                    if (rel < zone || rel > rect.width - zone) {
                        swipe.id = null; swipe.dx = 0; swipe.active = false;
                        paint();
                        attemptShow(index + (rel < zone ? -1 : 1));
                        return;
                    }
                }
            }
            if (swipe_ended) {
                swipe.id = null;
                if (swipe.active) {
                    swipe.active = false;
                    var delta = swipe.dx;
                    swipe.dx = 0;
                    var threshold = Math.max(48, Math.round(viewport.clientWidth * 0.15));
                    if (Math.abs(delta) >= threshold) {
                        attemptShow(index + (delta < 0 ? 1 : -1));
                    } else if (image) {
                        image.style.transition = 'transform .16s ease-out';
                        var snap = image;
                        setTimeout(function() {
                            if (image === snap) image.style.transition = '';
                        }, 180);
                    }
                }
            }
            paint();
        }
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function(type) { viewport.addEventListener(type, release); });
        function clearImage() {
            var ids = Array.from(pointers.keys()); pointers.clear();
            ids.forEach(function(id) { if (viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id); });
            scale = 1; x = 0; y = 0;
            viewport.classList.remove('is-zoomed', 'is-dragging');
            if (!image) return;
            image.onload = null; image.onerror = null;
            image.removeAttribute('src'); image.remove(); image = null;
        }
        var record = HF.window_manager.create({
            title: item.name || HF.tr('Image'),
            icon: item.icon_name || 'image',
            className: 'fm-window-media',
            content: content,
            width: 900,
            height: 650,
            minWidth: 330,
            minHeight: 240,
            onClose: function() {
                document.removeEventListener('keydown', on_image_keydown);
                if (observer) observer.disconnect();
                if (zoom_timer) clearTimeout(zoom_timer);
                clearImage();
            }
        });
        function attemptShow(position) {
            if (position < 0) {
                HF.notify(HF.labels.image_first);
                return;
            }
            if (position >= images.length) {
                HF.notify(HF.labels.image_last);
                return;
            }
            show(position);
        }
        function on_image_keydown(event) {
            if (record.closed || !record.element || !record.element.classList.contains('fm-window-focused')) return;
            var target = event.target;
            if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"], .fm-dialog')) return;
            var dialogs = document.querySelectorAll('.fm-dialog');
            for (var i = 0; i < dialogs.length; i++) {
                if (dialogs[i].style.display === 'block') return;
            }
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            var dir = event.key === 'ArrowRight' ? 1 : -1;
            if (scale > 1) {
                x -= dir * 64;
                paint();
                return;
            }
            attemptShow(index + dir);
        }
        document.addEventListener('keydown', on_image_keydown);
        HF.wm_add_list_button(record, list_ui.panel, HF.labels.contents || HF.tr('Contents'));
        var observer = window.ResizeObserver ? new ResizeObserver(paint) : null;
        if (observer) observer.observe(viewport);
        function show(position, initial) {
            if (record.closed || position < 0 || position >= images.length) return;
            index = position;
            var current = images[index];
            if (!initial) {
                var image_title = current.name || HF.tr('Image');
                record.title_node._fmBaseTitle = image_title;
                record.title_node.textContent = prefix + image_title;
                HF.window_manager.render_taskbar();
            }
            clearImage(); error.style.display = 'none';
            var loading = image = HF.Util.createElement('img', '');
            loading.alt = current.name || ''; loading.style.display = 'none'; loading.draggable = false;
            loading.onload = function() {
                if (record.closed || image !== loading) return;
                error.style.display = 'none'; loading.style.display = 'block'; paint();
            };
            loading.onerror = function() {
                if (record.closed || image !== loading) return;
                loading.style.display = 'none'; error.style.display = 'block';
            };
            viewport.appendChild(loading);
            loading.src = HF.file_io(current).inlineURL(current.path) + '&v=' + encodeURIComponent(current.mtime || 0);
            HF.wm_paint_list_panel(list_ui.list, images, index, function(next) {
                attemptShow(next);
            }, list_ui.numbered);
        }
        show(index, true);
        return record;
    }

    HF.wm_create_list_panel = function wm_create_list_panel(options) {
        options = options || {};
        var panel = HF.Util.createElement('aside', 'fm-media-playlist');
        var head = HF.Util.createElement('div', 'fm-media-playlist-head');
        var title = HF.Util.createElement('div', 'fm-media-playlist-title',
            options.title || HF.labels.contents || HF.tr('Contents'));
        var list = HF.Util.createElement('div', 'fm-media-playlist-list');
        head.appendChild(title);
        if (options.head) {
            head.appendChild(options.head);
        }
        panel.appendChild(head);
        panel.appendChild(list);
        return {
            panel: panel,
            head: head,
            title: title,
            list: list,
            numbered: options.numbered === true
        };
    };

    HF.wm_paint_list_panel = function wm_paint_list_panel(list, items, activeIndex, onSelect, numbered) {
        list.textContent = '';
        var active = null;
        items.forEach(function(entry, index) {
            var row = HF.Util.createElement('button',
                'fm-media-playlist-item' + (index === activeIndex ? ' is-active' : ''));
            row.type = 'button';
            var label = entry.name || entry.path || '';
            if (numbered) {
                var number = HF.Util.createElement('span', 'fm-media-playlist-number', String(index + 1) + '.');
                var name = HF.Util.createElement('span', 'fm-media-playlist-name', label);
                row.appendChild(number);
                row.appendChild(name);
            } else {
                row.textContent = label;
            }
            row.title = entry.path || entry.name || '';
            row.addEventListener('click', function(event) {
                event.stopPropagation();
                onSelect(index, entry);
            });
            list.appendChild(row);
            if (index === activeIndex) {
                active = row;
            }
        });
        if (active && active.scrollIntoView) {
            active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
    };

    HF.wm_set_list_panel_open = function wm_set_list_panel_open(record, panel, open) {
        var button = record && record.list_button;
        panel.classList.toggle('is-open', !!open);
        if (record && record.element) {
            record.element.classList.toggle('has-playlist', !!open);
        }
        if (button) {
            button.classList.toggle('is-active', !!open);
            button.setAttribute('aria-pressed', open ? 'true' : 'false');
        }
    };

    HF.wm_add_list_button = function wm_add_list_button(record, panel, label) {
        var controls = record.element.querySelector('.fm-window-controls');
        if (!controls || !HF.window_manager.add_control) {
            return null;
        }
        var button = HF.window_manager.add_control(controls, 'playlist', '', label, function() {
            HF.wm_set_list_panel_open(record, panel, !panel.classList.contains('is-open'));
        });
        button.setAttribute('aria-pressed', 'false');
        record.list_button = button;
        record.list_panel = panel;
        if (record.minimize_button) {
            controls.insertBefore(button, record.minimize_button);
        }
        var body = record.element.querySelector('.fm-window-body') || record.element;
        body.addEventListener('pointerdown', function(event) {
            if (!panel.classList.contains('is-open')) {
                return;
            }
            if (panel.contains(event.target) || button.contains(event.target)) {
                return;
            }
            HF.wm_set_list_panel_open(record, panel, false);
        });
        return button;
    };

    HF.wm_pdfjs_ready = null;
    HF.wm_ensure_pdfjs = function wm_ensure_pdfjs() {
        if (window.pdfjsLib) {
            return Promise.resolve(window.pdfjsLib);
        }
        if (HF.wm_pdfjs_ready) {
            return HF.wm_pdfjs_ready;
        }
        HF.wm_pdfjs_ready = new Promise(function(resolve, reject) {
            var script = document.createElement('script');
            var version = encodeURIComponent(HF.asset_version || '');
            script.src = '/assets/vendor/pdfjs/pdf.min.js?v=' + version;
            script.onload = function() {
                if (!window.pdfjsLib) {
                    HF.wm_pdfjs_ready = null;
                    reject(new Error('pdf.js'));
                    return;
                }
                window.pdfjsLib.GlobalWorkerOptions.workerSrc =
                    '/assets/vendor/pdfjs/pdf.worker.min.js?v=' + version;
                resolve(window.pdfjsLib);
            };
            script.onerror = function() {
                HF.wm_pdfjs_ready = null;
                reject(new Error('pdf.js'));
            };
            document.head.appendChild(script);
        });
        return HF.wm_pdfjs_ready;
    };

    HF.wm_open_pdf_window = function wm_open_pdf_window(item) {
        var queue = HF.wm_media_siblings(item, 'pdf');
        var prefix = item.device_id && HF.remote_device_name ? HF.remote_device_name(item.device_id) + ' · ' : '';
        var content = HF.wm_document_column();
        content.classList.add('fm-media-shell');
        var stage = HF.Util.createElement('div', 'fm-window-pdf-stage');
        var error = HF.Util.createElement('div', 'fm-window-media-error', HF.labels.pdf_not_supported);
        var pages = HF.Util.createElement('div', 'fm-pdf-pages');
        var hotzone = HF.Util.createElement('div', 'fm-pdf-hotzone');
        var rail = HF.Util.createElement('div', 'fm-pdf-rail');
        stage.appendChild(error);
        stage.appendChild(pages);
        stage.appendChild(hotzone);
        stage.appendChild(rail);
        var meta = HF.Util.createElement('div', 'fm-window-media-meta');
        var path = HF.Util.createElement('span', 'fm-window-media-path', item.path || '-');
        var page_meta = HF.Util.createElement('span', '', '');
        var size = HF.Util.createElement('span', '', item.display_size || HF.format_size(item.size || 0));
        meta.appendChild(path);
        meta.appendChild(page_meta);
        meta.appendChild(size);
        var list_ui = HF.wm_create_list_panel({
            title: HF.labels.contents || HF.tr('Contents'),
            numbered: true
        });
        content.appendChild(stage);
        content.appendChild(meta);
        content.appendChild(list_ui.panel);

        var load_seq = 0;
        var pdf_doc = null;
        var page_slots = [];
        var current_page = 1;
        var fit_scale = 1;
        var rail_timer = null;
        var rail_held = false;
        var skip_page_scroll_pulse = false;

        function fine_hover() {
            return window.matchMedia &&
                window.matchMedia('(hover: hover) and (pointer: fine)').matches;
        }
        var observer = null;
        var resize_observer = null;
        var touch_y = 0;

        function current_item() {
            return queue.items[queue.index] || item;
        }

        function clear_doc() {
            if (observer) {
                observer.disconnect();
                observer = null;
            }
            if (pdf_doc && pdf_doc.destroy) {
                try { pdf_doc.destroy(); } catch (ignore) {}
            }
            pdf_doc = null;
            page_slots = [];
            pages.textContent = '';
            rail.textContent = '';
            page_meta.textContent = '';
        }

        function paint_playlist() {
            HF.wm_paint_list_panel(list_ui.list, queue.items, queue.index, function(index) {
                show_at(index);
            }, list_ui.numbered);
        }

        function set_rail_open(open) {
            stage.classList.toggle('is-rail-open', !!open);
        }

        function rail_pointer_inside() {
            if (rail_held) {
                return true;
            }
            if (!fine_hover()) {
                return false;
            }
            return (rail.matches && rail.matches(':hover')) ||
                (hotzone.matches && hotzone.matches(':hover'));
        }

        function hold_rail() {
            if (rail_held) {
                return;
            }
            rail_held = true;
            keep_rail();
            document.addEventListener('pointerup', release_rail, true);
            document.addEventListener('pointercancel', release_rail, true);
        }

        function release_rail() {
            if (!rail_held) {
                return;
            }
            rail_held = false;
            document.removeEventListener('pointerup', release_rail, true);
            document.removeEventListener('pointercancel', release_rail, true);
            schedule_rail_close();
        }

        function schedule_rail_close(force) {
            if (rail_timer) clearTimeout(rail_timer);
            rail_timer = setTimeout(function() {
                rail_timer = null;
                if (!force && rail_pointer_inside()) {
                    return;
                }
                set_rail_open(false);
            }, 3000);
        }

        function keep_rail() {
            if (rail_timer) clearTimeout(rail_timer);
            set_rail_open(true);
        }

        function pulse_rail() {
            keep_rail();
            schedule_rail_close();
        }

        function mark_current_page() {
            page_slots.forEach(function(slot) {
                if (slot.thumb) slot.thumb.classList.toggle('is-active', slot.number === current_page);
            });
            page_meta.textContent = page_slots.length ? (current_page + ' / ' + page_slots.length) : '';
        }

        function scroll_to_page(number) {
            var slot = page_slots[number - 1];
            if (!slot || !slot.canvas) {
                return;
            }
            current_page = number;
            mark_current_page();
            skip_page_scroll_pulse = true;
            var canvas_rect = slot.canvas.getBoundingClientRect();
            var pages_rect = pages.getBoundingClientRect();
            pages.scrollTop += canvas_rect.top - pages_rect.top;
            skip_page_scroll_pulse = false;
            render_page(slot, fit_scale);
            schedule_rail_close(true);
        }

        function render_page(slot, scale) {
            if (!pdf_doc || slot.rendering || slot.rendered_scale === scale) {
                return;
            }
            slot.rendering = true;
            pdf_doc.getPage(slot.number).then(function(page) {
                if (record.closed || slot.seq !== load_seq) {
                    return;
                }
                var viewport = page.getViewport({ scale: scale });
                var dpr = Math.min(window.devicePixelRatio || 1, 2);
                slot.canvas.width = Math.floor(viewport.width * dpr);
                slot.canvas.height = Math.floor(viewport.height * dpr);
                slot.canvas.style.width = Math.floor(viewport.width) + 'px';
                slot.canvas.style.height = Math.floor(viewport.height) + 'px';
                var context = slot.canvas.getContext('2d');
                context.setTransform(dpr, 0, 0, dpr, 0, 0);
                return page.render({ canvasContext: context, viewport: viewport }).promise.then(function() {
                    slot.rendered_scale = scale;
                    slot.rendering = false;
                });
            }).catch(function() {
                slot.rendering = false;
            });
        }

        function render_thumb(slot) {
            if (!pdf_doc || slot.thumb_done) {
                return;
            }
            pdf_doc.getPage(slot.number).then(function(page) {
                if (record.closed || slot.seq !== load_seq) {
                    return;
                }
                var viewport = page.getViewport({ scale: 68 / page.getViewport({ scale: 1 }).width });
                slot.thumb_canvas.width = Math.floor(viewport.width);
                slot.thumb_canvas.height = Math.floor(viewport.height);
                return page.render({
                    canvasContext: slot.thumb_canvas.getContext('2d'),
                    viewport: viewport
                }).promise.then(function() {
                    slot.thumb_done = true;
                });
            }).catch(function() {});
        }

        function layout_pages() {
            if (!pdf_doc || !page_slots.length) {
                return;
            }
            pdf_doc.getPage(1).then(function(page) {
                if (record.closed || page_slots[0].seq !== load_seq) {
                    return;
                }
                var base = page.getViewport({ scale: 1 });
                fit_scale = Math.max(0.25, (Math.max(160, pages.clientWidth - 8)) / base.width);
                var css_w = Math.floor(base.width * fit_scale);
                var css_h = Math.floor(base.height * fit_scale);
                page_slots.forEach(function(slot) {
                    slot.rendered_scale = 0;
                    slot.canvas.style.width = css_w + 'px';
                    slot.canvas.style.height = css_h + 'px';
                });
                var nearby = page_slots.slice(Math.max(0, current_page - 1), current_page + 1);
                nearby.forEach(function(slot) { render_page(slot, fit_scale); });
                if (!observer) {
                    page_slots.forEach(function(slot) { render_page(slot, fit_scale); });
                }
            }).catch(function() {});
        }

        function build_pages(doc, seq) {
            pdf_doc = doc;
            var count = doc.numPages || 0;
            var index;
            for (index = 1; index <= count; index++) {
                (function(number) {
                    var canvas = HF.Util.createElement('canvas', 'fm-pdf-page');
                    canvas.setAttribute('data-page', String(number));
                    pages.appendChild(canvas);
                    var thumb = HF.Util.createElement('button', 'fm-pdf-thumb');
                    thumb.type = 'button';
                    var thumb_canvas = HF.Util.createElement('canvas', '');
                    var num = HF.Util.createElement('span', 'fm-pdf-thumb-num', String(number));
                    thumb.appendChild(thumb_canvas);
                    thumb.appendChild(num);
                    thumb.addEventListener('click', function(event) {
                        event.preventDefault();
                        event.stopPropagation();
                        scroll_to_page(number);
                    });
                    rail.appendChild(thumb);
                    page_slots.push({
                        number: number,
                        canvas: canvas,
                        thumb: thumb,
                        thumb_canvas: thumb_canvas,
                        rendering: false,
                        rendered_scale: 0,
                        thumb_done: false,
                        seq: seq
                    });
                })(index);
            }
            current_page = 1;
            mark_current_page();
            observer = window.IntersectionObserver ? new IntersectionObserver(function(entries) {
                var visible = [];
                entries.forEach(function(entry) {
                    if (!entry.isIntersecting) {
                        return;
                    }
                    var number = Number(entry.target.getAttribute('data-page') || 0);
                    var slot = page_slots[number - 1];
                    if (slot) {
                        visible.push(slot);
                        render_page(slot, fit_scale);
                        render_thumb(slot);
                    }
                });
                if (visible.length) {
                    visible.sort(function(a, b) { return a.number - b.number; });
                    current_page = visible[0].number;
                    mark_current_page();
                }
            }, { root: pages, threshold: 0.35 }) : null;
            page_slots.forEach(function(slot) {
                if (observer) observer.observe(slot.canvas);
            });
            layout_pages();
            page_slots.slice(0, 8).forEach(render_thumb);
        }

        function show_at(index) {
            if (index < 0 || index >= queue.items.length) {
                return;
            }
            queue.index = index;
            var next = current_item();
            if (record.title_node) {
                var pdf_title = next.name || HF.tr('PDF');
                record.title_node._fmBaseTitle = pdf_title;
                record.title_node.textContent = prefix + pdf_title;
                if (HF.window_manager.render_taskbar) HF.window_manager.render_taskbar();
            }
            path.textContent = next.path || '-';
            size.textContent = next.display_size || HF.format_size(next.size || 0);
            error.style.display = 'none';
            paint_playlist();
            if (record.closed) {
                return;
            }
            var seq = ++load_seq;
            clear_doc();
            page_meta.textContent = HF.tr('Loading…');
            Promise.all([HF.wm_ensure_pdfjs(), HF.file_io(next).readAll(next.path)]).then(function(parts) {
                if (record.closed || seq !== load_seq) {
                    return;
                }
                return parts[0].getDocument({
                    data: new Uint8Array(parts[1]),
                    disableAutoFetch: true,
                    disableStream: true,
                    disableRange: true
                }).promise;
            }).then(function(doc) {
                if (record.closed || seq !== load_seq) {
                    if (doc && doc.destroy) doc.destroy();
                    return;
                }
                build_pages(doc, seq);
            }).catch(function() {
                if (record.closed || seq !== load_seq) {
                    return;
                }
                error.style.display = 'block';
            });
        }

        var record = HF.window_manager.create({
            title: item.name || HF.tr('PDF'),
            icon: item.icon_name || 'pdf',
            className: 'fm-window-pdf',
            content: content,
            width: 960,
            height: 700,
            minWidth: 360,
            minHeight: 300,
            onClose: function() {
                load_seq++;
                if (rail_held) {
                    rail_held = false;
                    document.removeEventListener('pointerup', release_rail, true);
                    document.removeEventListener('pointercancel', release_rail, true);
                }
                if (rail_timer) clearTimeout(rail_timer);
                if (resize_observer) resize_observer.disconnect();
                stage.removeEventListener('pointermove', on_pointer);
                stage.removeEventListener('pointerleave', schedule_rail_close);
                pages.removeEventListener('scroll', on_pages_scroll);
                rail.removeEventListener('scroll', on_rail_scroll);
                rail.removeEventListener('pointerdown', hold_rail);
                rail.removeEventListener('pointerup', release_rail);
                rail.removeEventListener('pointercancel', release_rail);
                pages.removeEventListener('wheel', stop_bubble, true);
                pages.removeEventListener('touchstart', on_touch_start, { capture: true });
                pages.removeEventListener('touchmove', on_touch_move, { capture: true });
                clear_doc();
            }
        });
        function on_pointer(event) {
            if (rail_held || rail.contains(event.target)) {
                keep_rail();
                return;
            }
            var rect = stage.getBoundingClientRect();
            if (event.clientX - rect.left <= 36) {
                keep_rail();
            } else {
                schedule_rail_close();
            }
        }
        function on_pages_scroll() {
            if (skip_page_scroll_pulse) {
                return;
            }
            pulse_rail();
        }
        function on_rail_scroll() {
            keep_rail();
        }
        function stop_bubble(event) {
            event.stopPropagation();
        }
        function on_touch_start(event) {
            if (event.touches && event.touches.length) {
                touch_y = event.touches[0].clientY;
            }
        }
        function on_touch_move(event) {
            if (event.touches && event.touches.length >= 2) {
                return;
            }
            event.stopPropagation();
            if (!event.touches || !event.touches.length) {
                return;
            }
            var dy = event.touches[0].clientY - touch_y;
            var at_top = pages.scrollTop <= 0;
            var at_bottom = pages.scrollTop + pages.clientHeight >= pages.scrollHeight - 1;
            if ((at_top && dy > 0) || (at_bottom && dy < 0)) {
                event.preventDefault();
            }
        }
        stage.addEventListener('pointermove', on_pointer);
        stage.addEventListener('pointerleave', schedule_rail_close);
        hotzone.addEventListener('pointerenter', keep_rail);
        rail.addEventListener('pointerenter', keep_rail);
        rail.addEventListener('pointerleave', function() {
            if (rail_held) {
                return;
            }
            schedule_rail_close();
        });
        rail.addEventListener('pointerdown', hold_rail);
        rail.addEventListener('pointerup', release_rail);
        rail.addEventListener('pointercancel', release_rail);
        pages.addEventListener('scroll', on_pages_scroll, { passive: true });
        rail.addEventListener('scroll', on_rail_scroll, { passive: true });
        pages.addEventListener('wheel', stop_bubble, { passive: true, capture: true });
        pages.addEventListener('touchstart', on_touch_start, { passive: true, capture: true });
        pages.addEventListener('touchmove', on_touch_move, { passive: false, capture: true });
        HF.wm_add_list_button(record, list_ui.panel, HF.labels.contents || HF.tr('Contents'));
        if (window.ResizeObserver) {
            resize_observer = new ResizeObserver(function() {
                if (pdf_doc) layout_pages();
            });
            resize_observer.observe(pages);
        }
        paint_playlist();
        show_at(queue.index);
        return record;
    };

    HF.wm_media_siblings = function wm_media_siblings(item, kind) {
        var key = HF.file_key(item);
        var directory = HF.parent_directory(item.path);
        var items = HF.rendered_file_items().map(function(entry) { return entry.item; }).filter(function(candidate) {
            return candidate.type !== 'directory' && (candidate.device_id || '') === (item.device_id || '') &&
                (candidate.device_revision || '') === (item.device_revision || '') &&
                HF.parent_directory(candidate.path) === directory &&
                (candidate.preview === kind || HF.file_key(candidate) === key ||
                    HF.state.open_type_map && HF.state.open_type_map[HF.file_key(candidate)] === kind);
        }).map(function(candidate) { return Object.assign({}, candidate); });
        var index = items.findIndex(function(candidate) { return HF.file_key(candidate) === key; });
        if (index < 0) {
            items = [Object.assign({}, item)];
            index = 0;
        } else {
            items[index] = Object.assign({}, item);
        }
        return { items: items, index: index };
    };

    HF.wm_open_video_window = function wm_open_video_window(item) {
        var is_audio = item.preview === 'audio';
        var kind = is_audio ? 'audio' : 'video';
        var queue = HF.wm_media_siblings(item, kind);
        var prefix = item.device_id && HF.remote_device_name ? HF.remote_device_name(item.device_id) + ' · ' : '';
        var autoplay_next = true;
        var previous_track_button = null;
        var next_track_button = null;
        var audio_controls = null;
        var content = HF.wm_document_column();
        content.classList.add('fm-media-shell');
        var stage = HF.Util.createElement('div', is_audio ? 'fm-window-audio-stage' : 'fm-window-video-stage');
        var error = HF.Util.createElement('div', 'fm-window-media-error', is_audio ? HF.labels.request_failed : HF.labels.video_format_error);
        var video = HF.Util.createElement(is_audio ? 'audio' : 'video', '');
        video.controls = true;
        video.playsInline = true;
        video.preload = 'metadata';
        var art = null;
        var track_title = null;
        if (is_audio) {
            art = HF.Util.createElement('div', 'fm-audio-art');
            var art_icon = HF.Util.createElement('img', '');
            art_icon.alt = '';
            art_icon.src = typeof HF.icon_url === 'function' ? HF.icon_url('music') : '';
            art.appendChild(art_icon);
            track_title = HF.Util.createElement('div', 'fm-audio-title', item.name || '');
            stage.appendChild(art);
            stage.appendChild(track_title);
        }
        stage.appendChild(error);
        if (is_audio) {
            audio_controls = HF.Util.createElement('div', 'fm-audio-controls');
            previous_track_button = HF.Util.createElement('button', 'fm-audio-track-control', '⏮');
            next_track_button = HF.Util.createElement('button', 'fm-audio-track-control', '⏭');
            previous_track_button.type = 'button';
            next_track_button.type = 'button';
            var previous_track_label = HF.labels.previous_track || HF.tr('Previous track');
            var next_track_label = HF.labels.next_track || HF.tr('Next track');
            previous_track_button.setAttribute('aria-label', previous_track_label);
            previous_track_button.title = previous_track_label;
            next_track_button.setAttribute('aria-label', next_track_label);
            next_track_button.title = next_track_label;
            previous_track_button.addEventListener('click', function(event) {
                event.preventDefault();
                event.stopPropagation();
                play_at(queue.index - 1, true);
            });
            next_track_button.addEventListener('click', function(event) {
                event.preventDefault();
                event.stopPropagation();
                play_at(queue.index + 1, true);
            });
            audio_controls.appendChild(previous_track_button);
            audio_controls.appendChild(video);
            audio_controls.appendChild(next_track_button);
            stage.appendChild(audio_controls);
        } else {
            stage.appendChild(video);
        }
        var meta = HF.Util.createElement('div', 'fm-window-media-meta');
        var path = HF.Util.createElement('span', 'fm-window-media-path', item.path || '-');
        var buffer = HF.Util.createElement('span', '', (HF.labels.buffered || HF.tr('Buffered')) + ': 0%');
        var size = HF.Util.createElement('span', '', item.display_size || HF.format_size(item.size || 0));
        meta.appendChild(path);
        meta.appendChild(buffer);
        meta.appendChild(size);
        var hint = HF.Util.createElement('div', 'fm-window-video-hint', HF.labels.video_no_range);
        hint.style.display = 'none';
        var autoplay_wrap = HF.Util.createElement('label', 'fm-media-autoplay');
        var autoplay_box = HF.Util.createElement('input', '');
        autoplay_box.type = 'checkbox';
        autoplay_box.checked = true;
        autoplay_wrap.appendChild(autoplay_box);
        autoplay_wrap.appendChild(document.createTextNode(' ' + (HF.labels.autoplay_next || HF.tr('Play next automatically'))));
        var list_ui = HF.wm_create_list_panel({
            title: HF.labels.playlist || HF.tr('Playlist'),
            head: autoplay_wrap,
            numbered: true
        });
        content.appendChild(stage);
        content.appendChild(meta);
        content.appendChild(hint);
        content.appendChild(list_ui.panel);

        function current_item() {
            return queue.items[queue.index] || item;
        }

        function update_buffer(waiting) {
            var duration = Number(video.duration || 0);
            var buffered_end = 0;
            if (video.buffered && video.buffered.length) {
                buffered_end = video.buffered.end(video.buffered.length - 1);
            }
            var percent = duration > 0 && isFinite(duration) ? Math.min(100, buffered_end / duration * 100) : 0;
            buffer.textContent = (waiting ? HF.labels.buffering : HF.labels.buffered) + ': ' + Math.round(percent) + '%';
        }

        function paint_playlist() {
            HF.wm_paint_list_panel(list_ui.list, queue.items, queue.index, function(index) {
                play_at(index, true);
            }, list_ui.numbered);
            if (previous_track_button) previous_track_button.disabled = queue.index <= 0;
            if (next_track_button) next_track_button.disabled = queue.index >= queue.items.length - 1;
        }

        function probe_range_support(url) {
            if (is_audio || typeof window.fetch !== 'function') {
                return;
            }
            window.fetch(url, { method: 'HEAD', credentials: 'same-origin' }).then(function(response) {
                var ranges = response.headers.get('Accept-Ranges') || response.headers.get('accept-ranges');
                hint.style.display = ranges && ranges.toLowerCase().indexOf('bytes') >= 0 ? 'none' : 'block';
            }).catch(function() {
                hint.style.display = 'none';
            });
        }

        function play_at(index, user) {
            if (index < 0 || index >= queue.items.length) {
                return;
            }
            queue.index = index;
            var next = current_item();
            if (record.title_node) {
                var media_title = next.name || HF.tr(is_audio ? 'Music' : 'Video');
                record.title_node._fmBaseTitle = media_title;
                record.title_node.textContent = prefix + media_title;
                if (HF.window_manager.render_taskbar) HF.window_manager.render_taskbar();
            }
            path.textContent = next.path || '-';
            size.textContent = next.display_size || HF.format_size(next.size || 0);
            if (track_title) {
                track_title.textContent = next.name || '';
            }
            error.style.display = 'none';
            paint_playlist();
            if (record.closed) {
                return;
            }
            var source = HF.file_io(next).inlineURL(next.path) + '&v=' + encodeURIComponent(next.mtime || 0);
            probe_range_support(source);
            video.src = source;
            video.load();
            if (user) {
                var play = video.play();
                if (play && typeof play.catch === 'function') {
                    play.catch(function() {});
                }
            }
        }

        var record = HF.window_manager.create({
            title: item.name || HF.tr(is_audio ? 'Music' : 'Video'),
            icon: item.icon_name || (is_audio ? 'music' : 'video'),
            className: is_audio ? 'fm-window-audio' : 'fm-window-video',
            content: content,
            width: is_audio ? 460 : 960,
            height: is_audio ? 520 : 650,
            minWidth: is_audio ? 360 : 420,
            minHeight: is_audio ? 380 : 280,
            onClose: function() {
                video.pause();
                video.onerror = null;
                video.onprogress = null;
                video.onloadedmetadata = null;
                video.onwaiting = null;
                video.onended = null;
                video.removeAttribute('src');
                video.load();
            }
        });
        HF.wm_add_list_button(record, list_ui.panel, HF.labels.playlist || HF.tr('Playlist'));
        autoplay_box.addEventListener('change', function() {
            autoplay_next = !!autoplay_box.checked;
        });
        video.onerror = function() {
            var media_error = video.error;
            error.textContent = (is_audio ? HF.labels.request_failed : HF.labels.video_format_error) +
                (media_error ? ' [code=' + media_error.code + ']' : '');
            error.style.display = 'block';
        };
        video.onprogress = function() { update_buffer(false); };
        video.onloadedmetadata = function() { update_buffer(false); };
        video.onloadeddata = function() { error.style.display = 'none'; };
        video.oncanplay = function() { update_buffer(false); };
        video.onwaiting = function() { update_buffer(true); };
        video.onended = function() {
            if (autoplay_next && queue.index + 1 < queue.items.length) {
                play_at(queue.index + 1, true);
            }
        };
        paint_playlist();
        play_at(queue.index, false);
        return record;
    }

    HF.wm_decode_utf8 = function wm_decode_utf8(bytes, preserve_bom) {
        if (window.TextDecoder) {
            return new TextDecoder('utf-8', { ignoreBOM: !!preserve_bom }).decode(bytes);
        }
        var binary = '';
        for (var index = 0; index < bytes.length; index++) {
            binary += String.fromCharCode(bytes[index]);
        }
        try { return decodeURIComponent(escape(binary)); } catch (error) { return binary; }
    }

    HF.wm_encode_utf8 = function wm_encode_utf8(text) {
        var value = String(text || '');
        if (window.TextEncoder) {
            return new TextEncoder().encode(value);
        }
        var encoded = unescape(encodeURIComponent(value));
        var bytes = new Uint8Array(encoded.length);
        for (var index = 0; index < encoded.length; index++) {
            bytes[index] = encoded.charCodeAt(index);
        }
        return bytes;
    }

    HF.wm_hex_offset = function wm_hex_offset(value) {
        return '0x' + Math.max(0, Number(value || 0)).toString(16).toUpperCase().padStart(8, '0');
    }

    HF.wm_escape_regex = function wm_escape_regex(value) {
        return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    HF.wm_animate_scroll = function wm_animate_scroll(element, left, top, duration) {
        var token = element._fmScrollAnimation = (element._fmScrollAnimation || 0) + 1;
        var start_left = element.scrollLeft, start_top = element.scrollTop;
        var end_left = left === undefined ? start_left : Math.max(0, left);
        var end_top = top === undefined ? start_top : Math.max(0, top);
        if (Math.abs(start_left - end_left) < 1 && Math.abs(start_top - end_top) < 1) {
            return Promise.resolve();
        }
        return new Promise(function(resolve) {
            var started = null;
            function frame(now) {
                if (element._fmScrollAnimation !== token) { resolve(); return; }
                if (started === null) started = now;
                var progress = Math.min(1, (now - started) / (duration || 180));
                var eased = 1 - Math.pow(1 - progress, 3);
                element.scrollLeft = start_left + (end_left - start_left) * eased;
                element.scrollTop = start_top + (end_top - start_top) * eased;
                if (progress < 1) window.requestAnimationFrame(frame); else resolve();
            }
            window.requestAnimationFrame(frame);
        });
    }

    HF.wm_parse_hex_bytes = function wm_parse_hex_bytes(value) {
        var compact = String(value || '').replace(/\s+/g, '');
        if (!compact || compact.length % 2 || !/^[0-9a-f]+$/i.test(compact)) return null;
        var bytes = new Uint8Array(compact.length / 2);
        for (var index = 0; index < compact.length; index += 2) bytes[index / 2] = parseInt(compact.substr(index, 2), 16);
        return bytes;
    }

    HF.wm_reset_search_state = function wm_reset_search_state(model) {
        model.matches = [];
        model.current = -1;
        model.query = '';
        model.match_total = 0;
        model.match_base = 0;
        model.advance_to = null;
    }

    HF.wm_first_intersecting_match = function wm_first_intersecting_match(matches, start_index) {
        var low = 0;
        var high = matches.length - 1;
        while (low <= high) {
            var middle = Math.floor((low + high) / 2);
            var match = matches[middle];
            if (match.index + match.length <= start_index) {
                low = middle + 1;
            } else {
                high = middle - 1;
            }
        }
        return low;
    }

    HF.wm_match_at = function wm_match_at(matches, index) {
        var match_index = HF.wm_first_intersecting_match(matches, index);
        var match = matches[match_index];
        return match && index >= match.index && index < match.index + match.length ? match : null;
    }

    HF.wm_commit_search = function wm_commit_search(model, query, matches, direction) {
        var previous_query = model.query;
        var previous_current = model.current;
        model.matches = matches || [];
        model.query = query || '';
        if (!model.matches.length) {
            model.current = -1;
            model.advance_to = null;
            return -1;
        }
        if (model.advance_to != null) {
            var want = model.advance_to;
            model.advance_to = null;
            for (var ai = 0; ai < model.matches.length; ai++) {
                var hit = model.matches[ai];
                var at = hit && hit.index != null ? hit.index : hit;
                if (at >= want) {
                    model.current = ai;
                    return ai;
                }
            }
            model.current = 0;
            return 0;
        }
        if (!direction) {
            model.current = -1;
            return -1;
        }
        model.current = previous_query === model.query && previous_current >= 0 ?
            (previous_current + (Number(direction) < 0 ? -1 : 1) + model.matches.length) % model.matches.length :
            (Number(direction) < 0 ? model.matches.length - 1 : 0);
        return model.current;
    }

    HF.wm_refresh_search_counter = function wm_refresh_search_counter(search, model) {
        var absolute = model.current < 0 ? -1 : (model.match_base || 0) + model.current;
        search.setStatus(absolute, model.match_total || model.matches.length);
    }

    HF.wm_read_editor_file = function wm_read_editor_file(item) {
        return HF.file_io(item).readAll(item.path).then(function(buffer) {
            return {
                bytes: new Uint8Array(buffer),
                size: buffer.byteLength,
                mtime: Number(item.mtime || 0)
            };
        });
    }

    HF.wm_upload_editor_blob = function wm_upload_editor_blob(item, blob, progress, text_mode) {
        return new Promise(function(resolve, reject) {
            var xhr = new XMLHttpRequest();
            var form = new FormData();
            form.append('content', blob, item.name || 'content.bin');
            var upload_url;
            if (item.device_id) {
                var remote_parts = String(item.path || '').split('/');
                var remote_name = remote_parts.pop();
                var remote_dir = remote_parts.join('/') || '/';
                upload_url = HF.file_io(item).requestURL('api_upload', remote_dir, {
                    rpc_action: 'save_editor_upload',
                    text: text_mode ? '1' : '0',
                    relative_path: remote_name,
                    target_dir: remote_dir,
                    overwrite: '1',
                    preserve_permissions: '1'
                });
            } else {
                upload_url = HF.api.save_editor_upload + '?path=' + encodeURIComponent(item.path) + (text_mode ? '&text=1' : '');
            }
            xhr.open('POST', upload_url, true);
            if (item.device_id) xhr.setRequestHeader('Content-Type', 'application/octet-stream');
            xhr.upload.onprogress = function(event) {
                if (event.lengthComputable && progress) {
                    progress(event.loaded, event.total);
                }
            };
            xhr.onload = function() {
                var response = null;
                try { response = JSON.parse(xhr.responseText || '{}'); } catch (error) {}
                if (xhr.status >= 200 && xhr.status < 300 && response && response.code === 0) {
                    resolve(response.data || {});
                } else {
                    reject((response && response.message) || HF.labels.save_failed);
                }
            };
            xhr.onerror = function() { reject(HF.labels.save_failed); };
            xhr.send(item.device_id ? blob : form);
        });
    }

    HF.wm_create_upload_progress = function wm_create_upload_progress() {
        var node = HF.Util.createElement('div', 'fm-editor-upload-progress');
        var bar = HF.Util.createElement('span', '');
        node.appendChild(bar);
        return {
            node: node,
            set: function(loaded, total) {
                node.classList.add('show');
                bar.style.width = total > 0 ? Math.min(100, loaded * 100 / total) + '%' : '0%';
            },
            hide: function() {
                node.classList.remove('show');
                bar.style.width = '0';
            }
        };
    }

    HF.wm_create_memory_footer = function wm_create_memory_footer(session, on_save, on_close, on_cursor_click) {
        var footer = HF.Util.createElement('div', 'fm-window-doc-footer');
        var status = HF.Util.createElement('div', 'fm-paged-editor-status');
        var size = HF.Util.createElement('span', '', '-');
        var state_node = HF.Util.createElement('span', '', '-');
        var cursor_node = HF.Util.createElement('span', 'fm-window-doc-cursor', '');
        cursor_node.style.display = 'none';
        if (typeof on_cursor_click === 'function') {
            cursor_node.classList.add('is-clickable');
            cursor_node.title = HF.labels.line_numbers;
            cursor_node.addEventListener('click', on_cursor_click);
            cursor_node.style.display = '';
        }
        status.appendChild(size);
        status.appendChild(state_node);
        status.appendChild(cursor_node);
        var actions = HF.Util.createElement('div', 'fm-window-doc-actions');
        var close = HF.wm_window_action(HF.tr('Close'), false);
        var save = HF.wm_window_action(HF.tr('Save'), true);
        actions.appendChild(close);
        actions.appendChild(save);
        footer.appendChild(status);
        footer.appendChild(actions);
        close.addEventListener('click', on_close);
        save.addEventListener('click', on_save);
        return {
            element: footer,
            refresh: function() {
                size.textContent = HF.labels.text_size + ': ' + HF.format_size(session.size());
                state_node.textContent = session.saving ? HF.tr('Saving…') : (session.dirty ? HF.tr('Unsaved') : (session.readonly ? HF.tr('Read only') : HF.tr('Saved')));
                save.disabled = session.readonly || session.saving || !session.dirty;
                close.disabled = session.saving;
            },
            setCursor: function(line, column, page, page_total) {
                if (line === null || line === undefined || column === null || column === undefined) {
                    return;
                }
                var current_page = page === undefined || page === null ? 1 : page;
                var total_pages = page_total === undefined || page_total === null ? 1 : page_total;
                var page_text = '|' + HF.tr('Page') + current_page + '/' + total_pages;
                cursor_node.textContent = HF.labels.text_line + line + '/' + HF.labels.text_column + column + page_text;
                cursor_node.style.display = '';
            }
        };
    }

    HF.wm_create_search = function wm_create_search(record, content, options) {
        var shell = HF.Util.createElement('div', 'fm-editor-search-shell');
        var row = HF.Util.createElement('div', 'fm-editor-search-row');
        var input = HF.Util.createElement('input', 'fm-editor-search-input');
        input.type = 'search';
        input.placeholder = options.placeholder || HF.tr('Search');
        var count = HF.Util.createElement('span', 'fm-editor-search-count', '0/0');
        var previous = HF.Util.createElement('button', 'fm-editor-search-nav', '↑');
        var next = HF.Util.createElement('button', 'fm-editor-search-nav', '↓');
        var case_label = HF.Util.createElement('label', 'fm-editor-search-option');
        var case_box = HF.Util.createElement('input', '');
        case_box.type = 'checkbox';
        case_label.appendChild(case_box);
        case_label.appendChild(document.createTextNode(HF.tr('Match case')));
        [previous, next].forEach(function(button) { button.type = 'button'; });
        row.appendChild(input); row.appendChild(count); row.appendChild(previous); row.appendChild(next); row.appendChild(case_label);
        shell.appendChild(row);

        var replace_row = HF.Util.createElement('div', 'fm-editor-replace-row');
        var replacement = HF.Util.createElement('input', 'fm-editor-replace-input');
        replacement.type = 'text';
        replacement.placeholder = options.replacePlaceholder || HF.tr('Replace with');
        var replace_button = HF.Util.createElement('button', 'fm-editor-replace-action', HF.tr('Replace'));
        var replace_all_button = HF.Util.createElement('button', 'fm-editor-replace-action', HF.tr('Replace all'));
        replace_button.type = 'button';
        replace_all_button.type = 'button';
        var regex_box = null;
        replace_row.appendChild(replacement);
        replace_row.appendChild(replace_button);
        replace_row.appendChild(replace_all_button);
        var regex_label = HF.Util.createElement('label', 'fm-editor-search-option');
        regex_box = HF.Util.createElement('input', '');
        regex_box.type = 'checkbox';
        regex_label.appendChild(regex_box);
        regex_label.appendChild(document.createTextNode(HF.tr('Regular expression')));
        replace_row.appendChild(regex_label);
        var ascii_box = null;
        var jump_box = null;
        var regex_on = false;
        var case_by_user = null;
        if (options.hex) {
            var ascii_label = HF.Util.createElement('label', 'fm-editor-search-option');
            ascii_box = HF.Util.createElement('input', '');
            ascii_box.type = 'checkbox';
            ascii_label.appendChild(ascii_box);
            ascii_label.appendChild(document.createTextNode(HF.tr('Search as ASCII')));
            row.insertBefore(ascii_label, case_label);
        }
        function text_mode() {
            return !options.hex || !!(ascii_box && (ascii_box.checked || regex_box.checked));
        }
        function parse_offset(v) {
            var val = String(v || '').trim();
            if (!val) {
                return -1;
            }
            var n = /^(?:0x)?[0-9a-f]+$/i.test(val) ? parseInt(val, 16) : NaN;
            return Number.isSafeInteger(n) && n >= 0 ? n : -1;
        }
        if (options.offsetJump) {
            var jump_label = HF.Util.createElement('label', 'fm-editor-search-option');
            jump_box = HF.Util.createElement('input', '');
            jump_box.type = 'checkbox';
            jump_label.appendChild(jump_box);
            jump_label.appendChild(document.createTextNode(HF.tr('Offset')));
            replace_row.appendChild(jump_label);
            var jump_exec = function (quiet) {
                if (!jump_box.checked) return false;
                var v = String(input.value || '').trim();
                if (!v) {
                    if (quiet) options.clear();
                    return true;
                }
                var n = parse_offset(v);
                if (n < 0) {
                    if (quiet) options.clear(); else HF.set_warning_status(HF.tr('Invalid offset'));
                    return true;
                }
                options.offsetJump(n);
                return true;
            };
            input.addEventListener('keydown', function (event) {
                if (event.key === 'Enter' && jump_exec()) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            });
            (function () {
                var orig_next = null;
                [previous, next].forEach(function (b) {
                    var orig = b.onclick;
                });
            })();
            var prev_handler = function (e) { if (jump_exec()) { e.preventDefault(); e.stopPropagation(); } };
            var orig_prev_click = previous.onclick;
            previous.addEventListener('click', prev_handler, true);
            next.addEventListener('click', prev_handler, true);
        }
        function sync_search_boxes(who) {
            if (jump_box && jump_box.checked && (ascii_box.checked || regex_box.checked)) {
                if (who === jump_box) {
                    ascii_box.checked = false;
                    regex_box.checked = false;
                } else {
                    jump_box.checked = false;
                }
            }
            if (ascii_box && ascii_box.checked && regex_box.checked) {
                if (who === regex_box) {
                    ascii_box.checked = false;
                } else {
                    regex_box.checked = false;
                }
            }
            var off_locked = !!(jump_box && jump_box.checked);
            if (jump_box) {
                replacement.disabled = off_locked;
                replace_all_button.disabled = off_locked;
                replace_button.disabled = off_locked;
            }
            if (regex_box.checked !== regex_on) {
                if (regex_box.checked) {
                    case_by_user = case_box.checked;
                } else if (case_by_user !== null) {
                    case_box.checked = case_by_user;
                    case_by_user = null;
                }
                regex_on = regex_box.checked;
            }
            var as_text = text_mode();
            case_box.disabled = !as_text || regex_box.checked;
            if (regex_box.checked) case_box.checked = true;
            else if (!as_text) case_box.checked = false;
            case_label.title = !as_text ? HF.tr('Only applies to ASCII text search') : (regex_box.checked ? HF.tr('Regex search is always case sensitive') : '');
            if (options.hex) {
                ascii_box.disabled = regex_box.checked;
                regex_box.disabled = !!ascii_box.checked;
                replace_button.disabled = off_locked;
                replace_button.title = '';
                replacement.placeholder = as_text ? HF.tr('Replace with') : (options.replacePlaceholder || HF.tr('Replace hex value'));
            }
            input.placeholder = (jump_box && jump_box.checked)
                ? HF.tr('Offset, e.g. 0x1A2B or 6699')
                : (as_text ? HF.tr('Search text') : (options.placeholder || HF.tr('Search')));
        }
        [ascii_box, case_box, regex_box, jump_box].forEach(function (box) {
            if (box) box.addEventListener('change', function () { sync_search_boxes(box); });
        });
        sync_search_boxes();
        shell.appendChild(replace_row);
        content.insertBefore(shell, content.firstChild);

        var header = record.element.querySelector('.fm-window-titlebar');
        var controls = header && header.querySelector('.fm-window-controls');
        var search_button = HF.Util.createElement('button', 'fm-window-title-search');
        search_button.type = 'button';
        search_button.title = HF.tr('Search');
        if (header) header.insertBefore(search_button, controls || null);

        var timer = null;
        function execute(direction) {
            if (timer) clearTimeout(timer);
            timer = null;
            if (jump_box && jump_box.checked) {
                if (!direction) jump_exec(true);
                return;
            }
            options.search(input.value, !!(regex_box && regex_box.checked), case_box.checked,
                direction || 0, text_mode());
        }
        function replace_step(all) {
            if (!options.replaceStep || (jump_box && jump_box.checked)) {
                return;
            }
            options.replaceStep(replacement.value, all, 1);
        }
        function schedule() {
            if (timer) clearTimeout(timer);
            timer = setTimeout(function() { execute(0); }, 160);
        }
        input.addEventListener('input', schedule);
        [case_box, regex_box, ascii_box].forEach(function (box) {
            if (box) box.addEventListener('change', schedule);
        });
        if (jump_box) jump_box.addEventListener('change', function () {
            if (jump_box.checked) execute(0); else schedule();
        });
        input.addEventListener('keydown', function(event) { if (event.key === 'Enter') { event.preventDefault(); if (options.offsetJump && jump_box && jump_box.checked) return; if (options.hex && options.offsetJump && !text_mode() && (/^0x[0-9a-fA-F]+$/i).test(String(input.value || '').trim())) { var on = parse_offset(input.value); if (on >= 0) { options.offsetJump(on); return; } } execute(1); } });
        previous.addEventListener('click', function() { execute(-1); });
        next.addEventListener('click', function() { execute(1); });
        replace_button.addEventListener('click', function() { replace_step(false); });
        replace_all_button.addEventListener('click', function() { replace_step(true); });
        function close_search() {
            if (timer) clearTimeout(timer);
            input.value = '';
            replacement.value = '';
            shell.classList.remove('show');
            search_button.classList.remove('is-open');
            options.clear();
        }
        search_button.addEventListener('click', function(event) {
            event.preventDefault();
            event.stopPropagation();
            var opening = !search_button.classList.contains('is-open');
            search_button.classList.toggle('is-open', opening);
            shell.classList.toggle('show', opening);
            if (opening) {
                setTimeout(function() { input.focus(); input.select(); }, 0);
            }
            else {
                close_search();
            }
        });
        return {
            setStatus: function(current, total) {
                count.textContent = total ? (current + 1) + '/' + total : '0/0';
                previous.disabled = !total;
                next.disabled = !total;
                replace_button.disabled = !total;
                replace_all_button.disabled = !total;
            },
            setProgress: function(found, scanned, size) {
                count.textContent = found + '/… ' + (size ? Math.min(100, Math.floor(scanned * 100 / size)) : 100) + '%';
                previous.disabled = true;
                next.disabled = true;
                replace_button.disabled = true;
                replace_all_button.disabled = true;
            }
        };
    }

    var GUTTER_MEASURE_BUDGET = 20000;

    function wm_is_wide_code(code) {
        return (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) ||
            (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) ||
            (code >= 0xfe30 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xff60) ||
            (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x1f300 && code <= 0x1f64f) ||
            (code >= 0x20000 && code <= 0x3fffd);
    }

    HF.wm_line_cells = function wm_line_cells(line, tab) {
        var col = 0;
        for (var i = 0; i < line.length; i++) {
            var code = line.charCodeAt(i);
            if (code === 9) {
                col += tab - (col % tab);
            } else if (code !== 10 && code !== 13) {
                col += wm_is_wide_code(code) ? 2 : 1;
            }
        }
        return col;
    }

    HF.wm_gutter_rows = function wm_gutter_rows(lines, capacity, cells_of, measure, budget) {
        var rows = new Array(lines.length);
        var i;
        var cells;
        var pending = [];
        if (!(budget > 0)) {
            budget = GUTTER_MEASURE_BUDGET;
        }
        for (i = 0; i < lines.length; i++) {
            rows[i] = 1;
        }
        if (capacity > 0) {
            for (i = 0; i < lines.length; i++) {
                cells = cells_of(lines[i]);
                if (cells <= capacity) {
                    continue;
                }
                if (pending.length < budget) {
                    pending.push(i);
                } else {
                    rows[i] = Math.max(1, Math.ceil(cells / capacity));
                }
            }
            if (pending.length) {
                measure(pending, rows);
            }
        }
        return rows;
    }

    HF.wm_open_memory_text_window = function wm_open_memory_text_window(item) {
        var session = {
            item: item,
            original: '',
            text: '',
            dirty: false,
            readonly: !HF.can_modify_system_path(item.path),
            saving: false,
            matches: [],
            current: -1,
            query: '',
            caseSensitive: false,
            eol: '\n',
            wrap: HF.state.preferences.editor_auto_wrap === 1,
            renderTimer: null
        };
        var history = HF.Util.createHistory(100, 0);
        var content = HF.wm_document_column();
        var tip = HF.Util.createElement('div', 'fm-window-doc-tip');
        var text_shell = HF.Util.createElement('div', 'fm-memory-text-shell');
        if (HF.state.preferences.show_line_numbers === 1) {
            text_shell.classList.add('is-line-numbers-visible');
        }
        var gutter = HF.Util.createElement('pre', 'fm-memory-text-gutter');
        var editor = HF.Util.createElement('pre', 'fm-memory-contenteditable');
        editor.contentEditable = session.readonly ? 'false' : 'true';
        editor.spellcheck = false;
        editor.style.overflowAnchor = 'none';
        if (session.readonly) {
            HF.set_warning_status(HF.labels.system_folder_blocked);
        }
        text_shell.appendChild(gutter);
        text_shell.appendChild(editor);
        if (session.wrap) {
            editor.classList.add('is-wrap');
        }
        var progress = HF.wm_create_upload_progress();
        content.appendChild(tip);
        content.appendChild(text_shell);
        content.appendChild(progress.node);

        function tip_text(message, type) {
            HF.wm_set_tip(tip, message || '', type || '');
        }

        function editor_text() {
            return HF.wm_editor_text(editor);
        }

        function selection_offset() {
            var selection = window.getSelection && window.getSelection();
            if (!selection || !selection.rangeCount || !editor.contains(selection.anchorNode)) {
                return null;
            }
            var range = selection.getRangeAt(0).cloneRange();
            var before = document.createRange();
            before.selectNodeContents(editor);
            before.setEnd(range.startContainer, range.startOffset);
            return before.toString().length;
        }

        function restore_selection(offset) {
            if (offset === null || offset === undefined || document.activeElement !== editor) return;
            var range = document.createRange();
            var tail = editor.lastChild;
            if (offset >= session.text.length && tail && tail.nodeType === 1 && tail.hasAttribute('data-fm-editor-tail')) {
                range.setStartBefore(tail);
            } else {
                var walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, null);
                var remaining = Math.max(0, offset), node;
                range.selectNodeContents(editor);
                range.collapse(false);
                while ((node = walker.nextNode())) {
                    if (remaining <= node.nodeValue.length) { range.setStart(node, remaining); break; }
                    remaining -= node.nodeValue.length;
                }
            }
            range.collapse(true);
            var selection = window.getSelection();
            selection.removeAllRanges(); selection.addRange(range);
        }

        var gutter_rows = [];
        var gutter_offsets = [];
        var gutter_total = 0;
        var gutter_line_h = 21;
        var gutter_pad_top = 0;
        var gutter_pad_bottom = 0;
        var gutter_mirror = null;
        var gutter_rendered_range = null;
        var gutter_tab_size = 4;
        var gutter_layout_waits = 0;

        function gutter_line_height() {
            var cs = window.getComputedStyle(editor);
            gutter_line_h = parseFloat(cs.lineHeight) || 21;
            gutter_pad_top = parseFloat(cs.paddingTop) || 0;
            gutter_pad_bottom = parseFloat(cs.paddingBottom) || 0;
            return gutter_line_h;
        }

        function gutter_capacity() {
            var cs = window.getComputedStyle(editor);
            var width = editor.clientWidth;
            var inner = width - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
            if (!(width > 0) || !(inner > 0)) {
                return 0;
            }
            if (!gutter_mirror) {
                gutter_mirror = document.createElement('div');
                gutter_mirror.className = 'fm-memory-contenteditable is-wrap fm-memory-gutter-mirror';
                gutter_mirror.style.position = 'fixed';
                gutter_mirror.style.left = '-99999px';
                gutter_mirror.style.top = '0';
                gutter_mirror.style.visibility = 'hidden';
                gutter_mirror.style.pointerEvents = 'none';
                document.body.appendChild(gutter_mirror);
            }
            gutter_mirror.style.fontFamily = cs.fontFamily;
            gutter_mirror.style.fontSize = cs.fontSize;
            gutter_mirror.style.lineHeight = cs.lineHeight;
            gutter_mirror.style.tabSize = cs.tabSize;
            gutter_mirror.style.paddingLeft = cs.paddingLeft;
            gutter_mirror.style.paddingRight = cs.paddingRight;
            gutter_mirror.style.boxSizing = 'border-box';
            gutter_mirror.style.width = width + 'px';
            gutter_mirror.textContent = '';
            var probe = document.createElement('div');
            probe.textContent = '0000000000000000';
            gutter_mirror.appendChild(probe);
            var cell = probe.getBoundingClientRect().width / 16;
            var tab = parseFloat(cs.tabSize) || 4;
            if (!(cell > 0)) {
                gutter_mirror.textContent = '';
                return 0;
            }
            gutter_tab_size = tab;
            gutter_mirror.textContent = '';
            return Math.max(1, Math.floor((inner - 1) / cell));
        }

        function measure_rows(lines, pending, rows) {
            var mirror = gutter_mirror;
            for (var b = 0; b < pending.length; b += 512) {
                var last = Math.min(pending.length, b + 512);
                var frag = document.createDocumentFragment();
                var cells = [];
                var k;
                for (k = b; k < last; k++) {
                    var cell_node = document.createElement('div');
                    cell_node.textContent = lines[pending[k]] || ' ';
                    cells.push(cell_node);
                    frag.appendChild(cell_node);
                }
                mirror.appendChild(frag);
                for (k = 0; k < cells.length; k++) {
                    rows[pending[b + k]] = Math.max(1,
                        Math.round(cells[k].getBoundingClientRect().height / gutter_line_h));
                }
                mirror.textContent = '';
            }
        }

        function compute_gutter(text) {
            gutter_line_height();
            var lines = text.split('\n');
            var n = lines.length;
            var measuring = session.wrap && text_shell.classList.contains('is-line-numbers-visible');
            var capacity = 0;
            if (measuring) {
                capacity = gutter_capacity();
                if (capacity) {
                    gutter_layout_waits = 0;
                } else if (gutter_layout_waits < 20) {
                    gutter_layout_waits++;
                    schedule_gutter();
                }
            }
            var tab = gutter_tab_size;
            var rows = HF.wm_gutter_rows(lines, capacity, function (line) {
                return HF.wm_line_cells(line, tab);
            }, function (pending, out) {
                measure_rows(lines, pending, out);
            });
            gutter_rows = rows;
            var offsets = new Array(n);
            var acc = gutter_pad_top;
            for (var o = 0; o < n; o++) {
                offsets[o] = acc;
                acc += rows[o] * gutter_line_h;
            }
            gutter_offsets = offsets;
            gutter_total = acc + gutter_pad_bottom;
            gutter_rendered_range = null;
        }

        function render_gutter() {
            if (!gutter_offsets.length) { return; }
            var n = gutter_rows.length;
            var top = editor.scrollTop;
            var view_h = gutter.clientHeight || editor.clientHeight || 0;
            var lo = 0, hi = n - 1;
            while (lo <= hi) {
                var mid = (lo + hi) >> 1;
                if (gutter_offsets[mid] + gutter_rows[mid] * gutter_line_h <= top) {
                    lo = mid + 1;
                } else {
                    hi = mid - 1;
                }
            }
            var first = Math.max(0, lo - 2);
            var end = first;
            while (end < n && gutter_offsets[end] < top + view_h) { end++; }
            end = Math.min(n, end + 2);
            var inner = gutter.firstChild;
            if (!inner || inner.className !== 'fm-memory-gutter-inner') {
                inner = document.createElement('div');
                inner.className = 'fm-memory-gutter-inner';
                gutter.appendChild(inner);
            }
            inner.style.transform = 'translateY(' + (-top) + 'px)';
            if (gutter_rendered_range && gutter_rendered_range[0] === first && gutter_rendered_range[1] === end) {
                return;
            }
            gutter_rendered_range = [first, end];
            inner.textContent = '';
            var frag = document.createDocumentFragment();
            var top_spacer = document.createElement('div');
            top_spacer.className = 'fm-memory-gutter-spacer';
            top_spacer.style.height = gutter_offsets[first] + 'px';
            frag.appendChild(top_spacer);
            for (var i = first; i < end; i++) {
                var line_div = document.createElement('div');
                line_div.className = 'fm-memory-gutter-line';
                var num = document.createElement('div');
                num.className = 'fm-memory-gutter-number';
                num.textContent = String(i + 1);
                line_div.appendChild(num);
                for (var r = 1; r < gutter_rows[i]; r++) {
                    var mark = document.createElement('div');
                    mark.className = 'fm-memory-gutter-wrap';
                    mark.textContent = '↲';
                    line_div.appendChild(mark);
                }
                frag.appendChild(line_div);
            }
            inner.appendChild(frag);
            var bottom_spacer = document.createElement('div');
            bottom_spacer.className = 'fm-memory-gutter-spacer';
            bottom_spacer.style.height = Math.max(0, gutter_total - (end < n ? gutter_offsets[end] : gutter_total)) + 'px';
            inner.appendChild(bottom_spacer);
        }

        var text_search_worker = null;
        var text_search_timeout = null;
        function stop_text_search() {
            if (text_search_timeout) clearTimeout(text_search_timeout);
            text_search_timeout = null;
            if (text_search_worker) text_search_worker.terminate();
            text_search_worker = null;
        }

        function clear() {
            session.searchGeneration = (session.searchGeneration || 0) + 1;
            stop_text_search();
            HF.wm_reset_search_state(session);
            HF.wm_refresh_search_counter(search, session);
            render_dom();
        }

        var TEXT_MATCH_LIMIT = 20000;
        function find(query, case_sensitive, regex) {
            if (!query) {
                return [];
            }
            var regexp;
            try {
                regexp = new RegExp(regex ? query : HF.wm_escape_regex(query), 'g' + (case_sensitive ? '' : 'i'));
            } catch (error) {
                HF.set_warning_status(HF.tr('Invalid regular expression'));
                return [];
            }
            var matches = [];
            var match;
            while ((match = regexp.exec(session.text))) {
                if (matches.length >= TEXT_MATCH_LIMIT) {
                    HF.set_warning_status(HF.tr('Too many matches to display'));
                    return [];
                }
                matches.push({ index: match.index, length: match[0].length });
                if (!match[0].length) {
                    regexp.lastIndex++;
                }
            }
            return matches;
        }

        function render_dom(preserve_cursor) {
            var cursor = preserve_cursor ? selection_offset() : null;
            var top = editor.scrollTop, left = editor.scrollLeft;
            while (editor.firstChild) {
                editor.removeChild(editor.firstChild);
            }
            var text = session.text;
            compute_gutter(text);
            render_gutter();
            var position = 0;
            var match_index = 0;
            while (match_index < session.matches.length) {
                var match = session.matches[match_index];
                if (match.index > position) {
                    editor.appendChild(document.createTextNode(text.slice(position, match.index)));
                }
                var end = match.index + match.length;
                if (end > match.index) {
                    var mark = HF.Util.createElement('span', 'fm-memory-text-match' + (match_index === session.current ? ' is-current' : ''));
                    mark.setAttribute('data-match-index', String(match_index));
                    mark.textContent = text.slice(match.index, end);
                    editor.appendChild(mark);
                }
                position = Math.max(position, end);
                match_index++;
            }
            if (position < text.length) {
                editor.appendChild(document.createTextNode(text.slice(position)));
            }
            HF.wm_sync_editor_tail(editor);
            restore_selection(cursor);
            editor.scrollTop = top; editor.scrollLeft = left;
        }

        function navigate(index, preserve_cursor) {
            if (!session.matches.length) {
                clear();
                return;
            }
            session.current = (index + session.matches.length) % session.matches.length;
            HF.wm_refresh_search_counter(search, session);
            render_dom(!!preserve_cursor);
            var mark = editor.querySelector('[data-match-index="' + session.current + '"]');
            if (mark) {
                var editor_rect = editor.getBoundingClientRect();
                var mark_rect = mark.getBoundingClientRect();
                var top = Math.max(0, editor.scrollTop + mark_rect.top - editor_rect.top - editor.clientHeight * 0.4);
                var left = Math.max(0, editor.scrollLeft + mark_rect.left - editor_rect.left - editor.clientWidth * 0.35);
                HF.wm_animate_scroll(editor, left, top, 210);
            }
        }

        function search_text(query, regex, case_sensitive, direction) {
            var same_query = query === session.query && session.caseSensitive === !!case_sensitive && session.useRegex === !!regex;
            // Once a scan finishes, navigation should move through the same
            // results rather than restart an asynchronous scan at match zero.
            if (direction && same_query && session.matches.length) {
                var next = session.current < 0 ? (direction < 0 ? session.matches.length - 1 : 0) : session.current + direction;
                navigate(next, document.activeElement === editor);
                return;
            }
            if (!same_query) session.current = -1;
            session.caseSensitive = !!case_sensitive;
            session.useRegex = !!regex;
            // Publish the active query before starting the worker, so edits
            // while it is running restart the new query, not an old one.
            session.query = query || '';
            var generation = (session.searchGeneration || 0) + 1;
            session.searchGeneration = generation;
            stop_text_search();
            var text = session.text;
            if (!query || (!regex && text.length <= 1048576)) {
                var found = find(query, session.caseSensitive, session.useRegex);
                session.match_total = found.length;
                var current = HF.wm_commit_search(session, query, found, direction);
                if (current >= 0) navigate(current);
                else { HF.wm_refresh_search_counter(search, session); render_dom(document.activeElement === editor); }
                return;
            }
            var regexp;
            try {
                regexp = new RegExp(regex ? query : HF.wm_escape_regex(query), 'g' + (case_sensitive ? '' : 'i'));
            } catch (error) {
                HF.set_warning_status(HF.tr('Invalid regular expression'));
                session.match_total = 0;
                HF.wm_commit_search(session, query, [], 0);
                HF.wm_refresh_search_counter(search, session);
                render_dom(document.activeElement === editor);
                return;
            }
            session.matches = [];
            session.current = -1;
            session.match_total = 0;
            search.setProgress(0, 0, text.length);
            function finish(matches) {
                if (session.searchGeneration !== generation) return;
                stop_text_search();
                var current = HF.wm_commit_search(session, query, matches, direction);
                session.match_total = matches.length;
                if (current >= 0) navigate(current, document.activeElement === editor);
                else { HF.wm_refresh_search_counter(search, session); render_dom(document.activeElement === editor); }
            }
            function failed(message) {
                if (session.searchGeneration !== generation) return;
                stop_text_search();
                HF.set_warning_status(HF.tr(message));
                finish([]);
            }
            if (window.Worker) {
                try {
                    var base = new URL(HF.resource || '/', location.href);
                    var script = new URL('js/text-search-worker.js', base);
                    script.searchParams.set('v', HF.asset_version || '');
                    var worker = text_search_worker = new Worker(script.href);
                    worker.onmessage = function(event) {
                        if (worker !== text_search_worker || session.searchGeneration !== generation) return;
                        var result = event.data || {};
                        if (result.type === 'progress') search.setProgress(result.count, result.done, text.length);
                        else if (result.type === 'done') finish(result.matches);
                        else if (result.type === 'error') failed(result.message || 'Search failed');
                    };
                    worker.onerror = function(event) { if (event.preventDefault) event.preventDefault(); failed('Search worker is unavailable'); };
                    text_search_timeout = setTimeout(function() { failed('Search timed out'); }, 20000);
                    worker.postMessage({ text: text, source: regexp.source, flags: regexp.flags });
                    return;
                } catch (error) { stop_text_search(); }
            }
            // A regex can hang in a single exec call, so without workers it is
            // safer to report that limitation than freeze the entire editor.
            if (regex) { failed('Search worker is unavailable'); return; }
            var matches = [];
            function scan_literal() {
                if (session.searchGeneration !== generation) return;
                var match; var iterations = 0;
                while (iterations++ < 4096 && (match = regexp.exec(text))) {
                    if (matches.length >= TEXT_MATCH_LIMIT) { failed('Too many matches to display'); return; }
                    matches.push({ index: match.index, length: match[0].length });
                    if (!match[0].length) regexp.lastIndex++;
                }
                if (match) {
                    search.setProgress(matches.length, Math.min(text.length, regexp.lastIndex), text.length);
                    setTimeout(scan_literal, 0);
                } else finish(matches);
            }
            setTimeout(scan_literal, 0);
        }

        function save() {
            if (session.readonly || session.saving || !session.dirty) {
                return;
            }
            session.saving = true;
            footer.refresh();
            session.text = HF.wm_clean_text(session.text);
            var value = session.eol === '\r\n' ? session.text.replace(/\n/g, '\r\n') : session.text;
            var bytes = HF.wm_encode_utf8(value);
            HF.wm_upload_editor_blob(item, new Blob([bytes], { type: 'application/octet-stream' }), function(loaded, total) {
                progress.set(loaded, total);
            }, true).then(function(data) {
                session.saving = false;
                session.original = session.text;
                session.dirty = false;
                HF.Recovery.clearBuffer(HF.file_key(item));
                history_buttons.refresh(history.canUndo(), history.canRedo());
                progress.hide();
                item.size = Number(data.size || bytes.length);
                item.mtime = Number(data.mtime || item.mtime || 0);
                item.display_size = HF.format_size(item.size);
                item.display_mtime = HF.format_time(item.mtime);
                tip_text('');
                footer.refresh();
            }).catch(function(error) {
                session.saving = false;
                progress.hide();
                footer.refresh();
                tip_text(error || HF.labels.save_failed, 'error');
            });
        }

        var record = HF.window_manager.create({
            title: item.path || item.name,
            icon: item.icon_name || 'text',
            className: 'fm-window-text-document',
            content: content,
            width: 820,
            height: 590,
            minWidth: 390,
            minHeight: 270,
            applyLineNumbers: function(on) {
                if (text_shell.classList.contains('is-line-numbers-visible') === !!on) return;
                text_shell.classList.toggle('is-line-numbers-visible', !!on);
                if (on) {
                    compute_gutter(session.text);
                    render_gutter();
                }
            },
            applyWrap: function(on) {
                session.wrap = !!on;
                editor.classList.toggle('is-wrap', session.wrap);
                compute_gutter(session.text);
                render_gutter();
            },
            beforeClose: function() {
                if (session.saving) { return false; }
                if (!session.dirty) { return true; }
                return HF.confirm_window({
                    title: HF.tr('Close'),
                    message: HF.labels.discard_text_changes
                });
            },
            onClose: function() {
                session.searchGeneration = (session.searchGeneration || 0) + 1;
                stop_text_search();
                if (prism) prism.dispose();
                if (caret_frame) cancelAnimationFrame(caret_frame);
                if (gutter_timer) clearTimeout(gutter_timer);
                if (gutter_raf) cancelAnimationFrame(gutter_raf);
                if (gutter_mirror) gutter_mirror.remove();
                editor._fmScrollAnimation = (editor._fmScrollAnimation || 0) + 1;
                HF.Recovery.clearBuffer(HF.file_key(item)); window.removeEventListener('resize', on_window_resize); document.removeEventListener('selectionchange', update_cursor); }
        });
        var footer = HF.wm_create_memory_footer({
            size: function() { return HF.wm_encode_utf8(session.text).length; },
            get saving() { return session.saving; },
            get dirty() { return session.dirty; },
            get readonly() { return session.readonly; }
        }, save, function() { HF.window_manager.close(record); }, function() {
            var show = !text_shell.classList.contains('is-line-numbers-visible');
            HF.save_show_line_numbers(show ? 1 : 0);
        });
        content.appendChild(footer.element);

        var prism = HF.bind_prism_highlight ? HF.bind_prism_highlight(editor, item.path || item.name) : null;
        record.options.applyPrism = function(on) { if (prism) prism.setEnabled(on); };
        var history_buttons = HF.wm_add_history_buttons(record, undo_edit, redo_edit);
        var last_cursor = null;

        function cursor_position() {
            var offset = selection_offset();
            if (offset === null) {
                return null;
            }
            var text = session.text;
            var line = 1;
            for (var ci = 0; ci < offset; ci++) {
                if (text.charCodeAt(ci) === 10) {
                    line++;
                }
            }
            var line_start = offset;
            while (line_start > 0 && text.charCodeAt(line_start - 1) !== 10) {
                line_start--;
            }
            return { line: line, column: offset - line_start + 1 };
        }

        function update_cursor() {
            var pos = cursor_position();
            if (pos) {
                footer.setCursor(pos.line, pos.column);
            }
            var off = selection_offset();
            if (off !== null) {
                last_cursor = off;
            }
        }

        function recovery_save() {
            if (session.dirty) {
                HF.Recovery.saveBuffer('text', HF.file_key(item), {
                    text: session.text,
                    cursor: selection_offset(),
                    scrollTop: editor.scrollTop,
                    scrollLeft: editor.scrollLeft
                });
            } else {
                HF.Recovery.clearBuffer(HF.file_key(item));
            }
        }

        function edit_state() {
            return {
                text: session.text,
                cursor: selection_offset(),
                scrollTop: editor.scrollTop,
                scrollLeft: editor.scrollLeft
            };
        }

        function apply_edit_state(state) {
            var changed = HF.wm_edit_change_offset(session.text, state.text);
            session.text = HF.wm_clean_text(state.text);
            session.dirty = session.text !== session.original;
            if (session.query) {
                search_text(session.query, session.useRegex, session.caseSensitive, 0);
            } else {
                render_dom(false);
            }
            editor.scrollTop = Number(state.scrollTop) || 0;
            editor.scrollLeft = Number(state.scrollLeft) || 0;
            var at = changed === null ? state.cursor : changed;
            if (typeof at === 'number') {
                editor.focus({ preventScroll: true });
                restore_selection(at);
                HF.wm_scroll_selection_into_view(editor);
                update_cursor();
            }
            footer.refresh();
            history_buttons.refresh(history.canUndo(), history.canRedo());
            recovery_save();
        }

        function undo_edit() {
            var prev = history.undo(edit_state());
            if (prev === null) {
                return;
            }
            apply_edit_state(prev);
        }

        function redo_edit() {
            var next = history.redo(edit_state());
            if (next === null) {
                return;
            }
            apply_edit_state(next);
        }

        history_buttons.refresh(history.canUndo(), history.canRedo());

        var search = HF.wm_create_search(record, content, {
            placeholder: HF.tr('Search text'),
            replacePlaceholder: HF.tr('Replace with'),
            hex: false,
            clear: clear,
            search: search_text,
            replaceStep: function(value, all, direction) {
                value = HF.wm_clean_text(value);
                if (!session.matches.length) {
                    return;
                }
                var current = session.current >= 0 ? session.current : (direction < 0 ? session.matches.length - 1 : 0);
                var list = all ? session.matches.slice() : [session.matches[current]];
                list.sort(function(a, b) { return a.index - b.index; });
                var text = session.text;
                var parts = [], position = 0;
                history.capture(edit_state());
                list.forEach(function(match) {
                    parts.push(text.slice(position, match.index), value);
                    position = match.index + match.length;
                });
                parts.push(text.slice(position));
                session.text = parts.join('');
                session.dirty = true;
                session.advance_to = all ? 0 : list[0].index;
                // Rescan with the same cancellation/time budget as initial
                // searches; never run arbitrary regex on the UI thread.
                search_text(session.query, session.useRegex, session.caseSensitive, 0);
                footer.refresh();
                history_buttons.refresh(history.canUndo(), history.canRedo());
                recovery_save();
            }
        });
        document.addEventListener('selectionchange', update_cursor);
        editor.addEventListener('click', update_cursor);
        editor.addEventListener('keydown', function() {
            var off = selection_offset();
            if (off !== null) { last_cursor = off; }
        });
        editor.addEventListener('keyup', update_cursor);
        editor.addEventListener('blur', update_cursor);

        var caret_frame = null, composing = false;
        function reveal_caret() {
            if (record.closed || composing || document.activeElement !== editor) return;
            HF.wm_scroll_selection_into_view(editor);
            if (caret_frame) cancelAnimationFrame(caret_frame);
            caret_frame = requestAnimationFrame(function() {
                caret_frame = null;
                if (record.closed || composing || document.activeElement !== editor) return;
                HF.wm_scroll_selection_into_view(editor);
                render_gutter(); update_cursor(); recovery_save();
            });
        }

        var gutter_raf = null;
        editor.addEventListener('scroll', function() {
            if (gutter_raf) { return; }
            var raf = window.requestAnimationFrame || function(fn) { setTimeout(fn, 16); };
            gutter_raf = raf(function() {
                gutter_raf = null;
                render_gutter();
            });
        });
        var on_window_resize = function() { schedule_gutter(); };
        window.addEventListener('resize', on_window_resize);

        var gutter_timer = null;
        function schedule_gutter() {
            if (gutter_timer) {
                clearTimeout(gutter_timer);
            }
            gutter_timer = setTimeout(function() {
                gutter_timer = null;
                compute_gutter(session.text);
                render_gutter();
            }, 160);
        }

        editor.addEventListener('paste', function(event) {
            if (session.readonly) {
                return;
            }
            var cursor = selection_offset();
            if (cursor !== null) last_cursor = cursor;
            pending_history_state = edit_state();
            HF.wm_paste_plain_text(event, editor);
        });

        var pending_history_state = null;
        editor.addEventListener('input', function(event) {
            if (event.isComposing || composing) return;
            HF.wm_clean_editor(editor);
            var cursor = selection_offset();
            var collapsed = window.getSelection().isCollapsed;
            HF.wm_sync_editor_tail(editor);
            var next = editor_text();
            if (next === session.text) {
                pending_history_state = null;
                if (collapsed) restore_selection(cursor);
                reveal_caret();
                return;
            }
            history.capture(pending_history_state || {
                text: session.text,
                cursor: last_cursor,
                scrollTop: editor.scrollTop,
                scrollLeft: editor.scrollLeft
            });
            pending_history_state = null;
            session.text = next;
            if (collapsed) restore_selection(cursor);
            session.dirty = next !== session.original;
            if (session.query) {
                session.advance_to = null;
                search_text(session.query, session.useRegex, session.caseSensitive, 0);
            }
            reveal_caret();
            schedule_gutter();
            footer.refresh();
            history_buttons.refresh(history.canUndo(), history.canRedo());
            recovery_save();
        });

        editor.addEventListener('compositionstart', function() { pending_history_state = edit_state(); composing = true; });
        editor.addEventListener('compositionend', function() { composing = false; editor.dispatchEvent(new Event('input', { bubbles: true })); });

        var profile = HF.state.preferences.editor_auto_indent === 1 ?
            HF.wm_indent_profile_for(item.path, session.text) : null;
        var unit = profile ? HF.wm_indent_unit(session.text) : '    ';
        function insert_newline(indented) {
            var offset = selection_offset();
            if (offset !== null) last_cursor = offset;
            var extra = '';
            profile = HF.state.preferences.editor_auto_indent === 1 ? HF.wm_indent_profile_for(item.path, session.text) : null;
            unit = profile ? HF.wm_indent_unit(session.text) : '    ';
            pending_history_state = edit_state();
            if (indented && profile) {
                var before = offset === null ? session.text : session.text.slice(0, offset);
                var current_line = before.slice(before.lastIndexOf('\n') + 1);
                var indent = (current_line.match(/^[ \t]*/) || [''])[0];
                var masked = HF.wm_mask_line(current_line, profile);
                var step = (profile.open && profile.open.test(masked)) || HF.wm_line_delta(masked) > 0 || (profile.cont && profile.cont.test(masked));
                extra = indent + (step ? unit : '');
            }
            HF.wm_insert_editor_text(editor, '\n' + extra);
        }
        editor.addEventListener('beforeinput', function(event) {
            if (session.readonly || composing || event.isComposing || !event.cancelable) return;
            if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') {
                pending_history_state = edit_state();
            }
            if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
                event.preventDefault(); insert_newline(event.inputType === 'insertParagraph');
            }
        });
        editor.addEventListener('keydown', function(event) {
            if (composing || event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter' && !session.readonly) {
                event.preventDefault(); insert_newline(!event.shiftKey);
            }
            else if (HF.state.preferences.editor_auto_indent === 1 && profile && profile.close && !session.readonly &&
                    (event.key === '}' || event.key === ')' || event.key === ']')) {
                var pos = selection_offset();
                if (pos !== null) {
                    var b = session.text.slice(0, pos);
                    var seg = b.slice(b.lastIndexOf('\n') + 1);
                    if (/^[ \t]+$/.test(seg) && seg.length >= unit.length &&
                            seg.slice(-unit.length) === unit) {
                        event.preventDefault();
                        for (var d = 0; d < unit.length; d++) document.execCommand('delete');
                        document.execCommand('insertText', false, event.key);
                    }
                }
            }
        });

        content.addEventListener('keydown', function(event) {
            var mod = event.ctrlKey || event.metaKey;
            if (!mod) {
                return;
            }
            var key = (event.key || '').toLowerCase();
            if (key === 'z') {
                event.preventDefault();
                if (event.shiftKey) {
                    redo_edit();
                } else {
                    undo_edit();
                }
            } else if (key === 'y') {
                event.preventDefault();
                redo_edit();
            }
        });

        function start_load() {
            tip_text('');
            HF.wm_read_editor_file(item).then(function(data) {
                var raw = HF.wm_decode_utf8(data.bytes, true);
                session.eol = raw.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
                session.original = raw.replace(/\r\n/g, '\n');
                session.text = HF.wm_clean_text(session.original);
                session.dirty = session.text !== session.original;
                last_cursor = 0;
                render_dom(false);
                footer.refresh();
                footer.setCursor(1, 1);
                history_buttons.refresh(history.canUndo(), history.canRedo());
                tip_text('');
            }).catch(function(error) { tip_text(error || HF.labels.request_failed, 'error'); });
        }

        if (HF.Recovery.hasBuffer(HF.file_key(item)) === 'text') {
            HF.wm_create_recover_banner(content, function() {
                var rec = HF.Recovery.getBuffer(HF.file_key(item));
                var recovered = rec && rec.payload && typeof rec.payload.text === 'string' ? rec.payload.text : '';
                function apply_recovery(raw) {
                    if (raw !== null) {
                        session.eol = raw.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
                        session.original = raw.replace(/\r\n/g, '\n');
                    } else {
                        session.original = '';
                    }
                    session.text = HF.wm_clean_text(recovered);
                    session.dirty = raw === null || session.text !== session.original;
                    render_dom(false);
                    HF.wm_restore_recovery_view(rec && rec.payload, editor, function(payload) {
                        if (typeof payload.cursor === 'number') {
                            editor.focus({ preventScroll: true });
                            restore_selection(payload.cursor);
                            update_cursor();
                        }
                    });
                    footer.refresh();
                    history_buttons.refresh(history.canUndo(), history.canRedo());
                    recovery_save();
                    tip_text('');
                }
                HF.wm_read_editor_file(item).then(function(data) {
                    apply_recovery(HF.wm_decode_utf8(data.bytes, true));
                }).catch(function() { apply_recovery(null); });
            }, function() {
                HF.Recovery.clearBuffer(HF.file_key(item));
                start_load();
            });
        } else {
            start_load();
        }
        return record;
    }

    HF.wm_open_memory_hex_window = function wm_open_memory_hex_window(item) {
        var session = { item: item, source: new HarborByteSource(item.path, Math.max(0, Number(item.size || 0)), HF.file_io(item)), stage: null, dirty: false, readonly: !HF.can_modify_system_path(item.path), saving: false, matches: [], current: -1, query: '', caseSensitive: false, selected: -1, nibble: false, pane: 'hex', rowHeight: 26, renderTimer: null };
        function total() { return session.source.total; }
        function current_src() { return session.stage ?? item.path; }
        function stage_of() { return item.path + '.harbor-stage'; }
        function refresh_history() {
            history_buttons.refresh(
                (session.server_undo && session.server_undo.length) || history.canUndo(),
                (session.server_redo && session.server_redo.length) || history.canRedo()
            );
        }
        function bget(offset) { var v = session.source.get(offset, 1); return v.length ? v[0] : 0; }
        function bset(offset, value) { session.source.setByte(offset, value & 0xFF); }
        var history = HF.Util.createHistory(100, 0);
        var content = HF.wm_document_column();
        var tip = HF.Util.createElement('div', 'fm-window-binary-tip');
        if (session.readonly) {
            HF.set_warning_status(HF.labels.system_folder_blocked);
        }
        var scroll = HF.Util.createElement('div', 'fm-memory-hex-scroll');
        scroll.style.overflowAnchor = 'none';
        var viewRow = 0, viewTop = 0, viewHeight = 0, wheelRest = 0;
        function viewGeometry() {
            var rows = Math.ceil(total() / 16), count = Math.max(1, Math.floor((scroll.clientHeight - 28) / session.rowHeight));
            return { rows: rows, count: count, last: Math.max(0, rows - count), scaled: rows * session.rowHeight + 68 > 1000000, range: Math.max(1, 1000000 - scroll.clientHeight) };
        }
        function syncView(g) {
            if (g.scaled && viewHeight === scroll.clientHeight && Math.abs(scroll.scrollTop - viewTop) > 0.5) {
                viewTop = scroll.scrollTop;
                viewRow = Math.max(0, Math.min(g.last, Math.round(viewTop / g.range * g.last)));
            }
        }
        function setViewRow(row) {
            var g = viewGeometry();
            viewRow = Math.max(0, Math.min(g.last, Math.floor(row)));
            viewTop = g.scaled ? Math.floor(viewRow / Math.max(1, g.last) * g.range) : viewRow * session.rowHeight;
            paint(true);
            scroll.scrollTop = viewTop;
            viewTop = scroll.scrollTop;
        }
        var table = document.createElement('table');
        table.className = 'fm-memory-hex-table';
        var colgroup = document.createElement('colgroup');
        var offset_col = document.createElement('col'); offset_col.className = 'fm-memory-hex-col-offset'; colgroup.appendChild(offset_col);
        for (var col_index = 0; col_index < 16; col_index++) { var col = document.createElement('col'); col.className = 'fm-memory-hex-col-byte'; colgroup.appendChild(col); }
        var gap_col = document.createElement('col'); gap_col.className = 'fm-memory-hex-col-gap'; colgroup.appendChild(gap_col);
        var ascii_col = document.createElement('col'); ascii_col.className = 'fm-memory-hex-col-ascii'; colgroup.appendChild(ascii_col);
        table.appendChild(colgroup);
        var thead = document.createElement('thead');
        var header_row = document.createElement('tr');
        var offset_head = document.createElement('th'); offset_head.textContent = 'Offset (hex)'; header_row.appendChild(offset_head);
        for (var header_index = 0; header_index < 16; header_index++) { var head = document.createElement('th'); head.textContent = ('0' + header_index.toString(16)).slice(-2).toUpperCase(); header_row.appendChild(head); }
        var gap_head = document.createElement('th'); gap_head.className = 'fm-memory-hex-table-gap'; header_row.appendChild(gap_head);
        var ascii_head = document.createElement('th'); ascii_head.textContent = HF.tr('ASCII'); header_row.appendChild(ascii_head);
        thead.appendChild(header_row); table.appendChild(thead);
        var tbody = document.createElement('tbody'); table.appendChild(tbody);
        scroll.appendChild(table);
        var progress = HF.wm_create_upload_progress();
        content.appendChild(tip); content.appendChild(scroll); content.appendChild(progress.node);

        var ime_input = HF.Util.createElement('input', 'fm-hex-ime-input');
        ime_input.type = 'text';
        ime_input.tabIndex = -1;
        ime_input.setAttribute('inputmode', 'text');
        ime_input.setAttribute('autocomplete', 'off');
        ime_input.setAttribute('autocapitalize', 'off');
        ime_input.setAttribute('autocorrect', 'off');
        ime_input.setAttribute('spellcheck', 'false');
        ime_input.setAttribute('aria-hidden', 'true');
        document.body.appendChild(ime_input);

        function ime_pin() {
            ime_input.style.left = '0px';
            ime_input.style.top = '0px';
        }
        ime_pin();

        function ime_prepare() {
            ime_input.value = ' ';
            if (ime_input.setSelectionRange) {
                try { ime_input.setSelectionRange(1, 1); } catch (error) {}
            }
        }
        function ime_focus() {
            ime_pin();
            ime_prepare();
            ime_input.focus({ preventScroll: true });
        }
        ime_input.addEventListener('input', function() {
            if (session.readonly || session.saving || pages_missing(session.selected, 1)) { ime_prepare(); return; }
            var value = ime_input.value;
            var offset = session.selected;
            if (offset < 0 || offset >= total()) { ime_prepare(); return; }
            var pane = session.pane || 'hex';
            if (value.length > 1) {
                var ch = value.charAt(value.length - 1);
                if (pane === 'hex') {
                    if (/^[0-9a-fA-F]$/.test(ch)) apply_hex_digit(offset, ch);
                } else {
                    apply_ascii_char(offset, ch);
                }
            } else if (value.length === 0) {
                clear_byte(offset, true, true);
            }
            ime_prepare();
        });

        function tip_text(message) { tip.textContent = message || ''; tip.style.display = message ? 'block' : 'none'; }
        function range_at(offset) { return HF.wm_match_at(session.matches, offset); }
        function refresh() { footer.refresh(); }
        function refresh_dirty() {
            session.dirty = session.source.dirtyCount() > 0 || !!session.stage;
        }
        var recovery_timer = null;
        function recovery_save() {
            if (recovery_timer) {
                clearTimeout(recovery_timer);
            }
            recovery_timer = setTimeout(function () {
                recovery_timer = null;
                if (session.dirty && total() > 0 && total() <= 4 * 1024 * 1024) {
                    HF.Recovery.saveBuffer('hex', HF.file_key(item), {
                        bytes: HF.Recovery.bytesToBase64(session.source.get(0, total())),
                        selected: session.selected,
                        scrollTop: scroll.scrollTop,
                        scrollLeft: scroll.scrollLeft
                    });
                } else if (!session.dirty) {
                    HF.Recovery.clearBuffer(HF.file_key(item));
                }
            }, 600);
        }

        function edit_state() {
            return {
                overlay: new Map(session.source.overlay),
                selected: session.selected,
                viewRow: viewRow,
                scrollTop: scroll.scrollTop,
                scrollLeft: scroll.scrollLeft
            };
        }
        function apply_edit_state(state) {
            session.source.overlay = new Map(state.overlay ?? []);
            if (typeof state.selected === 'number') {
                session.selected = state.selected;
                session.nibble = false;
            }
            refresh_dirty();
            if (viewGeometry().scaled) setViewRow(Number(state.viewRow) || 0);
            else { paint(); scroll.scrollTop = Number(state.scrollTop) || 0; }
            scroll.scrollLeft = Number(state.scrollLeft) || 0;
            refresh();
            history_buttons.refresh(history.canUndo(), history.canRedo());
            recovery_save();
        }
        function capture_change() {
            history.capture(edit_state());
        }
        var raw_refresh_history = null;
        function update_cursor_hex() {
            if (session.selected < 0) {
                footer.setCursor(null, null);
                return;
            }
            var line = Math.floor(session.selected / 16) + 1;
            var column = (session.selected % 16) + 1;
            footer.setCursor(line, column);
        }
        function select(index) {
            session.selected = index;
            session.nibble = false;
            update_cursor_hex();
            var fields = tbody.querySelectorAll('[data-offset]');
            for (var field_index = 0; field_index < fields.length; field_index++) {
                var field_offset = Number(fields[field_index].getAttribute('data-offset'));
                fields[field_index].classList.toggle('is-selected', field_offset === index);
                fields[field_index].classList.toggle('is-search-current', field_offset !== index && !!range_at(field_offset));
            }
        }
        function sync_pair(offset) {
            var fields = tbody.querySelectorAll('[data-offset="' + offset + '"]');
            for (var field_index = 0; field_index < fields.length; field_index++) {
                if (fields[field_index].classList.contains('fm-memory-hex-cell')) fields[field_index].textContent = hex_char(offset);
                else if (fields[field_index].classList.contains('fm-memory-ascii-cell')) fields[field_index].textContent = ascii_char(offset);
            }
        }
        function ascii_char(offset) {
            if (pages_missing(offset, 1)) return '·';
            var code = bget(offset);
            return code >= 32 && code <= 126 ? String.fromCharCode(code) : '·';
        }
        function hex_char(offset) {
            if (pages_missing(offset, 1)) return '··';
            return ('0' + bget(offset).toString(16)).slice(-2).toUpperCase();
        }
        function focus_cell(index) {
            var cls = session.pane === 'ascii' ? '.fm-memory-ascii-cell' : '.fm-memory-hex-cell';
            var cell = scroll.querySelector(cls + '[data-offset="' + index + '"]');
            if (cell) { cell.focus({ preventScroll: true }); }
        }
        function reveal_offset(index) {
            var row = Math.floor(index / 16), g = viewGeometry();
            if (g.scaled) {
                if (row < viewRow || row >= viewRow + g.count) setViewRow(row - Math.floor(g.count / 2));
                return;
            }
            var top = 28 + row * session.rowHeight;
            var bottom = top + session.rowHeight;
            if (top < scroll.scrollTop || bottom > scroll.scrollTop + scroll.clientHeight) {
                var target = top < scroll.scrollTop ? top : bottom - scroll.clientHeight;
                HF.wm_animate_scroll(scroll, scroll.scrollLeft, Math.max(0, target), 120).then(function() {
                    paint();
                    if (!('ontouchstart' in window)) { focus_cell(session.selected); }
                });
            }
        }
        function jump_to(offset) {
            if (!Number.isSafeInteger(offset) || offset < 0 || offset >= total()) {
                HF.set_warning_status(HF.tr('Invalid offset'));
                return;
            }
            if (HF.state.notice_record && !HF.state.notice_record.closed) HF.window_manager.close(HF.state.notice_record);
            select(offset);
            reveal_offset(offset);
            session.source.ensure(offset, 256).then(function () { paint(); }).catch(function(error) { tip_text(error.message || HF.labels.request_failed); });
            if (!('ontouchstart' in window)) { focus_cell(offset); }
        }

        function move_selection(delta) {
            var next = session.selected + delta;
            if (next < 0 || next >= total()) return;
            select(next);
            reveal_offset(next);
            if (!('ontouchstart' in window)) { focus_cell(next); }
        }
        function finish_byte_edit(offset, move) {
            refresh_dirty();
            sync_pair(offset);
            refresh();
            history_buttons.refresh(history.canUndo(), history.canRedo());
            recovery_save();
            if (move) move_selection(move);
        }
        function apply_hex_digit(offset, character) {
            var digit = parseInt(character, 16);
            if (!session.nibble) {
                capture_change();
                bset(offset, digit << 4);
                session.nibble = true;
            } else {
                bset(offset, (bget(offset) & 0xF0) | digit);
                session.nibble = false;
            }
            finish_byte_edit(offset, session.nibble ? 0 : 1);
        }
        function apply_ascii_char(offset, character) {
            capture_change();
            bset(offset, character.charCodeAt(0) & 255);
            finish_byte_edit(offset, 1);
        }
        function clear_byte(offset, moveBack, resetNibble) {
            capture_change();
            bset(offset, 0);
            if (resetNibble) session.nibble = false;
            finish_byte_edit(offset, moveBack ? -1 : 0);
        }
        function handle_ascii_key(event) {
            if (session.readonly || session.saving || pages_missing(session.selected, 1)) return;
            var key = event.key;
            var offset = session.selected;
            if (offset < 0 || offset >= total()) return;
            if (key && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.preventDefault();
                apply_ascii_char(offset, key);
            } else if (key === 'Backspace') {
                event.preventDefault();
                clear_byte(offset, true, false);
            } else if (key === 'Delete') {
                event.preventDefault();
                clear_byte(offset, false, false);
            } else if (key === 'ArrowLeft') {
                event.preventDefault();
                move_selection(-1);
            } else if (key === 'ArrowRight') {
                event.preventDefault();
                move_selection(1);
            } else if (key === 'ArrowUp') {
                event.preventDefault();
                var up = offset - 16;
                if (up >= 0) { select(up); reveal_offset(up); if (!('ontouchstart' in window)) focus_cell(up); }
            } else if (key === 'ArrowDown') {
                event.preventDefault();
                var down = offset + 16;
                if (down < total()) { select(down); reveal_offset(down); if (!('ontouchstart' in window)) focus_cell(down); }
            }
        }
        function handle_hex_key(event) {
            if (session.readonly || session.saving || pages_missing(session.selected, 1)) return;
            var key = event.key;
            var offset = session.selected;
            if (offset < 0 || offset >= total()) return;
            if (/^[0-9a-fA-F]$/.test(key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.preventDefault();
                apply_hex_digit(offset, key);
            } else if (key === 'Backspace') {
                event.preventDefault();
                clear_byte(offset, true, true);
            } else if (key === 'Delete') {
                event.preventDefault();
                clear_byte(offset, false, true);
            } else if (key === 'ArrowLeft') {
                event.preventDefault();
                move_selection(-1);
            } else if (key === 'ArrowRight') {
                event.preventDefault();
                move_selection(1);
            } else if (key === 'ArrowUp') {
                event.preventDefault();
                var up = offset - 16;
                if (up >= 0) { select(up); reveal_offset(up); if (!('ontouchstart' in window)) focus_cell(up); }
            } else if (key === 'ArrowDown') {
                event.preventDefault();
                var down = offset + 16;
                if (down < total()) { select(down); reveal_offset(down); if (!('ontouchstart' in window)) focus_cell(down); }
            }
        }
        scroll.addEventListener('keydown', function(event) {
            var target = event.target;
            if (target && target.closest) {
                if (target.closest('.fm-memory-hex-cell')) {
                    handle_hex_key(event);
                } else if (target.closest('.fm-memory-ascii-cell')) {
                    handle_ascii_key(event);
                }
            }
        });
        function spacer(height) {
            var row = document.createElement('tr'); row.className = 'fm-memory-hex-table-spacer';
            var cell = document.createElement('td'); cell.colSpan = 19; cell.style.height = Math.max(0, height) + 'px'; row.appendChild(cell); return row;
        }
        function paint(keepView) {
            if (record && record.closed) return;
            var g = viewGeometry();
            if (keepView !== true) syncView(g);
            if (g.scaled && viewHeight !== scroll.clientHeight) {
                viewRow = Math.min(viewRow, g.last);
                viewTop = Math.floor(viewRow / Math.max(1, g.last) * g.range);
                viewHeight = scroll.clientHeight;
            }
            var rows = Math.ceil(total() / 16);
            var header_height = 28;
            var start = Math.max(0, (g.scaled ? viewRow : Math.floor(Math.max(0, scroll.scrollTop - header_height) / session.rowHeight)) - 3);
            var visible = Math.max(20, Math.ceil(scroll.clientHeight / session.rowHeight) + 6);
            var end = Math.min(rows, start + visible);
            while (tbody.firstChild) tbody.removeChild(tbody.firstChild);
            var topSpace = g.scaled ? Math.max(0, viewTop - (viewRow - start) * session.rowHeight) : start * session.rowHeight;
            tbody.appendChild(spacer(topSpace));
            for (var row_index = start; row_index < end; row_index++) {
                var row = document.createElement('tr');
                var base = row_index * 16;
                var offset = document.createElement('td'); offset.className = 'fm-memory-hex-table-offset'; offset.textContent = HF.wm_hex_offset(base); row.appendChild(offset);
                for (var column = 0; column < 16; column++) {
                    (function(byte_offset) {
                        var td = document.createElement('td');
                        var hex_cell = HF.Util.createElement('span', 'fm-memory-hex-cell');
                        hex_cell.setAttribute('data-offset', String(byte_offset));
                        hex_cell.tabIndex = 0;
                        if (byte_offset >= total()) {
                            hex_cell.classList.add('is-disabled');
                            hex_cell.textContent = '';
                        } else {
                            hex_cell.textContent = hex_char(byte_offset);
                            if (byte_offset === session.selected) hex_cell.classList.add('is-selected'); else if (range_at(byte_offset)) hex_cell.classList.add('is-search-current');
                            hex_cell.addEventListener('click', function(event) {
                                select(byte_offset);
                                if ('ontouchstart' in window) {
                                    session.pane = 'hex';
                                    ime_focus(event);
                                } else {
                                    hex_cell.focus();
                                }
                            });
                        }
                        td.appendChild(hex_cell); row.appendChild(td);
                    })(base + column);
                }
                var gap = document.createElement('td'); gap.className = 'fm-memory-hex-table-gap'; row.appendChild(gap);
                var ascii_cell = document.createElement('td');
                var ascii = HF.Util.createElement('div', 'fm-memory-ascii-grid');
                for (var ascii_index = 0; ascii_index < 16; ascii_index++) {
                    (function(byte_offset) {
                        var cell = HF.Util.createElement('span', 'fm-memory-ascii-cell');
                        cell.setAttribute('data-offset', String(byte_offset));
                        cell.tabIndex = 0;
                        if (byte_offset >= total()) {
                            cell.classList.add('is-disabled');
                            cell.textContent = '';
                        } else {
                            cell.textContent = ascii_char(byte_offset);
                            if (byte_offset === session.selected) cell.classList.add('is-selected'); else if (range_at(byte_offset)) cell.classList.add('is-search-current');
                            cell.addEventListener('click', function(event) {
                                select(byte_offset);
                                if ('ontouchstart' in window) {
                                    session.pane = 'ascii';
                                    ime_focus(event);
                                } else {
                                    cell.focus();
                                }
                            });
                        }
                        ascii.appendChild(cell);
                    })(base + ascii_index);
                }
                ascii_cell.appendChild(ascii); row.appendChild(ascii_cell); tbody.appendChild(row);
            }
            tbody.appendChild(spacer(g.scaled ? Math.max(0, 1000000 - 28 - topSpace - (end - start) * session.rowHeight) : (rows - end) * session.rowHeight + 40));
            if (g.scaled) { scroll.scrollTop = viewTop; viewTop = scroll.scrollTop; }
            if (pages_missing(start * 16, Math.max(1, (end - start) * 16))) {
                session.source.ensure(start * 16, Math.max(1, (end - start) * 16)).then(function() { paint(); }).catch(function(error) { tip_text(error.message || HF.labels.request_failed); });
            }
        }
        function pages_missing(from, length) {
            var end = Math.min(from + length, total());
            if (from >= end) { return false; }
            for (var page = Math.floor(from / 65536); page <= Math.floor((end - 1) / 65536); page++) {
                if (!session.source.pages.get(page)) { return true; }
            }
            return false;
        }
        function schedulePaint() { if (!session.renderTimer) session.renderTimer = setTimeout(function() { session.renderTimer = null; paint(); }, 16); }
        function clear() { session.searchGeneration = (session.searchGeneration || 0) + 1; session.source.cancelSearches(); HF.wm_reset_search_state(session); HF.wm_refresh_search_counter(search, session); paint(); if (HF.state.notice_record && !HF.state.notice_record.closed) HF.window_manager.close(HF.state.notice_record); }
        var search_next_cursor = null;
        function search_all_progressively(needle, options, generation) {
            var cursor = Number(options.start || 0);
            var found = [];
            var lengths = [];
            var total_matches = 0;
            var default_length = options.encoding === 'hex' ? String(needle).length / 2 : HF.wm_encode_utf8(String(needle)).length;
            function scan() {
                if (session.searchGeneration !== generation) {
                    var cancelled = new Error('Search cancelled');
                    cancelled.name = 'AbortError';
                    return Promise.reject(cancelled);
                }
                var request_options = Object.assign({}, options, { start: cursor, scanBytes: 8 * 1024 * 1024, limit: 1000 });
                return session.source.search(needle, request_options).then(function(result) {
                    if (session.searchGeneration !== generation) {
                        var cancelled = new Error('Search cancelled');
                        cancelled.name = 'AbortError';
                        throw cancelled;
                    }
                    var offsets = result.matches || [];
                    total_matches += result.total === undefined ? offsets.length : Number(result.total || 0);
                    for (var i = 0; i < offsets.length && found.length < 1000; i++) {
                        var match_length = Number(result.lengths && result.lengths[i]) || default_length;
                        found.push({ index: offsets[i], length: match_length });
                        lengths.push(match_length);
                    }
                    var scanned_to = result.scanned_to === undefined ? total() : Number(result.scanned_to);
                    var done = result.done === undefined || !!result.done;
                    search.setProgress(total_matches, scanned_to, total());
                    if (done || scanned_to <= cursor) {
                        return {
                            matches: found,
                            lengths: lengths,
                            total: total_matches,
                            next: total_matches > found.length && found.length ? found[found.length - 1].index + found[found.length - 1].length : null,
                            done: done
                        };
                    }
                    cursor = scanned_to;
                    return scan();
                });
            }
            return scan();
        }
        function navigate(index) {
            if (!session.matches.length) return clear();
            var at_end = index >= session.matches.length;
            if (at_end && search_next_cursor) {
                var is_text = !!session.asText;
                var page_needle = is_text ? String(session.query || '') : String(session.query || '').replace(/\s+/g, '');
                var page_opts = { encoding: is_text ? 'text' : 'hex', regex: session.useRegex ? 1 : 0,
                    ignoreCase: !session.caseSensitive, limit: 1000, start: search_next_cursor };
                var page_len = is_text ? HF.wm_encode_utf8(page_needle).length : Math.max(1, page_needle.length / 2);
                var page_generation = session.searchGeneration;
                session.source.search(page_needle, page_opts).then(function (r) {
                    if (page_generation !== session.searchGeneration) return;
                    var fresh = (r.matches || []).map(function(off, i) {
                        return { index: off, length: Number(r.lengths && r.lengths[i]) || page_len };
                    });
                    if (fresh.length) {
                        session.matches = session.matches.concat(fresh);
                        search_next_cursor = r.next || null;
                        navigate(index);
                    } else {
                        search_next_cursor = null;
                        navigate(index % session.matches.length);
                    }
                }).catch(function(error) {
                    if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
                });
                return;
            }
            session.current = (index + session.matches.length) % session.matches.length;
            var match = session.matches[session.current];
            session.selected = match.index;
            HF.wm_refresh_search_counter(search, session);
            if (viewGeometry().scaled) { setViewRow(Math.floor(match.index / 16) - Math.floor(viewGeometry().count * 0.4)); }
            else HF.wm_animate_scroll(scroll, scroll.scrollLeft, Math.max(0, 28 + Math.floor(match.index / 16) * session.rowHeight - scroll.clientHeight * 0.4), 210).then(paint);
        }
        function search_hex(query, regex, case_sensitive, direction, as_text) {
            if (as_text === undefined) {
                as_text = !!session.asText;
            }
            session.asText = !!as_text;
            session.caseSensitive = !!case_sensitive;
            session.useRegex = !!regex;
            var search_generation = (session.searchGeneration || 0) + 1;
            session.searchGeneration = search_generation;
            session.source.cancelSearches();
            if (as_text) {
                var text_query = String(query || '');
                if (!text_query) { clear(); return; }
                var same_query = session.query === query && session.matches.length;
                if (same_query && direction && session.current >= 0) {
                    var local_target = session.current + (direction > 0 ? 1 : -1);
                    if ((local_target >= 0 && local_target < session.matches.length) ||
                        (local_target >= session.matches.length && search_next_cursor)) {
                        navigate(local_target);
                        return;
                    }
                }
                search_all_progressively(text_query, { encoding: 'text', regex: regex ? 1 : 0, ignoreCase: !case_sensitive }, search_generation).then(function(r) {
                    var matches = r.matches || [];
                    session.match_total = r.total || matches.length;
                    session.match_base = 0;
                    search_next_cursor = r.next || null;
                    var current = HF.wm_commit_search(session, query, matches, direction);
                    if (current >= 0) navigate(current); else { HF.wm_refresh_search_counter(search, session); paint(); }
                }).catch(function(error) {
                    if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
                });
                return;
            }
            var compact = String(query || '').replace(/\s+/g, '').toUpperCase();
            if (!compact || compact.length % 2 || !(/^[0-9A-F]+$/).test(compact)) { clear(); return; }
            var same_query = session.query === query && session.matches.length;

            if (same_query && direction && session.current >= 0) {
                var local_target = session.current + (direction > 0 ? 1 : -1);
                if (local_target >= 0 && local_target < session.matches.length) {
                    navigate(local_target);
                    return;
                }
            }

            function adopt_window(r, wrap_to_front) {
                var nlen = Math.max(1, compact.length / 2);
                var win = (r.matches || []).map(function(off) { return { index: off, length: nlen }; });
                session.match_total = r.total || session.match_total;
                if (wrap_to_front && !win.length) {
                    session.source.search(compact, { encoding: 'hex', ignoreCase: !case_sensitive, regex: regex ? 1 : 0, limit: 1000, last: 1 }).then(adopt_window_end).catch(function(error) {
                        if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
                    });
                    return;
                }
                session.matches = win;
                session.match_base = r.below || 0;
                search_next_cursor = null;
                session.current = win.length ? win.length - 1 : -1;
                navigate(session.current);
            }
            function adopt_window_end(r) {
                var nlen = Math.max(1, compact.length / 2);
                var win = (r.matches || []).map(function(off) { return { index: off, length: nlen }; });
                session.match_total = r.total || session.match_total;
                session.matches = win;
                session.match_base = r.below || 0;
                search_next_cursor = null;
                session.current = win.length ? win.length - 1 : -1;
                navigate(session.current);
            }

            if (direction > 0 && same_query && session.current === session.matches.length - 1) {
                var start_at = search_next_cursor || (session.matches.length ? session.matches[session.matches.length - 1].index + session.matches[session.matches.length - 1].length : 0);
                session.source.search(compact, {
                    encoding: 'hex', ignoreCase: !case_sensitive, regex: regex ? 1 : 0, limit: 1000, start: start_at
                }).then(function(r) {
                    var nlen = Math.max(1, compact.length / 2);
                    var fresh = (r.matches || []).map(function(off) { return { index: off, length: nlen }; });
                    if (fresh.length) {
                        if (r.below !== undefined && r.below !== null && r.first !== undefined && r.first !== null) {
                            session.matches = fresh;
                            session.match_base = r.below || 0;
                        } else {
                            session.matches = session.matches.concat(fresh);
                        }
                        session.match_total = r.total || session.match_total;
                        search_next_cursor = r.next || null;
                        session.current = session.matches.length - fresh.length;
                        navigate(session.current);
                    } else if (session.match_base > 0) {
                        session.source.search(compact, { encoding: 'hex', ignoreCase: !case_sensitive, regex: regex ? 1 : 0, limit: 1000, start: 0 }).then(function(r2) {
                            var nlen2 = Math.max(1, compact.length / 2);
                            session.matches = (r2.matches || []).map(function(off) { return { index: off, length: nlen2 }; });
                            session.match_base = 0;
                            search_next_cursor = r2.next || null;
                            session.current = 0;
                            navigate(0);
                        }).catch(function(error) {
                            if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
                        });
                    } else {
                        search_next_cursor = null;
                    }
                }).catch(function(error) {
                    if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
                });
                return;
            }

            if (direction < 0 && same_query && session.current <= 0) {
                if (session.match_base > 0) {
                    session.source.search(compact, {
                        encoding: 'hex', ignoreCase: !case_sensitive, regex: session.useRegex ? 1 : 0, limit: 1000,
                        before: session.matches.length ? session.matches[0].index : -1
                    }).then(function(r) { adopt_window(r, true); }).catch(function(error) {
                        if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
                    });
                } else {
                    session.source.search(compact, { encoding: 'hex', ignoreCase: !case_sensitive, regex: regex ? 1 : 0, limit: 1000, last: 1 }).then(adopt_window_end).catch(function(error) {
                        if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
                    });
                }
                return;
            }

            search_all_progressively(compact, { encoding: 'hex', ignoreCase: !case_sensitive, regex: regex ? 1 : 0 }, search_generation).then(function(r) {
                var matches = r.matches || [];
                session.match_total = r.total || matches.length;
                session.match_base = 0;
                search_next_cursor = r.next || null;
                var current = HF.wm_commit_search(session, query, matches, direction);
                if (current >= 0) navigate(current); else { HF.wm_refresh_search_counter(search, session); paint(); }
            }).catch(function(error) {
                if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
            });
        }
        function save() {
            if (session.readonly || session.saving || !session.dirty) return; session.saving = true; refresh();
            session.source.save(function (done_runs, total_runs, written) {
                tip_text(HF.tr('Saving…') + ' ' + done_runs + '/' + total_runs);
            }).then(function() {
                if (session.stage) {
                    return HF.file_io(item).stageCommit(item.path).then(function () {
                        session.stage = null;
                        session.server_undo = [];
        session.server_redo = [];
                        session.server_redo = [];
                        session.source.setPath(item.path);
                        refresh_history();
                    });
                }
            }).then(function() {
                session.saving = false; session.dirty = false; HF.Recovery.clearBuffer(HF.file_key(item));
                history_buttons.refresh(history.canUndo(), history.canRedo());
                item.size = total(); item.display_size = HF.format_size(item.size);
                tip_text(''); refresh(); paint();
            }).catch(function(error) { session.saving = false; refresh(); tip_text(error || HF.labels.save_failed); });
        }

        function undo_edit() {
            if (session.server_undo && session.server_undo.length) {
                var entry = session.server_undo.pop();
                session.server_redo.push(entry);
                if (entry.first || !session.server_undo.length) {
                    HF.file_io(item).stageDiscard(item.path).then(function () {
                        session.stage = null;
                        session.source.setPath(item.path);
                        refresh_dirty();
                        refresh();
                        refresh_history();
                        paint();
                        search_hex(session.query, false, session.caseSensitive, 0);
                    });
                    return;
                }
                if (entry.range) {
                    HF.run_replace_all(item, '', entry.orig, { encoding: 'hex', range: entry.range, stageSrc: session.stage || item.path }, after_staged_write, tip);
                    return;
                }
                HF.run_replace_all(item, entry.r, entry.q, { encoding: entry.encoding || 'hex', regex: entry.regex ? 1 : 0, stageSrc: session.stage || item.path }, after_staged_write, tip);
                return;
            }
            var prev = history.undo(edit_state());
            if (prev === null) { return; }
            apply_edit_state(prev);
        }

        function redo_edit() {
            if (session.server_redo && session.server_redo.length) {
                var entry = session.server_redo.pop();
                session.server_undo.push(entry);
                if (entry.range) {
                    HF.run_replace_all(item, '', entry.r, { encoding: 'text', range: entry.range, stageSrc: session.stage || item.path }, after_staged_write, tip);
                    return;
                }
                HF.run_replace_all(item, entry.q, entry.r, { encoding: entry.encoding || 'hex', regex: entry.regex ? 1 : 0, stageSrc: session.stage || item.path }, after_staged_write, tip);
                return;
            }
            var next = history.redo(edit_state());
            if (next === null) { return; }
            apply_edit_state(next);
        }

        function ime_detach() {
            if (ime_input.parentNode) ime_input.parentNode.removeChild(ime_input);
        }
        var record = HF.window_manager.create({ title: item.path || item.name, icon: item.icon_name || 'binary', className: 'fm-window-binary', content: content, width: 840, height: 590, minWidth: 390, minHeight: 270, beforeClose: function() { if (session.saving) { return false; } if (!session.dirty) { return true; } return HF.confirm_window({ title: HF.tr('Close'), message: HF.labels.discard_text_changes }); }, onClose: function() { session.searchGeneration = (session.searchGeneration || 0) + 1; if (resizeObserver) resizeObserver.disconnect(); if (session.renderTimer) clearTimeout(session.renderTimer); if (recovery_timer) clearTimeout(recovery_timer); ime_detach(); session.source.invalidate(); HF.Recovery.clearBuffer(HF.file_key(item)); if (session.stage) { HF.file_io(item).stageDiscard(item.path); session.stage = null; } } });
        var footer = HF.wm_create_memory_footer({ size: function() { return total(); }, get saving() { return session.saving; }, get dirty() { return session.dirty; }, get readonly() { return session.readonly; } }, save, function() { HF.window_manager.close(record); });
        content.appendChild(footer.element);
        var history_buttons = HF.wm_add_history_buttons(record, undo_edit, redo_edit);
        history_buttons.refresh(history.canUndo(), history.canRedo());

        content.addEventListener('keydown', function(event) {
            var mod = event.ctrlKey || event.metaKey;
            if (!mod) { return; }
            var key = (event.key || '').toLowerCase();
            if (key === 'z') {
                event.preventDefault();
                if (event.shiftKey) { redo_edit(); } else { undo_edit(); }
            } else if (key === 'y') {
                event.preventDefault();
                redo_edit();
            }
        });

        function after_staged_write(data) {
            if (!session.stage) {
                session.stage = (data && data.staged) || stage_of();
                session.source.setPath(session.stage);
            } else {
                session.source.invalidate();
            }
            if (data && data.size) {
                session.source.total = data.size;
                item.size = data.size;
            }
            refresh_dirty();
            refresh();
            refresh_history();
            paint();
            search_hex(session.query, !!session.useRegex, session.caseSensitive, 0);
        }
        function replace_one_range(match, value) {
            if (!match) {
                return;
            }
            session.source.ensure(match.index, match.length).then(function () {
                var bytes = session.source.get(match.index, match.length);
                var orig = '';
                for (var i = 0; i < bytes.length; i++) {
                    orig += ('0' + bytes[i].toString(16).toUpperCase()).slice(-2);
                }
                var range = match.index + ':' + match.length;
                if (session.source.dirtyCount() > 0 && !session.stage) {
                    session.source.save(function () {});
                }
                session.server_undo.push({ range: range, orig: orig, r: value, first: !session.stage, encoding: 'text' });
                session.advance_to = match.index + HF.wm_encode_utf8(value).length;
                HF.run_replace_all(item, '', value, { encoding: 'text', range: range, stageSrc: session.stage || item.path }, after_staged_write, tip);
            }).catch(function (error) { tip_text(error || HF.labels.request_failed); });
        }
        session.server_undo = [];
        session.server_redo = [];
        var search = HF.wm_create_search(record, content, { placeholder: HF.tr('Enter hex bytes, e.g. DE AD BE EF'), replacePlaceholder: HF.tr('Replace hex value'), hex: true, clear: clear, search: search_hex, offsetJump: function (n) { jump_to(n); }, replaceStep: function(value, all, direction) {
            if (session.asText) {
                if (!value || !session.matches.length) return;
                if (!all) {
                    replace_one_range(session.matches[session.current >= 0 ? session.current : (direction < 0 ? session.matches.length - 1 : 0)], value);
                    return;
                }
                if (session.stage) return tip_text(HF.tr('Save or undo the staged replace first'));
                session.server_undo.push({ q: session.query, r: value, first: true, regex: session.useRegex ? 1 : 0, encoding: 'text' });
                HF.run_replace_all(item, session.query, value, { encoding: 'text', regex: session.useRegex ? 1 : 0, ignoreCase: !session.caseSensitive, stageSrc: item.path }, after_staged_write, tip);
                return;
            }
            var replacement = HF.wm_parse_hex_bytes(value); if (!replacement || !session.matches.length) return;
            var current = session.current >= 0 ? session.current : (direction < 0 ? session.matches.length - 1 : 0);
            var list = all ? session.matches.slice() : [session.matches[current]];
            if (!list.every(function(match) { return match.length === replacement.length; })) return tip_text(HF.tr('Hex replacement must match the match length'));

            if (all) {
                var needle_hex = session.query.replace(/\s+/g, '').toUpperCase();
                var repl_hex = Array.prototype.map.call(replacement, function (b) { return ('0' + b.toString(16)).slice(-2).toUpperCase(); }).join('');
                if (session.source.dirtyCount() > 0 && !session.stage) {
                    session.source.save(function () {});
                }
                session.server_undo.push({ q: needle_hex, r: repl_hex, first: !session.stage });
                HF.run_replace_all(item, needle_hex, repl_hex, { encoding: 'hex', stageSrc: session.stage || item.path }, function (data) {
                    session.stage = (data && data.staged) || stage_of();
                    session.source.setPath(session.stage);
                    refresh_dirty();
                    refresh();
                    refresh_history();
                    paint();
                    search_hex(session.query, false, session.caseSensitive, 0);
                }, tip);
                return;
            }

            history.capture(edit_state());
            list.sort(function(a, b) { return a.index - b.index; });
            list.forEach(function(match) {
                for (var ri = 0; ri < replacement.length; ri++) bset(match.index + ri, replacement[ri]);
            });
            refresh_dirty(); refresh();
            history_buttons.refresh(history.canUndo(), history.canRedo());
            recovery_save();
            session.advance_to = list[list.length - 1].index + replacement.length;
            search_hex(session.query, false, session.caseSensitive, 0);
        } });
        scroll.addEventListener('scroll', function() {
            syncView(viewGeometry());
            schedulePaint();
        }, { passive: true });
        function scrollRows(delta) {
            wheelRest += delta;
            var rows = Math.trunc(wheelRest / session.rowHeight);
            if (rows) { wheelRest -= rows * session.rowHeight; setViewRow(viewRow + rows); }
        }
        scroll.addEventListener('wheel', function(event) {
            if (!viewGeometry().scaled || event.ctrlKey || event.shiftKey || !event.deltaY) return;
            event.preventDefault();
            scroll.scrollLeft += event.deltaX;
            scrollRows(event.deltaY * (event.deltaMode === 1 ? session.rowHeight : event.deltaMode === 2 ? scroll.clientHeight : 1));
        }, { passive: false });
        var touch = null;
        scroll.addEventListener('touchstart', function(event) {
            touch = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
        }, { passive: true });
        scroll.addEventListener('touchmove', function(event) {
            if (event.touches.length !== 1) { touch = null; return; }
            if (!touch || !viewGeometry().scaled) return;
            event.preventDefault();
            var next = event.touches[0];
            scroll.scrollLeft += touch.x - next.clientX;
            scrollRows(touch.y - next.clientY);
            touch = { x: next.clientX, y: next.clientY };
        }, { passive: false });
        scroll.addEventListener('touchend', function() { touch = null; }, { passive: true });
        scroll.addEventListener('touchcancel', function() { touch = null; }, { passive: true });
        scroll.addEventListener('keydown', function(event) {
            var next, g = viewGeometry();
            if (event.key === 'PageDown' || event.key === 'PageUp') next = Math.max(0, session.selected) + (event.key === 'PageDown' ? 1 : -1) * g.count * 16;
            else if ((event.ctrlKey || event.metaKey) && (event.key === 'Home' || event.key === 'End')) next = event.key === 'Home' ? 0 : total() - 1;
            if (next !== undefined && total()) { event.preventDefault(); jump_to(Math.max(0, Math.min(total() - 1, next))); }
        });
        var resizeObserver = window.ResizeObserver ? new ResizeObserver(schedulePaint) : null;
        if (resizeObserver) resizeObserver.observe(scroll);

        function start_load() {
            tip_text('');
            session.source.ensure(0, Math.min(total(), 131072)).then(function() {
                refresh_dirty();
                paint();
                if (session.selected < 0 && total()) {
                    session.selected = 0;
                }
                update_cursor_hex();
                footer.refresh();
                history_buttons.refresh(history.canUndo(), history.canRedo());
                tip_text('');
                if (session.readonly) {
                    tip.textContent = HF.labels.system_folder_blocked;
                    tip.style.display = 'block';
                }
            }).catch(function(error) { tip_text(error || HF.labels.request_failed); });
        }

        if (HF.Recovery.hasBuffer(HF.file_key(item)) === 'hex' && total() <= 4 * 1024 * 1024) {
            HF.wm_create_recover_banner(content, function() {
                var rec = HF.Recovery.getBuffer(HF.file_key(item));
                var recovered = (rec && rec.payload && rec.payload.bytes) ? HF.Recovery.base64ToBytes(rec.payload.bytes) : null;
                session.source.ensure(0, Math.min(total(), 131072)).then(function() {
                    if (recovered && recovered.length && recovered.length <= total()) {
                        return session.source.ensure(0, recovered.length).then(function() {
                            for (var ri = 0; ri < recovered.length; ri++) {
                                if (bget(ri) !== recovered[ri]) bset(ri, recovered[ri]);
                            }
                            finish_recovery(rec);
                        });
                    } else {
                        finish_recovery(rec);
                    }
                }).catch(function() { tip_text(HF.labels.request_failed); });
                function finish_recovery(rec) {
                    var payload = (rec && rec.payload) || {};
                    if (typeof payload.selected === 'number') session.selected = payload.selected;
                    refresh_dirty();
                    paint();
                    update_cursor_hex();
                    HF.wm_restore_recovery_view(payload, scroll);
                    footer.refresh();
                    history_buttons.refresh(history.canUndo(), history.canRedo());
                    recovery_save();
                    tip_text('');
                }
            }, function() {
                HF.Recovery.clearBuffer(HF.file_key(item));
                start_load();
            });
        } else {
            start_load();
        }
        return record;
    }

    HF.WINDOWED_TEXT_THRESHOLD = 2 * 1024 * 1024;

    HF.run_replace_all = function run_replace_all(item, q, r, opts, on_done, tip_node, on_error) {
        opts = opts || {};
        var tip = tip_node || document.querySelector('.fm-chunk-window .fm-window-doc-tip, .fm-window-binary .fm-window-binary-tip');
        var show_tip = tip ? function (text) {
            tip.textContent = text;
            tip.style.display = text ? 'block' : 'none';
        } : function () {};

        var progress_id = 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
        show_tip(HF.labels.replacing + ' 0%');
        var poll = setInterval(function () {
            HF.file_io(item).replaceProgress(item.path, progress_id).then(function (p) {
                if (p.total > 0) {
                    show_tip(HF.labels.replacing + ' ' + Math.floor(p.done * 100 / p.total) + '% (' + p.done + '/' + p.total + ')');
                }
            }).catch(function () {});
        }, 250);

        HF.file_io(item).replaceAll(item.path, q, r, { encoding: opts.encoding, regex: opts.regex, ignoreCase: opts.ignoreCase, stageSrc: opts.stageSrc, range: opts.range, progressId: progress_id }).then(function (data) {
            clearInterval(poll);
            show_tip(HF.labels.replacing + ' 100%');
            setTimeout(function () { show_tip(''); }, 400);
            if (on_done) {
                on_done(data);
            }
        }).catch(function (error) {
            clearInterval(poll);
            show_tip('');
            HF.set_error_status(error || HF.labels.save_failed);
            if (on_error) on_error(error);
        });
    };

    HF.CHUNK_SIZE = 64 * 1024;

    HF.wm_open_chunked_text_window = function wm_open_chunked_text_window(item, initial_offset) {
        var decoder = new TextDecoder('utf-8');
        var encoder = new TextEncoder();
        var session = {
            total: Math.max(0, Number(item.size || 0)),
            ws: 0,
            we: 0,
            dirty: false,
            saving: false,
            readonly: !HF.can_modify_system_path(item.path),
            page: 1,
            line_base: 0,
            history: []
        };
        var search_controller = null;

        var content = HF.wm_document_column();
        var tip = HF.Util.createElement('div', 'fm-window-doc-tip');
        if (session.readonly) {
            HF.set_warning_status(HF.labels.system_folder_blocked);
        }
        var area_shell = HF.Util.createElement('div', 'fm-chunk-text-shell');
        if (HF.state.preferences.show_line_numbers === 1) area_shell.classList.add('is-line-numbers-visible');
        var line_gutter = HF.Util.createElement('pre', 'fm-chunk-line-gutter');
        var highlight_layer = HF.Util.createElement('pre', 'fm-chunk-text-highlights');
        var area = document.createElement('textarea');
        area.className = 'fm-chunk-text';
        area.spellcheck = false;
        area.readOnly = session.readonly;
        area.wrap = HF.state.preferences.editor_auto_wrap === 1 ? 'soft' : 'off';
        if (HF.state.preferences.editor_auto_wrap === 1) {
            area.classList.add('is-wrap');
            highlight_layer.classList.add('is-wrap');
        }
        area_shell.appendChild(line_gutter);
        area_shell.appendChild(highlight_layer);
        area_shell.appendChild(area);
        content.appendChild(tip);
        content.appendChild(area_shell);

        var range_node, status_node;
        var footer;
        var history_buttons;
        var active_query = '';
        var current_match = null;
        var line_number_total = 1;
        var line_base_cache = new Map([[0, 0]]);
        var line_count_controller = null;
        function cache_line_base(offset, line) {
            if (!line_base_cache.has(offset) && line_base_cache.size >= 512) {
                line_base_cache.delete(line_base_cache.keys().next().value);
            }
            line_base_cache.set(offset, line);
        }
        var search_generation = 0;
        function render_highlights() {
            var value = area.value;
            highlight_layer.textContent = '';
            if (!active_query) {
                highlight_layer.appendChild(document.createTextNode(value));
                return;
            }
            var expression;
            try {
                var escaped = active_query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                expression = new RegExp(session.useRegex ? active_query : escaped, 'g' + (session.useRegex || session.caseSensitive ? '' : 'i'));
            } catch (error) {
                highlight_layer.appendChild(document.createTextNode(value));
                return;
            }
            var cursor = 0;
            var match;
            while ((match = expression.exec(value))) {
                if (!match[0].length) {
                    expression.lastIndex++;
                    continue;
                }
                highlight_layer.appendChild(document.createTextNode(value.slice(cursor, match.index)));
                var mark = document.createElement('mark');
                var absolute = session.ws + encoder.encode(value.slice(0, match.index)).length;
                mark.className = current_match && current_match.offset === absolute ? 'fm-chunk-match-current' : 'fm-chunk-match';
                mark.textContent = match[0];
                highlight_layer.appendChild(mark);
                cursor = match.index + match[0].length;
            }
            highlight_layer.appendChild(document.createTextNode(value.slice(cursor)));
        }
        function sync_highlight_scroll() {
            highlight_layer.scrollTop = area.scrollTop;
            highlight_layer.scrollLeft = area.scrollLeft;
            render_line_numbers();
            if (session.dirty) save_page_recovery();
        }
        function render_line_numbers() {
            if (!area_shell.classList.contains('is-line-numbers-visible')) {
                line_gutter.textContent = '';
                return;
            }
            var line_height = parseFloat(window.getComputedStyle(area).lineHeight) || 20;
            var total_lines = line_number_total;
            var first_line = Math.floor(area.scrollTop / line_height);
            var count = Math.ceil((area.clientHeight || 0) / line_height) + 2;
            var last_line = Math.min(total_lines, first_line + count);
            var values = [];
            for (var line = first_line; line < last_line; line++) values.push(String(session.line_base + line + 1));
            line_gutter.textContent = values.join('\n');
            line_gutter.style.paddingTop = (10 - (area.scrollTop % line_height)) + 'px';
        }
        area.addEventListener('scroll', sync_highlight_scroll);
        function update_cursor() {
            if (!footer) return;
            var before = area.value.slice(0, area.selectionStart);
            var lines = before.split('\n');
            footer.setCursor(session.line_base + lines.length, lines[lines.length - 1].length + 1, session.page, Math.max(1, Math.ceil(session.total / HF.CHUNK_SIZE)));
            if (session.dirty) save_page_recovery();
        }
        function byte_index_to_char(text, byte_offset) {
            var bytes = 0;
            var index = 0;
            while (index < text.length && bytes < byte_offset) {
                var point = text.codePointAt(index);
                var token = String.fromCodePoint(point);
                bytes += encoder.encode(token).length;
                index += token.length;
            }
            return index;
        }
        function count_lines_before(offset, signal) {
            offset = Math.max(0, Number(offset) || 0);
            if (line_base_cache.has(offset)) return Promise.resolve(line_base_cache.get(offset));
            return HF.file_io(item).search(item.path, '\n', { encoding: 'text', regex: 1, before: offset, limit: 1, signal: signal }).then(function(result) {
                var base = Number(result.below || 0) + (result.matches || []).length;
                cache_line_base(offset, base);
                return base;
            }).catch(function() {
                return session.line_base || 0;
            });
        }
        area.addEventListener('click', update_cursor);
        area.addEventListener('mouseup', update_cursor);
        area.addEventListener('keyup', update_cursor);
        area.addEventListener('select', update_cursor);
        document.addEventListener('selectionchange', update_cursor);
        function navigate(offset, page, history) {
            if (session.saving || session.dirty) {
                HF.set_warning_status(HF.tr('Save changes before changing pages'));
                return;
            }
            session.page = Math.max(1, page);
            if (history) session.history = history;
            load(offset);
        }

        var page_load_generation = 0;
        var current_page_load = Promise.resolve();
        var page_recovery_key = HF.file_key(item) + ':chunked-text-page';
        var undo_stack = [];
        var redo_stack = [];
        var pending_edit_snapshot = null;

        function page_snapshot() {
            return {
                value: area.value,
                start: area.selectionStart,
                end: area.selectionEnd,
                scrollTop: area.scrollTop,
                scrollLeft: area.scrollLeft
            };
        }

        function save_page_recovery() {
            if (!session.dirty) {
                HF.Recovery.clearBuffer(page_recovery_key);
                return;
            }
            HF.Recovery.saveBuffer('text', page_recovery_key, {
                text: area.value,
                original: area.dataset.original || '',
                ws: session.ws,
                we: session.we,
                total: session.total,
                page: session.page,
                lineBase: session.line_base,
                cursorStart: area.selectionStart,
                cursorEnd: area.selectionEnd,
                scrollTop: area.scrollTop,
                scrollLeft: area.scrollLeft
            });
        }

        function apply_page_snapshot(snapshot) {
            if (!snapshot) return;
            area.focus({ preventScroll: true });
            area.value = snapshot.value;
            area.setSelectionRange(snapshot.start, snapshot.end);
            area.scrollTop = Number(snapshot.scrollTop) || 0;
            area.scrollLeft = Number(snapshot.scrollLeft) || 0;
            session.dirty = area.value !== area.dataset.original;
            line_number_total = area.value.split('\n').length;
            render_highlights();
            sync_highlight_scroll();
            refresh_status();
            update_cursor();
            save_page_recovery();
            if (history_buttons) history_buttons.refresh(undo_stack.length > 0, redo_stack.length > 0);
        }

        function push_page_undo(snapshot) {
            if (!snapshot) return;
            undo_stack.push(snapshot);
            if (undo_stack.length > 100) undo_stack.shift();
            redo_stack.length = 0;
        }

        function undo_page_edit(redo) {
            var source = redo ? redo_stack : undo_stack;
            var destination = redo ? undo_stack : redo_stack;
            if (!source.length) return;
            destination.push(page_snapshot());
            apply_page_snapshot(source.pop());
            pending_edit_snapshot = null;
        }

        function load(offset, match_offset) {
            offset = Math.max(0, Math.min(Math.max(0, session.total - 1), Number(offset) || 0));
            if (line_count_controller) line_count_controller.abort();
            line_count_controller = typeof AbortController === 'undefined' ? null : new AbortController();
            var generation = ++page_load_generation;
            tip.textContent = '';
            tip.style.display = 'none';
            var fetch_len = HF.CHUNK_SIZE + 4096;
            return HF.file_io(item).slice(item.path, offset, fetch_len).then(function (result) {
                if (generation !== page_load_generation) return false;
                var bytes = new Uint8Array(result.buffer);
                var text = decoder.decode(bytes);
                var target_index = match_offset == null ? -1 : byte_index_to_char(text, Math.max(0, match_offset - offset));
                var start_skip = 0;
                if (offset > 0) {
                    var first_nl = text.indexOf('\n');
                    if (first_nl >= 0 && first_nl + 1 < text.length && (target_index < 0 || first_nl < target_index)) {
                        start_skip = first_nl + 1;
                    }
                }
                var body = text.slice(start_skip);
                var last_nl = body.lastIndexOf('\n');
                var relative_target = target_index < 0 ? -1 : target_index - start_skip;
                if (last_nl >= 0 && relative_target <= last_nl) body = body.slice(0, last_nl + 1);
                session.ws = offset + encoder.encode(text.slice(0, start_skip)).length;
                var body_bytes = encoder.encode(body);
                session.we = session.ws + body_bytes.length;
                return count_lines_before(session.ws, line_count_controller ? line_count_controller.signal : undefined).then(function(line_base) {
                    if (generation !== page_load_generation) return false;
                    session.line_base = line_base;
                    line_number_total = body.split('\n').length;
                    if (body.endsWith('\n') && session.we < session.total) line_number_total--;
                    cache_line_base(session.ws, line_base);
                    cache_line_base(session.we, line_base + body.split('\n').length - 1);
                    undo_stack.length = 0;
                    redo_stack.length = 0;
                    pending_edit_snapshot = null;
                    if (history_buttons) history_buttons.refresh(false, false);
                    area.value = body;
                    area.dataset.original = body;
                    session.dirty = false;
                    render_highlights();
                    sync_highlight_scroll();
                    if (match_offset != null) {
                        var match_char = byte_index_to_char(body, Math.max(0, match_offset - session.ws));
                        area.setSelectionRange(match_char, match_char);
                    }
                    update_cursor();
                    tip.style.display = 'none';
                    refresh_status();
                    return true;
                });
            }).catch(function (error) {
                if (generation !== page_load_generation) return false;
                tip.textContent = error && error.message ? error.message : error || HF.labels.request_failed;
                tip.classList.add('is-error');
                return false;
            });
        }

        function refresh_status() {
            if (range_node) {
                range_node.textContent = HF.tr('Page') + session.page + ' · ' + session.ws + ' - ' + session.we + ' / ' + session.total + ' B';
            }
            if (status_node) {
                status_node.textContent = session.dirty ? HF.tr('Unsaved') : HF.tr('Saved');
            }
        }

        function do_save() {
            if (session.readonly || session.saving || !session.dirty) {
                return;
            }
            session.saving = true;
            refresh_status();
            var bytes = encoder.encode(area.value);
            HF.file_io(item).splice(item.path, session.ws, session.we, bytes, session.total).then(function (data) {
                session.saving = false;
                session.total = Number(data.size || session.total);
                session.we = session.ws + bytes.length;
                line_base_cache.clear();
                cache_line_base(session.ws, session.line_base);
                area.dataset.original = area.value;
                session.dirty = false;
                HF.Recovery.clearBuffer(page_recovery_key);
                HF.set_status(HF.labels.saved, 'success');
                refresh_status();
                if (active_query) search_large_text(active_query, session.useRegex, session.caseSensitive, 0);
            }).catch(function (error) {
                session.saving = false;
                HF.set_error_status(error || HF.labels.save_failed);
                refresh_status();
            });
        }

        area.addEventListener('beforeinput', function(event) {
            if (session.readonly || event.isComposing || event.inputType === 'historyUndo' || event.inputType === 'historyRedo') return;
            pending_edit_snapshot = page_snapshot();
        });

        area.addEventListener('compositionstart', function() {
            pending_edit_snapshot = page_snapshot();
        });

        area.addEventListener('keydown', function(event) {
            if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
            var key = String(event.key || '').toLowerCase();
            if (key === 'z') {
                event.preventDefault();
                undo_page_edit(event.shiftKey);
            } else if (key === 'y') {
                event.preventDefault();
                undo_page_edit(true);
            }
        });

        area.addEventListener('input', function () {
            if (pending_edit_snapshot && pending_edit_snapshot.value !== area.value) push_page_undo(pending_edit_snapshot);
            pending_edit_snapshot = null;
            if (history_buttons) history_buttons.refresh(undo_stack.length > 0, redo_stack.length > 0);
            session.dirty = area.value !== area.dataset.original;
            line_number_total = area.value.split('\n').length;
            var selection_start = area.selectionStart;
            var selection_end = area.selectionEnd;
            var selection_direction = area.selectionDirection;
            render_highlights();
            area.setSelectionRange(selection_start, selection_end, selection_direction);
            render_line_numbers();
            refresh_status();
            update_cursor();
            save_page_recovery();
        });

        var discard_page_on_close = false;
        var record = HF.window_manager.create({
            title: item.path || item.name,
            icon: item.icon_name || 'text',
            className: 'fm-window-text fm-chunk-window',
            beforeClose: function() {
                if (session.saving) return false;
                if (!session.dirty) return true;
                return HF.confirm_window({
                    title: HF.tr('Close'),
                    message: HF.labels.discard_text_changes
                }).then(function(discard) {
                    discard_page_on_close = !!discard;
                    return discard_page_on_close;
                });
            },
            content: content,
            width: 820,
            height: 600,
            minWidth: 380,
            minHeight: 220,
            applyLineNumbers: function(on) {
                area_shell.classList.toggle('is-line-numbers-visible', !!on);
                render_line_numbers();
            },
            applyWrap: function(on) {
                area.wrap = on ? 'soft' : 'off';
                area.classList.toggle('is-wrap', !!on);
                highlight_layer.classList.toggle('is-wrap', !!on);
            },
            onClose: function() {
                if (session.dirty && discard_page_on_close) HF.Recovery.clearBuffer(page_recovery_key);
                else if (session.dirty) save_page_recovery();
                if (search_controller) search_controller.abort();
                if (line_count_controller) line_count_controller.abort();
                search_generation++;
                page_load_generation++;
                document.removeEventListener('selectionchange', update_cursor);
            }
        });

        history_buttons = HF.wm_add_history_buttons(record, function() { undo_page_edit(false); }, function() { undo_page_edit(true); });
        history_buttons.refresh(false, false);

        footer = HF.wm_create_memory_footer({
            get size() { return session.total; },
            get saving() { return session.saving; },
            get dirty() { return session.dirty; },
            get readonly() { return session.readonly; }
        }, do_save, function () { HF.window_manager.close(record); }, function() {
            HF.save_show_line_numbers(area_shell.classList.contains('is-line-numbers-visible') ? 0 : 1);
        });

        var search;
        var replacement_running = false;
        function set_replacement_running(running) {
            replacement_running = running;
            area.readOnly = session.readonly || running;
            var controls = record.element.querySelectorAll('.fm-editor-search-input, .fm-editor-replace-input, .fm-editor-search-nav, .fm-editor-replace-action, .fm-editor-search-option input');
            for (var ci = 0; ci < controls.length; ci++) controls[ci].disabled = running;
        }
        function search_match(result, query, index) {
            var offsets = result.matches || [];
            if (index >= offsets.length) return null;
            return {
                offset: Number(offsets[index]),
                length: Number(result.lengths && result.lengths[index]) || encoder.encode(query).length
            };
        }
        function find_page_matches(text, query) {
            var expression;
            try {
                var escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                expression = new RegExp(session.useRegex ? query : escaped, 'g' + (session.useRegex || session.caseSensitive ? '' : 'i'));
            } catch (error) {
                return [];
            }
            var found = [];
            var match;
            while ((match = expression.exec(text))) {
                if (match[0].length) {
                    found.push({
                        offset: session.ws + encoder.encode(text.slice(0, match.index)).length,
                        length: encoder.encode(match[0]).length
                    });
                } else {
                    expression.lastIndex++;
                }
            }
            return found;
        }
        function move_to_match(match, index) {
            var inside_page = match.offset >= session.ws && match.offset < session.we;
            if (session.dirty && !inside_page) {
                current_match = match;
                session.currentMatch = match;
                session.currentIndex = index;
                search.setStatus(index, session.matchCount || 0);
                HF.set_warning_status(HF.tr('Save changes before changing pages'));
                return;
            }
            current_match = match;
            session.currentMatch = match;
            session.currentIndex = index;
            session.page = Math.floor(match.offset / HF.CHUNK_SIZE) + 1;
            search.setStatus(index, session.matchCount || 0);
            render_highlights();
            if (inside_page) {
                var char_index = byte_index_to_char(area.value, match.offset - session.ws);
                area.setSelectionRange(char_index, char_index);
                update_cursor();
            } else {
                current_page_load = load(Math.max(0, match.offset - 128), match.offset);
            }
            refresh_status();
        }
        function lookup_match(options, query) {
            options.encoding = 'text';
            options.limit = 1;
            options.regex = session.useRegex ? 1 : 0;
            options.ignoreCase = !session.caseSensitive;
            options.signal = search_controller ? search_controller.signal : undefined;
            return HF.file_io(item).search(item.path, query, options).then(function(result) {
                return search_match(result, query, 0);
            });
        }
        function search_large_text(query, regex, case_sensitive, direction) {
            if (replacement_running) return;
            session.useRegex = !!regex;
            session.caseSensitive = !!case_sensitive;
            if (search_controller) search_controller.abort();
            search_controller = typeof AbortController === 'undefined' ? null : new AbortController();
            var generation = ++search_generation;
            var same_query = session.query === String(query || '') && session.queryRegex === !!regex && session.queryCaseSensitive === !!case_sensitive;
            active_query = String(query || '');
            current_match = null;
            session.dirty_page_matches = session.dirty && active_query ? find_page_matches(area.value, active_query) : [];
            var original_page_matches = session.dirty && active_query ? find_page_matches(area.dataset.original || '', active_query) : [];
            if (!active_query) {
                session.currentMatch = null;
                session.matchCount = 0;
                search.setStatus(-1, 0);
                render_highlights();
                return;
            }
            session.query = active_query;
            session.queryRegex = !!regex;
            session.queryCaseSensitive = !!case_sensitive;
            render_highlights();
            if (direction && same_query && session.dirty && session.dirty_page_matches.length) {
                var local_index = session.dirty_page_matches.findIndex(function(match) {
                    return session.currentMatch && match.offset === session.currentMatch.offset;
                });
                var next_local = local_index < 0
                    ? (direction > 0 ? 0 : session.dirty_page_matches.length - 1)
                    : (local_index + (direction > 0 ? 1 : -1) + session.dirty_page_matches.length) % session.dirty_page_matches.length;
                move_to_match(session.dirty_page_matches[next_local], next_local);
                return;
            }
            if (direction && same_query && session.currentMatch && !session.dirty) {
                var current = session.currentMatch;
                var opts = direction > 0 ? { start: current.offset + current.length } : { before: current.offset };
                lookup_match(opts, active_query).then(function(match) {
                    if (generation !== search_generation) return;
                    if (!match && direction > 0) {
                        return lookup_match({ start: 0 }, active_query).then(function(first) { return first; }).then(function(first) {
                            if (!first) return;
                            session.currentMatch = first;
                            move_to_match(first, 0);
                        });
                    }
                    if (!match && direction < 0) {
                        return lookup_match({ last: 1 }, active_query).then(function(last) {
                            if (!last) return;
                            session.currentMatch = last;
                            move_to_match(last, Math.max(0, (session.matchCount || 1) - 1));
                        });
                    }
                    session.currentMatch = match;
                    var index = Math.max(0, Math.min((session.matchCount || 1) - 1, (session.currentIndex || 0) + (direction > 0 ? 1 : -1)));
                    move_to_match(match, index);
                }).catch(function(error) {
                    if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
                });
                return;
            }
            var cursor = 0;
            var total_matches = 0;
            var first_match = null;
            search.setProgress(0, 0, session.total);
            function scan() {
                if (generation !== search_generation) return Promise.resolve();
                return HF.file_io(item).search(item.path, active_query, {
                    encoding: 'text',
                    regex: session.useRegex ? 1 : 0,
                    ignoreCase: !session.caseSensitive,
                    start: cursor,
                    scanBytes: 8 * 1024 * 1024,
                    limit: 1000,
                    signal: search_controller ? search_controller.signal : undefined
                }).then(function(result) {
                    if (generation !== search_generation) return;
                    var matches = result.matches || [];
                    total_matches += result.total === undefined ? matches.length : Number(result.total || 0);
                    if (!first_match && matches.length) {
                        for (var mi = 0; mi < matches.length; mi++) {
                            var offset = Number(matches[mi]);
                            if (session.dirty && offset >= session.ws && offset < session.we) continue;
                            first_match = search_match(result, active_query, mi);
                            break;
                        }
                    }
                    var scanned_to = result.scanned_to === undefined ? session.total : Number(result.scanned_to);
                    search.setProgress(total_matches, scanned_to, session.total);
                    if (result.done || scanned_to <= cursor) {
                        session.matchCount = session.dirty
                            ? Math.max(0, total_matches - original_page_matches.length) + session.dirty_page_matches.length
                            : total_matches;
                        if (session.dirty_page_matches.length) {
                            first_match = session.dirty_page_matches[0];
                        }
                        if (!first_match) {
                            session.currentMatch = null;
                            current_match = null;
                            search.setStatus(-1, 0);
                            render_highlights();
                            HF.set_warning_status(HF.labels.not_found);
                        } else {
                            session.currentMatch = first_match;
                            move_to_match(first_match, 0);
                        }
                        return;
                    }
                    cursor = scanned_to;
                    return scan();
                });
            }
            scan().catch(function(error) {
                if (!error || error.name !== 'AbortError') HF.set_error_status(error || HF.labels.request_failed);
            });
        }
        function current_match_text() {
            if (!current_match) return null;
            var expression;
            try {
                var escaped = active_query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                expression = new RegExp(session.useRegex ? active_query : escaped, 'g' + (session.useRegex || session.caseSensitive ? '' : 'i'));
            } catch (error) {
                return null;
            }
            var found;
            while ((found = expression.exec(area.value))) {
                var offset = session.ws + encoder.encode(area.value.slice(0, found.index)).length;
                if (offset === current_match.offset) return found[0];
                if (!found[0].length) expression.lastIndex++;
            }
            return null;
        }
        function replace_text(value, all) {
            if (replacement_running) return;
            if (!active_query || session.dirty) {
                if (session.dirty) HF.set_warning_status(HF.tr('Save changes before replacing'));
                return;
            }
            if (all) {
                var replace_query = active_query;
                var replace_regex = session.useRegex;
                var replace_case = session.caseSensitive;
                set_replacement_running(true);
                HF.run_replace_all(item, replace_query, value, { encoding: 'text', regex: replace_regex ? 1 : 0, ignoreCase: !replace_case }, function(data) {
                    session.total = Number(data.size || session.total);
                    session.dirty = false;
                    line_base_cache.clear();
                    HF.set_status((data.replaced || 0) + ' ' + HF.labels.replaced_count, 'success');
                    session.currentMatch = null;
                    load(Math.min(session.ws, Math.max(0, session.total - 1))).then(function(loaded) {
                        set_replacement_running(false);
                        if (loaded) search_large_text(replace_query, replace_regex, replace_case, 0);
                    });
                }, tip, function() { set_replacement_running(false); });
                return;
            }
            if (!current_match) return;
            var original = current_match_text();
            if (original === null && (current_match.offset < session.ws || current_match.offset >= session.we)) {
                current_page_load.then(function(loaded) { if (loaded) replace_text(value, false); });
                return;
            }
            if (original === null) return;
            var replace_query = active_query;
            var replace_regex = session.useRegex;
            var replace_case = session.caseSensitive;
            var replacement_text = replace_regex ? original.replace(new RegExp(replace_query, replace_case ? '' : 'i'), value) : value;
            var start = current_match.offset;
            var replacement_bytes = encoder.encode(replacement_text);
            set_replacement_running(true);
            HF.file_io(item).splice(item.path, start, start + current_match.length, replacement_bytes, session.total).then(function(data) {
                session.total = Number(data.size || session.total);
                session.dirty = false;
                line_base_cache.clear();
                HF.set_status('1 ' + HF.labels.replaced_count, 'success');
                session.currentMatch = null;
                load(Math.min(session.ws, Math.max(0, session.total - 1))).then(function(loaded) {
                    set_replacement_running(false);
                    if (loaded) search_large_text(replace_query, replace_regex, replace_case, 0);
                });
            }).catch(function(error) {
                set_replacement_running(false);
                HF.set_error_status(error || HF.labels.save_failed);
            });
        }
        search = HF.wm_create_search(record, content, {
            placeholder: HF.tr('Search'),
            replacePlaceholder: HF.tr('Replace with'),
            hex: false,
            clear: function () {
                search_generation++;
                if (search_controller) search_controller.abort();
                search_controller = null;
                active_query = '';
                current_match = null;
                session.currentMatch = null;
                session.matchCount = 0;
                search.setStatus(-1, 0);
                render_highlights();
            },
            search: search_large_text,
            replaceStep: replace_text
        });

        var nav = HF.Util.createElement('div', 'fm-chunk-nav');
        var prev = HF.Util.createElement('button', 'fm-window-action', HF.labels.prev_window);
        prev.type = 'button';
        prev.addEventListener('click', function () { if (session.history.length) navigate(session.history[session.history.length - 1], session.page - 1, session.history.slice(0, -1)); });
        var next = HF.Util.createElement('button', 'fm-window-action', HF.labels.next_window);
        next.type = 'button';
        next.addEventListener('click', function () { if (session.we < session.total) navigate(Math.max(0, session.we - 1), session.page + 1, session.history.concat(Math.max(0, session.ws - 1))); });
        var jump_input = document.createElement('input');
        jump_input.type = 'text';
        jump_input.className = 'fm-whex-jump';
        jump_input.placeholder = HF.labels.jump_offset;
        var jump_btn = HF.Util.createElement('button', 'fm-window-action', HF.labels.go);
        jump_btn.type = 'button';
        jump_btn.addEventListener('click', function () {
            var v = jump_input.value.trim();
            var offset = parseInt(v, 10) || 0;
            navigate(offset, Math.floor(offset / HF.CHUNK_SIZE) + 1, []);
        });
        range_node = HF.Util.createElement('span', 'fm-whex-status');
        status_node = HF.Util.createElement('span', 'fm-whex-status');
        nav.appendChild(prev);
        nav.appendChild(next);
        nav.appendChild(jump_input);
        nav.appendChild(jump_btn);
        nav.appendChild(range_node);
        nav.appendChild(status_node);
        footer.element.insertBefore(nav, footer.element.firstChild);
        content.appendChild(footer.element);

        function restore_page_recovery(recovery) {
            var payload = recovery && recovery.payload;
            if (!payload || typeof payload.text !== 'string' || typeof payload.original !== 'string') {
                HF.set_error_status(HF.labels.request_failed);
                return;
            }
            session.total = Number(payload.total) || session.total;
            session.page = Math.max(1, Number(payload.page) || 1);
            session.ws = Math.max(0, Number(payload.ws) || 0);
            session.we = Math.max(session.ws, Number(payload.we) || session.ws);
            session.line_base = Math.max(0, Number(payload.lineBase) || 0);
            area.readOnly = session.readonly;
            area.dataset.original = payload.original;
            area.value = payload.text;
            session.dirty = area.value !== area.dataset.original;
            line_number_total = area.value.split('\n').length;
            if (area.value.endsWith('\n') && session.we < session.total) line_number_total--;
            cache_line_base(session.ws, session.line_base);
            cache_line_base(session.we, session.line_base + area.value.split('\n').length - 1);
            undo_stack.length = 0;
            redo_stack.length = 0;
            pending_edit_snapshot = null;
            render_highlights();
            render_line_numbers();
            area.focus({ preventScroll: true });
            area.setSelectionRange(
                Math.max(0, Math.min(area.value.length, Number(payload.cursorStart) || 0)),
                Math.max(0, Math.min(area.value.length, Number(payload.cursorEnd) || 0))
            );
            area.scrollTop = Number(payload.scrollTop) || 0;
            area.scrollLeft = Number(payload.scrollLeft) || 0;
            update_cursor();
            refresh_status();
            if (session.dirty) {
                undo_stack.push({
                    value: payload.original,
                    start: area.selectionStart,
                    end: area.selectionEnd,
                    scrollTop: area.scrollTop,
                    scrollLeft: area.scrollLeft
                });
            }
            history_buttons.refresh(undo_stack.length > 0, false);
            save_page_recovery();
        }

        HF.notify(HF.tr('For large text, select all, copy, paste and cut only affect the current page'), 'warning');
        session.page = Math.floor((initial_offset || 0) / HF.CHUNK_SIZE) + 1;
        var page_recovery = HF.Recovery.getBuffer(page_recovery_key);
        if (page_recovery && page_recovery.kind === 'text') {
            area.readOnly = true;
            HF.wm_create_recover_banner(content, function() {
                restore_page_recovery(page_recovery);
            }, function() {
                HF.Recovery.clearBuffer(page_recovery_key);
                area.readOnly = session.readonly;
                load(initial_offset || 0);
            });
        } else {
            load(initial_offset || 0);
        }
        return record;
    };

    HF.open_text = function(item, data) {
        var size = Number(item.size || 0);
        if (!data && size > HF.WINDOWED_TEXT_THRESHOLD) {
            return HF.wm_open_chunked_text_window(item);
        }
        return HF.wm_open_text_window(item, data);
    };
    HF.open_image = function(item) {
        return HF.wm_open_image_window(item);
    };
    HF.open_pdf = function(item) {
        return HF.wm_open_pdf_window(item);
    };
    HF.open_video = function(item) {
        return HF.wm_open_video_window(item);
    };
    HF.open_binary = function(item) {
        return HF.wm_open_memory_hex_window(item);
    };

    HF.DocumentWindows = {
        open_text: HF.open_text,
        open_binary: HF.open_binary,
        open_image: HF.open_image,
        open_pdf: HF.open_pdf,
        open_video: HF.open_video,
        open_memory_text: HF.wm_open_memory_text_window,
        open_memory_hex: HF.wm_open_memory_hex_window
    };
})(window.HarborFile = window.HarborFile || {});
