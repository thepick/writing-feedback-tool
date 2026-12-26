// Raw drafts never enter the portfolio or cloud settings payload.
var WFT_WRITING_DRAFT_PREFIX = 'wft_writing_draft_v1:';
var WFT_WRITING_DRAFT_ACTIVE_KEY = 'wft_writing_draft_active_v1';
var wftWritingDraft = null;
var wftDraftJournalWarnings = Object.create(null);
var wftWritingDraftStatusMessage = '';

function wftWritingDraftKey(owner) { return WFT_WRITING_DRAFT_PREFIX + encodeURIComponent(owner || ''); }
// Names locate compatible storage keys. A bound draft can only be used by its original student.
function wftDraftMatchesStudent(state, history) {
    return !state.blocked && !(state.owner && wftIdentityFailure) && state.studentId === wftStudentId(state.owner)
        && !pendingRosterChange(state.owner, state.studentId, history);
}
function assertWritingOwner(record, studentId) {
    if (!record || record.deleted) return;
    if (record.studentId != null && record.studentId !== studentId) throw new Error('Draft owner changed');
    for (var snapshot of [record.current, record.recovery]) {
        var source = snapshot && snapshot.source;
        if (source && source.sourceStudentId != null && source.sourceStudentId !== studentId) throw new Error('Reassessment owner changed');
    }
}
function wftDraftSnapshot() {
    return { text: document.getElementById('studentWriting').value,
        genre: document.getElementById('writingGenreSelect').value || '__auto__',
        source: activePortfolioReassessmentSource ? cloneWftJson(activePortfolioReassessmentSource) : null };
}
function wftValidateDraft(value) {
    return value && typeof value.text === 'string' && typeof value.genre === 'string'
        && (value.genre === '__auto__' || !!getGenreChoiceByValue(value.genre))
        && (value.source === null || (value.source && typeof value.source.sourceStudentName === 'string' && typeof value.source.sourceSessionId === 'string'));
}
function wftReadDraft(owner) {
    var raw = wftLocal.getItem(wftWritingDraftKey(owner));
    var record = raw === null ? null : JSON.parse(raw);
    if (raw !== null && (!record || typeof record !== 'object' || Array.isArray(record) || record.version !== 1
        || typeof record.generation !== 'string' || typeof record.revision !== 'string' || !wftValidateDraft(record.current)
        || (record.unresolvedConflict !== undefined && typeof record.unresolvedConflict !== 'boolean')
        || (record.recovery !== undefined && record.recovery !== null && !wftValidateDraft(record.recovery)))) throw new Error('Unreadable draft');
    return { raw: raw, record: record };
}
function wftReadDraftJournal(owner) {
    var raw = wftTab.getItem(wftWritingDraftKey(owner));
    if (raw === null) return null;
    var journal = JSON.parse(raw);
    if (!journal || typeof journal !== 'object' || Array.isArray(journal) || !wftValidateDraft(journal.current)
        || typeof journal.generation !== 'string'
        || (journal.recovery !== undefined && journal.recovery !== null && !wftValidateDraft(journal.recovery))
        || (journal.writer !== undefined && typeof journal.writer !== 'string')
        || (journal.baseRevision !== undefined && typeof journal.baseRevision !== 'string')) throw new Error('Unreadable tab draft');
    return journal;
}
function getWritingDraftStartupOwner(fallback) {
    try {
        var hint = JSON.parse(wftTab.getItem(WFT_WRITING_DRAFT_ACTIVE_KEY) || 'null');
        if (!hint || typeof hint.owner !== 'string' || typeof hint.generation !== 'string') return fallback;
        if (hint.studentId != null && hint.studentId !== wftStudentId(hint.owner)) return '';
        var stored = wftReadDraft(hint.owner);
        if ((stored.record ? stored.record.generation : '') === hint.generation && !(stored.record && stored.record.deleted)) return hint.owner;
    } catch (e) { }
    return fallback;
}
function refreshWritingDraftJournalWarning(owner) {
    delete wftDraftJournalWarnings[owner];
    try {
        var journal = wftReadDraftJournal(owner);
        if (!journal) return;
        var stored = wftReadDraft(owner).record;
        if (journal.generation !== (stored ? stored.generation : '') || stored && stored.deleted) return;
        var committed = stored ? [stored.current, stored.recovery] : [{ text: '', genre: '__auto__', source: null }];
        if ([journal.current, journal.recovery].some(function(version) {
            return version && !committed.some(function(saved) { return JSON.stringify(version) === JSON.stringify(saved); });
        })) wftDraftJournalWarnings[owner] = true;
    } catch (e) { wftDraftJournalWarnings[owner] = true; }
}
function wftDraftStatus(message) {
    if (wftIdentityFailure) message = 'Read-only. Keep a backup before reviewing this class.';
    wftWritingDraftStatusMessage = message;
    var warningOwners = Object.keys(wftDraftJournalWarnings).sort().map(function(owner) { return owner || 'Unassigned writing'; });
    var status = document.getElementById('writingDraftStatus');
    if (status) status.textContent = (wftWritingDraft && !wftWritingDraft.owner ? 'Unassigned writing. ' : '')
        + (wftWritingDraft && wftWritingDraft.ownerHintFailed ? 'Tab selection could not be remembered. ' : '') + message
        + (warningOwners.length ? ' Draft recovery needs attention for: ' + warningOwners.join(', ') + '. Keep this tab open. Select each named student to review or copy writing before closing.' : '');
    var undo = document.getElementById('undoWritingBtn');
    if (undo) undo.hidden = !(wftWritingDraft && wftWritingDraft.undo);
    var recover = document.getElementById('recoverWritingBtn');
    if (recover) recover.hidden = !(wftWritingDraft && wftWritingDraft.recovery);
    var oauth = document.getElementById('restoreSignInDraftBtn');
    try { if (oauth) oauth.hidden = !wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY); } catch (e) { }
}
function wftApplyDraft(snapshot, clearPhotos) {
    document.getElementById('studentWriting').value = snapshot.text;
    manualGenreOverrideValue = snapshot.genre;
    document.getElementById('writingGenreSelect').value = snapshot.genre;
    activePortfolioReassessmentSource = snapshot.source ? cloneWftJson(snapshot.source) : null;
    if (clearPhotos) {
        if (typeof closeCropModal === 'function') closeCropModal();
        selectedImages = []; syncSelectedImageState(); updateSelectedImagePreview();
    }
    syncUiState(); checkExpandBtnVisibility();
}
function wftLoadWritingDraft(owner, clearPhotos) {
    clearAnalysisDiagnostics();
    var sameGradeOwner = false;
    if (wftStudentGradeLevelOverride) {
        try { sameGradeOwner = wftGradeOwnerId ? wftGradeOwnerId === wftStudentId(owner) : wftGradeOwner === owner; }
        catch (e) { /* Fall back to class grade if the student cannot be verified. */ }
        if (sameGradeOwner) wftGradeOwner = owner;
    }
    if (wftStudentGradeLevelOverride && !sameGradeOwner) {
        wftStudentGradeLevelOverride = false;
        syncStudentGradeToClassIfNeeded();
        applyGradeWordCountRange();
        refreshGradeProfileDescription();
    }
    var empty = { text: '', genre: '__auto__', source: null };
    var state = { owner: owner || '', undo: null, recovery: null, blocked: false, serial: 0, writer: createWftId('draft-tab') };
    wftWritingDraft = state;
    trackEditorPhotos();
    try {
        state.classOwner = wftRetainedOwner();
        state.studentId = wftStudentId(state.owner);
        var stored = wftReadDraft(state.owner);
        assertWritingOwner(stored.record, state.studentId);
        state.raw = stored.raw;
        state.generation = stored.record ? stored.record.generation : '';
        state.allowMissingOwner = !!(stored.record && stored.record.recoveredOwner);
        state.deleted = !!(stored.record && stored.record.deleted);
        state.conflicted = !!(stored.record && stored.record.unresolvedConflict);
        var snapshot = stored.record && !stored.record.deleted ? stored.record.current : empty;
        state.recovery = stored.record && !stored.record.deleted ? stored.record.recovery : null;
        // A synchronous tab journal also survives a reload before the shared write lock runs.
        var journal = wftReadDraftJournal(state.owner);
        if (journal) {
            if (journal.generation === state.generation && !state.deleted) {
                assertWritingOwner(journal, state.studentId);
                var sameCurrent = JSON.stringify(journal.current) === JSON.stringify(snapshot);
                if (stored.record && journal.baseRevision !== stored.record.revision && journal.writer !== stored.record.writer
                    && (!sameCurrent || JSON.stringify(journal.recovery || null) !== JSON.stringify(stored.record.recovery || null))) state.conflicted = true;
                state.recovery = journal.recovery || state.recovery;
                if (!stored.record || JSON.stringify(journal.current) !== JSON.stringify(snapshot)) {
                    state.recovery = journal.recovery || (snapshot.text !== '' ? snapshot : state.recovery);
                    snapshot = journal.current;
                }
            }
        }
        wftApplyDraft(snapshot, clearPhotos);
        state.last = JSON.stringify(snapshot);
        try { wftTab.setItem(WFT_WRITING_DRAFT_ACTIVE_KEY, JSON.stringify({ owner: state.owner, studentId: state.studentId || undefined, generation: state.generation })); }
        catch (e) { state.ownerHintFailed = true; }
        refreshWritingDraftJournalWarning(state.owner);
        wftDraftStatus(state.conflicted ? 'Competing draft versions are kept. Review the previous draft before replacing the shared copy; new edits stay in this tab.'
            : !navigator.locks ? 'Text draft saved for this browser tab only. Keep or copy this tab; photos need reattaching after reload or student changes.'
            : state.recovery ? 'Draft restored in this browser. Another version is available. Photos need reattaching after reload or student changes.'
            : 'Text draft saved in this browser. Photos need reattaching after reload or student changes.');
    } catch (e) {
        state.blocked = true;
        state.recovery = null;
        wftApplyDraft(empty, clearPhotos);
        state.last = JSON.stringify(empty);
        wftDraftStatus('Saved draft could not be read. Its bytes were kept. Copy new writing before leaving this tab.');
    }
}
function wftSaveWritingDraft(force, ownerTransition, resolveConflict, history) {
    var state = wftWritingDraft;
    if (!state) return false;
    if (!ownerTransition && state.owner !== (selectedStudent || '')) {
        wftDraftStatus('Draft not saved. Writing ownership changed; current text was kept.');
        return false;
    }
    try {
        if (!state.blocked && !wftDraftMatchesStudent(state, history)) throw new Error('Draft owner changed');
    } catch (e) {
        wftDraftStatus('The student changed. Copy your writing and reload before saving.');
        return false;
    }
    var snapshot = wftDraftSnapshot(), serialized = JSON.stringify(snapshot);
    if (!force && serialized === state.last) return !state.blocked;
    if (state.blocked) { wftDraftStatus('Draft not saved. Kept recovery bytes are protected; copy your current writing before leaving.'); return false; }
    var serial = ++state.serial;
    try {
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        var current = wftReadDraft(state.owner);
        assertWritingOwner(current.record, state.studentId);
        var previousJournal = wftReadDraftJournal(state.owner);
        if (previousJournal && previousJournal.generation === state.generation) assertWritingOwner(previousJournal, state.studentId);
        if ((current.record ? current.record.generation : '') !== state.generation) throw new Error('Draft owner changed');
        if (current.record && current.record.unresolvedConflict && !resolveConflict) state.conflicted = true;
        var rosterRaw = wftLocal.getItem('wft_students');
        if (state.owner && rosterRaw !== null && JSON.parse(rosterRaw).indexOf(state.owner) === -1
            && !state.allowMissingOwner && !(current.record && current.record.recoveredOwner)) throw new Error('Draft owner removed');
        var baseline = state.raw ? JSON.parse(state.raw) : null;
        wftTab.setItem(wftWritingDraftKey(state.owner), JSON.stringify({ generation: state.generation, studentId: state.studentId || undefined, writer: state.writer,
            baseRevision: baseline ? baseline.revision : '', current: snapshot, recovery: state.recovery }));
    } catch (e) {
        wftDraftStatus('Draft not saved. Keep this tab open or copy the writing; its owner or browser storage changed.');
        return false;
    }
    state.last = serialized;
    refreshWritingDraftJournalWarning(state.owner);
    wftDraftStatus('Saving text draft in this browser… Photos are only kept for the current student in this tab.');
    if (!navigator.locks) {
        wftDraftStatus('Text draft saved for this browser tab only. Shared draft saving is unavailable; keep or copy this tab.');
        return true;
    }
    var expected = state.raw, generation = state.generation;
    var ownerAtQueue = state.classOwner;
    function publish() {
        // Never publish into a newly linked class if a save raced its claim.
        // The original tab journal remains available for recovery.
        if (ownerAtQueue !== wftRetainedOwner() || !wftDraftMatchesStudent(state)) throw new Error('Class changed during draft save');
        var stored = wftReadDraft(state.owner), record = stored.record;
        assertWritingOwner(record, state.studentId);
        if ((record ? record.generation : '') !== generation) throw new Error('Draft owner changed');
        if (record && record.unresolvedConflict && !resolveConflict) state.conflicted = true;
        if (state.conflicted && !resolveConflict) throw new Error('Competing draft needs review');
        if (resolveConflict) state.conflicted = false;
        var recovery = state.recovery || record && record.recovery || null;
        if (stored.raw !== expected && record && record.writer !== state.writer && JSON.stringify(record.current) !== serialized) {
            // One competing version is retained; additional conflicts stay in each tab's journal.
            if (recovery && JSON.stringify(recovery) !== serialized) throw new Error('Multiple competing drafts');
            recovery = snapshot;
            state.conflicted = true;
            record.unresolvedConflict = true;
            record.writer = state.writer;
            record.revision = createWftId('draft');
        } else {
            record = { version: 1, generation: generation, revision: createWftId('draft'), writer: state.writer, recoveredOwner: !!state.allowMissingOwner, current: snapshot, recovery: recovery };
        }
        if (state.studentId) record.studentId = state.studentId;
        record.recovery = recovery;
        var nextRaw = JSON.stringify(record);
        wftLocal.setItem(wftWritingDraftKey(state.owner), nextRaw);
        state.raw = nextRaw;
        state.recovery = state.conflicted ? record.current : recovery;
        refreshWritingDraftJournalWarning(state.owner);
        if (wftWritingDraft === state && serial === state.serial) wftDraftStatus(state.conflicted
            ? 'Competing draft versions kept in this browser. Use Recover previous draft to review.'
            : recovery ? 'Text draft saved in this browser. A previous draft is available. Photos need reattaching after reload or student changes.'
            : 'Text draft saved in this browser. Photos need reattaching after reload or student changes.');
        else wftDraftStatus(wftWritingDraftStatusMessage);
    }
    function saveSharedDraft() {
        return navigator.locks.request(wftStoragePrefix + wftWritingDraftKey(state.owner), publish);
    }
    // First-time linking takes this lock exclusively. Earlier writers finish
    // before review, later writers must still own the original class.
    var save = ownerAtQueue ? saveSharedDraft()
        : navigator.locks.request(WFT_PRIMARY_OWNER, { mode: 'shared' }, saveSharedDraft);
    save.catch(function() {
        refreshWritingDraftJournalWarning(state.owner);
        if (wftWritingDraft === state && serial === state.serial) wftDraftStatus('Shared draft not saved. Text is in this tab’s recovery journal; keep this tab open or copy it.');
        else wftDraftStatus(wftWritingDraftStatusMessage);
    });
    return true;
}
function wftSwitchWritingOwner(owner) {
    if (pendingRosterChange(owner)) {
        wftDraftStatus('This student changed on another device. Finish syncing before choosing the student again.');
        return false;
    }
    if (!wftWritingDraft || wftWritingDraft.owner === (owner || '')) return true;
    try {
        var source = wftReadDraft(wftWritingDraft.owner);
        if ((source.record ? source.record.generation : '') !== wftWritingDraft.generation) throw new Error('Owner changed');
        var target = wftReadDraft(owner).record;
        assertWritingOwner(target, wftStudentId(owner));
    } catch (e) { wftDraftStatus('Draft not saved. Browser drafts could not be checked; current writing was kept.'); return false; }
    if (!wftSaveWritingDraft(false, true)) return false;
    selectedStudent = owner || '';
    var select = document.getElementById('studentSelect');
    if (select) select.value = selectedStudent;
    wftLoadWritingDraft(owner, true);
    return true;
}
function wftRememberWritingReplacement() {
    if (!wftWritingDraft || !wftSaveWritingDraft(true)) return false;
    wftWritingDraft.undo = { before: wftDraftSnapshot(), photos: selectedImages.slice(), after: null };
    if (wftWritingDraft.undo.before.text !== '') wftWritingDraft.recovery = wftWritingDraft.undo.before;
    return true;
}
function wftFinishWritingReplacement() {
    if (!wftWritingDraft) return;
    if (wftWritingDraft.undo) wftWritingDraft.undo.after = JSON.stringify([wftDraftSnapshot(), captureCurrentWritingContext()]);
    wftSaveWritingDraft(true);
}
function undoWritingReplacement() {
    var state = wftWritingDraft, undo = state && state.undo;
    if (!undo) return;
    try {
        var stored = wftReadDraft(state.owner);
        if (!wftDraftMatchesStudent(state) || (stored.record ? stored.record.generation : '') !== state.generation) throw new Error('Owner changed');
    } catch (e) { state.undo = null; wftDraftStatus('The draft owner changed. Your current writing was kept.'); return; }
    if (undo.after !== JSON.stringify([wftDraftSnapshot(), captureCurrentWritingContext()])) {
        wftDraftStatus('New writing was kept. Copy it before recovering the previous draft.');
        state.recovery = undo.before; wftSaveWritingDraft(true); wftDraftStatus('New writing was kept. Recover previous draft is available.');
        return;
    }
    wftApplyDraft(undo.before, false);
    if (undo.photos) { selectedImages = undo.photos.slice(); syncSelectedImageState(); updateSelectedImagePreview(); }
    state.undo = null; wftSaveWritingDraft(true);
}
async function recoverPreviousWritingDraft() {
    var state = wftWritingDraft;
    if (!state || !state.recovery) return;
    var before = JSON.stringify([wftDraftSnapshot(), captureCurrentWritingContext()]), recovery = state.recovery;
    if ((document.getElementById('studentWriting').value !== '' || selectedImages.length) && !(await wftConfirm('Recover the previous draft? Your current text will become the recoverable previous version. Selected photos will be cleared; reattach the matching photos afterward.', { title: 'Recover Draft', confirmText: 'Recover Draft' }))) return;
    if (state !== wftWritingDraft || before !== JSON.stringify([wftDraftSnapshot(), captureCurrentWritingContext()])) return;
    var current = wftDraftSnapshot();
    var photos = selectedImages.slice();
    try {
        var stored = wftReadDraft(state.owner);
        if (!wftDraftMatchesStudent(state) || (stored.record ? stored.record.generation : '') !== state.generation) throw new Error('Owner changed');
        if (stored.raw !== state.raw) throw new Error('Another tab changed the draft');
        var previous = current;
        if (state.conflicted && stored.record) {
            var versions = [recovery];
            [current, stored.record.current, stored.record.recovery].forEach(function(version) {
                if (version && (version.text !== '' || version.genre !== '__auto__' || version.source)
                    && !versions.some(function(existing) { return JSON.stringify(existing) === JSON.stringify(version); })) versions.push(version);
            });
            if (versions.length > 2) throw new Error('Copy competing drafts before recovery');
            previous = versions[1] || current;
        }
        if (!wftSaveWritingDraft(true)) return;
        state.recovery = previous; state.conflicted = false;
        wftApplyDraft(recovery, true);
        if (!wftSaveWritingDraft(true, false, true)) {
            wftApplyDraft(current, false); selectedImages = photos; syncSelectedImageState(); updateSelectedImagePreview();
            state.recovery = recovery;
            wftDraftStatus('Draft recovery could not be saved. Current writing and photos were kept.');
            return;
        }
        state.undo = null;
    } catch (e) { wftDraftStatus('Draft recovery could not be saved. Current writing and stored bytes were kept.'); }
}
async function chooseExtractedWritingText(context, text) {
    if (!text) return false;
    var current = document.getElementById('studentWriting').value;
    if (current !== '') {
        var replace = await wftConfirm('Replace the current writing, or append the extracted text after a blank line? Cancel keeps your writing and photos.', { title: 'Use Extracted Text', confirmText: 'Replace Writing', alternativeText: 'Append Text' });
        assertCurrentAnalysisContext(context);
        if (!replace) return false;
        if (replace === 'alternative') text = current + '\n\n' + text;
    }
    if (!wftRememberWritingReplacement()) return false;
    document.getElementById('studentWriting').value = text;
    context.input.writingText = text;
    wftFinishWritingReplacement();
    return true;
}
function initializeWritingDrafts() {
    // Rebuild once from existing journals; subsequent saves refresh only their own owner.
    try {
        for (var key of wftTab.keys()) {
            if (key.indexOf(WFT_WRITING_DRAFT_PREFIX) === 0) refreshWritingDraftJournalWarning(decodeURIComponent(key.slice(WFT_WRITING_DRAFT_PREFIX.length)));
        }
    } catch (e) { }
    wftLoadWritingDraft(selectedStudent, false);
    showRecoveredWork();
    document.getElementById('writingGenreSelect').addEventListener('change', function() { wftSaveWritingDraft(); });
    window.addEventListener('pagehide', function() { wftSaveWritingDraft(); });
    document.addEventListener('visibilitychange', function() { if (document.hidden) wftSaveWritingDraft(); });
    window.addEventListener('storage', function(event) {
        if (!event.key || !event.key.startsWith(wftStoragePrefix + WFT_WRITING_DRAFT_PREFIX)) return;
        var key = event.key.slice(wftStoragePrefix.length);
        refreshWritingDraftJournalWarning(decodeURIComponent(key.slice(WFT_WRITING_DRAFT_PREFIX.length)));
        if (wftWritingDraft && key === wftWritingDraftKey(wftWritingDraft.owner)) {
            wftDraftStatus('This browser has another draft update. Your current writing was kept; new edits will preserve a competing version.');
        } else wftDraftStatus(wftWritingDraftStatusMessage);
    });
}

