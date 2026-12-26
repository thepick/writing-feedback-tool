// Exercise historical apps from Git. A shallow checkout must fetch
// the pinned revisions first (see release.yml). No live Drive writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('./support/previous-workspace');
const localRoute = require('./support/local-app-route');
const root = process.env.WFT_TEST_ROOT || path.resolve(__dirname, '..');
const legacy = 'f19401e7ca95952375af595a5e6c354e4d6ba202';
const previous = '647d87b04d9fe980e8cdb2461d80f29043010a48';
const preArchive = '607c1859f612b052ce0695483956c891815a64cb';
let origin = 'http://127.0.0.1:8765/', production;
const cases = [], errors = [], assets = new Map();
const draftKey = 'wft_writing_draft_v1:Anya';
const draft = { version: 1, generation: 'original', revision: 'rev', recovery: null,
    current: { text: 'My unfinished essay', genre: '__auto__', source: null } };
const base = { wft_students: ['Anya', 'Bill'], wft_settings: { students: ['Anya', 'Bill'] },
    wft_selectedStudent: 'Anya' };
async function loadHistoricalApp(revision) {
    const archive = execFileSync('git', ['archive', '--format=zip', revision, 'index.html', 'js', 'google-drive-migration.js'],
        { cwd: root, maxBuffer: 8e6 });
    const zip = await require('jszip').loadAsync(archive);
    for (const file of Object.values(zip.files)) {
        if (!file.dir) assets.set(revision + '/' + file.name, await file.async('nodebuffer'));
    }
}
function historicalRoute(route, revision) {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(origin).origin) return route.abort();
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (file !== 'index.html' && !/^(js\/app\/[\w.-]+|google-drive-migration)\.js$/.test(file)) return route.abort();
    const body = assets.get(revision + '/' + file);
    if (!body) return route.abort();
    return route.fulfill({ contentType: file.endsWith('.js') ? 'application/javascript' : 'text/html', body });
}
async function open(browser, data, historical = false, tabDraft) {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 820 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await ctx.routeWebSocket('**/*', socket => socket.close());
    await ctx.route('**/*', r => {
        if (r.request().method() !== 'GET') return r.abort();
        if (historical) return historicalRoute(r, historical);
        if (!production) return localRoute(r, root);
        const url = r.request().url();
        if (!production.assets.has(url)) return r.abort();
        return r.fulfill({ body: production.assets.get(url),
            contentType: url === origin ? 'text/html; charset=utf-8' : 'application/javascript' });
    });
    await ctx.addInitScript(({ data, origin, tabDraft }) => {
        if (location.href !== origin || sessionStorage.seeded) return;
        sessionStorage.seeded = '1';
        if (tabDraft) sessionStorage.setItem('wft_writing_draft_v1:Mira', JSON.stringify(tabDraft));
        for (const [key, value] of Object.entries(data)) localStorage[key] = typeof value === 'string' ? value : JSON.stringify(value);
    }, { data, origin, tabDraft });
    const p = await ctx.newPage();
    p.setDefaultTimeout(30000);
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(origin);
    await p.waitForFunction(() => window.wftWritingDraft);
    await p.evaluate(() => {
        window.alerts = [];
        alert = text => alerts.push(text);
        wftConfirm = async () => true;
        scheduleWftCloudSync = () => {};
    });
    return p;
}
const snapshot = p => p.evaluate(() => ({ history: getDeletionsData(),
    settings: getLocalSettingsSnapshot(), portfolio: getLocalPortfolioSnapshot() }));
