// A converted workspace has one editor. Other tabs retain their own tab drafts.
// Legacy readers see a consistent projection. Their synchronous roster operations
// first journal the changed students and control keys, never the entire class.
var wftReports = null;
var wftOpening = null;
const WFT_BOOK = 'wft_portfolio';
const WFT_PENDING = 'wft_pending_portfolio_sync_v1';
const WFT_UPLOAD = 'wft_portfolio_upload';
const WFT_LOG = 'wft_deletions';
const portfolioManaged = key => [WFT_BOOK,WFT_PENDING,WFT_UPLOAD,WFT_LOG,'wft_settings','wft_students',
    'wft_selectedStudent','wft_unverified_archives','wft_oauth_textarea_draft_v1'].includes(key) ||
    /^(wft_writing_draft_v1:|wft_removed_work_v1:)/.test(key);
const portfolioKey = name => wftStoragePrefix + 'wft:reports:' + name;

function warnIfPortfolioUnsynced() {
    if (!wftReports?.owner || wftWorkspaceLocked || !wftSyncState.signedIn) return;
    const raw=wftReports.values[WFT_UPLOAD];
    const review=!!wftSyncState.portfolioConflict && !students.length && !Object.keys(wftReports.portfolio).length;
    document.getElementById('reviewReset').hidden=!review;
    if (review) {
        portfolioNotice('This device has an empty class list. Check Drive before you add students or reset again.', 'sync');
        return;
    }
    if (!wftReports.extras.reviewedConflicts?.length) {
        if (!raw) return;
        try { if (JSON.parse(raw).metadataOnly) return; } catch {} // An unreadable upload record also needs review.
    }
    portfolioNotice('Drive could not confirm saved work. Download a recovery copy before switching devices, then choose Sync saved work.', 'sync');
}

function clearPortfolioSyncWarning() {
    const panel=document.getElementById('portfolioStorageStatus');
    if (panel.dataset.kind==='sync') {
        panel.hidden=true;
        delete panel.dataset.kind;
    }
}

// Keep ordinary progress by the save controls. Only work at risk needs a banner.
function portfolioNotice(message, kind) {
    if (!['sync','recovery','conflict','quota','paused'].includes(kind)) return;
    const panel=document.getElementById('portfolioStorageStatus');
    const previous=panel.dataset.kind;
    const status=panel.querySelector('span');
    if (previous==='paused') return;
    if (kind==='sync' && previous==='sync' && status.textContent===message) return;
    if (!panel.hidden && (kind==='sync' || kind==='quota') && previous!=='sync') return;
    panel.dataset.kind=kind;
    panel.hidden=false;
    status.textContent=message;
    document.getElementById('portfolioDismiss').hidden=kind==='paused' || kind==='conflict' ||
        !document.getElementById('portfolioConflictReview').hidden;
    if (kind==='paused') {
        document.querySelectorAll('body > *').forEach(el=>{
            if (el!==panel && el.tagName!=='SCRIPT') el.inert=true;
        });
        panel.scrollIntoView({block:'start'});
    }
}