// A draft generation changes on deletion or rename, even when a name is reused.
function writingOwnerGeneration(name) {
    var draft = wftReadDraft(name).record;
    return draft ? draft.generation : '';
}

// A display hint only. Saving and confirming always read the current record.
var wftSourcePresence = null;
if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('storage', function handlePortfolioStorage(event) {
        if (wftWorkspaceLocked) return;
        // A reload can receive queued notifications before the editor globals exist.
        // Recheck the current workspace and stored report after startup.
        if (typeof isAnalyzing === 'undefined') {
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', function() { handlePortfolioStorage(event); }, { once: true });
            }
            return;
        }
        if (event.key && event.key.startsWith(wftStoragePrefix + WFT_RECOVERED_PREFIX)) showRecoveredWork();
        if (event.key === wftStoragePrefix + PENDING_PORTFOLIO_SYNC_KEY ||
            event.key === wftStoragePrefix + 'wft_portfolio_upload') {
            reconcilePeerSave();
            return;
        }
        if (event.key && event.key !== wftStoragePrefix + 'wft_portfolio' && event.key !== wftStoragePrefix + WFT_DELETIONS_STORAGE_KEY) return;
        wftSourcePresence = null;
        refreshChangedPortfolio();
        reconcileSavedReport();
        reconcilePeerSave();
        var pending = getPendingPortfolioSync();
        if (pending && pending.replaceSource) updateSyncPortfolioButtonState();
    });
}