async function reload(p) {
    await p.reload();
    // Production can defer the application scripts until after the load event.
    await p.waitForFunction(() => window.wftWritingDraft);
}
const sync = (p, files, options = {}) => p.evaluate(async ({ files, options }) => {
    const uploads = [];
    const kind = name => name.startsWith('wft-unassigned-') ? name :
        name.includes('portfolio') ? 'portfolio' : name.includes('settings') ? 'settings' : 'history';
    findWftFilesByNamePromise = async (name, fullList, discovered) => {
        if (kind(name) === 'portfolio' && discovered) {
            for (const key of Object.keys(files)) if (key.startsWith('wft-unassigned-')) discovered.add(key);
        }
        if (kind(name) === 'portfolio' && options.duplicate) return [{id:'portfolio'},{id:'duplicate'}];
        return Object.hasOwn(files, kind(name)) ? [{ id: kind(name) }] : [];
    };
    let phase = 'history';
    downloadWftJsonFilePromise = async id => {
        if (id === 'duplicate') return structuredClone(options.duplicate);
        if (phase === options.stop && id === phase) throw Error('Interrupted ' + phase);
        if (options.corruptArchive && id.startsWith('wft-unassigned-')) return { ...files[id], work: [] };
        if (options.peerUpdate && id.startsWith('wft-unassigned-')) {
            files.portfolio[options.peerUpdate].sessions[0].originalText = 'Edited on another device.';
        }
        return structuredClone(files[id]);
    };
    window.editRemote = () => files.portfolio.Anya.sessions[0].originalText = 'Changed on peer';
    uploadWftJsonFilePromise = async (name, data) => {
        uploads.push(kind(name));
        files[kind(name)] = structuredClone(data);
        return kind(name);
    };
    try {
        await syncWftDeletionsIfNeeded('test');
        if (options.historyOnly) return { files, uploads };
        phase = 'settings';
        await syncWftSettingsIfNeeded('test');
        if (options.stopAfterSettings) return { files, uploads };
        phase = 'portfolio';
        await syncWftPortfolioIfNeeded('test');
        if (options.preId) return { files, uploads };
        initializeStudentIdentity();
        if (wftIdentityFailure) throw wftIdentityFailure;
    } catch (e) { return { error: e.message, uploads, files }; }
    return { files, uploads };
}, { files, options });
async function upgrade(browser) {
    const first = await open(browser, base, legacy);
    assert.equal(await first.evaluate(() => typeof wftStudentId), 'undefined');
    const bytes = await first.evaluate(() => {
        saveStudentSession('Anya', { id: 'known', originalText: 'Deleted essay' });
        return { ...localStorage };
    });
    const offline = await open(browser, bytes, legacy);
    const oldPortfolio = await offline.evaluate(() => {
        saveStudentSession('Anya', { id: 'late', createdAt: new Date().toISOString(), originalText: 'Old offline essay' });
        return getLocalPortfolioSnapshot();
    });
    assert.equal(oldPortfolio.Anya.sessions.length, 2);
    await offline.context().close();
    const replacement = await first.evaluate(async () => {
        await removeStudent('Anya');
        if (students.includes('Anya') || addStudent('Anya') !== 'Anya') throw Error('Old class replacement failed');
        return getDeletionsData().restoredStudents['student:anya'].restoredAt;
    });
    await first.waitForFunction(t => Date.now() > Date.parse(t), replacement);
    const next = await first.evaluate(() => {
        saveStudentSession('Anya', { id: 'fresh', createdAt: new Date().toISOString(), originalText: 'New student essay' });
        return { ...localStorage };
    });
    await first.context().close();
    const p = await open(browser, next);
    const files = { settings: JSON.parse(next.wft_settings), history: JSON.parse(next.wft_deletions), portfolio: oldPortfolio };
    assert.equal(files.history.restoredStudents['student:anya'].previousStudentId, undefined);
    const before = await snapshot(p);
    assert.deepEqual(before.portfolio.Anya.sessions.map(s => s.id), ['fresh']);
    const result = await sync(p, files);
    assert.match(result.error || '', /student ID conflict/i);
    assert.ok(!result.uploads.includes('portfolio'));
    assert.deepEqual(result.files.portfolio, oldPortfolio);
    const later = structuredClone(files);
    const late = later.portfolio.Anya.sessions.find(s => s.id === 'late');
    late.createdAt = new Date(Date.parse(replacement) + 60000).toISOString();
    const retry = await sync(p, later);
    assert.match(retry.error || '', /student ID conflict/i);
    assert.ok(!retry.uploads.includes('portfolio'));
    await p.context().close();

    // The deleting device may never have seen any work for the old student.
    // A later timestamp and an empty deletion log still cannot prove ownership.
    const cleanHistory = { ...later.history, deletedSessions: {}, records: [] };
    later.history = cleanHistory;
    later.portfolio.Anya.sessions = [late];
    const isolated = await open(browser, { ...next, wft_deletions: cleanHistory });
    const unknown = await sync(isolated, later);
    assert.match(unknown.error || '', /student ID conflict/i);
    assert.ok(!unknown.uploads.includes('portfolio'));
    await reload(isolated);
    const after = await snapshot(isolated);
    assert.equal(after.portfolio.Anya.studentId, before.portfolio.Anya.studentId);
    assert.deepEqual(after.portfolio.Anya.sessions.map(s => s.originalText), ['New student essay']);
    await isolated.context().close();
}
async function firstRestore(browser) {
    const first = await open(browser, { wft_students: ['Bill'], wft_settings: { students: ['Bill'] } }, legacy);
    const files = await first.evaluate(() => {
        if (addStudent('Anya') !== 'Anya') throw Error('First enrollment failed');
        saveStudentSession('Anya', { id: 'first', createdAt: new Date().toISOString(), originalText: 'My very first essay' });
        return { history: getDeletionsData(), settings: getLocalSettingsSnapshot(), portfolio: getLocalPortfolioSnapshot() };
    });
    await first.context().close();
    const p = await open(browser, {});
    await p.evaluate(() => {
        window.prompts = [];
        wftConfirm = async text => { prompts.push(text); return false; };
    });
    const paused = await sync(p, files);
    assert.match(paused.error || '', /student ID conflict/i);
    assert.ok(!paused.uploads.includes('portfolio'));
    assert.ok(await p.evaluate(() => prompts.some(t => t.includes('My very first essay') && t.includes('Anya'))));
    assert.ok((await p.innerText('#recoveredWork')).length > 0);
    assert.ok((await p.textContent('#recoveredWork')).includes('My very first essay'));
    assert.match(await p.innerText('#recoveredList'), /review canceled/i);
    assert.doesNotMatch(await p.innerText('#recoveredWork'), /roster changed/i);
    assert.ok(!(await snapshot(p)).portfolio.Anya);
    await p.evaluate(() => { wftConfirm = async () => { editRemote(); return true; }; });
    const stale = await sync(p, files);
    assert.match(stale.error || '', /changed during review/);
    assert.ok(!stale.uploads.includes('portfolio'));
    assert.ok(!(await snapshot(p)).portfolio.Anya);
    await p.evaluate(() => { wftConfirm = async text => text.includes('My very first essay'); });
    const restored = await sync(p, files);
    assert.equal(restored.error, undefined);
    assert.match(await p.innerText('#recoveredList'), /already restored/i);
    assert.equal(await p.getAttribute('#recoveredWork', 'data-review'), 'complete');
    await reload(p);
    const state = await snapshot(p);
    assert.match(await p.innerText('#recoveredList'), /already restored/i);
    assert.equal(await p.getAttribute('#recoveredWork', 'data-review'), 'complete');
    assert.ok(state.settings.studentIdMap.Anya);
    assert.deepEqual(state.portfolio.Anya.sessions.map(s => [s.originalText, s.studentId]),
        [['My very first essay', state.settings.studentIdMap.Anya]]);
    await p.context().close();
}
async function oldRename(browser) {
    const first = await open(browser, base, legacy);
    const bytes = await first.evaluate(async () => {
        saveStudentSession('Anya', { id: 'known', createdAt: '2024-09-10T10:00:00Z', originalText: 'My older essay' });
        wftTextInput = async () => 'Ana';
        await renameStudent('Anya');
        if (!students.includes('Ana')) throw Error('Old app rename failed');
        return { ...localStorage };
    });
    await first.context().close();
    const p = await open(browser, bytes);
    const after = await snapshot(p);
    assert.deepEqual(after.portfolio.Ana.sessions.map(s => [s.originalText, s.studentId]),
        [['My older essay', after.settings.studentIdMap.Ana]]);
    await p.context().close();
}
async function peers(browser, action) {
    const seed = { ...base, [draftKey]: draft, wft_portfolio: {
        Anya: { sessions: [{ id: 'essay', originalText: 'The first essay' }] } } };
    const sender = await open(browser, seed), peer = await open(browser, seed);
    const original = await snapshot(sender);
    const id = original.settings.studentIdMap.Anya;
    assert.ok(id);
    const finalName = action === 'case' ? 'ANYA' : action === 'replaceRename' ? 'Ana' : 'Anya';
    const replacing = action === 'replace' || action === 'replaceRename';
    await sender.evaluate(async action => {
        async function rename(from, to) {
            wftTextInput = async () => to;
            await renameStudent(from);
            if (!students.includes(to) || students.includes(from)) throw Error('Rename failed');
        }
        if (action === 'case') await rename('Anya', 'ANYA');
        if (action === 'caseReversal') { await rename('Anya', 'ANYA'); await rename('ANYA', 'Anya'); }
        if (action === 'reverse') { await rename('Anya', 'Ana'); await rename('Ana', 'Anya'); }
        if (action === 'replace' || action === 'replaceRename') {
            const count = action === 'replace' ? 2 : 1;
            for (let i = 0; i < count; ++i) {
                await removeStudent('Anya');
                if (students.includes('Anya') || addStudent('Anya') !== 'Anya') throw Error('Replacement failed');
            }
            saveStudentSession('Anya', { id: 'new', originalText: 'New writing' });
            if (action === 'replaceRename') await rename('Anya', 'Ana');
        }
    }, action);
    const expected = await sender.evaluate(name => wftStudentId(name), finalName);
    assert.ok(expected);
    if (replacing) assert.notEqual(expected, id);
    else assert.equal(expected, id);
    let files = original;
    for (const [step, page] of [sender, peer, peer, sender].entries()) {
        if (action === 'case' && step === 1) {
            const interrupted = await sync(peer, files, { stopAfterSettings: true });
            assert.equal(interrupted.error, undefined);
            files = interrupted.files;
            await reload(peer);
            assert.equal(await peer.inputValue('#studentSelect'), finalName);
            assert.equal(await peer.inputValue('#studentWriting'), draft.current.text);
            assert.equal(await peer.evaluate(() => wftWritingDraft.studentId), expected);
            assert.equal(await peer.evaluate(() => wftIdentityFailure?.message), undefined);
        }
        const result = await sync(page, files);
        assert.equal(result.error, undefined, action + ' ' + result.error);
        files = result.files;
        assert.equal(files.settings.studentIdMap[finalName], expected);
        assert.equal(files.portfolio[finalName].studentId, expected);
    }
    await reload(peer);
    const state = await snapshot(peer);
    assert.equal(state.settings.studentIdMap[finalName], expected);
    assert.deepEqual(Object.keys(state.portfolio), [finalName]);
    assert.deepEqual(state.portfolio[finalName].sessions.map(s => [s.studentId, s.originalText]),
        [[expected, replacing ? 'New writing' : 'The first essay']]);
    if (replacing) assert.ok((await peer.locator('#recoveredWork').textContent()).includes(draft.current.text));
    else {
        assert.equal(await peer.inputValue('#studentSelect'), finalName);
        assert.equal(await peer.inputValue('#studentWriting'), draft.current.text);
        assert.equal(await peer.evaluate(() => wftWritingDraft.studentId), expected);
        assert.equal(await peer.isVisible('#recoveredWork'), false);
    }
    await sender.context().close();
    await peer.context().close();
}

