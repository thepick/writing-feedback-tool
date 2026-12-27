// Names are compatibility indexes for older Drive files. Only a roster
// transaction may change which immutable ID a name addresses.
var wftIdentityFailure = null;

// The storage reader also runs before the identity module has initialized.
// Use its exact, case-sensitive list for every roster and recovery decision.
function reservedStudentName(name) {
    return !isWftPortfolioStudentKey(String(name).trim());
}

function reservedStudentConflict(name) {
    var error = studentIdentityConflict(name);
    error.message = 'The name "' + name + '" is reserved for portfolio information. ' +
        'Download Emergency Backup before repair. Keep the original data and verify the student before using a different name.';
    return error;
}

function requireStudentName(name) {
    if (reservedStudentName(name)) throw reservedStudentConflict(name);
}

function rejectReservedStudentName(name) {
    if (!reservedStudentName(name)) return false;
    alert('The name "' + name + '" is reserved. Choose a different student name. The class list has not changed.');
    return true;
}

// Render-only snapshot. Mutations must re-read storage at confirmation.
function rosterRenderDirectory() {
    if (wftIdentityFailure || wftSignInOnly) return null;
    try {
        var settings = readWftRequiredStorage('wft_settings');
        if (settings.studentIdentityVersion === 2) return studentDirectory(settings);
        // A V1 record may exist before its active lookup. Render and the
        // confirmation stamp must use the same lookup semantics.
        return new Map(Object.keys(settings.studentIdMap || {}).map(function(name) {
            return [name, { id: wftStudentId(name, settings) }];
        }));
    } catch (e) { return null; }
}

function rosterOwnerStamp(name, directory) {
    try {
        if (wftIdentityFailure || directory === null) return null;
        var id = directory ? directory.get(name)?.id || '' : wftStudentId(name, readWftRequiredStorage('wft_settings'));
        return JSON.stringify([id, writingOwnerGeneration(name)]);
    } catch (e) { return null; }
}

function studentIdentityConflict(name) {
    var error = new Error('Student ID conflict' + (name ? ' for ' + name : '') +
        '. No records were combined. Download Emergency Backup and review the class before retrying.');
    error.studentName = name;
    error.wftIdentity = true;
    error.ownershipConflict = true;
    error.wftPortfolioRecovery = true;
    return error;
}

function checkedStudentId(name, values) {
    var found = '';
    values.forEach(function(value) {
        if (value == null || value === '') return;
        if (typeof value !== 'string' || !value.trim() || value.trim() !== value || (found && value !== found)) {
            throw studentIdentityConflict(name);
        }
        found = value;
    });
    return found;
}

function wftStudentId(name, settings) {
    if (!name || (!settings && (wftIdentityFailure || wftSignInOnly))) return '';
    settings = settings || getRawSettings();
    var map = settings.studentIdMap;
    if (!map || !Object.hasOwn(map, name)) {
        if (settings.studentIdentityVersion === 2 && settings.studentRecords?.some(function(r) { return r.displayName === name; })) throw studentIdentityConflict(name);
        return '';
    }
    var id = checkedStudentId(name, [map[name]]);
    if (settings.studentIdentityVersion === 2 && (!id || !Array.isArray(settings.studentRecords) ||
        !settings.studentRecords.some(function(r) { return r.studentId === id && r.displayName === name; }))) {
        throw studentIdentityConflict(name);
    }
    return id;
}