function pendingRecoveryReason(pending, forDisplay, history) {
    if (!pending) return '';
    if (pending.detached) return 'owner';
    try {
        var name = pending.studentName;
        var studentId = wftStudentId(name);
        if ((pending.studentId != null && pending.studentId !== studentId)
            || (pending.sessionData.studentId != null && pending.sessionData.studentId !== studentId)) return 'owner';
        var roster = wftLocal.getItem('wft_students');
        if (roster !== null && !JSON.parse(roster).includes(name)) return 'owner';
        if (pending.ownerGeneration != null && pending.ownerGeneration !== writingOwnerGeneration(name)) return 'owner';
        var deletions = history || getDeletionsData();
        if (pendingRosterChange(name, studentId, deletions)) return 'owner';
        var restored = deletions.restoredStudents[getDeletedStudentKey(name)];
        if (restored) {
            // Never let an ID repair timestamp establish ownership after name reuse.
            var session = pending.sessionData;
            var evidence = pending.ownerConfirmedAt || (!session.createdAtInferred && (session.createdAt || session.timestamp));
            if (!evidence || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(evidence) ||
                !(Date.parse(evidence) >= Date.parse(restored.restoredAt))) return 'owner';
        }
        var source = pending.replaceSource;
        if (source) {
            var owner = source.sourceStudentName || source.studentName;
            var id = source.sourceSessionId || source.sessionId;
            var sourceStudentId = wftStudentId(owner);
            if (source.sourceStudentId != null && source.sourceStudentId !== sourceStudentId) return 'source';
            if (!forDisplay || !wftSourcePresence || wftSourcePresence.owner !== owner || wftSourcePresence.id !== id || wftSourcePresence.studentId !== sourceStudentId) {
                var record = getLocalPortfolioSnapshot()[owner];
                wftSourcePresence = { owner: owner, id: id, studentId: sourceStudentId,
                    exists: !!record && (!record.studentId || !sourceStudentId || record.studentId === sourceStudentId)
                        && findPortfolioSessionIndex(record.sessions, id) >= 0 };
            }
            if (!wftSourcePresence.exists && !replacementAlreadySaved(pending, deletions, owner, id)) return 'source';
        }
        return '';
    } catch (e) { return 'unreadable'; }
}

