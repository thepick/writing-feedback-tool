// Upgrade the actual pre-ID application. A shallow checkout must fetch this
// revision first (see release.yml). No live accounts or Drive writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const localRoute = require('./support/local-app-route');
const root = process.env.WFT_TEST_ROOT || path.resolve(__dirname, '..');
const legacy = 'f19401e7ca95952375af595a5e6c354e4d6ba202';
const origin = 'http://127.0.0.1:8765/';
const cases = [], errors = [], assets = new Map();
const draftKey = 'wft_writing_draft_v1:Anya';
const draft = { version: 1, generation: 'original', revision: 'rev', recovery: null,
    current: { text: 'My unfinished essay', genre: '__auto__', source: null } };
const base = { wft_students: ['Anya', 'Bill'], wft_settings: { students: ['Anya', 'Bill'] },
    wft_selectedStudent: 'Anya' };
async function loadHistoricalApp() {
    const archive = execFileSync('git', ['archive', '--format=zip', legacy, 'index.html', 'js', 'google-drive-migration.js'],
        { cwd: root, maxBuffer: 8e6 });
    const zip = await require('jszip').loadAsync(archive);
    for (const file of Object.values(zip.files)) {
        if (!file.dir) assets.set(file.name, await file.async('nodebuffer'));
    }
}
function historicalRoute(route) {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(origin).origin) return route.abort();
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (file !== 'index.html' && !/^(js\/app\/[\w.-]+|google-drive-migration)\.js$/.test(file)) return route.abort();
    if (!assets.has(file)) return route.abort();
    return route.fulfill({ contentType: file.endsWith('.js') ? 'application/javascript' : 'text/html', body: assets.get(file) });
}
async function open(browser, data, historical = false) {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 820 }, reducedMotion: 'reduce' });
    await ctx.route('**/*', historical ? historicalRoute : r => localRoute(r, root));
    await ctx.addInitScript(({ data, origin }) => {
        if (location.href !== origin || sessionStorage.seeded) return;
        sessionStorage.seeded = '1';
        for (const [key, value] of Object.entries(data)) localStorage[key] = typeof value === 'string' ? value : JSON.stringify(value);
    }, { data, origin });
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
const sync = (p, files) => p.evaluate(async files => {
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
        await syncWftSettingsIfNeeded('test');
        await syncWftPortfolioIfNeeded('test');
        initializeStudentIdentity();
        if (wftIdentityFailure) throw wftIdentityFailure;
    } catch (e) { return { error: e.message, uploads, files }; }
    return { files, uploads };
}, files);
async function upgrade(browser) {
    const first = await open(browser, base, true);
    assert.equal(await first.evaluate(() => typeof wftStudentId), 'undefined');
    const bytes = await first.evaluate(() => {
        saveStudentSession('Anya', { id: 'known', originalText: 'Deleted essay' });
        return { ...localStorage };
    });
    const offline = await open(browser, bytes, true);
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
    const first = await open(browser, { wft_students: ['Bill'], wft_settings: { students: ['Bill'] } }, true);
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
    assert.ok(!(await snapshot(p)).portfolio.Anya);
    await p.evaluate(() => { wftConfirm = async () => { editRemote(); return true; }; });
    const stale = await sync(p, files);
    assert.match(stale.error || '', /changed during review/);
    assert.ok(!stale.uploads.includes('portfolio'));
    assert.ok(!(await snapshot(p)).portfolio.Anya);
    await p.evaluate(() => { wftConfirm = async text => text.includes('My very first essay'); });
    const restored = await sync(p, files);
    assert.equal(restored.error, undefined);
    await p.reload();
    const state = await snapshot(p);
    assert.ok(state.settings.studentIdMap.Anya);
    assert.deepEqual(state.portfolio.Anya.sessions.map(s => [s.originalText, s.studentId]),
        [['My very first essay', state.settings.studentIdMap.Anya]]);
    await p.context().close();
}
async function oldRename(browser) {
    const first = await open(browser, base, true);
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
    const finalName = action === 'case' ? 'ANYA' : 'Anya';
    const expected = await sender.evaluate(async action => {
        async function rename(from, to) {
            wftTextInput = async () => to;
            await renameStudent(from);
            if (!students.includes(to) || students.includes(from)) throw Error('Rename failed');
        }
        if (action === 'case') await rename('Anya', 'ANYA');
        if (action === 'reverse') { await rename('Anya', 'Ana'); await rename('Ana', 'Anya'); }
        if (action === 'replace') {
            for (let i = 0; i < 2; ++i) {
                await removeStudent('Anya');
                if (students.includes('Anya') || addStudent('Anya') !== 'Anya') throw Error('Replacement failed');
            }
            saveStudentSession('Anya', { id: 'new', originalText: 'New writing' });
        }
        return wftStudentId(action === 'case' ? 'ANYA' : 'Anya');
    }, action);
    assert.ok(expected);
    if (action === 'replace') assert.notEqual(expected, id);
    else assert.equal(expected, id);
    let files = original;
    for (const page of [sender, peer, peer, sender]) {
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
        [[expected, action === 'replace' ? 'New writing' : 'The first essay']]);
    if (action === 'reverse') assert.equal(await peer.inputValue('#studentWriting'), draft.current.text);
    if (action === 'replace') assert.ok((await peer.locator('#recoveredWork').textContent()).includes(draft.current.text));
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
(async () => {
    await loadHistoricalApp();
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        for (const [name, test] of Object.entries({ upgrade, firstRestore, oldRename, enrollment, missing,
            replace: b => peers(b, 'replace'), capitalization: b => peers(b, 'case'),
            reverse: b => peers(b, 'reverse'), blocked, render })) {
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