async function enrollment(browser) {
    const p = await open(browser, { ...base, wft_students: ['Bill'], wft_settings: { students: ['Bill'] },
        wft_selectedStudent: 'Bill', [draftKey]: draft });
    await p.click('#adminTabBtn');
    await p.click('#toggleRosterBtn');
    await p.fill('#studentNameInput', 'Anya');
    await p.press('#studentNameInput', 'Enter');
    await p.click('#toolTabBtn');
    assert.equal(await p.inputValue('#studentSelect'), 'Anya');
    assert.equal(await p.inputValue('#studentWriting'), '');
    await p.fill('#studentWriting', 'My new essay');
    await p.waitForFunction(key => JSON.parse(localStorage[key]).current.text === 'My new essay', draftKey);
    await reload(p);
    assert.equal(await p.inputValue('#studentWriting'), 'My new essay');
    assert.ok((await p.locator('#recoveredWork').textContent()).includes(draft.current.text));
    await p.context().close();
}
async function missing(browser) {
    const settings = { students: base.wft_students, studentIdMap: { Anya: 'original-id' } };
    const p = await open(browser, { wft_settings: settings });
    await reload(p);
    assert.deepEqual(await p.evaluate(() => students), base.wft_students);
    assert.equal(await p.evaluate(() => { addStudent('Anya'); return wftStudentId('Anya'); }), 'original-id');
    await p.context().close();
    const empty = await open(browser, { wft_settings: settings, wft_students: [] });
    assert.deepEqual(await empty.evaluate(() => students), []);
    await empty.context().close();
}
async function blocked(browser) {
    const p = await open(browser, { ...base, [draftKey]: draft,
        wft_settings: { students: base.wft_students, studentIdMap: { Anya: 'one' } },
        wft_portfolio: { Anya: { studentId: 'two', sessions: [] } } });
    assert.ok(await p.isVisible('#identityReadOnly'));
    assert.equal(await p.isEditable('#studentWriting'), false);
    assert.equal(await p.inputValue('#studentWriting'), draft.current.text);
    await p.locator('#studentWriting').press('Delete');
    assert.equal(await p.inputValue('#studentWriting'), draft.current.text);
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('#backupBlockedWriting')]);
    assert.ok(fs.readFileSync(await download.path(), 'utf8').includes(draft.current.text));
    await p.context().close();
}
async function render(browser) {
    const names = ['Alexandria Charoenwong-Smith', 'Alexandria Charoenwong-Smithson',
        ...Array.from({ length: 148 }, (_, i) => 'Writer ' + i)];
    const p = await open(browser, { wft_settings: { students: names }, wft_students: names,
        wft_portfolio: { [names[1]]: { sessions: [{ id: 'test', originalText: 'A real choice' }] } } });
    const reads = await p.evaluate(() => {
        const original = Storage.prototype.getItem;
        let count = 0;
        Storage.prototype.getItem = function(key) {
            if (key === 'wft_settings') count++;
            return original.apply(this, arguments);
        };
        try { renderStudentList(); populateStudentDropdown(); }
        finally { Storage.prototype.getItem = original; }
        return count;
    });
    assert.ok(reads > 0 && reads < 10, 'Settings reads ' + reads);
    assert.equal(await p.locator('#studentSelect option[data-student-id]').count(), names.length);
    await p.click('#portfolioTabBtn');
    await p.selectOption('#portfolioStudentSelect', names[1]);
    await p.waitForFunction(() => !exportSelectedStudentBtn.disabled);
    assert.equal(await p.innerText('#portfolioExportOwner'), 'Export for ' + names[1]);
    assert.ok(await p.isVisible('#portfolioExportOwner'));
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await p.selectOption('#portfolioStudentSelect', '');
    assert.ok(await p.isHidden('#portfolioExportOwner'));
    await p.context().close();
}
async function previousRelease(browser) {
    const old = await open(browser, { ...base, [draftKey]: draft }, previous);
    const bytes = await old.evaluate(() => {
        saveStudentSession('Anya', { id: 'prior', originalText: 'The owl flew home.' });
        return { ...localStorage };
    });
    const before = await snapshot(old);
    const owner = before.settings.studentIdMap.Anya;
    assert.ok(owner);
    await old.context().close();
    const p = await open(browser, bytes);
    const result = await sync(p, before);
    assert.equal(result.error, undefined);
    await reload(p);
    const state = await snapshot(p);
    assert.equal(state.settings.studentIdMap.Anya, owner);
    assert.deepEqual(state.portfolio.Anya.sessions.map(s => [s.studentId, s.originalText]),
        [[owner, 'The owl flew home.']]);
    assert.equal(await p.inputValue('#studentWriting'), draft.current.text);
    assert.equal(await p.evaluate(() => wftWritingDraft.studentId), owner);
    await p.context().close();
}

async function legacyTabDraft(browser) {
    const oldId = 'stu_mira_20200102';
    const data = {
        wft_students: ['Mira', 'Bill'], wft_selectedStudent: 'Mira',
        wft_settings: { students: ['Mira', 'Bill'], studentIdMap: { Mira: oldId },
            studentRecords: [{ displayName: 'Mira', studentId: oldId, legacyNameKeys: ['Mira'] }] },
        wft_deletions: { deletedStudents: {}, deletedSessions: {}, records: [],
            restoredStudents: { 'student:mira': { studentName: 'Mira', restoredAt: '2026-01-01T00:00:00Z', reason: 'teacher_readd' } } }
    };
    const p = await open(browser, data, false, { generation: '', current: draft.current });
    for (let pass = 0; pass < 2; pass++) {
        if (pass) await reload(p);
        const state = await snapshot(p);
        assert.ok(state.settings.studentIdMap.Bill);
        assert.ok(state.settings.studentIdMap.Mira && state.settings.studentIdMap.Mira !== oldId);
        assert.equal(await p.inputValue('#studentWriting'), '');
        assert.ok((await p.textContent('#recoveredWork')).includes(draft.current.text));
    }
    await p.context().close();
}

async function guardedDriveWrites(browser) {
    const p = await open(browser, {});
    const result = await p.evaluate(async () => {
        // Exercise the real upload, retry, and multipart request path. Only
        // folder lookup, the remote listing and the HTTP boundary are fake.
        driveAccessToken = 'synthetic-token';
        ensureDriveFolder = callback => callback('synthetic-folder');
        const expected = { id: 'same', modifiedTime: '2025-01-01T00:00:00Z', etag: '"initial"' };
        let file = { ...expected };
        const writes = [], lookups = [];
        findWftFilesByNamePromise = async name => {
            lookups.push(name);
            return [{ ...file }];
        };
        wftDriveFetch = async (url, options) => {
            writes.push({ method: options.method, match: new Headers(options.headers).get('If-Match') });
            if (writes.length === 1) {
                file = { ...file, modifiedTime: '2025-01-02T00:00:00Z', etag: '"peer"' };
                throw Object.assign(Error('Drive unavailable'), { status: 503 });
            }
            return Response.json({ id: file.id });
        };
        async function save(name, content, prior) {
            try { await uploadWftJsonFilePromise(name, content, prior); }
            catch (e) { return e.message; }
        }
        const paper = { Mira: { sessions: [{ id: 'old', originalText: 'Earlier writing.' }] } };
        const stale = await save(WFT_PORTFOLIO_FILENAME, paper, expected);
        const checks = lookups.length;
        const createdByPeer = await save(WFT_PORTFOLIO_FILENAME, paper, { id: null });
        const archive = await save('wft-unassigned-' + 'a'.repeat(64) + '.json',
            { format: 'wft-unassigned-v1', work: [] });
        return { stale, createdByPeer, archive, checks, writes };
    });
    assert.ok(result.checks >= 2, 'A transient error should prompt a fresh Drive lookup');
    assert.match(result.stale || '', /portfolio changed/i);
    assert.match(result.createdByPeer || '', /portfolio changed/i);
    assert.match(result.archive || '', /separate Drive copy/i);
    assert.deepEqual(result.writes, [{ method: 'PATCH', match: '"initial"' }]);
    await p.context().close();
}

async function downloadRecovery(p, text) {
    const details = p.locator('#recoveredList details').filter({ hasText: text }).first();
    if (!await details.evaluate(d => d.open)) await details.locator('summary').click();
    const [download] = await Promise.all([p.waitForEvent('download'),
        details.getByRole('button', { name: /download full records/i }).click()]);
    const copy = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.ok(JSON.stringify(copy).includes(text));
    return copy;
}

async function keepSeparate(p, text) {
    const details = p.locator('#recoveredList details').filter({ hasText: text }).first();
    if (!await details.evaluate(d => d.open)) await details.locator('summary').click();
    await p.evaluate(() => { wftConfirm = async () => true; });
    await details.getByRole('button', { name: /keep separate on drive/i }).click();
}

