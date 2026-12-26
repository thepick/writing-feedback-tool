// Fast, deterministic probes of the real portfolio filter, merge and publish
// guard. No browser, network, fixture downloads or installed packages needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const start = performance.now();
const source = ['00-storage-sync-patches', 'student-identity', 'writing-drafts', 'portfolio-export']
    .map(file => fs.readFileSync(path.join(__dirname, '../js/app', file + '.js'), 'utf8')).join('\n');
const app = vm.createContext({ WFT_LAMPORT_V1: false, WFT_TOMBSTONE_COMPACTION_V1: false,
    wftIdentityFailure: null, wftSignInOnly: false, getRawSettings: () => settings,
    getDeletionsData: () => history, getLocalPortfolioSnapshot: () => local });
for (const name of [
    'stableStringify','cloneWftJson','getWftHash','normalizePortfolioData','normalizePortfolioShape',
    'isWftPortfolioStudentKey','validateWftPortfolioShape','getEmptyDeletionsData','compactDeletions',
    'normalizeDeletionsData','getDeletedStudentKey','getDeletedSessionKey','getWftTombstoneTimeMs',
    'getWftDeletionRecords','isStudentSessionDeleted','isStudentDeletedByTombstone','moveMatchesStudent',
    'applyDeletionsToPortfolio','getSessionKey','getTimeMs','mergeSessionImageRefs','chooseNewerSession',
    'mergeWftPortfolios','rebuildWftPortfolioDerivedStats','portfolioOwnershipProblem','portfolioSyncProblem',
    'wftStudentId','checkedStudentId','studentIdentityConflict','priorLegacyOwner','legacyStudentId',
    'retiredStudentId','portfolioStudentId','alignStudentPortfolios','renamedStudentTarget','renameSourceId',
    'unaccountedStudentSessions','separationIndex','separatedPiece','sameRecoveryVersion',
    'getSessionOriginalText','excludeSeparatedWriting','assertPortfolioCoverage','retiredDriveWork'
]) {
    const from = source.indexOf('\nfunction ' + name + '(');
    const end = source.indexOf('\n}', from + 1);
    assert.ok(from >= 0 && end > from, 'Missing application function ' + name);
    vm.runInContext(source.slice(from, end + 2), app, { filename: name });
}

