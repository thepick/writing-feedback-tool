const assert = require('node:assert/strict');

// Replayable test fixtures. Decisions depend only on the seed and our model,
// never on application state, dates, or the generated student IDs.
function* actions(seed, steps) {
    const names = ['Ari','Bea','Cam','Dee','Eli','Fay','Gus','Hana'];
    const active = new Set();
    function draw(limit) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return (seed >>> 0) % limit;
    }
    for (let step=1; step<=steps; step++) {
        const free = names.filter(n=>![...active].some(x=>x.toLowerCase()===n.toLowerCase()));
        const from = [...active][draw(active.size || 1)];
        const to = free[draw(free.length || 1)];
        const roll = draw(100);
        if (!active.size || (roll<21 && to)) {
            active.add(to);
            yield ['add',to];
        } else if (roll<38) {
            active.delete(from);
            yield ['remove',from];
        } else if (roll<62) {
            const next = roll<54 && to ? to : (from===from.toUpperCase() ? from.toLowerCase() : from.toUpperCase());
            active.delete(from);
            active.add(next);
            yield ['rename',from,next];
        } else yield ['write',from,'essay-'+step];
    }
}

async function sequence(browser, {open,reload,sharedDrive,synced}, seed, operations) {
    const page = await open(browser,{});
    let peer;
    const drive = sharedDrive({});
    const roster = new Map(), issued = new Set(), trace = [];
    const read = p=>p.evaluate(()=>({
        active:students.slice(),
        students:JSON.parse(wftLocal.getItem('wft_students')||'[]'),
        settings:JSON.parse(wftLocal.getItem('wft_settings')||'{}'),
        portfolio:JSON.parse(wftLocal.getItem('wft_portfolio')||'{}')
    }));
    async function prepare(p) {
        await drive.connect(p);
        await p.evaluate(()=>{
            window.alerts=[];
            alert=m=>alerts.push(m);
            wftConfirm=async()=>true;
        });
    }
    function verify(state) {
        const names = [...roster.keys()].sort();
        const map = state.settings.studentIdMap || {};
        if (state.active) assert.deepEqual(state.active.sort(),names);
        if (state.students) assert.deepEqual([...state.students].sort(),names);
        assert.deepEqual([...state.settings.students].sort(),names);
        assert.deepEqual(Object.keys(map).sort(),names);
        assert.deepEqual(state.settings.studentRecords.map(r=>[r.displayName,r.studentId]).sort(),
            names.map(name=>[name,roster.get(name).id]).sort());
        const actual=[], expected=[];
        for (const [name,{id,essays}] of roster) {
            assert.equal(map[name],id,'ID changed for '+name);
            for (const essay of essays) expected.push([essay,name,id,'Text for '+essay]);
        }
        for (const [name,record] of Object.entries(state.portfolio || {})) {
            if (name==='__syncMeta') continue;
            assert.ok(roster.has(name),'Unexpected portfolio for '+name);
            assert.equal(record.studentId,roster.get(name).id,'Wrong portfolio owner for '+name);
            for (const s of record.sessions) actual.push([s.id,name,s.studentId,s.originalText]);
        }
        assert.deepEqual(actual.sort(),expected.sort());
    }
    async function sync() {
        await synced(page);
        verify(drive.data);
        verify(await read(page));
    }
    try {
        await prepare(page);
        for (const [op,name,arg] of operations) {
            trace.push([op,name,arg]);
            if (op==='clock') {
                await page.clock.setFixedTime(new Date(name));
                continue;
            }
            if (op==='sync') {
                await sync();
                peer=await open(browser,{});
                await prepare(peer);
                await synced(peer);
                verify(await read(peer));
                if (seed==='swap') {
                    await peer.evaluate(()=>{
                        for (const name of students) {
                            wftLocal.setItem(wftWritingDraftKey(name),JSON.stringify({
                                version:1, generation:'original-'+name, revision:'draft-'+name,
                                studentId:wftStudentId(name), current:{text:'Draft for '+name,genre:'__auto__',source:null}
                            }));
                        }
                    });
                }
                continue;
            }
            const {alerts,removedId}=await page.evaluate(async ([op,name,arg])=>{
                renderStudentList();
                if (op==='add') addStudent(name);
                if (op==='remove') await removeStudent(name);
                if (op==='rename') {
                    wftTextInput=async()=>arg;
                    await renameStudent(name);
                }
                if (op==='write') saveStudentSession(name,{id:arg,originalText:'Text for '+arg,createdAt:new Date().toISOString()});
                const removedId=op==='remove' ? getDeletionsData().deletedStudents[getDeletedStudentKey(name)]?.studentId : null;
                return {alerts:window.alerts.splice(0),removedId};
            },[op,name,arg]);
            assert.deepEqual(alerts,[]);
            if (op==='rename') assert.equal(await page.locator('#rosterStatus').textContent(),'Student renamed to '+arg+'.');
            const state=await read(page);
            if (op==='add') {
                const id=state.settings.studentIdMap[name];
                assert.ok(id && !issued.has(id),'Enrollment must get a fresh ID');
                issued.add(id);
                roster.set(name,{id,essays:[]});
            } else if (op==='remove') {
                assert.equal(removedId,roster.get(name).id,'Deletion belongs to another enrollment');
                roster.delete(name);
            } else if (op==='rename') {
                roster.set(arg,roster.get(name));
                roster.delete(name);
            } else roster.get(name).essays.push(arg);
            verify(state);
            if (trace.length%13===0) await sync();
            if (trace.length%37===0) {
                await reload(page);
                await prepare(page);
                verify(await read(page));
            }
        }
        await sync();
        if (seed==='clock') assert.ok(!drive.data.portfolio?.__syncMeta,'A known deletion was archived as unseen writing');
        if (peer) {
            await synced(peer);
            verify(await read(peer));
            await reload(peer);
            verify(await read(peer));
            if (seed==='swap') {
                const drafts=await peer.evaluate(()=>({
                    active:Object.fromEntries(students.map(n=>[n,wftReadDraft(n).record])),
                    saved:wftLocal.keys().filter(k=>k.startsWith(WFT_RECOVERED_PREFIX))
                        .flatMap(k=>JSON.parse(wftLocal.getItem(k)).work)
                        .map(row=>[row.studentId,row.draft?.current.text])
                }));
                for (const [name,record] of roster) {
                    const draft=drafts.active[name];
                    assert.ok(draft && !draft.deleted && draft.studentId===record.id && !draft.current.text);
                    const original=name==='Ari'?'Bea':'Ari';
                    assert.ok(drafts.saved.some(([id,text])=>id===record.id && text==='Draft for '+original));
                }
            }
            verify(drive.data);
        }
        const fresh=await open(browser,{});
        try {
            await prepare(fresh);
            await synced(fresh);
            verify(await read(fresh));
        } finally { await fresh.context().close(); }
        console.log('Sequence passed',seed,trace.length);
    } catch (e) {
        const stack=await page.evaluate(()=>wftSyncState.lastError?.stack);
        if (stack) console.error(stack.split('\n').slice(0,8).join('\n'));
        console.error('Sequence failed',seed,trace.length,JSON.stringify(trace.slice(-13)));
        throw e;
    } finally {
        if (peer) await peer.context().close();
        await page.context().close();
    }
}

