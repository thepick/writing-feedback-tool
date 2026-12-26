// The transport supplies the existing portfolio and deletion documents plus
// a conditional version. A missing compatibility check must never enable publishing.
async function syncVerifiedPortfolio(workspace,peer) {
    const local=await workspace.snapshot();
    if (local.values.wft_unverified_archives || wftSyncState.portfolioNeedsApproval)
        throw Error('Verify the original portfolio and any duplicate archives before syncing.');
    if (JSON.parse(local.values[WFT_PENDING]||'null')?.replaceSource || activePortfolioReassessmentSource)
        throw Error('Finish the pending reassessment before syncing its source.');
    const owner=workspace.owner;
    const receipt=JSON.parse(local.values[WFT_UPLOAD]||'null');
    function current() {
        workspace.guard();
        if (workspace.revision!==local.revision || workspace.flight || workspace.direct)
            throw Error('A newer edit is waiting for confirmation.');
        if ((receipt?.account && receipt.account!==owner) || (googleUser?.id && googleUser.id!==owner))
            throw Error('Check the portfolio account.');
    }
    function verify(doc) {
        current();
        if (!doc || doc.account!==owner || doc.compatible!==true || doc.copies!==1 ||
            !doc.version || doc.fileName!=='wft-portfolio.json') throw Error('Review account, older writers or duplicate files.');
        validateWftPortfolioShape(doc.portfolio);
        validateWftRequiredStorage(WFT_LOG,doc.deletions);
        for (const [name,student] of Object.entries(doc.portfolio)) {
            PortfolioStore.validate(name,student);

        }
    }
    const remote=await peer.inspect();
    verify(remote);
    const reviewed=local.extras.reviewedConflicts || [];
    if (local.extras.conflicts?.length) throw Error('Resolve the saved conflicts before syncing.');
    const base=local.extras.base;
    const rawCloud=structuredClone(remote.portfolio);
    if (owner) {
        // Match a rename only through the existing verified ID directory and move log.
        alignStudentPortfolios(local.portfolio,remote.portfolio);
        if (base) alignStudentPortfolios(base.portfolio,{});
        for (const [name,record] of Object.entries(remote.portfolio)) {
            if (record.studentId===wftStudentId(name)) continue;
            const marker=remote.deletions.deletedStudents?.[getDeletedStudentKey(name)];
            if (marker?.studentId!==record.studentId || !isStudentDeletedByTombstone(name,remote.deletions) ||
                local.portfolio[name] || !base || stableStringify(record)!==stableStringify(base.portfolio[name]))
                throw studentIdentityConflict(name);
            delete remote.portfolio[name];
        }
    }
    const firstPull=!base && !Object.keys(local.portfolio).length && !receipt;
    if (remote.empty && base && Object.keys(base.portfolio).length)
        throw Error('The verified portfolio is missing from Drive. Restore it before syncing.');
    const history=JSON.parse(local.values[WFT_LOG]||'{}');
    const conflicts=[];
    const same=(a,b)=>stableStringify(a)===stableStringify(b);
    const portfolio=Object.create(null);
    const names=new Set([...Object.keys(local.portfolio),...Object.keys(remote.portfolio),...Object.keys(base?.portfolio||{})]);
    function sessions(student) {return new Map(student?.sessions.map(s=>[s.id,s]));}
    for (const name of names) {
        const mine=local.portfolio[name],theirs=remote.portfolio[name],ancestor=base?.portfolio[name];
        const student=mine || theirs;
        if (!student) continue;
        if (student.studentId!==wftStudentId(name) || (ancestor && ancestor.studentId!==student.studentId))
            throw studentIdentityConflict(name);
        const a=sessions(mine),b=sessions(theirs),before=sessions(ancestor);
        const rows=[];
        for (const id of new Set([...a.keys(),...b.keys(),...before.keys()])) {
            const left=a.get(id),right=b.get(id),old=before.get(id);
            const key=getDeletedSessionKey(name,id);
            const ld=history.deletedSessions?.[key],rd=remote.deletions.deletedSessions?.[key];
            let row;
            if (same(left,right)) row=left;
            else if (!old && !ld && !rd && (!left || !right) && (base || firstPull || remote.empty===true)) row=left || right;
            else if (old && same(old,left) && (right || rd)) row=right;
            else if (old && same(old,right) && (left || ld)) row=left;
            else {
                const conflict={name,id,base:old||null,local:left||null,remote:right||null,
                    localDeletion:ld||null,remoteDeletion:rd||null};
                const decision=reviewed.find(item=>same(item.conflict,conflict));
                if (!decision) {conflicts.push(conflict);continue;}
                // Never resurrect a deleted identifier. The approved copy ID
                // survives a lost upload reply so a retry cannot add it twice.
                if (left && right && !ld && !rd) rows.push(right);
                const copy={...(left || right),id:decision.copyId};
                if (a.has(copy.id) || b.has(copy.id)) {
                    if (!same(a.get(copy.id) || b.get(copy.id),copy)) throw studentIdentityConflict(name);
                } else rows.push(copy);
                continue;
            }
            if (row) rows.push(row);
        }
        if (rows.length || (mine && theirs)) portfolio[name]={...student,sessions:rows};
    }
    if (conflicts.length) {
        await workspace.commit({extras:{...local.extras,conflicts}},local.revision);
        document.getElementById('portfolioConflictReview').hidden=false;
        portfolioNotice('Conflicting revisions saved for review. No report was published.');
        return false;
    }
    const deletions=mergeWftDeletions(history,remote.deletions);
    // The legacy helper stamps every merge, even when no deletion changed.
    if (same({...deletions,updatedAt:null},{...remote.deletions,updatedAt:null})) {
        if ('updatedAt' in remote.deletions) deletions.updatedAt=remote.deletions.updatedAt;
        else delete deletions.updatedAt;
    }
    // Legacy deletion filtering also normalizes dates and display fields.
    // Check ownership and membership without accepting its rewrites.
    const membership=book=>Object.fromEntries(Object.entries(book).map(([name,s])=>
        [name,[s.studentId,s.sessions.map(r=>[r.studentId,r.id]).sort((a,b)=>a[1].localeCompare(b[1]))]]));
    if (!same(membership(applyDeletionsToPortfolio(structuredClone(portfolio),deletions)),membership(portfolio)))
        throw Error('Review deletion history before publishing.');
    for (const student of Object.values(portfolio)) for (const row of student.sessions)
        if (row.images?.some(image=>image && !image.driveFileId && (image.dataUrl || image.dataUrlRemovedForStorage)))
            throw Error('Verify the local photo upload before publishing.');
    const merged={portfolio,deletions};
    current();
    let version=remote.version;
    if (!same(portfolio,rawCloud) || !same(deletions,remote.deletions)) {
        version=await peer.publish(structuredClone(merged),remote.version,current);
    }
    const confirmed=await peer.inspect();
    verify(confirmed);
    if (confirmed.version!==version || !same(confirmed.portfolio,portfolio) || !same(confirmed.deletions,deletions))
        throw Error('Drive has not confirmed this exact revision.');
    await workspace.commit({students:workspace.delta(portfolio),values:{[WFT_UPLOAD]:null,[WFT_LOG]:JSON.stringify(deletions)},
        extras:{...local.extras,conflicts:[],reviewedConflicts:[],base:merged}},local.revision);
    document.getElementById('portfolioConflictReview').hidden=true;
    wftSyncState.pendingPortfolioPush=false;
    return true;
}

