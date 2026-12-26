// One release namespace for accounts, sessions, drafts, caches and portfolio generations.
var WFT_STORAGE_ROOT = 'wft:v2:';
// The first class keeps its existing keys. Each additional Google account gets
// a separate namespace. Freeze the selection for this document so pending
// callbacks and pagehide saves can never target a newly selected class.
var WFT_WORKSPACE_KEY = WFT_STORAGE_ROOT + 'wft:workspace';
var WFT_PRIMARY_OWNER = WFT_STORAGE_ROOT + 'wft:primary-owner';
var wftWorkspace = (function() {
    try { return JSON.parse(sessionStorage.getItem(WFT_WORKSPACE_KEY)) || {}; }
    catch (e) { return {}; }
})();
var wftWorkspaceId = wftWorkspace.id || '';
function wftWorkspacePrefix(id) {
    return WFT_STORAGE_ROOT + (id ? 'wft:account:' + encodeURIComponent(id) + ':' : WFT_STORAGE_ROOT ? 'local:' : '');
}
var wftStoragePrefix = wftWorkspacePrefix(wftWorkspaceId);
var DRIVE_TOKEN_SESSION_KEY = "wft_drive_token_session_gmail_v1";

// A session belongs to the sign-out generation in which it was issued.
// Keep this outside class data, including on a sign-in-only page.
var WFT_SIGNOUT_PREFIX = WFT_STORAGE_ROOT + 'wft:signout:';
function wftSignOutKey(id) { return WFT_SIGNOUT_PREFIX + encodeURIComponent(id); }
function wftGeneration(id) { return localStorage.getItem(wftSignOutKey(id)) || ''; }
var wftSessionGeneration = '';
function wftSessionCurrent() {
    try { return wftGeneration(wftWorkspaceId) === wftSessionGeneration; }
    catch (e) { return false; }
}

// Check the owner before any roster, draft or IndexedDB initialization.
// A signed-out page must never default to the original teacher's keys.
var WFT_UNKNOWN_OWNER = {};
function wftDamagedReceipt(prefix) {
    var raw = localStorage.getItem(prefix + 'wft_portfolio_upload');
    if (raw === null) return false;
    try {
        var value = JSON.parse(raw);
        return !value || typeof value !== 'object' || Array.isArray(value) ||
            (value.account !== undefined && typeof value.account !== 'string') ||
            (!value.account && (typeof value.revision !== 'string' || !value.revision));
    } catch (e) { return true; }
}

function wftRetainedOwner() {
    var owner = wftWorkspaceId || localStorage.getItem(WFT_PRIMARY_OWNER);
    if (owner) return owner;
    if (WFT_STORAGE_ROOT) {
        const mark=JSON.parse(localStorage.getItem(wftWorkspacePrefix('')+'wft:reports:receipt') || 'null');
        return mark?.owner || '';
    }
    if (wftDamagedReceipt('')) return WFT_UNKNOWN_OWNER;
    var receipt = JSON.parse(localStorage.getItem('wft_portfolio_upload') || 'null');
    return receipt && receipt.account || '';
}

var wftWorkspaceLocked = true;
var wftSignInOnly = (function() {
    try {
        wftSessionGeneration = wftGeneration(wftWorkspaceId);
        wftWorkspaceLocked = !!wftRetainedOwner();
        if (!wftWorkspaceLocked) return false;
        var session = wftWorkspace.resume || JSON.parse(sessionStorage.getItem(wftStoragePrefix + DRIVE_TOKEN_SESSION_KEY) || 'null');
        return !(session && wftSessionGeneration && session.generation === wftSessionGeneration && (session.token || session.accessToken) && (session.expiresAt || session.tokenExpiresAt) > Date.now());
    } catch (e) { return true; }
})();
if (wftSignInOnly) wftStoragePrefix = WFT_STORAGE_ROOT + 'wft:locked:';

