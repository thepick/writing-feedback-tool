const { chromium } = require('./support/previous-workspace');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const localAppRoute = require('./support/local-app-route');
const root = process.env.WFT_TEST_ROOT || path.resolve(__dirname, '..');
const origin = 'http://127.0.0.1:8765/';
const cases = [];

function legacyClass() {
    const students = ['Anya', 'Finley', 'Rae'];
    const settings = { students, keepPreference: { untouched: true }, studentIdMap: { Finley: 'legacy-finley' } };
    const portfolio = {
        Anya: { studentId: 'portfolio-anya', sessions: [{ id: 'bay', originalText: 'The bay was still.',
            images: [{ name: 'bay.png', driveFileId: 'synthetic-photo' }] }] },
        Rae: { sessions: [{ id: 'river', originalText: 'A boat crossed the river.' }] }
    };
    const draft = { version: 1, generation: 'prior-generation', revision: 'rev-1',
        current: { text: 'The sun lit the hills.  ', genre: '__auto__', source: null }, recovery: null };
    // Noncanonical spacing catches startup rewrites that leave the JSON values unchanged.
    return { wft_settings: JSON.stringify(settings, null, 2), wft_students: JSON.stringify(students),
        wft_portfolio: JSON.stringify(portfolio, null, 2), wft_selectedStudent: 'Anya',
        'wft_writing_draft_v1:Anya': JSON.stringify(draft, null, 2) };
}

async function openClass(browser, bytes, blockMigration = false) {
    const context = await browser.newContext();
    const errors = [];
    context.on('page', p => p.on('pageerror', e => errors.push(e.stack || e.message)));
    await context.route('**/*', r => localAppRoute(r, root));
    await context.addInitScript(({ bytes, blockMigration, origin }) => {
        if (location.href !== origin) return;
        window.testAlerts = [];
        window.alert = message => testAlerts.push(message);
        if (localStorage.getItem('wft_students') === null) {
            for (const [key, raw] of Object.entries(bytes)) localStorage.setItem(key, raw);
        }
        if (blockMigration && !sessionStorage.getItem('allowRetry')) {
            const original = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key, raw) {
                if (this === localStorage && key === 'wft_settings' && JSON.parse(raw).studentIdentityVersion === 2) {
                    window.attemptedMigration = true;
                    throw new DOMException('Simulated quota', 'QuotaExceededError');
                }
                return original.apply(this, arguments);
            };
        }
    }, { bytes, blockMigration, origin });
    const page = await context.newPage();
    await page.goto(origin);
    return { page, context, errors };
}

function rawFiles(page, bytes) {
    return page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(bytes));
}

function snapshot(page) {
    return page.evaluate(() => ({
        roster: JSON.parse(localStorage.getItem('wft_students')),
        settings: JSON.parse(localStorage.getItem('wft_settings')),
        ids: Object.fromEntries(students.map(name => [name, wftStudentId(name)])),
        portfolio: getLocalPortfolioSnapshot(),
        writing: document.getElementById('studentWriting').value,
        selected: document.getElementById('studentSelect').value
    }));
}

function assertRegistry(state) {
    const ids = state.roster.map(name => state.ids[name]);
    assert.ok(ids.every(id => typeof id === 'string' && id.length > 0));
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(state.settings.studentIdentityVersion, 2);
    for (const name of state.roster) {
        assert.equal(state.settings.studentIdMap[name], state.ids[name]);
        assert.equal(state.settings.studentRecords.filter(r => r.displayName === name && r.studentId === state.ids[name]).length, 1);
        if (state.portfolio[name]) assert.equal(state.portfolio[name].studentId, state.ids[name]);
    }
}

async function rename(page, from, to) {
    await page.evaluate(async ({ from, to }) => {
        wftTextInput = async () => to;
        wftConfirm = async () => true;
        await renameStudent(from);
    }, { from, to });
}

async function check(browser, name, exercise, bytes = legacyClass(), blockMigration = false) {
    const { context, page, errors } = await openClass(browser, bytes, blockMigration);
    try {
        await exercise(page, bytes);
        assert.deepEqual(errors, []);
        cases.push({ name, passed: true });
    } catch (error) {
        console.error(name, error);
        cases.push({ name, passed: false, error: error.message });
    } finally { await context.close(); }
}