const stamp = '2026-01-01T12:00:00Z';
const essay = (id, studentId) => ({id, studentId, createdAt: stamp, originalText: 'Story ' + id});
const record = (studentId, ...ids) => ({studentId, sessions: ids.map(id => essay(id, studentId))});
let settings, history, local, checked = 0;
for (const [action, active, reuse] of [
    ['rename','Myra',false], ['rename','MIRA',false], ['rename','Mary',false],
    ['rename','Myra',true], ['rename','Mary',true], ['replace','Mira',false], ['remove','Mira',false]
]) {
    for (const order of ['local-first','remote-first']) {
        const phases = {rename:['none','after-history'], replace:['none','before-verify'], remove:['none']};
        for (const interrupted of phases[action]) {
            for (const prior of [false,true]) {
                for (const count of [1,3]) {
                    const scenario = JSON.stringify({action, active, reuse, order, interrupted, prior, count});
                    const ids = Array.from({length:count}, (_,i) => 'late-' + i);
                    history = app.getEmptyDeletionsData();
                    const removal = {studentName:'Mira', studentId:'old', deletedAt:stamp};
                    if (reuse) history.restoredStudents['student:mira'] = {studentName:'Mira', restoredAt:stamp,
                        studentId:'new', previousStudentId:'old'};
                    else if (action !== 'replace' && active !== 'MIRA') history.deletedStudents['student:mira'] = removal;
                    if (active === 'Mary') history.deletedStudents['student:myra'] = {...removal,studentName:'Myra'};
                    if (action !== 'remove') history.restoredStudents['student:'+active.toLowerCase()] = {
                        studentName:active, restoredAt:stamp, studentId: action === 'rename' ? 'old' : 'new',
                        previousStudentId:action === 'replace' ? 'old' : undefined };
                    const remote = {Mira:record('old', ...ids), Seth:record('other','garden')};
                    local = { Seth:record('other','basil') };
                    if (prior) remote.Mira.sessions.push(essay('known','old'));
                    if (action === 'rename') {
                        local[active] = record('old','newer');
                        if (reuse) local.Mira = record('new','unrelated');
                        if (prior) {
                            const move = {studentId:'old',to:active,movedAt:stamp};
                            history.sessionMoves = { [JSON.stringify(['Mira','known'])]: {...move,to:active==='Mary'?'Myra':active} };
                            if (active==='Mary') history.sessionMoves[JSON.stringify(['Myra','known'])] = move;
                            local[active].sessions.push(essay('known','old'));
                            Object.assign(remote.Mira.sessions.at(-1), { updatedAt:'2026-01-02T12:00:00Z', originalText:'Revised on Drive' });
                            local[active].sessions.at(-1).images = [{imageId:'photo', pendingDriveUpload:true}];
                            remote.Mira.sessions.at(-1).images = [{imageId:'photo', driveFileId:'verified'}];
                        }
                    }
                    if (action === 'replace') local.Mira = record('new','newer');
                    settings = {studentIdMap:{Seth:'other'}};
                    if (interrupted === 'after-history' && action === 'rename') {
                        settings.studentIdMap.Mira = 'old';
                        assert.throws(()=>app.applyDeletionsToPortfolio(remote,history,{remote:true,review:new Map()}),/conflict/,scenario);
                        delete settings.studentIdMap.Mira;
                    }
                    if (action !== 'remove') settings.studentIdMap[active] = local[active].studentId;
                    if (reuse) settings.studentIdMap.Mira = 'new';
                    const review = new Map(), verified = new Map();
                    const filtered = app.applyDeletionsToPortfolio(remote,history,{remote:true,review});
                    const merged = order === 'local-first' ? app.mergeWftPortfolios(local,filtered) : app.mergeWftPortfolios(filtered,local);
                    const verify = () => app.assertPortfolioCoverage([remote],merged,history,verified);
                    if (action === 'replace') {
                        assert.deepEqual(Array.from(review.get('Mira'),s=>s.id),remote.Mira.sessions.map(s=>s.id),scenario);
                        if (interrupted === 'before-verify') assert.throws(verify,/missing/,scenario);
                        verified.set('checked',{work:app.retiredDriveWork('Mira',remote.Mira)});
                        assert.ok(merged.Mira.sessions.every(s=>s.studentId==='new'),scenario);
                    }
                    if (action === 'rename') assert.ok(ids.every(id=>merged[active].sessions.some(s=>s.id===id && s.studentId==='old')),scenario);
                    if (reuse) assert.deepEqual(Array.from(merged.Mira.sessions,s=>[s.id,s.studentId]),[['unrelated','new']],scenario);
                    if (action === 'rename' && prior) {
                        const updated = merged[active].sessions.find(s=>s.id==='known');
                        assert.equal(updated.originalText,'Revised on Drive',scenario);
                        assert.equal(updated.images[0].driveFileId,'verified',scenario);
                    }
                    if (action === 'remove') assert.ok(!merged.Mira,scenario);
                    verify();
                    if (action === 'rename' && prior) {
                        const incomplete = structuredClone(merged);
                        incomplete[active].sessions = incomplete[active].sessions.filter(s=>s.id!=='known');
                        assert.throws(()=>app.assertPortfolioCoverage([remote],incomplete,history,verified),/missing/,scenario);
                        // Duplicate Drive files are filtered without an interactive review.
                        const duplicate = app.applyDeletionsToPortfolio(remote,history,{remote:true});
                        assert.deepEqual(duplicate,filtered,scenario);
                        const legacy = structuredClone(remote);
                        delete legacy.Mira.sessions.at(-1).studentId;
                        const missingPhoto = structuredClone(merged);
                        missingPhoto[active].sessions.find(s=>s.id==='known').images = [];
                        assert.throws(()=>app.assertPortfolioCoverage([legacy],missingPhoto,history,verified),/photo/i,scenario);
                        app.assertPortfolioCoverage([legacy],merged,history,verified);
                    }
                    assert.equal(merged.Seth.sessions.length,2,scenario);
                    merged.Seth.sessions = merged.Seth.sessions.filter(s=>s.id!=='garden');
                    assert.throws(verify,/missing/,scenario);
                    checked++;
                }
            }
        }
    }
}
for (const tagged of [true,false]) for (const label of ['Mira','Myra']) {
    const held = essay('legacy',tagged?'old':undefined);
    const index = app.separationIndex([{work:[{name:'Mira', sessions:[held]}]}]);
    const active = {[label]:record('old','legacy','current')};
    assert.equal(app.excludeSeparatedWriting(active,index),true);
    assert.deepEqual(active[label].sessions.map(s=>s.id),['current']);
    assert.equal(app.excludeSeparatedWriting(active,index),false);
    const changed = {[label]:record('old','legacy')};
    changed[label].sessions[0].originalText = 'Revised version';
    if (tagged || label === 'Mira') assert.throws(()=>app.excludeSeparatedWriting(changed,index),/revision/);
    checked++;
}
// Never combine the owner from one archive and the revision from another.
for (const reversed of [false,true]) {
    const active = {Mira:record('original','shared-key')};
    const own = essay('shared-key','original');
    own.originalText = 'Earlier draft';
    const other = essay('shared-key','different');
    const copies = [own,other].map(piece=>({work:[{name:'Mira',sessions:[piece]}]}));
    if (reversed) copies.reverse();
    const index = app.separationIndex(copies);
    assert.throws(()=>app.excludeSeparatedWriting(structuredClone(active),index),/revision/);
    assert.throws(()=>app.assertPortfolioCoverage([active],{},app.getEmptyDeletionsData(),copies),/missing/);
    checked++;
}
console.log('Passed',checked,'generated ownership checks in',Math.round(performance.now()-start),'ms');