function setWftWorkspaceLocked(locked) {
    var unlocking = wftWorkspaceLocked && !locked;
    wftWorkspaceLocked = locked;
    if (unlocking && typeof initializeStudentIdentity === 'function') {
        initializeStudentIdentity();
        if (typeof wftWritingDraft !== 'undefined' && wftWritingDraft && !wftWritingDraft.studentId && wftWritingDraft.owner) {
            wftWritingDraft.studentId = wftStudentId(wftWritingDraft.owner);
        }
    }
    if (typeof showRecoveredWork === 'function') showRecoveredWork();
    document.body.classList.toggle('workspace-locked', locked);
    var gate = document.getElementById('workspaceGate');
    if (!gate) return;
    gate.hidden = !locked;
    if (!locked && typeof autoResizeStudentWriting === 'function') requestAnimationFrame(autoResizeStudentWriting);
    document.getElementById('workspaceRetry').hidden = true;
    document.getElementById('workspaceSignOut').hidden = true;
    document.getElementById('workspaceSignOut').textContent = 'Sign out on this device';
    document.getElementById('workspaceSignIn').hidden = false;
    var localClass = document.getElementById('returnToLocalClass');
    try { localClass.hidden = !wftWorkspaceId || !!localStorage.getItem(WFT_PRIMARY_OWNER); }
    catch (e) { localClass.hidden = true; }
    if (locked) {
        try {
            document.getElementById('workspaceRecovery').hidden = !wftDamagedReceipt(wftWorkspacePrefix(wftWorkspaceId));
        } catch (e) { /* Storage is unavailable. */ }
        // A different tab can claim this class while a roster dialog is open.
        // Dismiss dialogs from the old view, including nested confirmations.
        while (wftDialogStack.length) {
            var entry = wftDialogStack[wftDialogStack.length - 1];
            if (entry.onDismiss) entry.onDismiss();
            if (entry === wftDialogStack[wftDialogStack.length - 1]) break;
        }
        gate.inert = false;
        document.getElementById('workspaceSignIn').focus();
    }
}
setWftWorkspaceLocked(wftWorkspaceLocked);
window.addEventListener('storage', function(event) {
    // Another tab may have connected a previously unclaimed local class.
    if (!wftWorkspaceId && event.key === WFT_PRIMARY_OWNER && event.newValue &&
        (!window.googleUser || googleUser.id !== event.newValue)) setWftWorkspaceLocked(true);
});

function wftScopedStorage(area) {
    function writable(key) {
        if (area==='localStorage' && typeof portfolioManaged==='function' && portfolioManaged(key) &&
            (localStorage.getItem(portfolioKey('receipt')) || localStorage.getItem(portfolioKey('expected')))) {
            throw Error('Class storage changed. Reopen before saving.');
        }
    }
    function keys() {
        return Object.keys(window[area]).filter(function(key) {
            return wftStoragePrefix ? key.startsWith(wftStoragePrefix) : !key.startsWith('wft:');
        }).map(function(key) { return key.slice(wftStoragePrefix.length); });
    }
    return {
        keys: keys,
        getItem: function(key) { return window[area].getItem(wftStoragePrefix + key); },
        setItem: function(key, value) { writable(key); window[area].setItem(wftStoragePrefix + key, value); },
        removeItem: function(key) { writable(key); window[area].removeItem(wftStoragePrefix + key); }
    };
}
var wftLocal = wftScopedStorage('localStorage');
var wftTab = wftScopedStorage('sessionStorage');

// PATCH 0 — STORAGE METADATA, SAFE MODE & EMERGENCY BACKUP
// ═══════════════════════════════════════════════════════════════════════════

var WFT_STORAGE_META_KEY = "wft_storage_meta";

