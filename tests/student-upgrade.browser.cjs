// Exercise both historical apps from Git. A shallow checkout must fetch
// the two pinned revisions first (see release.yml). No live Drive writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const localRoute = require('./support/local-app-route');
const root = process.env.WFT_TEST_ROOT || path.resolve(__dirname, '..');
const legacy = 'f19401e7ca95952375af595a5e6c354e4d6ba202';
const previous = '647d87b04d9fe980e8cdb2461d80f29043010a48';
const origin = 'http://127.0.0.1:8765/';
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
    const ctx = await browser.newContext({ viewport: { width: 320, height: 820 }, reducedMotion: 'reduce' });
    await ctx.route('**/*', r => historical ? historicalRoute(r, historical) : localRoute(r, root));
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
const sync = (p, files, options = {}) => p.evaluate(async ({ files, options }) => {
    const uploads = [];
    const kind = name => name.includes('portfolio') ? 'portfolio' : name.includes('settings') ? 'settings' : 'history';
    findWftFilesByNamePromise = async name => [{ id: kind(name) }];
    downloadWftJsonFilePromise = async id => structuredClone(files[id]);
    window.editRemote = () => files.portfolio.Anya.sessions[0].originalText = 'Changed on peer';
    uploadWftJsonFilePromise = async (name, data) => {
        uploads.push(kind(name));
        files[kind(name)] = structuredClone(data);
        return kind(name);
    };
    try {
        await syncWftDeletionsIfNeeded('test');
        if (options.historyOnly) return { files, uploads };
        await syncWftSettingsIfNeeded('test');
        if (options.stopAfterSettings) return { files, uploads };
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
    await isolated.reload();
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
    await p.reload();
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
            await peer.reload();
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
    await peer.reload();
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
    await p.reload();
    assert.equal(await p.inputValue('#studentWriting'), 'My new essay');
    assert.ok((await p.locator('#recoveredWork').textContent()).includes(draft.current.text));
    await p.context().close();
}
async function missing(browser) {
    const settings = { students: base.wft_students, studentIdMap: { Anya: 'original-id' } };
    const p = await open(browser, { wft_settings: settings });
    await p.reload();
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
    await p.reload();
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
        if (pass) await p.reload();
        const state = await snapshot(p);
        assert.ok(state.settings.studentIdMap.Bill);
        assert.ok(state.settings.studentIdMap.Mira && state.settings.studentIdMap.Mira !== oldId);
        assert.equal(await p.inputValue('#studentWriting'), '');
        assert.ok((await p.textContent('#recoveredWork')).includes(draft.current.text));
    }
    await p.context().close();
}

async function mixedVersion(browser, { historyOnly = false, uuid = false, supplied = false } = {}) {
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
    const replaced = await sync(old, original.files, { preId: true, historyOnly });
    assert.equal(replaced.error, undefined);
    assert.ok(replaced.uploads.includes('history'));
    if (historyOnly) assert.deepEqual(replaced.uploads, ['history']);
    else assert.ok(replaced.uploads.includes('settings'));
    const oldBytes = await old.evaluate(() => ({ ...localStorage }));
    await old.context().close();
    const change = await sync(p, replaced.files);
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
    await p.reload();
    const retry = await sync(upgraded, saved.files);
    assert.equal(retry.error, undefined);
    await upgraded.reload();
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
    await p.route('**/jszip@*/dist/jszip.min.js', r => r.fulfill({
        path: require.resolve('jszip/dist/jszip.min.js'), contentType: 'application/javascript'
    }));
    await p.click('#portfolioTabBtn');
    await p.selectOption('#portfolioStudentSelect', 'Mira');
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('#exportSelectedStudentBtn')]);
    const zip = await require('jszip').loadAsync(fs.readFileSync(await download.path()));
    const pages = zip.file(/Portfolio\.html$/);
    assert.equal(pages.length, 1);
    const html = await pages[0].async('string');
    assert.match(html, /city skyline/);
    assert.ok(html.includes(owner));
    assert.doesNotMatch(html, /A heron flew/);
    assert.ok(!html.includes(oldId));
    await p.context().close();
}

async function partialRestore(browser, cancelSecond) {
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
    const p = await open(browser, {});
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
    await p.reload();
    const restored = await snapshot(p);
    assert.deepEqual(restored.portfolio.Anya.sessions.map(s => [s.studentId, s.originalText]),
        [[restored.settings.studentIdMap.Anya, 'The rain came down.']]);
    assert.equal(restored.portfolio.Bill?.sessions.length || 0, 0);
    assert.match(await p.textContent('#recoveredWork'), /This is my village/);
    assert.match(await p.innerText('#recoveredList'), cancelSecond ? /review canceled/i : /owner unverified/i);
    if (cancelSecond) {
        await p.evaluate(() => { wftConfirm = async () => true; });
        const approved = await sync(p, paused.files);
        assert.equal(approved.error, undefined);
        await p.reload();
        const done = await snapshot(p);
        for (const name of ['Anya', 'Bill']) {
            assert.deepEqual(done.portfolio[name].sessions.map(s => [s.id, s.studentId]),
                [['paper-' + name, done.settings.studentIdMap[name]]]);
        }
        assert.match(await p.innerText('#recoveredList'), /already restored/i);
    }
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
    await peer.reload();
    const state = await snapshot(peer);
    assert.deepEqual(await peer.evaluate(() => students), ['Anya']);
    assert.deepEqual(state.portfolio.Anya.sessions.map(s => [s.studentId, s.originalText]),
        [[state.settings.studentIdMap.Anya, 'A lighthouse by the sea.']]);
    await sender.context().close();
    await peer.context().close();
}

(async () => {
    await Promise.all([legacy, previous].map(loadHistoricalApp));
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        for (const [name, test] of Object.entries({ upgrade, firstRestore, oldRename, enrollment, missing,
            replace: b => peers(b, 'replace'), capitalization: b => peers(b, 'case'),
            reverse: b => peers(b, 'reverse'), blocked, render, previousRelease, mixedVersion,
            mixedHistoryOnly: b => mixedVersion(b, { historyOnly: true }), mixedUuid: b => mixedVersion(b, { uuid: true }),
            mixedSupplied: b => mixedVersion(b, { supplied: true }),
            legacyTabDraft,
            replaceRename: b => peers(b, 'replaceRename'),
            undatedRestore: b => partialRestore(b, false), cancelSecond: b => partialRestore(b, true),
            unrelatedDeletion, caseReversal: b => peers(b, 'caseReversal') })) {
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
    if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify({ cases, errors }));
    assert.deepEqual(errors, []);
})().catch(e => { console.error(e); process.exitCode = 1; });