// Two independently upgraded copies of the same legacy roster must agree.
// Never use this fallback for a newly enrolled student or after a rename.
function legacyStudentId(name, restored) {
    var text = JSON.stringify([name.trim().toLowerCase(), restored && restored.restoredAt || '']);
    var a = 2166136261, b = 5381;
    for (var i = 0; i < text.length; i++) {
        a = Math.imul(a ^ text.charCodeAt(i), 16777619);
        b = Math.imul(b, 33) ^ text.charCodeAt(text.length - 1 - i);
    }
    return 'legacy-student-' + (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

function newStudentId() {
    return 'student-' + (crypto.randomUUID ? crypto.randomUUID() :
        Array.from(crypto.getRandomValues(new Uint32Array(4)), function(n) { return n.toString(16).padStart(8, '0'); }).join(''));
}

// An older client can download an ID-bearing portfolio after re-enrolling
// a name. ID-aware enrollments tag their marker. With an untagged re-add,
// only the ID derived from that exact event proves continuity. A supplied
// ID can have any format, so never infer ownership from the ID's spelling.
function priorLegacyOwner(name, marker, id) {
    return id && marker && !marker.studentId && !marker.previousStudentId &&
        marker.reason === 'teacher_readd' && Number.isFinite(Date.parse(marker.restoredAt)) &&
        id !== legacyStudentId(name, marker);
}

function separateLegacyPortfolio(name, marker, record, priorEntry) {
    var id = portfolioStudentId(name, record) || priorEntry?.id;
    if (!priorLegacyOwner(name, marker, id)) return false;
    if (record.sessions.length) {
        var rows = retiredDriveWork(name, record);
        rows.forEach(function(row) { if (row.studentId === id) row.studentRecord = priorEntry?.record; });
        keepRecoveryCopy('legacy-owner-' + marker.restoredAt, rows, null, 'unverified');
    }
    return true;
}

function portfolioStudentId(name, record) {
    if (!record) return '';
    return checkedStudentId(name, [record.studentId].concat(record.sessions.map(function(s) { return s.studentId; })));
}

function studentDirectory(settings) {
    if (Array.isArray(settings.students)) settings.students.forEach(function(student) { requireStudentName(getWftStudentName(student)); });
    var map = settings.studentIdMap || {};
    var records = settings.studentRecords || [];
    if (settings.studentIdentityVersion != null && settings.studentIdentityVersion !== 2 ||
        typeof map !== 'object' || Array.isArray(map) || !Array.isArray(records)) throw studentIdentityConflict();
    var names = new Map(), ids = new Map();
    records.forEach(function(record) {
        var name = record && record.displayName;
        requireStudentName(name);
        if (!name || typeof name !== 'string' || names.has(name)) throw studentIdentityConflict(name);
        var id = checkedStudentId(name, [record.studentId, Object.hasOwn(map,name) && map[name] || '']);
        if (id && ids.has(id)) throw studentIdentityConflict(name);
        if (settings.studentIdentityVersion === 2 && (!id || !Object.hasOwn(map,name) || map[name] !== id || record.studentId !== id)) throw studentIdentityConflict(name);
        if (id) ids.set(id, name);
        names.set(name, {id: id, record: record});
    });
    Object.keys(map).forEach(function(name) {
        requireStudentName(name);
        if (names.has(name)) return;
        var id = checkedStudentId(name, [map[name]]);
        if (!id || settings.studentIdentityVersion === 2) throw studentIdentityConflict(name);
        // V1 kept aliases pointing at the same record after a rename.
        if (!ids.has(id)) {
            ids.set(id, name);
            names.set(name, {id: id});
        } else if (!names.get(ids.get(id)).record) throw studentIdentityConflict(name);
    });
    (settings.students || []).forEach(function(student) {
        if (student && typeof student === 'object') {
            var name = getWftStudentName(student);
            var entry = names.get(name) || {};
            entry.id = checkedStudentId(name, [entry.id, student.id, student.studentId]);
            names.set(name, entry);
        }
    });
    return names;
}

function writeStudentDirectory(settings, entries) {
    var map = Object.create(null), seen = new Set(), folded = new Set(), records = [];
    entries.forEach(function(entry, name) {
        requireStudentName(name);
        var id = entry.id, key = name.trim().toLowerCase();
        if (!key || !id || seen.has(id) || folded.has(key)) throw studentIdentityConflict(name);
        seen.add(id);
        folded.add(key);
        map[name] = id;
        records.push(Object.assign({}, entry.record, {studentId: id, displayName: name}));
    });
    if (settings.studentGradeLevelOverride && settings.gradeOverrideOwner) {
        var owner = settings.gradeOverrideOwnerId;
        if (!owner && Object.hasOwn(map, settings.gradeOverrideOwner)) owner = map[settings.gradeOverrideOwner];
        var match = records.find(function(record) { return record.studentId === owner; });
        if (match) {
            settings.gradeOverrideOwnerId = match.studentId;
            settings.gradeOverrideOwner = match.displayName;
        } else if (owner) {
            settings.studentGradeLevelOverride = false;
            delete settings.gradeOverrideOwner;
            delete settings.gradeOverrideOwnerId;
        }
    }
    settings.studentIdentityVersion = 2;
    settings.studentRecords = records;
    settings.studentIdMap = map;
    return settings;
}

// Only a contiguous series of retirements for this exact label can supersede
// an older directory. Never use this as evidence to reassign a piece of work.
function retiredStudentId(marker, id) {
    if (!id || !marker || !marker.studentId || marker.studentId === id) return false;
    if (marker.previousStudentId === id) return true;
    return Array.isArray(marker.earlierStudentIds) && marker.earlierStudentIds.includes(id);
}

// Before IDs, an enrollment timestamp was recorded even for first enrollments.
// An older piece, or one without a reliable creation time after a known deletion,
// cannot safely inherit the new owner's ID.
function uncertainLegacySession(name, session, history, remote) {
    var key = getDeletedStudentKey(name);
    var marker = history.restoredStudents[key];
    if (!marker) return false;
    if (marker.previousStudentId && marker.previousStudentId !== marker.studentId) return true;
    if (marker.sameStudent === true && marker.reason !== 'teacher_readd' && !marker.studentId && !marker.previousStudentId) return false;
    var restored = Date.parse(marker.restoredAt);
    // A pre-ID rename recorded the destination and session key atomically.
    // Do not accept stale moves from before the current enrollment.
    if (session.id && Object.entries(history.sessionMoves || {}).some(function(pair) {
        var move = pair[1];
        if (move.to !== name || !(Date.parse(move.movedAt) >= restored)) return false;
        var from = JSON.parse(pair[0]);
        return from[1] === String(session.id) && (!move.studentId || move.studentId === marker.studentId);
    })) return false;
    var created = !session.createdAtInferred && Date.parse(session.createdAt);
    if (created && restored && created < restored) return true;
    // An offline device may write for the old student AFTER the replacement.
    // Only the enrolling device's local snapshot has that ordering guarantee.
    if (remote) return true;
    if (created && restored && created > restored) return false;
    return Object.values(history.deletedSessions || {}).some(function(row) {
        return row && getDeletedStudentKey(row.studentName) === key &&
            !(Date.parse(row.deletedAt) > restored);
    });
}

// A legacy Drive file may simply repeat a piece already present on this
// device. Compare the whole normalized piece, including photos and feedback.
function sameLegacyPiece(saved, incoming, id) {
    if (!saved || !incoming.id || !id || saved.studentId !== id) return false;
    function comparable(session) {
        var copy = Object.assign({}, session);
        delete copy.studentId;
        delete copy.normalizedAt;
        return stableStringify(copy);
    }
    return saved.sessions.some(function(prior) {
        return prior.id === incoming.id && prior.studentId === id && comparable(prior) === comparable(incoming);
    });
}

// A recovery file is addressed by its contents, never by a student name.
// Confirm the exact bytes as JSON before removing anything from the class file.
async function recoveryFilename(data) {
    var digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stableStringify(data)));
    var hex = Array.from(new Uint8Array(digest), function(n) { return n.toString(16).padStart(2, '0'); });
    return 'wft-unassigned-' + hex.join('') + '.json';
}

function driveRecoveryRefs(portfolio) {
    var refs = portfolio.__syncMeta?.unassigned;
    if (refs === undefined) return [];
    if (!Array.isArray(refs) || !refs.every(function(name) {
        return typeof name === 'string' && /^wft-unassigned-[a-f0-9]{64}\.json$/.test(name);
    })) throw portfolioSyncProblem('The list of separate Drive copies is unreadable. Check your backups before retrying.');
    return refs;
}

function recoveryForFile(filename, event, work) {
    for (var key of wftLocal.keys()) {
        if (!key.startsWith(WFT_RECOVERED_PREFIX)) continue;
        var raw = wftLocal.getItem(key), batch;
        try { batch = readRecoveryBatch(raw); } catch (e) { continue; }
        if (batch.driveFile === filename) return { key: key, raw: raw, batch: batch };
        // Canceled reviews saved before Drive archives had no filename.
        if (event && !batch.driveFile && event === batch.event && batch.reason === 'canceled' &&
            stableStringify(batch.work) === stableStringify(work)) return { key: key, raw: raw, batch: batch };
    }
}

