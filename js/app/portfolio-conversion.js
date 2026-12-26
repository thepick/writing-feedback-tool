// Previously saved classes are never imported at startup.
const PortfolioConversion = (function(){
    const legacy=wftLocal;
    const scope=wftStoragePrefix, account=wftWorkspaceId, generation=wftSessionGeneration;
    function check() {
        if (wftReports) return wftReports.guard();
        if (wftStoragePrefix!==scope || wftWorkspaceId!==account || wftWorkspaceLocked ||
            generation!==wftSessionGeneration || !wftSessionCurrent()) throw Error('Workspace changed.');
    }
    function readOriginal() {
        const keys=legacy.keys().filter(portfolioManaged).sort();
        return Object.fromEntries(keys.map(k=>[k,legacy.getItem(k)]));
    }
    async function digest(data) {
        const bytes=new TextEncoder().encode(JSON.stringify(data));
        const hash=await crypto.subtle.digest('SHA-256',bytes);
        return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    }
    function validate(values,portfolio) {
        const settings=JSON.parse(values.wft_settings || '{}');
        const roster=JSON.parse(values.wft_students || '[]');
        const history=JSON.parse(values[WFT_LOG] || '{}');
        validateWftRequiredStorage('wft_settings',settings);
        validateWftRequiredStorage('wft_students',roster);
        validateWftRequiredStorage(WFT_LOG,history);
        validateWftPortfolioShape(portfolio);
        if (settings.apiKey || settings.accessToken || settings.refreshToken) throw Error('Move the legacy API key into the separate credential store first.');
        const owners=new Set();
        for (const [name,record] of Object.entries(portfolio)) {
            PortfolioStore.validate(name,record);
            if (record.studentId!==wftStudentId(name,settings) || owners.has(record.studentId)) throw studentIdentityConflict(name);
            owners.add(record.studentId);
        }
        if (values[WFT_PENDING]) {
            const p=JSON.parse(values[WFT_PENDING]);
            // Removing a student deliberately detaches an unsaved paper. It
            // retains its original ID until the teacher explicitly reassigns it.
            const owner=p.detached===true ? p.studentId : wftStudentId(p.studentName,settings);
            if (!owner || !p.sessionData || owner!==p.studentId || owner!==p.sessionData.studentId ||
                !p.sessionData.id) throw Error('Verify pending report ownership before conversion.');
        }
        for (const [key,raw] of Object.entries(values)) {
            if (!portfolioManaged(key) || key===WFT_BOOK || typeof raw!=='string') throw Error('Unexpected recovery key.');
            if (key.startsWith('wft_removed_work_v1:') || key.startsWith('wft_writing_draft_v1:') || key===WFT_UPLOAD) JSON.parse(raw);
        }
    }
    function normalize(raw) {
        const values={...raw}, portfolio=JSON.parse(values[WFT_BOOK] || '{}');
        delete values[WFT_BOOK];
        validateWftPortfolioShape(portfolio);
        const settings=JSON.parse(values.wft_settings || '{}');
        const roster=JSON.parse(values.wft_students || '[]');
        const history=normalizeDeletionsData(JSON.parse(values[WFT_LOG]||'{}'));
        const extras={};
        for (const name of Object.keys(portfolio)) if (!isWftPortfolioStudentKey(name)) {
            (extras.legacyMetadata ||= {})[name]=portfolio[name];
            delete portfolio[name];
        }
        initialStudentDirectory(settings,roster,portfolio,history);
        bindPortfolioStudents(portfolio,settings);
        for (const s of Object.values(portfolio)) for (const row of s.sessions) {
            if (!row.id) {
                const copy={...row};
                normalizeWftSessionDate(copy);
                row.id=copy.id;
            }
        }
        values.wft_settings=JSON.stringify(settings);
        validate(values,portfolio);
        return {portfolio,values,extras};
    }
    function state(data) { return {portfolio:data.portfolio,values:data.values,extras:data.extras}; }
    function equal(a,b) { return stableStringify(a)===stableStringify(b); }
    function inventory(data) {
        const rows=Object.values(data.portfolio).flatMap(r=>r.sessions);
        return {students:Object.keys(data.portfolio).length,reports:rows.length,
            snapshots:rows.filter(s=>s.notebookPrintHtml).length,
            photos:rows.reduce((n,s)=>n+(s.images?.length||0),0),
            drafts:Object.keys(data.values).filter(k=>k.startsWith('wft_writing_draft_v1:')).length,
            pending:!!data.values[WFT_PENDING],unsynced:!!data.values[WFT_UPLOAD]};
    }
    function tabDrafts() { return Object.fromEntries(wftTab.keys().filter(k=>k.startsWith('wft_writing_draft_v1:')).map(k=>[k,wftTab.getItem(k)])); }
    async function backup() {
        check();
        if (isAnalyzing || manualSyncInProgress) throw Error('Finish the active operation before making a recovery copy.');
        if (!wftReports && (localStorage.getItem(portfolioKey('receipt')) || localStorage.getItem(portfolioKey('expected'))))
            throw Error('Cannot certify the original class after conversion. Recover the active database first.');
        if (pendingPortfolioSync && ['photos-in-tab','memory'].includes(pendingPortfolioSyncPersistence))
            throw Error('The pending report has unsaved content. Save it locally or use the review copy.');
        const raw=wftReports ? null : readOriginal();
        const data=wftReports ? state(await wftReports.snapshot()) : normalize(raw);
        validate(data.values,data.portfolio);
        const tabs=tabDrafts();
        // Preserve current writing even if a draft timer has not fired. Keep
        // unassigned photos in recovery, outside class reports and sync.
        if (wftWritingDraft) {
            const current=wftDraftSnapshot();
            const photos=typeof selectedImages==='undefined' ? [] : structuredClone(selectedImages);
            if (current.text || photos.length) {
                data.extras.editor={owner:wftWritingDraft.owner,studentId:wftWritingDraft.studentId||null,current,photos};
            }
        }
        const content={format:'wft-recovery-v1',scope,owner:wftRetainedOwner(),raw,data,tabs,counts:inventory(data)};
        const checksum=await digest(content);
        check();
        return JSON.stringify({content,checksum});
    }
    async function verify(file) {
        const {content,checksum}=JSON.parse(file);
        if (content?.format!=='wft-recovery-v1' || content.scope!==scope || content.owner!==wftRetainedOwner() ||
            checksum!==await digest(content)) throw Error('Wrong workspace or damaged recovery copy.');
        validate(content.data.values,content.data.portfolio);
        if (!equal(inventory(content.data),content.counts)) throw Error('Recovery inventory mismatch.');
        return content;
    }
    async function reserve() {
        if (!navigator.locks) throw Error('Browser workspace locking is unavailable.');
        return new Promise((resolve,reject)=>{
            const held=navigator.locks.request(portfolioKey('editor'),{ifAvailable:true},lock=>{
                if (!lock) throw Error('Another tab owns this portfolio. Close it before reopening.');
                return new Promise(release=>resolve(()=>{ release();return held; }));
            }).catch(reject);
        });
    }
    function seal(key,value) {
        localStorage.setItem(portfolioKey(key),value);
        if (localStorage.getItem(portfolioKey(key))!==value) throw Error('Conversion receipt could not be verified.');
    }
    async function verifyFrozen(mark) {
        const hash=await digest(readOriginal());
        if (hash!==mark.fingerprint && hash!==mark.releasedHash) throw Error('Original class changed. Both versions were kept.');
    }
    async function verifyRows(db,id,expected) {
        const checked=await db.read(id);
        if (!equal(state(checked),expected)) throw Error('Copy verification failed. Original class retained.');
        return checked;
    }
    async function convert(file,{restore=false,closed=false,checkpoint=()=>{}}={}) {
        check();
        if (wftReports || !closed || isAnalyzing || manualSyncInProgress || wftSyncState.isSyncing)
            throw Error('Close older editors and finish outstanding operations first.');
        const release=await reserve();
        let db;
        try {
            const copy=await verify(file);
            const original=readOriginal(),fingerprint=await digest(original);
            if (restore) {
                if (Object.keys(JSON.parse(original[WFT_BOOK]||'{}')).length ||
                    JSON.parse(original.wft_students||'[]').length || original[WFT_PENDING] ||
                    Object.keys(original).some(k=>k.startsWith('wft_writing_draft_v1:')||k.startsWith('wft_removed_work_v1:')))
                    throw Error('Restore only into an empty disposable workspace.');
            } else if (!copy.raw || !equal(copy.raw,original)) throw Error('Source changed since the backup.');
            if (localStorage.getItem(portfolioKey('receipt')) || localStorage.getItem(portfolioKey('expected')))
                throw Error('Reopen the verified generation or use recovery.');
            // Prove room for receipt, draft and recovery journal while the original is still intact.
            try { seal('probe','h'.repeat(131072)); } finally { localStorage.removeItem(portfolioKey('probe')); }
            if (!restore) {
                const tabs=tabDrafts();
                if (!equal(tabs,copy.tabs)) throw Error('Tab draft changed since backup.');
            }
            if (restore && (Object.keys(tabDrafts()).length || wftDraftSnapshot().text || selectedImages.length)) throw Error('Save the current tab drafts first.');
            checkpoint('inspect');
            db=await PortfolioStore.open(scope,true);
            const id=await db.prepare(copy.data.portfolio,copy.data.values,fingerprint,copy.data.extras);
            checkpoint('copy');
            db.close();
            db=await PortfolioStore.open(scope);
            await verifyRows(db,id,copy.data);
            checkpoint('verify');
            check();
            if (!equal(original,readOriginal())) throw Error('Source changed while copying.');
            const dataHash=await digest(stableStringify(copy.data));
            if (!equal(original,readOriginal()) || (!restore && !equal(tabDrafts(),copy.tabs))) throw Error('Source changed before switch.');
            check();
            if (wftSyncState.isSyncing || manualSyncInProgress || isAnalyzing) throw Error('Class is busy. Try again after it finishes.');
            if (!restore && copy.data.extras.editor && (!equal(copy.data.extras.editor.current,wftDraftSnapshot()) ||
                !equal(copy.data.extras.editor.photos,selectedImages))) throw Error('Writing or photos changed since backup.');
            if (restore) for (const [key,value] of Object.entries(copy.tabs)) {
                if (!key.startsWith('wft_writing_draft_v1:')) throw Error('Invalid draft key.');
                wftTab.setItem(key,value);
                if (wftTab.getItem(key)!==value) throw Error('Could not recover tab drafts.');
            }
            let mark={scope,generation:id,fingerprint,dataHash,owner:wftRetainedOwner(),status:'prepared',proof:JSON.parse(file).checksum};
            seal('receipt',JSON.stringify(mark));
            seal('expected',id);
            checkpoint('receipt');
            await db.activate(id,check);
            checkpoint('activate');
            await verifyRows(db,null,copy.data);
            await verifyFrozen(mark);
            check();
            mark.status='complete';
            seal('receipt',JSON.stringify(mark));
            checkpoint('complete');
            return copy.counts;
        } finally {
            db?.close();await release();
            if (localStorage.getItem(portfolioKey('receipt'))) portfolioNotice('Reopen the class to verify the converted portfolio.', 'paused');
        }
    }
    async function reopen() {
        const release=await reserve();
        let db;
        try {
            if (WFT_STORAGE_ROOT && !localStorage.getItem(portfolioKey('receipt')) && !localStorage.getItem(portfolioKey('expected'))) {
                if (!wftSessionCurrent() || scope!==wftStoragePrefix || Object.keys(readOriginal()).length ||
                    localStorage.getItem(portfolioKey('intent'))) throw Error('Unexpected class data. Reopen to check storage.');
                const fingerprint=await digest({});
                const initial={portfolio:{},values:{},extras:{}};
                db=await PortfolioStore.open(scope,true);
                const id=await db.prepare({}, {}, fingerprint);
                const dataHash=await digest(stableStringify(initial));
                if (!wftSessionCurrent() || scope!==wftStoragePrefix || Object.keys(readOriginal()).length)
                    throw Error('Class changed during setup.');
                seal('receipt',JSON.stringify({scope,generation:id,owner:wftRetainedOwner(),fingerprint,dataHash,status:'prepared'}));
                db.close();
            }
            const receipt=localStorage.getItem(portfolioKey('receipt'));
            const guard=()=>{
                if (!wftSessionCurrent() || scope!==wftStoragePrefix || localStorage.getItem(portfolioKey('receipt'))!==receipt)
                    throw Error('Workspace changed during recovery.');
            };
            const mark=JSON.parse(receipt);
            const expected=localStorage.getItem(portfolioKey('expected'));
            if (!mark || mark.scope!==scope || mark.owner!==wftRetainedOwner() || (expected!==mark.generation && !(expected===null && mark.status==='prepared')) ||
                !['prepared','complete'].includes(mark.status)) throw Error('Missing or inconsistent conversion receipt.');
            await verifyFrozen(mark);
            db=await PortfolioStore.open(scope);
            if (mark.status==='prepared') {
                const staged=await db.read(mark.generation);
                if (staged.fingerprint!==mark.fingerprint || await digest(stableStringify(state(staged)))!==mark.dataHash) throw Error('Unverified staged copy.');
                if (!expected) seal('expected',mark.generation);
                await db.activate(mark.generation,guard);
            }
            let data=await db.read();
            if (data.generation!==mark.generation || data.fingerprint!==mark.fingerprint) throw Error('Portfolio generation mismatch.');
            if (mark.status==='prepared' && await digest(stableStringify(state(data)))!==mark.dataHash)
                throw Error('Incomplete activation. Use recovery.');
            const queue=JSON.parse(localStorage.getItem(portfolioKey('intent'))||'[]');
            for (const op of queue) {
                if (op.generation!==data.generation) throw Error('Recovery intent belongs to a different generation.');
                if (op.operation!==data.operation) {
                    await db.write(data.generation,op.revision,op,guard);
                    data=await db.read();
                }
            }
            guard();
            validate(data.values,data.portfolio);
            if (mark.owner!==wftRetainedOwner() || localStorage.getItem(portfolioKey('expected'))!==data.generation)
                throw Error('Class ownership changed during recovery.');
            if (queue.length) localStorage.removeItem(portfolioKey('intent'));
            if (!wftSessionCurrent() || wftStoragePrefix!==scope) throw Error('Workspace changed.');
            mark.status='complete';
            const active=JSON.stringify(mark);
            seal('receipt',active);
            const workspace=new PortfolioWorkspace(db,data,legacy,active);
            workspace.release=release;
            workspace.recheck=async(force=false)=>{
                if (!force && (wftWorkspaceLocked || workspace.direct || workspace.flight)) return;
                workspace.guard();
                await verifyFrozen(mark);
                const rev=await db.transaction('readonly',async tx=>(await PortfolioStore.head(tx,workspace.generation)).revision);
                if (!workspace.direct && !workspace.flight && rev!==workspace.revision) throw Error('A newer report exists. Reopen the class.');
            };
            workspace.install();
        } catch(e) {db?.close();await release();throw e;}
    }
    return {backup,verify,convert,reopen,inventory,readOriginal,digest};
})();