async function interruptedRoster(browser, action, stop) {
    const sender = await open(browser, {});
    const bytes = await sender.evaluate(() => {
        addStudent('Seth');
        addStudent('Mira');
        return { ...localStorage };
    });
    const peer = await open(browser, bytes);
    const retired = (await snapshot(peer)).settings.studentIdMap.Mira;
    await sender.evaluate(() => saveStudentSession('Mira', { id: 'old', originalText: 'The forest was quiet.' }));
    const start = await sync(peer, await snapshot(sender));
    assert.equal(start.error, undefined);
    await peer.selectOption('#studentSelect', 'Mira');
    await peer.fill('#studentWriting', 'My story about the forest.');
    await peer.waitForFunction(() => wftReadDraft('Mira').record?.current.text === 'My story about the forest.');
    await sender.evaluate(async action => {
        await removeStudent('Mira');
        if (students.includes('Mira')) throw Error('Removal failed');
        if (action === 'delete') return;
        if (addStudent('Mira') !== 'Mira') throw Error('Replacement failed');
        if (action === 'replaceRename') {
            wftTextInput = async () => 'Myra';
            await renameStudent('Mira');
        }
    }, action);
    const name = action === 'replaceRename' ? 'Myra' : 'Mira';
    const current = (await snapshot(sender)).settings.studentIdMap[name];
    if (action !== 'delete') assert.ok(current && current !== retired);
    const published = await sync(sender, start.files);
    assert.equal(published.error, undefined);
    const interrupted = await sync(peer, published.files, { stop });
    assert.equal(interrupted.error, 'Interrupted ' + stop);
    assert.deepEqual(interrupted.uploads, []);
    if (stop === 'history') {
        // With no new information the peer can still edit the original draft.
        await peer.fill('#studentWriting', 'More about the forest.');
        await peer.waitForFunction(() => wftReadDraft('Mira').record?.current.text === 'More about the forest.');
    } else if (stop === 'settings') {
        // History has retired this ID even though the directory has not arrived.
        assert.equal(await peer.locator('#studentSelect option[value="Mira"]:enabled').count(), 0);
        assert.equal(await peer.evaluate(() => wftSwitchWritingOwner('Mira')), false);
        await peer.locator('#studentWriting').press('x');
        assert.notEqual(await peer.evaluate(() => wftWritingDraft.studentId), retired);
        assert.notEqual(await peer.evaluate(() => wftWritingDraft.owner), 'Mira');
        await assert.rejects(peer.evaluate(() => saveStudentSession('Mira',
            { id: 'unsafe', originalText: 'Wrong owner' })), /student ID conflict/i);
        assert.equal(await peer.evaluate(() => localStorage.wft_portfolio?.includes('Wrong owner') || false), false);
        await peer.selectOption('#studentSelect', 'Seth');
        assert.equal(await peer.inputValue('#studentSelect'), 'Seth');
        assert.equal(await peer.inputValue('#studentWriting'), '');
        if (action === 'delete') {
            // An older open tab can still flush a stale draft before reload.
            await peer.evaluate(studentId => wftLocal.setItem(wftWritingDraftKey('Mira'), JSON.stringify({
                version: 1, revision: 'r', generation: 'g', studentId,
                current: { genre: '__auto__', text: 'Interrupted draft.', source: null }
            })), retired);
        }
    } else {
        await peer.selectOption('#studentSelect', name);
        await peer.fill('#studentWriting', 'The new student saw the sea.');
        await peer.waitForFunction(name => wftReadDraft(name).record?.current.text === 'The new student saw the sea.', name);
        assert.equal(await peer.evaluate(() => wftWritingDraft.studentId), current);
    }
    await reload(peer);
    assert.equal(await peer.evaluate(() => wftIdentityFailure?.message), undefined);
    const reloaded = await snapshot(peer);
    if (stop === 'settings' && await peer.locator('#studentSelect option[value="Mira"]:enabled').count()) {
        assert.ok(current && action === 'replace');
        assert.equal(reloaded.settings.studentIdMap.Mira, current);
    }
    const retry = await sync(peer, interrupted.files);
    assert.equal(retry.error, undefined);
    const oldText = stop === 'history' ? 'More about the forest.' : 'My story about the forest.';
    const recovered = await downloadRecovery(peer, oldText);
    assert.ok(recovered.work.some(row => row.studentId === retired));
    await peer.selectOption('#studentSelect', 'Seth');
    assert.equal(await peer.inputValue('#studentWriting'), '');
    if (action === 'delete') {
        assert.equal(await peer.locator('#studentSelect option[value="Mira"]').count(), 0);
        assert.deepEqual(await peer.evaluate(() => students), ['Seth']);
        assert.match(await peer.textContent('#recoveredList'), /Interrupted draft/);
    } else {
        await peer.selectOption('#studentSelect', name);
        assert.equal(await peer.inputValue('#studentWriting'), stop === 'portfolio' ? 'The new student saw the sea.' : '');
        await peer.evaluate(n => saveStudentSession(n, { id: 'safe', originalText: 'A new essay.' }), name);
    }
    const written = await sync(peer, retry.files);
    assert.equal(written.error, undefined);
    const reader = await open(browser, {});
    const restored = await sync(reader, written.files);
    assert.equal(restored.error, undefined);
    const check = await snapshot(reader);
    if (action === 'delete') assert.ok(!check.portfolio.Mira);
    else assert.deepEqual(check.portfolio[name].sessions.map(s => [s.id, s.studentId]), [['safe', current]]);
    assert.ok(!JSON.stringify(check.portfolio).includes('Wrong owner'));
    await Promise.all([sender, peer, reader].map(p => p.context().close()));
}


async function mixedVersion(browser, { historyOnly = false, uuid = false, supplied = false, oldWriting = false } = {}) {
    // The older device stays open while the upgraded one writes an ID-tagged essay.
    const old = await open(browser, {}, legacy);
    const enroll = page => page.evaluate(() => {
        if (addStudent('Mira') !== 'Mira') throw Error('Enrollment failed');
        return { ...localStorage };
    });
    const imported = { wft_students: ['Mira'], wft_settings: { students: ['Mira'], studentIdMap: { Mira: 'stu_mira_20200102' } } };
    const p = await open(browser, supplied ? imported : uuid ? {} : await enroll(old));
    let files;
    if (uuid || supplied) {
        if (uuid) await enroll(p);
        const pulled = await sync(old, await snapshot(p), { preId: true });
        assert.equal(pulled.error, undefined);
        assert.deepEqual(await old.evaluate(() => students), ['Mira']);
        files = pulled.files;
    } else files = await snapshot(old);
    const oldId = await p.evaluate(() => {
        saveStudentSession('Mira', { id: 'first', originalText: 'A heron flew over the water.', createdAt: new Date().toISOString() });
        wftConfirm = async () => false;
        return wftStudentId('Mira');
    });
    assert.ok(oldId);
    if (uuid) assert.match(oldId, /^student-/);
    if (supplied) assert.equal(oldId, imported.wft_settings.studentIdMap.Mira);
    const original = await sync(p, files);
    assert.equal(original.error, undefined);
    assert.equal(original.files.portfolio.Mira.sessions[0].studentId, oldId);
    await old.evaluate(async () => {
        await removeStudent('Mira');
        if (students.includes('Mira') || addStudent('Mira') !== 'Mira') throw Error('Legacy replacement failed');
    });
    if (oldWriting) await old.evaluate(() => saveStudentSession('Mira', {
        id: 'other', originalText: 'The new pupil saw coral.', createdAt: new Date().toISOString()
    }));
    const replaced = await sync(old, original.files, { preId: true, historyOnly });
    assert.equal(replaced.error, undefined);
    assert.ok(replaced.uploads.includes('history'));
    if (historyOnly) assert.deepEqual(replaced.uploads, ['history']);
    else assert.ok(replaced.uploads.includes('settings'));
    const oldBytes = await old.evaluate(() => ({ ...localStorage }));
    await old.context().close();
    const change = await sync(p, replaced.files);
    if (oldWriting) return archiveLegacy(p, browser, change, replaced);
    assert.equal(change.error, undefined);
    const owner = await p.evaluate(() => wftStudentId('Mira'));
    assert.ok(owner && owner !== oldId, 'A legacy reenrollment needs a distinct owner');
    assert.match(await p.textContent('#recoveredWork'), /A heron flew/);
    assert.equal((await snapshot(p)).portfolio.Mira?.sessions.length || 0, 0);
    const upgraded = await open(browser, oldBytes);
    const migrated = await snapshot(upgraded);
    assert.equal(migrated.settings.studentIdMap.Mira, owner);
    assert.equal(migrated.portfolio.Mira?.sessions.length || 0, 0);
    if (!historyOnly) {
        assert.equal(JSON.parse(oldBytes.wft_portfolio).Mira.sessions[0].id, 'first');
        assert.match(await upgraded.textContent('#recoveredWork'), /A heron flew/);
    }
    await p.selectOption('#studentSelect', 'Mira');
    await p.evaluate(() => saveStudentSession('Mira', {
        id: 'second', originalText: 'The city skyline was bright.', createdAt: new Date().toISOString()
    }));
    const saved = await sync(p, change.files);
    assert.equal(saved.error, undefined);
    assert.ok(saved.uploads.includes('portfolio'));
    await reload(p);
    const retry = await sync(upgraded, saved.files);
    assert.equal(retry.error, undefined);
    await reload(upgraded);
    // When no settings change is pending, Drive can still hold the old,
    // untagged settings. Verify a blank device derives the same owner too.
    const reader = await open(browser, {});
    const restored = await sync(reader, retry.files);
    assert.equal(restored.error, undefined);
    const local = await Promise.all([p, upgraded, reader].map(snapshot));
    for (const state of local) assert.equal(state.settings.studentIdMap.Mira, owner);
    for (const state of [saved.files, retry.files, restored.files, ...local]) {
        if (state.settings.studentIdMap) assert.equal(state.settings.studentIdMap.Mira, owner);
        assert.equal(state.portfolio.Mira.studentId, owner);
        assert.deepEqual(state.portfolio.Mira.sessions.map(s => [s.id, s.studentId]), [['second', owner]]);
    }
    await reader.context().close();
    await upgraded.context().close();
    assert.match(await p.textContent('#recoveredWork'), /A heron flew/);
    const html = await exportMira(p);
    assert.match(html, /city skyline/);
    assert.ok(html.includes(owner));
    assert.doesNotMatch(html, /A heron flew/);
    assert.ok(!html.includes(oldId));
    await p.context().close();
}