async function verifiedDriveRecovery(filename, source) {
    var connection = captureWftArchiveConnection();
    var files = await findWftFilesByNamePromise(filename, true);
    assertWftArchiveConnection(connection);
    var id = files[0]?.id;
    if (id && source && id === source.portfolioId) {
        throw portfolioOwnershipProblem('Drive returned the active portfolio instead of the separate backup. No writing was replaced.');
    }
    if (!id && source) id = await uploadWftJsonFilePromise(filename, source);
    assertWftArchiveConnection(connection);
    var copy = id && await downloadWftJsonFilePromise(id);
    if (!copy || copy.format !== 'wft-unassigned-v1' || !Array.isArray(copy.work) || !copy.work.length ||
        !copy.work.every(function(row) { return row && typeof row.name === 'string' && Array.isArray(row.sessions) &&
            row.sessions.length && row.sessions.every(function(s) { return s && typeof s === 'object' && !Array.isArray(s); }); }) ||
        await recoveryFilename(copy) !== filename || (source && stableStringify(source) !== stableStringify(copy))) {
        throw portfolioSyncProblem('Could not verify a separate Drive copy. The shared portfolio was left unchanged. Retry sync.');
    }
    assertWftArchiveConnection(connection);
    return copy;
}

// Only a complete copy whose contents match the Drive filename can repair
// a missing file. Never substitute another batch with the same student name.
async function localDriveRecovery(local, portfolioId) {
    var batch = local?.batch;
    if (!batch?.archived) return;
    var enrollment = batch.enrollment || /^legacy-(?:drive|owner)-(.+)$/.exec(batch.event)?.[1];
    if (!enrollment) return;
    var copy = { format: 'wft-unassigned-v1', portfolioId: batch.portfolioId || portfolioId,
        enrollment: enrollment, work: batch.work };
    if (await recoveryFilename(copy) === batch.driveFile) return copy;
}

function markDriveRecovery(filename, copy) {
    var local = recoveryForFile(filename);
    var flags = { driveFile: filename, archived: true, portfolioId: copy.portfolioId, enrollment: copy.enrollment };
    if (local && stableStringify(local.batch.work) === stableStringify(copy.work)) {
        var batch = Object.assign(local.batch, flags);
        delete batch.keepSeparate;
        delete batch.missing;
        delete batch.repair;
        delete batch.superseded;
        var raw = JSON.stringify(batch);
        if (raw !== local.raw) wftLocal.setItem(local.key, raw);
    } else {
        keepRecoveryCopy('drive-archive', copy.work, null, 'unverified', flags);
    }
}

async function loadDriveRecovery(refs, portfolioId, detached, copies, missing) {
    var connection = captureWftArchiveConnection();
    var prefix = wftStoragePrefix;
    function check() {
        assertWftArchiveConnection(connection);
        if (prefix !== wftStoragePrefix || !wftSessionCurrent() || wftWorkspaceLocked) throw studentIdentityConflict();
    }
    for (var filename of refs) {
        var local = recoveryForFile(filename);
        // An interrupted attempt can leave an uncommitted file next to the
        // original. Retry its review before treating it as a published decision.
        if (detached && local && !local.batch.archived) continue;
        var backup = await localDriveRecovery(local, portfolioId);
        check();
        var copy;
        try {
            var repairing = backup && local.batch.repair && wftLocal.getItem(local.key) === local.raw;
            copy = await verifiedDriveRecovery(filename, repairing ? backup : undefined);
        } catch (error) {
            check();
            if (!error.wftPortfolioRecovery && error.status !== 404) throw error;
            if (detached && !local?.batch.archived) continue;
            missing.push(filename);
            if (backup) copies.set(filename, backup);
            if (local && wftLocal.getItem(local.key) === local.raw) {
                local.batch.missing = backup ? 'repairable' : 'restore';
                delete local.batch.repair;
                wftLocal.setItem(local.key, JSON.stringify(local.batch));
            }
            continue;
        }
        check();
        if (detached && copy.portfolioId !== portfolioId) continue;
        copies.set(filename, copy);
        markDriveRecovery(filename, copy);
    }
    if (refs.size) showRecoveredWork();
}

// A Drive backup is a durable separation decision. Match session IDs and
// immutable owners, never just a display name. Older untagged copies need
// an exact essay comparison when the label or enrollment has changed.
function separationIndex(copies) {
    var byId = new Map();
    for (var copy of copies) {
        for (var row of copy.work) {
            for (var piece of row.sessions) {
                var key = getSessionKey(piece);
                if (!key) continue;
                if (!byId.has(key)) byId.set(key, []);
                byId.get(key).push({ name: row.name, id: piece.studentId || row.studentId, piece: piece });
            }
        }
    }
    return byId;
}

function separatedPiece(index, name, owner, piece, exact) {
    var candidates = index.get(getSessionKey(piece));
    if (!candidates) return false;
    var id = piece.studentId || owner;
    return candidates.some(function(row) {
        if (row.id && id && row.id !== id) return false;
        var matches = row.name === name || (id && row.id === id) ||
            getSessionOriginalText(piece) === getSessionOriginalText(row.piece);
        return matches && (!exact || sameRecoveryVersion(name, piece, row.piece));
    });
}

function excludeSeparatedWriting(portfolio, index, exporting) {
    if (!index.size) return false;
    var changed = false;
    for (var name of Object.keys(portfolio)) {
        var record = portfolio[name];
        if (!isWftPortfolioStudentKey(name)) continue;
        var kept = record.sessions.filter(function(piece) {
            if (!separatedPiece(index, name, record.studentId, piece)) return true;
            // A later revision must not silently vanish with its predecessor.
            if (!exporting && !separatedPiece(index, name, record.studentId, piece, true))
                throw portfolioSyncProblem('A separated essay has a different revision for ' + name +
                '. Both copies were kept. Download a backup and review the writing before syncing.');
            return false;
        });
        if (kept.length === record.sessions.length) continue;
        changed = true;
        if (kept.length) record.sessions = kept;
        else delete portfolio[name];
    }
    return changed;
}

