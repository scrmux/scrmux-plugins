// plugins/snippets/store.js

/**
 * @typedef {'auto' | 'text' | 'clipboard'} SendMode
 * @typedef {'text' | 'clipboard'} HistoryChannel
 * @typedef {'in' | 'out'} HistoryDirection
 *
 * @typedef {Object} SnippetItem
 * @property {string} id
 * @property {string} title
 * @property {string} content
 * @property {string} tag
 * @property {SendMode} mode
 * @property {boolean} appendEnter
 * @property {boolean} sensitive
 * @property {boolean} pinned
 * @property {number} updatedAt
 *
 * @typedef {Object} HistoryItem
 * @property {string} id
 * @property {string} content
 * @property {HistoryChannel} channel
 * @property {HistoryDirection} direction
 * @property {boolean} sensitive
 * @property {number} ts
 *
 * @typedef {Object} StoreSettings
 * @property {SendMode} defaultSendMode
 * @property {boolean} recordHistory
 * @property {boolean} recordSensitiveHistory
 * @property {number} maxHistory
 */

/**
 * @param {any} raw
 * @param {SendMode} [fallback]
 * @returns {SendMode}
 */
export function parseSendMode(raw, fallback = 'auto') {
    if (raw === 'auto' || raw === 'text' || raw === 'clipboard') {
        return raw;
    }
    return fallback;
}

function createId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * @param {string} content
 * @returns {string}
 */
function deriveTitle(content) {
    const firstLine = content.replace(/\r?\n/g, ' ').trim();
    return firstLine.length > 26 ? `${firstLine.slice(0, 26)}…` : firstLine || 'Snippet';
}

/**
 * @param {any} raw
 * @param {SendMode} defaultMode
 * @returns {SnippetItem | null}
 */
function normalizeSnippet(raw, defaultMode = 'auto') {
    if (!raw || typeof raw !== 'object') return null;
    if (typeof raw.content !== 'string' || raw.content.length === 0) return null;
    const content = raw.content;
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : deriveTitle(content);
    return {
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : createId(),
        title,
        content,
        tag: typeof raw.tag === 'string' ? raw.tag.trim() : '',
        mode: parseSendMode(raw.mode, defaultMode),
        appendEnter: Boolean(raw.appendEnter),
        sensitive: Boolean(raw.sensitive),
        pinned: Boolean(raw.pinned),
        updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now(),
    };
}

/**
 * @param {any} raw
 * @returns {HistoryItem | null}
 */
function normalizeHistory(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (typeof raw.content !== 'string' || raw.content.length === 0) return null;
    /** @type {HistoryChannel} */
    const channel = raw.channel === 'clipboard' ? 'clipboard' : 'text';
    /** @type {HistoryDirection} */
    const direction = raw.direction === 'in' ? 'in' : 'out';
    return {
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : createId(),
        content: raw.content,
        channel,
        direction,
        sensitive: Boolean(raw.sensitive),
        ts: Number.isFinite(Number(raw.ts)) ? Number(raw.ts) : Date.now(),
    };
}

/**
 * 片段与历史记录持久化仓库（基于 ctx.storage）
 */
export class SnippetsStore {
    /**
     * @param {any} storage
     */
    constructor(storage) {
        this.storage = storage;
        /** @type {StoreSettings} */
        this.settings = {
            defaultSendMode: 'auto',
            recordHistory: true,
            recordSensitiveHistory: false,
            maxHistory: 50,
        };
        /** @type {SnippetItem[]} */
        this.snippets = [];
        /** @type {HistoryItem[]} */
        this.history = [];
        this.suppressSelfEvent = false;
        /** @type {Set<() => void>} */
        this.listeners = new Set();

        this.reload();
    }

    reload() {
        const defaultMode = parseSendMode(this.storage.get('defaultSendMode', 'auto'));
        const rawMax = Number(this.storage.get('maxHistory', 50));
        this.settings = {
            defaultSendMode: defaultMode,
            recordHistory: Boolean(this.storage.get('recordHistory', true)),
            recordSensitiveHistory: Boolean(this.storage.get('recordSensitiveHistory', false)),
            maxHistory: Number.isFinite(rawMax) ? Math.min(200, Math.max(0, Math.round(rawMax))) : 50,
        };

        const rawSnippets = this.storage.get('snippets', []);
        this.snippets = Array.isArray(rawSnippets)
            ? rawSnippets.map((item) => normalizeSnippet(item, defaultMode)).filter((v) => v !== null)
            : [];

        const rawHistory = this.storage.get('history', []);
        this.history = Array.isArray(rawHistory)
            ? rawHistory.map((item) => normalizeHistory(item)).filter((v) => v !== null)
            : [];
        if (this.history.length > this.settings.maxHistory) {
            this.history = this.history.slice(0, this.settings.maxHistory);
        }

        this.#emit();
    }