function pendingNeedsRecovery(pending) {
    return !!pendingRecoveryReason(pending);
}

// Preserve embedded photos in the live copy and the existing quota fallback on disk.
function stagePendingOwnerChange(change, writes, pending, patch) {
    var raw = assertPendingOwner(pending);
    function updated(value) {
        var next = Object.assign({}, value, patch);
        if (!next.detached && patch.studentId) {
            next.sessionData = Object.assign({}, value.sessionData, { studentId: patch.studentId });
        }
        if (!next.detached && change.draftRename && next.replaceSource) {
            var from = change.draftRename[0], to = change.draftRename[1];
            next.replaceSource = Object.assign({}, next.replaceSource);
            if (next.replaceSource.sourceStudentName === from) next.replaceSource.sourceStudentName = to;
            if (next.replaceSource.studentName === from) next.replaceSource.studentName = to;
        }
        return next;
    }
    change.nextPending = updated(pending);
    if (raw) writes[PENDING_PORTFOLIO_SYNC_KEY] = JSON.stringify(updated(JSON.parse(raw)));
}

function stageRosterReport(change, writes, removed) {
    var pending = getPendingPortfolioSync();
    if (!pending) return;
    var name = pending.studentName, rename = change.draftRename;
    var source = pending.replaceSource;
    var sourceOwner = source && (source.sourceStudentName || source.studentName);
    var moves = rename && name === rename[0];
    var affected = removed.includes(name) || removed.includes(sourceOwner) || !change.students.length;
    var added = change.students.some(function(student) {
        return getDeletedStudentKey(student) === getDeletedStudentKey(name) && !(change.priorRoster || students).includes(student);
    });
    if (!affected && !added) return;
    if (manualSyncInProgress) throw new Error('Finish the current save before changing the roster.');
    if (pendingRecoveryReason(pending) === 'owner' || !rename || (!moves && sourceOwner !== rename[0])) {
        stagePendingOwnerChange(change, writes, pending, { detached: true });
    } else {
        var patch = moves ? {
            studentName: rename[1],
            studentId: wftStudentId(rename[1], change.identitySettings) || undefined,
            ownerGeneration: JSON.parse(writes[wftWritingDraftKey(rename[1])]).generation,
            ownerConfirmedAt: new Date().toISOString()
        } : {};
        stagePendingOwnerChange(change, writes, pending, patch);
    }
}

// A returning device can have work that the device removing the roster never saw.
// Copy that work locally before accepting a new owner for the same display name.
var WFT_RECOVERED_PREFIX = 'wft_removed_work_v1:';

// The data stays in its editor. A browser lock advertises only that the tab
// needs to handle a roster change itself. Closing the tab releases the lock.
var wftPhotoLease = null;
function editorPhotoPrefix(owner) {
    return wftStoragePrefix + 'wft_editor_photos:' + encodeURIComponent(getDeletedStudentKey(owner)) + ':';
}
function trackEditorPhotos() {
    if (!navigator.locks || !navigator.locks.query) return;
    var owner = wftWritingDraft && wftWritingDraft.owner;
    var prefix = owner && (isPreparingImages || selectedImages.length) ? editorPhotoPrefix(owner) : '';
    if (prefix && wftPhotoLease && wftPhotoLease.name.startsWith(prefix)) return;
    if (wftPhotoLease) wftPhotoLease.release();
    wftPhotoLease = null;
    if (!prefix) return;
    var lease = { name: prefix + createWftId('tab') };
    var hold = new Promise(function(resolve) { lease.release = resolve; });
    wftPhotoLease = lease;
    navigator.locks.request(lease.name, function() { return hold; }).catch(function(error) {
        if (wftPhotoLease === lease) wftPhotoLease = null;
        wftDebugWarn('Editor photo lock unavailable.', error);
    });
}

function readRecoveryBatch(raw) {
    var batch = JSON.parse(raw);
    if (!batch || typeof batch.savedAt !== 'string' || !Number.isFinite(Date.parse(batch.savedAt)) ||
        !Array.isArray(batch.work) || !batch.work.length || !batch.work.every(function(row) {
            return row && typeof row.name === 'string' && Array.isArray(row.sessions) &&
                row.sessions.every(function(session) { return session && typeof session === 'object'; }) &&
                (!row.photos || Array.isArray(row.photos));
        })) throw new Error('Invalid recovery copy');
    return batch;
}

// A failure between saving a copy and clearing the old owner may leave only
// some of the original work on retry. Reuse a verified superset for that
// roster event. A changed draft, attachment, report or receipt must survive.
function keepRecoveryCopy(event, work, upload, reason, drive) {
    var same = function(a, b) { return JSON.stringify(a) === JSON.stringify(b); };
    for (var key of wftLocal.keys()) {
        if (!key.startsWith(WFT_RECOVERED_PREFIX)) continue;
        var raw = wftLocal.getItem(key), batch;
        try { batch = readRecoveryBatch(raw); } catch (e) { continue; }
        // A stale Drive download can repeat the exact ID-bearing sessions
        // already saved by the roster step. Reuse that verified copy only.
        if ((batch.event !== event && !event.startsWith('legacy-owner-')) || (upload && !same(upload, batch.upload))) continue;
        var covered = work.every(function(row) {
            var saved = batch.work.find(function(old) { return old.name === row.name && old.studentId === row.studentId; });
            if (!saved) return false;
            return Object.keys(row).every(function(field) {
                var value = row[field];
                return value == null || (Array.isArray(value) && !value.length) || same(value, saved[field]);
            });
        });
        if (covered && wftLocal.getItem(key) === raw) {
            if (drive && batch.driveFile !== drive.driveFile) {
                if (batch.driveFile || batch.event !== event || !same(work, batch.work)) continue;
                wftLocal.setItem(key, JSON.stringify(Object.assign(batch, drive)));
                showRecoveredWork();
            }
            return;
        }
    }
    var id = WFT_RECOVERED_PREFIX + createWftId('work');
    var data = JSON.stringify(Object.assign({ savedAt: new Date().toISOString(), event: event, reason: reason, work: work, upload: upload }, drive));
    if (wftLocal.getItem(id) !== null) throw portfolioSyncProblem('Recovery changed. Retry sync.');
    wftLocal.setItem(id, data);
    if (wftLocal.getItem(id) !== data) throw portfolioSyncProblem('Could not verify recovered work. Keep this tab open and retry.');
    showRecoveredWork();
}

// History can arrive before the roster, including when the settings download fails.
// Keep the stored roster intact for retry, but retire its obsolete owners immediately.
function pendingRosterChange(name, id, history) {
    if (!name) return false;
    history = history || getDeletionsData();
    if (isStudentDeletedByTombstone(name, history, true)) return true;
    var marker = history.restoredStudents[getDeletedStudentKey(name)];
    if (!marker) return false;
    if (id === undefined) id = wftStudentId(name);
    return !!((marker.studentId && marker.studentId !== id) || priorLegacyOwner(name, marker, id));
}