// A session may be revised or renamed, but cannot simply disappear when
// replacing a shared file. Validate the original inputs, before filtering.
function assertPortfolioCoverage(sources, merged, history, copies) {
    var active = new Map(), archived = separationIndex(copies.values());
    for (var name of Object.keys(merged)) {
        var record = merged[name];
        for (var piece of record.sessions) {
            active.set(getSessionKey(piece), { name: name, id: piece.studentId || record.studentId, piece: piece });
        }
    }
    for (var source of sources) {
        var portfolio = normalizePortfolioShape(source);
        for (var name of Object.keys(portfolio)) {
            var key = getDeletedStudentKey(name);
            var deletion = history.deletedStudents[key];
            var removed = deletion && isStudentDeletedByTombstone(name, history, true) &&
                !renamedStudentTarget(name, renameSourceId(name, history), history);
            for (var piece of portfolio[name].sessions) {
                var id = piece.studentId || portfolio[name].studentId;
                var session = getSessionKey(piece);
                var target = active.get(session);
                var move = history.sessionMoves?.[JSON.stringify([name, session])];
                var moved = move && moveMatchesStudent(move, id, history.restoredStudents[key]);
                var included = target && (id ? id === target.id : target.name === name ||
                    (moved && target.name === move.to));
                var separate = separatedPiece(archived, name, id, piece, true);
                if (included && separate) throw portfolioOwnershipProblem('Separate writing for ' + name + ' cannot be published in a student portfolio.');
                // Some older folders carry an ID while their individual
                // essays do not. A move alone cannot prove photo ownership.
                if (included && moved && !piece.studentId) {
                    var photos = (target.piece.images || []).concat(target.piece.photos || []);
                    var missingPhoto = piece.images.concat(piece.photos || []).some(function(photo) {
                        if (!photo) return false;
                        return ['driveFileId','dataUrl','originalDataUrl'].some(function(key) {
                            return photo[key] && !photos.some(function(saved) { return saved?.[key] === photo[key]; });
                        });
                    });
                    if (missingPhoto) throw portfolioOwnershipProblem('An older photo for ' + name +
                        ' could not be verified after a rename. Drive was left unchanged. Check the original device and back up the photo before retrying.');
                }
                if (included || separate || (removed && (!id || !deletion.studentId || deletion.studentId === id))) continue;
                if (isStudentSessionDeleted(session, id, history, piece.updatedAt || piece.createdAt, piece.lamportClock, name)) continue;
                // An intermediate spelling can be deleted while the student
                // is still active under a later name.
                if (moved && ((isStudentDeletedByTombstone(move.to, history, true) &&
                    !renamedStudentTarget(name, id || move.studentId, history)) ||
                    isStudentSessionDeleted(session, id, history, piece.updatedAt || piece.createdAt, piece.lamportClock, move.to))) continue;
                throw portfolioOwnershipProblem('Writing for ' + name + ' is missing from the proposed upload. Drive was left unchanged. Sync again after reviewing the class.');
            }
        }
    }
}

function sameRecoveryVersion(name, a, b) {
    function version(piece) {
        var clean = normalizePortfolioShape({ [name]: { sessions: [piece] } })[name].sessions[0];
        delete clean.studentId;
        delete clean.normalizedAt;
        return stableStringify(clean);
    }
    return version(a) === version(b);
}

function driveRecoveryBatches() {
    var rows = [];
    for (var key of wftLocal.keys()) {
        if (!key.startsWith(WFT_RECOVERED_PREFIX)) continue;
        var raw = wftLocal.getItem(key), batch;
        try { batch = readRecoveryBatch(raw); } catch (e) { continue; }
        if (batch.driveFile) rows.push({ key: key, raw: raw, batch: batch });
    }
    return rows;
}

// Decisions apply to the exact reviewed version. An old action must not
// remain queued against changed work, or attach itself to a later namesake.
// An approval may have supplied an ID since the teacher queued separation.
// Honor the decision only for that exact enrollment and the same essays.
function queuedPeerSeparations(portfolio, fileId) {
    var matches = [];
    for (var saved of driveRecoveryBatches()) {
        var batch = saved.batch;
        if (!batch.keepSeparate || batch.archived || !batch.expectedId ||
            (batch.portfolioId && batch.portfolioId !== fileId)) continue;
        var record = Object.values(portfolio).find(function(row) { return row.studentId === batch.expectedId; });
        if (!record) continue;
        saved.work = batch.work.map(function(row) {
            return Object.assign({}, row, { sessions: row.sessions.filter(function(piece) {
                return sameLegacyPiece(record, piece, batch.expectedId);
            }) });
        }).filter(function(row) { return row.sessions.length; });
        if (saved.work.length) matches.push(saved);
    }
    return matches;
}

function reconcileRecoveryQueue(review, portfolioId) {
    var changed = false;
    for (var saved of driveRecoveryBatches()) {
        var batch = saved.batch;
        if (batch.archived || !batch.keepSeparate || (batch.portfolioId && batch.portfolioId !== portfolioId) ||
            review.activeFiles?.has(batch.driveFile)) continue;
        if (wftLocal.getItem(saved.key) !== saved.raw) continue;
        delete batch.keepSeparate;
        batch.superseded = true;
        wftLocal.setItem(saved.key, JSON.stringify(batch));
        changed = true;
    }
    if (changed) showRecoveredWork();
}

// Keep prior-ID sessions and unidentified siblings separate. Old clients
// could put both under one folder ID during a name reuse.
function retiredDriveWork(name, record) {
    var rows = new Map();
    for (var session of record.sessions) {
        var id = session.studentId || '';
        if (!rows.has(id)) rows.set(id, { name: name, studentId: id || undefined, sessions: [] });
        rows.get(id).sessions.push(session);
    }
    return Array.from(rows.values());
}

