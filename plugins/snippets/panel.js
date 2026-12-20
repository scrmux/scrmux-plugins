// plugins/snippets/panel.js
import { parseSendMode } from './store.js';

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

/**
 * @param {string} content
 * @param {boolean} masked
 * @returns {string}
 */
function formatPreview(content, masked) {
    if (masked) return '••••••••••••';
    const compact = content.replace(/\r?\n/g, ' ↵ ');
    return compact.length > 90 ? `${compact.slice(0, 90)}…` : compact;
}

/**
 * @param {number} ts
 * @returns {string}
 */
function formatShortTime(ts) {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 悬浮快捷片段与剪贴板历史面板
 */
export class SnippetsPanel {
    /**
     * @param {{
     *   overlay: HTMLElement,
     *   signal: AbortSignal,
     *   t: import('./i18n.js').TranslateFn,
     *   store: import('./store.js').SnippetsStore,
     *   onSend: (payload: { content: string, mode: import('./store.js').SendMode, appendEnter: boolean, sensitive: boolean }) => void,
     *   onPullClipboard: () => void,
     *   onExport: () => void,
     *   onImportFile: (file: File) => void,
     *   canUseClipboard: () => boolean,
     *   onEmptyWarn: () => void,
     *   onSavedToast: () => void,
     * }} deps
     */
    constructor(deps) {
        this.overlay = deps.overlay;
        this.signal = deps.signal;
        this.t = deps.t;
        this.store = deps.store;
        this.onSend = deps.onSend;
        this.onPullClipboard = deps.onPullClipboard;
        this.onExport = deps.onExport;
        this.onImportFile = deps.onImportFile;
        this.canUseClipboard = deps.canUseClipboard;
        this.onEmptyWarn = deps.onEmptyWarn;
        this.onSavedToast = deps.onSavedToast;

        this.visible = false;
        /** @type {'snippets' | 'history'} */
        this.activeTab = 'snippets';
        this.searchQuery = '';
        this.selectedIndex = 0;
        /** @type {Set<string>} */
        this.revealedIds = new Set();
        /** @type {string | null} */
        this.editingId = null;
        this.editorOpen = false;
        this.confirmingClear = false;
        /** @type {number | null} */
        this.clearConfirmTimer = null;
        /** @type {Array<{ send: () => void }>} */
        this.visibleEntries = [];

        this.refs = {};
        this.root = this.#buildDOM();
        this.syncStaticLabels();
        this.overlay.appendChild(this.root);

        this.signal.addEventListener('abort', () => this.#resetClearConfirm(), { once: true });
    }

    #buildDOM() {
        const panel = el('div', 'scrmux-sn-panel');
        panel.hidden = true;

        // 阻止面板内交互穿透至远端输入层
        for (const evt of ['pointerdown', 'touchstart', 'wheel', 'keydown', 'keyup']) {
            panel.addEventListener(evt, (e) => e.stopPropagation(), { signal: this.signal });
        }

        document.addEventListener(
            'pointerdown',
            (e) => {
                if (!this.visible) return;
                if (e.target instanceof Node && panel.contains(e.target)) return;
                if (e.target instanceof Element && e.target.closest('#snippetsBtn')) return;
                this.hide();
            },
            { signal: this.signal }
        );

        document.addEventListener(
            'keydown',
            (e) => {
                if (!this.visible || e.key !== 'Escape') return;
                e.stopPropagation();
                if (this.editorOpen) {
                    this.closeEditor();
                } else {
                    this.hide();
                }
            },
            { capture: true, signal: this.signal }
        );

        // --- Header ---
        const header = el('div', 'scrmux-sn-header');
        const titleEl = el('span', 'scrmux-sn-title');
        const closeBtn = el('button', 'scrmux-sn-close', '✕');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', () => this.hide(), { signal: this.signal });
        header.append(titleEl, closeBtn);

        // --- 即时输入条 ---
        const quickBox = el('div', 'scrmux-sn-quick');
        const quickInput = document.createElement('textarea');
        quickInput.className = 'scrmux-sn-quick-input';
        quickInput.rows = 2;
        quickInput.addEventListener(
            'keydown',
            (e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                    e.preventDefault();
                    this.#handleQuickSend();
                }
            },
            { signal: this.signal }
        );

        const quickActions = el('div', 'scrmux-sn-quick-actions');
        const quickModeSelect = document.createElement('select');
        quickModeSelect.className = 'scrmux-sn-select-sm';
        for (const val of ['auto', 'text', 'clipboard']) {
            quickModeSelect.add(new Option(val, val));
        }
        quickModeSelect.value = this.store.settings.defaultSendMode;

        const quickEnterLabel = el('label', 'scrmux-sn-inline-check');
        const quickEnterCb = document.createElement('input');
        quickEnterCb.type = 'checkbox';
        const quickEnterText = el('span');
        quickEnterLabel.append(quickEnterCb, quickEnterText);

        const quickSensLabel = el('label', 'scrmux-sn-inline-check');
        const quickSensCb = document.createElement('input');
        quickSensCb.type = 'checkbox';
        const quickSensText = el('span');
        quickSensLabel.append(quickSensCb, quickSensText);

        const quickBtnRow = el('div', 'scrmux-sn-quick-btns');
        const pullBtn = el('button', 'scrmux-sn-btn scrmux-sn-btn--ghost');
        pullBtn.type = 'button';
        pullBtn.addEventListener('click', () => this.onPullClipboard(), { signal: this.signal });

        const saveQuickBtn = el('button', 'scrmux-sn-btn scrmux-sn-btn--ghost');
        saveQuickBtn.type = 'button';
        saveQuickBtn.addEventListener(
            'click',
            () => {
                const content = quickInput.value;
                if (!content.trim()) {
                    this.onEmptyWarn();
                    return;
                }
                this.openEditor({
                    content,
                    mode: parseSendMode(quickModeSelect.value),
                    appendEnter: quickEnterCb.checked,
                    sensitive: quickSensCb.checked,
                });
            },
            { signal: this.signal }
        );

        const sendQuickBtn = el('button', 'scrmux-sn-btn scrmux-sn-btn--primary');
        sendQuickBtn.type = 'button';
        sendQuickBtn.addEventListener('click', () => this.#handleQuickSend(), { signal: this.signal });

        quickBtnRow.append(pullBtn, saveQuickBtn, sendQuickBtn);
        quickActions.append(quickModeSelect, quickEnterLabel, quickSensLabel);
        quickBox.append(quickInput, quickActions, quickBtnRow);

        // --- Tabs ---
        const tabsRow = el('div', 'scrmux-sn-tabs');
        const snippetsTabBtn = el('button', 'scrmux-sn-tab is-active');
        snippetsTabBtn.type = 'button';
        snippetsTabBtn.addEventListener('click', () => this.#switchTab('snippets'), { signal: this.signal });

        const historyTabBtn = el('button', 'scrmux-sn-tab');
        historyTabBtn.type = 'button';
        historyTabBtn.addEventListener('click', () => this.#switchTab('history'), { signal: this.signal });
        tabsRow.append(snippetsTabBtn, historyTabBtn);

        // --- 搜索与工具行 ---
        const filterRow = el('div', 'scrmux-sn-filter-row');
        const searchInput = document.createElement('input');
        searchInput.type = 'search';
        searchInput.className = 'scrmux-sn-search';
        searchInput.addEventListener(
            'input',
            () => {
                this.searchQuery = searchInput.value;
                this.selectedIndex = 0;
                this.renderList();
            },
            { signal: this.signal }
        );
        searchInput.addEventListener(
            'keydown',
            (e) => {
                if (e.isComposing) return;
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (this.visibleEntries.length > 0) {
                        this.selectedIndex = (this.selectedIndex + 1) % this.visibleEntries.length;
                        this.renderList();
                    }
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (this.visibleEntries.length > 0) {
                        this.selectedIndex =
                            (this.selectedIndex - 1 + this.visibleEntries.length) % this.visibleEntries.length;
                        this.renderList();
                    }
                } else if (e.key === 'Enter') {
                    const target = this.visibleEntries[this.selectedIndex];
                    if (target) {
                        e.preventDefault();
                        target.send();
                    }
                }
            },
            { signal: this.signal }
        );

        const newBtn = el('button', 'scrmux-sn-btn scrmux-sn-btn--ghost');
        newBtn.type = 'button';
        newBtn.addEventListener('click', () => this.openEditor(), { signal: this.signal });

        const exportBtn = el('button', 'scrmux-sn-btn scrmux-sn-btn--ghost');
        exportBtn.type = 'button';
        exportBtn.addEventListener('click', () => this.onExport(), { signal: this.signal });

        const importBtn = el('button', 'scrmux-sn-btn scrmux-sn-btn--ghost');
        importBtn.type = 'button';
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'application/json,.json';
        fileInput.hidden = true;
        fileInput.addEventListener(
            'change',
            () => {
                const file = fileInput.files?.[0];
                fileInput.value = '';
                if (file) this.onImportFile(file);
            },
            { signal: this.signal }
        );
        importBtn.addEventListener('click', () => fileInput.click(), { signal: this.signal });

        const clearBtn = el('button', 'scrmux-sn-btn scrmux-sn-btn--danger');
        clearBtn.type = 'button';
        clearBtn.addEventListener(
            'click',
            () => {
                if (!this.confirmingClear) {
                    this.confirmingClear = true;
                    clearBtn.textContent = this.t('btn_clear_confirm');
                    if (this.clearConfirmTimer !== null) clearTimeout(this.clearConfirmTimer);
                    this.clearConfirmTimer = window.setTimeout(() => this.#resetClearConfirm(), 3000);
                    return;
                }
                this.#resetClearConfirm();
                this.store.clearHistory();
            },
            { signal: this.signal }
        );

        filterRow.append(searchInput, newBtn, exportBtn, importBtn, clearBtn, fileInput);

        // --- 列表容器 ---
        const listEl = el('div', 'scrmux-sn-list');

        // --- 内联新建/编辑抽屉 ---
        const editorEl = el('div', 'scrmux-sn-editor');
        editorEl.hidden = true;
        const editorTitleEl = el('div', 'scrmux-sn-editor-title');

        const edTitleLabel = el('label', 'scrmux-sn-field');
        const edTitleText = el('span');
        const edTitleInput = document.createElement('input');
        edTitleInput.type = 'text';
        edTitleLabel.append(edTitleText, edTitleInput);

        const edContentLabel = el('label', 'scrmux-sn-field');
        const edContentText = el('span');
        const edContentInput = document.createElement('textarea');
        edContentInput.rows = 3;
        edContentLabel.append(edContentText, edContentInput);

        const edRow = el('div', 'scrmux-sn-editor-row');
        const edTagLabel = el('label', 'scrmux-sn-field');
        const edTagText = el('span');
        const edTagInput = document.createElement('input');
        edTagInput.type = 'text';
        edTagLabel.append(edTagText, edTagInput);

        const edModeLabel = el('label', 'scrmux-sn-field');
        const edModeText = el('span');
        const edModeSelect = document.createElement('select');
        for (const val of ['auto', 'text', 'clipboard']) {
            edModeSelect.add(new Option(val, val));
        }
        edModeLabel.append(edModeText, edModeSelect);
        edRow.append(edTagLabel, edModeLabel);

        const edChecks = el('div', 'scrmux-sn-editor-checks');
        const edEnterLabel = el('label', 'scrmux-sn-inline-check');
        const edEnterCb = document.createElement('input');
        edEnterCb.type = 'checkbox';
        const edEnterText = el('span');
        edEnterLabel.append(edEnterCb, edEnterText);

        const edSensLabel = el('label', 'scrmux-sn-inline-check');
        const edSensCb = document.createElement('input');
        edSensCb.type = 'checkbox';
        const edSensText = el('span');
        edSensLabel.append(edSensCb, edSensText);

        const edPinLabel = el('label', 'scrmux-sn-inline-check');
        const edPinCb = document.createElement('input');
        edPinCb.type = 'checkbox';
        const edPinText = el('span');
        edPinLabel.append(edPinCb, edPinText);
        edChecks.append(edEnterLabel, edSensLabel, edPinLabel);

        const edFooter = el('div', 'scrmux-sn-editor-footer');
        const edCancelBtn = el('button', 'scrmux-sn-btn scrmux-sn-btn--ghost');
        edCancelBtn.type = 'button';
        edCancelBtn.addEventListener('click', () => this.closeEditor(), { signal: this.signal });

        const edSaveBtn = el('button', 'scrmux-sn-btn scrmux-sn-btn--primary');
        edSaveBtn.type = 'button';
        edSaveBtn.addEventListener(
            'click',
            () => {
                if (!edContentInput.value.trim()) {
                    this.onEmptyWarn();
                    return;
                }
                this.store.saveSnippet({
                    id: this.editingId ?? undefined,
                    title: edTitleInput.value,
                    content: edContentInput.value,
                    tag: edTagInput.value,
                    mode: parseSendMode(edModeSelect.value),
                    appendEnter: edEnterCb.checked,
                    sensitive: edSensCb.checked,
                    pinned: edPinCb.checked,
                });
                this.onSavedToast();
                this.closeEditor();
                this.#switchTab('snippets');
            },
            { signal: this.signal }
        );
        edFooter.append(edCancelBtn, edSaveBtn);

        editorEl.append(editorTitleEl, edTitleLabel, edContentLabel, edRow, edChecks, edFooter);

        panel.append(header, quickBox, tabsRow, filterRow, listEl, editorEl);

        this.refs = {
            titleEl,
            closeBtn,
            quickInput,
            quickModeSelect,
            quickEnterText,
            quickEnterCb,
            quickSensText,
            quickSensCb,
            pullBtn,
            saveQuickBtn,
            sendQuickBtn,
            snippetsTabBtn,
            historyTabBtn,
            searchInput,
            newBtn,
            exportBtn,
            importBtn,
            clearBtn,
            listEl,
            editorEl,
            editorTitleEl,
            edTitleText,
            edTitleInput,
            edContentText,
            edContentInput,
            edTagText,
            edTagInput,
            edModeText,
            edModeSelect,
            edEnterText,
            edEnterCb,
            edSensText,
            edSensCb,
            edPinText,
            edPinCb,
            edCancelBtn,
            edSaveBtn,
        };

        return panel;
    }

    syncStaticLabels() {
        const r = this.refs;
        const t = this.t;
        r.titleEl.textContent = t('title');
        r.closeBtn.setAttribute('aria-label', t('close'));
        r.quickInput.placeholder = t('quick_placeholder');
        r.quickEnterText.textContent = t('flag_enter');
        r.quickSensText.textContent = t('flag_sensitive');
        r.pullBtn.textContent = t('btn_pull_clipboard');
        r.saveQuickBtn.textContent = t('btn_save_snippet');
        r.sendQuickBtn.textContent = t('btn_send');
        r.searchInput.placeholder = t('search_placeholder');
        r.newBtn.textContent = t('btn_new');
        r.exportBtn.textContent = t('btn_export');
        r.importBtn.textContent = t('btn_import');
        if (!this.confirmingClear) {
            r.clearBtn.textContent = t('btn_clear_history');
        }
        r.edTitleText.textContent = t('field_title');
        r.edContentText.textContent = t('field_content');
        r.edTagText.textContent = t('field_tag');
        r.edModeText.textContent = t('field_mode');
        r.edEnterText.textContent = t('field_append_enter');
        r.edSensText.textContent = t('field_sensitive');
        r.edPinText.textContent = t('field_pinned');
        r.edCancelBtn.textContent = t('btn_cancel');
        r.edSaveBtn.textContent = t('btn_save');

        for (const select of [r.quickModeSelect, r.edModeSelect]) {
            for (const opt of Array.from(select.options)) {
                opt.text = t(`mode_${opt.value}`);
            }
        }
    }

    syncCapabilities() {
        const canClip = this.canUseClipboard();
        this.refs.pullBtn.disabled = !canClip;
        this.refs.pullBtn.title = canClip ? '' : this.t('pull_unsupported_title');
    }

    show() {
        this.visible = true;
        this.syncStaticLabels();
        this.syncCapabilities();
        this.render();
        this.root.hidden = false;
        this.refs.searchInput.focus();
    }

    hide() {
        this.visible = false;
        this.revealedIds.clear(); // 关闭面板后自动重新遮盖敏感内容
        this.#resetClearConfirm();
        this.closeEditor();
        this.root.hidden = true;
    }

    toggle() {
        if (this.visible) {
            this.hide();
        } else {
            this.show();
        }
    }

    /**
     * @param {Partial<import('./store.js').SnippetItem>} [initial]
     */
    openEditor(initial = {}) {
        const r = this.refs;
        this.editorOpen = true;
        this.editingId = initial.id ?? null;
        r.editorTitleEl.textContent = this.editingId ? this.t('editor_title_edit') : this.t('editor_title_new');
        r.edTitleInput.value = initial.title ?? '';
        r.edContentInput.value = initial.content ?? '';
        r.edTagInput.value = initial.tag ?? '';
        r.edModeSelect.value = parseSendMode(initial.mode, this.store.settings.defaultSendMode);
        r.edEnterCb.checked = Boolean(initial.appendEnter);
        r.edSensCb.checked = Boolean(initial.sensitive);
        r.edPinCb.checked = Boolean(initial.pinned);
        r.editorEl.hidden = false;
        r.listEl.hidden = true;
        r.edContentInput.focus();
    }

    closeEditor() {
        this.editorOpen = false;
        this.editingId = null;
        this.refs.editorEl.hidden = true;
        this.refs.listEl.hidden = false;
    }

    render() {
        const r = this.refs;
        const snippetsCount = this.store.getSnippets().length;
        const historyCount = this.store.getHistory().length;

        r.snippetsTabBtn.textContent = this.t('tab_snippets', { count: snippetsCount });
        r.historyTabBtn.textContent = this.t('tab_history', { count: historyCount });
        r.snippetsTabBtn.classList.toggle('is-active', this.activeTab === 'snippets');
        r.historyTabBtn.classList.toggle('is-active', this.activeTab === 'history');

        const isSnippets = this.activeTab === 'snippets';
        r.newBtn.hidden = !isSnippets;
        r.exportBtn.hidden = !isSnippets;
        r.importBtn.hidden = !isSnippets;
        r.clearBtn.hidden = isSnippets;

        this.syncCapabilities();
        this.renderList();
    }

    renderList() {
        const r = this.refs;
        const t = this.t;
        const q = this.searchQuery.trim().toLowerCase();
        this.visibleEntries = [];

        if (this.activeTab === 'snippets') {
            const all = this.store.getSnippets();
            const filtered = q
                ? all.filter((s) => `${s.title} ${s.content} ${s.tag}`.toLowerCase().includes(q))
                : all;

            if (filtered.length === 0) {
                r.listEl.replaceChildren(
                    el('div', 'scrmux-sn-empty', all.length === 0 ? t('empty_snippets') : t('empty_search'))
                );
                return;
            }

            if (this.selectedIndex >= filtered.length) {
                this.selectedIndex = 0;
            }

            const frag = document.createDocumentFragment();
            filtered.forEach((item, idx) => {
                const triggerSend = () =>
                    this.onSend({
                        content: item.content,
                        mode: item.mode,
                        appendEnter: item.appendEnter,
                        sensitive: item.sensitive,
                    });
                this.visibleEntries.push({ send: triggerSend });

                const row = el('div', idx === this.selectedIndex ? 'scrmux-sn-item is-selected' : 'scrmux-sn-item');
                const main = el('div', 'scrmux-sn-item-main');
                main.addEventListener('click', triggerSend);

                const head = el('div', 'scrmux-sn-item-head');
                if (item.pinned) head.append(el('span', 'scrmux-sn-badge scrmux-sn-badge--pin', t('badge_pinned')));
                head.append(el('span', 'scrmux-sn-item-title', item.title));
                head.append(el('span', 'scrmux-sn-badge', t(`mode_${item.mode}`)));
                if (item.appendEnter) head.append(el('span', 'scrmux-sn-badge scrmux-sn-badge--enter', '↵'));
                if (item.tag) head.append(el('span', 'scrmux-sn-badge', `#${item.tag}`));

                const isMasked = item.sensitive && !this.revealedIds.has(item.id);
                const preview = el('div', 'scrmux-sn-item-preview', formatPreview(item.content, isMasked));
                main.append(head, preview);

                const ops = el('div', 'scrmux-sn-item-ops');
                if (item.sensitive) {
                    const eyeBtn = el('button', 'scrmux-sn-icon-btn', isMasked ? '👁' : '🙈');
                    eyeBtn.type = 'button';
                    eyeBtn.title = t('action_reveal');
                    eyeBtn.addEventListener('click', () => {
                        if (this.revealedIds.has(item.id)) {
                            this.revealedIds.delete(item.id);
                        } else {
                            this.revealedIds.add(item.id);
                        }
                        this.renderList();
                    });
                    ops.append(eyeBtn);
                }

                const pinBtn = el('button', item.pinned ? 'scrmux-sn-icon-btn is-active' : 'scrmux-sn-icon-btn', '📌');
                pinBtn.type = 'button';
                pinBtn.title = t('action_pin');
                pinBtn.addEventListener('click', () => this.store.togglePin(item.id));

                const editBtn = el('button', 'scrmux-sn-icon-btn', '✎');
                editBtn.type = 'button';
                editBtn.title = t('action_edit');
                editBtn.addEventListener('click', () => this.openEditor(item));

                const delBtn = el('button', 'scrmux-sn-icon-btn scrmux-sn-icon-btn--danger', '✕');
                delBtn.type = 'button';
                delBtn.title = t('action_delete');
                delBtn.addEventListener('click', () => this.store.deleteSnippet(item.id));

                ops.append(pinBtn, editBtn, delBtn);
                row.append(main, ops);
                frag.append(row);
            });
            r.listEl.replaceChildren(frag);
            return;
        }

        // --- History Tab ---
        const all = this.store.getHistory();
        const filtered = q ? all.filter((h) => h.content.toLowerCase().includes(q)) : all;

        if (filtered.length === 0) {
            r.listEl.replaceChildren(
                el('div', 'scrmux-sn-empty', all.length === 0 ? t('empty_history') : t('empty_search'))
            );
            return;
        }

        if (this.selectedIndex >= filtered.length) {
            this.selectedIndex = 0;
        }

        const frag = document.createDocumentFragment();
        filtered.forEach((item, idx) => {
            const triggerSend = () =>
                this.onSend({
                    content: item.content,
                    mode: this.store.settings.defaultSendMode,
                    appendEnter: false,
                    sensitive: item.sensitive,
                });
            this.visibleEntries.push({ send: triggerSend });

            const row = el('div', idx === this.selectedIndex ? 'scrmux-sn-item is-selected' : 'scrmux-sn-item');
            const main = el('div', 'scrmux-sn-item-main');
            main.addEventListener('click', triggerSend);

            const head = el('div', 'scrmux-sn-item-head');
            head.append(
                el(
                    'span',
                    item.direction === 'in' ? 'scrmux-sn-badge scrmux-sn-badge--in' : 'scrmux-sn-badge scrmux-sn-badge--out',
                    item.direction === 'in' ? t('badge_in') : t('badge_out')
                )
            );
            head.append(el('span', 'scrmux-sn-badge', t(`mode_${item.channel}`)));
            head.append(el('span', 'scrmux-sn-item-time', formatShortTime(item.ts)));

            const isMasked = item.sensitive && !this.revealedIds.has(item.id);
            const preview = el('div', 'scrmux-sn-item-preview', formatPreview(item.content, isMasked));
            main.append(head, preview);

            const ops = el('div', 'scrmux-sn-item-ops');
            if (item.sensitive) {
                const eyeBtn = el('button', 'scrmux-sn-icon-btn', isMasked ? '👁' : '🙈');
                eyeBtn.type = 'button';
                eyeBtn.title = t('action_reveal');
                eyeBtn.addEventListener('click', () => {
                    if (this.revealedIds.has(item.id)) {
                        this.revealedIds.delete(item.id);
                    } else {
                        this.revealedIds.add(item.id);
                    }
                    this.renderList();
                });
                ops.append(eyeBtn);
            }

            const saveBtn = el('button', 'scrmux-sn-icon-btn', '★');
            saveBtn.type = 'button';
            saveBtn.title = t('action_to_snippet');
            saveBtn.addEventListener('click', () =>
                this.openEditor({
                    content: item.content,
                    sensitive: item.sensitive,
                    pinned: true,
                })
            );

            const delBtn = el('button', 'scrmux-sn-icon-btn scrmux-sn-icon-btn--danger', '✕');
            delBtn.type = 'button';
            delBtn.title = t('action_delete');
            delBtn.addEventListener('click', () => this.store.deleteHistory(item.id));

            ops.append(saveBtn, delBtn);
            row.append(main, ops);
            frag.append(row);
        });
        r.listEl.replaceChildren(frag);
    }

    #handleQuickSend() {
        const content = this.refs.quickInput.value;
        if (!content) {
            this.onEmptyWarn();
            return;
        }
        this.onSend({
            content,
            mode: parseSendMode(this.refs.quickModeSelect.value),
            appendEnter: this.refs.quickEnterCb.checked,
            sensitive: this.refs.quickSensCb.checked,
        });
        this.refs.quickInput.value = '';
    }

    /**
     * @param {'snippets' | 'history'} tab
     */
    #switchTab(tab) {
        if (this.activeTab === tab) return;
        this.activeTab = tab;
        this.selectedIndex = 0;
        this.#resetClearConfirm();
        this.closeEditor();
        this.render();
    }

    #resetClearConfirm() {
        this.confirmingClear = false;
        if (this.clearConfirmTimer !== null) {
            clearTimeout(this.clearConfirmTimer);
            this.clearConfirmTimer = null;
        }
        if (this.refs.clearBtn) {
            this.refs.clearBtn.textContent = this.t('btn_clear_history');
        }
    }
}