async function exportMira(p) {
    await p.route('**/jszip@*/dist/jszip.min.js', r => r.fulfill({
        path: require.resolve('jszip/dist/jszip.min.js'), contentType: 'application/javascript'
    }));
    await p.click('#portfolioTabBtn');
    await p.selectOption('#portfolioStudentSelect', 'Mira');
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('#exportSelectedStudentBtn')]);
    const zip = await require('jszip').loadAsync(fs.readFileSync(await download.path()));
    const pages = zip.file(/Portfolio\.html$/);
    assert.equal(pages.length, 1);
    return pages[0].async('string');
}

async function publishArchive(p, browser, paused, text, name) {
    await keepSeparate(p, text);
    await p.evaluate(() => {
        if (addStudent('Jon') !== 'Jon') throw Error('Unrelated enrollment failed');
        saveStudentSession('Jon', { id: 'jon', originalText: 'A kite flew away.', createdAt: new Date().toISOString() });
    });
    // A truncated archive download must prevent the portfolio overwrite.
    const broken = await sync(p, paused.files, { corruptArchive: true });
    assert.ok(broken.error);
    assert.ok(broken.uploads.some(name => name.startsWith('wft-unassigned-')));
    assert.ok(!broken.uploads.includes('portfolio'));
    assert.deepEqual(broken.files.portfolio, paused.files.portfolio);
    // A teacher on another device edits the class during verification.
    // Reject the stale upload even when the Drive file ID is unchanged.
    const changed = await sync(p, broken.files, { peerUpdate: name });
    assert.match(changed.error || '', /Drive class changed/);
    assert.ok(!changed.uploads.includes('portfolio'));
    assert.equal(changed.files.portfolio[name].sessions[0].originalText, 'Edited on another device.');
    // Resume on the original branch with the exact contents we approved.
    const beforeAcknowledgment = await p.evaluate(() => ({ ...localStorage }));
    const saved = await sync(p, broken.files);
    assert.equal(saved.error, undefined);
    const refs = saved.files.portfolio.__syncMeta.unassigned;
    assert.equal(refs.length, 1);
    const [file] = refs;
    assert.match(file, /^wft-unassigned-[a-f0-9]{64}\.json$/);
    assert.ok(broken.uploads.includes(file));
    assert.ok(saved.uploads.includes('portfolio'));
    const archive = saved.files[file];
    assert.equal(archive.format, 'wft-unassigned-v1');
    const unassigned = archive.work.find(row => row.name === name && row.sessions.some(s => s.originalText === text));
    assert.ok(unassigned);
    assert.equal(unassigned.studentId, undefined);
    assert.ok(unassigned.sessions.every(s => !s.studentId));
    await reload(p);
    const retry = await sync(p, saved.files);
    assert.equal(retry.error, undefined);
    assert.deepEqual(retry.files[file], archive);
    assert.ok(!retry.uploads.includes(file));
    const reader = await open(browser, {});
    const pull = await sync(reader, retry.files);
    assert.equal(pull.error, undefined);
    await reload(reader);
    const check = await snapshot(reader);
    assert.equal(check.portfolio[name]?.sessions.length || 0, 0);
    assert.deepEqual(check.portfolio.Jon.sessions.map(s => [s.studentId, s.originalText]),
        [[check.settings.studentIdMap.Jon, 'A kite flew away.']]);
    const recovered = await downloadRecovery(reader, text);
    assert.deepEqual(recovered.work, archive.work);
    await reader.context().close();
    // Older clients can rewrite a portfolio without its archive references.
    delete pull.files.portfolio.__syncMeta;
    // An unrelated, damaged file must not block the other recovered pieces.
    pull.files['wft-unassigned-' + 'f'.repeat(64) + '.json'] = { work: 'damaged' };
    const fresh = await open(browser, {});
    const discovered = await sync(fresh, pull.files);
    assert.equal(discovered.error, undefined);
    assert.deepEqual((await downloadRecovery(fresh, text)).work, archive.work);
    assert.equal((await snapshot(fresh)).portfolio[name]?.sessions.length || 0, 0);
    await fresh.context().close();
    // The writer may have closed after the upload but before its readback.
    const interrupted = await open(browser, beforeAcknowledgment);
    assert.match(await interrupted.innerText('#recoveredList'), /Waiting for sync/);
    const resumed = await sync(interrupted, pull.files);
    assert.equal(resumed.error, undefined);
    assert.ok(!resumed.uploads.includes(file));
    assert.doesNotMatch(await interrupted.innerText('#recoveredList'), /Waiting for sync/);
    assert.deepEqual((await downloadRecovery(interrupted, text)).work, archive.work);
    await interrupted.context().close();
    return archive;
}

async function archiveLegacy(p, browser, paused, replaced) {
    assert.ok(paused.error);
    assert.ok(!paused.uploads.includes('portfolio'));
    assert.deepEqual(paused.files.portfolio, replaced.files.portfolio);
    const incoming = replaced.files.portfolio.Mira.sessions;
    assert.deepEqual(incoming.map(s => s.id).sort(), ['first', 'other']);
    await reload(p);
    const archive = await publishArchive(p, browser, paused, 'The new pupil saw coral.', 'Mira');
    const archived = archive.work.flatMap(r => r.sessions);
    for (const paper of incoming) assert.ok(archived.some(s => s.id === paper.id &&
        s.studentId === paper.studentId && s.originalText === paper.originalText));
    await p.context().close();
}