function unaccountedStudentSessions(name, record, history, renameTarget) {
    // A name-only deletion is not evidence that an offline report was archived.
    var restoration = history.restoredStudents[getDeletedStudentKey(name)];
    return record.sessions.filter(function(entry) {
        var move = (history.sessionMoves || {})[JSON.stringify([name, entry.id])];
        var id = entry.studentId || record.studentId;
        var moved = move && move.to !== name && moveMatchesStudent(move, id, restoration);
        // A move records the destination, not which revision is newest.
        // A second correction can make move.to an intermediate name.
        return (!moved || (renameTarget && entry.studentId)) && !isStudentSessionDeleted(entry.id, id, history,
            entry.updatedAt || entry.createdAt, entry.lamportClock, name);
    });
}

async function acceptRemoteRosterHistory(previous, incoming) {
    var changed = new Set();
    var currentNames = new Map(students.map(function(name) { return [name.toLowerCase(), name]; }));
    for (var collection of ['deletedStudents', 'restoredStudents']) {
        for (var key of Object.keys(incoming[collection])) {
            var deleted = isStudentDeletedByTombstone(incoming[collection][key].studentName, incoming, true);
            if (deleted !== (collection === 'deletedStudents')) continue;
            var field = deleted ? 'deletedAt' : 'restoredAt';
            var prior = previous[collection][key];
            var marker = incoming[collection][key];
            // A capitalization correction (possibly reversed before sync)
            // does not retire the active ID. Wait for settings to verify the
            // final spelling and move the draft with the roster transaction.
            if (!deleted && marker.studentId &&
                wftStudentId(currentNames.get(marker.studentName.toLowerCase())) === marker.studentId) continue;
            if (!prior || prior[field] !== marker[field] || prior.studentId !== marker.studentId) changed.add(key);
        }
    }
    if (!changed.size) return saveDeletionsLocalOnly(incoming, 'cloud-merge');
    var history = wftLocal.getItem(WFT_DELETIONS_STORAGE_KEY);
    var owners = new Set(classDraftOwners().concat(Object.keys(getLocalPortfolioSnapshot())));
    var redirectRaw = wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY);
    var redirect = redirectRaw && JSON.parse(redirectRaw);
    if (redirect && redirect.selectedStudent) owners.add(redirect.selectedStudent);
    for (var tabKey of wftTab.keys()) {
        if (tabKey.startsWith(WFT_WRITING_DRAFT_PREFIX)) owners.add(decodeURIComponent(tabKey.slice(WFT_WRITING_DRAFT_PREFIX.length)));
    }
    var names = Array.from(owners).filter(function(name) { return changed.has(getDeletedStudentKey(name)); });
    if (!names.length) return saveDeletionsLocalOnly(incoming, 'cloud-merge');
    function retry() { throw portfolioSyncProblem('Writing changed during sync. Let draft saves finish and retry.'); }
    return withClassDraftLocks(names.sort(), function(locks) {
        if (locks && names.some(function(name) {
            var prefix = editorPhotoPrefix(name);
            return locks.held.concat(locks.pending).some(function(lock) {
                return lock.name.startsWith(prefix) && lock.name !== wftPhotoLease?.name;
            });
        })) throw portfolioSyncProblem(wftPhotoLease
            ? 'Roster change paused. Keep both tabs open. Download Emergency Backup in each photo tab, check the photos, then clear the extra queue before syncing.'
            : 'Roster change paused. Sync in the tab with the student’s photos first. Keep that tab open.');
        if (history !== wftLocal.getItem(WFT_DELETIONS_STORAGE_KEY) || !wftSessionCurrent()) retry();
        var portfolioRaw = wftLocal.getItem('wft_portfolio');
        var portfolio = getLocalPortfolioSnapshot();
        var copies = [], resets = [], removed = false;
        for (var name of names) {
            var record = portfolio[name];
            // Keep this portfolio in place until settings can atomically
            // move it. An unseen essay has no individual move marker yet.
            var followsRename = record && renamedStudentTarget(name, record.studentId, incoming);
            var sessions = record && !followsRename
                ? unaccountedStudentSessions(name, record, incoming) : [];
            var draft = wftReadDraft(name).record;
            var generation = draft ? draft.generation : '';
            var journal = wftReadDraftJournal(name);
            if (journal && journal.generation !== generation) journal = null;
            var current = wftWritingDraft && wftWritingDraft.owner === name && wftWritingDraft.generation === generation
                ? wftDraftSnapshot() : null;
            var hasDraft = function(value) {
                return value && (value.current.text || value.recovery || value.current.source);
            };
            var signInDraft = redirect && redirect.selectedStudent === name ? redirect : null;
            var photos = current ? selectedImages : [];
            if (current && (isPreparingImages || isAnalyzing)) retry();
            if (sessions.length || hasDraft(draft) || hasDraft(journal) || current && current.text || signInDraft || photos.length) {
                copies.push({ name: name, studentId: wftStudentId(name) || undefined, sessions: sessions, draft: draft, journal: journal,
                    editor: current, signInDraft: signInDraft, photos: photos });
            }
            var restoration = incoming.restoredStudents[getDeletedStudentKey(name)];
            if (record && !followsRename && retiredStudentId(restoration, record.studentId)) {
                // All prior writing is now either staged for recovery or individually accounted for.
                delete portfolio[name];
                removed = true;
            } else if (sessions.length) {
                record.sessions = record.sessions.filter(function(entry) { return !sessions.includes(entry); });
                if (!record.sessions.length) delete portfolio[name];
                removed = true;
            }
            resets.push({ name: name, generation: createWftId('draft-owner') });
        }
        if (copies.length) {
            var event = JSON.stringify(Array.from(changed).sort().map(function(key) {
                return [key, incoming.deletedStudents[key]?.deletedAt, incoming.restoredStudents[key]?.restoredAt];
            }));
            keepRecoveryCopy(event, copies, removed ? JSON.parse(wftLocal.getItem('wft_portfolio_upload') || 'null') : null);
        }
        if (portfolioRaw !== wftLocal.getItem('wft_portfolio')) retry();
        if (redirectRaw !== wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY)) retry();
        if (redirect && names.includes(redirect.selectedStudent)) wftLocal.removeItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY);
        if (removed) savePortfolioLocalOnly(portfolio, 'separate-removed-work');
        for (var reset of resets) {
            wftLocal.setItem(wftWritingDraftKey(reset.name), JSON.stringify({
                version: 1, generation: reset.generation, revision: createWftId('draft'),
                deleted: true, current: { text: '', genre: '__auto__', source: null }
            }));
            if (wftWritingDraft && wftWritingDraft.owner === reset.name) leavePreviousWriter();
        }
        saveDeletionsLocalOnly(incoming, 'cloud-merge');
        refreshChangedPortfolio();
        renderStudentList();
        populateStudentDropdown();
    }, retry);
}

function leavePreviousWriter() {
    selectedStudent = '';
    document.getElementById('studentSelect').value = '';
    clearDisplayedAnalysis();
    wftLoadWritingDraft('', true);
    populateStudentDropdown();
    wftDraftStatus('The roster changed on another device. Check recovered work before choosing a student.');
}

function recoveryLabel(batch, portfolio) {
    if (batch.missing) return batch.repair ? 'Repair pending' : 'Drive backup unavailable';
    if (batch.archived) return 'Kept separately on Drive';
    if (batch.event === 'enrollment') return 'Earlier draft before enrollment';
    if (typeof batch.event === 'string' && batch.event.startsWith('legacy-owner-')) return 'Owner unverified';
    if (typeof batch.event !== 'string' || !batch.event.startsWith('legacy-drive-')) return 'Review after roster change';
    // Only identify a backup as restored when every original essay, including
    // feedback and photos, is still present under the expected student ID.
    var settings = getRawSettings();
    if (batch.work.every(function(row) {
        var id = row.studentId || batch.expectedId;
        var current = Object.keys(settings.studentIdMap || {}).find(function(name) { return settings.studentIdMap[name] === id; });
        return id && current && id === wftStudentId(current, settings) && row.sessions.length &&
            row.sessions.every(function(session) { return sameLegacyPiece(portfolio()[current], session, id); });
    })) return 'Already restored';
    if (batch.superseded) return 'Writing changed on Drive';
    if (batch.keepSeparate) return 'Waiting for sync';
    return batch.reason === 'canceled' ? 'Review canceled' : 'Owner unverified';
}