// ── Short ID generator ──
function _wftGenShortId(len) {
    var chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    var result = "";
    for (var i = 0; i < len; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}
function generateWftShortId(len) { return _wftGenShortId(len || 8); }

// ── Storage metadata helpers ──
function _wftDefaultStorageMeta() {
    return {
        schemaVersion: WFT_STORAGE_SCHEMA_VERSION,
        activePortfolioFormat: "legacy-name-keyed",
        migrationStartedAt: "",
        migrationCompletedAt: "",
        lastSuccessfulPatch: "",
        deviceId: "",
        safeMode: false,
        safeModeReason: "",
        patchHistory: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };
}

function getWftStorageMeta() {
    try {
        var raw = wftLocal.getItem(WFT_STORAGE_META_KEY);
        if (!raw) { return _wftDefaultStorageMeta(); }
        var meta = JSON.parse(raw);
        // Merge defaults for any missing keys
        var defaults = _wftDefaultStorageMeta();
        var keys = Object.keys(defaults);
        for (var mi = 0; mi < keys.length; mi++) {
            var mk = keys[mi];
            if (!(mk in meta)) { meta[mk] = defaults[mk]; }
        }
        meta.schemaVersion = WFT_STORAGE_SCHEMA_VERSION;
        return meta;
    } catch (e) {
        wftDebugWarn("[StorageMeta] Read failed:", e);
        return _wftDefaultStorageMeta();
    }
}

function setWftStorageMeta(meta) {
    try {
        meta.updatedAt = new Date().toISOString();
        meta.schemaVersion = WFT_STORAGE_SCHEMA_VERSION;
        wftLocal.setItem(WFT_STORAGE_META_KEY, JSON.stringify(meta));
        return true;
    } catch (e) {
        wftDebugWarn("[StorageMeta] Write failed:", e);
        return false;
    }
}

function updateWftStorageMeta(patchName, status) {
    var meta = getWftStorageMeta();
    meta.lastSuccessfulPatch = patchName;
    if (!meta.patchHistory) { meta.patchHistory = []; }
    meta.patchHistory.push({
        patch: patchName,
        status: status,
        timestamp: new Date().toISOString()
    });
    setWftStorageMeta(meta);
}

function getWftDeviceId() {
    var meta = getWftStorageMeta();
    if (!meta.deviceId) {
        meta.deviceId = "dev_" + _wftGenShortId(10);
        setWftStorageMeta(meta);
    }
    return meta.deviceId;
}

// ── Lamport clock helpers ──
// Persistent per-device counter used to order deletes and edits across devices.
function getDeviceLamport() {
    var meta = getWftStorageMeta();
    if (typeof meta.deviceLamport !== "number" || isNaN(meta.deviceLamport)) {
        meta.deviceLamport = 0;
        setWftStorageMeta(meta);
    }
    return meta.deviceLamport;
}

function incrementDeviceLamport() {
    var meta = getWftStorageMeta();
    var current = (typeof meta.deviceLamport === "number" && !isNaN(meta.deviceLamport)) ? meta.deviceLamport : 0;
    meta.deviceLamport = current + 1;
    setWftStorageMeta(meta);
    return meta.deviceLamport;
}

// ── Safe Mode ──
function enterWftStorageSafeMode(reason) {
    var meta = readWftRequiredStorage(WFT_STORAGE_META_KEY);
    meta.safeMode = true;
    meta.safeModeReason = reason || "manual";
    if (!setWftStorageMeta(meta)) return false;
    wftDebugWarn("[SafeMode] ENTERED — reason:", reason);
    // If a UI notification function exists, show a banner
    if (typeof setDriveSyncStatus === "function") {
        setDriveSyncStatus("warning", "Safe mode active — " + (reason || "manual override"));
    }
    return true;
}

function exitWftStorageSafeMode() {
    var meta = readWftRequiredStorage(WFT_STORAGE_META_KEY);
    meta.safeMode = false;
    meta.safeModeReason = "";
    if (!setWftStorageMeta(meta)) return false;
    wftDebugLog("[SafeMode] EXITED");
    return true;
}

function toggleWftSafeMode() {
    try {
        var changed = isWftStorageSafeMode() ? exitWftStorageSafeMode() : enterWftStorageSafeMode("manual-toggle");
        if (!changed) throw new Error("Browser storage write failed.");
    } catch (e) {
        alert("Safe mode could not be changed. Check browser storage and retry. " + e.message);
    }
    refreshStorageHealthUI();
}

function isWftStorageSafeMode() {
    return getWftStorageMeta().safeMode === true;
}

// ── Emergency Backup ──
var wftStudentChangeRecovery = null;

function readWftStudentChangeStorage(key) {
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery && Object.prototype.hasOwnProperty.call(wftStudentChangeRecovery, key)) {
        return wftStudentChangeRecovery[key];
    }
    return wftLocal.getItem(key);
}

