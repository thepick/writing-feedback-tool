const { chromium } = require('./support/previous-workspace');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const localApp = require('./support/local-app-route');
const root = path.resolve(__dirname, '..');
const url = 'http://127.0.0.1:8765/';
const cases = [], errors = [];
function pass(name) {
    assert.deepEqual(errors, []);
    cases.push({name, passed:true});
    console.log('PASS', name);
}

(async () => {
    const browser = await chromium.launch({ channel:'msedge', headless:true });
    const context = await browser.newContext({viewport:{width:390,height:844}, reducedMotion:'reduce'});
    await context.route('**/*', route => localApp(route,root));
    context.on('page', page => page.on('pageerror', e => errors.push(e.message)));
    let p;
    const ready = () => p.waitForFunction(() => window.wftWritingDraft);
    async function fresh() {
        if (p) {
            await p.goto('about:blank');
            await p.close();
        }
        p = await context.newPage();
        p.setDefaultTimeout(18000);
        p.on('dialog', d => d.dismiss());
        await p.goto(url);
        await ready();
        await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
        await reload();
    }
    async function reload() { await p.reload(); await ready(); }
    const el = id => p.locator('#'+id), click = id => el(id).click(), key = k => p.keyboard.press(k);
    const write = s => el('studentWriting').fill(s), settings = () => p.locator('.settings-gear-btn').click();
    const ok = () => p.locator('.wft-confirm-ok').click();
    async function admin() {
        await click('adminTabBtn');
        if (!await el('studentNameInput').isVisible()) await click('toggleRosterBtn');
    }
    async function add(name) {
        await el('studentNameInput').fill(name);
        await key('Enter');
        await p.waitForFunction(n => students.includes(n), name);
    }
    async function rename(from, to) {
        await p.getByRole('button',{name:'Manage Student'}).click();
        await el('wftManageStudentSelect').selectOption(from);
        await ok();
        await p.locator('.wft-modal-input').fill(to);
        await ok();
        await ok();
    }
    async function analyze() {
        await click('analyzeBtn');
        await p.waitForFunction(() => !isAnalyzing && latestAnalysisData);
    }
    async function signIn() {
        await p.evaluate(() => {
            stopWftSyncPolling();
            stopDriveAutoSync();
            scheduleWftCloudSync = () => {};
            window.flushes = 0;
            driveAccessToken = 'simulated-no-network';
            flushWftCloudSyncNow = async () => { flushes++; return false; };
        });
    }
    async function save() {
        await signIn();
        await click('syncPortfolioBtnBottom');
        await p.waitForFunction(() => !manualSyncInProgress);
        assert.equal(await p.evaluate(() => getPendingPortfolioSync()), null);
    }
    const shot = (page, name) => process.env.WFT_AUDIT_IMAGES
        ? page.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES, name+'.png')}) : null;
    const name = 'Nora Moss', corrected = 'Nora Moon';
    const select = n => el('studentSelect').selectOption(n);
    async function start() {
        await fresh();
        await click('setupStudentAction');
        await add(name);
        await click('toolTabBtn');
    }
    async function portfolio(n = name) {
        await click('portfolioTabBtn');
        await el('portfolioStudentSelect').selectOption(n);
    }
    async function exported() {
        const [file] = await Promise.all([p.waitForEvent('download'), click('exportSelectedStudentBtn')]);
        const zip = await require('jszip').loadAsync(fs.readFileSync(await file.path()));
        const html = await zip.file(/html$/i)[0].async('string');
        const q = await context.newPage();
        await q.setContent(html);
        return q;
    }
    async function staleMerge(cloud) {
        return p.evaluate(async old => {
            stopWftSyncPolling();
            stopDriveAutoSync();
            scheduleWftCloudSync = () => {};
            let uploaded, downloads = 0;
            findWftFilesByNamePromise = async () => [{id:'file',name:WFT_PORTFOLIO_FILENAME,modifiedTime:'2026-12-20T00:00:00Z'}];
            downloadWftJsonFilePromise = async () => { downloads++; return uploaded || old; };
            uploadWftJsonFilePromise = async (n,v) => { uploaded = v; return 'file'; };
            await syncWftPortfolioIfNeeded('manual');
            const summary = m => m && Object.fromEntries(Object.entries(m).filter(([k,v])=>v.sessions?.length)
                .map(([k,v])=>[k,v.sessions.map(s=>s.originalText)]));
            return {downloads,local:summary(getPortfolioData()),upload:summary(uploaded)};
        },cloud);
    }
    await context.route('**/jszip@3.10.2/dist/jszip.min.js', r=>r.fulfill({
        path:require.resolve('jszip/dist/jszip.min.js'),contentType:'application/javascript'
    }));
    try {
        const parrot = 'My parrot sang at dawn.', dragonfly = 'A dragonfly landed on a lily.';
        await start();
        await write(parrot);
        await analyze();
        await save();
        await reload();
        const cloud = await p.evaluate(()=>JSON.parse(localStorage.wft_portfolio));
        const slow = await context.newPage();
        await slow.goto(url);
        await slow.waitForFunction(()=>window.wftWritingDraft);
        await slow.evaluate(old=>{
            stopWftSyncPolling();
            stopDriveAutoSync();
            scheduleWftCloudSync=()=>{};
            findWftFilesByNamePromise=async()=>[{id:'slow',name:WFT_PORTFOLIO_FILENAME}];
            downloadWftJsonFilePromise=()=>new Promise(resolve=>{window.releaseRead=()=>resolve(old);});
            uploadWftJsonFilePromise=async()=>{throw Error('Should not upload stale portfolio');};
            window.slowRead=syncWftPortfolioIfNeeded('manual');
        },cloud);
        await slow.waitForFunction(()=>window.releaseRead!==undefined);
        await admin();
        await rename(name,corrected);
        await p.waitForFunction(n=>students.includes(n),corrected);
        assert.equal(await slow.evaluate(()=>{releaseRead();return slowRead;}),false);
        assert.ok(await slow.evaluate(()=>wftSyncState.needsSyncAfterCurrent));
        await slow.close();
        await reload();
        const first = await staleMerge(cloud);
        assert.ok(first.downloads);
        assert.deepEqual(first.local,{[corrected]:[parrot]});
        await reload();
        await admin();
        await add(name);
        await click('toolTabBtn');
        await select(name);
        await write(dragonfly);
        await analyze();
        await save();
        await reload();
        const merged = await staleMerge(cloud);
        assert.ok(merged.downloads);
        assert.deepEqual(merged.local,{[corrected]:[parrot],[name]:[dragonfly]});
        await p.evaluate(()=>{ wftSyncState.pendingPortfolioPush=true; });
        assert.deepEqual((await staleMerge(cloud)).upload,merged.local);
        await reload();
        for (const [owner,expected] of Object.entries(merged.local)) {
            await portfolio(owner);
            const q = await exported();
            assert.deepEqual(await q.locator('pre').allInnerTexts(),expected);
            await q.close();
        }
        const unmarked=await p.evaluate(()=>{
            const d=getDeletionsData();
            const moves=mergeWftDeletions({},d).sessionMoves;
            delete d.sessionMoves;
            localStorage.setItem(WFT_DELETIONS_STORAGE_KEY,JSON.stringify(d));
            return moves;
        });
        assert.ok(Object.keys(unmarked).length);
        // A verified ID survives a missing move log. The new student's
        // local-only work still needs explicit approval before upload.
        const owners = await p.evaluate(()=>getRawSettings().studentIdMap);
        assert.equal(cloud[name].sessions[0].studentId,owners[corrected]);
        assert.notEqual(owners[corrected],owners[name]);
        await assert.rejects(staleMerge(cloud),/saved only on this device/);
        assert.ok(await p.evaluate(()=>wftSyncState.portfolioNeedsApproval));
        const conflict = structuredClone(cloud);
        conflict[name].studentId = owners[name];
        await assert.rejects(staleMerge(conflict),/Student ID conflict/);
        for (const [owner,expected] of Object.entries(merged.local)) {
            const entries=await p.evaluate(n=>getPortfolioData()[n].sessions.map(s=>[s.studentId,s.originalText]),owner);
            assert.deepEqual(entries,expected.map(text=>[owners[owner],text]));
        }
        pass('A stale download before and after a name is reused keeps both portfolios and exports separate');

        await start();
        const other = await context.newPage();
        await other.goto(url);
        await other.waitForFunction(()=>window.wftWritingDraft);
        await admin();
        await add('Ada Brook');
        await click('toolTabBtn');
        await select('Ada Brook');
        await write('The heron stood still.');
        await analyze();
        await other.locator('#adminTabBtn').click();
        const field = other.locator('#studentNameInput');
        if (!await field.isVisible()) await other.locator('#toggleRosterBtn').click();
        await field.fill('Ben May');
        await field.press('Enter');
        await other.waitForFunction(()=>students.includes('Ben May'));
        for (const page of [other,p]) {
            await page.reload();
            await page.waitForFunction(()=>window.wftWritingDraft);
            assert.deepEqual(await page.evaluate(()=>students.slice().sort()),['Ada Brook','Ben May',name]);
            assert.equal(await page.evaluate(()=>getPendingPortfolioSync().studentName),'Ada Brook');
            assert.equal(await page.evaluate(()=>!!pendingNeedsRecovery(getPendingPortfolioSync())),false);
        }
        await other.close();
        await click('toolTabBtn');
        await select('Ada Brook');
        assert.equal(await el('studentWriting').inputValue(),'The heron stood still.');
        await save();
        await reload();
        await portfolio('Ada Brook');
        assert.equal(await p.locator('.session-card').count(),1);
        pass('Disjoint roster additions from two tabs preserve the report, draft and saved entry');

        await start();
        const original = 'I foun a red rok.';
        await write(original);
        await analyze();
        await save();
        await reload();
        await portfolio();
        await p.locator('.portfolio-session-summary').first().click();
        const practice = await exported();
        for (const page of [p,practice]) {
            const card = page.locator('.session-card').first();
            const body = await card.innerText();
            assert.equal(body.split(original).length,2);
            assert.match(body,/Spelling and grammar were not checked/);
            assert.doesNotMatch(body,/What detail would help|You put your idea|Your Writing Strength|Grow Goal|\?/i);
            assert.doesNotMatch(body,/Corrected Writing|Scores:|nice job with you/i);
            assert.equal(await card.locator('.session-chip,.chip').count(),0);
        }
        await shot(practice,'practice-export');
        await practice.close();
        pass('Saved and downloaded practice writing has one original and an explanation without coaching');

        await p.locator('.btn-reassess').first().click();
        await ok();
        await p.waitForFunction(()=>activePortfolioReassessmentSource && !isPreparingImages);
        const revision = 'I found a smooth red rock.';
        await write(revision);
        await analyze();
        await portfolio();
        if (!await p.locator('.portfolio-session-body').first().isVisible())
            await p.locator('.portfolio-session-summary').first().click();
        const remove = p.locator('.session-remove-action .btn-delete');
        await remove.click();
        await p.getByText(/A reassessment is waiting/).waitFor();
        await p.locator('.wft-confirm-cancel').click();
        assert.equal(await p.evaluate(n=>getPortfolioData()[n].sessions.length,name),1);
        await remove.click();
        await ok();
        await p.waitForFunction(()=>pendingRecoveryReason(getPendingPortfolioSync())==='source');
        await reload();
        await click('toolTabBtn');
        await el('restorePreviousReport').scrollIntoViewIfNeeded();
        await shot(p,'keep-new');
        assert.equal(await el('restorePreviousReport').innerText(),'Keep as new entry');
        await click('restorePreviousReport');
        await p.locator('.wft-confirm-cancel').click();
        assert.ok(await p.evaluate(()=>getPendingPortfolioSync().replaceSource));
        await p.evaluate(()=>{
            const write=Storage.prototype.setItem;
            Storage.prototype.setItem=function(k,v){
                if(k===PENDING_PORTFOLIO_SYNC_KEY){
                    Storage.prototype.setItem=write;
                    throw new Error('Simulated quota failure');
                }
                return write.call(this,k,v);
            };
        });
        await click('restorePreviousReport');
        await ok();
        assert.ok(await p.evaluate(()=>getPendingPortfolioSync().replaceSource));
        await reload();
        await click('toolTabBtn');
        await click('restorePreviousReport');
        await ok();
        await p.waitForFunction(()=>!getPendingPortfolioSync().replaceSource);
        await reload();
        await save();
        await reload();
        assert.deepEqual(await p.evaluate(n=>getPortfolioData()[n].sessions.map(s=>s.originalText),name),[revision]);
        pass('Removal warns about a pending reassessment and only explicit recovery saves one new entry');
        await start();
        const long = 'Alexandria Del Rosario-Villanueva';
        await admin();
        await add(long);
        await add(long+' II');
        await p.setViewportSize({width:320,height:844});
        for (const student of [long,long+' II']) {
            await click('toolTabBtn');
            await select(student);
            assert.equal(await el('writerName').innerText(),student);
            await el('writerName').evaluate(e=>e.scrollIntoView({block:'center'}));
            await shot(p,student===long?'first-writer':'second-writer');
            await admin();
            const row = p.locator('.student-item').filter({has:p.getByText(student,{exact:true})});
            await row.locator('.btn-delete').click();
            await p.getByText('Delete “'+student+'” from the current class',{exact:false}).waitFor();
            await p.locator('.wft-confirm-cancel').click();
        }
        await p.addStyleTag({content:'html{font-size:28px!important}'});
        assert.ok(await p.locator('.student-item .btn-delete').evaluateAll(nodes=>nodes.every(node=>{
            const r=node.getBoundingClientRect();
            return r.left>=0 && r.right<=innerWidth && node.scrollWidth<=node.clientWidth+1;
        })));
        await shot(p,'admin');
        const row = p.locator('.student-item').filter({has:p.getByText(long,{exact:true})});
        await row.locator('.btn-delete').click();
        const replacement = await context.newPage();
        replacement.on('dialog',d=>d.dismiss());
        await replacement.goto(url);
        await replacement.waitForFunction(()=>window.wftWritingDraft);
        await replacement.locator('#adminTabBtn').click();
        if (!await replacement.locator('#studentNameInput').isVisible()) await replacement.locator('#toggleRosterBtn').click();
        await replacement.locator('.student-item').filter({has:replacement.getByText(long,{exact:true})}).locator('.btn-delete').click();
        await replacement.locator('.wft-confirm-ok').click();
        await replacement.waitForFunction(n=>!students.includes(n),long);
        await replacement.locator('#studentNameInput').fill(long);
        await replacement.locator('#studentNameInput').press('Enter');
        await replacement.waitForFunction(n=>students.includes(n),long);
        // Wait for the final guarded deletion check, not just its confirmation click.
        const [staleNotice] = await Promise.all([p.waitForEvent('dialog'),ok()]);
        assert.match(staleNotice.message(),/changed in another tab/);
        assert.ok(await p.evaluate(n=>JSON.parse(localStorage.wft_students).includes(n),long));
        await replacement.close();
        pass('Full names and confirmation dialogs distinguish near-identical names at 320px');

        await start();
        await write('I found a robin.');
        await analyze();
        await save();
        await reload();
        await p.evaluate(n=>{
            const sample=getPortfolioData()[n].sessions[0];
            // A scored example needs a scored report. The original practice
            // report deliberately keeps a null total even if old fields disagree.
            if (reportOverall({...sample,overall:99})!==null) throw Error('Practice acquired a grade');
            const records=[null,42,88,79,64].map((score,i)=>({...sample,overall:score,
                assessment:score==null ? sample.assessment : {...sample.assessment,status:'complete',overall:score,categories:{Ideas:6}},
                id:'example-'+i,
                createdAt:'2026-12-'+(10+i)+'T08:00:00Z',date:(10+i)+'/12/2026',
                categoryScores:score==null?{}:{Ideas:6},gradeLabel:i===4?'Grade 6':'Grade 5',
                title:['A robin','Our school garden','The old lighthouse','Weekend in the park','My grandparents'][i]}));
            savePortfolioData({[n]:{sessions:records}},true);
        },name);
        await p.setViewportSize({width:960,height:1050});
        await portfolio();
        const scored = await exported();
        for (const page of [p,scored]) {
            const body = await page.locator('body').innerText();
            assert.match(body,/Down 15 percentage points from previous writing/);
            assert.match(body,/Scores are not directly comparable/);
            assert.doesNotMatch(body,/Scores: \{/);
            const ratios = await page.locator('.session-score').evaluateAll(nodes=>nodes.map(node=>{
                function lum(css) {
                    const [r,g,b] = css.match(/\d+/g).map(v=>v/255).map(t=>t<=0.04045?t/12.92:((t+0.055)/1.055)**2.4);
                    return 0.2126*r+0.7152*g+0.0722*b;
                }
                const style = getComputedStyle(node);
                return (lum(style.backgroundColor)+0.05)/(lum(style.color)+0.05);
            }));
            console.log('contrast',ratios);
            assert.equal(ratios.length,5);
            assert.ok(ratios.every(v=>v>=4.5));
            await page.setViewportSize({width:320,height:900});
            await page.addStyleTag({content:'html{font-size:200%!important}'});
            const title=page.locator('.session-title').filter({hasText:'My grandparents'}).first();
            await title.evaluate(e=>e.scrollIntoView({block:'center'}));
            await shot(page,page===p?'badge-phone':'export-phone');
            assert.ok(await title.evaluate(e=>e.getBoundingClientRect().width>125));
            assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
            await page.emulateMedia({forcedColors:'active'});
            assert.ok(await page.locator('.session-score').evaluateAll(nodes=>nodes.every(e=>{
                const s=getComputedStyle(e);
                return s.color!==s.backgroundColor && e.getBoundingClientRect().right<=innerWidth;
            })));
        }
        await scored.close();
        for (const score of ['', 'N/A', null]) {
            const html=await p.evaluate(score=>buildStudentPortfolioHeaderHtml('Student',[{date:'2026-12-12',overall:score},{date:'2026-12-11',overall:64}],'Year'),score);
            assert.match(html,/Not scored/);
            assert.doesNotMatch(html,/NaN|percentage points/);
        }
        assert.deepEqual(await p.evaluate(()=>[1,-1.5,0,null].map(formatWftTrend)),[
            'Up 1 percentage point from previous writing','Down 1.5 percentage points from previous writing',
            'No change from previous writing',''
        ]);
        pass('HTML and live portfolio agree on score changes, assessment context, readability and reflow');
        await start();
        await write('My kitten fell asleep.');
        await analyze();
        await write('Then I drew a picture of her.');
        const counts=await p.evaluate(()=>{
            const markers=getDeletionsData();
            const read=Storage.prototype.getItem, normalize=normalizeDeletionsData;
            let reads=0, normal=0, checks=[];
            Storage.prototype.getItem=function(k){
                if(k===WFT_DELETIONS_STORAGE_KEY) reads++;
                return read.call(this,k);
            };
            normalizeDeletionsData=function(...args){normal++;return normalize(...args);};
            try {
                let i=0;
                for(const size of [0,100,500]){
                    for(;i<size;i++)recordSessionDeletion('Student '+(i%25),'sess_'+i,markers);
                    localStorage.setItem(WFT_DELETIONS_STORAGE_KEY,JSON.stringify(markers));
                    for(let j=0;j<34;j++){
                        reads=normal=0;
                        studentWriting.value+='a';
                        studentWriting.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'a'}));
                        checks.push([reads,normal]);
                    }
                }
            } finally {
                Storage.prototype.getItem=read;
                normalizeDeletionsData=normalize;
            }
            return checks;
        });
        console.log('Input checks',counts.length,Array.from(new Set(counts.map(String))));
        assert.ok(counts.every(([reads,normal])=>reads===1 && normal===1));
        const tab=await context.newPage();
        await tab.goto(url);
        await tab.waitForFunction(()=>window.wftWritingDraft);
        await tab.evaluate(()=>localStorage.setItem('wft_students','[]'));
        // Storage notifications between renderer processes are asynchronous.
        await p.waitForFunction(()=>localStorage.getItem('wft_students')==='[]');
        assert.deepEqual(await p.evaluate(()=>{
            const pending=getPendingPortfolioSync();
            return [pendingRecoveryReason(pending),commitPendingPortfolioSync(pending),!!getPendingPortfolioSync()];
        }),['owner',false,true]);
        await tab.close();
        pass('One read and normalization per edit, with a fresh ownership check after a roster change');
    } finally {
        if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify({cases}));
        await browser.close();
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
