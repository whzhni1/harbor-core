/* Settings dialogs, modals and system window controllers. */
(function (HF) {
    HF.resolve_terminal_target = function resolve_terminal_target(item) {
        var result;
        if (item && item.type === 'directory') {
            result = {
                path: item.path,
                label: item.path === '/' ? HF.labels.system_disk : item.path
            };
        } else if (item && item.path) {
            var parent = HF.parent_directory(item.path);
            result = {
                path: parent,
                label: parent === '/' ? HF.labels.system_disk : parent
            };
        } else if (HF.state.current && HF.state.current.kind === 'directory') {
            result = {
                path: HF.state.current.path,
                label: HF.state.current.path === '/' ? HF.labels.system_disk : HF.state.current.path
            };
        } else {
            result = {
                path: '/',
                label: HF.labels.system_disk
            };
        }
        var owner = item && item.device_id ? item : (HF.state.current || {});
        result.device_id = owner.device_id || '';
        result.device_revision = owner.device_revision || '';
        return result;
    }

    HF.settings_panels = ['basic', 'theme', 'paths', 'security', 'editor', 'remote', 'remote_connection', 'terminal', 'logs'];

    HF.set_settings_tab = function set_settings_tab(tab) {
        var next_tab = HF.settings_panels.indexOf(tab) >= 0 ? tab : 'basic';
        var active_tab = document.querySelector('[data-settings-tab].active');
        var security_state = HF.security_state || {};
        if (active_tab && active_tab.getAttribute('data-settings-tab') === 'security' && next_tab !== 'security' &&
                security_state.totp_enabled !== true &&
                (security_state.totp_pending === true || HF.security_totp_setup_active === true || HF.security_totp_setup_inflight === true) &&
                HF.security_cancel_totp_setup) {
            HF.security_cancel_totp_setup();
        }
        var tabs = document.querySelectorAll('[data-settings-tab]');
        for (var i = 0; i < tabs.length; i++) {
            var active = tabs[i].getAttribute('data-settings-tab') === next_tab;
            tabs[i].classList.toggle('active', active);
            tabs[i].setAttribute('aria-selected', active ? 'true' : 'false');
        }
        HF.settings_panels.forEach(function (name) {
            var panel = document.getElementById('fm_settings_panel_' + name);
            if (panel) panel.classList.toggle('active', name === next_tab);
        });
        if (['remote', 'remote_connection'].indexOf(next_tab) >= 0 && HF.render_remote_settings) HF.render_remote_settings();
        if (next_tab === 'theme' && HF.render_theme_settings) HF.render_theme_settings();
        if (next_tab === 'security' && HF.refresh_security_settings) HF.refresh_security_settings();
        if (next_tab === 'paths' && HF.refresh_root_policy_settings) HF.refresh_root_policy_settings();
    }

    HF.populate_terminal_settings = function populate_terminal_settings() {
        document.getElementById('fm_settings_terminal_ping').value = String(HF.state.preferences.terminal_ping != null ? HF.state.preferences.terminal_ping : 30);
        document.getElementById('fm_settings_terminal_idle').value = String(HF.state.preferences.terminal_idle != null ? HF.state.preferences.terminal_idle : 300);
        document.getElementById('fm_settings_terminal_ring').value = String(HF.state.preferences.terminal_ring_kb != null ? HF.state.preferences.terminal_ring_kb : 256);
        document.getElementById('fm_settings_terminal_replay').checked = HF.state.preferences.terminal_replay !== 0;
        document.getElementById('fm_settings_terminal_open_cwd').checked = HF.state.preferences.terminal_open_cwd !== 0;
        var no_login = document.getElementById('fm_settings_terminal_no_login');
        if (no_login) no_login.checked = HF.state.preferences.terminal_no_login === 1;
    }

    HF.populate_log_settings = function populate_log_settings() {
        var level = document.getElementById('fm_settings_log_level');
        var max_kb = document.getElementById('fm_settings_log_max_kb');
        var file = document.getElementById('fm_settings_log_file');
        var current_level = HF.state.preferences.log_level;
        if (level) level.value = ['off', 'error', 'warn', 'info', 'debug'].indexOf(current_level) >= 0 ? current_level : 'info';
        if (max_kb) max_kb.value = String(HF.state.preferences.log_max_kb != null ? HF.state.preferences.log_max_kb : 2048);
        if (file) {
            var current_file = HF.state.preferences.log_file;
            file.value = typeof current_file === 'string' && current_file.charAt(0) === '/'
                ? current_file
                : '/tmp/harbor_file_pro/harbor-core.log';
        }
    }

    HF.populate_settings_dialog = function populate_settings_dialog() {
        document.getElementById('fm_settings_view_mode').value = String(HF.state.preferences.view_mode);
        var theme_select = document.getElementById('fm_settings_theme');
        if (theme_select) theme_select.value = HF.state.preferences.theme || 'auto';
        var full_width = document.getElementById('fm_settings_full_width');
        if (full_width) full_width.checked = HF.state.preferences.full_width !== 0;
        document.getElementById('fm_settings_home_dir').value = HF.state.preferences.home_dir || '/root/harbor';
        document.getElementById('fm_settings_show_hidden').checked = HF.state.preferences.show_hidden_files === 1;
        document.getElementById('fm_settings_thumbnails').checked = HF.state.preferences.enable_thumbnails === 1;
        document.getElementById('fm_settings_auto_indent').checked = HF.state.preferences.editor_auto_indent === 1;
        document.getElementById('fm_settings_auto_wrap').checked = HF.state.preferences.editor_auto_wrap === 1;
        document.getElementById('fm_settings_line_numbers').checked = HF.state.preferences.show_line_numbers === 1;
        document.getElementById('fm_settings_prism').checked = HF.state.preferences.editor_prism === 1;
        HF.populate_terminal_settings();
        HF.populate_log_settings();
        document.getElementById('fm_settings_restore_last_directory').checked = HF.state.preferences.restore_last_directory === 1;
    }

    HF.open_settings_dialog = function open_settings_dialog(tab) {
        HF.security_settings_reset_pending = true;
        if (HF.glass_record && !HF.glass_record.closed) {
            HF.window_manager.restore(HF.glass_record);
            return;
        }
        HF.load_preferences(function() {
            HF.populate_settings_dialog();
            HF.set_settings_tab(tab || 'basic');
            HF.open_modal('fm_settings_dialog');
        });
    }

    HF.save_basic_settings_dialog = function save_basic_settings_dialog() {
        var next_view_mode = Number(document.getElementById('fm_settings_view_mode').value);
        var next_home_dir = HF.Util.trim(document.getElementById('fm_settings_home_dir').value || '') || '/root/harbor';
        var next_show_hidden = document.getElementById('fm_settings_show_hidden').checked ? 1 : 0;
        var next_thumbnails = document.getElementById('fm_settings_thumbnails').checked ? 1 : 0;
        var next_restore_dir = document.getElementById('fm_settings_restore_last_directory').checked ? 1 : 0;
        if (next_home_dir.charAt(0) !== '/') {
            HF.set_warning_status(HF.labels.invalid_path);
            return;
        }
        HF.save_preferences({
            section: 'basic',
            view_mode: next_view_mode,
            theme: document.getElementById('fm_settings_theme').value,
            full_width: document.getElementById('fm_settings_full_width').checked ? 1 : 0,
            home_dir: next_home_dir,
            show_hidden_files: next_show_hidden,
            enable_thumbnails: next_thumbnails,
            restore_last_directory: next_restore_dir
        }, HF.labels.settings_saved, function(data) {
            HF.apply_preferences(data);
            HF.refresh_navigation(HF.refresh_current);
        });
    }

    HF.save_editor_settings_dialog = function save_editor_settings_dialog() {
        var save = document.getElementById('fm_settings_editor_save');
        if (save.disabled) return;
        var controls = ['fm_settings_auto_indent', 'fm_settings_auto_wrap', 'fm_settings_prism', 'fm_settings_line_numbers', 'fm_settings_editor_save'].map(function(id) { return document.getElementById(id); });
        var record = document.getElementById('fm_settings_dialog')._fmWindow;
        var before = record && record.before_close;
        if (record) record.before_close = function() { return false; };
        var values = { section: 'editor' };
        ['editor_auto_indent', 'editor_auto_wrap', 'editor_prism', 'show_line_numbers'].forEach(function(key, index) { values[key] = controls[index].checked ? 1 : 0; });
        controls.forEach(function(node) { node.disabled = true; });
        function finish() {
            controls.forEach(function(node) { node.disabled = false; });
            if (record) record.before_close = before;
        }
        HF.save_preferences(values, HF.labels.settings_saved, finish, finish);
    };

    HF.save_terminal_settings_dialog = function save_terminal_settings_dialog() {
        var save = document.getElementById('fm_settings_terminal_save');
        if (save.disabled) return;
        var controls = ['fm_settings_terminal_ping', 'fm_settings_terminal_idle', 'fm_settings_terminal_ring', 'fm_settings_terminal_replay', 'fm_settings_terminal_open_cwd', 'fm_settings_terminal_no_login', 'fm_settings_terminal_save'].map(function(id) { return document.getElementById(id); });
        var ping = Math.min(600, Math.max(5, Math.round(Number(document.getElementById('fm_settings_terminal_ping').value) || 30)));
        var idle = Math.min(86400, Math.max(0, Math.round(Number(document.getElementById('fm_settings_terminal_idle').value) || 0)));
        var ring = Math.min(4096, Math.max(16, Math.round(Number(document.getElementById('fm_settings_terminal_ring').value) || 256)));
        var replay = document.getElementById('fm_settings_terminal_replay').checked ? 1 : 0;
        var open_cwd = document.getElementById('fm_settings_terminal_open_cwd').checked ? 1 : 0;
        var no_login_node = document.getElementById('fm_settings_terminal_no_login');
        var no_login = no_login_node && no_login_node.checked ? 1 : 0;
        document.getElementById('fm_settings_terminal_ping').value = String(ping);
        document.getElementById('fm_settings_terminal_idle').value = String(idle);
        document.getElementById('fm_settings_terminal_ring').value = String(ring);
        var record = document.getElementById('fm_settings_dialog')._fmWindow;
        var before = record && record.before_close;
        if (record) record.before_close = function() { return false; };
        controls.forEach(function(node) { if (node) node.disabled = true; });
        function finish() {
            controls.forEach(function(node) { if (node) node.disabled = false; });
            if (record) record.before_close = before;
        }
        var payload = {
            section: 'terminal',
            terminal_ping: ping,
            terminal_idle: idle,
            terminal_ring_kb: ring,
            terminal_replay: replay,
            terminal_open_cwd: open_cwd,
            terminal_no_login: no_login
        };
        HF.post_verified({
            url: HF.api.save_preferences,
            data: payload,
            totp: !!(HF.state.preferences && HF.state.preferences.totp_required),
            success_message: HF.labels.settings_saved || 'Settings saved',
            on_success: function(data) {
                HF.apply_preferences(data && Object.keys(data).length ? data : payload);
                HF.populate_terminal_settings();
            }
        }).then(finish, finish);
    };

    HF.save_log_settings_dialog = function save_log_settings_dialog() {
        var save = document.getElementById('fm_settings_logs_save');
        if (!save || save.disabled) return;
        var level_node = document.getElementById('fm_settings_log_level');
        var max_node = document.getElementById('fm_settings_log_max_kb');
        var file_node = document.getElementById('fm_settings_log_file');
        var level = level_node && ['off', 'error', 'warn', 'info', 'debug'].indexOf(level_node.value) >= 0 ? level_node.value : 'info';
        var max_kb = Math.min(65536, Math.max(64, Math.round(Number(max_node && max_node.value) || 2048)));
        var raw_file = HF.Util.trim((file_node && file_node.value) || '') || '/tmp/harbor_file_pro/harbor-core.log';
        if (raw_file.charAt(0) !== '/') {
            HF.set_warning_status(HF.labels.invalid_path);
            return;
        }
        var controls = [level_node, max_node, file_node, save];
        if (max_node) max_node.value = String(max_kb);
        var record = document.getElementById('fm_settings_dialog')._fmWindow;
        var before = record && record.before_close;
        if (record) record.before_close = function() { return false; };
        controls.forEach(function(node) { if (node) node.disabled = true; });
        function finish() {
            controls.forEach(function(node) { if (node) node.disabled = false; });
            if (record) record.before_close = before;
        }
        HF.save_preferences({
            section: 'log',
            log_level: level,
            log_max_kb: max_kb,
            log_file: raw_file
        }, HF.labels.settings_saved, function() {
            HF.populate_log_settings();
            finish();
        }, finish);
    };










    HF.open_modal = function open_modal(id) {
        HF.hide_item_hover_card();
        var dialog = document.getElementById(id);
        
        var display_mode = 'flex';
        document.getElementById('fm_modal_mask').style.display = 'none';
        if (HF.window_manager && HF.window_manager.open_legacy) {
            HF.window_manager.open_legacy(dialog, display_mode);
            return;
        }
        dialog.style.display = display_mode;
    }

    HF.create_terminal_window = function create_terminal_window(options) {
        var owner = HF.file_context(options.owner || {});
        var prefillFile = options.prefillFile || '';
        var fields = Object.create(null), closed = false;
        var session = 'term-' + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);
        var panel = document.getElementById('fm_terminal_dialog').querySelector('.fm-terminal-shell').cloneNode(true);
        panel.querySelectorAll('[id]').forEach(function(node) { fields[node.id] = node; node.removeAttribute('id'); });
        var frame = fields.fm_terminal_frame, loading = fields.fm_terminal_loading;
        var record = HF.window_manager.create({ title: options.title, icon: 'terminal', className: 'fm-remote-terminal', content: panel, width: 820, height: 590, minWidth: 390, minHeight: 270,
            onClose: function() { closed = true; frame.onload = null; frame.remove(); }
        });
        record.element.addEventListener('click', function (event) {
            if (event.target && event.target.closest && event.target.closest('button')) return;
            try {
                var doc = frame.contentDocument;
                var ta = doc && doc.querySelector('.xterm-helper-textarea');
                if (ta) ta.focus();
            } catch (e) { }
        });
        var controls = record.element.querySelector('.fm-window-controls');
        function terminalUrl() {
            var parts = ['session=' + encodeURIComponent(session)];
            if (owner.device_id) parts.push('device=' + encodeURIComponent(owner.device_id));
            if (owner.path) parts.push('path=' + encodeURIComponent(owner.path));
            if (prefillFile) parts.push('file=' + encodeURIComponent(prefillFile));
            return '/assets/terminal.html?' + parts.join('&');
        }
        var reconnect = HF.window_manager.add_control(controls, 'reconnect', '', HF.labels.refresh, function() { connect(); });
        var glyph = reconnect.querySelector('.fm-window-control-symbol');
        if (glyph) {
            glyph.classList.add('fm-menu-image');
            glyph.style.setProperty('--fm-icon', 'url("' + HF.icon_url('refresh') + '")');
        }
        controls.insertBefore(reconnect, controls.firstChild);
        function connect() {
            if (closed) return;
            frame.onload = null;
            var next = frame.cloneNode(false);
            next.src = 'about:blank';
            frame.replaceWith(next);
            frame = next;
            loading.classList.add('show');
            frame.onload = function() {
                if (closed) return;
                loading.classList.remove('show');
            };
            frame.src = terminalUrl();
        }
        connect();
        return record;
    };

    HF.open_terminal = function open_terminal(item) {
        HF.hide_context_menus(); HF.hide_details();
        var prefillFile = item && item.type !== 'directory' && item.path ? item.path : '';
        return HF.create_terminal_window({
            owner: HF.resolve_terminal_target(item),
            title: HF.labels.terminal,
            prefillFile: prefillFile
        });
    };

    HF.close_package_install = function close_package_install() {
        if (HF.state.install_task && !HF.state.install_task.done) return;
        var dialog = document.getElementById('fm_package_install_dialog');
        if (dialog._fmWindow && HF.window_manager) HF.window_manager.close(dialog._fmWindow);
        else dialog.style.display = 'none';
        HF.stop_install_poll();
        HF.state.install_item = null;
        HF.state.install_task = null;
    }

    HF.close_modal = function close_modal() {
        var systemAccessDialog = document.getElementById('fm_system_access_dialog');
        if (systemAccessDialog && systemAccessDialog._systemAccessResolve && getComputedStyle(systemAccessDialog).display !== 'none') {
            var resolveSystemAccess = systemAccessDialog._systemAccessResolve;
            systemAccessDialog._systemAccessResolve = null;
            resolveSystemAccess(false);
        }
        if (getComputedStyle(document.getElementById('fm_package_install_dialog')).display !== 'none') {
            HF.close_package_install();
            return;
        }
        if (HF.state.archive_task && !HF.state.archive_task.done &&
                document.getElementById('fm_archive_task_dialog').style.display !== 'none') {
            return;
        }
        HF.property_size_token = (HF.property_size_token || 0) + 1;
        if (HF.state.target_picker) HF.close_target_dialog();
        var cancel_pending = document.getElementById('fm_overwrite_dialog').style.display !== 'none' && HF.state.pending_upload;
        var dialogs = document.querySelectorAll('.fm-dialog');
        for (var i = 0; i < dialogs.length; i++) {
            if (!dialogs[i]._fmWindow || !dialogs[i]._fmWindow.options.keepOnModalClose) dialogs[i].style.display = 'none';
        }
        document.getElementById('fm_modal_mask').style.display = 'none';
        if (HF.window_manager && HF.window_manager.close_all_legacy) {
            HF.window_manager.close_all_legacy();
        }

        if (cancel_pending) {
            HF.state.pending_upload = null;
            HF.state.uploading = false;
            HF.update_toolbar();
            document.getElementById('fm_upload_panel').className = 'fm-upload-panel';
            if (HF.window_manager && HF.upload_window_record) {
                HF.window_manager.close(HF.upload_window_record);
                HF.upload_window_record = null;
            }
        }
        HF.stop_archive_poll();
        HF.state.name_action = null;
        HF.state.delete_item = null;
        HF.state.delete_items = [];
        HF.state.transfer_action = null;
        if (!HF.state.install_job) HF.state.install_item = null;
        HF.state.archive_items = [];
        HF.state.archive_task = null;
    }

    HF.updatePermissionCheckboxes = function updatePermissionCheckboxes(modeStr) {
        var mode = parseInt(modeStr, 8);
        if (isNaN(mode)) mode = 0;
        var checks = document.querySelectorAll('.perm-check');
        checks.forEach(function(cb, index) {
            cb.checked = (mode & (1 << HF.permBits[index])) !== 0;
        });
    }

    HF.getModeFromCheckboxes = function getModeFromCheckboxes() {
        var checks = document.querySelectorAll('.perm-check');
        var mode = 0;
        checks.forEach(function(cb, index) {
            if (cb.checked) mode |= (1 << HF.permBits[index]);
        });
        return mode.toString(8).padStart(3, '0');
    }
    
    HF.measure_property_directory = function measure_property_directory(item, token) {
        var field = document.getElementById('fm_property_size');
        var dialog = document.getElementById('fm_property_dialog');
        var pending = [item.path], visited = new Set();
        var size = 0, files = 0, folders = 0, skipped = 0;
        function active() {
            return HF.property_size_token === token &&
                (dialog._fmWindow ? !dialog._fmWindow.closed : dialog.style.display !== 'none');
        }
        function show(done) {
            field.textContent = (done ? '' : HF.labels.folder_size_loading + ' · ') +
                (skipped ? '≥ ' : '') + HF.format_size(size) + ' (' + size + ' ' + HF.labels.bytes + ')' +
                ' · ' + files + ' ' + HF.labels.files + ' · ' + folders + ' ' + HF.labels.folders +
                (skipped ? ' · ' + HF.labels.skip + ': ' + skipped : '');
        }
        function next() {
            if (!active()) return;
            if (!pending.length) { show(true); return; }
            var path = pending.pop();
            HF.request_json(HF.file_endpoint('list', item), { path: path, directory_size: 1 }, function(data) {
                if (!active()) return;
                if (!visited.has(data.identity)) {
                    visited.add(data.identity);
                    if (typeof data.folders === 'number') folders += data.folders; else if (path !== item.path) folders++;
                    size += Number(data.size || 0);
                    files += Number(data.files || 0);
                    skipped += Number(data.skipped || 0);
                    (data.directories || []).forEach(function(child) { pending.push(child); });
                }
                show(false);
                setTimeout(next, 0);
            }, function(message) {
                if (!active()) return;
                if (path === item.path) { field.textContent = message || HF.labels.request_failed; return; }
                skipped++;
                show(false);
                setTimeout(next, 0);
            });
        }
        field.textContent = HF.labels.folder_size_loading;
        next();
    };

    HF.open_properties = function open_properties(item) {
        if (!item) {
            return;
        }
        var size_token = HF.property_size_token = (HF.property_size_token || 0) + 1;
        document.getElementById('fm_property_icon').src = HF.icon_url(item.icon_name || HF.item_icon_name(item, 'file'));
        document.getElementById('fm_property_name').textContent = item.name;
        document.getElementById('fm_property_path').textContent = item.path;
        document.getElementById('fm_property_type').textContent = item.display_type;
        document.getElementById('fm_property_size').textContent = item.display_size;
        document.getElementById('fm_property_mtime').textContent = item.display_mtime;
        HF.render_sha256(document.getElementById('fm_property_sha256'), item, true);
        
        var mode = item.mode || '---';
        document.getElementById('fm_property_mode_text').textContent = mode;
        document.getElementById('fm_property_mode_input').value = mode;
        HF.updatePermissionCheckboxes(mode);

        var recursive = document.getElementById('fm_property_recursive');
        var directories = document.getElementById('fm_property_recursive_directories');
        var directory = item.type === 'directory' && !item.is_symlink;
        var save = document.getElementById('fm_property_mode_save');
        function update_recursive_scope() {
            var enabled = directory && recursive.checked;
            document.getElementById('fm_property_recursive_directories_option').style.display = enabled ? 'flex' : 'none';
            recursive.disabled = !directory || save.disabled;
            directories.disabled = !enabled || save.disabled;
        }
        function reset_recursive_scope() {
            recursive.checked = false;
            directories.checked = true;
            update_recursive_scope();
        }
        recursive.onchange = function() {
            directories.checked = true;
            update_recursive_scope();
        };
        save.disabled = false;
        reset_recursive_scope();
        document.getElementById('fm_property_recursive_option').style.display = directory ? 'flex' : 'none';
        document.getElementById('fm_property_mode_edit').style.display = 'none';

        document.getElementById('fm_property_edit_mode').onclick = function() {
            reset_recursive_scope();
            document.getElementById('fm_property_mode_input').value = mode;
            HF.updatePermissionCheckboxes(mode);
            document.getElementById('fm_property_mode_edit').style.display = 'contents';
        };

        document.getElementById('fm_property_mode_cancel').onclick = function() {
            reset_recursive_scope();
            document.getElementById('fm_property_mode_edit').style.display = 'none';
            document.getElementById('fm_property_mode_input').value = mode;
            HF.updatePermissionCheckboxes(mode);
        };

        save.onclick = function() {
            if (save.disabled) return;
            var newMode = document.getElementById('fm_property_mode_input').value.trim();
            if (!/^[0-7]{3,4}$/.test(newMode)) {
                HF.set_warning_status(HF.tr('Invalid permissions'));
                return;
            }
            var apply_recursive = directory && recursive.checked;
            var apply_directories = directories.checked;
            save.disabled = true;
            update_recursive_scope();
            HF.file_ajax({
                url: HF.file_endpoint('chmod', item),
                type: 'POST',
                data: { path: item.path, mode: newMode, recursive: apply_recursive ? '1' : '0', recursive_directories: apply_directories ? '1' : '0' },
                dataType: 'json',
                success: function(res) {
                    if (HF.property_size_token !== size_token) return;
                    save.disabled = false;
                    update_recursive_scope();
                    if (res && res.code === 0) {
                        HF.set_status(HF.tr('Permissions updated'), 'success');
                        reset_recursive_scope();
                        if (!apply_recursive || apply_directories) mode = newMode;
                        document.getElementById('fm_property_mode_text').textContent = mode;
                        document.getElementById('fm_property_mode_edit').style.display = 'none';
                        HF.refresh_after_write(item.path);
                    } else {
                        HF.set_error_status(res && res.message || HF.tr('Update failed'));
                    }
                },
                error: function() {
                    if (HF.property_size_token !== size_token) return;
                    save.disabled = false;
                    update_recursive_scope();
                    HF.set_error_status(HF.tr('Update failed'));
                }
            });
        };

        document.getElementById('fm_property_mode_input').addEventListener('input', function() {
            var val = this.value;
            if (/^[0-7]{0,4}$/.test(val)) {
                HF.updatePermissionCheckboxes(val);
            }
        });

        document.querySelectorAll('.perm-check').forEach(function(cb) {
            cb.addEventListener('change', function() {
                var mode = HF.getModeFromCheckboxes();
                document.getElementById('fm_property_mode_input').value = mode;
            });
        });
        HF.open_modal('fm_property_dialog');
        if (item.type === 'directory' && !item.is_symlink) HF.measure_property_directory(item, size_token);
    }

    HF.open_glass_tuner = function open_glass_tuner() {
        var manager = HF.window_manager;
        if (HF.glass_record && !HF.glass_record.closed) {
            manager.restore(HF.glass_record);
            return;
        }
        var settings = document.getElementById('fm_settings_dialog');
        var settings_record = settings && settings._fmWindow;
        var theme_input = document.getElementById('fm_settings_theme');
        var baseline = HF.glass_values(HF.state.preferences);
        var draft = Object.assign({ theme: theme_input.value || HF.state.preferences.theme }, baseline);
        var busy = false;
        var saved = false;
        var profile = '';
        var inputs = {};
        var outputs = {};
        var content = document.createElement('div');
        content.className = 'fm-glass-tuner-content';
        function element(tag, parent, text, className) {
            var node = HF.Util.createElement(tag, className, text ? HF.tr(text) : '');
            parent.appendChild(node);
            return node;
        }
        var theme_label = element('label', content, 'Theme', 'fm-glass-field');
        var theme = element('select', theme_label, '', 'fm-form-select');
        theme.id = 'fm_glass_theme';
        ['auto', 'light', 'dark'].forEach(function(mode) {
            var option = element('option', theme, mode === 'auto' ? 'Auto' : mode === 'light' ? 'Light' : 'Dark');
            option.value = mode;
        });
        var current = element('div', content, '', 'fm-glass-current');
        current.setAttribute('aria-live', 'polite');
        ['transparency', 'blur'].forEach(function(kind) {
            var label = element('label', content, '', 'fm-glass-field');
            var heading = element('span', label, '', 'fm-glass-slider-heading');
            element('span', heading, kind === 'transparency' ? 'Transparency' : 'Blur');
            outputs[kind] = element('output', heading);
            var input = element('input', label);
            input.id = 'fm_glass_' + kind;
            outputs[kind].htmlFor = input.id;
            input.type = 'range';
            input.min = '0';
            input.max = kind === 'transparency' ? '60' : '32';
            input.step = '1';
            input.addEventListener('input', function() {
                if (busy) return;
                draft['glass_' + profile + '_' + kind] = Number(input.value);
                HF.apply_theme();
            });
            inputs[kind] = input;
        });
        var error = element('div', content, '', 'fm-glass-error');
        error.setAttribute('role', 'alert');
        var resets = element('div', content, '', 'fm-glass-actions');
        var actions = element('div', content, '', 'fm-glass-actions');
        function button(parent, text, action, primary) {
            var node = element('button', parent, text, 'fm-dialog-action' + (primary ? ' primary' : ''));
            node.type = 'button';
            node.addEventListener('click', action);
            return node;
        }
        button(resets, 'Reset current', function() {
            if (busy) return;
            ['transparency', 'blur'].forEach(function(kind) {
                var key = 'glass_' + profile + '_' + kind;
                draft[key] = HF.glass_defaults[key];
            });
            HF.apply_theme();
        });
        button(resets, 'Reset all appearance', function() {
            if (busy) return;
            Object.assign(draft, HF.glass_defaults, { theme: 'auto' });
            HF.apply_theme();
        });
        button(actions, 'Cancel', function() { manager.close(record); });
        function set_busy(value) {
            busy = value;
            record.element.setAttribute('aria-busy', value ? 'true' : 'false');
            content.querySelectorAll('input, select, button').forEach(function(node) { node.disabled = value; });
            record.close_button.disabled = value;
        }
        button(actions, 'Save', function() {
            if (busy) return;
            var values = { section: 'appearance', theme: draft.theme };
            Object.keys(baseline).forEach(function(key) {
                if (baseline[key] !== draft[key]) values[key] = draft[key];
            });
            error.textContent = '';
            set_busy(true);
            HF.save_preferences(values, HF.labels.settings_saved, function() {
                saved = true;
                set_busy(false);
                manager.close(record);
            }, function() {
                set_busy(false);
                error.textContent = HF.tr('Save failed. Your draft is kept; retry or cancel.');
            });
        }, true);
        HF.glass_draft = draft;
        HF.refresh_glass_tuner = function(active) {
            profile = active;
            theme.value = draft.theme;
            current.textContent = HF.tr('Current profile') + ': ' + HF.tr(active === 'dark' ? 'Dark' : 'Light');
            ['transparency', 'blur'].forEach(function(kind) {
                var value = draft['glass_' + active + '_' + kind];
                inputs[kind].value = String(value);
                outputs[kind].value = value + (kind === 'transparency' ? '%' : ' px');
                inputs[kind].setAttribute('aria-valuetext', outputs[kind].value);
            });
        };
        theme.addEventListener('change', function() {
            if (busy) return;
            draft.theme = theme.value;
            HF.apply_theme();
        });
        if (settings_record) manager.minimize(settings_record);
        var record = manager.create({
            title: HF.tr('Glass appearance'),
            className: 'fm-glass-tuner',
            content: content,
            width: 370,
            height: 430,
            minWidth: 280,
            minHeight: 200,
            keepInViewport: true,
            persistSize: false,
            beforeClose: function() { return !busy; },
            onClose: function() {
                document.removeEventListener('keydown', escape, true);
                HF.glass_draft = null;
                HF.glass_record = null;
                HF.refresh_glass_tuner = null;
                if (saved) theme_input.value = HF.state.preferences.theme;
                HF.apply_theme();
                if (settings_record && !settings_record.closed) {
                    manager.restore(settings_record);
                    document.getElementById('fm_settings_glass_adjust').focus({ preventScroll: true });
                }
            }
        });
        function escape(event) {
            if (event.key !== 'Escape' || manager.active !== record && !(record.minimized && !manager.active)) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            manager.close(record);
        }
        document.addEventListener('keydown', escape, true);
        HF.glass_record = record;
        var header = record.element.querySelector('.fm-window-titlebar');
        header.tabIndex = 0;
        header.setAttribute('aria-label', HF.tr('Move panel with arrow keys'));
        header.addEventListener('keydown', function(event) {
            if (event.target !== header || !/^Arrow(Left|Right|Up|Down)$/.test(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            var rect = Object.assign({}, record.rect);
            var step = event.shiftKey ? 10 : 2;
            if (event.key === 'ArrowLeft') rect.left -= step;
            if (event.key === 'ArrowRight') rect.left += step;
            if (event.key === 'ArrowUp') rect.top -= step;
            if (event.key === 'ArrowDown') rect.top += step;
            manager.apply_rect(record, rect);
        });
        HF.apply_theme();
        inputs.transparency.focus({ preventScroll: true });
    };

    var LOG_LINE_RE = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\s+\[(PANIC|ERROR|WARN|INFO|DEBUG)\s*\]\s+\[([^\]]*)\]\s?(.*)$/;
    var LOG_LEVELS = ['INFO', 'WARN', 'ERROR', 'PANIC', 'DEBUG'];
    var LOG_MAX_LINES = 2000;
    var LOG_POLL_MS = 2000;

    function log_tr(text) {
        return HF.tr ? HF.tr(text) : text;
    }

    function log_scroll_behavior() {
        return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    }

    function build_log_row(raw) {
        var row = document.createElement('div');
        var match = LOG_LINE_RE.exec(raw);
        var level = match ? match[2] : 'OTHER';
        var label = match ? log_tr(level) : '';
        row.className = 'fm-log-line is-' + level.toLowerCase();
        row.setAttribute('data-level', level);
        row._lc = (label && label !== level ? raw + ' ' + label : raw).toLowerCase();
        if (match) {
            row.appendChild(HF.Util.createElement('span', 'fm-log-ts', match[1]));
            row.appendChild(document.createTextNode(' '));
            var badge = HF.Util.createElement('span', 'fm-log-badge is-' + level.toLowerCase(), label);
            badge.title = level;
            row.appendChild(badge);
            row.appendChild(document.createTextNode(' '));
            row.appendChild(HF.Util.createElement('span', 'fm-log-thread', '[' + match[3] + ']'));
            row.appendChild(document.createTextNode(' '));
            row.appendChild(HF.Util.createElement('span', 'fm-log-msg', match[4]));
        } else {
            row.appendChild(HF.Util.createElement('span', 'fm-log-msg', raw));
        }
        return row;
    }

    function selection_endpoint_rect(sel, node, offset, is_start) {
        if (!node) return null;
        try {
            var range = document.createRange();
            range.setStart(node, offset);
            range.collapse(true);
            var rect = range.getBoundingClientRect();
            if (rect && (rect.height > 0 || rect.top > 0 || rect.bottom > 0)) {
                return rect;
            }
        } catch (e) { }
        try {
            var rects = sel.getRangeAt(0).getClientRects();
            if (rects && rects.length) {
                return is_start ? rects[0] : rects[rects.length - 1];
            }
        } catch (e) { }
        return null;
    }

    HF.open_logs_window = function open_logs_window() {
        var manager = HF.window_manager;
        if (HF.logs_record && !HF.logs_record.closed) {
            manager.restore(HF.logs_record);
            return;
        }
        var panel = HF.wm_document_column ? HF.wm_document_column() : HF.Util.createElement('div', 'fm-window-document-column');
        panel.classList.add('fm-media-shell', 'fm-logs-panel');

        var search_shell = HF.Util.createElement('div', 'fm-editor-search-shell');
        var search_row = HF.Util.createElement('div', 'fm-editor-search-row');
        var search = HF.Util.createElement('input', 'fm-editor-search-input');
        search.type = 'search';
        search.placeholder = log_tr('Search');
        search.setAttribute('aria-label', log_tr('Search'));
        var search_count = HF.Util.createElement('span', 'fm-editor-search-count', '0/0');
        var search_prev = HF.Util.createElement('button', 'fm-editor-search-nav', '↑');
        search_prev.type = 'button';
        search_prev.disabled = true;
        search_prev.title = log_tr('Previous match');
        search_prev.setAttribute('aria-label', log_tr('Previous match'));
        var search_next = HF.Util.createElement('button', 'fm-editor-search-nav', '↓');
        search_next.type = 'button';
        search_next.disabled = true;
        search_next.title = log_tr('Next match');
        search_next.setAttribute('aria-label', log_tr('Next match'));
        var filter_label = HF.Util.createElement('label', 'fm-editor-search-option');
        var filter_box = document.createElement('input');
        filter_box.type = 'checkbox';
        filter_label.appendChild(filter_box);
        filter_label.appendChild(document.createTextNode(log_tr('Filter')));
        search_row.appendChild(search);
        search_row.appendChild(search_count);
        search_row.appendChild(search_prev);
        search_row.appendChild(search_next);
        search_row.appendChild(filter_label);
        search_shell.appendChild(search_row);

        var view = HF.Util.createElement('div', 'fm-logs-view');
        view.setAttribute('role', 'log');
        var empty = HF.Util.createElement('div', 'fm-logs-empty', log_tr('Loading…'));

        var auto_refresh_wrap = HF.Util.createElement('label', 'fm-media-autoplay');
        var auto_refresh_box = HF.Util.createElement('input', '');
        auto_refresh_box.type = 'checkbox';
        auto_refresh_box.checked = true;
        auto_refresh_wrap.appendChild(auto_refresh_box);
        auto_refresh_wrap.appendChild(document.createTextNode(' ' + log_tr('Auto refresh')));
        var history_wrap = HF.Util.createElement('label', 'fm-media-autoplay');
        var history_box = HF.Util.createElement('input', '');
        history_box.type = 'checkbox';
        history_box.disabled = true;
        history_wrap.appendChild(history_box);
        history_wrap.appendChild(document.createTextNode(' ' + log_tr('History')));
        var list_head = HF.Util.createElement('div', 'fm-logs-list-options');
        list_head.appendChild(auto_refresh_wrap);
        list_head.appendChild(history_wrap);
        var list_ui = HF.wm_create_list_panel({ title: log_tr('Log levels'), head: list_head });
        list_ui.panel.classList.add('fm-logs-level-panel');
        var level_items = LOG_LEVELS.map(function(lvl) {
            return {
                key: lvl,
                name: log_tr(lvl),
                path: lvl === 'DEBUG' ? '' : lvl
            };
        });

        panel.appendChild(search_shell);
        panel.appendChild(view);
        panel.appendChild(empty);
        panel.appendChild(list_ui.panel);

        var closed = false;
        var in_flight = false;
        var view_version = 0;
        var clearing = false;
        var timer = null;
        var cursor = null;
        var ino = null;
        var available = true;
        var error_text = '';
        var total = 0;
        var visible = 0;
        var active_level_index = LOG_LEVELS.indexOf('DEBUG');
        var filter_level = 'DEBUG';
        var filter_query = '';
        var filter_mode = false;
        var matched_rows = [];
        var match_index = -1;
        var current_match_row = null;
        var record = null;
        var header = null;
        var title_node = null;
        var search_button = null;
        var jump_button = null;
        var jump_glyph = null;
        var jump_to_top = true;
        var clear_button = null;

        function has_view_selection() {
            var sel = window.getSelection && window.getSelection();
            if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
            return view.contains(sel.anchorNode) || view.contains(sel.focusNode);
        }

        function scroll_view_to(target) {
            if (typeof view.scrollTo === 'function') {
                view.scrollTo({ top: target, behavior: log_scroll_behavior() });
            } else {
                view.scrollTop = target;
            }
        }

        function sync_jump_button() {
            if (!jump_button || !jump_glyph) return;
            var overflow = view.scrollHeight > view.clientHeight + 2;
            var near_bottom = !overflow || (view.scrollHeight - view.scrollTop - view.clientHeight) <= 28;
            var glyph = near_bottom ? '↑' : '↓';
            var label = log_tr(near_bottom ? 'Scroll to top' : 'Scroll to bottom');
            jump_to_top = near_bottom;
            if (jump_glyph.textContent !== glyph) jump_glyph.textContent = glyph;
            if (jump_button.title !== label) {
                jump_button.title = label;
                jump_button.setAttribute('aria-label', label);
            }
            jump_button.disabled = !overflow;
        }

        function set_current_match(index, scroll) {
            if (current_match_row) {
                current_match_row.classList.remove('is-match-current');
                current_match_row = null;
            }
            if (!matched_rows.length) {
                match_index = -1;
                return;
            }
            var len = matched_rows.length;
            match_index = ((index % len) + len) % len;
            current_match_row = matched_rows[match_index];
            current_match_row.classList.add('is-match-current');
            if (scroll && typeof current_match_row.scrollIntoView === 'function') {
                current_match_row.scrollIntoView({ block: 'center', behavior: log_scroll_behavior() });
            }
        }

        function trim_rows() {
            if (has_view_selection()) return;
            var trimmed = false;
            while (total > LOG_MAX_LINES && view.firstChild) {
                var removed = view.firstChild;
                if (!removed.hidden) visible -= 1;
                if (removed === current_match_row) current_match_row = null;
                if (matched_rows.length && matched_rows[0] === removed) {
                    matched_rows.shift();
                    if (match_index > 0) match_index -= 1;
                    else if (!matched_rows.length) match_index = -1;
                    trimmed = true;
                }
                view.removeChild(removed);
                total -= 1;
            }
            if (trimmed && matched_rows.length && !current_match_row) {
                set_current_match(0, false);
            }
        }

        function matches_level(row) {
            return filter_level === 'DEBUG' || row.getAttribute('data-level') === filter_level;
        }

        function paint_level_list() {
            HF.wm_paint_list_panel(list_ui.list, level_items, active_level_index, function(index, entry) {
                active_level_index = index;
                filter_level = entry.key;
                paint_level_list();
                HF.wm_set_list_panel_open(record, list_ui.panel, false);
                apply_filter(false);
            }, false);
        }

        function update_search_ui() {
            if (filter_mode) {
                search_count.textContent = visible + '/' + total;
                search_prev.disabled = true;
                search_next.disabled = true;
            } else {
                var count = matched_rows.length;
                search_count.textContent = count ? ((match_index + 1) + '/' + count) : '0/0';
                search_prev.disabled = !count;
                search_next.disabled = !count;
            }
        }

        function update_meta() {
            update_search_ui();
            if (clear_button) clear_button.disabled = !available || clearing;
            if (title_node) {
                var base = log_tr('Logs');
                title_node.textContent = error_text ? (base + ' · ' + error_text) : base;
            }
            if (!available) {
                empty.textContent = log_tr('Log file is disabled');
                empty.hidden = false;
            } else if (cursor === null && !error_text) {
                empty.textContent = log_tr('Loading…');
                empty.hidden = false;
            } else if (total === 0 && error_text) {
                empty.textContent = error_text;
                empty.hidden = false;
            } else if (total === 0) {
                empty.textContent = log_tr('No logs yet');
                empty.hidden = false;
            } else if (visible === 0) {
                empty.textContent = log_tr('No matching logs');
                empty.hidden = false;
            } else {
                empty.hidden = true;
            }
            sync_jump_button();
        }

        function apply_filter(jump) {
            filter_query = search.value.trim().toLowerCase();
            filter_mode = !!filter_box.checked;
            var near_bottom = !has_view_selection() && (view.scrollHeight - view.scrollTop - view.clientHeight) <= 28;
            var prev_row = current_match_row;
            if (current_match_row) {
                current_match_row.classList.remove('is-match-current');
                current_match_row = null;
            }
            matched_rows = [];
            match_index = -1;
            visible = 0;
            for (var node = view.firstChild; node; node = node.nextSibling) {
                var level_ok = matches_level(node);
                var query_hit = !!filter_query && node._lc.indexOf(filter_query) >= 0;
                var show = filter_mode ? (level_ok && (!filter_query || query_hit)) : level_ok;
                node.hidden = !show;
                var highlight = !filter_mode && level_ok && query_hit;
                node.classList.toggle('is-match', highlight);
                if (highlight) matched_rows.push(node);
                if (show) visible += 1;
            }
            if (!filter_mode && matched_rows.length) {
                var kept = prev_row ? matched_rows.indexOf(prev_row) : -1;
                set_current_match(kept >= 0 ? kept : 0, !!jump);
            } else if (near_bottom) {
                view.scrollTop = view.scrollHeight;
            }
            update_meta();
        }

        function step_match(delta) {
            if (filter_mode || !matched_rows.length) return;
            var base = match_index < 0 ? (delta > 0 ? -1 : 0) : match_index;
            set_current_match(base + delta, true);
            update_search_ui();
            sync_jump_button();
        }

        function schedule() {
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            if (closed || !auto_refresh_box.checked || document.hidden) return;
            timer = setTimeout(poll, LOG_POLL_MS);
        }

        function poll(force) {
            if (closed || (!force && !auto_refresh_box.checked) || in_flight || clearing || document.hidden) return;
            in_flight = true;
            var request_version = view_version;
            var params = { history: history_box.checked ? 1 : 0 };
            if (cursor !== null && ino !== null) {
                params.cursor = cursor;
                params.ino = ino;
            }
            HF.request_json((HF.api && HF.api.logs) || '/api/v1/logs', params, function(data) {
                in_flight = false;
                if (closed) return;
                if (request_version !== view_version) { poll(true); return; }
                if (!force && !auto_refresh_box.checked) return;
                history_box.disabled = !(data && data.history_available);
                if (history_box.checked && history_box.disabled) {
                    history_box.checked = false;
                    switch_log_source();
                    return;
                }
                error_text = '';
                available = !(data && data.available === false);
                if (!available) {
                    view.textContent = '';
                    total = 0;
                    visible = 0;
                    matched_rows = [];
                    match_index = -1;
                    current_match_row = null;
                    cursor = 0;
                    ino = '0';
                    update_meta();
                    return;
                }
                var lines = (data && Array.isArray(data.lines)) ? data.lines : [];
                var reset = !!(data && data.reset);
                cursor = data && data.offset != null ? data.offset : 0;
                ino = data && data.ino != null ? String(data.ino) : '0';
                if (reset || lines.length > 0) {
                    var selecting = has_view_selection();
                    var at_bottom = !selecting && (reset || (view.scrollHeight - view.scrollTop - view.clientHeight) <= 28);
                    if (reset) {
                        view.textContent = '';
                        total = 0;
                        visible = 0;
                        matched_rows = [];
                        match_index = -1;
                        current_match_row = null;
                    }
                    if (lines.length > 0) {
                        var frag = document.createDocumentFragment();
                        var start = lines.length > LOG_MAX_LINES ? lines.length - LOG_MAX_LINES : 0;
                        for (var i = start; i < lines.length; i++) {
                            var row = build_log_row(lines[i]);
                            var level_ok = matches_level(row);
                            var query_hit = !!filter_query && row._lc.indexOf(filter_query) >= 0;
                            var show = filter_mode ? (level_ok && (!filter_query || query_hit)) : level_ok;
                            row.hidden = !show;
                            if (!filter_mode && level_ok && query_hit) {
                                row.classList.add('is-match');
                                matched_rows.push(row);
                            }
                            total += 1;
                            if (show) visible += 1;
                            frag.appendChild(row);
                        }
                        view.appendChild(frag);
                        trim_rows();
                        if (!filter_mode && matched_rows.length && !current_match_row) {
                            set_current_match(0, false);
                        }
                    }
                    if (at_bottom) view.scrollTop = view.scrollHeight;
                }
                update_meta();
                schedule();
            }, function(message) {
                in_flight = false;
                if (closed) return;
                if (request_version !== view_version) { poll(true); return; }
                if (!force && !auto_refresh_box.checked) return;
                error_text = message || log_tr('Request failed');
                update_meta();
                schedule();
            });
        }

        function switch_log_source() {
            view_version += 1;
            cursor = null;
            ino = null;
            view.textContent = '';
            total = 0;
            visible = 0;
            matched_rows = [];
            match_index = -1;
            current_match_row = null;
            error_text = '';
            update_meta();
            poll(true);
        }

        function close_search() {
            search_shell.classList.remove('show');
            if (search_button) search_button.classList.remove('is-open');
            if (search.value || matched_rows.length) {
                search.value = '';
                apply_filter(false);
            }
        }

        function request_clear_logs() {
            if (closed || clearing || !available) return;
            HF.confirm_window({
                title: log_tr('Clear logs'),
                message: log_tr('Clear the current and historical log files?'),
                confirm_label: log_tr('Clear logs'),
                cancel_label: log_tr('Cancel')
            }).then(function(confirmed) {
                if (!confirmed || closed || clearing) return;
                clearing = true;
                view_version += 1;
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
                update_meta();
                HF.request_write(
                    (HF.api && HF.api.logs_clear) || '/api/v1/logs_clear',
                    {},
                    log_tr('Logs cleared'),
                    function() {
                        clearing = false;
                        if (closed) return;
                        error_text = '';
                        view.textContent = '';
                        total = 0;
                        visible = 0;
                        matched_rows = [];
                        match_index = -1;
                        current_match_row = null;
                        history_box.checked = false;
                        history_box.disabled = true;
                        switch_log_source();
                    },
                    function(message) {
                        clearing = false;
                        if (closed) return;
                        error_text = message || log_tr('Request failed');
                        update_meta();
                        schedule();
                    },
                    { quietError: true }
                );
            });
        }

        var edge_raf = null;
        var edge_speed = 0;
        var edge_until = 0;
        var edge_time = 0;
        var touch_x = null;
        var touch_y = null;
        var dragging_sel = false;
        var last_sel = null;
        var last_sel_at = 0;
        var last_use_anchor = false;

        function caret_at_point(x, y) {
            if (document.caretPositionFromPoint) {
                var pos = document.caretPositionFromPoint(x, y);
                return pos && pos.offsetNode ? { node: pos.offsetNode, offset: pos.offset } : null;
            }
            if (document.caretRangeFromPoint) {
                var range = document.caretRangeFromPoint(x, y);
                return range ? { node: range.startContainer, offset: range.startOffset } : null;
            }
            return null;
        }

        function extend_selection_to_edge(bounds) {
            var sel = window.getSelection && window.getSelection();
            if (!sel || !sel.setBaseAndExtent || sel.isCollapsed) return;
            var rect = view.getBoundingClientRect();
            var px = touch_x !== null ? Math.max(rect.left + 8, Math.min(rect.right - 8, touch_x)) : rect.left + 16;
            var py = edge_speed < 0 ? bounds.top + 8 : bounds.bottom - 8;
            var hit = caret_at_point(px, py);
            if (!hit || !view.contains(hit.node)) return;
            try {
                if (last_use_anchor) {
                    sel.setBaseAndExtent(hit.node, hit.offset, sel.focusNode, sel.focusOffset);
                } else {
                    sel.setBaseAndExtent(sel.anchorNode, sel.anchorOffset, hit.node, hit.offset);
                }
            } catch (e) { }
        }

        function stop_edge_scroll() {
            if (edge_raf) {
                cancelAnimationFrame(edge_raf);
                edge_raf = null;
            }
            edge_speed = 0;
            edge_until = 0;
            edge_time = 0;
        }

        function view_bounds() {
            var rect = view.getBoundingClientRect();
            var top = rect.top;
            if (record && record.maximized && header && !record.element.classList.contains('is-chrome-hidden')) {
                top = Math.max(top, header.getBoundingClientRect().bottom);
            }
            return { top: top, bottom: rect.bottom };
        }

        function compute_edge_speed(y_top, y_bottom, allow_outside) {
            var bounds = view_bounds();
            var height = bounds.bottom - bounds.top;
            if (height <= 0) return 0;
            var margin = Math.min(54, height * 0.25);
            if (allow_outside && (y_top < bounds.top - 160 || y_bottom > bounds.bottom + 160)) return 0;
            if (y_top < bounds.top + margin) {
                return -Math.max(0.28, Math.min(1, (bounds.top + margin - y_top) / margin));
            }
            if (y_bottom > bounds.bottom - margin) {
                return Math.max(0.28, Math.min(1, (y_bottom - (bounds.bottom - margin)) / margin));
            }
            return 0;
        }

        function edge_tick(now) {
            edge_raf = null;
            if (closed || !has_view_selection()) {
                dragging_sel = false;
                stop_edge_scroll();
                return;
            }
            var active_touch = touch_y !== null && (dragging_sel || (now - last_sel_at) < 700);
            if (active_touch) {
                var ts = compute_edge_speed(touch_y, touch_y, true);
                if (ts) {
                    edge_speed = ts;
                } else if (now >= edge_until) {
                    stop_edge_scroll();
                    return;
                }
            } else if (now >= edge_until || !edge_speed) {
                stop_edge_scroll();
                return;
            }
            var dt = edge_time ? Math.min(48, now - edge_time) : 16;
            edge_time = now;
            var before = view.scrollTop;
            view.scrollTop += edge_speed * dt * 0.42;
            if (view.scrollTop !== before && dragging_sel && (now - last_sel_at) > 180) {
                extend_selection_to_edge(view_bounds());
            }
            if (view.scrollTop === before && !active_touch) {
                stop_edge_scroll();
                return;
            }
            edge_raf = requestAnimationFrame(edge_tick);
        }

        function start_edge_scroll(speed, duration) {
            edge_speed = speed;
            edge_until = performance.now() + duration;
            if (!edge_raf) {
                edge_time = 0;
                edge_raf = requestAnimationFrame(edge_tick);
            }
        }

        function on_selection_change() {
            if (closed) return;
            var sel = window.getSelection && window.getSelection();
            if (!sel || sel.isCollapsed || !sel.rangeCount ||
                    (!view.contains(sel.anchorNode) && !view.contains(sel.focusNode))) {
                last_sel = null;
                dragging_sel = false;
                stop_edge_scroll();
                trim_rows();
                return;
            }
            var now = performance.now();
            var anchor_moved = last_sel && (last_sel.an !== sel.anchorNode || last_sel.ao !== sel.anchorOffset);
            var focus_moved = last_sel && (last_sel.fn !== sel.focusNode || last_sel.fo !== sel.focusOffset);
            last_sel = { an: sel.anchorNode, ao: sel.anchorOffset, fn: sel.focusNode, fo: sel.focusOffset };
            if (!anchor_moved && !focus_moved) return;
            last_sel_at = now;
            var use_anchor = anchor_moved && !focus_moved;
            last_use_anchor = use_anchor;
            var rect = selection_endpoint_rect(
                sel,
                use_anchor ? sel.anchorNode : sel.focusNode,
                use_anchor ? sel.anchorOffset : sel.focusOffset,
                use_anchor
            );
            if (!rect) return;
            var speed = compute_edge_speed(rect.top, rect.bottom, false);
            if (speed) {
                start_edge_scroll(speed, 320);
            } else if (touch_y === null) {
                stop_edge_scroll();
            }
        }

        function on_touch_move(event) {
            if (closed || !event.touches || event.touches.length !== 1) return;
            var pt = event.touches[0];
            touch_x = pt.clientX;
            touch_y = pt.clientY;
            if (!has_view_selection()) return;
            if (!dragging_sel) {
                if (performance.now() - last_sel_at > 700) return;
                dragging_sel = true;
            }
            var speed = compute_edge_speed(touch_y, touch_y, true);
            if (speed) {
                start_edge_scroll(speed, 260);
            } else {
                stop_edge_scroll();
            }
        }

        function on_touch_end() {
            touch_x = null;
            touch_y = null;
            dragging_sel = false;
            stop_edge_scroll();
        }

        function on_visibility() {
            if (closed || !auto_refresh_box.checked) return;
            if (document.hidden) {
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
            } else {
                poll();
            }
        }

        history_box.addEventListener('change', switch_log_source);
        auto_refresh_box.addEventListener('change', function() {
            if (auto_refresh_box.checked) {
                poll();
            } else if (timer) {
                clearTimeout(timer);
                timer = null;
            }
        });
        search.addEventListener('input', function() { apply_filter(true); });
        search.addEventListener('keydown', function(event) {
            if (event.key === 'Escape') {
                event.stopPropagation();
                close_search();
            } else if (event.key === 'Enter' && !filter_mode) {
                event.preventDefault();
                step_match(event.shiftKey ? -1 : 1);
            }
        });
        search_prev.addEventListener('click', function() { step_match(-1); });
        search_next.addEventListener('click', function() { step_match(1); });
        filter_box.addEventListener('change', function() { apply_filter(!filter_box.checked); });
        view.addEventListener('scroll', sync_jump_button, { passive: true });
        window.addEventListener('resize', sync_jump_button);

        document.addEventListener('visibilitychange', on_visibility);
        document.addEventListener('selectionchange', on_selection_change);
        document.addEventListener('touchmove', on_touch_move, { passive: true, capture: true });
        document.addEventListener('touchend', on_touch_end, { passive: true, capture: true });
        document.addEventListener('touchcancel', on_touch_end, { passive: true, capture: true });
        document.addEventListener('pointerup', on_touch_end, { passive: true, capture: true });

        record = manager.create({
            title: log_tr('Logs'),
            icon: 'logs',
            className: 'fm-logs-window',
            content: panel,
            width: 880,
            height: 560,
            minWidth: 340,
            minHeight: 260,
            onClose: function() {
                closed = true;
                stop_edge_scroll();
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
                window.removeEventListener('resize', sync_jump_button);
                document.removeEventListener('visibilitychange', on_visibility);
                document.removeEventListener('selectionchange', on_selection_change);
                document.removeEventListener('touchmove', on_touch_move, { capture: true });
                document.removeEventListener('touchend', on_touch_end, { capture: true });
                document.removeEventListener('touchcancel', on_touch_end, { capture: true });
                document.removeEventListener('pointerup', on_touch_end, { capture: true });
                HF.logs_record = null;
            }
        });
        HF.logs_record = record;
        paint_level_list();

        header = record.element.querySelector('.fm-window-titlebar');
        title_node = header && header.querySelector('.fm-window-title');
        var controls = header && header.querySelector('.fm-window-controls');

        search_button = HF.Util.createElement('button', 'fm-window-title-search');
        search_button.type = 'button';
        search_button.title = log_tr('Search');
        search_button.setAttribute('aria-label', log_tr('Search'));
        search_button.addEventListener('click', function(event) {
            event.preventDefault();
            event.stopPropagation();
            var opening = !search_button.classList.contains('is-open');
            search_button.classList.toggle('is-open', opening);
            search_shell.classList.toggle('show', opening);
            if (opening) {
                setTimeout(function() { search.focus(); search.select(); }, 0);
            } else {
                close_search();
            }
        });
        if (header) header.insertBefore(search_button, controls || null);

        if (controls) {
            jump_button = manager.add_control(controls, 'logs-jump', '↑', log_tr('Scroll to top'), function() {
                scroll_view_to(jump_to_top ? 0 : view.scrollHeight);
            });
            jump_glyph = jump_button.querySelector('.fm-window-control-symbol');
            if (record.minimize_button) controls.insertBefore(jump_button, record.minimize_button);

            clear_button = manager.add_control(controls, 'logs-clear', '', log_tr('Clear logs'), request_clear_logs);
            var clear_glyph = clear_button.querySelector('.fm-window-control-symbol');
            if (clear_glyph) {
                clear_glyph.classList.add('fm-menu-image');
                clear_glyph.style.setProperty('--fm-icon', 'url("' + HF.icon_url('delete') + '")');
            }
            if (record.minimize_button) controls.insertBefore(clear_button, record.minimize_button);
        }
        if (HF.wm_add_list_button) {
            HF.wm_add_list_button(record, list_ui.panel, log_tr('Log levels'));
        }

        update_meta();
        poll();
    };

    HF.SystemWindows = {
        open_modal: HF.open_modal,
        close_modal: HF.close_modal,
        open_properties: HF.open_properties,
        open_settings: HF.open_settings_dialog,
        open_terminal: HF.open_terminal,
        open_logs: HF.open_logs_window
    };
})(window.HarborFile = window.HarborFile || {});