(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        await check(browser, 'Migration preserves supplied IDs, legacy writing, photos, draft bytes and preferences', async (page, bytes) => {
            const migrated = await snapshot(page);
            assertRegistry(migrated);
            assert.equal(migrated.ids.Anya, 'portfolio-anya');
            assert.equal(migrated.ids.Finley, 'legacy-finley');
            assert.deepEqual(migrated.settings.keepPreference, { untouched: true });
            assert.equal(migrated.portfolio.Anya.sessions[0].images[0].driveFileId, 'synthetic-photo');
            assert.equal(migrated.writing, 'The sun lit the hills.  ');
            const { wft_settings, ...originals } = bytes;
            assert.deepEqual(await rawFiles(page, originals), originals);
            await page.reload();
            const reloaded = await snapshot(page);
            assertRegistry(reloaded);
            assert.deepEqual(reloaded.ids, migrated.ids);
            assert.deepEqual(reloaded.settings.studentRecords, migrated.settings.studentRecords);
            assert.deepEqual(await rawFiles(page, originals), originals);
        });
        await check(browser, 'Separate devices agree on the same legacy class and allocate distinct IDs for new enrollments', async (page, bytes) => {
            const other = await openClass(browser, bytes);
            try {
                const first = await snapshot(page);
                const second = await snapshot(other.page);
                assertRegistry(first);
                assertRegistry(second);
                assert.deepEqual(first.ids, second.ids);
                for (const tab of [page, other.page]) {
                    assert.equal(await tab.evaluate(() => addStudent('Robin')), 'Robin');
                }
                const a = await snapshot(page);
                const b = await snapshot(other.page);
                assertRegistry(a);
                assertRegistry(b);
                assert.notEqual(a.ids.Robin, b.ids.Robin);
                assert.deepEqual(other.errors, []);
            } finally { await other.context.close(); }
        });
        await check(browser, 'Rename and capitalization changes keep the original ID, sessions and draft while freeing the old label', async page => {
            const before = await snapshot(page);
            await rename(page, 'Anya', 'Anika');
            let current = await snapshot(page);
            assertRegistry(current);
            assert.equal(current.ids.Anika, before.ids.Anya);
            assert.equal(current.selected, 'Anika');
            assert.equal(current.writing, before.writing);
            assert.equal(current.portfolio.Anika.sessions[0].originalText, 'The bay was still.');
            assert.equal(current.portfolio.Anya, undefined);
            assert.equal(await page.evaluate(() => wftStudentId('Anya')), '');
            await rename(page, 'Anika', 'ANIKA');
            await page.reload();
            current = await snapshot(page);
            assertRegistry(current);
            assert.equal(current.ids.ANIKA, before.ids.Anya);
            assert.equal(current.writing, before.writing);
            assert.equal(current.portfolio.ANIKA.sessions[0].images[0].driveFileId, 'synthetic-photo');
            assert.equal(await page.evaluate(() => addStudent('Anya')), 'Anya');
            current = await snapshot(page);
            assertRegistry(current);
            assert.notEqual(current.ids.Anya, current.ids.ANIKA);
            assert.equal(current.writing, '');
            assert.equal(current.portfolio.Anya?.sessions.length || 0, 0);
        });
        await check(browser, 'Delete and reuse isolate a stale editor and bind new writing to the new student', async page => {
            const peer = await page.context().newPage();
            await peer.goto(origin);
            const prior = await snapshot(peer);
            assert.equal(prior.selected, 'Anya');
            assert.equal(prior.writing, 'The sun lit the hills.  ');
            await page.evaluate(async () => { wftConfirm = async () => true; await removeStudent('Anya'); });
            assert.equal(await page.evaluate(() => wftStudentId('Anya')), '');
            assert.equal(await page.evaluate(() => addStudent('Anya')), 'Anya');
            const replacement = await snapshot(page);
            assertRegistry(replacement);
            assert.notEqual(replacement.ids.Anya, prior.ids.Anya);
            assert.equal(replacement.writing, '');
            assert.equal(replacement.portfolio.Anya?.sessions.length || 0, 0);
            await peer.evaluate(async () => {
                document.getElementById('studentWriting').value = 'Text from the former owner';
                wftSaveWritingDraft(true);
                await navigator.locks.request(wftStoragePrefix + wftWritingDraftKey('Anya'), () => {});
            });
            const draft = await page.evaluate(() => wftReadDraft('Anya').record);
            assert.ok(!JSON.stringify(draft).includes('Text from the former owner'));
            await page.evaluate(() => saveStudentSession('Anya', { id: 'rain', originalText: 'Rain fell on the roof.' }));
            await page.reload();
            const restored = await snapshot(page);
            assertRegistry(restored);
            assert.equal(restored.ids.Anya, replacement.ids.Anya);
            assert.equal(restored.writing, '');
            assert.deepEqual(restored.portfolio.Anya.sessions.map(s => s.originalText), ['Rain fell on the roof.']);
            assert.equal(restored.portfolio.Rae.sessions[0].originalText, 'A boat crossed the river.');
        });
        await check(browser, 'A stale tab cannot publish a draft when only the student ID changed', async page => {
            const peer = await page.context().newPage();
            await peer.goto(origin);
            const original = await snapshot(peer);
            assert.equal(original.selected, 'Finley');
            assert.equal(original.ids.Finley, 'legacy-finley');
            // Simulate a new roster arriving before a draft-generation update.
            await page.evaluate(() => {
                const settings = JSON.parse(localStorage.getItem('wft_settings'));
                settings.studentIdMap.Finley = 'replacement-finley';
                settings.studentRecords.find(r => r.displayName === 'Finley').studentId = 'replacement-finley';
                localStorage.setItem('wft_settings', JSON.stringify(settings));
            });
            const attempt = await peer.evaluate(async () => {
                const key = wftWritingDraftKey('Finley');
                document.getElementById('studentWriting').value = 'Unsent draft from the prior class';
                const saved = wftSaveWritingDraft(true);
                await navigator.locks.request(wftStoragePrefix + key, () => {});
                return { saved, owner: wftStudentId('Finley'), raw: localStorage.getItem(key) };
            });
            assert.equal(attempt.owner, 'replacement-finley');
            assert.equal(attempt.saved, false);
            assert.equal(attempt.raw, null);
        }, { ...legacyClass(), wft_selectedStudent: 'Finley' });
        await check(browser, 'Reload between restoration history and roster sync preserves the previous owner separately', async page => {
            await page.evaluate(async () => {
                const before = getDeletionsData(), log = structuredClone(before);
                log.restoredStudents['student:anya'] = {studentName:'Anya', restoredAt:new Date().toISOString(),
                    previousStudentId:wftStudentId('Anya'), studentId:'new-owner'};
                // A deletion for another child with the same session key is not proof of recovery.
                log.deletedSessions[getDeletedSessionKey('Anya','bay')] = {studentName:'Anya', studentId:'unrelated',
                    sessionId:'bay', deletedAt:new Date().toISOString(), type:'session'};
                await acceptRemoteRosterHistory(before, log);
            });
            await page.reload();
            const after = await page.evaluate(() => {
                preflightWftRequiredStorage();
                return [wftStudentId('Anya'), getLocalPortfolioSnapshot().Anya?.sessions.length || 0,
                    Array.from(wftLocal.keys()).some(key => key.startsWith(WFT_RECOVERED_PREFIX) && wftLocal.getItem(key).includes('The bay was still.'))];
            });
            assert.deepEqual(after, ['new-owner',0,true]);
        });
        await check(browser, 'Old move markers never hide a new student’s writing with a matching session key', async page => {
            await rename(page, 'Anya', 'Alba');
            const result = await page.evaluate(() => {
                if (!addStudent('Anya')) throw Error('Cannot add replacement student');
                saveStudentSession('Anya',{id:'bay',originalText:'This is a new paper.'});
                const log = getDeletionsData(), key = JSON.stringify(['Anya','bay']);
                const before = getLocalPortfolioSnapshot();
                const retained = () => applyDeletionsToPortfolio(before,log).Anya.sessions[0]?.originalText;
                const owner = log.sessionMoves[key].studentId;
                const marked = retained();
                delete log.sessionMoves[key].studentId;
                const linked = retained();
                delete log.restoredStudents['student:anya'].previousStudentId;
                log.sessionMoves[key].movedAt = '2020-01-01T00:00:00.000Z';
                return [owner, marked, linked, retained()];
            });
            assert.deepEqual(result,['portfolio-anya','This is a new paper.','This is a new paper.','This is a new paper.']);
        });
        for (const action of ['remove', 'rename', 'clear']) {
            await check(browser, 'Changing only the ID during confirmation blocks ' + action, async page => {
                const result = await page.evaluate(async action => {
                    const original = localStorage.wft_portfolio;
                    const seen = wftStudentId('Rae');
                    let changed = false;
                    wftTextInput = async () => 'Raya';
                    wftConfirm = async () => {
                        const settings = getRawSettings();
                        settings.studentRecords.find(r => r.studentId === seen).studentId = 'another-rae';
                        settings.studentIdMap.Rae = 'another-rae';
                        localStorage.wft_settings = JSON.stringify(settings);
                        changed = true;
                        return true;
                    };
                    if (action === 'remove') await removeStudent('Rae');
                    if (action === 'rename') await renameStudent('Rae');
                    if (action === 'clear') await clearAllStudents();
                    return [changed, students.includes('Rae'), localStorage.wft_portfolio === original,
                        isStudentDeletedByTombstone('Rae',getDeletionsData())];
                }, action);
                assert.deepEqual(result, [true,true,true,false]);
            });
        }
        for (const extra of [false, true, 'unbound', 'deleted-legacy']) {
            await check(browser, extra === 'deleted-legacy' ? 'Accounted legacy Drive writing stays deleted' : extra === 'unbound' ? 'Ownerless stale Drive writing cannot be inherited' : extra ? 'Late writing from a retired ID blocks automatic replacement' :
                'An accounted-for Drive copy does not block a new student with the same name', async page => {
                const result = await page.evaluate(async extra => {
                    wftConfirm = async () => true;
                    let cloud = getLocalPortfolioSnapshot();
                    if (extra && extra !== "deleted-legacy") cloud.Anya.sessions.push({ id: 'offline', studentId: cloud.Anya.studentId, originalText: 'Offline writing' });
                    if (typeof extra === 'string') {
                        delete cloud.Anya.studentId;
                        cloud.Anya.sessions.forEach(session => delete session.studentId);
                    }
                    await removeStudent('Anya');
                    if (students.includes('Anya') || addStudent('Anya') !== 'Anya') throw Error('Could not replace the student');
                    saveStudentSession('Anya', { id: 'fresh', originalText: 'New writing' });
                    const uploads = [];
                    findWftFilesByNamePromise = async () => [{ id: 'test-file' }];
                    downloadWftJsonFilePromise = async () => structuredClone(cloud);
                    uploadWftJsonFilePromise = async (name, value) => {
                        cloud = structuredClone(value);
                        uploads.push(name);
                        return 'test-file';
                    };
                    let rejected = false;
                    try { await syncWftPortfolioIfNeeded('test-student-id'); }
                    catch (e) { if (e.wftIdentity || e.ownershipConflict) rejected = true; else throw e; }
                    return { rejected, uploads, cloud: cloud.Anya, current: getLocalPortfolioSnapshot().Anya };
                }, extra);
                assert.notEqual(result.current.studentId, 'portfolio-anya');
                assert.deepEqual(result.current.sessions.map(s => s.id), ['fresh']);
                assert.equal(result.rejected, !!extra && extra !== 'deleted-legacy');
                if (result.rejected) {
                    assert.equal(result.uploads.length, 0);
                    assert.deepEqual(result.cloud.sessions.map(s => s.id), ['bay', 'offline']);
                } else {
                    assert.equal(result.uploads.length, 1);
                    assert.equal(result.cloud.studentId, result.current.studentId);
                    assert.deepEqual(result.cloud.sessions.map(s => s.id), ['fresh']);
                }
            });
        }
        await check(browser, 'Full browser storage preserves migration inputs and allows a clean retry', async (page, bytes) => {
            assert.equal(await page.evaluate(() => window.attemptedMigration), true);
            assert.deepEqual(await rawFiles(page, bytes), bytes);
            await page.evaluate(() => sessionStorage.setItem('allowRetry', '1'));
            await page.reload();
            const current = await snapshot(page);
            assertRegistry(current);
            assert.equal(current.ids.Anya, 'portfolio-anya');
            assert.equal(current.ids.Finley, 'legacy-finley');
            assert.equal(current.writing, 'The sun lit the hills.  ');
        }, legacyClass(), true);
        const retired = legacyClass();
        const stale = JSON.parse(retired.wft_settings);
        stale.studentIdMap.Sam = 'retired-sam';
        stale.studentRecords = [{ displayName: 'Sam', studentId: 'retired-sam', legacyNameKeys: ['Sam'] }];
        retired.wft_settings = JSON.stringify(stale);
        retired.wft_deletions = JSON.stringify({ schemaVersion: 2,
            deletedStudents: { 'student:sam': { studentName: 'Sam', studentId: 'retired-sam', deletedAt: '2026-11-01T00:00:00Z' } },
            restoredStudents: {}, deletedSessions: {}, records: [] });
        await check(browser, 'Legacy deletion history retires an ID still present in old settings', async page => {
            const before = await snapshot(page);
            assert.equal(await page.evaluate(() => addStudent('Sam')), 'Sam');
            await page.reload();
            const current = await snapshot(page);
            assertRegistry(current);
            assert.notEqual(current.ids.Sam, 'retired-sam');
            for (const name of before.roster) assert.equal(current.ids[name], before.ids[name]);
        }, retired);
        for (const deleted of [false, true]) {
            const bytes = legacyClass();
            const existing = JSON.parse(bytes.wft_portfolio);
            existing.Sam = { studentId: 'unlisted-sam', sessions: [{ id: 'nest', originalText: 'A nest in the oak.' }] };
            bytes.wft_portfolio = JSON.stringify(existing);
            if (deleted) bytes.wft_deletions = retired.wft_deletions;
            await check(browser, 'Enrollment cannot claim an unlisted portfolio ' + (deleted ? 'with a different deletion ID' : 'without deletion history'), async page => {
                const before = await rawFiles(page, bytes);
                assert.equal(before.wft_portfolio, bytes.wft_portfolio);
                assert.notEqual(await page.evaluate(() => addStudent('Sam')), 'Sam');
                assert.deepEqual(await rawFiles(page, bytes), before);
                assert.ok(!(await page.evaluate(() => students.includes('Sam'))));
            }, bytes);
        }
        await check(browser, 'Rename failure rolls back the directory with the roster, draft and portfolio', async (page, bytes) => {
            const keys = { ...bytes, wft_deletions: null, 'wft_writing_draft_v1:Anika': null };
            const before = await rawFiles(page, keys);
            await page.evaluate(() => {
                const original = Storage.prototype.setItem;
                Storage.prototype.setItem = function(key, raw) {
                    if (this === localStorage && key === 'wft_settings' && JSON.parse(raw).studentIdMap?.Anika) {
                        window.failedRename = true;
                        throw new DOMException('Simulated quota', 'QuotaExceededError');
                    }
                    return original.apply(this, arguments);
                };
            });
            await rename(page, 'Anya', 'Anika');
            assert.equal(await page.evaluate(() => window.failedRename), true);
            assert.deepEqual(await rawFiles(page, keys), before);
            await page.reload();
            const current = await snapshot(page);
            assertRegistry(current);
            assert.equal(current.ids.Anya, 'portfolio-anya');
            assert.equal(current.ids.Anika, undefined);
            assert.equal(current.writing, 'The sun lit the hills.  ');
        });
        for (const [label, id] of [['disagreeing portfolio and roster IDs', 'different-id'], ['one ID shared by distinct students', 'portfolio-anya']]) {
            const bytes = legacyClass();
            const settings = JSON.parse(bytes.wft_settings);
            settings.studentIdMap[id === 'different-id' ? 'Anya' : 'Finley'] = id;
            bytes.wft_settings = JSON.stringify(settings);
            await check(browser, 'Migration refuses ' + label, async page => {
                const blocked = await page.evaluate(() => {
                    try {
                        getLocalPortfolioSnapshot();
                        return !wftStudentId('Anya') && !!window.wftIdentityFailure;
                    } catch (e) { return !!window.wftIdentityFailure; }
                });
                assert.ok(blocked);
                assert.deepEqual(await rawFiles(page, bytes), bytes);
            }, bytes);
        }
    } finally { await browser.close(); }
    if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify({ cases }, null, 2));
    console.log('Student identity migration', cases.filter(c => c.passed).length, 'of', cases.length, 'passed');
    if (cases.some(c => !c.passed)) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