module.exports = function recordCases(helpers) {
    return {
        async rejectAmbiguousRename(browser) {
            const page=await helpers.open(browser,{});
            try {
                const errors=await page.evaluate(async ()=>{
                    addStudent('Ari');
                    const first=wftStudentId('Ari');
                    wftTextInput=async()=>'Bea';
                    await renameStudent('Ari');
                    addStudent('Ari');
                    await removeStudent('Ari');
                    const record=(studentId,id)=>({studentId,sessions:[{studentId,id,originalText:id}]});
                    const source=record(first,'old');
                    const other=record(first,'other');
                    // Two direct inputs for one final slot, in either order,
                    // and a third owner with no documented relation to Ari.
                    return [{Ari:source,Bea:other},{Bea:other,Ari:source},{Ari:record('unrelated','new')}].map(data=>{
                        try { applyDeletionsToPortfolio(data,getDeletionsData(),{remote:true}); }
                        catch(e) { return e.message; }
                        return '';
                    });
                });
                assert.match(errors[0],/ID conflict for Bea/);
                assert.match(errors[1],/ID conflict for Bea/);
                assert.match(errors[2],/different student named Ari/);
            } finally { await page.context().close(); }
        },
        deleteNamesakeAfterRename: b=>sequence(b,helpers,'namesake',[
            ['add','Ari'],['write','Ari','original'],['sync'],['rename','Ari','Bea'],
            ['add','Ari'],['write','Ari','replacement'],['remove','Ari']
        ]),
        slowRosterClock: b=>sequence(b,helpers,'clock',[
            ['clock','2026-10-10T10:10:10Z'],['add','Ari'],['write','Ari','first'],
            ['add','Bea'],['write','Bea','second'],['sync'],
            ['clock','2026-10-10T10:09:10Z'],['remove','Ari'],['remove','Bea'],
            ['add','Bea'],['write','Bea','third']
        ]),
        swapRosterNames: b=>sequence(b,helpers,'swap',[
            ['add','Ari'],['add','Bea'],['write','Ari','hill'],['write','Bea','lake'],['sync'],
            ['rename','Ari','Cam'],['rename','Bea','Ari'],['rename','Cam','Bea']
        ]),
        async recordSequences(browser) {
            const seeds=(process.env.WFT_SEEDS || '302009859,651466738').split(',').map(Number);
            const steps=Number(process.env.WFT_STEPS || 160);
            assert.ok(Number.isSafeInteger(steps) && steps>0);
            // Keep the failing seeds above and vary the extra nightly run.
            if (process.env.GITHUB_EVENT_NAME==='schedule' && !process.env.WFT_SEEDS) {
                seeds.push(Number(process.env.GITHUB_RUN_NUMBER));
            }
            for (const seed of seeds) {
                assert.ok(Number.isInteger(seed) && seed>0 && seed<=0xffffffff);
                await sequence(browser,helpers,seed,actions(seed,steps));
            }
        }
    };
};