async function partialRestore(browser, cancelSecond, action) {
    const old = await open(browser, {}, legacy);
    await old.evaluate(dated => {
        for (const name of ['Anya', 'Bill']) {
            if (addStudent(name) !== name) throw Error('Legacy enrollment failed');
            const paper = { id: 'paper-' + name, originalText: name === 'Anya' ? 'The rain came down.' : 'This is my village.' };
            if (name === 'Anya' || dated) paper.createdAt = new Date().toISOString();
            saveStudentSession(name, paper);
        }
    }, cancelSecond);
    const files = await snapshot(old);
    assert.equal(!!files.portfolio.Bill.sessions[0].createdAtInferred, !cancelSecond);
    await old.context().close();
    const retrying = action === 'retry' || action === 'preArchive';
    let p = await open(browser, {}, action === 'preArchive' && preArchive);
    await p.evaluate(cancelSecond => {
        window.reviews = [];
        wftConfirm = async text => { reviews.push(text); return !cancelSecond || !text.includes('my village'); };
    }, cancelSecond);
    const paused = await sync(p, files);
    assert.ok(paused.error, 'Unresolved work must be reported');
    assert.ok(!paused.uploads.includes('portfolio'));
    assert.deepEqual(paused.files.portfolio, files.portfolio);
    const reviews = await p.evaluate(() => reviews);
    assert.equal(reviews.some(t => t.includes('The rain came down')), true);
    assert.equal(reviews.some(t => t.includes('my village')), cancelSecond);
    await reload(p);
    const restored = await snapshot(p);
    assert.deepEqual(restored.portfolio.Anya.sessions.map(s => [s.studentId, s.originalText]),
        [[restored.settings.studentIdMap.Anya, 'The rain came down.']]);
    assert.equal(restored.portfolio.Bill?.sessions.length || 0, 0);
    assert.match(await p.textContent('#recoveredWork'), /This is my village/);
    assert.match(await p.innerText('#recoveredList'), cancelSecond ? /review canceled/i : /owner unverified/i);
    if (action === 'archive') {
        await publishArchive(p, browser, paused, 'This is my village.', 'Bill');
    }
    if (cancelSecond) {
        if (action === 'retry') {
            const review = p.locator('#recoveredList details').filter({ hasText: 'This is my village.' });
            await review.locator('summary').click();
            await review.getByRole('button', { name: 'Review writing' }).click();
            assert.match(await review.innerText(), /connect to Drive/i);
        }
        if (retrying) {
            await p.evaluate(() => saveStudentSession('Bill', {
                id: 'today', originalText: 'Today we planted a tree.', createdAt: new Date().toISOString()
            }));
            if (action === 'preArchive') {
                const bytes = await p.evaluate(() => ({ ...localStorage }));
                await p.context().close();
                p = await open(browser, bytes);
            } else await reload(p);
        }
        await p.evaluate(() => {
            window.prompts = [];
            wftConfirm = async text => { prompts.push(text); return true; };
        });
        const approved = await sync(p, paused.files);
        assert.equal(approved.error, undefined);
        const prompts = await p.evaluate(() => prompts);
        assert.equal(prompts.filter(t => t.includes('my village')).length, 1);
        if (action === 'rename') {
            await p.evaluate(async () => {
                wftTextInput = async () => 'Billy';
                await renameStudent('Bill');
            });
        }
        await reload(p);
        const done = await snapshot(p);
        const bill = action === 'rename' ? 'Billy' : 'Bill';
        const expected = ['paper-Bill'];
        if (retrying) expected.push('today');
        assert.deepEqual(done.portfolio.Anya.sessions.map(s => [s.id, s.studentId]),
            [['paper-Anya', restored.settings.studentIdMap.Anya]]);
        assert.deepEqual(done.portfolio[bill].sessions.map(s => [s.id, s.studentId]).sort(),
            expected.map(id => [id, restored.settings.studentIdMap.Bill]));
        if (retrying) {
            const peer = await open(browser, {});
            const fetched = await sync(peer, approved.files);
            assert.equal(fetched.error, undefined);
            assert.deepEqual((await snapshot(peer)).portfolio.Bill.sessions.map(s => [s.id, s.studentId]).sort(),
                expected.map(id => [id, restored.settings.studentIdMap.Bill]));
            await peer.context().close();
        }
        assert.match(await p.innerText('#recoveredList'), /already restored/i);
        assert.doesNotMatch(await p.innerText('#recoveredList'), /review canceled/i);
    }
    await p.context().close();
}

// The two writers share a starting roster, not a storage namespace. Pass
// only actual uploaded Drive files to readers, never a snapshot of a writer.
async function checkedSync(p, files, options) {
    const result = await sync(p, files, options);
    assert.equal(result.error, undefined);
    return result.files;
}

async function saveEssay(p, name, id, originalText) {
    await p.evaluate(({ name, id, originalText }) => {
        if (!students.includes(name)) throw Error('Missing test enrollment: ' + name);
        saveStudentSession(name, { id, originalText, createdAt: new Date().toISOString() });
    }, { name, id, originalText });
}

async function correctMira(p) {
    await p.evaluate(async () => {
        wftTextInput = async () => 'Myra';
        await renameStudent('Mira');
    });
    assert.ok(await p.evaluate(() => students.includes('Myra') && !students.includes('Mira')));
}

const unseenText = 'Two beavers cut a tree down.';
const classmateText = 'A red kite flew above the trees.';
const legacyText = 'A red dragonfly landed on my shoulder.';

function archiveOf(files) {
    const refs = files.portfolio.__syncMeta?.unassigned;
    assert.equal(refs?.length, 1, 'Expected one referenced recovery file');
    assert.ok(files[refs[0]]?.work?.length);
    return refs[0];
}

async function twoWriters(browser, replace, renameReplacement = false) {
    const a = await open(browser, {});
    await a.evaluate(() => { addStudent('Seth'); addStudent('Mira'); });
    let files = await snapshot(a);
    const prior = files.settings.studentIdMap.Mira;
    if (!replace) {
        await saveEssay(a, 'Mira', 'shared', 'We found a beaver dam.');
        files = await checkedSync(a, files);
    }
    const b = await open(browser, await a.evaluate(() => ({ ...localStorage })));
    await saveEssay(a, 'Mira', 'unseen', unseenText);
    files = await checkedSync(a, files);
    assert.ok(files.portfolio.Mira.sessions.some(s => s.id === 'unseen' && s.studentId === prior));
    assert.ok(!JSON.stringify((await snapshot(b)).portfolio).includes(unseenText));
    await a.context().close();
    if (replace) {
        await b.evaluate(async () => { await removeStudent('Mira'); addStudent('Mira'); });
        const owner = (await snapshot(b)).settings.studentIdMap.Mira;
        assert.ok(owner && owner !== prior);
        if (renameReplacement) await correctMira(b);
    } else await correctMira(b);
    files = await checkedSync(b, files);
    await saveEssay(b, 'Seth', 'classmate', classmateText);
    files = await checkedSync(b, files);
    const c = await open(browser, {});
    files = await checkedSync(c, files);
    await reload(c);
    for (const state of [files, await snapshot(b), await snapshot(c)]) {
        assert.deepEqual(state.portfolio.Seth.sessions.map(s => s.originalText), [classmateText]);
        if (replace) {
            const replacement = state.settings.studentIdMap[renameReplacement ? 'Myra' : 'Mira'];
            assert.ok(replacement && replacement !== prior);
            assert.ok(!JSON.stringify(state.portfolio).includes(unseenText));
        } else {
            assert.equal(state.settings.studentIdMap.Myra, prior);
            assert.ok(!state.portfolio.Mira);
            assert.deepEqual(state.portfolio.Myra.sessions.map(s => [s.id, s.studentId, s.originalText]).sort(),
                [['shared', prior, 'We found a beaver dam.'], ['unseen', prior, unseenText]]);
        }
    }
    if (replace) {
        const copy = await downloadRecovery(c, unseenText);
        assert.deepEqual(copy.work, files[archiveOf(files)].work);
        assert.ok(copy.work.some(row => row.studentId === prior && row.sessions.some(s => s.id === 'unseen')));
        await saveEssay(c, 'Seth', 'another', 'I let out more string.');
        files = await checkedSync(c, files);
        assert.deepEqual(files.portfolio.Seth.sessions.map(s => s.id).sort(), ['another', 'classmate']);
    }
    await Promise.all([b, c].map(p => p.context().close()));
}