function recoveryActions(details, key, raw, batch) {
    var prefix = wftStoragePrefix;
    function current() {
        return !wftWorkspaceLocked && wftSessionCurrent() && wftStoragePrefix === prefix && wftLocal.getItem(key) === raw;
    }
    var note = document.createElement('p');
    note.setAttribute('role', 'status');
    if (batch.missing) {
        note.textContent = batch.missing === 'repairable'
            ? 'This device has a verified copy. Repair can recreate a missing file. If the file is damaged, restore it in Drive first.'
            : 'Restore this file from Drive or sync from a device with a verified copy.';
        details.append(note, batch.driveFile);
        if (batch.missing !== 'repairable') return;
        var repair = document.createElement('button');
        repair.type = 'button';
        repair.className = 'secondary-btn';
        repair.textContent = batch.repair ? 'Cancel repair' : 'Repair Drive backup';
        repair.onclick = async function() {
            if (!current()) return showRecoveredWork();
            if (!batch.repair && !await wftConfirm('Recreate this missing Drive file using the verified writing on this device? Existing files will stay unchanged.', {
                title: 'Repair this backup?', confirmText: 'Repair Drive backup'
            })) return;
            if (!current()) return showRecoveredWork();
            try {
                batch.repair = !batch.repair;
                wftLocal.setItem(key, JSON.stringify(batch));
                showRecoveredWork(key);
                if (batch.repair && driveAccessToken && isWftTokenValid()) await flushWftCloudSyncNow('manual');
            } catch (error) {
                if (wftSessionCurrent() && prefix === wftStoragePrefix) setDriveSyncStatus('error', 'Backup repair could not finish. Keep this tab open and retry sync.');
            }
        };
        details.append(repair);
        return;
    }
    if (batch.superseded) {
        note.textContent = 'The shared writing changed before separation finished. This older copy stays on this device. Check the newer writing before using it.';
        details.append(note);
        return;
    }
    note.textContent = batch.keepSeparate ? 'Sync again to finish saving this writing separately.' :
        'New writing stays on this device until sync succeeds. Keep these pieces separate if you are unsure who wrote them.';
    details.append(note);
    function action(label, separate) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary-btn';
        button.textContent = label;
        button.onclick = async function() {
            if (!current()) return showRecoveredWork();
            if (separate && !await wftConfirm('Save these pieces in a separate Drive file without assigning them to a student? They will stay available in Recovered work and out of student exports.', {
                title: 'Keep writing separate?', confirmText: 'Keep separate on Drive'
            })) return;
            if (!current()) return showRecoveredWork();
            try {
                if (separate || batch.keepSeparate) {
                    batch.keepSeparate = separate;
                    wftLocal.setItem(key, JSON.stringify(batch));
                    showRecoveredWork(key);
                    if (!separate) return;
                }
                if (driveAccessToken && isWftTokenValid()) await flushWftCloudSyncNow('manual');
                else if (!separate) note.textContent = 'Connect to Drive and sync to review this writing.';
            } catch (e) {
                if (wftSessionCurrent() && wftStoragePrefix === prefix) setDriveSyncStatus('error', 'Could not complete the review. Keep this tab open and retry sync.');
            }
        };
        details.append(button);
    }
    if (!batch.keepSeparate && batch.reason === 'canceled') action('Review writing', false);
    action(batch.keepSeparate ? 'Cancel separation' : 'Keep separate on Drive', !batch.keepSeparate);
}

function showRecoveredWork(focusKey) {
    var panel = document.getElementById('recoveredWork');
    if (!panel) return;
    var list = document.getElementById('recoveredList');
    var focused = document.activeElement?.closest?.('#recoveredList details');
    var announcement = document.getElementById('recoveryAnnouncement');
    var priorStatus = new Map(Array.from(list.querySelectorAll('details'), function(el) {
        return [el.dataset.recoveryKey, el.dataset.status];
    }));
    var openKeys = new Set(Array.from(list.querySelectorAll('details[open]'), function(el) { return el.dataset.recoveryKey; }));
    if (typeof focusKey !== 'string') focusKey = focused?.dataset.recoveryKey;
    list.replaceChildren();
    if (wftWorkspaceLocked || !wftSessionCurrent()) { panel.hidden = true; return; }
    try {
        var needsReview = false, portfolio;
        for (let key of wftLocal.keys()) {
            if (!key.startsWith(WFT_RECOVERED_PREFIX)) continue;
            let raw, batch;
            try {
                raw = wftLocal.getItem(key);
                batch = readRecoveryBatch(raw);
                let details = document.createElement('details');
                details.dataset.recoveryKey = key;
                details.open = openKeys.has(key);
                let label = document.createElement('summary');
                let status = 'Review';
                try { status = recoveryLabel(batch, function() { return portfolio || (portfolio = getLocalPortfolioSnapshot()); }); }
                catch (e) { /* A damaged portfolio must not prevent backup downloads. */ }
                details.dataset.status = status;
                if (announcement && priorStatus.has(key) && priorStatus.get(key) !== status) {
                    announcement.textContent = 'Recovered work: ' + status + '.';
                }
                if (batch.missing || (status !== 'Already restored' && !batch.archived && !batch.superseded)) needsReview = true;
                label.textContent = status + ' · ' + Array.from(new Set(batch.work.map(function(row) { return row.name; }))).join(', ') +
                    ' · ' + new Date(batch.savedAt).toLocaleString();
                details.append(label);
                for (let row of batch.work) {
                    var title = document.createElement('strong');
                    title.textContent = row.name;
                    details.append(title);
                    var texts = new Set();
                    for (let session of row.sessions) {
                        var report = document.createElement('p');
                        report.textContent = 'Report · ' + getSessionDate(session) + ' · ' + getSessionOriginalText(session);
                        details.append(report);
                    }
                    if (row.photos?.length) {
                        var note = document.createElement('p');
                        note.textContent = row.photos.length === 1 ? 'Download includes one photo.' : 'Download includes ' + row.photos.length + ' photos.';
                        details.append(note);
                    }
                    for (let source of [row.editor, row.signInDraft, row.draft?.current, row.draft?.recovery, row.journal?.current, row.journal?.recovery]) {
                        if (source && source.text) texts.add(source.text);
                    }
                    for (let text of texts) {
                        var draft = document.createElement('p');
                        draft.textContent = 'Draft · ' + text;
                        details.append(draft);
                    }
                }
                if (batch.missing || (batch.driveFile && batch.expectedId && !batch.archived && status !== 'Already restored')) {
                    recoveryActions(details, key, raw, batch);
                }
                let download = document.createElement('button');
                download.type = 'button';
                download.className = 'secondary-btn';
                download.textContent = 'Download full records (JSON)';
                download.onclick = function() {
                    if (wftWorkspaceLocked || !wftSessionCurrent() || wftLocal.getItem(key) !== raw) return showRecoveredWork();
                    downloadBlob(new Blob([raw], { type: 'application/json' }), 'Recovered writing ' + batch.savedAt.replace(/:/g, '-') + '.json');
                };
                let discard = document.createElement('button');
                discard.type = 'button';
                discard.className = 'secondary-btn';
                discard.textContent = 'Discard this recovery copy';
                discard.onclick = async function() {
                    if (!await wftConfirm('This removes the recovered reports and drafts listed here from this browser. Download and check your copy first.' +
                        (batch.driveFile ? ' Drive copies remain available and may reappear on the next sync.' : ''), {
                        title: 'Discard recovered work?', confirmText: 'Discard copy', danger: true
                    })) return;
                    if (!wftWorkspaceLocked && wftSessionCurrent() && wftLocal.getItem(key) === raw) wftLocal.removeItem(key);
                    showRecoveredWork();
                    (list.querySelector('summary') || document.getElementById('toolTabBtn')).focus();
                };
                details.append(download, discard);
                list.append(details);
                if (key === focusKey) {
                    if (!focused || focused.open) details.open = true;
                    panel.hidden = false;
                    label.focus({ preventScroll: true });
                    var bounds = label.getBoundingClientRect();
                    if (bounds.top < 0 || bounds.bottom > window.innerHeight) label.scrollIntoView({ block: 'nearest' });
                }
            } catch (error) {
                needsReview = true;
                let warning = document.createElement('p');
                warning.setAttribute('role', 'alert');
                warning.textContent = 'One recovery copy could not be read. Its original data was kept.';
                list.append(warning);
                if (raw != null) {
                    let saveRaw = document.createElement('button');
                    saveRaw.type = 'button';
                    saveRaw.className = 'secondary-btn';
                    saveRaw.textContent = 'Download unreadable copy';
                    saveRaw.onclick = function() {
                        if (wftWorkspaceLocked || !wftSessionCurrent() || wftLocal.getItem(key) !== raw) return showRecoveredWork();
                        downloadBlob(new Blob([raw], { type: 'text/plain' }), 'Unreadable recovery copy.txt');
                    };
                    list.append(saveRaw);
                }
                continue;
            }
        }
        panel.hidden = !list.childElementCount;
        panel.dataset.review = needsReview ? 'pending' : 'complete';
        if (!needsReview && document.getElementById('driveSyncTextHeader')?.textContent === 'Review recovered work on this device') {
            setDriveSyncStatus('', 'Recovery review complete');
        }
    } catch (error) {
        wftDebugWarn('Could not list recovered work.', error);
        list.append('Recovery review is incomplete. Keep this tab open and check browser storage.');
        panel.hidden = false;
    }
}

