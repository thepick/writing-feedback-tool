const assert = require('node:assert/strict');

module.exports = function stressCases({open, snapshot, reload, saveEssay}) {

    // The two browsers share versioned files, not localStorage. Delay the
    // selected read or write until the other browser has committed an edit.
    function sharedDrive(initial) {
        const data = structuredClone(initial);
        const revisions = new Map(), writes = [];
        const version = key => String(revisions.get(key) || 1);
        let fault;
        async function connect(page) {
            if (!await page.evaluate(() => typeof syntheticDrive === 'function')) {
                await page.exposeFunction('syntheticDrive', async (action,key,body,match) => {
                    if (fault && fault.action === action && fault.key === key) {
                        fault = null;
                        throw Error('Connection interrupted at ' + key);
                    }
                    const rev = version(key);
                    if (action === 'list') return Object.hasOwn(data,key) ? [{id:key,modifiedTime:rev}] : [];
                    if (action === 'read') return {data:data[key], rev};
                    assert.equal(action,'write');
                    if (match && match !== '"'+rev+'"') return {conflict:true};
                    data[key] = body;
                    revisions.set(key, Number(rev)+1);
                    writes.push({key,match});
                    return {id:key};
                });
            }
            await page.evaluate(() => {
                stopWftSyncPolling();
                scheduleWftCloudSync = checkDuplicateSyncFilesStatus = syncStateFromLegacyGoogleGlobals = () => {};
                WFT_PORTFOLIO_INDEX_V1 = false;
                wftSyncState.signedIn = true;
                wftSyncState.accessToken = driveAccessToken = 'synthetic-token';
                ensureDriveFolderPromise = async () => 'folder';
                ensureDriveFolder = callback => callback('folder');
                const key = name => name === WFT_SETTINGS_FILENAME ? 'settings' :
                    name === WFT_DELETIONS_FILENAME ? 'history' : name === WFT_PORTFOLIO_FILENAME ? 'portfolio' : name;
                findWftFilesByNamePromise = name => syntheticDrive('list', key(name));
                wftDriveFetch = async (url, options={}) => {
                    const id = new URL(url).pathname.split('/').pop();
                    if (!options.body) {
                        const result = await syntheticDrive('read',id);
                        return Response.json(result.data,{headers:{etag:'"'+result.rev+'"'}});
                    }
                    const parts = options.body.split('\r\n\r\n');
                    const file = options.method === 'POST' ? key(JSON.parse(parts[1].split('\r\n--')[0]).name) : id;
                    const content = JSON.parse(parts[2].split('\r\n--')[0]);
                    const result = await syntheticDrive('write', file, content, new Headers(options.headers).get('If-Match'));
                    if (result.conflict) throw Object.assign(Error('Precondition failed'),{status:412});
                    return Response.json(result);
                };
                window.runSync = async () => ({
                    ok:await syncWftNow('manual',{immediate:true}), error:wftSyncState.lastError?.message,
                    status:document.getElementById('driveSyncTextHeader').textContent,
                    receipt:!!wftLocal.getItem('wft_portfolio_upload')
                });
            });
        }
        return { data, connect, writes, interrupt(action,key) {fault={action,key};} };
    }

    async function twoDevices(browser) {
        const a = await open(browser,{});
        await a.evaluate(()=>addStudent('Mira'));
        const drive = sharedDrive(await snapshot(a));
        const state = await a.evaluate(()=>({...localStorage}));
        const b = await open(browser,state);
        await drive.connect(a);
        await drive.connect(b);
        return {a,b,drive};
    }
    const fullSync = p => p.evaluate(()=>runSync());
    async function overlap(browser, stream, atWrite = false) {
        const {a,b,drive}=await twoDevices(browser);
        const method = {history:'syncWftDeletionsIfNeeded', settings:'syncWftSettingsIfNeeded', portfolio:'syncWftPortfolioIfNeeded'}[stream];
        if (stream === 'portfolio') {
            await saveEssay(a,'Mira','left','The hill was steep.');
            await saveEssay(b,'Mira','right','The lake was still.');
        } else {
            await a.evaluate(()=>addStudent('Ari'));
            await b.evaluate(()=>addStudent('Bea'));
        }
        await a.evaluate(({method, stream, atWrite})=>{
            const fetchFile = wftDriveFetch;
            wftDriveFetch = async (...args)=>{
                const selected = new URL(args[0]).pathname.endsWith('/'+stream);
                if (!selected || !!args[1]?.body !== atWrite) return fetchFile(...args);
                wftDriveFetch = fetchFile;
                const result = atWrite ? null : await fetchFile(...args);
                await new Promise(resolve=>{window.resumeRead=resolve;});
                return atWrite ? fetchFile(...args) : result;
            };
            window.pendingSync = window[method]('manual').then(()=>null,e=>e.message);
        },{method,stream,atWrite});
        await a.waitForFunction(()=>typeof window.resumeRead==='function');
        await b.evaluate(method=>window[method]('manual'),method);
        const afterPeer=structuredClone(drive.data[stream]);
        const error=await a.evaluate(()=>{resumeRead();return pendingSync;});
        assert.match(error || '',atWrite ? /precondition/i : /changed/i);
        assert.deepEqual(drive.data[stream],afterPeer);
        assert.deepEqual(drive.writes,[{key:stream,match:'"1"'}]);
        await a.evaluate(method=>window[method]('manual'),method);
        assert.equal(drive.writes.at(-1).match,'"2"');
        if (stream === 'history') {
            assert.deepEqual(Object.keys(drive.data.history.restoredStudents).sort(),['student:ari','student:bea','student:mira']);
        } else if (stream === 'settings') {
            assert.deepEqual(drive.data.settings.students.slice().sort(),['Ari','Bea','Mira']);
        } else {
            assert.deepEqual(drive.data.portfolio.Mira.sessions.map(s=>s.originalText).sort(),['The hill was steep.','The lake was still.']);
            assert.ok(drive.data.portfolio.Mira.sessions.every(s=>s.studentId===drive.data.settings.studentIdMap.Mira));
        }
        await Promise.all([a,b].map(p=>p.context().close()));
    }

    async function synced(p) {
        const result = await fullSync(p);
        assert.equal(result.ok,true,result.error || result.status);
        assert.equal(result.receipt,false,'Successful sync left a retry pending');
    }
    const target = (page,value) => page.evaluate(value=>{
        document.getElementById('targetWordCount').value=value;
        saveSettingsToLocalStorage();
    },value);

    async function offline(browser, mode) {
        const {a,b,drive}=await twoDevices(browser);
        await a.context().setOffline(true);
        if (mode === 'preference') await target(a,'349');
        else await a.evaluate(()=>addStudent('Ari'));
        if (mode === 'writing') await saveEssay(a,'Ari','off','My train ran late.');
        const off=await fullSync(a);
        assert.equal(off.ok,false);
        assert.match(off.status,/offline/i);
        assert.equal(drive.writes.length,0);
        await b.evaluate(()=>addStudent('Bea'));
        if (mode !== 'preference') await target(b,'305');
        await synced(b);
        await a.context().setOffline(false);
        await reload(a);
        await drive.connect(a);
        await synced(a);
        const reader=await open(browser,{});
        await drive.connect(reader);
        await synced(reader);
        const expected=mode==='preference'?['Bea','Mira']:['Ari','Bea','Mira'];
        for (const state of [drive.data,await snapshot(a),await snapshot(reader)]) {
            assert.deepEqual(state.settings.students.slice().sort(),expected);
            assert.equal(state.settings.targetWordCount,mode==='preference'?'349':'305');
            for (const name of expected) {
                const id = state.settings.studentIdMap[name];
                assert.ok(id);
                assert.equal(id,state.history.restoredStudents['student:'+name.toLowerCase()].studentId);
            }
            if (mode==='writing') {
                assert.deepEqual(state.portfolio.Ari.sessions.map(s=>[s.originalText,s.studentId]),
                    [['My train ran late.',state.settings.studentIdMap.Ari]]);
            }
        }
        if (mode!=='writing') assert.ok(!drive.writes.some(w=>w.key==='portfolio'));
        await Promise.all([a,b,reader].map(p=>p.context().close()));
    }

    async function interrupted(browser,stage,writing) {
        const {a,b,drive}=await twoDevices(browser);
        await a.evaluate(()=>addStudent('Ari'));
        if (writing) await saveEssay(a,'Ari','new','A storm covered the town.');
        if (stage==='readback') {
            await a.evaluate(()=>{
                const write=uploadWftJsonFilePromise;
                uploadWftJsonFilePromise=async (...args)=>{
                    const result=await write(...args);
                    if (args[0]===WFT_PORTFOLIO_FILENAME) downloadWftJsonFilePromise=async()=>{throw Error('Interrupted readback');};
                    return result;
                };
            });
        } else drive.interrupt('read',stage);
        const first=await fullSync(a);
        assert.equal(first.ok,false);
        assert.match(first.error,new RegExp(stage));
        assert.ok(first.receipt,'The edit must survive closing the tab');
        await reload(a);
        await drive.connect(a);
        await synced(a);
        await synced(b);
        const state=await snapshot(b);
        assert.deepEqual(state.settings.students.slice().sort(),['Ari','Mira']);
        const id=state.settings.studentIdMap.Ari;
        assert.ok(id && id===state.history.restoredStudents['student:ari'].studentId);
        if (writing) assert.deepEqual(state.portfolio.Ari.sessions.map(s=>[s.studentId,s.originalText]),[[id,'A storm covered the town.']]);
        assert.equal(drive.writes.filter(w=>w.key==='portfolio').length,writing?1:0);
        await Promise.all([a,b].map(p=>p.context().close()));
    }

    async function acknowledgedPreference(browser) {
        const {a,b,drive}=await twoDevices(browser);
        await target(a,'349');
        drive.interrupt('read','portfolio');
        const first=await fullSync(a);
        assert.equal(first.ok,false);
        assert.match(first.error,/portfolio/);
        assert.equal(drive.data.settings.targetWordCount,'349');
        await synced(b);
        await target(b,'305');
        await synced(b);
        assert.equal(drive.data.settings.targetWordCount,'305');
        await reload(a);
        await drive.connect(a);
        await synced(a);
        assert.equal(drive.data.settings.targetWordCount,'305','A retry replayed an already accepted edit');
        assert.equal((await snapshot(a)).settings.targetWordCount,'305');
        await Promise.all([a,b].map(p=>p.context().close()));
    }

    async function localOnlyWriting(browser) {
        const {a,b,drive}=await twoDevices(browser);
        await saveEssay(a,'Mira','private','This copy belongs on this device.');
        // Simulate local writing with no upload requested, and no cloud portfolio.
        delete drive.data.portfolio;
        await a.evaluate(()=>wftLocal.removeItem('wft_portfolio_upload'));
        await reload(a);
        await drive.connect(a);
        await target(a,'349');
        await a.evaluate(()=>disconnectWftTab(true));
        await reload(a);
        await drive.connect(a);
        const result=await fullSync(a);
        assert.equal(drive.data.settings.targetWordCount,'349');
        assert.equal(drive.data.portfolio,undefined,'A preference retry must not authorize a writing upload');
        assert.equal(result.ok,false);
        assert.match(result.error,/only on this device/);
        assert.equal((await snapshot(a)).portfolio.Mira.sessions[0].originalText,'This copy belongs on this device.');
        await Promise.all([a,b].map(p=>p.context().close()));
    }

    async function gradeOwner(browser, sameDevice, grade=7) {
        const {a,b,drive}=await twoDevices(browser);
        const setGrade=(page,name,grade)=>page.evaluate(({name,grade})=>{
            selectedStudent=name;
            document.getElementById('gradeLevelSelect').value=String(grade);
            onGradeLevelChanged('student',true);
        },{name,grade});
        await a.evaluate(()=>addStudent('Bea'));
        await setGrade(a,'Mira',6);
        await synced(a);
        assert.equal(drive.data.settings.gradeOverrideOwner,'Mira');
        const peer=sameDevice ? await a.context().newPage() : b;
        if (sameDevice) {
            await peer.goto(a.url());
            await peer.waitForFunction(()=>window.wftWritingDraft);
            await drive.connect(peer);
        } else await synced(peer);
        await setGrade(peer,'Bea',8);
        await synced(peer);
        assert.equal(drive.data.settings.gradeOverrideOwner,'Bea');
        await setGrade(a,'Mira',grade);
        if (grade===8) {
            await reload(a);
            await drive.connect(a);
        }
        await synced(a);
        const settings=drive.data.settings;
        assert.equal(settings.studentGradeLevelOverride,true);
        assert.equal(settings.gradeLevel,grade);
        assert.equal(settings.gradeOverrideOwner,'Mira');
        assert.equal(settings.gradeOverrideOwnerId,settings.studentIdMap.Mira);
        await Promise.all([a,b].map(p=>p.context().close()));
    }

    async function staleForm(browser, action) {
        const {a,b,drive}=await twoDevices(browser);
        if (action==='close') {
            await synced(a);
            await target(b,'349');
            await synced(b);
            assert.equal(drive.data.settings.targetWordCount,'349');
            await a.evaluate(()=>{openSettingsDrawer();closeSettingsDrawer();});
            assert.equal(await a.evaluate(()=>wftSyncState.pendingSettingsPush),false,'No edit should be queued');
        } else {
            const tab=await a.context().newPage();
            await tab.goto(a.url());
            await tab.waitForFunction(()=>window.wftWritingDraft);
            await drive.connect(tab);
            await target(tab,'349');
            if (action==='hide') await a.evaluate(()=>saveWftLocalSnapshotsBeforeHide());
            else await a.evaluate(()=>{
                const box=document.getElementById('assessScriptQuality');
                box.checked=true;
                saveSettingsToLocalStorage();
            });
            assert.equal(await a.evaluate(()=>JSON.parse(wftLocal.getItem('wft_settings')).targetWordCount),'349');
        }
        await synced(a);
        assert.equal(drive.data.settings.targetWordCount,'349');
        if (action==='checkbox') assert.equal(drive.data.settings.assessScriptQuality,true);
        await Promise.all([a,b].map(p=>p.context().close()));
    }

    async function tabDuringSync(browser, stream) {
        const {a,b,drive}=await twoDevices(browser);
        await target(b,'305');
        await synced(b);
        const tab=await a.context().newPage();
        await tab.goto(a.url());
        await tab.waitForFunction(()=>window.wftWritingDraft);
        await drive.connect(tab);
        await a.evaluate(stream=>{
            const read=downloadWftJsonFilePromise;
            downloadWftJsonFilePromise=async (...args)=>{
                const value=await read(...args);
                if (args[0]===stream) {
                    downloadWftJsonFilePromise=read;
                    await new Promise(resolve=>{window.resumeRead=resolve;});
                }
                return value;
            };
        },stream);
        const pending=fullSync(a);
        await a.waitForFunction(()=>typeof window.resumeRead==='function');
        await target(tab,'349');
        await a.evaluate(()=>resumeRead());
        assert.equal((await pending).ok,true);
        assert.equal(drive.data.settings.targetWordCount,'349');
        await reload(a);
        assert.equal((await snapshot(a)).settings.targetWordCount,'349');
        await Promise.all([a,b].map(p=>p.context().close()));
    }

    return {
        parallelHistory: b=>overlap(b,'history'),
        parallelRoster: b=>overlap(b,'settings'),
        parallelWriting: b=>overlap(b,'portfolio'),
        offlineEnrollment: b=>offline(b,'roster'),
        offlineWriting: b=>offline(b,'writing'),
        offlinePreference: b=>offline(b,'preference'),
        interruptedEnrollmentHistory: b=>interrupted(b,'history',false),
        interruptedEnrollmentSettings: b=>interrupted(b,'settings',false),
        interruptedEssay: b=>interrupted(b,'portfolio',true),
        interruptedReadback: b=>interrupted(b,'readback',true),
        tabDuringSync: b=>tabDuringSync(b,'settings'),
        localOnlyWriting, acknowledgedPreference,
        conditionalRoster: b=>overlap(b,'settings',true),
        tabDuringPortfolio: b=>tabDuringSync(b,'portfolio'),
        hiddenTab: b=>staleForm(b,'hide'),
        checkboxTab: b=>staleForm(b,'checkbox'),
        unchangedDrawer: b=>staleForm(b,'close'),
        gradeOwnerTab: b=>gradeOwner(b,true),
        gradeOwnerDevice: b=>gradeOwner(b,false),
        sameGradeReload: b=>gradeOwner(b,true,8),
        ...require('./record-sequences.cjs')({open,reload,sharedDrive,synced})
    };
};