// An earlier cancellation can be revisited alongside new writing only for
// the exact reviewed pieces, the same enrollment and distinct session IDs.
async function reviewLegacyDriveWriting(review, cloud, history, local, fileId, downloaded) {
    var connection = captureWftArchiveConnection();
    async function driveVersions() {
        var lists = await Promise.all([WFT_DELETIONS_FILENAME, WFT_SETTINGS_FILENAME, WFT_PORTFOLIO_FILENAME]
            .map(function(file) { return findWftFilesByNamePromise(file, true); }));
        return JSON.stringify(lists.map(function(files) {
            return files.map(function(f) { return [f.id, f.modifiedTime, f.size]; }).sort();
        }));
    }
    var held = [];
    review.archives = [];
    review.activeFiles = new Set();
    var keys = ['wft_students', 'wft_settings', 'wft_deletions', 'wft_portfolio'];
    var prefix = wftStoragePrefix;
    var before = keys.map(function(key) { return wftLocal.getItem(key); });
    var versions = await driveVersions();
    function requireCurrent(name) {
        assertWftArchiveConnection(connection);
        if (wftWorkspaceLocked || !wftSessionCurrent() || prefix !== wftStoragePrefix ||
            keys.some(function(key, i) { return wftLocal.getItem(key) !== before[i]; })) throw studentIdentityConflict(name);
    }
    for (var queued of review.queued || []) {
        var batch = queued.batch;
        var enrollment = batch.enrollment || /^legacy-drive-(.+)$/.exec(batch.event)?.[1];
        var data = { format: 'wft-unassigned-v1', portfolioId: fileId, enrollment: enrollment, work: batch.work };
        if (await recoveryFilename(data) !== batch.driveFile || wftLocal.getItem(queued.key) !== queued.raw) {
            throw studentIdentityConflict();
        }
        data.work = queued.work;
        var file = await recoveryFilename(data);
        requireCurrent();
        review.activeFiles.add(batch.driveFile);
        review.archives.push({ filename: file, data: data, decision: queued });
    }
    for (var [name, sessions] of review) {
        requireCurrent(name);
        var key = getDeletedStudentKey(name);
        var marker = review.markers?.get(name) || history.restoredStudents[key];
        var id = wftStudentId(name) || marker.studentId || legacyStudentId(name, marker);
        var retired = review.retired?.has(name);
        var work = retired ? retiredDriveWork(name, { sessions: sessions }) : [{ name: name, sessions: sessions }];
        var archive = cloneWftJson({ format: 'wft-unassigned-v1', portfolioId: fileId, enrollment: marker.restoredAt, work: work });
        var filename = await recoveryFilename(archive);
        requireCurrent(name);
        var priorWork = [{ name: name, studentId: id, sessions: sessions }];
        var saved = recoveryForFile(filename, 'legacy-drive-' + marker.restoredAt, priorWork);
        if (!saved && retired && review.markers?.has(name)) {
            // A rename may replace the old enrollment timestamp. Only reuse
            // the same student's decision for the exact same untagged pieces.
            saved = driveRecoveryBatches().find(function(row) {
                var b = row.batch;
                return b.keepSeparate && b.expectedId === id && b.portfolioId === fileId &&
                    stableStringify(b.work) === stableStringify(archive.work);
            });
            if (saved) {
                archive.enrollment = saved.batch.enrollment;
                filename = await recoveryFilename(archive);
                requireCurrent(name);
            }
        }
        review.activeFiles.add(filename);
        if (!retired && saved && !saved.batch.driveFile) {
            // The old format put the proposed owner on the recovery row.
            // Keep that candidate local, outside the unassigned Drive file.
            saved.batch.expectedId = id;
            saved.batch.driveFile = filename;
            saved.batch.work = archive.work;
            saved.raw = JSON.stringify(saved.batch);
            wftLocal.setItem(saved.key, saved.raw);
            showRecoveredWork();
        }
        var matches = saved && (!saved.batch.driveFile || saved.batch.expectedId === id) &&
            stableStringify(saved.batch.work) === stableStringify(archive.work);
        var retry = matches && saved.batch.reason === 'canceled' && local[name]?.studentId === id &&
            sessions.every(function(piece) {
                return piece.id && !local[name].sessions.some(function(s) { return s.id === piece.id; });
            });
        var optedOut = matches && saved.batch.driveFile === filename && saved.batch.keepSeparate;
        if (optedOut || (retired && work.every(function(row) { return row.studentId; }))) {
            review.archives.push({ filename: filename, data: archive, decision: optedOut ? saved : null });
            if (!optedOut) keepRecoveryCopy('legacy-owner-' + marker.restoredAt, archive.work, null, 'unverified',
                { driveFile: filename, portfolioId: fileId, enrollment: archive.enrollment });
            excludeReviewedSessions(cloud, name, sessions);
            continue;
        }
        var canReview = !retired && students.includes(name) && (!Object.hasOwn(local, name) || retry) &&
            !marker.previousStudentId && !marker.studentId && !history.deletedStudents[key] &&
            !Object.values(history.deletedSessions).some(function(row) { return getDeletedStudentKey(row.studentName) === key; }) &&
            sessions.every(function(s) { return !s.createdAtInferred && Date.parse(s.createdAt) >= Date.parse(marker.restoredAt); });
        var confirmed = false, offered = false;
        if (canReview) {
            var text = sessions.map(function(s) { return getSessionOriginalText(s); });
            if (text.every(function(value) { return value && value.trim(); })) {
                requireCurrent(name);
                offered = true;
                confirmed = await wftConfirm('Drive has older writing without a student ID. Only restore it if you recognize every piece as work by ' +
                    name + '. If the name was reused or you are unsure, cancel to keep the writing separate.\n\n' +
                    text.join('\n\n'), { title: 'Check older writing for ' + name, confirmText: 'Restore for ' + name });
            }
        }
        requireCurrent(name);
        if (!confirmed) {
            // Never assign the unchecked pieces or publish a partial class over Drive.
            // An approved classmate can still be restored on this device.
            held.push({ name: name, work: archive.work, filename: filename, studentId: id, marker: marker,
                reason: offered ? 'canceled' : 'unverified' });
            excludeReviewedSessions(cloud, name, sessions);
            continue;
        }
        checkedStudentId(name, [id, portfolioStudentId(name, cloud[name])]);
        review.approved = true;
        cloud[name].studentId = id;
        sessions.forEach(function(s) { s.studentId = id; });
    }
    // A teacher may leave the dialog open while a peer publishes new work.
    // Recheck both the class file list and actual portfolio before any save.
    var latest = await downloadWftJsonFilePromise(fileId, true);
    if (versions !== await driveVersions() || stableStringify(latest) !== stableStringify(downloaded)) {
        throw portfolioSyncProblem('The Drive class changed during review. Sync again and check the newer writing.');
    }
    requireCurrent();
    for (var row of held) {
        keepRecoveryCopy('legacy-drive-' + row.marker.restoredAt, row.work, null, row.reason,
            { driveFile: row.filename, expectedId: row.studentId, portfolioId: fileId, enrollment: row.marker.restoredAt });
    }
    review.verify = async function() {
        if (versions !== await driveVersions() ||
            stableStringify(await downloadWftJsonFilePromise(fileId, true)) !== stableStringify(downloaded)) {
            throw portfolioSyncProblem('The Drive class changed during review. Sync again and check the newer writing.');
        }
        assertWftArchiveConnection(connection);
        if (!wftSessionCurrent() || wftWorkspaceLocked || prefix !== wftStoragePrefix ||
            wftLocal.getItem('wft_deletions') !== before[2] || wftLocal.getItem('wft_students') !== before[0]) {
            throw studentIdentityConflict();
        }
    };
    return held.map(function(row) { return row.name; });
}