// Bulk actions also remove unassigned writing and drafts outside the roster.
function classDraftOwners() {
    var owners = new Set(students.concat('', wftWritingDraft ? wftWritingDraft.owner : ''));
    for (var key of wftLocal.keys()) {
        if (key.startsWith(WFT_WRITING_DRAFT_PREFIX)) owners.add(decodeURIComponent(key.slice(WFT_WRITING_DRAFT_PREFIX.length)));
    }
    return Array.from(owners).sort();
}

function withClassDraftLocks(owners, commit, warn) {
    // Hold the same locks as the writers until the synchronous roster
    // transaction finishes. Never wait behind a pending draft publication.
    async function checkAndCommit(index) {
        if (navigator.locks && index < owners.length) {
            var name = owners[index];
            return navigator.locks.request(wftStoragePrefix + wftWritingDraftKey(name), { ifAvailable: true }, function(lock) {
                if (!lock) return warn(name);
                return checkAndCommit(index + 1);
            });
        }
        // A writer may have queued behind one of our earlier locks while
        // we acquired the others. Let that draft publish before retrying.
        if (navigator.locks) {
            var locks = await navigator.locks.query();
            var pending = locks.pending;
            var prefix = wftStoragePrefix + WFT_WRITING_DRAFT_PREFIX;
            var writer = pending.find(function(request) { return request.name.startsWith(prefix); });
            if (writer) return warn(decodeURIComponent(writer.name.slice(prefix.length)));
        }
        return commit(locks);
    }
    return checkAndCommit(0);
}

async function confirmClassDraftRemoval(message, options, commit) {
    try {
        var owners = classDraftOwners();
        var ids = JSON.stringify(getRawSettings().studentIdMap);
        var portfolio = wftLocal.getItem('wft_portfolio');
        var reviewed = new Map(owners.map(function(name) { return [name, wftReadDraft(name).raw]; }));
        if (!await wftConfirm(message, options)) return;

        await withClassDraftLocks(owners, function() {
            if (ids !== JSON.stringify(getRawSettings().studentIdMap) || portfolio !== wftLocal.getItem('wft_portfolio')) {
                alert('Student records changed. Review the class before clearing it.');
                return;
            }
            for (var owner of new Set(owners.concat(classDraftOwners()))) {
                if (!reviewed.has(owner) || reviewed.get(owner) !== wftReadDraft(owner).raw) return warn(owner);
            }
            commit();
        }, warn);
        function warn(name) {
            alert((name ? 'The draft for ' + name : 'Unassigned writing') +
                ' changed or is still saving. Review the writing before clearing the class.');
        }
    } catch (e) {
        alert('The class drafts could not be checked. Keep this tab open and review the writing before trying again.');
    }
}

// Move a peer's draft only once both rosters and the accepted history agree
// on the immutable ID. Stage all spelling changes in the settings rollback.
function prepareRemoteDraftRenames(existing, merged, previous) {
    var changes = [], portfolio, originalPortfolio;
    var destinations = new Set(), moved = new Map();
    if (!wftWritingDraft || !existing.studentIdMap || !merged.studentIdMap) return changes;
    var history = getDeletionsData();
    var names = new Map(merged.students.map(function(name) { return [name.toLowerCase(), name]; }));
    for (var oldName of students) {
        var id = wftStudentId(oldName, existing);
        var target = renamedStudentTarget(oldName, id, history);
        var newName = names.get((target || oldName).toLowerCase());
        if (!newName || oldName === newName) continue;
        var marker = history.restoredStudents[getDeletedStudentKey(newName)];
        if (!id || id !== wftStudentId(newName, merged) || !marker ||
            marker.studentName !== newName || marker.studentId !== id) continue;
        if (destinations.has(newName)) throw studentIdentityConflict(newName);
        destinations.add(newName);
        // Settings may arrive without the next Drive download. Keep the raw
        // local portfolio consistent even if the browser closes in between.
        if (!portfolio) {
            originalPortfolio = wftLocal.getItem('wft_portfolio');
            portfolio = originalPortfolio === null ? {} : JSON.parse(originalPortfolio);
            validateWftPortfolioShape(portfolio);
        }
        if (Object.hasOwn(portfolio, oldName)) {
            if (!isWftPortfolioStudentKey(oldName) || !isWftPortfolioStudentKey(newName)) throw studentIdentityConflict(newName);
            var record = portfolio[oldName];
            checkedStudentId(oldName, [id, portfolioStudentId(oldName, record)]);
            // Legacy session IDs are derived from the original spelling.
            // Keep all other stored fields, including full photos and notes.
            var pieces = normalizePortfolioData({ [oldName]: record })[oldName].sessions;
            record.studentId = id;
            record.sessions.forEach(function(piece, i) {
                piece.studentId = id;
                if (!piece.id) piece.id = pieces[i].id;
            });
            // Stage every source before filling any destination. A peer may
            // still have both original portfolios when two names trade places.
            moved.set(newName, record);
            delete portfolio[oldName];
        }
        var change = {
            students: students.map(function(name) { return name === oldName ? newName : name; }),
            identitySettings: merged, draftRename: [oldName, newName],
            selectedStudent: selectedStudent === oldName ? newName : selectedStudent
        };
        var writes = prepareWritingDraftStudentChange(change);
        // A queued sign-in draft is a distinct copy. Only relabel it when
        // the redirect stored the very same ID. Leave uncertain bytes alone.
        if (Object.hasOwn(writes, WFT_OAUTH_TEXTAREA_DRAFT_KEY)) {
            var redirect = JSON.parse(wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY));
            if (!redirect || redirect.selectedStudent !== oldName || redirect.studentId !== id) {
                throw studentIdentityConflict(oldName);
            }
            redirect.selectedStudent = newName;
            writes[WFT_OAUTH_TEXTAREA_DRAFT_KEY] = JSON.stringify(redirect);
        }
        if (wftLocal.getItem('wft_selectedStudent') === oldName) writes.wft_selectedStudent = newName;
        for (var key of Object.keys(writes)) previous[key] = wftLocal.getItem(key);
        changes.push({ change: change, writes: writes });
    }
    for (var row of changes) {
        var source = row.change.draftRename[0];
        // A different move writes this slot. Its new draft generation must
        // survive regardless of the order in which the roster was rendered.
        if (destinations.has(source)) delete row.writes[wftWritingDraftKey(source)];
    }
    if (moved.size) {
        moved.forEach(function(record, name) {
            if (Object.hasOwn(portfolio, name)) throw studentIdentityConflict(name);
            Object.defineProperty(portfolio, name, {value: record, enumerable: true, configurable: true});
        });
        if (wftLocal.getItem('wft_portfolio') !== originalPortfolio) throw studentIdentityConflict();
        previous.wft_portfolio = originalPortfolio;
        changes[0].writes.wft_portfolio = JSON.stringify(portfolio);
    }
    return changes;
}

