const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), JSZip = require('jszip');
const localApp = require('./support/local-app-route');
const root = path.resolve(__dirname, '..');
const url = 'http://127.0.0.1:8765/';
const cases = [], errors = [], dialogs = [], writes = [];
const nora = 'Nora Moss', mia = 'Mia Reed', lena = 'Lena Fern';
const story = (id, originalText) => ({sessions:[{id,originalText,createdAt:'2026-12-18T00:00:00Z',images:[]}]});
const accounts = {
    A: {},
    B: {
        'wft-settings.json': {students:[nora, mia, lena]},
        'wft-portfolio.json': {
            [nora]: {...story('sea','Nora saw the sea.'),studentId:'sea-student'},
            [mia]: story('kite','Mia saw a kite.'),
            [lena]: story('seal','Lena saw a seal.')
        }
    }
};
function pass(name) {
    assert.deepEqual(errors, []);
    cases.push({name, passed:true});
    console.log('PASS', name);
}

(async () => {
    const browser = await chromium.launch({channel:'msedge',headless:true});
    async function newDevice() {
        const context = await browser.newContext({viewport:{width:320,height:840},reducedMotion:'reduce'});
        await context.route('**/*', r => localApp(r,root));
        await context.route('**/jszip@3.10.2/dist/jszip.min.js', r=>r.fulfill({
            path:require.resolve('jszip/dist/jszip.min.js'),contentType:'application/javascript'
        }));
        context.on('page', p=>{
            p.setDefaultTimeout(12000);
            p.on('pageerror', e=>errors.push(e.message));
            p.on('dialog', async d=>{dialogs.push(d.message());await d.dismiss();});
        });
        await context.exposeFunction('readFileForTest',(id,n)=>accounts[id][n] || null);
        await context.exposeFunction('writeFileForTest',(id,n,v)=>{
            writes.push([id,n]);accounts[id][n]=v;return n;
        });
        // Keep the app's actual sign-in completion, reload, merge and save paths.
        await context.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{
            if (document.readyState === 'loading' || window !== window.top || location.origin !== 'http://127.0.0.1:8765') return;
            const profile = id=>({id,name:'Teacher '+id,email:id+'@example.test'});
            window.originalEnsure = GoogleDriveMigration.ensure;
            GoogleDriveMigration.ensure = async (_,id)=>({user:profile(id)});
            const originalFetch=fetch;
            fetch = async (url,options)=>String(url).startsWith('data:') ? originalFetch(url,options) : String(url).includes('/userinfo')
                ? (sessionStorage.failCheck ? Response.json({}, {status:503}) : Response.json(profile(options.headers.Authorization.slice(7))))
                : Response.json({});
            stopWftSyncPolling();
            scheduleWftCloudSync = startWftSyncPolling = checkDuplicateSyncFilesStatus = ()=>{};
            ensureDriveFolderPromise = async ()=>'mockFolder';
            findWftFilesByNamePromise = async n=>await readFileForTest(driveAccessToken,n)
                ? [{id:n,name:n,modifiedTime:'2026-12-20T00:00:00Z'}] : [];
            downloadWftJsonFilePromise = n=>readFileForTest(driveAccessToken,n);
            uploadWftJsonFilePromise = (n,v)=>writeFileForTest(driveAccessToken,n,v);
        }));
        return context;
    }
    const context = await newDevice();
    let p = await context.newPage();
    const el = id=>p.locator('#'+id), click=id=>el(id).click();
    const ok = ()=>p.locator('.wft-confirm-ok').click();
    const ready = ()=>p.waitForFunction(()=>window.wftWritingDraft);
    const login = id=>p.evaluate(id=>finishWftGoogleSignInWithAccessToken(id,3600,'','test'),id);
    const connected = async id=>{
        try {
            await p.waitForFunction(id=>window.googleUser?.id===id && wftSyncState.lastPollAt && !wftSyncState.isSyncing,id);
        } catch(error) {
            // Deliberately omit account IDs, request objects, tokens, DOM text and student work.
            const state=await p.evaluate(id=>({
                accountMatches:window.googleUser?.id===id,
                signedIn:!!window.wftSyncState?.signedIn,
                pollingStarted:!!window.wftSyncState?.lastPollAt,
                syncing:!!window.wftSyncState?.isSyncing,
                awaitingIdentity:!!window.wftSyncState?.awaitingDriveIdentity,
                locked:!!window.wftWorkspaceLocked,
                pending:!!window.pendingPortfolioSync,
                confirmationOpen:!!document.querySelector('.wft-confirm-ok:not([hidden])')?.getClientRects().length
            }),id).catch(()=>({pageUnavailable:true}));
            console.error('Connection state',JSON.stringify(state));
            throw error;
        }
    };
    const logout = async ()=>{
        await p.evaluate(()=>handleGoogleSignOut());
        await p.waitForFunction(()=>!driveAccessToken);
        assert.ok(await el('workspaceGate').isVisible());
        assert.ok(!await el('portfolioTabBtn').isVisible());
        assert.ok(await p.evaluate(()=>{try { getActivePortfolioForExport();return false; } catch(e) {return /Sign in/.test(e.message);} }));
    };
    const switchTo = async id=>{
        await logout();
        await p.reload();
        await ready();
        assert.ok(await el('workspaceGate').isVisible());
        assert.deepEqual(await p.evaluate(()=>[students,studentWriting.value,Object.keys(getPortfolioData())]),[[],'',[]]);
        await login(id);
        await p.getByText('Switch Google accounts?',{exact:true}).waitFor();
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320);
        if(process.env.WFT_AUDIT_IMAGES) await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'switch.png')});
        await Promise.all([p.waitForEvent('load'),ok()]);
        await connected(id);
    };
    const admin = async ()=>{
        await click('adminTabBtn');
        if(!await el('studentNameInput').isVisible()) await click('toggleRosterBtn');
    };
    const add = async n=>{
        await el('studentNameInput').fill(n);
        await el('studentNameInput').press('Enter');
        await p.waitForFunction(n=>students.includes(n),n);
    };
    const remove = n=>p.locator('.student-item').filter({hasText:n}).locator('.btn-delete').click();
    const portfolio = async n=>{await click('portfolioTabBtn');await el('portfolioStudentSelect').selectOption(n);};
    const analyze = async (n,text)=>{
        await click('toolTabBtn');
        await el('studentSelect').selectOption(n);
        await el('studentWriting').fill(text);
        await click('analyzeBtn');
        await p.waitForFunction(()=>!isAnalyzing && latestAnalysisData);
    };
    const save = async ()=>{
        await click('syncPortfolioBtnBottom');
        await p.waitForFunction(()=>!manualSyncInProgress);
    };
    const sync = ()=>p.evaluate(()=>syncWftNow('manual',{immediate:true}));
    try {
        await p.goto(url);await ready();
        if(process.env.WFT_AUDIT_IMAGES) await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'first7.png')});
        assert.ok(await el('setupStudentAction').isVisible());
        assert.ok(!await el('studentSelect').isVisible());
        assert.equal(await p.getByText('Add them in Teacher Admin').isVisible(),false);
        await click('setupStudentAction');
        assert.equal(await p.evaluate(()=>document.activeElement.id),'studentNameInput');
        await add(nora);await add(mia);
        await analyze(nora,'I found a red rock.');
        assert.equal(await el('practicePrompt').innerText(),'Where did you find the rock?');
        assert.doesNotMatch(await el('reportContent').innerText(),/Your Writing Strength|Grow Goal|Overall score/i);
        assert.ok(await el('studentSelect').isVisible());
        if(process.env.WFT_AUDIT_IMAGES) await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'practice7.png')});
        pass('First use offers one roster action and practice leads with the original and one revision question');
        await login('A');
        await p.getByText('Connect this class to Google Drive?',{exact:true}).waitFor();
        await p.keyboard.press('Escape');
        await p.waitForFunction(()=>driveSyncTextHeader.textContent.includes('Class kept'));
        assert.deepEqual(writes,[]);
        assert.equal(await p.evaluate(()=>localStorage.getItem(WFT_PRIMARY_OWNER)),null);
        // Simulate pre-upgrade data with no active receipt or saved owner.
        assert.ok(await p.evaluate(()=>wftLocal.keys().includes('wft_students')));
        await el('imageUploadInput').setInputFiles(path.join(root,'apple-touch-icon.png'));
        await p.waitForFunction(()=>selectedImages.length && !isPreparingImages);
        await login('B');await p.locator('.wft-confirm-alternative').click();
        await p.getByText('Finish photo changes first',{exact:true}).waitFor();
        const bounds = await p.locator('.wft-confirm-dialog').boundingBox();
        assert.ok(bounds.y>=0 && bounds.y+bounds.height<=840 && bounds.width<=320);
        if(process.env.WFT_AUDIT_IMAGES) await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'photos7.png')});
        await ok();
        assert.ok(await p.evaluate(()=>ocrPanel.open && selectedImages.length===1 && document.activeElement===ocrPanel.querySelector('summary')));
        await p.reload();await ready();
        pass('A blocked account switch explains the photo issue in view and returns focus to the photos');
        await login('B');
        await p.getByText('Connect this class to Google Drive?',{exact:true}).waitFor();
        assert.match(await p.locator('.wft-confirm-body').innerText(),/Nora Moss/);
        if(process.env.WFT_AUDIT_IMAGES) await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'link.png')});
        await Promise.all([p.waitForEvent('load'),p.locator('.wft-confirm-alternative').click()]);
        await connected('B');
        assert.equal(await p.evaluate(()=>localStorage.getItem(WFT_PRIMARY_OWNER)),null);
        await logout();
        await Promise.all([p.waitForEvent('load'),click('returnToLocalClass')]);
        await ready();
        assert.deepEqual(await p.evaluate(()=>students.slice().sort()),[mia,nora]);
        pass('An unassigned legacy class can stay local while another account opens separately');
        const rosterTab = await context.newPage();
        await rosterTab.goto(url);await rosterTab.waitForFunction(()=>window.wftWritingDraft);
        await rosterTab.locator('#adminTabBtn').click();
        if (!await rosterTab.locator('#studentNameInput').isVisible()) await rosterTab.locator('#toggleRosterBtn').click();
        await rosterTab.getByRole('button',{name:'Manage Student'}).click();
        await rosterTab.locator('#wftManageStudentSelect').waitFor();
        await login('A');await ok();await connected('A');
        await rosterTab.locator('#workspaceGate').waitFor();
        assert.equal(await rosterTab.locator('#wftManageStudentSelect').count(),0);
        assert.doesNotMatch(await rosterTab.locator('body').innerText(),/Nora Moss|Mia Reed/);
        await rosterTab.close();
        pass('Connecting a class in another tab dismisses an open roster dialog and locks the original view');
        assert.match(await el('pendingOwner').innerText(),/Created while signed out/);
        await click('syncPortfolioBtnBottom');
        assert.match(await p.locator('.wft-confirm-body').innerText(),/Nora Moss.*A@example.test[\s\S]*red rock/);
        if(process.env.WFT_AUDIT_IMAGES) await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'review7.png')});
        await p.keyboard.press('Escape');
        assert.ok(!JSON.stringify(accounts.A).includes('red rock'));
        assert.ok(await p.evaluate(()=>getPendingPortfolioSync()?.createdWhileSignedOut));
        await click('syncPortfolioBtnBottom');await ok();
        await p.waitForFunction(()=>!manualSyncInProgress && !getPendingPortfolioSync());
        assert.ok(JSON.stringify(accounts.A).includes('red rock'));
        pass('Signed-out work needs explicit confirmation of excerpt, student and destination account before saving');
        await analyze(nora,'Nora saw a brown owl.');await save();
        await admin();await remove(mia);await ok();
        await p.waitForFunction(n=>!students.includes(n),mia);
        assert.equal(await sync(),true);
        assert.ok(accounts.A['wft-deletions.json'].deletedStudents['student:mia reed']);
        assert.equal(await p.evaluate(()=>wftLocal.getItem('wft_portfolio_upload')),null);
        pass('Existing local class requires explicit confirmation and owner survives a successful upload');

        await switchTo('B');
        assert.ok(await p.evaluate(n=>students.includes(n),mia));
        assert.ok(!accounts.B['wft-deletions.json']?.deletedStudents?.['student:mia reed']);
        assert.ok(!JSON.stringify(accounts.B).includes('brown owl'));
        assert.ok(!await p.evaluate(()=>wftLocal.keys().some(k=>wftLocal.getItem(k).includes('brown owl'))));
        pass('A synced student deletion cannot hide a namesake on the next account');
        const fresh = await context.newPage();
        await fresh.goto(url);await fresh.waitForFunction(()=>window.wftWritingDraft);
        await fresh.locator('#workspaceGate').waitFor();
        assert.deepEqual(await fresh.evaluate(()=>[students,studentWriting.value,Object.keys(getPortfolioData())]),[[],'',[]]);
        assert.equal(await fresh.locator('#exportSelectedStudentBtn').isVisible(),false);
        assert.equal(await fresh.locator('#studentWriting').isVisible(),false);
        if(process.env.WFT_AUDIT_IMAGES) await fresh.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'locked.png')});
        // Use the real account recovery dialog, with empty simulated Google
        // file lists, to verify it remains usable in front of the locked view.
        await fresh.evaluate(()=>{
            GoogleDriveMigration.ensure = window.originalEnsure;
            fetch = async url=>Response.json(String(url).includes('/userinfo')
                ? {id:'C',email:'teacher-c@example.test'} : {files:[]});
            finishWftGoogleSignInWithAccessToken('C',3600,'','test');
        });
        const recovery = fresh.getByRole('dialog',{name:'Keep your saved Google progress'});
        await recovery.waitFor();
        assert.ok(await recovery.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
        if (process.env.WFT_AUDIT_IMAGES) await fresh.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'recovery7.png')});
        await recovery.getByRole('button',{name:'Cancel sign-in'}).click();
        assert.ok(await fresh.locator('#workspaceSignIn').isVisible());
        assert.doesNotMatch(await fresh.locator('body').innerText(),/Nora Moss|Mia Reed/);
        await fresh.close();
        pass('Fresh tabs and signed-out linked classes cannot display, edit or export either teacher’s records');
        await portfolio(nora);
        const [download] = await Promise.all([p.waitForEvent('download'),click('exportSelectedStudentBtn')]);
        const files = await JSZip.loadAsync(fs.readFileSync(await download.path()));
        for (const file of Object.values(files.files)) if(!file.dir) {
            assert.doesNotMatch(await file.async('string'),/brown owl/);
        }
        const html = await files.file(/Portfolio\.html$/)[0].async('string');
        assert.ok(html.includes('Nora saw the sea.') && !html.includes('brown owl'));
        pass('A single-student ZIP includes only the active account’s writing');

        await analyze(lena,'We explored the beach.');await save();
        assert.match(JSON.stringify(accounts.B['wft-portfolio.json']),/explored the beach/);
        assert.doesNotMatch(JSON.stringify(accounts.B),/brown owl|student:mia reed/);
        await p.reload();await connected('B');
        assert.equal(await p.evaluate(()=>wftWorkspaceId),'B');
        assert.equal(await p.evaluate(()=>getPortfolioData()['Lena Fern'].sessions.length),2);
        assert.equal(await p.evaluate(()=>getPortfolioData()['Nora Moss'].studentId),'sea-student');
        assert.equal(accounts.B['wft-portfolio.json'][nora].studentId,'sea-student');
        pass('An ordinary save and verified reload stay inside the new account');

        await switchTo('A');
        assert.deepEqual(await p.evaluate(()=>students),[nora]);
        assert.match(await p.evaluate(()=>JSON.stringify(getPortfolioData())),/brown owl/);
        assert.doesNotMatch(JSON.stringify(accounts.A),/explored the beach|saw the sea/);
        pass('Returning to the first account restores its class and original writing');

        const guards = await p.evaluate(()=>{
            const first = {Nora:{studentId:'one',sessions:[]}}, other = {Nora:{studentId:'two',sessions:[]}};
            const markers=getEmptyDeletionsData();
            recordStudentDeletion('Nora',markers,'one');
            return [()=>mergeWftPortfolios(first,other),()=>applyDeletionsToPortfolio(other,markers)].map(fn=>{
                try {fn();return false;} catch(e){return !!e.ownershipConflict;}
            });
        });
        assert.deepEqual(guards,[true,true]);
        pass('Supplied student IDs survive normalization and conflicting IDs stop merges and deletions');
        await admin();await add(mia);
        const q = await context.newPage();await q.goto(url);await q.waitForFunction(()=>window.wftWritingDraft);
        await Promise.all([q.waitForEvent('load'),q.evaluate(()=>finishWftGoogleSignInWithAccessToken('A',3600,'','test'))]);
        await q.waitForFunction(()=>window.googleUser?.id==='A' && wftSyncState.lastPollAt && !wftSyncState.isSyncing);
        await q.locator('#toolTabBtn').click();await q.locator('#studentSelect').selectOption(mia);
        await remove(mia);
        await p.locator('.wft-confirm-body').waitFor();
        await q.locator('#studentWriting').fill('I saw a comet.');
        await p.waitForFunction(n=>wftReadDraft(n).record?.current.text==='I saw a comet.',mia);
        await Promise.all([p.waitForEvent('dialog'),ok()]);
        assert.match(dialogs.at(-1),/draft changed/);
        await q.reload();await q.locator('#studentSelect').selectOption(mia);
        assert.equal(await q.locator('#studentWriting').inputValue(),'I saw a comet.');
        await click('toolTabBtn');await el('studentSelect').selectOption(mia);await admin();
        await remove(mia);await p.locator('.wft-confirm-body').waitFor();
        await q.evaluate(n=>new Promise(resolve=>{
            navigator.locks.request(wftStoragePrefix+wftWritingDraftKey(n),()=>new Promise(release=>{
                window.releaseDraft = release; resolve();
            }));
        }),mia);
        await q.locator('#studentWriting').fill('The comet had a tail.');
        await q.waitForFunction(async n=>(await navigator.locks.query()).pending.some(x=>x.name===wftWritingDraftKey(n)),mia);
        await Promise.all([p.waitForEvent('dialog'),ok()]);
        assert.match(dialogs.at(-1),/still saving/);
        await q.evaluate(()=>releaseDraft());
        await q.evaluate(n=>navigator.locks.request(wftStoragePrefix+wftWritingDraftKey(n),()=>{}),mia);
        await p.waitForFunction(n=>wftReadDraft(n).record.current.text==='The comet had a tail.',mia);
        await q.reload();await q.locator('#studentSelect').selectOption(mia);
        assert.equal(await q.locator('#studentWriting').inputValue(),'The comet had a tail.');
        assert.ok(await p.evaluate(n=>students.includes(n),mia));
        // Pause the last lock request so a different tab can queue a write
        // for an earlier student while the bulk transaction holds that lock.
        await p.locator('button[onclick*="clearAllStudents()"]').first().click();
        await p.evaluate(n=>{
            const real = navigator.locks.request.bind(navigator.locks);
            navigator.locks.request = (key,...args)=>key===wftStoragePrefix+wftWritingDraftKey(n)
                ? new Promise(resolve=>{window.finishLocks=()=>{
                    navigator.locks.request=real;
                    resolve(real(key,...args));
                };}) : real(key,...args);
        },nora);
        await ok();await p.waitForFunction(()=>window.finishLocks);
        await q.locator('#studentWriting').fill('The whale crossed the bay.');
        await q.waitForFunction(async n=>(await navigator.locks.query()).pending.some(x=>x.name===wftStoragePrefix+wftWritingDraftKey(n)),mia);
        await Promise.all([p.waitForEvent('dialog'),p.evaluate(()=>{finishLocks();})]);
        assert.match(dialogs.at(-1),/Mia Reed.*still saving/);
        await p.waitForFunction(n=>wftReadDraft(n).record.current.text==='The whale crossed the bay.',mia);
        pass('Clear waits for review when another tab queues a draft during lock acquisition');
        for (const action of ['clearAllStudents','resetCurrentClassData']) {
            await p.locator('button[onclick*="'+action+'()"]').first().click();
            await p.locator('.wft-confirm-body').waitFor();
            await q.locator('#studentSelect').selectOption(nora);
            const writing = action==='clearAllStudents' ? 'The silver fish landed.' : 'The fish swam away.';
            await q.locator('#studentWriting').fill(writing);
            await p.waitForFunction(([n,t])=>wftReadDraft(n).record.current.text===t,[nora,writing]);
            await Promise.all([p.waitForEvent('dialog'),ok()]);
            assert.match(dialogs.at(-1),/Nora Moss.*changed or is still saving/);
            assert.ok(await p.evaluate(n=>students.includes(n),nora));
            await q.reload();await q.locator('#studentSelect').selectOption(nora);
            assert.equal(await q.locator('#studentWriting').inputValue(),writing);
        }
        pass('Both bulk confirmations protect newer drafts for a different student across reload');
        await q.close();
        await p.reload();await connected('A');
        pass('Deletion stops for a queued draft write with both tabs on the same student');
        pass('A newer draft blocks a stale student deletion and survives reload');

        await analyze(mia,'I saw a dark green kite.');await save();
        const archive = await p.evaluate(async n=>{
            const zip = await createSchoolYearArchiveZip('2026-2027',{includeImages:false});
            const files = await JSZip.loadAsync(zip.blob);
            const text = re => files.file(re).find(f=>f.name.includes(n)).async('string');
            return {csv:await text(/Writing Sessions\.csv$/),summary:await text(/Portfolio Summary\.html$/)};
        },mia);
        assert.match(archive.csv,/Assessment Status/);
        assert.match(archive.csv,/Practice only/);
        assert.match(archive.summary,/Practice only/);
        for (const text of Object.values(archive)) assert.match(text,/What detail would help your reader picture this/);
        assert.doesNotMatch(archive.csv,/Add one detail about my idea/);
        pass('Practice status and prompt agree in both school-year archive formats');
        const mixed = await p.evaluate(n=>{
            const record = getPortfolioData()[n], session = record.sessions[0];
            session.overall=84;session.sampleStatus={status:'scored'};
            session.feedbackSummary={strength:'Current strength',growGoal:'Current goal'};
            session.feedback={strength:'Old strength',nextTime:'Older advice',growGoal:'Old goal'};
            return [buildStudentPortfolioHtml(n,record,'2026-2027'),buildStudentSessionsCsv(n,record)];
        },mia);
        for (const text of mixed) {
            assert.doesNotMatch(text,/Old strength|Old goal/);
            assert.ok(['Current strength','Older advice','Current goal'].every(x=>text.split(x).length===2));
        }
        pass('Current and legacy fields resolve once per coaching item with fallback');

        await portfolio(mia);await p.locator('.session-card summary').first().click();
        await p.locator('.session-card .btn-delete').first().click();await ok();
        await click('toolTabBtn');
        assert.match(await el('reportWriter').innerText(),/Removed from portfolio/);
        await save();
        assert.match(await el('reportWriter').innerText(),/Removed from portfolio/);
        assert.doesNotMatch(await el('syncPortfolioBtnBottom').innerText(),/Synced/);
        assert.equal(accounts.A['wft-portfolio.json'][mia].sessions.length,0);
        assert.equal(await el('studentWriting').inputValue(),'I saw a dark green kite.');
        if(process.env.WFT_AUDIT_IMAGES) {
            await el('resultActions').scrollIntoViewIfNeeded();
            await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'removed.png')});
        }
        pass('Deletion sync cannot mark the removed practice saved or restore the entry');

        await analyze(mia,'I found a red boat.');await save();
        assert.match(await el('reportWriter').innerText(),/Saved/);
        const other = await context.newPage();await other.goto(url);await other.waitForFunction(()=>window.wftWritingDraft);
        await Promise.all([other.waitForEvent('load'),other.evaluate(()=>finishWftGoogleSignInWithAccessToken('A',3600,'','test'))]);
        await other.waitForFunction(()=>window.googleUser?.id==='A' && wftSyncState.lastPollAt && !wftSyncState.isSyncing);
        await other.locator('#portfolioTabBtn').click();
        await other.locator('#portfolioStudentSelect').selectOption(mia);
        await other.locator('.session-card summary').first().click();
        await other.locator('.session-card .btn-delete').first().click();await other.locator('.wft-confirm-ok').click();
        await p.waitForFunction(()=>reportWriter.textContent.includes('Removed from portfolio'));
        assert.equal(await other.evaluate(()=>syncWftNow('manual',{immediate:true})),true);
        assert.equal(await sync(),true);
        assert.match(await el('syncPortfolioBtnBottom').innerText(),/Removed from portfolio/);
        assert.equal(await el('studentWriting').inputValue(),'I found a red boat.');
        assert.equal(accounts.A['wft-portfolio.json'][mia].sessions.length,0);
        await other.close();
        pass('Cross-tab removal invalidates both saved labels, keeps the draft and survives another sync');

        const cloud = accounts.A['wft-portfolio.json'];
        cloud['Nora Moon'] = cloud[nora];delete cloud[nora];
        assert.equal(await sync(),false);
        await analyze(nora,'She sat by the river.');
        assert.match(await el('portfolioSaveStatus').innerText(),/Student ID conflict for Nora Moon/);
        assert.ok(await el('syncRecoveryAction').isVisible());
        await el('syncRecoveryAction').focus();
        assert.equal(await p.evaluate(()=>document.activeElement.id),'syncRecoveryAction');
        await p.evaluate(()=>setDriveSyncStatus('error','Offline - will sync later'));
        assert.match(await el('portfolioSaveStatus').innerText(),/Student ID conflict for Nora Moon.*Offline/);
        if(process.env.WFT_AUDIT_IMAGES) {
            await el('syncRecoveryAction').scrollIntoViewIfNeeded();
            await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'conflict.png')});
        }
        cloud[nora]=cloud['Nora Moon'];delete cloud['Nora Moon'];
        assert.equal(await sync(),true);
        assert.ok(!await el('syncRecoveryAction').isVisible());
        pass('An unresolved ownership conflict persists through analysis and clears on successful sync');

        await logout();
        await p.goto('about:blank');
        const device = await newDevice();
        p = await device.newPage();
        await p.goto(url);await ready();
        assert.equal(await p.evaluate(()=>students.length),0);
        await login('B');await connected('B');
        assert.deepEqual(await p.evaluate(()=>students.slice().sort()),[lena,mia,nora]);
        const restored = await p.evaluate(()=>JSON.stringify(getPortfolioData()));
        assert.match(restored,/Mia saw a kite/);
        assert.match(restored,/explored the beach/);
        assert.doesNotMatch(restored,/brown owl/);
        pass('B restores the complete class in a fresh browser context');
        await admin();await remove(nora);await ok();
        await p.waitForFunction(n=>!students.includes(n),nora);
        const records = accounts.B['wft-portfolio.json'];
        records[' NORA MOSS '] = {...records[nora],studentId:'another-nora'};
        delete records[nora];
        const before = writes.length;
        assert.equal(await sync(),false);
        assert.equal(writes.length,before);
        assert.ok(accounts.B['wft-settings.json'].students.includes(nora));
        assert.match(await el('portfolioSaveStatus').textContent(),/different student|Student ID conflict/);
        pass('An ID mismatch stops the deletion before any write to Drive');
        await device.close();

        const isolated = await newDevice();
        async function openTab() {
            const tab = await isolated.newPage();
            await tab.goto(url);
            await tab.waitForFunction(()=>window.wftWritingDraft);
            return tab;
        }
        const shot = async name=>{
            if (process.env.WFT_AUDIT_IMAGES) await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,name+'.png')});
        };
        const write = async (tab,text)=>{
            await tab.locator('#toolTabBtn').click();
            await tab.locator('#studentSelect').selectOption(nora);
            await tab.locator('#studentWriting').fill(text);
            await tab.waitForFunction(([n,t])=>wftReadDraft(n).record?.current.text===t,[nora,text]);
        };
        const locked = async tab=>{
            await tab.locator('#workspaceGate').waitFor();
            assert.ok(!await tab.locator('#studentWriting').isVisible());
            assert.ok(await tab.evaluate(()=>{
                try { getActivePortfolioForExport();return false; }
                catch(e) { return /Sign in/.test(e.message) && !driveAccessToken; }
            }));
        };
        accounts.C = {}; accounts.D = {'wft-settings.json':{students:[nora]}};
        p = await openTab();
        await admin();await add(nora);await write(p,'I found a red rock.');
        const writer = await openTab();
        await login('C');
        const prompt = p.locator('.wft-confirm-body');
        await prompt.waitFor();
        await write(writer,'A heron crossed the lake.');
        await ok();
        await p.getByText(/Local work changed in another tab/).waitFor();
        assert.match(await prompt.innerText(),/heron crossed/);
        assert.equal(await p.evaluate(()=>localStorage.getItem(WFT_PRIMARY_OWNER)),null);
        await writer.locator('#analyzeBtn').click();
        await writer.waitForFunction(()=>!isAnalyzing && latestAnalysisData);
        await ok();
        await p.getByText(/Report waiting to be saved for Nora Moss/).waitFor();
        assert.ok(await p.locator('.wft-confirm-alternative').isVisible());
        assert.equal(await p.evaluate(()=>localStorage.getItem(WFT_PRIMARY_OWNER)),null);
        assert.equal(await el('studentWriting').inputValue(),'I found a red rock.');
        await shot('changed');
        await p.keyboard.press('Escape');
        assert.deepEqual(accounts.C,{});
        await p.close();p=writer;
        await login('C');await ok();await connected('C');
        assert.equal(await el('studentWriting').inputValue(),'A heron crossed the lake.');
        pass('Draft-only and pending report changes each require a fresh decision for an unchanged roster');

        await click('syncPortfolioBtnBottom');await ok();
        await p.waitForFunction(()=>!manualSyncInProgress && !getPendingPortfolioSync());
        await write(p,'We followed the heron.');
        const peer=await openTab(), separate=await openTab();
        await peer.evaluate(()=>finishWftGoogleSignInWithAccessToken('C',3600,'','test'));
        await peer.waitForFunction(()=>window.googleUser?.id==='C' && wftSyncState.lastPollAt && !wftSyncState.isSyncing);
        await separate.evaluate(()=>finishWftGoogleSignInWithAccessToken('D',3600,'','test'));
        await separate.locator('.wft-confirm-ok').click();
        await separate.waitForFunction(()=>window.googleUser?.id==='D' && wftSyncState.lastPollAt && !wftSyncState.isSyncing);
        await analyze(nora,'We followed the heron.');
        await el('studentWriting').fill('It flew past our boat.');
        await click('analyzeBtn');await p.locator('.wft-confirm-body').waitFor();
        await write(separate,'A green wave rose.');
        await separate.locator('#analyzeBtn').click();
        await separate.waitForFunction(()=>!isAnalyzing && latestAnalysisData);
        const [otherPreview] = await Promise.all([separate.waitForEvent('popup'),separate.locator('#printNotebookBtnBottom').click()]);
        await otherPreview.waitForFunction(n=>document.body.innerText.includes(n),nora);
        await peer.evaluate(()=>requestWritingAnalysis());
        assert.match(await peer.locator('#analysisError').textContent(),/Another analysis/);
        await p.keyboard.press('Escape');
        pass('An open report decision blocks only the same class');
        await peer.locator('#portfolioTabBtn').click();
        await peer.locator('#portfolioStudentSelect').selectOption(nora);
        assert.ok(await peer.locator('#exportSelectedStudentBtn').isEnabled());
        const stale=await peer.evaluate(()=>{
            GoogleDriveMigration.ensure=()=>new Promise(resolve=>window.releaseLogin=()=>resolve({user:{id:'C'}}));
            finishWftGoogleSignInWithAccessToken('C',3600,'','test');
            return sessionStorage.getItem(DRIVE_TOKEN_SESSION_KEY);
        });
        await p.evaluate(()=>{
            findWftFilesByNamePromise=()=>new Promise(resolve=>window.releaseLookup=()=>resolve([]));
            syncWftNow('manual',{immediate:true});
        });
        await p.waitForFunction(()=>!!window.releaseLookup);
        await isolated.setOffline(true);
        await p.getByRole('button',{name:'Sign Out',exact:true}).click();
        await locked(p);await locked(peer);
        await peer.evaluate(()=>{releaseLogin();window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
        await locked(peer);
        assert.ok(await separate.evaluate(()=>googleUser.id==='D' && !wftWorkspaceLocked && !!driveAccessToken));
        assert.ok(await p.evaluate(()=>!sessionStorage.getItem(DRIVE_TOKEN_SESSION_KEY)));
        assert.match(await otherPreview.locator('body').innerText(),/Nora Moss/);
        await otherPreview.close();
        await isolated.setOffline(false);
        await peer.evaluate(saved=>sessionStorage.setItem(DRIVE_TOKEN_SESSION_KEY,saved),stale);
        await peer.reload();await peer.waitForFunction(()=>window.wftWritingDraft);await locked(peer);
        await p.reload();await ready();await locked(p);
        assert.equal(await el('studentWriting').inputValue(),'');
        await login('C');await connected('C');
        await click('toolTabBtn');
        assert.equal(await el('studentWriting').inputValue(),'It flew past our boat.');
        pass('Offline sign-out locks both tabs through delayed sign-in, an interrupted Drive lookup, wake and stale session restore, preserving drafts and the other account');
        // A saved token may resolve to a different teacher. An outstanding
        // switch cannot undo that teacher's sign-out in another tab.
        await peer.evaluate(()=>sessionStorage.setItem(DRIVE_TOKEN_SESSION_KEY,JSON.stringify({
            accessToken:'D',tokenExpiresAt:Date.now()+600000,generation:wftGeneration('')
        })));
        await peer.reload();
        await peer.getByText('Switch Google accounts?',{exact:true}).waitFor();
        await separate.getByRole('button',{name:'Sign Out',exact:true}).click();
        await locked(separate);
        await peer.locator('.wft-confirm-ok').click();
        await peer.locator('#workspaceRetry').waitFor();
        assert.ok(!await peer.locator('#studentWriting').isVisible());
        assert.ok(await p.evaluate(()=>googleUser.id==='C' && !wftWorkspaceLocked));
        pass('Saved verification cannot reopen a different account signed out during the switch');
        await peer.close();await separate.close();

        for (const retry of [true,false]) {
            await p.evaluate(()=>sessionStorage.failCheck='1');
            await p.reload();await el('workspaceRetry').waitFor();
            assert.match(await el('workspaceStatus').innerText(),/session is still saved/);
            assert.ok(!await el('studentWriting').isVisible());
            await shot('retry');
            await p.evaluate(()=>sessionStorage.removeItem('failCheck'));
            if (retry) {await click('workspaceRetry');await connected('C');}
            else {await click('workspaceSignOut');await locked(p);await p.reload();await ready();await locked(p);}
        }
        pass('Failed saved verification offers working retry and sign-out, including after reload');

        const broken='{"disconnected":';
        await p.evaluate(value=>localStorage.setItem('wft_portfolio_upload',value),broken);
        await p.reload();await ready();await login('D');
        await p.getByText('Switch Google accounts?',{exact:true}).waitFor();
        await p.keyboard.press('Escape');await locked(p);
        assert.equal(await p.evaluate(()=>localStorage.wft_portfolio_upload),broken);
        const countBefore=writes.length;
        await login('C');await p.getByText('Repair the sync record?',{exact:true}).waitFor();
        await shot('repair');await ok();
        await p.waitForFunction(()=>window.googleUser?.id==='C' && !wftWorkspaceLocked && !wftSyncState.isSyncing);
        assert.equal(await el('studentWriting').inputValue(),'It flew past our boat.');
        assert.ok(await p.evaluate(raw=>Object.keys(localStorage).some(k=>k.startsWith('wft:recovery:') && localStorage[k]===raw)
            && JSON.parse(localStorage.wft_portfolio_upload).disconnected,broken));
        assert.equal(writes.length,countBefore);
        pass('Only the verified owner can repair a damaged receipt, with backup, draft retention and no automatic upload');
        await isolated.close();

        const local=await newDevice();
        p=await local.newPage();await p.goto(url);await ready();
        await admin();await add(nora);await click('toolTabBtn');await el('studentSelect').selectOption(nora);
        for (const [width,height,size] of [[1366,768,100],[1280,720,100],[1440,900,100],[1024,768,100],[1024,440,200]]) {
            await p.setViewportSize({width,height});
            await p.evaluate(size=>{
                document.documentElement.style.fontSize=size+'%';
                studentWriting.style.fontSize=size===200?'30px':'';
                scrollTo(0,0);document.querySelector('#ocrPanel summary').focus();
            },size);
            await p.waitForTimeout(320);
            await p.keyboard.press('Tab');await p.keyboard.type('Hi');
            await p.waitForFunction(()=>document.activeElement===studentWriting && studentWriting.getBoundingClientRect().top>=0
                && studentWriting.parentElement.getBoundingClientRect().bottom<=document.querySelector('.workflow-status').getBoundingClientRect().top);
            if (width===1366) await shot('typing');
            await el('studentWriting').fill('Herons flew over the lake.\n'.repeat(40)+'The end.');
            await p.keyboard.press('Control+End');
            await p.waitForFunction(()=>studentWriting.selectionStart===studentWriting.value.length &&
                studentWriting.scrollTop + studentWriting.clientHeight >= studentWriting.scrollHeight - 18 &&
                studentWriting.parentElement.getBoundingClientRect().bottom<=document.querySelector('.workflow-status').getBoundingClientRect().top);
            if (size===200) await shot('large');
            await el('studentWriting').fill('');
        }
        pass('Keyboard focus and end of a long draft clear the Analyze bar at five sizes including enlarged text');
        await p.setViewportSize({width:320,height:840});
        await write(p,'Herons waited by the lake.');
        for (const fault of ['{}',broken]) {
            await p.evaluate(raw=>localStorage.setItem('wft_portfolio_upload',raw),fault);
            await p.reload();await ready();await locked(p);
            await el('workspaceRecovery').waitFor();
        }
        await p.evaluate(()=>{
            localStorage.setItem(wftSignOutKey(''),'fixture');
            sessionStorage.setItem(DRIVE_TOKEN_SESSION_KEY,JSON.stringify({
                accessToken:'D',tokenExpiresAt:Date.now()+600000,generation:'fixture'
            }));
        });
        await p.reload();
        await p.getByText('Keep the original class protected',{exact:true}).waitFor();
        await p.keyboard.press('Escape');
        await el('workspaceRetry').waitFor();
        assert.ok(await el('workspaceSignOut').isVisible());
        assert.ok(!await el('studentWriting').isVisible());
        await click('workspaceRetry');
        await p.getByText('Keep the original class protected',{exact:true}).waitFor();
        await shot('unknown');
        await ok();await connected('D');
        assert.doesNotMatch(await p.locator('body').innerText(),/Herons waited/);
        assert.equal(await p.evaluate(()=>localStorage.wft_portfolio_upload),broken);
        assert.equal(await p.evaluate(n=>JSON.parse(localStorage.getItem(wftWritingDraftKey(n))).current.text,nora),'Herons waited by the lake.');
        pass('Unknown ownership stays locked for truncated and parseable damage, with separate access that leaves original bytes alone');
        await local.close();

        const shared = await newDevice();
        async function classTab(id) {
            const tab = await shared.newPage();
            await tab.goto(url);
            await tab.waitForFunction(()=>window.wftWritingDraft);
            if (id) {
                await tab.evaluate(id=>finishWftGoogleSignInWithAccessToken(id,3600,'','test'),id);
                await tab.waitForFunction(id=>window.googleUser?.id===id && wftSyncState.lastPollAt && !wftSyncState.isSyncing,id);
            }
            return tab;
        }
        accounts.E = {};
        p = await classTab();
        await p.setViewportSize({width:1280,height:720});
        await admin();await add(nora);await add(mia);
        const long = Array.from({length:53},(_,i)=>'Line '+(i+1)+'. The logs floated over the dam.').join('\n');
        await write(p,long);
        await el('studentWriting').press('Control+End');
        await el('expandTextBtn').focus();await p.keyboard.press('Enter');
        await p.waitForFunction(()=>{
            const b = expandTextBtn.getBoundingClientRect();
            return document.activeElement===expandTextBtn && expandTextBtn.innerText==='Collapse'
                && studentWriting.getBoundingClientRect().bottom<=document.querySelector('.workflow-status').getBoundingClientRect().top
                && document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===expandTextBtn;
        });
        await shot('expanded');
        await p.keyboard.press('Enter');
        await p.waitForFunction(()=>expandTextBtn.innerText==='Expand' && expandTextBtn.offsetWidth>0);
        await p.setViewportSize({width:1024,height:440});
        await el('expandTextBtn').waitFor({state:'hidden'});
        pass('Expanded draft and Collapse stay above Analyze, short windows omit Expand');

        const mobileDraft = 'The river flowed around a rock as we climbed a hill to see the town. '.repeat(20).trim();
        assert.equal(mobileDraft.split(' ').length,300);
        await write(p,mobileDraft);
        await click('adminTabBtn');
        await p.setViewportSize({width:390,height:844});
        await click('toolTabBtn');
        await el('jumpToAnalyze').waitFor();
        await el('jumpToAnalyze').evaluate(a=>a.scrollIntoView());
        await el('jumpToAnalyze').focus();await shot('jump');
        const initialY = await p.evaluate(()=>scrollY);
        await p.keyboard.press('Enter');
        await p.waitForFunction(()=>document.activeElement===analyzeBtn && analyzeBtn.getBoundingClientRect().bottom<=innerHeight);
        await p.goBack();
        await p.waitForFunction(y=>Math.abs(scrollY-y)<3,initialY);
        assert.equal(await el('studentWriting').inputValue(),mobileDraft);
        assert.ok(await p.evaluate(()=>!isAnalyzing && !latestAnalysisData));
        await write(p,'The rock was brick red.');
        assert.ok(!await el('jumpToAnalyze').isVisible());
        pass('Returning to a long mobile draft exposes a keyboard shortcut to Analyze without running it');

        const queuedWriter = await classTab();
        await queuedWriter.locator('#toolTabBtn').click();
        await queuedWriter.locator('#studentSelect').selectOption(nora);
        await login('E');await p.locator('.wft-confirm-body').waitFor();
        await queuedWriter.evaluate(n=>new Promise(resolve=>{
            navigator.locks.request(wftStoragePrefix+wftWritingDraftKey(n),()=>new Promise(release=>{
                window.releaseDraft = release;resolve();
            }));
        }),nora);
        await queuedWriter.locator('#studentWriting').fill('A bright heron stalked along the stream.');
        await queuedWriter.waitForFunction(async n=>(await navigator.locks.query()).pending.some(l=>l.name===wftWritingDraftKey(n)),nora);
        await ok();
        await p.waitForFunction(async ()=>(await navigator.locks.query()).pending.some(l=>l.name===WFT_PRIMARY_OWNER));
        assert.equal(await p.evaluate(()=>localStorage.getItem(WFT_PRIMARY_OWNER)),null);
        await queuedWriter.evaluate(()=>releaseDraft());
        await p.getByText(/Local work changed in another tab/).waitFor();
        assert.match(await p.locator('.wft-confirm-body').innerText(),/bright heron/);
        await shot('queued');
        await ok();await connected('E');await locked(queuedWriter);
        assert.deepEqual(await p.evaluate(n=>[wftReadDraftJournal(n).current.text,wftReadDraft(n).record.current.text],nora),
            ['The rock was brick red.','A bright heron stalked along the stream.']);
        await queuedWriter.close();
        pass('Connecting waits for a queued save and requests review of the newly published draft');

        await analyze(nora,'A bright heron stalked along the stream.');await save();
        assert.match(await p.locator('#reportTools a[href="#resultActions"]').innerText(),/save or print/);
        const cacheTab = await classTab('E');
        const clearCache = cacheTab.locator('#btnClearLocalCache');
        await cacheTab.locator('.settings-gear-btn').first().click();
        await cacheTab.locator('#advancedStorageDiagnostics summary').click();
        await clearCache.click();
        await cacheTab.locator('.wft-confirm-body').waitFor();
        assert.match(await cacheTab.locator('.wft-confirm-body').innerText(),/unsynced saves/);
        await analyze(mia,'Mia found a blue shell.');
        await p.evaluate(()=>{
            window.realUpload=uploadWftJsonFilePromise;
            uploadWftJsonFilePromise=async()=>{throw new Error('Simulated offline upload');};
        });
        await save();
        const localCopy = await p.evaluate(()=>localStorage.wft_portfolio);
        assert.match(localCopy,/blue shell/);
        assert.doesNotMatch(JSON.stringify(accounts.E),/blue shell/);
        const warning = cacheTab.waitForEvent('dialog');
        await cacheTab.locator('.wft-confirm-ok').click();
        assert.match((await warning).message(),/saved work changed/);
        assert.equal(await p.evaluate(()=>localStorage.wft_portfolio),localCopy);
        assert.ok(await p.evaluate(()=>!!localStorage.wft_portfolio_upload));
        pass('A new unsynced session blocks stale Clear Local Cache approval and keeps its upload receipt');
        await cacheTab.reload();
        await cacheTab.waitForFunction(()=>window.googleUser?.id==='E' && wftSyncState.lastPollAt && !wftSyncState.isSyncing);
        assert.match(await cacheTab.evaluate(()=>localStorage.wft_portfolio),/blue shell/);
        await cacheTab.locator('.settings-gear-btn').first().click();
        await cacheTab.locator('#advancedStorageDiagnostics summary').click();
        await p.evaluate(()=>{uploadWftJsonFilePromise=realUpload;});
        assert.equal(await sync(),true);
        assert.match(JSON.stringify(accounts.E['wft-portfolio.json']),/blue shell/);
        await clearCache.click();await cacheTab.locator('.wft-confirm-ok').click();
        await p.waitForFunction(()=>reportWriter.innerText.includes('unavailable'));
        assert.doesNotMatch(await el('reportWriter').innerText(),/Removed/);
        await shot('missing');
        assert.equal(await sync(),true);
        await p.waitForFunction(()=>reportWriter.innerText.includes('Saved'));
        assert.match(await p.evaluate(()=>localStorage.wft_portfolio),/blue shell/);
        await portfolio(mia);
        const [restoredDownload]=await Promise.all([p.waitForEvent('download'),click('exportSelectedStudentBtn')]);
        const restoredZip=await JSZip.loadAsync(fs.readFileSync(await restoredDownload.path()));
        const restoredFiles=await Promise.all(Object.values(restoredZip.files).filter(file=>!file.dir).map(file=>file.async('string')));
        assert.match(restoredFiles.join(' '),/blue shell/);
        await click('toolTabBtn');
        pass('Drive restoration restores Saved and the exported report after cache clearing');

        async function preview(open, name) {
            const [tab]=await Promise.all([p.waitForEvent('popup'),open()]);
            await tab.waitForLoadState();
            await tab.waitForFunction(n=>document.body.innerText.includes(n),name);
            assert.ok(await tab.evaluate(()=>!window.opener));
            return tab;
        }
        const currentPreview=await preview(()=>click('printNotebookBtnBottom'),mia);
        await portfolio(nora);await p.locator('.session-card summary').first().click();
        const savedPreview=await preview(()=>p.locator('.btn-reprint').first().click(),nora);
        await analyze(mia,'Mia met a turtle.');await p.reload();await connected('E');await click('toolTabBtn');
        const pendingPreview=await preview(()=>click('reviewPendingButton'),mia);
        for (const tab of [currentPreview,savedPreview,pendingPreview]) {
            await tab.emulateMedia({media:'print'});
            assert.ok(await tab.evaluate(()=>document.body.innerText.trim().length>0));
        }
        await p.close();
        p=await classTab('E');
        const away=await classTab('E');
        assert.ok(await away.evaluate(()=>!!wftSessionGeneration));
        await away.goto('about:blank');
        await p.evaluate(()=>{
            const set=Storage.prototype.setItem;
            Storage.prototype.setItem=function(k,v){
                if(this===localStorage && k.startsWith('wft:signout:')) throw new DOMException('Full','QuotaExceededError');
                return set.call(this,k,v);
            };
        });
        const closed=[currentPreview,savedPreview,pendingPreview].map(tab=>tab.waitForEvent('close'));
        await p.getByRole('button',{name:'Sign Out',exact:true}).click();
        await locked(p);await Promise.all(closed);
        pass('Sign-out closes current, saved and pending previews even after closing the original tab');
        assert.equal(await p.evaluate(()=>localStorage.getItem(wftSignOutKey(''))),null);
        await away.goto(url);await away.waitForFunction(()=>window.wftWritingDraft);await locked(away);
        await away.evaluate(()=>sessionStorage.setItem(DRIVE_TOKEN_SESSION_KEY,JSON.stringify({
            accessToken:'E',tokenExpiresAt:Date.now()+600000
        })));
        await away.reload();await away.waitForFunction(()=>window.wftWritingDraft);await locked(away);
        pass('Quota-limited sign-out invalidates away tabs and linked sessions missing a generation');
        await shared.close();

        const practice = await newDevice();
        p=await practice.newPage();await p.goto(url);await ready();
        await el('studentWriting').fill('A fox rested by the creek.');await click('analyzeBtn');
        await p.waitForFunction(()=>!isAnalyzing && latestAnalysisData && !reportContent.hidden);
        const jump=p.locator('#reportTools a[href="#resultActions"]');
        assert.equal(await jump.innerText(),'Jump to print');
        await jump.press('Enter');await p.waitForFunction(()=>document.activeElement===resultActions);
        assert.ok(await el('printNotebookBtnBottom').isVisible());
        assert.ok(await el('syncPortfolioBtnBottom').isDisabled());
        await shot('unassigned');
        pass('Unassigned report link names the available Print action and moves focus there');
        await practice.close();

        const year = await newDevice();
        accounts.F = {};
        p = await year.newPage();await p.goto(url);await ready();
        await login('F');await connected('F');
        await admin();await add(nora);await add(mia);
        await analyze(nora,'Nora watched the owl.');
        const peerTab = async ()=>{
            const tab = await year.newPage();await tab.goto(url);
            await tab.waitForFunction(()=>window.wftWritingDraft);
            await tab.evaluate(()=>finishWftGoogleSignInWithAccessToken('F',3600,'','test'));
            await tab.waitForFunction(()=>window.googleUser?.id==='F' && wftSyncState.lastPollAt && !wftSyncState.isSyncing);
            return tab;
        };
        const second = await peerTab();
        await second.locator('#toolTabBtn').click();
        await second.locator('#pendingReview').waitFor();
        await save();
        await second.waitForFunction(()=>pendingReview.hidden && !pendingPortfolioSync && reportEmptyState.innerText.includes('Saved in another tab'));
        assert.ok(!await second.locator('#syncPortfolioBtnBottom').isVisible());
        assert.equal(accounts.F['wft-portfolio.json'][nora].sessions.length,1);
        pass('A peer save retires the exact pending report without offering a second save');

        await p.setViewportSize({width:800,height:680});
        const icon='data:image/png;base64,'+fs.readFileSync(path.join(root,'apple-touch-icon.png')).toString('base64');
        const original = await p.evaluate(([n,icon])=>{
            const before=localStorage.wft_portfolio, data=JSON.parse(before), entry=data[n].sessions[0];
            entry.images=[{name:'Notebook.png',dataUrl:icon,originalDataUrl:icon}];
            entry.date='05/04/2026';entry.createdAt=new Date(2026,3,5,10,45).toISOString();
            localStorage.wft_portfolio=JSON.stringify(data);
            return before;
        },[nora,icon]);
        await portfolio(nora);await p.locator('.session-card summary').first().click();
        await shot('student-export');
        const exportedStudent = async ()=>{
            const [file]=await Promise.all([p.waitForEvent('download'),click('exportSelectedStudentBtn')]);
            return JSZip.loadAsync(fs.readFileSync(await file.path()));
        };
        const off=await exportedStudent();
        const offHtml=await off.file(/Portfolio\.html$/)[0].async('string');
        assert.match(offHtml,/Apr 5, 2026/);assert.doesNotMatch(offHtml,/05\/04\/2026|4\/5\/2026/);
        assert.match(await p.locator('.session-card').first().innerText(),/Apr 5, 2026/);
        assert.deepEqual(await p.evaluate(()=>getFirstAndLastSessionDates([{date:'05/04/2026'},{date:'2026-01-05'}])),
            {first:'Jan 5, 2026',last:'Apr 5, 2026'});
        pass('Report dates use month names and class summaries sort chronologically');
        assert.ok(!offHtml.includes(icon));
        const zipBytes=await p.evaluate(async()=>Array.from(new Uint8Array(await (await createSchoolYearArchiveZip('School',{includeImages:false})).blob.arrayBuffer())));
        const yearOff=await JSZip.loadAsync(Buffer.from(zipBytes));
        for(const f of Object.values(yearOff.files)) if(!f.dir) assert.ok(!(await f.async('string')).includes(icon),f.name);
        assert.ok(await p.evaluate(img=>localStorage.wft_portfolio.includes(img),icon));
        await el('studentExportImages').check();
        const on=await exportedStudent();
        assert.ok((await on.file(/Portfolio\.html$/)[0].async('string')).includes(icon));
        assert.ok(on.file(/Photos\/.*\.png$/).length);
        await portfolio(mia);assert.ok(!await el('studentExportImages').isChecked());
        await p.evaluate(raw=>localStorage.wft_portfolio=raw,original);
        pass('Opt-out omits inline photos in both ZIPs and opt-in applies only to the chosen student');

        await portfolio(nora);
        await second.locator('#portfolioTabBtn').click();
        await second.locator('#portfolioStudentSelect').selectOption(nora);
        await second.locator('.session-card summary').first().click();
        await second.locator('.session-card .btn-delete').first().click();
        await second.locator('.wft-confirm-ok').click();
        await p.waitForFunction(()=>!document.querySelector('.session-card') && exportSelectedStudentBtn.disabled);
        await second.evaluate(()=>syncWftNow('manual',{immediate:true}));
        await second.close();
        await analyze(nora,'An owl landed beside the gate.');await save();
        await portfolio(nora);await p.locator('.session-card').first().waitFor();
        await p.locator('.settings-gear-btn').first().click();
        await p.locator('#advancedStorageDiagnostics summary').click();
        await click('btnClearLocalCache');await ok();
        await p.waitForFunction(()=>!document.querySelector('.session-card') && exportSelectedStudentBtn.disabled);
        await p.locator('.settings-drawer-close').click();
        assert.equal(await sync(),true);
        pass('Portfolio cards and export eligibility refresh on peer deletion and local cache clearing');

        await write(p,'I saved this draft.');
        await p.locator('.settings-gear-btn').first().click();
        const diagnostics=p.locator('#advancedStorageDiagnostics summary');
        if(!await el('btnClearLocalCache').isVisible()) await diagnostics.click();
        await click('btnClearLocalCache');
        await p.evaluate(()=>{window.realKeys=wftLocal.keys;wftLocal.keys=()=>{throw Error('Listing failed');};});
        const [backup]=await Promise.all([p.waitForEvent('download'),p.locator('.wft-confirm-alternative').click()]);
        assert.equal(JSON.parse(fs.readFileSync(await backup.path(),'utf8')).draftReadError,true);
        assert.match(dialogs.at(-1),/incomplete.*drafts/i);
        await p.evaluate(()=>wftLocal.keys=realKeys);
        await p.locator('.settings-drawer-close').click();
        assert.equal(await el('studentWriting').inputValue(),'I saved this draft.');
        pass('Incomplete draft backup warns the teacher and keeps the writing');

        await p.setViewportSize({width:1280,height:720});await write(p,long);
        await el('studentWriting').press('Control+End');
        const atEnd=()=>p.waitForFunction(()=>studentWriting.scrollHeight-studentWriting.clientHeight-studentWriting.scrollTop<4);
        await p.setViewportSize({width:390,height:844});await el('jumpToAnalyze').waitFor();
        await p.setViewportSize({width:844,height:390});await el('jumpToAnalyze').waitFor({state:'hidden'});await atEnd();
        assert.ok(await p.evaluate(()=>document.activeElement===studentWriting && studentWriting.selectionStart===studentWriting.value.length));
        await shot('landscape');
        await p.setViewportSize({width:1280,height:720});await click('expandTextBtn');
        await p.setViewportSize({width:1024,height:440});await p.keyboard.press('Enter');
        await el('expandTextBtn').waitFor({state:'hidden'});await atEnd();
        assert.equal(await p.evaluate(()=>document.activeElement.id),'studentWriting');
        pass('Resizing keeps the final line visible and returns focus when Collapse disappears');

        await p.setViewportSize({width:780,height:790});
        const drafting = await peerTab();
        await admin();
        await p.evaluate(()=>{window.sent=[];saveArchiveZipToDrive=async(n,b)=>{sent.push(b.size);return {id:'saved'};};});
        async function beginArchive(){
            await p.getByRole('button',{name:'Archive Current School Year',exact:true}).click();
            await ok();await p.getByText('Create Archive',{exact:true}).waitFor();
        }
        await beginArchive();
        await drafting.locator('#toolTabBtn').click();await drafting.locator('#studentSelect').selectOption(mia);
        await drafting.locator('#studentWriting').fill('The curtain rose.');
        await p.waitForFunction(n=>wftReadDraft(n).record?.current.text==='The curtain rose.',mia);
        await drafting.close();await ok();
        await p.waitForFunction(()=>archiveStatus.innerText.includes('not cleared'));
        assert.match(dialogs.at(-1),/Mia Reed.*changed/);
        assert.deepEqual(await p.evaluate(n=>[sent.length,wftReadDraft(n).record.current.text],mia),[0,'The curtain rose.']);
        pass('Archive rejects a confirmation made stale by a second tab that has since closed');

        const extra=story('other','A newer piece on Drive.').sessions[0];
        accounts.F['wft-portfolio.json'][nora].sessions.push(extra);
        await beginArchive();await ok();
        await p.waitForFunction(()=>archiveStatus.innerText.includes('not cleared'));
        assert.match(dialogs.at(-1),/Drive has writing/);
        assert.equal(await p.evaluate(()=>sent.length),0);
        assert.equal(await sync(),true);
        await beginArchive();
        const [yearDownload]=await Promise.all([p.waitForEvent('download'),ok()]);
        const filesInYear=await JSZip.loadAsync(fs.readFileSync(await yearDownload.path()));
        const complete=await filesInYear.file(/Complete Portfolio.json$/)[0].async('string');
        assert.match(complete,/newer piece on Drive/);
        await p.waitForFunction(()=>archiveStatus.innerText.includes('synced with Drive'));
        await shot('archive-verified');
        assert.equal(await sync(),true);
        await p.reload();await connected('F');
        assert.deepEqual(await p.evaluate(()=>[students,Object.keys(getPortfolioData())]),[[],[]]);
        const freshYear=await newDevice(), freshYearTab=await freshYear.newPage();
        await freshYearTab.goto(url);await freshYearTab.waitForFunction(()=>window.wftWritingDraft);
        await freshYearTab.evaluate(()=>finishWftGoogleSignInWithAccessToken('F',3600,'','test'));
        await freshYearTab.waitForFunction(()=>window.googleUser?.id==='F' && wftSyncState.lastPollAt && !wftSyncState.isSyncing);
        assert.deepEqual(await freshYearTab.evaluate(()=>[students,Object.keys(getPortfolioData())]),[[],[]]);
        await freshYear.close();
        await admin();await add(nora);await sync();
        assert.equal(await p.evaluate(n=>getPortfolioData()[n]?.sessions.length||0,nora),0);
        pass('Unarchived Drive writing blocks clearing and a verified archive stays cleared after reload, fresh device and name reuse');
        await year.close();

        await checkReturningDevicesAndExports();
        async function checkReturningDevicesAndExports() {
            async function openDevice(id) {
                const device=await newDevice();
                p=await device.newPage();await p.goto(url);await ready();
                await login(id);await connected(id);
                return p;
            }
            async function finishArchive() {
                await admin();
                await p.evaluate(()=>saveArchiveZipToDrive=async()=>({id:'saved'}));
                await beginArchive();
                await Promise.all([p.waitForEvent('download'),ok()]);
                await p.waitForFunction(()=>archiveStatus.innerText.includes('synced with Drive'));
            }
            accounts.G={};
            const teacher=await openDevice('G');
            await admin();await add(nora);await add(mia);
            await analyze(nora,'Nora watched the owl.');await save();await sync();
            const returning=await openDevice('G');
            await p.evaluate(()=>{
                const upload=uploadWftJsonFilePromise;
                uploadWftJsonFilePromise=async(n,data)=>{
                    if(n==='wft-portfolio.json') throw Error('Disconnected');
                    return upload(n,data);
                };
            });
            await analyze(nora,'The snail left a silver trail.');await save();
            assert.ok(await p.evaluate(()=>!!localStorage.wft_portfolio_upload && localStorage.wft_portfolio.includes('snail')));
            await write(p,'A second draft about clouds.');
            const oldDevice=await openDevice('G');
            await write(p,'A poem from the old class.');
            await p.evaluate(([n,uri])=>{
                wftLocal.setItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY,JSON.stringify({text:'Previous sign-in story',selectedStudent:n}));
                selectedImages=[{name:'old.png',dataUrl:uri}];
            },[nora,icon]);
            const peerDevice=await openDevice('G');
            p=await peerDevice.context().newPage();
            await p.goto(url);await ready();await login('G');await connected('G');
            const photoTab=p;
            await write(p,'The last lighthouse.');
            await el('imageUploadInput').setInputFiles({name:'lighthouse.png',mimeType:'image/png',
                buffer:fs.readFileSync(path.join(root,'apple-touch-icon.png'))});
            await p.waitForFunction(()=>!isPreparingImages && selectedImages.length===1);
            const photo=await p.evaluate(()=>selectedImages[0].dataUrl);
            assert.ok(photo.startsWith('data:image/'));
            assert.equal(await p.evaluate(()=>buildWftEmergencyBackupObject().currentWritingDraft.photos[0].dataUrl),photo);
            p=teacher;await finishArchive();
            assert.doesNotMatch(JSON.stringify(accounts.G),/silver trail/);
            p=returning;
            await p.evaluate(()=>{
                const set=wftLocal.setItem;
                wftLocal.setItem=(k,v)=>{if(k.startsWith(WFT_RECOVERED_PREFIX)) throw new DOMException('Full','QuotaExceededError');return set(k,v);};
            });
            assert.equal(await sync(),false);
            assert.ok(await p.evaluate(()=>!!localStorage.wft_portfolio_upload && localStorage.wft_portfolio.includes('snail')));
            for(let reload=0;reload<2;reload++) { await p.reload();await connected('G'); }
            assert.deepEqual(await p.evaluate(()=>[students,Object.keys(getPortfolioData())]),[[],[]]);
            await p.locator('#recoveredList summary').first().click();
            assert.match(await el('recoveredList').innerText(),/silver trail/);
            assert.ok(await p.evaluate(()=>JSON.stringify(buildWftEmergencyBackupObject()).includes('silver trail')));
            const [recovered]=await Promise.all([p.waitForEvent('download'),p.getByText('Download full records (JSON)').first().click()]);
            const restored=JSON.parse(fs.readFileSync(await recovered.path(),'utf8'));
            assert.ok(restored.upload.revision);
            assert.ok(restored.work.some(row=>row.sessions.some(s=>s.originalText.includes('silver trail'))));
            await shot('recovered');
            await p.getByText('Discard this recovery copy').first().click();
            await p.keyboard.press('Escape');assert.ok(await el('recoveredWork').isVisible());
            await p.getByText('Discard this recovery copy').first().click();await ok();
            await el('recoveredWork').waitFor({state:'hidden'});
            assert.doesNotMatch(await el('driveSyncTextHeader').textContent(),/Review recovered work/);
            pass('Remote removal preserves unsynced reports, upload receipts and drafts even after a quota failure and two reloads');
            p=teacher;await admin();await add(nora);await sync();
            await analyze(nora,'The new class drew an oak.');await save();await sync();
            p=peerDevice;
            assert.equal(await sync(),false);
            assert.match(await el('driveSyncTextHeader').textContent(),/tab with the student’s photos/);
            assert.equal(await photoTab.evaluate(()=>selectedImages[0].dataUrl),photo);
            p=photoTab;
            assert.equal(await sync(),true);
            await p.reload();await connected('G');
            assert.equal(await p.evaluate(()=>selectedImages.length),0);
            await p.locator('#recoveredList summary').first().click();
            assert.match(await el('recoveredList').innerText(),/last lighthouse/);
            const [copy]=await Promise.all([p.waitForEvent('download'),p.getByText('Download full records (JSON)').click()]);
            const batch=JSON.parse(fs.readFileSync(await copy.path(),'utf8'));
            assert.equal(batch.work.find(row=>row.name===nora).photos[0].dataUrl,photo);
            assert.ok(!JSON.stringify(accounts.G).includes('lighthouse'));
            pass('A peer waits for the photo tab to recover the original bytes before a remote name is reused');
            await p.evaluate(()=>wftLocal.setItem(WFT_RECOVERED_PREFIX+'damaged','{unreadable'));
            await p.reload();await connected('G');
            await p.locator('#recoveredList summary').first().click();
            assert.match(await el('recoveredList').innerText(),/last lighthouse/);
            await el('recoveredWork').evaluate(e=>e.scrollIntoView({block:'start'}));
            const [raw]=await Promise.all([p.waitForEvent('download'),p.getByText('Download unreadable copy').click()]);
            assert.equal(fs.readFileSync(await raw.path(),'utf8'),'{unreadable');
            assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
            await shot('partial-recovery');
            assert.equal(await p.evaluate(()=>wftLocal.getItem(WFT_RECOVERED_PREFIX+'damaged')),'{unreadable');
            await p.evaluate(()=>{
                wftLocal.setItem(WFT_RECOVERED_PREFIX+'damaged',JSON.stringify({savedAt:new Date().toISOString(),
                    work:[{name:'Unreadable',sessions:[{date:{toString:null}}]}]}));
                showRecoveredWork();
            });
            // The valid entry was left open while we downloaded the damaged
            // copy. Refreshing its neighbor must preserve that reading state.
            const valid = p.locator('#recoveredList details').filter({ hasText: 'last lighthouse' });
            assert.equal(await valid.evaluate(entry => entry.open), true);
            assert.match(await el('recoveredList').innerText(),/last lighthouse/);
            await valid.locator('summary').click();
            assert.equal(await valid.evaluate(entry => entry.open), false);
            await valid.locator('summary').click();
            assert.match(await el('recoveredList').innerText(),/last lighthouse/);
            assert.ok(await p.getByText('Download unreadable copy').isVisible());
            pass('A damaged recovery copy can be downloaded without hiding the valid copy');
            await p.context().close();

            p=oldDevice;await sync();
            assert.ok(await p.evaluate(uri=>!wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY) &&
                JSON.stringify(buildWftEmergencyBackupObject()).includes(uri) && !selectedImages.length,icon));
            await p.reload();await connected('G');await click('toolTabBtn');
            assert.equal(await el('studentWriting').inputValue(),'');
            await p.locator('#recoveredList summary').first().click();
            assert.match(await el('recoveredList').innerText(),/poem from the old class/);
            await el('studentSelect').selectOption(nora);
            assert.equal(await el('studentWriting').inputValue(),'');
            assert.deepEqual(accounts.G['wft-portfolio.json'][nora].sessions.map(x=>x.originalText),['The new class drew an oak.']);
            assert.match(await el('recoveredList').innerText(),/Previous sign-in story/);
            await shot('isolated');
            await write(p,'A new draft for the correct student.');
            await p.evaluate(n=>{
                const key=wftWritingDraftKey(n);
                window.originalDraft=wftLocal.getItem(key);
                wftLocal.setItem(key,'broken');
            },nora);
            await click('analyzeBtn');
            await p.waitForFunction(()=>analysisError.textContent.includes('Could not verify the saved draft'));
            assert.equal(await el('studentWriting').inputValue(),'A new draft for the correct student.');
            await p.evaluate(n=>wftLocal.setItem(wftWritingDraftKey(n),originalDraft),nora);
            pass('Reusing a name separates a returning device’s draft from the new portfolio');

            await p.setViewportSize({width:390,height:844});await portfolio(nora);
            await p.locator('.practice-excerpt').first().waitFor();
            await el('portfolioStudentSelect').evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
            assert.ok(await p.evaluate(()=>document.querySelector('.practice-excerpt').getBoundingClientRect().bottom<=innerHeight &&
                !document.querySelector('.portfolio-stats-grid') && document.documentElement.scrollWidth===innerWidth));
            await shot('compact');
            await p.locator('.practice-history summary').click();
            assert.ok(await p.locator('.portfolio-chart-data table').isVisible());
            pass('Practice writing appears within the first phone screen and the score history remains available');

            await p.setViewportSize({width:320,height:720});
            await p.evaluate(()=>document.documentElement.style.fontSize='200%');
            await admin();await beginArchive();
            const focusVisible=()=>p.evaluate(()=>{const b=document.activeElement.getBoundingClientRect();return b.top>=0 && b.bottom<=innerHeight;});
            assert.ok(await focusVisible());await shot('long-warning');
            await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.innerText),'Cancel');
            assert.ok(await focusVisible());await p.keyboard.press('Tab');assert.ok(await focusVisible());
            await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>document.activeElement.innerText),'Archive Current School Year');
            pass('Enlarged archive confirmation starts visibly and tabs to Cancel before Create Archive');
            for (const tab of [teacher,returning,oldDevice]) await tab.context().close();

            const oldEntries=[{date:'05/01/2026',title:'Winter',originalText:'The ice broke.',overall:60},
                {date:'04/04/2026',title:'Spring',originalText:'The birds sang.',overall:90}];
            accounts.H={'wft-settings.json':{students:[nora]},'wft-portfolio.json':{[nora]:{sessions:oldEntries}}};
            await openDevice('H');
            const ids=()=>p.evaluate(n=>getPortfolioData()[n].sessions.map(x=>x.id).sort(),nora);
            const initial=await ids();assert.equal(initial.length,2);
            for(let reload=0;reload<2;reload++) {await p.reload();await connected('H');assert.deepEqual(await ids(),initial);}
            assert.equal(await p.evaluate(entries=>new Set(normalizePortfolioData({Z:{sessions:[entries[0],entries[0]]}}).Z.sessions.map(s=>s.id)).size,oldEntries),2);
            await portfolio(nora);await p.locator('.session-card').first().waitFor();
            assert.match(await el('portfolioContent').innerText(),/90%[\s\S]*Up 30 percentage points/);
            const [ordered]=await Promise.all([p.waitForEvent('download'),click('exportSelectedStudentBtn')]);
            const sortedZip=await JSZip.loadAsync(fs.readFileSync(await ordered.path()));
            assert.match(await sortedZip.file(/Portfolio\.html$/)[0].async('string'),/90%[\s\S]*Up 30 percentage points/);
            assert.ok(await p.evaluate(entries=>buildStudentPortfolioHtml('Z',{sessions:entries.reverse()},'2026').includes('Up 30 percentage points'),oldEntries));
            await shot('ordered');
            pass('Calendar dates establish the same latest score and trend in both views regardless of input order');
            await finishArchive();
            pass('Sessions without IDs stay distinct and stable on reload and allow verified archiving');
            await p.context().close();

            accounts.J={'wft-settings.json':{students:[nora]},'wft-portfolio.json':{[nora]:story('page','The lark flew.')}};
            accounts.J['wft-portfolio.json'][nora].sessions[0].images=[{name:'Page.png',driveFileId:'photo'}];
            await openDevice('J');await portfolio(nora);await p.locator('.session-card').first().waitFor();
            await p.evaluate(uri=>{
                window.started=0;
                downloadDriveFileAsBlobPromise=()=>new Promise(resolve=>{started++;window.releasePhoto=()=>resolve(dataUrlToBlobPromise(uri));});
            },icon);
            const withPhoto=p.waitForEvent('download');
            await el('studentExportImages').check();await click('exportSelectedStudentBtn');
            await p.waitForFunction(()=>window.started);
            assert.ok(await el('exportSelectedStudentBtn').isDisabled() && await el('studentExportImages').isDisabled());
            assert.match(await el('studentExportStatus').innerText(),/with available photos/);
            await p.evaluate(()=>exportSelectedStudentPortfolio());
            assert.equal(await p.evaluate(()=>started),1);
            await shot('busy');
            await p.evaluate(()=>releasePhoto());
            const included=await withPhoto;
            await el('studentExportImages').uncheck();
            const [excluded]=await Promise.all([p.waitForEvent('download'),click('exportSelectedStudentBtn')]);
            assert.notEqual(included.suggestedFilename(),excluded.suggestedFilename());
            assert.match(await el('studentExportStatus').innerText(),/no photos/);
            pass('A slow photo download blocks overlapping exports and the ZIP names distinguish photo choices');
            const imageZip=await JSZip.loadAsync(fs.readFileSync(await included.path()));
            const photoHtml=await imageZip.file(/Portfolio\.html$/)[0].async('string');
            assert.match(photoHtml,/Photos folder/);assert.doesNotMatch(photoHtml,/Image not available/);
            assert.ok((await imageZip.file(/Photos\/.*\.png$/)[0].async('nodebuffer')).equals(fs.readFileSync(path.join(root,'apple-touch-icon.png'))));
            pass('Drive-only photo references direct readers to the included photo bytes');
            await p.context().close();
        }
    } finally {
        if(process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify({cases,errors}));
        await browser.close();
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