function readWftRequiredStorage(key) {
    var raw = readWftStudentChangeStorage(key);
    var data = raw === null ? (key === 'wft_students' ? [] : {}) : JSON.parse(raw);
    validateWftRequiredStorage(key, data);
    return data;
}

function validateWftRequiredStorage(key, data) {
    var object = data && typeof data === 'object' && !Array.isArray(data);
    var valid = key === 'wft_students' ? Array.isArray(data) : object;
    if (valid && key === WFT_DELETIONS_STORAGE_KEY) {
        ['deletedStudents', 'restoredStudents', 'deletedSessions', 'sessionMoves'].forEach(function(field) {
            if (!Object.prototype.hasOwnProperty.call(data, field)) return;
            var map = data[field];
            if (!map || typeof map !== 'object' || Array.isArray(map)) { valid = false; return; }
            Object.keys(map).forEach(function(id) {
                if (!map[id] || typeof map[id] !== 'object' || Array.isArray(map[id])) valid = false;
            });
        });
        ['records', 'deletionLog'].forEach(function(field) {
            if (Object.prototype.hasOwnProperty.call(data, field) && !Array.isArray(data[field])) valid = false;
        });
    }
    var checkSettings = valid && key === 'wft_settings';
    if (checkSettings && Object.prototype.hasOwnProperty.call(data, 'students') && !Array.isArray(data.students)) valid = false;
    if (!valid) throw new Error('Saved ' + key + ' data could not be read. Download Emergency Backup and repair the saved data before retrying.');
}

function preflightWftRequiredStorage() {
    if (typeof wftIdentityFailure !== 'undefined' && wftIdentityFailure) throw wftIdentityFailure;
    if (wftApiKeyStorageRecovery && wftApiKeyStorageRecovery.some(function(entry) { return entry.key === 'wft_settings'; })) throw getWftApiKeyStorageError();
    readWftRequiredStorage('wft_settings');
    readWftRequiredStorage('wft_students');
    normalizeDeletionsData(readWftRequiredStorage(WFT_DELETIONS_STORAGE_KEY));
}

function getWftStudentChangeRecoveryError() {
    var error = new Error('The changes could not be saved, and browser storage could not restore all of the original data. The original data is available in this tab. Download Emergency Backup and keep this tab open, then retry when browser storage is working. Cloud sync is paused.');
    error.wftStudentChangeRecovery = true;
    return error;
}

function restoreWftStudentChangeStorage(previous) {
    // A retry is safe only while storage still contains the interrupted write.
    // Never serialize the guard into an emergency backup.
    var observed = previous._afterFailure;
    if (observed) {
        try {
            if (Object.keys(previous).some(function(key) {
                return !observed.has(key) || observed.get(key) !== wftLocal.getItem(key);
            })) return false;
        } catch (error) { return false; }
    }
    var restored = true;
    Object.keys(previous).reverse().forEach(function(key) {
        try {
            if (wftLocal.getItem(key) === previous[key]) return;
            if (previous[key] === null) wftLocal.removeItem(key);
            else wftLocal.setItem(key, previous[key]);
        } catch (e) {
            restored = false;
            wftDebugError('Student change could not restore ' + key + ':', e);
        }
    });
    if (!restored) {
        var snapshot = new Map();
        Object.keys(previous).forEach(function(key) {
            try { snapshot.set(key, wftLocal.getItem(key)); } catch (error) { /* Block unsafe retries. */ }
        });
        Object.defineProperty(previous, '_afterFailure', { value: snapshot, configurable: true });
    }
    return restored;
}

function parseWftBackupValue(raw) {
    try { return JSON.parse(raw); }
    catch (e) { return raw; }
}

function parseWftBackupKey(bk, raw) {
    if (bk !== 'wft_settings') return parseWftBackupValue(raw);
    var value = JSON.parse(raw);
    // Raw or invalid settings cannot be safely exported with credentials removed.
    validateWftRequiredStorage(bk, value);
    delete value.apiKey;
    return value;
}