// These writes participate in the existing roster transaction and rollback.
function prepareWritingDraftStudentChange(change) {
    if (!Array.isArray(change.students) || !wftWritingDraft) return {};
    if (!wftSaveWritingDraft()) throw new Error('Current draft could not be preserved');
    var writes = {}, removed = students.filter(function(name) { return change.students.indexOf(name) === -1; });
    if (!change.students.length && !change.removeSingleStudent) {
        removed = classDraftOwners();
    }
    if (change.draftRename) {
        var oldName = change.draftRename[0], newName = change.draftRename[1];
        var original = wftReadDraft(oldName).record;
        var oldJournal = wftReadDraftJournal(oldName);
        var studentId = wftStudentId(oldName);
        if (studentId && studentId !== wftStudentId(newName, change.identitySettings)) throw new Error('Rename changed the student ID');
        assertWritingOwner(original, studentId);
        if (oldJournal && oldJournal.generation === (original ? original.generation : '')) assertWritingOwner(oldJournal, studentId);
        var storedCurrent = original ? original.current : { text: '', genre: '__auto__', source: null };
        if (oldName !== wftWritingDraft.owner && oldJournal && oldJournal.generation === (original ? original.generation : '')
            && (JSON.stringify(oldJournal.current) !== JSON.stringify(storedCurrent)
                || JSON.stringify(oldJournal.recovery || null) !== JSON.stringify(original && original.recovery || null))) {
            wftDraftStatus('This student has a draft waiting to save. Return to that student, wait for the browser save, and retry the rename. All writing was kept.');
            throw new Error('Student draft publication is pending');
        }
        var source = oldName === wftWritingDraft.owner ? wftDraftSnapshot() : original && original.current;
        var candidates = [source, original && original.current, original && original.recovery];
        if (oldName === wftWritingDraft.owner) candidates.push(wftWritingDraft.recovery);
        var versions = [];
        candidates.forEach(function(candidate) { if (candidate && !versions.some(function(version) { return JSON.stringify(version) === JSON.stringify(candidate); })) versions.push(cloneWftJson(candidate)); });
        if (versions.length > 2) {
            wftDraftStatus('Competing drafts must be reviewed or copied before renaming this student. All versions were kept.');
            throw new Error('Competing drafts need review');
        }
        versions.forEach(function(version) { if (version.source && version.source.sourceStudentName === oldName) version.source.sourceStudentName = newName; });
        if (oldName === wftWritingDraft.owner && wftWritingDraft.undo) {
            change.draftUndo = cloneWftJson(wftWritingDraft.undo);
            change.draftUndo.photos = wftWritingDraft.undo.photos ? wftWritingDraft.undo.photos.slice() : null;
            change.draftUndo.valid = wftWritingDraft.undo.after === JSON.stringify([wftDraftSnapshot(), captureCurrentWritingContext()]);
            if (change.draftUndo.before.source && change.draftUndo.before.source.sourceStudentName === oldName) change.draftUndo.before.source.sourceStudentName = newName;
        }
        var target = wftReadDraft(newName);
        var targetJournal = wftReadDraftJournal(newName);
        if (targetJournal && targetJournal.generation === (target.record ? target.record.generation : '')
            && (targetJournal.current.text !== '' || targetJournal.current.genre !== '__auto__' || targetJournal.current.source || targetJournal.recovery)) throw new Error('Target tab draft already exists');
        if (target.record && !target.record.deleted && (target.record.current.text !== '' ||
            target.record.current.source || target.record.current.genre !== '__auto__' || target.record.recovery)) throw new Error('Target draft already exists');
        writes[wftWritingDraftKey(newName)] = JSON.stringify({ version: 1, studentId: studentId || undefined, generation: createWftId('draft-owner'), revision: createWftId('draft'), unresolvedConflict: !!(original && original.unresolvedConflict || oldName === wftWritingDraft.owner && wftWritingDraft.conflicted), current: versions[0] || { text: '', genre: '__auto__', source: null }, recovery: versions[1] || null });
    }
    removed.forEach(function(owner) {
        var stored = wftReadDraft(owner);
        assertWritingOwner(stored.record, wftStudentId(owner));
        writes[wftWritingDraftKey(owner)] = JSON.stringify({ version: 1, generation: createWftId('draft-owner'), revision: createWftId('draft'), deleted: true, current: { text: '', genre: '__auto__', source: null }, recovery: null });
        var raw = wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY);
        if (raw && (JSON.parse(raw).selectedStudent || '') === owner) writes[WFT_OAUTH_TEXTAREA_DRAFT_KEY] = null;
    });
    // Preserve direct programmatic writing changes in the same transaction before switching owner.
    if (removed.indexOf(wftWritingDraft.owner) === -1 && !change.draftRename) {
        var stored = wftReadDraft(wftWritingDraft.owner);
        // Unresolved shared versions must survive roster edits; this tab's newer writing is already journaled.
        if (stored.raw === wftWritingDraft.raw && !wftWritingDraft.conflicted && !(stored.record && stored.record.unresolvedConflict)) writes[wftWritingDraftKey(wftWritingDraft.owner)] = JSON.stringify({ version: 1, studentId: wftWritingDraft.studentId || undefined, generation: wftWritingDraft.generation, revision: createWftId('draft'), writer: wftWritingDraft.writer, recoveredOwner: !!wftWritingDraft.allowMissingOwner, unresolvedConflict: !!wftWritingDraft.conflicted, current: wftDraftSnapshot(), recovery: wftWritingDraft.recovery });
    }
    if (change.addOnly) {
        var prior = new Set(change.priorRoster || students);
        var redirectRaw = wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY);
        var redirect = redirectRaw && JSON.parse(redirectRaw);
        var copies = [];
        for (var name of change.students) {
            if (prior.has(name)) continue;
            // The old display name cannot establish ownership for a new ID.
            // Stage the copy and generation change in the roster transaction.
            var old = wftReadDraft(name).record;
            var journal = wftReadDraftJournal(name);
            var returning = redirect && redirect.selectedStudent === name ? redirect : null;
            if ((!old || old.deleted) && !journal && !returning) continue;
            if (wftWritingDraft.owner === name) throw studentIdentityConflict(name);
            copies.push({ name: name, sessions: [], draft: old, journal: journal, signInDraft: returning });
            if (returning) writes[WFT_OAUTH_TEXTAREA_DRAFT_KEY] = null;
            writes[wftWritingDraftKey(name)] = JSON.stringify({ version: 1, deleted: true,
                generation: createWftId('draft-owner'), revision: createWftId('draft'),
                current: { text: '', genre: '__auto__', source: null }, recovery: null });
        }
        if (copies.length) {
            var recoveryKey = WFT_RECOVERED_PREFIX + createWftId('work');
            if (wftLocal.getItem(recoveryKey) !== null) throw new Error('Recovery changed');
            writes[recoveryKey] = JSON.stringify({ savedAt: new Date().toISOString(), event: 'enrollment', work: copies });
        }
    }
    stageRosterReport(change, writes, removed);
    return writes;
}
function finishWritingDraftStudentChange(change, writes) {
    if (!wftWritingDraft) return;
    Object.keys(writes || {}).forEach(function(key) {
        if (key.indexOf(WFT_WRITING_DRAFT_PREFIX) === 0) refreshWritingDraftJournalWarning(decodeURIComponent(key.slice(WFT_WRITING_DRAFT_PREFIX.length)));
    });
    showRecoveredWork();
    var nextOwner = change.selectedStudent || '';
    var select = document.getElementById('studentSelect');
    // Add/rename targets do not exist in the old dropdown yet.
    var previousState = wftWritingDraft;
    wftWritingDraft = null;
    if (select) select.innerHTML = '';
    selectedStudent = nextOwner;
    try { populateStudentDropdown(); }
    finally { wftWritingDraft = previousState; }
    var renamedCurrentOwner = change.draftRename && change.draftRename[0] === previousState.owner;
    if (wftWritingDraft.owner !== nextOwner || (!change.students.length && !change.removeSingleStudent) || renamedCurrentOwner) {
        wftLoadWritingDraft(nextOwner, !renamedCurrentOwner);
        if (renamedCurrentOwner && change.draftUndo) {
            wftWritingDraft.undo = { before: change.draftUndo.before, photos: change.draftUndo.photos, after: change.draftUndo.valid ? JSON.stringify([wftDraftSnapshot(), captureCurrentWritingContext()]) : null };
            wftDraftStatus('Student renamed. Text draft saved in this browser; the previous draft is available. Photos need reattaching after reload or student changes.');
        }
    } else if (writes && Object.prototype.hasOwnProperty.call(writes, wftWritingDraftKey(nextOwner))) {
        wftWritingDraft.raw = writes[wftWritingDraftKey(nextOwner)];
    }
    wftDraftStatus(wftWritingDraftStatusMessage);
}