async function downloadPortfolioRecovery() {
    try {
        let file,rescue=false;
        try { file=await PortfolioConversion.backup(); }
        catch (failure) {
            // An interrupted write can leave a journal that cannot be replayed.
            // Preserve it alongside both versions, clearly separate from verified backups.
            const receipt=JSON.parse(localStorage.getItem(portfolioKey('receipt'))||'null');
            const owner=wftRetainedOwner();
            if (!wftSessionCurrent() || wftWorkspaceLocked || receipt?.owner!==owner || receipt.scope!==wftStoragePrefix)
                throw failure;
            let db,saved=null;
            try {
                db=await PortfolioStore.open(wftStoragePrefix);
                saved=await db.read();
            } catch {} finally {db?.close();}
            if (!wftSessionCurrent() || wftWorkspaceLocked || owner!==wftRetainedOwner()) throw failure;
            const original=PortfolioConversion.readOriginal();
            const intents=JSON.parse(localStorage.getItem(portfolioKey('intent'))||'[]');
            if ([saved?.values,original,wftReports?.values,...intents.map(op=>op.values)].some(v=>JSON.parse(v?.wft_settings||'{}').apiKey)) throw failure;
            file=JSON.stringify({format:'wft-rescue-review-only',saved,original,intents,
                editorPhotos:selectedImages,pending:pendingPortfolioSync,writing:document.getElementById('studentWriting').value});
            rescue=true;
            alert('Incomplete review copy. '+failure.message+' Keep this tab open until recovery is verified.');
        }
        const link=document.createElement('a');
        link.href=URL.createObjectURL(new Blob([file],{type:'application/json'}));
        link.download=rescue ? 'incomplete-portfolio-review.json' : 'writing-portfolio-recovery.json';link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    } catch(e) { alert('Backup could not be verified. '+e.message); }
}