    /**
     * @returns {SnippetItem[]}
     */
    getSnippets() {
        return [...this.snippets].sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            return b.updatedAt - a.updatedAt;
        });
    }

    /**
     * @returns {HistoryItem[]}
     */
    getHistory() {
        return [...this.history];
    }

    /**
     * @param {Partial<SnippetItem> & { content: string }} input
     * @returns {SnippetItem}
     */
    saveSnippet(input) {
        const existingIdx = input.id ? this.snippets.findIndex((s) => s.id === input.id) : -1;
        const normalized = normalizeSnippet(
            {
                ...input,
                id: existingIdx !== -1 ? this.snippets[existingIdx].id : input.id,
                updatedAt: Date.now(),
            },
            this.settings.defaultSendMode
        );
        if (!normalized) {
            throw new Error('Snippet content cannot be empty.');
        }

        if (existingIdx !== -1) {
            this.snippets[existingIdx] = normalized;
        } else {
            this.snippets.unshift(normalized);
        }

        this.#persistSnippets();
        this.#emit();
        return normalized;
    }

    /**
     * @param {string} id
     */
    togglePin(id) {
        const item = this.snippets.find((s) => s.id === id);
        if (!item) return;
        item.pinned = !item.pinned;
        item.updatedAt = Date.now();
        this.#persistSnippets();
        this.#emit();
    }

    /**
     * @param {string} id
     */
    deleteSnippet(id) {
        const next = this.snippets.filter((s) => s.id !== id);
        if (next.length === this.snippets.length) return;
        this.snippets = next;
        this.#persistSnippets();
        this.#emit();
    }

    /**
     * @param {{ content: string, channel: HistoryChannel, direction: HistoryDirection, sensitive?: boolean }} entry
     */
    recordHistory(entry) {
        if (!this.settings.recordHistory || this.settings.maxHistory <= 0) return;
        if (!entry || typeof entry.content !== 'string' || entry.content.length === 0) return;

        const incomingSensitive = Boolean(entry.sensitive);
        if (incomingSensitive && !this.settings.recordSensitiveHistory) {
            return;
        }

        const existing = this.history.find(
            (h) => h.content === entry.content && h.direction === entry.direction
        );
        const preservedSensitive = Boolean(existing?.sensitive || incomingSensitive);

        this.history = this.history.filter(
            (h) => !(h.content === entry.content && h.direction === entry.direction)
        );
        this.history.unshift({
            id: createId(),
            content: entry.content,
            channel: entry.channel,
            direction: entry.direction,
            sensitive: preservedSensitive,
            ts: Date.now(),
        });

        if (this.history.length > this.settings.maxHistory) {
            this.history = this.history.slice(0, this.settings.maxHistory);
        }

        this.#persistHistory();
        this.#emit();
    }

    /**
     * @param {string} id
     */
    deleteHistory(id) {
        const next = this.history.filter((h) => h.id !== id);
        if (next.length === this.history.length) return;
        this.history = next;
        this.#persistHistory();
        this.#emit();
    }

    clearHistory() {
        if (this.history.length === 0) return;
        this.history = [];
        this.#persistHistory();
        this.#emit();
    }

    /**
     * 导出片段为格式化 JSON 字符串
     * @returns {string}
     */
    exportJson() {
        return JSON.stringify(
            {
                version: 1,
                exportedAt: new Date().toISOString(),
                snippets: this.getSnippets(),
            },
            null,
            2
        );
    }

    /**
     * 从 JSON 导入片段（按 title + content 去重合并）
     * @param {string} rawJson
     * @returns {number} 实际新增条数
     */
    importJson(rawJson) {
        const parsed = JSON.parse(rawJson);
        const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.snippets) ? parsed.snippets : null);
        if (!list) {
            throw new Error('Expected a JSON array or { snippets: [] }.');
        }

        const existingKeys = new Set(this.snippets.map((s) => `${s.title}\0${s.content}`));
        let added = 0;

        for (const item of list) {
            const normalized = normalizeSnippet({ ...item, id: createId() }, this.settings.defaultSendMode);
            if (!normalized) continue;
            const key = `${normalized.title}\0${normalized.content}`;
            if (existingKeys.has(key)) continue;
            existingKeys.add(key);
            this.snippets.push(normalized);
            added += 1;
        }

        if (added > 0) {
            this.#persistSnippets();
            this.#emit();
        }
        return added;
    }

    /**
     * @param {() => void} listener
     * @returns {() => void}
     */
    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    #persistSnippets() {
        this.suppressSelfEvent = true;
        try {
            this.storage.set('snippets', this.snippets);
        } finally {
            this.suppressSelfEvent = false;
        }
    }

    #persistHistory() {
        this.suppressSelfEvent = true;
        try {
            this.storage.set('history', this.history);
        } finally {
            this.suppressSelfEvent = false;
        }
    }

    #emit() {
        for (const fn of Array.from(this.listeners)) {
            try {
                fn();
            } catch (err) {
                console.error('[snippets] Store listener error:', err);
            }
        }
    }
}