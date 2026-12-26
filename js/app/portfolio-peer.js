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
            if (student.studentId!==wftStudentId(name)) throw studentIdentityConflict(name);
        }
    }
    const remote=await peer.inspect();
    verify(remote);
    if (local.extras.conflicts?.length) throw Error('Resolve the saved conflicts before syncing.');
    const base=local.extras.base;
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
            else if (!old && !ld && !rd && (!left || !right) && (base || remote.empty===true)) row=left || right;
            else if (old && same(old,left) && (right || rd)) row=right;
            else if (old && same(old,right) && (left || ld)) row=left;
            else {
                conflicts.push({name,id,base:old||null,local:left||null,remote:right||null,
                    localDeletion:ld||null,remoteDeletion:rd||null});
                continue;
            }
            if (row) rows.push(row);
        }
        if (rows.length || (mine && theirs)) portfolio[name]={...student,sessions:rows};
    }
    if (conflicts.length) {
        await workspace.commit({extras:{...local.extras,conflicts}},local.revision);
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
    if (!same(portfolio,remote.portfolio) || !same(deletions,remote.deletions)) {
        version=await peer.publish(structuredClone(merged),remote.version);
    }
    const confirmed=await peer.inspect();
    verify(confirmed);
    if (confirmed.version!==version || !same(confirmed.portfolio,portfolio) || !same(confirmed.deletions,deletions))
        throw Error('Drive has not confirmed this exact revision.');
    await workspace.commit({students:workspace.delta(portfolio),values:{[WFT_UPLOAD]:null,[WFT_LOG]:JSON.stringify(deletions)},
        extras:{...local.extras,base:merged}},local.revision);
    wftSyncState.pendingPortfolioPush=false;
    return true;
}
