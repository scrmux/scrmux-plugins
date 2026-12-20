import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('bundles the worker with integrity and manages its Blob URL', async () => {
    const bundle = await readFile(new URL('../dist/plugins/agent-js-runner/index.js', import.meta.url), 'utf8');
    const workerSource = await readFile(new URL('../plugins/agent-js-runner/worker.js', import.meta.url), 'utf8');
    const registry = JSON.parse(await readFile(new URL('../dist/registry.json', import.meta.url), 'utf8'));
    const entry = registry.plugins.find((plugin) => plugin.id === 'scrmux.agent.js-runner');
    assert.equal(entry.integrity, `sha384-${createHash('sha384').update(bundle).digest('base64')}`);

    const sdk = `export const definePlugin = (definition) => definition;
        export const registerAgentTool = (ctx, tool, execute) => { ctx.execute = execute; };`;
    const sdkUrl = `data:text/javascript,${encodeURIComponent(sdk)}`;
    const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundle.replace('"@scrmux/sdk"', JSON.stringify(sdkUrl))).toString('base64')}`;
    const { default: plugin } = await import(moduleUrl);

    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const originalWorker = globalThis.Worker;
    const blobs = [];
    const revoked = [];
    const workers = [];
    URL.createObjectURL = (blob) => {
        blobs.push(blob);
        return `blob:test/${blobs.length}`;
    };
    URL.revokeObjectURL = (url) => revoked.push(url);
    globalThis.Worker = class {
        constructor(url) {
            this.url = url;
            workers.push(this);
        }
        postMessage() {
            queueMicrotask(() => this.onmessage({ data: { ok: true, hasResult: true, result: '42' } }));
        }
        terminate() {
            this.terminated = true;
        }
    };

    try {
        const ctx = {
            onCleanup(callback) { this.cleanup = callback; },
            storage: { get: (_key, fallback) => fallback },
        };
        plugin.setup(ctx);
        assert.equal(blobs.length, 0);

        const controller = new AbortController();
        controller.abort();
        await assert.rejects(ctx.execute({ code: 'return 42' }, { signal: controller.signal }), { name: 'AbortError' });
        assert.equal(blobs.length, 0);

        for (let i = 0; i < 2; i++) {
            const result = await ctx.execute({ code: 'return 42' }, {});
            assert.deepEqual(result, { content: '[Return]\n42', isError: false });
        }
        assert.equal(blobs.length, 1);
        assert.equal(blobs[0].type, 'application/javascript');
        assert.equal(await blobs[0].text(), workerSource);
        assert.deepEqual(workers.map((worker) => worker.url), ['blob:test/1', 'blob:test/1']);
        assert.ok(workers.every((worker) => worker.terminated));

        ctx.cleanup();
        assert.deepEqual(revoked, ['blob:test/1']);
    } finally {
        URL.createObjectURL = originalCreate;
        URL.revokeObjectURL = originalRevoke;
        globalThis.Worker = originalWorker;
    }
});