// One device receives a photo and a new report while the other corrects
// the roster. Neither writer may have seen the other one's changes.
async function renameSequence(browser, destination, reuse, rosterFirst, duplicate = false) {
    const writer = await open(browser, {});
    await writer.evaluate(() => { addStudent('Seth'); addStudent('Mira'); });
    await saveEssay(writer, 'Mira', 'original', 'Our tadpoles grew legs.');
    let files = await checkedSync(writer, await snapshot(writer));
    const id = files.settings.studentIdMap.Mira;
    const roster = await open(browser, await writer.evaluate(() => ({ ...localStorage })));
    await saveEssay(writer, 'Mira', 'late', unseenText);
    await writer.evaluate(() => {
        const data = getLocalPortfolioSnapshot();
        data.Mira.sessions.find(s => s.id === 'original').images = [{imageId:'frog', driveFileId:'pond-photo'}];
        savePortfolioData(data);
    });
    if (destination !== 'MIRA') await correctMira(roster);
    if (destination !== 'Myra') await roster.evaluate(async to => {
        wftTextInput = async () => to;
        await renameStudent(to === 'MIRA' ? 'Mira' : 'Myra');
    }, destination);
    assert.equal((await snapshot(roster)).settings.studentIdMap[destination], id);
    if (reuse) {
        await roster.evaluate(() => addStudent('Mira'));
        await saveEssay(roster, 'Mira', 'new', 'My cat caught a moth.');
    }
    await saveEssay(roster, 'Seth', 'other', classmateText);
    const [first, second] = rosterFirst ? [roster, writer] : [writer, roster];
    const before = structuredClone(files.portfolio);
    files = await checkedSync(first, files);
    if (rosterFirst) {
        files = await checkedSync(second, files, { historyOnly: true });
        await reload(second);
    }
    const extra = duplicate ? {duplicate: files.portfolio} : {};
    if (duplicate) {
        files.portfolio = before;
        const uncertain = structuredClone(extra.duplicate);
        delete uncertain.Mira.sessions.find(s => s.id === 'original').studentId;
        const paused = await sync(second, files, {duplicate: uncertain});
        assert.match(paused.error || '', /older photo/i);
        assert.ok(!paused.uploads.includes('portfolio'));
        assert.deepEqual(paused.files.portfolio, before);
        files = paused.files;
    }
    files = await checkedSync(second, files, extra);
    const reader = await open(browser, {});
    files = await checkedSync(reader, files);
    await reload(reader);
    for (const {settings, portfolio} of [files, await snapshot(reader)]) {
        assert.equal(settings.studentIdMap[destination], id);
        assert.deepEqual(portfolio[destination].sessions.map(s => s.id).sort(), ['late','original']);
        assert.ok(portfolio[destination].sessions.every(s => s.studentId === id));
        assert.equal(portfolio[destination].sessions.find(s => s.id === 'original').images[0]?.driveFileId, 'pond-photo');
        assert.equal(portfolio.Seth.sessions[0].originalText, classmateText);
        if (reuse) {
            assert.notEqual(settings.studentIdMap.Mira, id);
            assert.deepEqual(portfolio.Mira.sessions.map(s => [s.id,s.studentId]), [['new',settings.studentIdMap.Mira]]);
        }
    }
    await Promise.all([writer,roster,reader].map(p => p.context().close()));
}

async function heldEssay(browser, multiple = false) {
    const old = await open(browser, {}, legacy);
    await old.evaluate(() => { addStudent('Mira'); addStudent('Seth'); });
    await saveEssay(old, 'Mira', 'original', legacyText);
    if (multiple) await saveEssay(old, 'Mira', 'changing', 'The first draft of my story.');
    const original = await snapshot(old);
    await old.context().close();
    const p = await open(browser, {});
    await p.evaluate(() => { wftConfirm = async () => false; });
    const paused = await sync(p, original);
    assert.match(paused.error || '', /Student ID conflict/i);
    assert.deepEqual(paused.files.portfolio, original.portfolio);
    assert.match(await p.innerText('#recoveredList'), /Review canceled/i);
    await keepSeparate(p, legacyText);
    assert.match(await p.innerText('#recoveredList'), /Waiting for sync/i);
    return { p, files: paused.files };
}

async function conflictingApproval(browser) {
    const { p: b, files } = await heldEssay(browser);
    const a = await open(browser, {});
    // A restored from the same starting revision before B published the decision.
    await checkedSync(a, files);
    assert.equal((await snapshot(a)).portfolio.Mira.sessions[0].originalText, legacyText);
    let shared = await checkedSync(b, files);
    const file = archiveOf(shared);
    assert.ok(!shared.portfolio.Mira?.sessions.length);
    await saveEssay(a, 'Seth', 'classmate', classmateText);
    shared = await checkedSync(a, shared);
    const c = await open(browser, {});
    shared = await checkedSync(c, shared);
    // Include a legitimate piece for the same student so a real ZIP must be
    // produced and the test cannot pass just by disabling the export button.
    const current = 'The new spring garden is green.';
    await saveEssay(c, 'Mira', 'current', current);
    shared = await checkedSync(c, shared);
    await reload(c);
    const html = await exportMira(c);
    assert.ok(html.includes(current));
    assert.ok(!html.includes(legacyText), 'A separate essay returned to the student ZIP');
    assert.equal(archiveOf(shared), file);
    assert.deepEqual((await downloadRecovery(c, legacyText)).work, shared[file].work);
    for (const state of [shared, await snapshot(a), await snapshot(c)]) {
        assert.ok(!JSON.stringify(state.portfolio).includes(legacyText));
        assert.equal(state.portfolio.Seth.sessions[0].originalText, classmateText);
    }
    await Promise.all([a, b, c].map(page => page.context().close()));
}

async function missingSeparateCopy(browser) {
    const { p, files } = await heldEssay(browser);
    const stale = await open(browser, {});
    await checkedSync(stale, files);
    assert.equal((await snapshot(stale)).portfolio.Mira.sessions[0].originalText, legacyText);
    await saveEssay(p, 'Seth', 'classmate', classmateText);
    const shared = await checkedSync(p, files);
    const file = archiveOf(shared);
    const copy = shared[file];
    delete shared[file];
    const uncertain = await sync(stale, shared);
    assert.ok(uncertain.error && !uncertain.uploads.includes('portfolio'));
    await reload(stale);
    await assert.rejects(stale.evaluate(() => portfolioForZip({})), /backup/i);
    const fresh = await open(browser, {});
    const missing = await sync(fresh, shared);
    assert.match(missing.error || '', /missing|archive|separate|backup/i);
    assert.ok(!missing.uploads.includes('portfolio'));
    assert.deepEqual((await snapshot(fresh)).portfolio.Seth?.sessions.map(s => s.originalText), [classmateText],
        'A missing archive blocked an unaffected student');
    const writer = await sync(p, missing.files);
    assert.match(writer.error || '', /missing|archive|separate|backup/i);
    assert.ok(!writer.uploads.includes('portfolio'));
    const details = p.locator('#recoveredList details').filter({ hasText: legacyText }).first();
    if (!await details.evaluate(d => d.open)) await details.locator('summary').click();
    await details.getByRole('button', { name: 'Repair Drive backup' }).click();
    const repaired = await checkedSync(p, writer.files);
    assert.deepEqual(repaired[file], copy);
    await checkedSync(stale, repaired);
    assert.equal(await stale.evaluate(() => JSON.stringify(portfolioForZip({})).includes('dragonfly')), false);
    await stale.context().close();
    await checkedSync(fresh, repaired);
    assert.deepEqual((await downloadRecovery(fresh, legacyText)).work, copy.work);
    await Promise.all([fresh, p].map(page => page.context().close()));
}

async function legacyEcho(browser) {
    const { p, files } = await heldEssay(browser);
    const old = await open(browser, {}, legacy);
    await checkedSync(old, files, { preId: true });
    const separated = await checkedSync(p, files);
    const file = archiveOf(separated);
    await saveEssay(old, 'Seth', 'classmate', classmateText);
    const echoed = await checkedSync(old, separated, { preId: true });
    assert.equal(echoed.portfolio.Mira.sessions[0].originalText, legacyText);
    await old.context().close();
    await p.evaluate(text => { wftConfirm = async message => message.includes(text); }, classmateText);
    let shared = await checkedSync(p, echoed);
    await saveEssay(p, 'Seth', 'extra', 'A comet streaked overhead.');
    shared = await checkedSync(p, shared);
    assert.equal(archiveOf(shared), file);
    assert.deepEqual(shared[file], separated[file]);
    assert.ok(!shared.portfolio.Mira?.sessions.length);
    assert.deepEqual(shared.portfolio.Seth.sessions.map(s => s.id).sort(), ['classmate', 'extra']);
    await p.context().close();
}