class PortfolioWorkspace {
    constructor(db,snapshot,legacy,receipt) {
        this.db=db;
        this.scope=wftStoragePrefix;
        this.owner=wftRetainedOwner();
        this.receipt=receipt;
        this.legacy=legacy;
        this.revision=snapshot.revision;
        this.generation=snapshot.generation;
        this.portfolio=Object.assign(Object.create(null),snapshot.portfolio);
        this.values=snapshot.values;
        this.extras=snapshot.extras;
        this.queue=[];
        this.fullReads=0;
    }
    guard() {
        if (this.failure) throw this.failure;
        if (this.scope!==wftStoragePrefix || this.owner!==wftRetainedOwner() || !wftSessionCurrent() || wftWorkspaceLocked ||
            localStorage.getItem(portfolioKey('expected'))!==this.generation || localStorage.getItem(portfolioKey('receipt'))!==this.receipt)
            throw Error('Account, workspace or storage changed. Keep the pending copy and reopen.');
    }
    claim(id) {
        this.guard();
        if (!id || this.owner || this.direct) throw Error('Finish saving before connecting this class.');
        // A single receipt write is authoritative even if saving the owner index is interrupted.
        const receipt=JSON.stringify({...JSON.parse(this.receipt),owner:id});
        localStorage.setItem(portfolioKey('receipt'),receipt);
        this.receipt=receipt;
        this.owner=id;
        this.guard();
    }
    block(e) {
        this.failure=e;
        portfolioNotice('Portfolio paused. '+e.message+' Keep this tab open and download a recovery copy.', 'paused');
    }
    get(key) {
        if (!portfolioManaged(key)) return this.legacy.getItem(key);
        if (this.failure) throw this.failure;
        if (key!==WFT_BOOK) return this.values[key] ?? null;
        if (this.raw===undefined) {
            this.fullReads++;
            this.raw=JSON.stringify(this.portfolio);
        }
        return this.raw;
    }
    apply(change) {
        for (const [key,value] of Object.entries(change.values || {})) {
            if (value===null) delete this.values[key]; else this.values[key]=value;
        }
        if (change.students) {
            for (const [name,student] of Object.entries(change.students)) {
                if (student) this.portfolio[name]=student;
                else delete this.portfolio[name];
            }
            this.raw=undefined;
            if (typeof wftSourcePresence!=='undefined') wftSourcePresence=null;
        }
        if (change.extras) this.extras=change.extras;
    }
    delta(portfolio) {
        const students=Object.create(null);
        for (const name of new Set([...Object.keys(this.portfolio),...Object.keys(portfolio)])) {
            if (!isWftPortfolioStudentKey(name)) continue;
            const next=Object.hasOwn(portfolio,name)?portfolio[name]:null;
            if (next) PortfolioStore.validate(name,next);
            if (JSON.stringify(this.portfolio[name])!==JSON.stringify(next)) students[name]=next;
        }
        return students;
    }
    persist(queue) {
        const key=portfolioKey('intent');
        const raw=queue.length ? JSON.stringify(queue) : null;
        if (raw===null) localStorage.removeItem(key);
        else localStorage.setItem(key,raw);
        if (localStorage.getItem(key)!==raw) throw Error('The recovery journal could not be saved.');
    }
    set(key,value) {
        if (!portfolioManaged(key)) return value===null ? this.legacy.removeItem(key) : this.legacy.setItem(key,value);
        this.guard();
        if (this.direct) throw Error('A report is being committed. Retry after the save.');
        if (value===this.get(key)) return;
        const change = key===WFT_BOOK ? {students:this.delta(JSON.parse(value || '{}'))} : {values:{[key]:value}};
        const prior=this.queue.length && this.queue.at(-1)!==this.writing ? this.queue.at(-1) : null;
        const batch=prior ? this.queue.slice(0,-1) : this.queue.slice();
        const intent={generation:this.generation,revision:this.revision+batch.length,operation:crypto.randomUUID(),
            values:{...prior?.values,...change.values},students:{...prior?.students,...change.students}};
        batch.push(intent);
        this.persist(batch);
        this.queue=batch;
        this.apply(change);
        if (key===WFT_BOOK) this.raw=value;
        if (!this.flight) {
            this.flight=Promise.resolve().then(()=>this.drain());
            this.flight.catch(e=>this.block(e));
        }
    }
    async drain() {
        while (this.queue.length) {
            this.guard();
            const first=this.writing=this.queue[0];
            this.revision=await this.db.write(this.generation,first.revision,first,()=>this.guard());
            this.guard();
            this.queue.shift();
            this.persist(this.queue);
            this.writing=null;
            this.notify();
        }
        this.flight=null;
    }
    async flush() {
        while (this.flight) await this.flight;
        this.guard();
        if (this.direct) throw Error('A portfolio operation is already running.');
        return this.revision;
    }
    notify() {
        this.channel?.postMessage({revision:this.revision});
    }
    async commit(change,expected,check=()=>{}) {
        this.guard();
        if (this.flight || this.direct || expected!==this.revision) throw Error('Stale portfolio revision.');
        this.direct=true;
        try {
            this.revision=await this.db.write(this.generation,expected,change,()=>{this.guard();check();});
            this.guard();
            this.apply(change);
            this.notify();
        } catch(e) {
            if (!wftSessionCurrent() || this.scope!==wftStoragePrefix) this.block(e);
            throw e;
        } finally { this.direct=false; }
    }
    // Independent snapshot for backup, export, conversion checks and cloud sync.
    async snapshot() {
        const revision=await this.flush();
        const saved=await this.db.read();
        this.guard();
        if (this.flight || this.direct || saved.generation!==this.generation ||
            saved.revision!==revision || revision!==this.revision) throw Error('The class changed during the read.');
        return saved;
    }
    async history(name) {
        const rev=await this.flush();
        const student=await this.db.history(this.generation,rev,name);
        this.guard();
        if (this.revision!==rev || this.flight) throw Error('The student changed while loading.');
        return student;
    }
    async savePending(pending,reviewed) {
        const revision=await this.flush();
        this.guard();
        if (!pending || pending!==getPendingPortfolioSync() || pendingNeedsRecovery(pending) ||
            hasMissingPendingPortfolioPhotos(pending)) return false;
        if (this.owner && pendingOriginNote(pending) && reviewed?.signature!==getPendingPortfolioOwnerSignature(pending)) {
            assertWftWorkspaceAccount();
            const auth=captureWftGoogleAuthOperation();
            const destination=googleUser?.email || googleUser?.name || googleUser?.id;
            if (!destination || googleUser.id!==this.owner ||
                !await wftConfirm('This paper was created while signed out. Save '+pending.studentName+'’s report in the local class for '+destination+'?')) return false;
            this.guard();
            if (!isCurrentWftGoogleAuthOperation(auth) || pending!==getPendingPortfolioSync()) throw Error(PENDING_CHANGED_NOTICE);
        }
        preflightWftRequiredStorage();
        const name=pending.studentName;
        requireStudentName(name);
        const owner=wftStudentId(name);
        const row=structuredClone(pending.sessionData);
        if (!owner || owner!==pending.studentId || owner!==row.studentId || !row.id ||
            pendingRosterChange(name,owner)) throw studentIdentityConflict(name);
        const before=assertPendingOwner(pending);
        const expected=pendingPortfolioSyncPersistence==='photos-in-tab' ? stripPendingPortfolioImageDataUrls(pending) : pending;
        if (before ? JSON.stringify(JSON.parse(before).sessionData)!==JSON.stringify(expected.sessionData) :
                pendingPortfolioSyncPersistence!=='memory')
            throw Error('Pending report changed. Save an emergency copy before retrying.');
        const target=this.portfolio[name] || {studentId:owner,sessions:[]};
        if (target.studentId!==owner) throw studentIdentityConflict(name);
        const students=Object.create(null);
        const intent=JSON.parse(this.get(WFT_UPLOAD)||'{}');
        const values={[WFT_PENDING]:null,[WFT_UPLOAD]:JSON.stringify({...intent,metadataOnly:false,
            account:intent.account || googleUser?.id || '',revision:createWftId('upload')})};
        const source=pending.replaceSource;
        const from=source && (source.sourceStudentName || source.studentName);
        const oldId=source && (source.sourceSessionId || source.sessionId);
        const old=source && this.portfolio[from];
        const at=old ? findPortfolioSessionIndex(old.sessions,oldId) : -1;
        const duplicate=target.sessions.find(s=>s.id===row.id);
        if (duplicate && !(from===name && row.id===oldId)) {
            if (stableStringify(duplicate)!==stableStringify(row)) throw Error('Report ID already has different content.');
            if (source && at>=0) throw Error('Both versions exist. Review the original before replacing.');
        } else {
            if (source) {
                if (at<0 || old.studentId!==wftStudentId(from) || (source.sourceStudentId && source.sourceStudentId!==old.studentId))
                    throw Error('The original report changed.');
                if (source.sourceVersion && stableStringify(old.sessions[at])!==source.sourceVersion)
                    throw Error('The original report was edited. Keep both versions and review the changes.');
                const sessions=old.sessions.slice();
                sessions.splice(at,1,...(from===name ? [row] : []));
                students[from]={...old,sessions};
                if (from!==name || oldId!==row.id) {
                    const deletions=getDeletionsData();
                    recordSessionDeletion(from,oldId,deletions,old.sessions[at]);
                    values[WFT_LOG]=JSON.stringify(deletions);
                }
            }
            if (from!==name) {
                students[name]={...target,sessions:target.sessions.concat(row)};
            }
        }
        if (values[WFT_LOG]) values[WFT_UPLOAD]=JSON.stringify({...JSON.parse(values[WFT_UPLOAD]),deletions:true});
        await this.commit({students,values,only:{name,id:row.id}},revision,()=>{
            if (pending!==pendingPortfolioSync || this.get(WFT_PENDING)!==before || owner!==wftStudentId(name) ||
                JSON.stringify(pending.sessionData)!==JSON.stringify(row)) throw Error(PENDING_CHANGED_NOTICE);
        });
        if (values[WFT_LOG]) markWftDeletionsDirty('report-removed');
        pendingPortfolioSync=null;
        pendingPortfolioSyncPersistence='';
        lastSyncedPortfolioSessionSignature=pending.signature;
        wftSyncState.pendingPortfolioPush=true;
        wftSyncState.localPortfolioCounter++;
        updateSyncPortfolioButtonState();
        return true;
    }
    install() {
        const self=this;
        wftLocal={
            getItem:key=>self.get(key),
            setItem:(key,value)=>self.set(key,String(value)),
            removeItem:key=>self.set(key,null),
            keys:()=>[...new Set([...self.legacy.keys().filter(k=>!portfolioManaged(k)),...Object.keys(self.values),WFT_BOOK])]
        };
        wftReports=this;
        if (typeof BroadcastChannel==='function') {
            this.channel=new BroadcastChannel(portfolioKey('events'));
            this.channel.onmessage=()=>this.recheck(true).catch(e=>this.block(e));
        }
        window.addEventListener('pagehide',()=>{this.channel?.close();this.db.close();this.release?.();});
        window.addEventListener('pageshow',e=>{if(e.persisted) location.reload();});
        window.addEventListener('storage',event=>{
            if (event.storageArea!==localStorage) return;
            // Chromium can deliver queued conversion events after a reload.
            if (event.key===portfolioKey('receipt') || event.key===portfolioKey('expected')) {
                try {this.guard();} catch(e){this.block(e);}
                return;
            }
            if (event.key===null || (event.key.startsWith(this.scope) && portfolioManaged(event.key.slice(this.scope.length))))
                this.recheck(true).catch(e=>this.block(e));
        });
        window.addEventListener('focus',()=>this.recheck().catch(e=>this.block(e)));
        document.getElementById('portfolioLocalCommit').hidden=false;
        const conflict=this.extras.conflicts?.length;
        document.getElementById('portfolioConflictReview').hidden=!conflict;
        if (conflict) portfolioNotice('Conflicting revisions saved for review.', 'conflict');
        navigator.storage?.estimate?.().then(s=>{
            if (s.quota && s.usage/s.quota>=0.85) portfolioNotice('Storage is almost full. Download a backup before adding photos.', 'quota');
        }).catch(()=>{});
    }
}

async function commitLocalReport() {
    const button=document.getElementById('portfolioLocalCommit');
    if (button.getAttribute('aria-busy')==='true') return;
    const focused=document.activeElement===button;
    try {
        const pending=getPendingPortfolioSync();
        if (!pending) return;
        button.setAttribute('aria-busy','true');
        button.disabled=true;
        if (await commitPendingPortfolioSync(pending)) {
            setDriveSyncStatus('pending','Saved on this device. Drive sync pending.');
        } else portfolioNotice('Check the report owner and any missing photos. The report is still pending.', 'recovery');
    } catch(e) {
        portfolioNotice('Local save failed. Keep this tab open and download a backup. '+e.message, 'recovery');
    } finally {
        button.removeAttribute('aria-busy');
        updateSyncPortfolioButtonState();
        if (focused && document.activeElement===document.body) {
            const target=button.disabled ? document.getElementById('portfolioSaveStatus') : button;
            target.focus({preventScroll:true});
        }
    }
}
