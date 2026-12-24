// Names are compatibility indexes for older Drive files. Only a roster
// transaction may change which immutable ID a name addresses.
var wftIdentityFailure = null;

function rosterOwnerStamp(name) {
    try {
        if (wftIdentityFailure) return null;
        return JSON.stringify([wftStudentId(name, readWftRequiredStorage('wft_settings')), writingOwnerGeneration(name)]);
    } catch (e) { return null; }
}

function studentIdentityConflict(name) {
    var error = new Error('Student ID conflict' + (name ? ' for ' + name : '') +
        '. No records were combined. Download Emergency Backup and review the class before retrying.');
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

function portfolioStudentId(name, record) {
    if (!record) return '';
    return checkedStudentId(name, [record.studentId].concat(record.sessions.map(function(s) { return s.studentId; })));
}

function studentDirectory(settings) {
    var map = settings.studentIdMap || {};
    var records = settings.studentRecords || [];
    if (settings.studentIdentityVersion != null && settings.studentIdentityVersion !== 2 ||
        typeof map !== 'object' || Array.isArray(map) || !Array.isArray(records)) throw studentIdentityConflict();
    var names = new Map(), ids = new Map();
    records.forEach(function(record) {
        var name = record && record.displayName;
        if (!name || typeof name !== 'string' || names.has(name)) throw studentIdentityConflict(name);
        var id = checkedStudentId(name, [record.studentId, Object.hasOwn(map,name) && map[name] || '']);
        if (id && ids.has(id)) throw studentIdentityConflict(name);
        if (settings.studentIdentityVersion === 2 && (!id || !Object.hasOwn(map,name) || map[name] !== id || record.studentId !== id)) throw studentIdentityConflict(name);
        if (id) ids.set(id, name);
        names.set(name, {id: id, record: record});
    });
    Object.keys(map).forEach(function(name) {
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

function initialStudentDirectory(settings, roster, portfolio, history) {
    var entries = studentDirectory(settings);
    entries.forEach(function(entry, name) {
        if (!roster.includes(name) && !Object.hasOwn(portfolio, name) && isStudentDeletedByTombstone(name, history, true)) entries.delete(name);
    });
    var active = new Set(roster.concat(Object.keys(portfolio).filter(isWftPortfolioStudentKey)));
    if (new Set(roster).size !== roster.length) throw studentIdentityConflict();
    active.forEach(function(name) {
        if (typeof name !== 'string' || !name.trim()) throw studentIdentityConflict();
        var restore = history.restoredStudents[getDeletedStudentKey(name)];
        var entry = entries.get(name) || {};
        if (restore && restore.previousStudentId && restore.studentId && restore.previousStudentId !== restore.studentId) {
            var saved = Object.hasOwn(portfolio, name) && portfolio[name];
            if (saved && !saved.studentId && saved.sessions.some(function(session) { return !session.studentId; })) throw studentIdentityConflict(name);
            // An interrupted sync can commit recovery and history before the new roster.
            if (entry.id === restore.previousStudentId && !saved) {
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
        var portfolio = before[2] === null ? {} : JSON.parse(before[2]);
        validateWftPortfolioShape(portfolio);
        if (!roster.length && !Object.keys(portfolio).length && !settings.studentIdMap && !settings.studentRecords) return;
        var history = getDeletionsData();
        migrating = true;
        initialStudentDirectory(settings, roster, portfolio, history);
        var next = JSON.stringify(settings);
        if (next === before[0]) return;
        if (keys.some(function(key, i) { return wftLocal.getItem(key) !== before[i]; }) || !wftSessionCurrent()) throw studentIdentityConflict();
        // A single additive write. The original portfolio, pending report, drafts
        // and photos stay byte-for-byte intact until a normal save.
        wftLocal.setItem('wft_settings', next);
        if (wftLocal.getItem('wft_settings') !== next) throw studentIdentityConflict();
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
        if (current && restore.previousStudentId) {
            if (a.id === restore.previousStudentId) a = {};
            if (b.id === restore.previousStudentId) b = {};
        }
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