function buildWftEmergencyBackupObject() {
    var backup = {
        timestamp: new Date().toISOString(),
        appVersion: "v9",
        schemaVersion: WFT_STORAGE_SCHEMA_VERSION,
        featureFlags: {
            WFT_PROACTIVE_STRIP_V1: WFT_PROACTIVE_STRIP_V1,
            WFT_IMAGE_COMPRESSION_V1: WFT_IMAGE_COMPRESSION_V1,
            WFT_ASYNC_PORTFOLIO_ACCESS_V1: WFT_ASYNC_PORTFOLIO_ACCESS_V1,
            WFT_INDEXEDDB_CACHE_V1: WFT_INDEXEDDB_CACHE_V1,
            WFT_PORTFOLIO_INDEX_V1: WFT_PORTFOLIO_INDEX_V1,
            WFT_STUDENT_ID_MAP_V1: WFT_STUDENT_ID_MAP_V1,
            WFT_SPLIT_STUDENT_FILES_V1: WFT_SPLIT_STUDENT_FILES_V1,
            WFT_LAZY_PORTFOLIO_LOAD_V1: WFT_LAZY_PORTFOLIO_LOAD_V1,
            WFT_STORAGE_HEALTH_UI_V1: WFT_STORAGE_HEALTH_UI_V1,
            WFT_SYNC_ENGINE_V2: WFT_SYNC_ENGINE_V2,
            WFT_GIS_AUTH_V2: WFT_GIS_AUTH_V2,
            WFT_LAMPORT_V1: WFT_LAMPORT_V1,
            WFT_BROADCAST_CHANNEL_V1: WFT_BROADCAST_CHANNEL_V1
        },
        contents: {}
    };

    var keysToBackup = [
        "wft_settings", "wft_students", "wft_portfolio", "wft_portfolio_upload",
        "wft_deletions", "wft_storage_meta", "wft_selectedStudent",
        "wft_drive_folder_id", "wft_drive_settings_file_id",
        "wft_drive_portfolio_file_id", "wft_drive_deletions_file_id",
        "wft_google_user", "wft_google_connected", "wft_pending_portfolio_sync_v1",
        "wft_oauth_textarea_draft_v1"
    ];
    if (typeof WFT_WRITING_DRAFT_PREFIX === 'string') {
        try {
            for (var draftKey of wftLocal.keys()) {
                if (draftKey.startsWith(WFT_WRITING_DRAFT_PREFIX) || (typeof WFT_RECOVERED_PREFIX === 'string' && draftKey.startsWith(WFT_RECOVERED_PREFIX))) keysToBackup.push(draftKey);
            }
            backup.tabWritingDrafts = {};
            for (var tabDraftKey of wftTab.keys()) {
                if (tabDraftKey.indexOf(WFT_WRITING_DRAFT_PREFIX) === 0) backup.tabWritingDrafts[tabDraftKey] = parseWftBackupValue(wftTab.getItem(tabDraftKey));
            }
            if (typeof wftDraftSnapshot === 'function' && wftWritingDraft) backup.currentWritingDraft = {
                owner: wftWritingDraft.owner, current: wftDraftSnapshot(),
                photos: typeof selectedImages !== 'undefined' ? cloneWftJson(selectedImages) : []
            };
        } catch (e) { backup.draftReadError = true; }
    }

    for (var bi = 0; bi < keysToBackup.length; bi++) {
        var bk = keysToBackup[bi];
        try {
            var raw = readWftStudentChangeStorage(bk);
            if (raw === null) continue;
            backup.contents[bk] = parseWftBackupKey(bk, raw);
        } catch (e) {
            backup.contents[bk] = null;
            backup.readErrors = backup.readErrors || [];
            backup.readErrors.push(bk);
        }
    }

    // The quota fallback may have removed photos from the persisted pending record.
    if (typeof pendingPortfolioSync !== 'undefined' && pendingPortfolioSync) backup.pendingPortfolioSync = cloneWftJson(pendingPortfolioSync);

    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) {
        backup.studentChangeRecovery = Object.assign({}, wftStudentChangeRecovery);
        if (Object.prototype.hasOwnProperty.call(wftStudentChangeRecovery, 'wft_settings')) {
            var recoveredSettings = backup.contents.wft_settings;
            backup.studentChangeRecovery.wft_settings = recoveredSettings == null ? null : JSON.stringify(recoveredSettings);
        }
    }

    // Add student/session counts from portfolio
    try {
        var pf = getPortfolioData();
        var names = Object.keys(pf).filter(isWftPortfolioStudentKey);
        backup.studentNames = names;
        backup.sessionCount = 0;
        for (var sn = 0; sn < names.length; sn++) {
            var sd = pf[names[sn]];
            if (sd && sd.sessions) { backup.sessionCount += sd.sessions.length; }
        }
    } catch (e) {
        backup.studentNames = [];
        backup.sessionCount = 0;
    }

    return backup;
}