async function peerDecision(browser, partial = false) {
    const { p, files } = await heldEssay(browser, partial);
    if (!partial) {
        // Previous release kept the enrollment in the event and bound the
        // portfolio ID through the filename, without separate fields.
        await p.evaluate(() => {
            const row = driveRecoveryBatches().find(row => row.batch.keepSeparate);
            delete row.batch.portfolioId;
            delete row.batch.enrollment;
            wftLocal.setItem(row.key, JSON.stringify(row.batch));
        });
        await reload(p);
    }
    const peer = await open(browser, {});
    const approved = await checkedSync(peer, files);
    assert.equal(approved.portfolio.Mira.sessions[0].studentId, (await snapshot(peer)).settings.studentIdMap.Mira,
        'An approved owner must be published before unrelated writing is saved');
    await saveEssay(peer, 'Mira', 'second', 'I caught a lizard.');
    const shared = await checkedSync(peer, approved);
    const revised = 'My revised story about the forest.';
    if (partial) shared.portfolio.Mira.sessions.find(s => s.id === 'changing').originalText = revised;
    assert.ok(shared.portfolio.Mira.sessions.some(s => s.id === 'original'));
    await peer.context().close();
    const resolved = await checkedSync(p, shared);
    await reload(p);
    assert.doesNotMatch(await p.innerText('#recoveredList'), /Waiting for sync/i);
    assert.match(await p.textContent('#recoveredList'), /dragonfly/);
    const html = await exportMira(p);
    assert.ok(html.includes('I caught a lizard.'));
    assert.ok(!html.includes(legacyText), 'A peer approval overrode a queued separation');
    if (partial) assert.ok(html.includes(revised));
    assert.deepEqual(resolved.portfolio.Mira.sessions.map(s => s.id).sort(), partial ? ['changing','second'] : ['second']);
    const fresh = await open(browser, {});
    await checkedSync(fresh, resolved);
    assert.deepEqual((await downloadRecovery(fresh, legacyText)).work, resolved[archiveOf(resolved)].work);
    await fresh.context().close();
    await p.context().close();
}

async function renameDuringReview(browser) {
    const { p, files } = await heldEssay(browser);
    await correctMira(p);
    await saveEssay(p, 'Seth', 'classmate', classmateText);
    const shared = await checkedSync(p, files);
    const file = archiveOf(shared);
    const fresh = await open(browser, {});
    await checkedSync(fresh, shared);
    assert.deepEqual((await downloadRecovery(fresh, legacyText)).work, shared[file].work);
    assert.equal((await snapshot(fresh)).portfolio.Seth.sessions[0].originalText, classmateText);
    assert.ok(!shared.portfolio.Myra?.sessions.length);
    await Promise.all([p, fresh].map(page => page.context().close()));
}

async function recoveryFocus(browser) {
    const { p, files } = await heldEssay(browser);
    const summary = p.locator('#recoveredList summary').first();
    assert.ok(await summary.evaluate(el => el.parentElement.open && document.activeElement === el));
    const shared = await checkedSync(p, files);
    archiveOf(shared);
    assert.ok(await summary.evaluate(el => el.parentElement.open && document.activeElement === el),
        'Drive readback collapsed the recovery panel or lost keyboard focus');
    assert.match(await p.textContent('#recoveryAnnouncement[role=status]'), /Kept separately on Drive/);
    await p.focus('#portfolioTabBtn');
    await checkedSync(p, shared);
    assert.equal(await p.evaluate(() => document.activeElement.id), 'portfolioTabBtn');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320);
    await p.context().close();
}

async function unrelatedDeletion(browser) {
    const old = await open(browser, { wft_settings: { students: ['Bill'] }, wft_students: ['Bill'] }, legacy);
    const bytes = await old.evaluate(() => {
        if (addStudent('Anya') !== 'Anya') throw Error('Legacy enrollment failed');
        saveStudentSession('Anya', { id: 'early', createdAt: new Date().toISOString(), originalText: 'A lighthouse by the sea.' });
        return { ...localStorage };
    });
    const before = await snapshot(old);
    await old.context().close();
    const sender = await open(browser, bytes);
    await sender.evaluate(() => removeStudent('Bill'));
    const partial = await sync(sender, before, { historyOnly: true });
    assert.deepEqual(partial.uploads, ['history']);
    const peer = await open(browser, {});
    await peer.evaluate(() => {
        window.reviews = [];
        wftConfirm = async text => { reviews.push(text); return true; };
    });
    const restored = await sync(peer, partial.files);
    assert.equal(restored.error, undefined);
    assert.ok(await peer.evaluate(() => reviews.some(t => t.includes('lighthouse'))));
    const complete = await sync(sender, restored.files);
    assert.equal(complete.error, undefined);
    const retry = await sync(peer, complete.files);
    assert.equal(retry.error, undefined);
    await reload(peer);
    const state = await snapshot(peer);
    assert.deepEqual(await peer.evaluate(() => students), ['Anya']);
    assert.deepEqual(state.portfolio.Anya.sessions.map(s => [s.studentId, s.originalText]),
        [[state.settings.studentIdMap.Anya, 'A lighthouse by the sea.']]);
    await sender.context().close();
    await peer.context().close();
}

(async () => {
    if (process.env.WFT_REPLAY_PRODUCTION === '1') {
        production = await require('../scripts/verify-site.cjs')(true);
        origin = production.base;
    }
    await Promise.all([legacy, previous, preArchive].map(loadHistoricalApp));
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        for (const [name, test] of Object.entries({ upgrade, firstRestore, oldRename, enrollment, missing,
            replace: b => peers(b, 'replace'), capitalization: b => peers(b, 'case'),
            reverse: b => peers(b, 'reverse'), blocked, render, previousRelease, mixedVersion,
            mixedHistoryOnly: b => mixedVersion(b, { historyOnly: true }), mixedUuid: b => mixedVersion(b, { uuid: true }),
            mixedSupplied: b => mixedVersion(b, { supplied: true }),
            guardedDriveWrites,
            interruptedHistory: b => interruptedRoster(b, 'replace', 'history'),
            interruptedSettings: b => interruptedRoster(b, 'replace', 'settings'),
            interruptedPortfolio: b => interruptedRoster(b, 'replace', 'portfolio'),
            interruptedRename: b => interruptedRoster(b, 'replaceRename', 'settings'),
            interruptedDeletion: b => interruptedRoster(b, 'delete', 'settings'),
            mixedWriting: b => mixedVersion(b, { oldWriting: true }),
            archiveUndated: b => partialRestore(b, false, 'archive'),
            retryWithWriting: b => partialRestore(b, true, 'retry'),
            upgradeCanceledReview: b => partialRestore(b, true, 'preArchive'),
            renamedRecovery: b => partialRestore(b, true, 'rename'),
            renameWithPeer: b => twoWriters(b, false),
            repeatedRename: b => renameSequence(b, 'Mary', false, false),
            duplicateRename: b => renameSequence(b, 'Mary', false, false, true),
            capitalizedPhoto: b => renameSequence(b, 'MIRA', false, false),
            reuseAfterRename: b => renameSequence(b, 'Myra', true, false),
            interruptedReuseAfterRename: b => renameSequence(b, 'Mary', true, true),
            replacementWithPeer: b => twoWriters(b, true),
            renamedReplacementWithPeer: b => twoWriters(b, true, true),
            conflictingApproval, missingSeparateCopy, legacyEcho, peerDecision, renameDuringReview, recoveryFocus,
            partialPeerDecision: b => peerDecision(b, true),
            legacyTabDraft,
            replaceRename: b => peers(b, 'replaceRename'),
            undatedRestore: b => partialRestore(b, false), cancelSecond: b => partialRestore(b, true),
            unrelatedDeletion, caseReversal: b => peers(b, 'caseReversal'),
            ...require('./support/sync-stress.cjs')({open,snapshot,reload,saveEssay}) })) {
            try {
                await test(browser);
                cases.push({ name, passed: true });
                console.log('PASS', name);
            } catch (e) {
                console.error(name, e);
                cases.push({ name, passed: false });
                process.exitCode = 1;
            }
        }
    } finally { await browser.close(); }
    if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify({ cases, errors, production: production?.commit }));
    assert.deepEqual(errors, []);
})().catch(e => { console.error(e); process.exitCode = 1; });
