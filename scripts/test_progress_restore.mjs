#!/usr/bin/env node

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appSource = readFileSync(resolve(root, 'assets/js/app.js'), 'utf8');
const evidenceSource = readFileSync(resolve(root, 'assets/js/learning-evidence.js'), 'utf8');
const dialogues = JSON.parse(readFileSync(resolve(root, 'data/dialogues.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(resolve(root, 'data/learning-manifest.json'), 'utf8'));
const scope = 'a'.repeat(64);
const storageKey = 'lunyu_learning_completed_v2:' + scope;

class Element {
    constructor() {
        this.children = [];
        this.dataset = {};
        this.textContent = '';
        const classes = this.classes = new Set();
        this.classList = {
            add: (...values) => values.forEach(value => classes.add(value)),
            remove: (...values) => values.forEach(value => classes.delete(value)),
            contains: value => classes.has(value),
        };
    }
    set className(value) {
        this.classes.clear();
        String(value).split(/\s+/).filter(Boolean).forEach(name => this.classes.add(name));
    }
    attributes = new Map();
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    appendChild(child) { child.parentElement = this; this.children.push(child); }
    remove() { this.parentElement?.removeChild(this); this.parentElement = null; }
    removeChild(child) { this.children = this.children.filter(value => value !== child); }
    contains(child) { return this.children.includes(child); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    querySelectorAll(selector) {
        return this.children.flatMap(child => [
            ...(child.classList.contains(selector.slice(1)) ? [child] : []),
            ...child.querySelectorAll(selector),
        ]);
    }
    set innerHTML(_value) { this.children = []; }
}

function fixture({ saved = [], items = [], authenticated = true, storageReadFails = false, storageWriteFails = false, apiFails = false } = {}) {
    const menu = new Element();
    const storage = new Map([[storageKey, JSON.stringify(saved)]]);
    const calls = { api: 0, network: 0, mutation: 0, paths: [] };
    const noMutation = async () => { calls.mutation++; throw new Error('unexpected mutation'); };
    const context = vm.createContext({
        document: {
            addEventListener() {},
            createElement: () => new Element(),
            querySelectorAll: selector => menu.querySelectorAll(selector),
        },
        window: {
            innerWidth: 1000,
            BdfzIdentity: {
                getSession: async () => ({ authenticated, user: authenticated ? { fixture: true } : null }),
                syncProgress: noMutation,
                recordEvent: noMutation,
                api: async path => {
                    assert.equal(path, '/api/learning-operations?context=1');
                    return authenticated ? { scope, schemaVersion: 'bdfz-learning-operation-v1' } : null;
                },
            },
        },
        localStorage: {
            getItem: key => {
                if (storageReadFails) throw new Error('fixture storage read unavailable');
                return storage.get(key) || null;
            },
            setItem: (key, value) => {
                if (storageWriteFails) throw new Error('fixture storage write unavailable');
                storage.set(key, value);
            },
        },
        console: { log() {}, warn() {}, error() {}, debug() {} },
        fetch: async (path, options) => {
            if (path !== '/api/learning/progress' || options.method || options.headers['X-KZ-Scope'] !== scope) {
                calls.network++;
                throw new Error('unexpected request');
            }
            calls.api++;
            calls.paths.push(path);
            if (apiFails) throw new Error('fixture API unavailable');
            return Response.json({ items });
        },
        dialogues, manifest, menu,
    });
    vm.runInContext(evidenceSource, context);
    vm.runInContext(appSource, context);
    const run = code => vm.runInContext(code, context);
    run('reader = { scope: "a".repeat(64) }; allChapters = dialogues; learningManifest = manifest; chapterMenuEl = menu; groupChapters(); renderChapterMenu();');
    return {
        context, storage, calls, run,
        hydrate: () => run('hydrateReadProgressFromIdentity()'),
        readIds: () => Array.from(run('getReadProgress()')),
        links: () => menu.querySelectorAll('.sub-chapter-link'),
        open: major => {
            context.major = major;
            context.container = menu.children[major - 1];
            run("toggleSubChapterMenu(major, container, container.querySelector('.major-chapter-btn'))");
            return menu.querySelectorAll('.sub-chapter-link');
        },
        readOnly: () => {
            assert.equal(calls.network, 0);
            assert.equal(calls.mutation, 0);
        },
    };
}

// Current User Center listProgress exposes meta_json as meta, not a top-level
// progressPercent. normalizeProgressMutation stores the normalized number there.
function serverRow(id = 540) {
    const item = manifest.items.find(value => value.chapterId === String(id));
    return {
        siteKey: 'kz', itemKey: item.resourceKey, itemType: 'chapter',
        state: 'completed', score: 100,
        meta: {
            evidenceSchema: 'kz-learning-evidence-v1',
            manifestVersion: manifest.manifestVersion,
            resourceKeySha256: manifest.resourceKeySha256,
            resourceKey: item.resourceKey,
            completionKind: 'annotation_revealed', result: 'completed',
            chapterId: item.chapterId, major: item.major, minor: item.minor,
            progressPercent: 100,
        },
    };
}

test('late and reopened book20 menus restore authenticated chapter540 without a new completion', async () => {
    const f = fixture({ items: [serverRow()] });
    assert.equal(f.links().length, 0);
    await f.hydrate();
    assert.deepEqual(f.readIds(), ['540']);
    assert.deepEqual(f.calls.paths, ['/api/learning/progress']);
    const check = () => assert.equal(f.links().find(link => link.dataset.chapterId === '540').classList.contains('read'), true);
    f.open(20); check();
    f.open(20);
    assert.equal(f.links().length, 0);
    f.open(20); check();
    f.readOnly();
});

test('all541 original progress IDs project to the correct512 display identities without rewriting history', () => {
    const f = fixture();
    // Keep all books mounted to exercise identical and substring labels together.
    for (let major = 1; major <= 20; major++) {
        f.context.major = major;
        f.context.container = f.context.menu.children[major - 1];
        f.run('renderSubChapterMenu(major, container)');
    }
    const links = f.links();
    assert.equal(links.length, 512);
    assert.equal(new Set(links.map(link => link.dataset.chapterId)).size, 512);
    for (const chapter of dialogues) {
        const id = String(chapter.id);
        f.storage.set(storageKey, JSON.stringify([id]));
        f.run('updateChapterMenuReadStatus()');
        assert.deepEqual(links.filter(link => link.classList.contains('read')).map(link => link.dataset.chapterId), [String(chapter.displayAliasOf ?? chapter.id)]);
        assert.deepEqual(f.readIds(), [id]);
        assert.deepEqual(JSON.parse(f.storage.get(storageKey)), [id]);
    }
    f.readOnly();
});

test('265 and268 share one display marker while their raw progress and explicit IDs remain distinct', () => {
    const f = fixture({ saved: ['265'] });
    f.run("inProgressChapterCache = ['268']");
    f.open(10);
    const first = f.links().find(link => link.dataset.chapterId === '265');
    assert.equal(f.links().some(link => link.dataset.chapterId === '268'), false);
    assert.equal(first.classList.contains('read'), true);
    assert.equal(first.classList.contains('reading'), false);
    f.storage.set(storageKey, '[]');
    f.run('updateChapterMenuReadStatus()');
    assert.equal(first.classList.contains('reading'), true);
    f.storage.set(storageKey, JSON.stringify(['268']));
    f.run('updateChapterMenuReadStatus()');
    assert.equal(first.classList.contains('read'), true);
    assert.equal(first.classList.contains('reading'), false);
    assert.deepEqual(f.readIds(), ['268']);
    f.context.clicked = [];
    f.run('displayChapter = id => clicked.push(id)');
    first.onclick({ preventDefault() {} });
    assert.deepEqual(Array.from(f.context.clicked), [265]);
    // Rendering text is not authority, including misleading or missing labels.
    first.textContent = '20.2';
    f.run('updateChapterMenuReadStatus()');
    assert.equal(first.classList.contains('read'), true);
    delete first.dataset.chapterId;
    first.textContent = '10.25';
    f.run('updateChapterMenuReadStatus()');
    assert.equal(first.classList.contains('read'), false);
    f.readOnly();
});

test('restoring a verified alias receipt keeps only the legacy ID and never submits canonical credit', async () => {
    const f = fixture({ items: [serverRow(268)] });
    await f.hydrate();
    assert.deepEqual(f.readIds(), ['268']);
    assert.equal(f.storage.get(storageKey), '["268"]');
    f.open(10);
    const read = f.links().filter(link => link.classList.contains('read'));
    assert.deepEqual(read.map(link => link.dataset.chapterId), ['265']);
    assert.deepEqual(f.calls.paths, ['/api/learning/progress']);
    assert.equal(f.calls.api, 1);
    f.readOnly();
});

test('normalized meta percentage is authoritative with legacy top-level fallback', async () => {
    const variants = [
        [row => row, true],
        [row => { delete row.meta.progressPercent; row.progressPercent = 100; return row; }, true],
        [row => { row.progressPercent = 20; return row; }, true],
        [row => { row.meta.progressPercent = 20; row.progressPercent = 100; return row; }, false],
    ];
    for (const [alter, accepted] of variants) {
        const f = fixture({ items: [alter(serverRow())] });
        await f.hydrate();
        assert.deepEqual(f.readIds(), accepted ? ['540'] : []);
        f.readOnly();
    }
});

test('invalid identity/evidence and nonnumeric or incomplete percentages cannot create completion', async () => {
    const invalid = [
        row => ({ ...row, siteKey: 'other' }),
        row => ({ ...row, itemType: 'discussion' }),
        row => ({ ...row, itemKey: 'chapter-9999' }),
        row => ({ ...row, state: 'in_progress' }),
        row => ({ ...row, meta: null }),
        row => ({ ...row, meta: [] }),
        ...['evidenceSchema', 'manifestVersion', 'resourceKeySha256', 'resourceKey', 'completionKind', 'result'].map(field => row => ({ ...row, meta: { ...row.meta, [field]: 'invalid' } })),
        ...[undefined, '100', [100], Infinity, NaN, 101, 99, 0].map(progressPercent => row => ({ ...row, meta: { ...row.meta, progressPercent } })),
    ];
    for (const alter of invalid) {
        const f = fixture({ saved: ['7'], items: [alter(serverRow())] });
        await f.hydrate();
        assert.deepEqual(f.readIds(), ['7']);
        assert.deepEqual(JSON.parse(f.storage.get(storageKey)), ['7']);
        f.readOnly();
    }
});

test('one rejected row does not suppress a separate valid receipt and local saved IDs', async () => {
    const invalid = serverRow(265);
    invalid.meta.manifestVersion = 'old-manifest';
    const f = fixture({ saved: [7, '7', '268'], items: [null, invalid, serverRow()] });
    await f.hydrate();
    assert.deepEqual(f.readIds(), ['7', '268', '540']);
    f.readOnly();
});

test('storage write failure keeps raw local IDs and verified remote markers available in memory', async () => {
    const f = fixture({ saved: ['7'], items: [serverRow()], storageWriteFails: true });
    await f.hydrate();
    assert.deepEqual(JSON.parse(f.storage.get(storageKey)), ['7']);
    assert.deepEqual(f.readIds(), ['7', '540']);
    f.open(20);
    assert.equal(f.links().find(link => link.dataset.chapterId === '540').classList.contains('read'), true);
    f.readOnly();
});

test('unavailable storage reads retain only validated server completion in the page cache', async () => {
    const f = fixture({ items: [serverRow()], storageReadFails: true, storageWriteFails: true });
    await f.hydrate();
    assert.deepEqual(f.readIds(), ['540']);
    f.open(20);
    assert.equal(f.links().find(link => link.dataset.chapterId === '540').classList.contains('read'), true);
    f.readOnly();
});

test('anonymous, empty and failed progress reads preserve local history without a write RPC', async () => {
    for (const options of [{ authenticated: false }, { items: [] }, { apiFails: true }]) {
        const f = fixture({ saved: ['268'], ...options });
        await f.hydrate();
        const visible = options.authenticated !== false;
        assert.deepEqual(f.readIds(), visible ? ['268'] : []);
        assert.equal(f.storage.get(storageKey), '["268"]');
        f.open(10);
        assert.equal(f.links().find(link => link.dataset.chapterId === '265').classList.contains('read'), visible);
        if (options.authenticated === false) assert.equal(f.calls.api, 0);
        f.readOnly();
    }
});

test('unowned history stays byte-for-byte intact and a late progress reply cannot enter the next reader', async () => {
    const f = fixture({ saved: ['7'] });
    const legacy = 'lunyu_learning_completed_v1';
    f.storage.set(legacy, '[ 268 ]');
    let unblock;
    const delayed = new Promise(resolve => { unblock = resolve; });
    let started;
    const arrived = new Promise(resolve => { started = resolve; });
    f.context.fetch = async () => { started(); return delayed; };
    const earlier = f.hydrate();
    await arrived;
    f.context.window.BdfzIdentity.api = async () => ({ scope: 'b'.repeat(64), schemaVersion: 'bdfz-learning-operation-v1' });
    f.context.fetch = async () => Response.json({ items: [serverRow(265)] });
    await f.hydrate();
    unblock(Response.json({ items: [serverRow(540)] }));
    await earlier;
    assert.deepEqual(f.readIds(), ['265']);
    assert.equal(f.storage.get(storageKey), '["7"]');
    assert.equal(f.storage.get(legacy), '[ 268 ]');
    f.run('forgetReader()');
    assert.deepEqual(f.readIds(), []);
    assert.equal(f.context.document.title, 'AI論語');
    f.readOnly();
});

test('a refocus while UC is still revoking cannot restore cached progress, including with a late reply', async () => {
    const f = fixture({ saved: ['7'], items: [serverRow()] });
    let release, started;
    const arrived = new Promise(resolve => { started = resolve; });
    const delayed = new Promise(resolve => { release = resolve; });
    f.context.fetch = async () => { started(); return delayed; };
    const first = f.hydrate();
    await arrived;
    assert.deepEqual(f.readIds(), []);
    f.run("holdReading('pending-logout')");
    await f.hydrate();
    release(Response.json({ items: [serverRow()] }));
    await first;
    assert.deepEqual(f.readIds(), []);
    assert.equal(f.run('signoutPending()'), 'pending-logout');
    f.context.window.BdfzIdentity.api = async () => null;
    f.context.window.BdfzIdentity.getSession = async () => ({ authenticated: false });
    await f.hydrate();
    assert.equal(f.run('signoutPending()'), '');
    assert.deepEqual(f.readIds(), []);
    f.readOnly();
});

test('a missing or stale snapshot holds even the local cache until guest or a verified new family', async () => {
    const f = fixture({ saved: ['7'] });
    const id = 'current', label = 'c'.repeat(64);
    const proof = value => { f.context.document.cookie = '__Host-kz-reading-proof=' + value; };
    f.run("holdReading('current')");
    await f.hydrate();
    proof('earlier.' + label);
    await f.hydrate();
    assert.equal(f.calls.api, 0);
    assert.deepEqual(f.readIds(), []);
    assert.equal(f.run('signoutPending()'), id);
    proof(id + '.' + label);
    const respond = session => {
        f.context.fetch = async (_, { headers }) => {
            assert.equal(headers['X-KZ-Signout'], label);
            return Response.json({ items: [], session });
        };
    };
    respond(label);
    await f.hydrate();
    assert.deepEqual(f.readIds(), []);
    respond('d'.repeat(64));
    await f.hydrate();
    assert.deepEqual(f.readIds(), ['7']);
    assert.equal(f.run('signoutPending()'), '');
    f.readOnly();
});


test('chapter buttons reflect the active menu when opening, switching or closing', () => {
    const f = fixture();
    const expanded = n => f.run(`menu.children[${n - 1}].querySelector('.major-chapter-btn').getAttribute('aria-expanded')`);
    assert.equal(expanded(1), 'false');
    f.open(1);
    assert.equal(expanded(1), 'true');
    f.open(2);
    assert.equal(expanded(1), 'false');
    assert.equal(expanded(2), 'true');
    f.open(2);
    assert.equal(expanded(2), 'false');
    assert.equal(f.links().length, 0);
    f.readOnly();
});