function excludeReviewedSessions(cloud, name, sessions) {
    if (!Object.hasOwn(cloud, name)) return;
    // A folder may also contain verified work that isn't part of the review.
    var held = new Set(sessions);
    cloud[name].sessions = cloud[name].sessions.filter(function(session) { return !held.has(session); });
    if (!cloud[name].sessions.length) delete cloud[name];
}

function initialStudentDirectory(settings, roster, portfolio, history, entries) {
    entries = entries || studentDirectory(settings);
    entries.forEach(function(entry, name) {
        if (!roster.includes(name) && !Object.hasOwn(portfolio, name) && isStudentDeletedByTombstone(name, history, true)) entries.delete(name);
    });
    var active = new Set(roster.concat(Object.keys(portfolio).filter(isWftPortfolioStudentKey)));
    if (new Set(roster).size !== roster.length) throw studentIdentityConflict();
    active.forEach(function(name) {
        if (typeof name !== 'string' || !name.trim()) throw studentIdentityConflict();
        var restore = history.restoredStudents[getDeletedStudentKey(name)];
        var entry = entries.get(name) || {};
        var saved = Object.hasOwn(portfolio, name) && portfolio[name];
        // History can arrive before the roster transaction that moves this
        // portfolio. Leave the old directory intact and edits paused until then.
        if (saved && retiredStudentId(restore, entry.id) && renamedStudentTarget(name, entry.id, history)) {
            checkedStudentId(name, [entry.id, portfolioStudentId(name, saved)]);
            return;
        }
        if (priorLegacyOwner(name, restore, entry.id)) {
            var priorDraft = wftReadDraft(name).record;
            if (priorDraft && !priorDraft.deleted) throw studentIdentityConflict(name);
            // Derive the new enrollment without looking up the old alias.
            entry = { id: legacyStudentId(name, restore) };
        }
        if (restore && saved && !saved.studentId && saved.sessions.some(function(session) {
            return !session.studentId && uncertainLegacySession(name, session, history);
        })) throw studentIdentityConflict(name);
        if (restore && restore.previousStudentId && restore.studentId && restore.previousStudentId !== restore.studentId) {
            // An interrupted sync can commit recovery and history before the new roster.
            if (retiredStudentId(restore, entry.id) && !saved) {
                var draft = wftReadDraft(name).record;
                if (draft && !draft.deleted) throw studentIdentityConflict(name);
                entry = {};
            }
        }
        var id = checkedStudentId(name, [entry.id, portfolioStudentId(name, Object.hasOwn(portfolio, name) && portfolio[name]), restore && restore.studentId]);
        if (!id && settings.studentIdentityVersion === 2 && !isStudentDeletedByTombstone(name, history, true)) {
            // An older client can still add a name. Only bind a genuinely unseen label.
            if (settings.studentRecords.some(function(r) { return (r.legacyNameKeys || []).includes(name); })) throw studentIdentityConflict(name);
        }
        entry.id = id || legacyStudentId(name, restore);
        entries.set(name, entry);
    });
    return writeStudentDirectory(settings, entries);
}