function downloadWftEmergencyBackup(backup) {
    if (typeof wftReports !== 'undefined' && wftReports) return downloadPortfolioRecovery();
    var url, a;
    try {
        backup = backup || buildWftEmergencyBackupObject();
        var json = JSON.stringify(backup, null, 2);
        var blob = new Blob([json], { type: "application/json" });
        url = URL.createObjectURL(blob);
        a = document.createElement("a");
        a.href = url;
        var ts = backup.timestamp.replace(/[:.]/g, "-");
        a.download = "wft-emergency-backup-" + ts + ".json";
        if (wftWorkspaceLocked || !wftSessionCurrent()) throw new Error('Sign in to download this class.');
        document.body.appendChild(a);
        a.click();
        alert("Backup download started. Keep this tab open until you verify the file." + (backup.draftReadError
            ? " Backup is incomplete. Some drafts or other records could not be read. Keep this tab open, copy your writing and retry before clearing storage."
            : backup.readErrors ? " Backup is incomplete: some local data could not be read. Verify the file and retry when browser storage is working." : ""));
        return a.download;
    } catch (e) {
        wftDebugError("[EmergencyBackup] Download failed:", e);
        alert("Emergency backup download failed. Keep this tab open and retry. " + e.message);
        return false;
    } finally {
        if (a && a.parentNode) a.parentNode.removeChild(a);
        if (url) URL.revokeObjectURL(url);
    }
}

function saveWftPreMigrationBackupToDrive(callback) {
    var backup, completed = false;
    function finish(err, result) {
        if (completed) return;
        completed = true;
        if (callback) callback(err, result);
    }
    function fallback(err) {
        if (completed) return;
        if (err && typeof setDriveSyncStatus === "function") setDriveSyncStatus("error", "Drive backup failed; local download attempted.");
        var downloaded = downloadWftEmergencyBackup(backup);
        finish(downloaded ? err : new Error("Emergency backup download failed. Keep this tab open and retry."), downloaded ? (err ? "fallback-local" : "local-only") : null);
    }
    try {
        backup = buildWftEmergencyBackupObject();
        var json = JSON.stringify(backup, null, 2);
        var filename = "wft-pre-migration-" + backup.timestamp.replace(/[:.]/g, "-") + ".json";
        if (typeof isWftTokenValid !== "function" || !isWftTokenValid() || typeof saveFileToDrive !== "function") { fallback(null); return; }
        saveFileToDrive(filename, json, "application/json", function(err, fileId) {
            if (completed) return;
            if (!err && (typeof fileId !== "string" || !fileId.trim())) err = new Error("Drive did not acknowledge the backup file.");
            if (err) {
                wftDebugError("[EmergencyBackup] Drive upload failed:", err);
                fallback(err);
            } else {
                wftDebugLog("[EmergencyBackup] Saved to Drive:", filename, fileId);
                alert("Backup saved to Google Drive." + (backup.readErrors ? " Backup is incomplete: some local data could not be read. Keep this tab open, verify the file and retry when browser storage is working." : ""));
                finish(null, fileId);
            }
        });
    } catch (e) {
        wftDebugError("[EmergencyBackup] Drive backup failed:", e);
        fallback(e);
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 0
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