// Settings and deletion history are synchronized first. Re-read the actual Drive
// history here so a local deletion receipt cannot stand in for cloud confirmation.
function portfolioDrivePeer(workspace) {
    const connection=captureWftArchiveConnection(), account=workspace.owner;
    let expected, history, version;
    function check() {
        assertWftArchiveConnection(connection);
        assertWftWorkspaceAccount();
        if (!account || googleUser?.id!==account || workspace.owner!==account)
            throw portfolioSyncProblem('Verify your Google account before syncing.');
        workspace.guard();
    }
    async function read(name,shape,empty) {
        check();
        const files=await findWftFilesByNamePromise(name,true);
        check();
        if (!files.length) return {file:{id:null},data:empty};
        const file=files[0];
        if (files.length!==1 || !file.id || file.name!==name || !file.modifiedTime)
            throw portfolioSyncProblem('Check the copies of '+name+' on Drive.');
        const data=await downloadWftJsonFilePromise(file.id,shape,file);
        check();
        return {file,data};
    }
    const stamp=(file,log)=>JSON.stringify([file.id,file.modifiedTime,log.id,log.modifiedTime]);
    return {
        async inspect() {
            const blank={...getEmptyDeletionsData(),updatedAt:null};
            const log=await read(WFT_DELETIONS_FILENAME,'deletions',blank);
            const book=await read(WFT_PORTFOLIO_FILENAME,true,{});
            expected=book.file;
            history=log;
            version=stamp(expected,log.file);
            return {fileName:WFT_PORTFOLIO_FILENAME,account,compatible:true,copies:1,version,
                empty:!expected.id,portfolio:book.data,deletions:log.data};
        },
        async publish(data,prior,current) {
            check();
            current();
            if (prior!==version || stableStringify(data.deletions)!==stableStringify(history.data))
                throw portfolioSyncProblem('Deletion history needs another sync. Retry before publishing reports.');
            expected.check=()=>{check();current();};
            await uploadWftJsonFilePromise(WFT_PORTFOLIO_FILENAME,data.portfolio,expected);
            check();
            if (!expected.saved?.id || !expected.saved.modifiedTime || (expected.id && expected.id!==expected.saved.id))
                throw portfolioSyncProblem('Drive did not return a verified save. Retry sync.');
            return stamp(expected.saved,history.file);
        }
    };
}