function initializeStudentIdentity() {
    var migrating = false;
    if (wftIdentityFailure || wftWorkspaceLocked || wftSignInOnly || !wftSessionCurrent()) return;
    try {
        var keys = ['wft_settings', 'wft_students', 'wft_portfolio', WFT_DELETIONS_STORAGE_KEY];
        var before = keys.map(function(key) { return wftLocal.getItem(key); });
        var settings = readWftRequiredStorage('wft_settings');
        var roster = before[1] === null ? (settings.students || []).map(getWftStudentName) : readWftRequiredStorage('wft_students');
        roster.forEach(requireStudentName);
        var portfolio = before[2] === null ? {} : JSON.parse(before[2]);
        validateWftPortfolioShape(portfolio);
        var history = getDeletionsData();
        if (!roster.length && !Object.keys(portfolio).length && !settings.studentIdMap && !settings.studentRecords &&
            !Object.keys(history.deletedStudents).length && !Object.keys(history.restoredStudents).length) return;
        migrating = true;
        // A partial restore can leave only the settings copy of the class.
        // Never treat an explicitly empty roster as missing.
        var repairRoster = before[1] === null && roster.length > 0;
        if (repairRoster) {
            if (roster.some(function(name) { return !name || typeof name !== 'string'; })) throw studentIdentityConflict();
            roster = applyDeletionsToStudents(roster, history);
        }
        var separated = false;
        var previous = studentDirectory(settings);
        // Older releases allowed edits between the history and settings pulls.
        // A retry may already have removed the draft owner from the directory.
        var owners = new Set(previous.keys());
        for (var key of wftLocal.keys().concat(wftTab.keys())) {
            if (key.startsWith(WFT_WRITING_DRAFT_PREFIX)) owners.add(decodeURIComponent(key.slice(WFT_WRITING_DRAFT_PREFIX.length)));
        }
        owners.forEach(function(name) {
            var entry = previous.get(name);
            var key = getDeletedStudentKey(name);
            var marker = history.restoredStudents[key];
            var deleted = isStudentDeletedByTombstone(name, history, true);
            if (!deleted && !marker?.previousStudentId && !marker?.earlierStudentIds?.length &&
                !priorLegacyOwner(name, marker, entry?.id)) return;
            var draft = wftReadDraft(name);
            var journal = wftReadDraftJournal(name);
            if (journal && journal.generation !== (draft.record?.generation || '')) journal = null;
            if ((!draft.record || draft.record.deleted) && !journal) return;
            var id = draft.record?.studentId || journal?.studentId || entry?.id;
            if (deleted && history.deletedStudents[key].studentId && history.deletedStudents[key].studentId !== id) return;
            if (!deleted && !retiredStudentId(marker, id) && !priorLegacyOwner(name, marker, id)) return;
            // Startup may also find an earlier draft under this name. Save
            // it before changing its generation, just as for a roster pull.
            if (wftWritingDraft && wftWritingDraft.owner === name) throw studentIdentityConflict(name);
            var changedAt = deleted ? history.deletedStudents[key].deletedAt : marker.restoredAt;
            keepRecoveryCopy('legacy-owner-' + changedAt, [{
                name: name, studentId: id, sessions: [], draft: draft.record,
                journal: journal, studentRecord: entry?.id === id ? entry?.record : undefined
            }], null, 'unverified');
            if (wftReadDraft(name).raw !== draft.raw || !wftSessionCurrent()) throw studentIdentityConflict(name);
            wftLocal.setItem(wftWritingDraftKey(name), JSON.stringify({
                version: 1, deleted: true, generation: createWftId('draft-owner'),
                revision: createWftId('draft'), current: { text: '', genre: '__auto__', source: null }
            }));
        });
        Object.keys(portfolio).filter(isWftPortfolioStudentKey).forEach(function(name) {
            var key = getDeletedStudentKey(name);
            var marker = history.restoredStudents[key];
            var deleted = isStudentDeletedByTombstone(name, history, true);
            var id = (deleted || marker) && portfolioStudentId(name, portfolio[name]);
            // A name match cannot retire a different student's unlisted work.
            if (deleted && history.deletedStudents[key].studentId && history.deletedStudents[key].studentId !== id) return;
            if (renamedStudentTarget(name, id, history)) return;
            var retired = retiredStudentId(marker, id);
            if (deleted || retired) {
                var sessions = unaccountedStudentSessions(name, portfolio[name], history);
                if (!sessions.length && !retired) return;
                var changedAt = deleted ? history.deletedStudents[key].deletedAt : marker.restoredAt;
                if (sessions.length) keepRecoveryCopy('legacy-owner-' + changedAt, [{
                    name: name, studentId: id, sessions: sessions
                }], null, 'unverified');
                // Keep proven moves available for the normal rename merge.
                portfolio[name].sessions = portfolio[name].sessions.filter(function(row) { return !sessions.includes(row); });
                if (retired || !portfolio[name].sessions.length) delete portfolio[name];
                separated = true;
                return;
            }
            if (marker && separateLegacyPortfolio(name, marker, portfolio[name], previous.get(name))) {
                delete portfolio[name];
                separated = true;
            }
        });
        initialStudentDirectory(settings, roster, portfolio, history, previous);
        if (repairRoster) settings.students = roster;
        var next = JSON.stringify(settings);
        if (!repairRoster && !separated && next === before[0]) return;
        if (keys.some(function(key, i) { return wftLocal.getItem(key) !== before[i]; }) || !wftSessionCurrent()) throw studentIdentityConflict();
        // Only remove a superseded portfolio after verifying its recovery
        // copy. On interruption the new enrollment is derived again on retry.
        if (separated) {
            var remaining = JSON.stringify(portfolio);
            wftLocal.setItem('wft_portfolio', remaining);
            if (wftLocal.getItem('wft_portfolio') !== remaining) throw studentIdentityConflict();
        }
        if (next !== before[0]) wftLocal.setItem('wft_settings', next);
        if (wftLocal.getItem('wft_settings') !== next) throw studentIdentityConflict();
        if (repairRoster) {
            // If this second write fails, settings still contain the complete
            // directory and roster for an idempotent retry on reload.
            if (wftLocal.getItem('wft_students') !== null || !wftSessionCurrent()) throw studentIdentityConflict();
            wftLocal.setItem('wft_students', JSON.stringify(roster));
            loadStudents();
        }
        return true;
    } catch (e) {
        if (!migrating && !e.wftIdentity) return; // Existing damaged-storage recovery owns malformed JSON.
        wftIdentityFailure = e.wftIdentity ? e : new Error('Student IDs could not be saved. Download Emergency Backup, free browser storage and reload.');
        var notice = document.createElement('section');
        notice.id = 'studentIdentityWarning';
        notice.setAttribute('role','alert');
        var reason = document.createElement('p');
        reason.textContent = wftIdentityFailure.message;
        var backup = document.createElement('button');
        backup.type = 'button';
        backup.className = 'secondary-btn';
        backup.textContent = 'Download Emergency Backup';
        backup.addEventListener('click', function() { downloadWftEmergencyBackup(); });
        notice.append(reason, backup);
        document.body.prepend(notice);
        var editor = document.getElementById('studentWriting');
        editor.readOnly = true;
        editor.setAttribute('aria-describedby', 'identityReadOnlyReason');
        document.getElementById('identityReadOnly').hidden = false;
        document.getElementById('identityReadOnlyReason').textContent =
            'Writing is read-only. ' + wftIdentityFailure.message;
        document.getElementById('clearTextBtn').disabled = true;
        document.getElementById('imageUploadInput').closest('details').inert = true;
        document.getElementById('cameraFab').disabled = true;
        document.getElementById('analyzeBtn').inert = true;
        document.getElementById('backupBlockedWriting').onclick = function() { downloadWftEmergencyBackup(); };
        document.getElementById('copyBlockedWriting').onclick = async function() {
            var status = document.getElementById('blockedCopyStatus');
            if (!editor.value) { status.textContent = 'There is no writing to copy.'; return; }
            try {
                await navigator.clipboard.writeText(editor.value);
                status.textContent = 'Writing copied.';
            } catch (e) {
                editor.focus();
                editor.select();
                status.textContent = 'Writing selected. Use Copy on your device.';
            }
        };
    }
}

function stageStudentDirectory(change, settings, previous) {
    var entries = studentDirectory(previous);
    var history = change.deletions || getDeletionsData();
    var prior = change.priorRoster || readWftRequiredStorage('wft_students');
    var rename = change.draftRename;
    var current = new Set(change.students);
    if (change.portfolio) Object.keys(change.portfolio).filter(isWftPortfolioStudentKey).forEach(function(name) { current.add(name); });
    if (!change.portfolio) entries.forEach(function(_,name) { if (!prior.includes(name)) current.add(name); });
    var next = new Map();
    current.forEach(function(name) {
        var from = rename && name === rename[1] ? rename[0] : name;
        var record = entries.get(from) || {};
        if (!prior.includes(from) && change.students.includes(name) && record.id) {
            var stored = JSON.parse(wftLocal.getItem('wft_portfolio') || '{}');
            if (Object.hasOwn(stored, from)) throw studentIdentityConflict(from);
            record = {};
        }
        var id = checkedStudentId(name, [record.id, portfolioStudentId(name, change.portfolio && Object.hasOwn(change.portfolio,name) && change.portfolio[name])]);
        var marker = history.restoredStudents[getDeletedStudentKey(name)];
        if (!id) id = prior.includes(from) ? legacyStudentId(from, getDeletionsData().restoredStudents[getDeletedStudentKey(from)]) : newStudentId();
        if (marker && (from !== name || !prior.includes(name))) marker.studentId = id;
        if (marker && from !== name && getDeletedStudentKey(name) !== getDeletedStudentKey(from)) {
            var old = history.deletedStudents[getDeletedStudentKey(from)];
            if (old && old.studentName === from) old.studentId = checkedStudentId(from, [old.studentId, id]);
        }
        if (marker && from !== name && getDeletedStudentKey(name) === getDeletedStudentKey(from)) {
            var previousMarker = getDeletionsData().restoredStudents[getDeletedStudentKey(from)];
            if (previousMarker && previousMarker.studentId === id && previousMarker.previousStudentId) {
                marker.previousStudentId = previousMarker.previousStudentId;
                if (previousMarker.earlierStudentIds) marker.earlierStudentIds = previousMarker.earlierStudentIds;
            }
        }
        next.set(name, {id: id, record: record.record});
    });
    return writeStudentDirectory(settings, next);
}

function bindPortfolioStudents(portfolio, settings) {
    var seen = new Map();
    Object.keys(portfolio).filter(isWftPortfolioStudentKey).forEach(function(name) {
        var record = portfolio[name];
        var id = checkedStudentId(name, [wftStudentId(name, settings), portfolioStudentId(name, record)]);
        if (!id) return;
        if (seen.has(id) && seen.get(id) !== name) throw studentIdentityConflict(name);
        seen.set(id, name);
        record.studentId = id;
        record.sessions.forEach(function(session) { session.studentId = id; });
    });
    return portfolio;
}

// Resolve any students found only in a legacy portfolio before comparing and
// uploading the merged copy. Persist the registry after the local save succeeds.
function bindMergedPortfolio(portfolio) {
    var settings = readWftRequiredStorage('wft_settings');
    initialStudentDirectory(settings, [], portfolio, getDeletionsData());
    return bindPortfolioStudents(portfolio, settings);
}

// A pre-ID tab can publish the new history and echo the obsolete directory.
// On a pull, repair only those stale bindings, never upload unrelated local changes.
function repairLegacyDriveDirectory(cloud, merged) {
    if (!cloud || !cloud.studentIdMap) return;
    var history = getDeletionsData(), changes = [];
    Object.entries(cloud.studentIdMap).forEach(function(pair) {
        var name = pair[0], marker = history.restoredStudents[getDeletedStudentKey(name)];
        if (priorLegacyOwner(name, marker, pair[1]) && wftStudentId(name, merged) === legacyStudentId(name, marker)) {
            changes.push(name);
        }
    });
    if (!changes.length) return;
    var copy = cloneWftJson(cloud);
    delete copy.apiKey;
    var directory = studentDirectory(copy);
    changes.forEach(function(name) { directory.set(name, { id: wftStudentId(name, merged) }); });
    return writeStudentDirectory(copy, directory);
}

function mergeStudentDirectories(merged, local, cloud) {
    var left = studentDirectory(local), right = studentDirectory(cloud);
    if (!left.size && !right.size && !local.studentIdentityVersion && !cloud.studentIdentityVersion) return;
    var history = getDeletionsData();
    var result = new Map();
    var names = new Set((merged.students || []).map(getWftStudentName));
    var labels = new Set(Array.from(names, function(n) { return n.toLowerCase(); }));
    // Retain portfolio-only students. Never revive a deleted name or a V1 alias.
    [left, right].forEach(function(directory) {
        directory.forEach(function(_, name) {
            if (!labels.has(name.toLowerCase()) && !isStudentDeletedByTombstone(name, history, true)) names.add(name);
        });
    });
    function lookup(directory, name) {
        if (directory.has(name)) return directory.get(name);
        for (var pair of directory) if (pair[0].toLowerCase() === name.toLowerCase()) return pair[1];
        return {};
    }
    names.forEach(function(name) {
        if (isStudentDeletedByTombstone(name, history, true)) return;
        var a = lookup(left, name), b = lookup(right, name);
        var restore = history.restoredStudents[getDeletedStudentKey(name)];
        var current = restore && restore.studentId;
        if (priorLegacyOwner(name, restore, a.id) || priorLegacyOwner(name, restore, b.id)) {
            current = legacyStudentId(name, restore);
            if (priorLegacyOwner(name, restore, a.id)) a = {};
            if (priorLegacyOwner(name, restore, b.id)) b = {};
        }
        if (retiredStudentId(restore, a.id)) a = {};
        if (retiredStudentId(restore, b.id)) b = {};
        var id = checkedStudentId(name, [a.id, b.id, current]);
        // A legacy Drive roster may arrive before its portfolio supplies an ID.
        if (id) result.set(name, {id: id, record: a.record || b.record});
    });
    writeStudentDirectory(merged, result);
}

// Match labels only after checking the ID. Follow an address change only
// when the registry and the synced roster history both support it.
function alignStudentPortfolios(local, cloud) {
    var settings = getRawSettings();
    var names = new Map(), history = getDeletionsData();
    if (settings.studentIdentityVersion === 2) {
        studentDirectory(settings).forEach(function(entry, name) { names.set(entry.id, name); });
    }
    [local, cloud].forEach(function(data) {
        Object.keys(data).forEach(function(name) {
            var id = portfolioStudentId(name, data[name]);
            if (!id) return;
            var canonical = names.get(id);
            if (canonical && canonical !== name) {
                var marker = history.deletedStudents[getDeletedStudentKey(name)];
                if (Object.hasOwn(data, canonical) || (canonical.toLowerCase() !== name.toLowerCase() &&
                    (!marker || marker.studentId !== id))) throw studentIdentityConflict(name);
                data[canonical] = data[name];
                delete data[name];
            } else names.set(id, name);
        });
    });
}