async function syncDriveReports(workspace) {
    try {
        checkPortfolioAccount(wftLocal.getItem(WFT_UPLOAD));
        assertWftWorkspaceAccount();
        if (!workspace.owner) throw Error('Sign in to sync this class.');
        await workspace.flush();
        if (workspace.extras.conflicts?.length) throw Error('Review conflicting reports before syncing.');
        await new Promise((resolve,reject)=>syncPendingPortfolioMedia(error=>error?reject(error):resolve()));
        if (!await syncVerifiedPortfolio(workspace,portfolioDrivePeer(workspace)))
            throw Error('Review the saved conflicting revisions before syncing.');
        wftSyncState.retryInMemory=false;
        wftSyncState.lastSyncedPortfolioCounter=wftSyncState.localPortfolioCounter;
        renderStudentList();
        refreshPortfolioDropdown();
        updateSyncPortfolioButtonState();
        portfolioNotice('Portfolio confirmed by Google Drive.', 'routine');
        return true;
    } catch (e) {
        wftSyncState.pendingPortfolioPush=true;
        portfolioNotice('Drive sync incomplete. '+e.message, 'sync');
        throw portfolioSyncProblem(e.message);
    }
}

async function reviewDriveConflicts() {
    try {
        const workspace=wftReports;
        const {revision,extras}=await workspace.snapshot();
        const decisions=[...(extras.reviewedConflicts || [])];
        const excerpt=row=>row ? String(row.originalText || row.title || row.id).slice(0,220) : 'Removed or missing';
        for (const conflict of extras.conflicts || []) {
            const message=conflict.name+'\n\nThis device — '+excerpt(conflict.local)+
                '\n\nGoogle Drive — '+excerpt(conflict.remote)+
                '\n\nKeep both versions as separate reports? If one was removed, the surviving version will be saved as a new report.';
            if (!await wftConfirm(message,{title:'Review conflicting reports',confirmText:'Keep copies and sync'})) return;
            decisions.push({conflict,copyId:createWftId('report')});
        }
        await workspace.commit({extras:{...extras,conflicts:[],reviewedConflicts:decisions}},revision);
        document.getElementById('portfolioConflictReview').hidden=true;
        portfolioNotice('Copies approved on this device. Waiting for Drive confirmation.', 'sync');
        if (!await syncWftNow('manual',{immediate:true})) updateSyncPortfolioButtonState();
    } catch (error) {portfolioNotice('Review paused. '+error.message);}
}
