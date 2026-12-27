/* =============================================================================
   WRITING FEEDBACK TOOL — ARCHITECTURE OVERVIEW
   =============================================================================

   This is a single-page, client-side web application hosted on GitHub Pages.
   There is NO backend server. All processing happens in the browser, with
   external calls only to:
     1. OpenAI and OpenRouter APIs (AI text analysis and OCR)
     2. Google Drive API (cloud sync of settings and portfolio data)
     3. Google OAuth2 (user authentication)

   ┌─────────────────────────────────────────────────────────────────────────┐
   │                        APPLICATION LAYERS                                │
   ├─────────────────────────────────────────────────────────────────────────┤
   │                                                                         │
   │  ┌─────────────────────────────────────────────────────────────┐       │
   │  │                    PRESENTATION LAYER                        │       │
   │  │                                                             │       │
   │  │  • HTML structure (single file, inline)                     │       │
   │  │  • CSS styles (inline <style> block)                        │       │
   │  │  • DOM manipulation functions (render*, update*, show*)     │       │
   │  │  • Event handlers (click, input, drag/drop, visibility)     │       │
   │  │  • Print/export document generation                         │       │
   │  └─────────────────────────────────────────────────────────────┘       │
   │                              │                                          │
   │                              ▼                                          │
   │  ┌─────────────────────────────────────────────────────────────┐       │
   │  │                    APPLICATION LOGIC                         │       │
   │  │                                                             │       │
   │  │  • Analysis pipeline (buildStep1Prompt → callOpenRouter     │       │
   │  │    → parseStep1 → buildStep2Prompt → ... → computeOverall) │       │
   │  │  • Grammar density calculator                               │       │
   │  │  • Flow/sentence variety analyzer                           │       │
   │  │  • Word count adjustment engine                             │       │
   │  │  • Correction diff engine (LCS-based token comparison)      │       │
   │  │  • Neatness assessment (image-based, separate AI call)      │       │
   │  │  • Sample status evaluator (insufficient/limited/scorable)  │       │
   │  │  • Portfolio session management                             │       │
   │  │  • Student roster management                                │       │
   │  │  • Archive/export ZIP generation (JSZip)                    │       │
   │  └─────────────────────────────────────────────────────────────┘       │
   │                              │                                          │
   │                              ▼                                          │
   │  ┌─────────────────────────────────────────────────────────────┐       │
   │  │                    DATA / PERSISTENCE LAYER                  │       │
   │  │                                                             │       │
   │  │  LOCAL (browser):                                           │       │
   │  │    • localStorage: settings, students, portfolio,           │       │
   │  │      deletions, cached Drive file IDs, OAuth state          │       │
   │  │    • sessionStorage: OAuth access token (V2)                │       │
   │  │    • In-memory: selectedImages[], latestAnalysisData,       │       │
   │  │      wftSyncState{}, analysis abort controller              │       │
   │  │                                                             │       │
   │  │  REMOTE (Google Drive — drive.file scope):                  │       │
   │  │    • WritingFeedbackTool/ (app folder)                      │       │
   │  │      ├── wft-settings.json                                  │       │
   │  │      ├── wft-portfolio.json                                 │       │
   │  │      ├── wft-deletions.json                                 │       │
   │  │      ├── Archives/ (year-end ZIPs)                          │       │
   │  │      ├── Duplicate Backups/ (conflict resolution)           │       │
   │  │      └── [student]__[date]__[image].jpg (media files)       │       │
   │  └─────────────────────────────────────────────────────────────┘       │
   │                              │                                          │
   │                              ▼                                          │
   │  ┌─────────────────────────────────────────────────────────────┐       │
   │  │                    EXTERNAL SERVICES                         │       │
   │  │                                                             │       │
   │  │  • OpenAI or OpenRouter Chat Completions API                │       │
   │  │    - Text analysis (3-step prompt pipeline)                 │       │
   │  │    - Image OCR (handwriting transcription)                  │       │
   │  │    - Neatness assessment (handwriting quality scoring)      │       │
   │  │    - Model fallback chain with retry logic                  │       │
   │  │                                                             │       │
   │  │  • Google OAuth2 (implicit grant, redirect flow)            │       │
   │  │    - Scopes: drive.file, userinfo.profile, userinfo.email   │       │
   │  │                                                             │       │
   │  │  • Google Drive API v3                                      │       │
   │  │    - File CRUD (multipart upload)                           │       │
   │  │    - Folder management                                      │       │
   │  └─────────────────────────────────────────────────────────────┘       │
   │                                                                         │
   └─────────────────────────────────────────────────────────────────────────┘

   KEY DESIGN DECISIONS:
   • No backend — everything runs client-side for zero hosting cost.
   • Single HTML file — simplifies GitHub Pages deployment (no build step).
   • OAuth implicit grant — only option without a server (no client secret).
   • localStorage as primary store — portfolio/settings persist across sessions.
   • Google Drive as cloud backup — enables multi-device sync for teachers.
   • 3-step AI pipeline — separates correction, scoring, and detailed feedback
     so each prompt stays focused and parseable.
   • Deletion log (wft-deletions.json) — ensures deleted students/sessions
     stay deleted across devices without requiring a central authority.

   KNOWN LIMITATIONS:
   • localStorage has a ~5-10MB quota; large portfolios with embedded images
     can hit this limit (mitigated by stripping heavy fields on overflow).
   • OAuth tokens expire after ~1 hour; no refresh token is possible without
     a backend server, so users must re-sign-in after expiry.
   • Single-file architecture makes the codebase difficult to navigate and
     prevents tree-shaking or code-splitting optimizations.
   • No automated tests — correctness depends on manual QA.

   ============================================================================= */


/* =============================================================================
   WFT SYNC ENGINE V2 — DATA FLOW DIAGRAM
   =============================================================================

   The sync engine manages bidirectional synchronization between the browser's
   localStorage and Google Drive. It handles three independent data streams:
   settings, portfolio, and deletions.

   ┌──────────────────────────────────────────────────────────────────────────┐
   │                         SYNC TRIGGER SOURCES                              │
   ├──────────────────────────────────────────────────────────────────────────┤
   │                                                                          │
   │  LOCAL CHANGES (mark dirty → debounce → sync):                           │
   │    • Settings: model change, word count target, grammar strictness,      │
   │      neatness toggle, roster add/remove                                  │
   │    • Portfolio: new session saved, session deleted                        │
   │    • Deletions: student deleted, session deleted                          │
   │                                                                          │
   │  EXPLICIT TRIGGERS (immediate flush):                                    │
   │    • "Sync to Portfolio" button clicked                                  │
   │    • Sign-out (sync-before-disconnect)                                   │
   │    • Archive operation                                                   │
   │                                                                          │
   │  TIMED TRIGGERS:                                                         │
   │    • Poll interval (every 60s when idle and signed in)                   │
   │    • Visibility change (tab becomes visible after being hidden)          │
   │    • Online event (browser regains network connectivity)                 │
   │                                                                          │
   │  AUTH TRIGGERS:                                                          │
   │    • OAuth redirect completes (token received in URL hash)               │
   │    • Session restored from sessionStorage on page load                   │
   │                                                                          │
   └──────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────────┐
   │                         DIRTY FLAG SYSTEM                                 │
   ├──────────────────────────────────────────────────────────────────────────┤
   │                                                                          │
   │  When local data changes:                                                │
   │    1. markWftSettingsDirty(reason) / markWftPortfolioDirty(reason)       │
   │       / markWftDeletionsDirty(reason)                                   │
   │    2. Increments localXxxCounter (monotonic version number)              │
   │    3. Sets pendingXxxPush = true                                        │
   │    4. scheduleWftCloudSync(reason) starts a 2500ms debounce timer       │
   │                                                                          │
   │  The debounce timer coalesces rapid successive changes into a single    │
   │  sync run (e.g., adding 5 students quickly → 1 sync, not 5).           │
   │                                                                          │
   │  wftSuppressDirtyMarks = true suppresses marking during cloud-merge     │
   │  application to prevent write-back loops.                               │
   │                                                                          │
   └──────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────────┐
   │                      syncWftNow(reason, options)                          │
   │                      ─────────────────────────                           │
   │                      MAIN SYNC ORCHESTRATOR                              │
   ├──────────────────────────────────────────────────────────────────────────┤
   │                                                                          │
   │  GUARDS (skip sync if any are true):                                    │
   │    • Not signed in (no access token)                                    │
   │    • Browser is offline                                                 │
   │    • Blocked state (quota/permission/auth) — unless explicit trigger    │
   │    • Already syncing (queues behind current run instead)                │
   │                                                                          │
   │  EXECUTION ORDER (sequential, not parallel):                            │
   │    1. ensureDriveFolderPromise()  ← resolve/create app folder           │
   │    2. syncWftDeletionsIfNeeded()  ← always runs first                   │
   │    3. syncWftSettingsIfNeeded()   ← applies deletions to roster         │
   │    4. syncWftPortfolioIfNeeded()  ← applies deletions to sessions       │
   │                                                                          │
   │  QUEUING: If a sync is already running, needsSyncAfterCurrent = true    │
   │  is set, and the queued request shares the active Promise. When the     │
   │  active run finishes, it automatically starts a follow-up run.          │
   │                                                                          │
   │  CONCURRENCY LOCK: isSyncing = true prevents parallel runs.             │
   │  syncRunId increments each run for log correlation.                     │
   │                                                                          │
   └──────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────────┐
   │                  PER-STREAM SYNC LOGIC (same pattern x3)                 │
   ├──────────────────────────────────────────────────────────────────────────┤
   │                                                                          │
   │  syncWftSettingsIfNeeded / syncWftPortfolioIfNeeded /                    │
   │  syncWftDeletionsIfNeeded all follow this decision tree:                │
   │                                                                          │
   │  ┌─────────────────────────────────────────┐                            │
   │  │ 1. Take local snapshot + fingerprint    │                            │
   │  └────────────────────┬────────────────────┘                            │
   │                       ▼                                                  │
   │  ┌─────────────────────────────────────────┐                            │
   │  │ 2. Find file(s) on Drive by name       │                            │
   │  │    (uses cached file ID first,          │                            │
   │  │     falls back to folder search)        │                            │
   │  └────────────────────┬────────────────────┘                            │
   │                       ▼                                                  │
   │           ┌───── File exists? ─────┐                                    │
   │           │                        │                                    │
   │          NO                       YES                                   │
   │           │                        │                                    │
   │           ▼                        ▼                                    │
   │  ┌────────────────┐    ┌─────────────────────────────┐                 │
   │  │ If pending:    │    │ 3. Download cloud copy       │                 │
   │  │  CREATE file   │    │ 4. Merge (local ∪ cloud)     │                 │
   │  │ Else: skip     │    │ 5. Compare fingerprints:     │                 │
   │  └────────────────┘    │                             │                 │
   │                        │  merged ≠ local?            │                 │
   │                        │    → Save merged locally    │                 │
   │                        │    → Refresh UI             │                 │
   │                        │                             │                 │
   │                        │  (pending OR duplicates)    │                 │
   │                        │  AND merged ≠ cloud?        │                 │
   │                        │    → Upload merged to Drive │                 │
   │                        │                             │                 │
   │                        │  Else: skip (no changes)    │                 │
   │                        └─────────────────────────────┘                 │
   │                                                                          │
   │  FINGERPRINTING:                                                        │
   │    • Uses a stable JSON serialization (sorted keys) + hash function     │
   │    • Strips volatile fields (updatedAt, syncMeta, apiKey) before hash   │
   │    • Allows the engine to detect "nothing actually changed" and skip    │
   │      unnecessary uploads/downloads                                      │
   │                                                                          │
   │  MERGE STRATEGIES:                                                      │
   │    • Settings: key-by-key overlay; students merged by normalized name   │
   │    • Portfolio: student-by-student, session-by-session (by session ID); │
   │      newer session wins on conflict; image refs are union-merged        │
   │    • Deletions: pure union (once deleted, stays deleted everywhere)     │
   │                                                                          │
   │  DUPLICATE FILE HANDLING:                                               │
   │    • If multiple files with the same name exist in the app folder,      │
   │      the newest is chosen as canonical                                  │
   │    • All others are merged INTO the canonical copy before upload        │
   │    • Conditional duplicate cleanup action moves extras to subfolder     │
   │                                                                          │
   └──────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────────┐
   │                         DRIVE API LAYER                                   │
   ├──────────────────────────────────────────────────────────────────────────┤
   │                                                                          │
   │  wftDriveFetch(url, options)                                            │
   │    • All Drive requests flow through this single gateway                │
   │    • Validates token freshness before each request                      │
   │    • Blocks non-Google URLs (security guard)                            │
   │    • Checks navigator.onLine                                            │
   │    • Injects Authorization header                                       │
   │    • Parses error responses and sets block flags:                       │
   │        401 → authBlocked (session expired)                              │
   │        403 + quota/rate → quotaBlocked                                  │
   │        403 (other) → permissionBlocked                                  │
   │    • Updates sync status indicator in header                            │
   │                                                                          │
   │  FOLDER RESOLUTION:                                                     │
   │    1. Check cached folder ID (localStorage + memory)                    │
   │    2. Validate cached ID still exists and is not trashed                │
   │    3. If invalid: search Drive for folder by name                       │
   │    4. If multiple found: chooseCanonicalDriveFolderPromise()            │
   │       (picks the one with the most/newest sync files)                   │
   │    5. If none found: create new folder                                  │
   │    6. Cache resolved folder ID for future requests                      │
   │                                                                          │
   │  FILE UPLOAD (multipart/related):                                       │
   │    • PATCH existing file (if ID known) or POST new file                 │
   │    • Timeout protection (WFT_SAVE_FILE_TIMEOUT_MS = 30s)               │
   │    • On timeout: re-check if file was actually written successfully     │
   │      by downloading and comparing fingerprints                          │
   │                                                                          │
   └──────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────────┐
   │                      ERROR RECOVERY & BLOCKING                           │
   ├──────────────────────────────────────────────────────────────────────────┤
   │                                                                          │
   │  BLOCK STATES (prevent automatic retries until cleared):                │
   │    • authBlocked: token expired/revoked → user must re-sign-in          │
   │    • quotaBlocked: Drive rate limit hit → wait for quota reset          │
   │    • permissionBlocked: scope/permission issue → user must reconnect    │
   │                                                                          │
   │  CLEARING BLOCKS:                                                       │
   │    • Explicit user action (click Sync, sign in) clears all blocks       │
   │    • "online" event clears all blocks                                   │
   │    • Blocks are NOT cleared by poll timer (prevents retry storms)       │
   │                                                                          │
   │  NETWORK RESILIENCE:                                                    │
   │    • Offline detection skips sync gracefully                            │
   │    • Online event triggers immediate sync                               │
   │    • All local changes are persisted to localStorage BEFORE sync        │
   │      attempt, so no data is lost if sync fails                          │
   │                                                                          │
   │  LOGGING:                                                               │
   │    • wftSyncLog/wftSyncWarn/wftSyncErrorLog (controlled by             │
   │      WFT_SYNC_DEBUG flag)                                               │
   │    • All log output is automatically redacted (tokens, keys stripped)   │
   │    • getWftSyncDiagnostics() available on window for live debugging     │
   │                                                                          │
   └──────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────────┐
   │                      MEDIA (IMAGE) SYNC FLOW                             │
   ├──────────────────────────────────────────────────────────────────────────┤
   │                                                                          │
   │  Images follow a separate path from JSON sync because they are large    │
   │  binary blobs that should not live inside the JSON portfolio file.       │
   │                                                                          │
   │  UPLOAD FLOW:                                                           │
   │    1. User takes/uploads photo → stored as data URL in memory           │
   │    2. On "Sync to Portfolio" click:                                     │
   │       a. uploadPendingPortfolioMediaBeforeCommit()                      │
   │       b. For each image with dataUrl and no driveFileId:                │
   │          - Convert data URL to Blob                                     │
   │          - Upload to Drive app folder as JPEG/PNG                       │
   │          - Store returned driveFileId in the session's image metadata   │
   │          - Clear the local dataUrl to free memory/storage               │
   │       c. Commit session to portfolio (now with Drive file references)   │
   │    3. Background: syncPendingPortfolioMedia() retries any images        │
   │       that failed during the initial upload                             │
   │                                                                          │
   │  DOWNLOAD FLOW (for portfolio display):                                 │
   │    1. hydratePortfolioDriveImages() finds <img data-drive-file-id="">   │
   │    2. Fetches binary via Drive API (alt=media)                          │
   │    3. Creates Object URL and sets img.src                               │
   │                                                                          │
   │  IDEMPOTENCY (WFT_IMAGE_IDEMPOTENCY_V2):                               │
   │    • Each image gets a stable imageId based on session + filename + idx │
   │    • If driveFileId already exists, skip re-upload                      │
   │    • Prevents duplicate uploads on retry/re-sync                        │
   │                                                                          │
   └──────────────────────────────────────────────────────────────────────────┘


   STATE DIAGRAM — SYNC LIFECYCLE:

   ┌────────┐   sign-in    ┌──────────┐   trigger    ┌──────────┐
   │  IDLE  │ ───────────► │  READY   │ ──────────► │ SYNCING  │
   │(no auth)│              │(has token)│              │(isSyncing)│
   └────────┘              └──────────┘              └────┬─────┘
       ▲                        ▲                         │
       │                        │                         │ success
       │   sign-out             │    done                 ▼
       │◄───────────────────────┼─────────────────  ┌──────────┐
       │                        │                   │  SYNCED   │
       │                        │◄──────────────────│ (status)  │
       │                        │    poll/change    └──────────┘
       │                        │
       │                   ┌──────────┐
       │                   │ BLOCKED  │ (auth/quota/permission)
       │                   │          │
       │                   └────┬─────┘
       │                        │ explicit action clears
       │                        ▼
       └────────────────── (returns to READY or IDLE)


   FEATURE FLAGS (control progressive rollout):
     • WFT_SYNC_ENGINE_V2         — master switch for V2 sync
     • WFT_SYNC_DEBUG             — enable console logging
     • WFT_DUPLICATE_DETECTION_V2 — warn on duplicate Drive files
     • WFT_DUPLICATE_CLEANUP_V2   — auto-move duplicates (disabled)
     • WFT_IMAGE_IDEMPOTENCY_V2   — prevent duplicate image uploads
     • WFT_SESSION_TOKEN_STORAGE_V2 — session-only token mode
     • WFT_GIS_AUTH_V2            — future: Google Identity Services

   ============================================================================= */


/* =============================================
   SETTINGS DRAWER
============================================= */
function openSyncRecoveryOptions() {
    if (document.getElementById('reviewReset')?.hidden === false && wftSyncState.portfolioConflict) return reviewClassReset();
    openSettingsDrawer();
    var backup = document.querySelector('#storageHealthSection button');
    if (backup) {
        backup.focus({ preventScroll: true });
        backup.scrollIntoView({ block: 'center' });
    }
}

function reloadDriveIndex() {
    var status = document.getElementById('indexReloadStatus');
    status.textContent = 'Loading index…';
    loadPortfolioIndexFromDrive(function(error, index) {
        status.textContent = error ? 'Index could not be loaded. Keep saved writing and retry when connected.' :
            index ? 'Index loaded. Students: ' + Object.keys(index.students).length : 'No index found on Drive.';
    });
}

function openSettingsDrawer() {
    var drawer = document.getElementById('settingsDrawer');
    drawer.hidden = false;
    drawer.classList.add('open');
    document.getElementById('settingsDrawerOverlay').classList.add('open');
    refreshStorageHealthUI();
    wftOpenDialog(drawer, drawer.querySelector('.settings-drawer-close'), closeSettingsDrawer, document.getElementById('settingsDrawerOverlay'));
    document.getElementById('settingsDrawerOverlay').inert = false;
}
function closeSettingsDrawer() {
    if (!saveWftPreferencesFromForm()) return;
    var drawer = document.getElementById('settingsDrawer');
    if (wftCloseDialog(drawer) === false) return;
    drawer.classList.remove('open');
    document.getElementById('advancedStorageDiagnostics').open = false;
    drawer.hidden = true;
    document.getElementById('settingsDrawerOverlay').classList.remove('open');
}

var WFT_API_KEY_SESSION_STORAGE_KEY = "wft_api_key_session";
var WFT_API_KEY_LOCAL_STORAGE_KEY = "wft_api_key_remembered";
var WFT_API_KEY_REMEMBER_PREF_KEY = "wft_api_key_remember_on_device";
// The key's presence is the opt-in. Keep it outside settings, reports and backups.
var WFT_OPENAI_KEY = 'wft_openai_key_remembered';
var wftOpenAiReadFailed = false;

function restoreOpenAiKey() {
    var input = document.getElementById('openAiKeyInput');
    var remember = document.getElementById('rememberOpenAiKeyOnDevice');
    var error = document.getElementById('openAiStorageError');
    try {
        var saved = wftSignInOnly ? null : wftLocal.getItem(WFT_OPENAI_KEY);
        if (saved && !validOpenAiFormat(saved)) throw Error();
        wftOpenAiReadFailed = false;
        input.value = saved || '';
        remember.checked = !!saved;
        error.hidden = true;
        error.textContent = '';
    } catch (e) {
        wftOpenAiReadFailed = true;
        input.value = '';
        remember.checked = false;
        error.textContent = 'Could not read your saved OpenAI key. Enter it again or clear it to use OpenRouter.';
        error.hidden = false;
    }
}

function saveOpenAiKey() {
    var remember = document.getElementById('rememberOpenAiKeyOnDevice');
    var error = document.getElementById('openAiStorageError');
    var key = remember.checked ? getOpenAiKey() : '';
    if (key && !validOpenAiFormat(key)) {
        error.textContent = 'This key was not saved. Check the OpenAI field.';
        error.hidden = false;
        return;
    }
    try {
        if (key) wftLocal.setItem(WFT_OPENAI_KEY, key);
        else wftLocal.removeItem(WFT_OPENAI_KEY);
        if (wftLocal.getItem(WFT_OPENAI_KEY) !== (key || null)) throw Error();
        wftOpenAiReadFailed = false;
        error.hidden = true;
        error.textContent = '';
    } catch (e) {
        var typed = getOpenAiKey();
        restoreOpenAiKey();
        if (!remember.checked) document.getElementById('openAiKeyInput').value = typed;
        error.textContent = key ? 'Could not save the OpenAI key. Check browser storage and try again.'
            : 'Could not confirm removal. The OpenAI key may still be saved in this browser.';
        error.hidden = false;
    }
}

function getApiKeyInputValue() {
    var apiKeyInput = document.getElementById('apiKeyInput');
    return apiKeyInput ? String(apiKeyInput.value || '').trim() : '';
}

// Key before-images stay separate from settings and Emergency Backup.
var wftApiKeyStorageRecovery = null;
var wftCommittedApiKeyInput = { key: '', remember: false };

function restoreWftApiKeyStorage(entries) {
    var pending = [];
    entries.slice().reverse().forEach(function(entry) {
        try {
            if (entry.storage.getItem(entry.key) !== entry.value) {
                if (entry.value === null) entry.storage.removeItem(entry.key);
                else entry.storage.setItem(entry.key, entry.value);
            }
            if (entry.storage.getItem(entry.key) !== entry.value) pending.push(entry);
        } catch (e) { pending.push(entry); }
    });
    // Retry only unresolved keys so later preference/class saves cannot be reverted.
    entries.splice.apply(entries, [0, entries.length].concat(pending.reverse()));
    return entries.length === 0;
}

function getWftApiKeyStorageError() {
    return new Error(wftApiKeyStorageRecovery
        ? 'The API key change could not be saved or fully restored. The original key is retained in this tab. Keep this tab open and retry when browser storage is working.'
        : 'The API key change could not be saved. The previous key and remember setting were kept. Check browser storage and retry.');
}

function applyWftApiKeyInputState(state) {
    var input = document.getElementById('apiKeyInput');
    var remember = document.getElementById('rememberApiKeyOnDevice');
    if (input) input.value = state.key;
    if (remember) remember.checked = state.remember;
    API_KEY = state.key || EMBEDDED_API_KEY;
}

function saveWftApiKeyFromForm() {
    if (looksLikeOpenAiKey(getApiKeyInputValue())) return false;
    try { persistApiKeyStorageFromInput(); return true; }
    catch (e) { alert(e.message); return false; }
}

function migrateLegacyApiKeyStorage() {
    function copyLegacyApiKey(key) {
        var sessionKey = wftTab.getItem(WFT_API_KEY_SESSION_STORAGE_KEY);
        if (sessionKey && String(sessionKey).trim() !== key) {
            // A different active key must not erase the only legacy copy.
            if (String(wftLocal.getItem(WFT_API_KEY_LOCAL_STORAGE_KEY) || '').trim() !== key) throw getWftApiKeyStorageError();
        } else if (!sessionKey) {
            wftTab.setItem(WFT_API_KEY_SESSION_STORAGE_KEY, key);
        }
        var copied = String(wftTab.getItem(WFT_API_KEY_SESSION_STORAGE_KEY) || '').trim() === key
            || String(wftLocal.getItem(WFT_API_KEY_LOCAL_STORAGE_KEY) || '').trim() === key;
        if (!copied) throw getWftApiKeyStorageError();
    }
    try {
        if (wftApiKeyStorageRecovery) throw getWftApiKeyStorageError();
        if (wftStudentChangeRecovery && Object.prototype.hasOwnProperty.call(wftStudentChangeRecovery, 'wft_settings')) throw getWftApiKeyStorageError();
        var raw = wftLocal.getItem('wft_settings');
        if (!raw) return;
        var settings = JSON.parse(raw);
        if (!Object.prototype.hasOwnProperty.call(settings, 'apiKey')) return;
        var key = String(settings.apiKey || '').trim();
        if (key) copyLegacyApiKey(key);
        delete settings.apiKey;
        wftLocal.setItem('wft_settings', JSON.stringify(settings));
    } catch (e) { throw getWftApiKeyStorageError(); }
}

function isRememberApiKeyEnabled() {
    var rememberEl = document.getElementById('rememberApiKeyOnDevice');
    return rememberEl ? rememberEl.checked === true : wftLocal.getItem(WFT_API_KEY_REMEMBER_PREF_KEY) === 'true';
}

function setRememberApiKeyEnabled(enabled) {
    wftLocal.setItem(WFT_API_KEY_REMEMBER_PREF_KEY, enabled ? 'true' : 'false');
}

function getStoredApiKey() {
    try {
        if (wftApiKeyStorageRecovery) throw getWftApiKeyStorageError();
        migrateLegacyApiKeyStorage();
        var sessionKey = wftTab.getItem(WFT_API_KEY_SESSION_STORAGE_KEY) || '';
        if (sessionKey) return String(sessionKey).trim();
        if (wftLocal.getItem(WFT_API_KEY_REMEMBER_PREF_KEY) === 'true') {
            return String(wftLocal.getItem(WFT_API_KEY_LOCAL_STORAGE_KEY) || '').trim();
        }
        return '';
    } catch (e) { throw getWftApiKeyStorageError(); }
}

function persistApiKeyStorageFromInput() {
    var key = getApiKeyInputValue(), remember, previous;
    function verifyApiKeyStorage() {
        if (wftTab.getItem(WFT_API_KEY_SESSION_STORAGE_KEY) !== (key || null)
            || wftLocal.getItem(WFT_API_KEY_LOCAL_STORAGE_KEY) !== (remember && key ? key : null)
            || wftLocal.getItem(WFT_API_KEY_REMEMBER_PREF_KEY) !== (remember ? 'true' : 'false')) throw getWftApiKeyStorageError();
    }
    try {
        remember = isRememberApiKeyEnabled();
        if (wftStudentChangeRecovery && Object.prototype.hasOwnProperty.call(wftStudentChangeRecovery, 'wft_settings')) throw getWftApiKeyStorageError();
        if (wftApiKeyStorageRecovery) {
            if (!restoreWftApiKeyStorage(wftApiKeyStorageRecovery)) throw getWftApiKeyStorageError();
            wftApiKeyStorageRecovery = null;
        }
        previous = [
            { storage: wftTab, key: WFT_API_KEY_SESSION_STORAGE_KEY },
            { storage: wftLocal, key: WFT_API_KEY_LOCAL_STORAGE_KEY },
            { storage: wftLocal, key: WFT_API_KEY_REMEMBER_PREF_KEY },
            { storage: wftLocal, key: 'wft_settings' }
        ];
        previous.forEach(function(entry) { entry.value = entry.storage.getItem(entry.key); });
        var settings = previous[3].value === null ? {} : JSON.parse(previous[3].value);
        validateWftRequiredStorage('wft_settings', settings);
        var oldRemember = previous[2].value === 'true';
        var oldKey = previous[0].value || (oldRemember ? previous[1].value : '') || settings.apiKey || '';
        wftCommittedApiKeyInput = { key: String(oldKey).trim(), remember: oldRemember };
        if (key) wftTab.setItem(WFT_API_KEY_SESSION_STORAGE_KEY, key);
        else wftTab.removeItem(WFT_API_KEY_SESSION_STORAGE_KEY);
        if (remember && key) wftLocal.setItem(WFT_API_KEY_LOCAL_STORAGE_KEY, key);
        else wftLocal.removeItem(WFT_API_KEY_LOCAL_STORAGE_KEY);
        setRememberApiKeyEnabled(remember);
        verifyApiKeyStorage();
        if (Object.prototype.hasOwnProperty.call(settings, 'apiKey')) {
            delete settings.apiKey;
            wftLocal.setItem('wft_settings', JSON.stringify(settings));
        }
        wftCommittedApiKeyInput = { key: key, remember: remember };
        applyWftApiKeyInputState(wftCommittedApiKeyInput);
        return true;
    } catch (e) {
        if (previous && previous.every(function(entry) { return Object.prototype.hasOwnProperty.call(entry, 'value'); })
            && !restoreWftApiKeyStorage(previous)) wftApiKeyStorageRecovery = previous;
        applyWftApiKeyInputState(wftCommittedApiKeyInput);
        throw getWftApiKeyStorageError();
    }
}

function refreshApiKeyRuntimeValue() {
    try {
        if (wftApiKeyStorageRecovery) throw getWftApiKeyStorageError();
        API_KEY = getApiKeyInputValue() || getStoredApiKey() || EMBEDDED_API_KEY;
        return true;
    } catch (e) {
        API_KEY = '';
        alert(e.message);
        return false;
    }
}

function updateSettingsFromForm(settings) {
    var modelSelect = document.getElementById('modelSelect');
    var targetWordCountEl = document.getElementById('targetWordCount');
    var useWordCountTargetEl = document.getElementById('useWordCountTarget');
    var assessScriptQualityEl = document.getElementById('assessScriptQuality');
    if (modelSelect) settings.model = modelSelect.value || '';
    if (targetWordCountEl) settings.targetWordCount = targetWordCountEl.value;
    if (useWordCountTargetEl) settings.useWordCountTarget = useWordCountTargetEl.checked;
    if (typeof getGrammarStrictness === 'function') settings.grammarStrictness = getGrammarStrictness();
    if (assessScriptQualityEl) settings.assessScriptQuality = assessScriptQualityEl.checked;
    if (typeof getSelectedGradeLevel === 'function') settings.gradeLevel = getSelectedGradeLevel();
    if (typeof getClassGradeLevel === 'function') settings.classGradeLevel = getClassGradeLevel();
    settings.studentGradeLevelOverride = wftStudentGradeLevelOverride === true;
    if (settings.studentGradeLevelOverride && wftGradeOwner != null) settings.gradeOverrideOwner = wftGradeOwner;
    else delete settings.gradeOverrideOwner;
    if (settings.studentGradeLevelOverride && typeof wftGradeOwnerId !== 'undefined' && wftGradeOwnerId) settings.gradeOverrideOwnerId = wftGradeOwnerId;
    else delete settings.gradeOverrideOwnerId;
}

// Track what this tab displayed. Hiding an old tab or changing one checkbox
// must not replace an unrelated preference just saved in a different tab.
var wftPreferenceView;
// A grade without its owner can accidentally become another student's override.
var wftGradeFields = ['gradeLevel','studentGradeLevelOverride','gradeOverrideOwner','gradeOverrideOwnerId'];
function saveSettingsToLocalStorage(settingsOverride) {
    var existing = readWftRequiredStorage('wft_settings');
    var settings = Object.assign(Object.create(null), cloneWftJson(existing));
    if (settingsOverride && typeof settingsOverride === 'object') {
        Object.keys(settingsOverride).forEach(function(key) {
            if (key !== 'apiKey') settings[key] = cloneWftJson(settingsOverride[key]);
        });
    }
    try {
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        preflightWftRequiredStorage();
        var form = {};
        updateSettingsFromForm(form);
        var changed = !!settingsOverride || !wftPreferenceView;
        var gradeChanged = !wftPreferenceView || wftGradeFields.some(function(key) {
            return form[key] !== wftPreferenceView[key];
        });
        for (var key of new Set(Object.keys(form).concat('gradeOverrideOwner','gradeOverrideOwnerId'))) {
            if (key !== 'model' && !(gradeChanged && wftGradeFields.includes(key)) &&
                wftPreferenceView && form[key] === wftPreferenceView[key] && Object.hasOwn(settings,key)) continue;
            if (!wftPreferenceView || form[key] !== wftPreferenceView[key]) changed = true;
            if (Object.hasOwn(form,key)) settings[key] = form[key];
            else delete settings[key];
        }
        if (typeof students !== 'undefined' && Array.isArray(students)) settings.students = applyDeletionsToStudents(students, getDeletionsData());
        validateWftRequiredStorage('wft_settings', settings);
        var priorSettings = wftLocal.getItem('wft_settings');
        wftLocal.setItem('wft_settings', JSON.stringify(settings));
        try {
            if (changed && WFT_SYNC_ENGINE_V2 && !wftSuppressDirtyMarks) rememberClassEdit(false, existing, settings, form, gradeChanged);
            wftPreferenceView = form;
        } catch (error) {
            if (priorSettings === null) wftLocal.removeItem('wft_settings');
            else wftLocal.setItem('wft_settings', priorSettings);
            throw error;
        }
    } catch (e) {
        applyWftPreferenceForm(existing);
        throw e;
    }
    if (changed && WFT_SYNC_ENGINE_V2 && !wftSuppressDirtyMarks && !(typeof isWftStorageSafeMode === 'function' && isWftStorageSafeMode())) {
        markWftSettingsDirty('settings-change');
        scheduleWftCloudSync('settings-change');
    } else if ((typeof isWftStorageSafeMode === 'function' && isWftStorageSafeMode()) && driveAccessToken && typeof saveSettingsToDrive === 'function') {
        saveSettingsToDrive();
    }
    delete settings.apiKey;
    return settings;
}

function saveWftPreferencesFromForm() {
    var status = document.getElementById('preferenceSaveStatus');
    try {
        saveSettingsToLocalStorage();
        if (status) { status.textContent = 'Saved on this device.'; status.setAttribute('role', 'status'); }
        if (typeof refreshTeacherWorkflow === 'function') refreshTeacherWorkflow();
        return true;
    }
    catch (e) {
        if (status) { status.textContent = 'Settings could not be saved. Your saved preferences were kept. Retry when browser storage is available.'; status.setAttribute('role', 'alert'); }
        if (typeof refreshTeacherWorkflow === 'function') refreshTeacherWorkflow();
        alert(e.wftStudentChangeRecovery ? e.message : 'Settings could not be saved. The saved preferences were kept. Check browser storage and retry.');
        return false;
    }
}

function loadSettingsFromLocalStorage() {
    restoreOpenAiKey();
    try {
        var key = getStoredApiKey();
        var remember = wftLocal.getItem(WFT_API_KEY_REMEMBER_PREF_KEY) === 'true';
        wftCommittedApiKeyInput = { key: key, remember: remember };
        applyWftApiKeyInputState(wftCommittedApiKeyInput);
    } catch (e) { alert(e.message); }
    try { applyWftPreferenceForm(readWftRequiredStorage('wft_settings')); }
    catch (e) { alert('Saved settings could not be read. Download Emergency Backup before repairing browser storage.'); }
}

/* =============================================
   SCRIPT QUALITY ASSESSMENT HELPERS
============================================= */

// Get raw settings object (for internal use without DOM)
function getRawSettings() {
    try {
        var raw = readWftStudentChangeStorage('wft_settings');
        return raw ? JSON.parse(raw) : {};
    } catch(e) {
        return {};
    }
}

// Check if neatness should be assessed based on toggle + photo existence
function shouldAssessNeatness() {
    var settings = getRawSettings();
    var toggleOn = settings.assessScriptQuality === true;
    var hasPhotos = selectedImages && selectedImages.length > 0;
    return toggleOn && hasPhotos;
}

// Check if the neatness weighting note should be displayed in the report preview
function shouldShowNeatnessWeighting() {
    var checkbox = document.getElementById("assessScriptQuality");
    if (checkbox) return checkbox.checked === true;

    var settings = getRawSettings();
    return settings.assessScriptQuality === true;
}

// Script quality toggle is always visible in settings
function updateScriptQualityToggleVisibility() {
    var row = document.getElementById('scriptQualityRow');
    if (row) {
        row.style.display = 'flex';
    }
}

// Get active category keys based on whether neatness is enabled
function getActiveCategoryKeys() {
    var keys = [
        "Ideas & Details",
        "Grammar",
        "Word Choice",
        "Organization",
        "Flow",
        "Spelling & Punctuation"
    ];

    // Add Neatness if enabled AND photos exist
    if (shouldAssessNeatness()) {
        keys.push("Neatness");
    }
    return keys;
}

// Get weight for a specific category
// FIX E6+O7+A4: getCategoryWeight now uses grade-aware weights.
// Optional optProfile parameter lets callers pass an explicit grade profile.
function getNeatnessWeight(optProfile) {
    var profile = optProfile || getGradeProfile();
    if (typeof profile.neatnessWeight === "number") return profile.neatnessWeight;
    return 0.05;
}
function formatPercentFromWeight(weight) {
    return Math.round(Number(weight || 0) * 100) + "%";
}
function getCategoryWeight(key, optProfile) {
    var profile = optProfile || getGradeProfile();
    var gradeWeights = profile.weights || GRADE_PROFILES[5].weights;
    if (key === "Neatness") return shouldAssessNeatness() ? getNeatnessWeight(profile) : 0;
    if (gradeWeights[key] == null) return 0;
    return gradeWeights[key];
}
function getWeightDescriptionText(optProfile, optNeatnessActive) {
    var profile = optProfile || getGradeProfile();
    var weights = profile.weights || GRADE_PROFILES[5].weights;
    var neatnessActive = typeof optNeatnessActive === "boolean" ? optNeatnessActive : (shouldShowNeatnessWeighting ? shouldShowNeatnessWeighting() : shouldAssessNeatness());
    var neatnessWeight = neatnessActive ? getNeatnessWeight(profile) : 0;
    var nonNeatScale = 1 - neatnessWeight;
    var order = ["Ideas & Details", "Organization", "Grammar", "Flow", "Word Choice", "Spelling & Punctuation"];
    var parts = [];
    for (var i = 0; i < order.length; i++) {
        var k = order[i];
        if (weights[k] != null) parts.push(k + " (" + formatPercentFromWeight(weights[k] * nonNeatScale) + ")");
    }
    if (neatnessActive && neatnessWeight > 0) parts.push("Neatness (" + formatPercentFromWeight(neatnessWeight) + ")");
    return "Weighted by category importance: " + parts.join(", ") + ".";
}

// Assess handwriting neatness from an image
/* =============================================
   GOOGLE AUTH & DRIVE SYNC
============================================= */

// In a real deployment you would register an OAuth client ID
// at console.cloud.google.com and replace this placeholder.
/*
 * GITHUB PAGES STATIC HOSTING - SETUP CHECKLIST
 *
 * This file uses a browser-only OAuth implicit grant flow.
 * No backend server is required.
 *
 * Before Google Sign-In will work, configure the following
 * in Google Cloud Console > APIs & Services > Credentials
 * > your OAuth 2.0 Web Client ID:
 *
 * Authorized JavaScript origins:
 *   https://thepick.github.io
 *
 * Authorized redirect URIs:
 *   https://thepick.github.io/writing-feedback-tool/
 *
 * Also ensure these APIs are enabled in your Google Cloud project:
 *   - Google Drive API
 *   - Google People API (or Google OAuth2 API for userinfo)
 *
 * The Google OAuth Client ID is embedded below so users do not need
 * to enter it in the Settings panel.
 *
 * Google sign-in uses Google Identity Services token client when available.
 * The older OAuth implicit redirect flow remains as a fallback for browsers
 * where the GIS script is blocked or unavailable.
 */
var WFT_APP_VERSION = "v9";
var GOOGLE_CLIENT_ID = "828630395554-8b5k5lbpjfekr8bhvk090ckm71klq0n2.apps.googleusercontent.com";
var DRIVE_FOLDER_NAME = typeof WFT_STORAGE_ROOT !== 'undefined' && WFT_STORAGE_ROOT ? 'WritingFeedbackTool-v2' : 'WritingFeedbackTool';
var GOOGLE_USER_CACHE_KEY = "wft_google_user";
var DRIVE_TOKEN_CACHE_KEY = "wft_drive_access_token";
var DRIVE_TOKEN_EXPIRY_CACHE_KEY = "wft_drive_access_token_expiry";
var GOOGLE_CONNECTED_CACHE_KEY = "wft_google_connected";

// ── WFT Sync Engine V2 feature flags ──
var WFT_SYNC_ENGINE_V2 = true;
var WFT_SYNC_DEBUG = false;
var WFT_DEBUG = false;
var WFT_DUPLICATE_DETECTION_V2 = true;
var WFT_DUPLICATE_CLEANUP_V2 = false;
var WFT_IMAGE_IDEMPOTENCY_V2 = true;
var WFT_SESSION_TOKEN_STORAGE_V2 = true;
var WFT_GIS_AUTH_V2 = true;

// Sync lifecycle feature flags used by this runtime bundle.
// Keep these declared here because index.html loads this bundle directly;
// This bundle owns the runtime configuration.
var WFT_LAMPORT_V1 = true;
var WFT_BROADCAST_CHANNEL_V1 = true;


function isWftDebugLoggingEnabled() {
    return WFT_DEBUG === true || WFT_SYNC_DEBUG === true;
}

function wftDebugLog() {
    if (!isWftDebugLoggingEnabled()) return;
    if (typeof window !== "undefined" && window.console && window.console.log) {
        window.console.log.apply(window.console, getRedactedWftSyncLogArgs(arguments));
    }
}

function wftDebugWarn() {
    if (!isWftDebugLoggingEnabled()) return;
    if (typeof window !== "undefined" && window.console && window.console.warn) {
        window.console.warn.apply(window.console, getRedactedWftSyncLogArgs(arguments));
    }
}

function wftDebugError() {
    if (!isWftDebugLoggingEnabled()) return;
    if (typeof window !== "undefined" && window.console && window.console.error) {
        window.console.error.apply(window.console, getRedactedWftSyncLogArgs(arguments));
    }
}


function normalizeWftAsyncErrorForLog(err) {
    if (!err) return { message: "Unknown async error" };
    return {
        name: err.name || "",
        message: err.message || String(err),
        status: err.status || 0,
        reason: err.reason || ""
    };
}

function isWftLikelyDriveOrSyncError(err) {
    var msg = String((err && err.message) || err || "");
    if (err && (err.status || err.reason || err.notFound)) return true;
    return /drive|google|fetch|network|token|oauth|sync|upload|timeout|offline/i.test(msg);
}

if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("unhandledrejection", function(event) {
        var reason = event && event.reason ? event.reason : null;
        wftDebugError("[WFT] Unhandled promise rejection", normalizeWftAsyncErrorForLog(reason));
        if (isWftLikelyDriveOrSyncError(reason)) {
            try {
                if (typeof setDriveSyncStatus === "function") {
                    setDriveSyncStatus("error", "Background action failed - please retry or reconnect Drive.");
                }
            } catch (e) { }
        }
    });
}

// ── Storage Upgrade V1 feature flags (Patch 0) ──
var WFT_STORAGE_SCHEMA_VERSION = 1;
var WFT_PROACTIVE_STRIP_V1 = true;
var WFT_IMAGE_COMPRESSION_V1 = true;
var WFT_ASYNC_PORTFOLIO_ACCESS_V1 = false;
var WFT_INDEXEDDB_CACHE_V1 = false;
var WFT_PORTFOLIO_INDEX_V1 = true;
var WFT_STUDENT_ID_MAP_V1 = false;
// Split-file tools are available. Normal Drive sync still writes wft-portfolio.json.
var WFT_SPLIT_STUDENT_FILES_V1 = true;
var WFT_LAZY_PORTFOLIO_LOAD_V1 = false;
var WFT_STORAGE_HEALTH_UI_V1 = true;

var WFT_SETTINGS_FILENAME = "wft-settings.json";
var WFT_PORTFOLIO_FILENAME = "wft-portfolio.json";
var WFT_DELETIONS_FILENAME = "wft-deletions.json";
var WFT_DELETIONS_STORAGE_KEY = "wft_deletions";
var WFT_DRIVE_FOLDER_ID_CACHE_KEY = "wft_drive_folder_id";
var WFT_SETTINGS_FILE_ID_CACHE_KEY = "wft_drive_settings_file_id";
var WFT_PORTFOLIO_FILE_ID_CACHE_KEY = "wft_drive_portfolio_file_id";
var WFT_DELETIONS_FILE_ID_CACHE_KEY = "wft_drive_deletions_file_id";
var WFT_PORTFOLIO_INDEX_FILE_ID_CACHE_KEY = "wft_drive_portfolio_index_file_id";  // Patch 6
var WFT_SYNC_DEBOUNCE_MS = 2500;
var WFT_POLL_INTERVAL_MS = 60000;
var WFT_SAVE_FILE_TIMEOUT_MS = 30000;
var WFT_MULTIPART_LIMIT = 5000000; // Larger JSON files use a Drive resumable session.

var wftSuppressDirtyMarks = false;

// WFT_TOMBSTONE_V1 — compaction flag (disabled by default)
var WFT_TOMBSTONE_COMPACTION_V1 = false;

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 1 — DATA MODEL PREPARATION (stable IDs + date normalization)
// ═══════════════════════════════════════════════════════════════════════════

function getWftShortIdPart(len) {
    if (typeof _wftGenShortId === "function") { return _wftGenShortId(len); }
    if (typeof generateWftShortId === "function") { return generateWftShortId(len); }
    var chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    var out = "";
    var count = len || 4;
    for (var i = 0; i < count; i++) {
        out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
}

function createWftId(prefix) {
    var ts = Date.now().toString(36);
    var rand = getWftShortIdPart(4);
    return (prefix || "id") + "_" + ts + "_" + rand;
}

function sanitizeStudentIdPart(value) {
    if (!value) { return "unknown"; }
    return String(value)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "_")
        .replace(/_+/g, "_")
        .replace(/^_|_$/g, "")
        .substring(0, 30) || "unknown";
}

function createStableStudentId(studentName, existingMap) {
    var safePart = sanitizeStudentIdPart(studentName);
    var d = new Date();
    var datePart = d.getFullYear().toString() +
        ("0" + (d.getMonth() + 1)).slice(-2) +
        ("0" + d.getDate()).slice(-2);
    var baseId = "stu_" + safePart + "_" + datePart;

    if (existingMap) {
        var existingKeys = Object.keys(existingMap);
        for (var ci = 0; ci < existingKeys.length; ci++) {
            if (existingMap[existingKeys[ci]] === baseId && existingKeys[ci] !== studentName) {
                baseId = baseId + "_" + getWftShortIdPart(4);
                break;
            }
        }
    }
    return baseId;
}

function getOrCreateStudentId(studentName) {
    var settings = readWftRequiredStorage('wft_settings');

    settings.studentIdMap = Object.assign(Object.create(null), settings.studentIdMap || {});
    if (settings.studentIdMap[studentName]) {
        return settings.studentIdMap[studentName];
    }

    var newId = createStableStudentId(studentName, settings.studentIdMap);
    settings.studentIdMap[studentName] = newId;

    if (!settings.studentRecords) { settings.studentRecords = []; }
    var found = false;
    for (var sri = 0; sri < settings.studentRecords.length; sri++) {
        if (settings.studentRecords[sri].displayName === studentName) {
            settings.studentRecords[sri].studentId = newId;
            settings.studentRecords[sri].updatedAt = new Date().toISOString();
            found = true;
            break;
        }
    }
    if (!found) {
        settings.studentRecords.push({
            studentId: newId,
            displayName: studentName,
            legacyNameKeys: [studentName],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        });
    }

    if (typeof saveSettingsToLocalStorage !== 'function') throw new Error('Student identity could not be saved.');
    saveSettingsToLocalStorage(settings);
    return newId;
}

// ── Session Date Normalization ──

function normalizeWftSessionDate(session, fallbackCreatedAt) {
    if (!session) { return; }

    function setDisplayDateFromIso() {
        try {
            var dd = new Date(session.dateIso);
            var months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
            session.displayDate = months[dd.getMonth()] + " " + dd.getDate() + ", " + dd.getFullYear();
        } catch (e) {
            session.displayDate = session.dateIso;
        }
    }

    if (!session.createdAt || isNaN(Date.parse(session.createdAt))) {
        if (session.timestamp && !isNaN(Date.parse(session.timestamp))) {
            session.createdAt = session.timestamp;
        } else if (session.date && !isNaN(Date.parse(session.date))) {
            session.createdAt = session.date;
        } else {
            // Storage needs a stable timestamp even when the source has no time.
            // This value is not evidence of when the student wrote the piece.
            session.createdAtInferred = true;
            session.createdAt = fallbackCreatedAt || new Date().toISOString();
        }
    }

    // Do not refresh updatedAt during normalization.
    // Merge logic uses updatedAt to decide which version is newer, so
    // unchanged legacy sessions should keep their existing timestamp.
    if (!session.updatedAt || isNaN(Date.parse(session.updatedAt))) {
        session.updatedAt = session.createdAt || new Date().toISOString();
    }

    if (!session.normalizedAt || isNaN(Date.parse(session.normalizedAt))) {
        session.normalizedAt = new Date().toISOString();
    }

    // WFT_LAMPORT_V1 — preserve existing lamportClock from Drive-synced sessions.
    // Sessions imported from another device may carry a remote lamport value that
    // merge logic relies on; normalization must not clobber it.
    // (No-op if the field is absent — new sessions get stamped in saveStudentSession.)

    if (!session.dateIso) {
        try { session.dateIso = new Date(session.createdAt).toISOString().substring(0, 10); }
        catch (e) { session.dateIso = new Date().toISOString().substring(0, 10); }
    }

    if (!session.displayDate) {
        if (session.date) {
            session.displayDate = session.date;
        } else {
            setDisplayDateFromIso();
        }
    }

    if (!session.id) {
        session.id = createWftId("sess");
    }
}

function normalizeWftSessionForStorage(session, fallbackCreatedAt) {
    normalizeWftSessionDate(session, fallbackCreatedAt);
    return session;
}

function normalizeWftStudentRecord(studentName, sessions) {
    if (!sessions || !Array.isArray(sessions)) { sessions = []; }
    // Undated records share one fallback so normalization keeps their existing order.
    var fallbackCreatedAt = new Date().toISOString();
    for (var nsi = 0; nsi < sessions.length; nsi++) {
        normalizeWftSessionForStorage(sessions[nsi], fallbackCreatedAt);
    }
    sessions.sort(function(a, b) {
        if (!a.createdAt) { return 1; }
        if (!b.createdAt) { return -1; }
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
    return sessions;
}

function isWftPortfolioStudentKey(name) {
    return name !== "_meta" && name !== "updatedAt" && name !== "__syncMeta" && name !== "syncMeta" && name !== "lastSyncedAt" && name !== "lastSyncStatus";
}

function ensureStudentIdIfMappingEnabled(name, skipStudentIds) {
    if (!WFT_STUDENT_ID_MAP_V1 || skipStudentIds) return;
    try { getOrCreateStudentId(name); } catch (e) {}
}

function normalizeWftPortfolioForSchemaV1(portfolio, skipStudentIds) {
    if (!portfolio) { return {}; }
    if (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode()) {
        return portfolio;
    }
    var normalized = Object.create(null);
    var names = Object.keys(portfolio).filter(isWftPortfolioStudentKey);

    for (var npi = 0; npi < names.length; npi++) {
        var name = names[npi];
        var studentData = portfolio[name];
        if (!studentData || typeof studentData !== "object") { continue; }

        var sessions = studentData.sessions || [];
        if (Array.isArray(studentData) && !studentData.sessions) {
            sessions = studentData;
        }

        normalized[name] = {
            sessions: normalizeWftStudentRecord(name, sessions)
        };

        if (studentData.studentId) normalized[name].studentId = studentData.studentId;
        ensureStudentIdIfMappingEnabled(name, skipStudentIds);
    }

    if (portfolio._meta) { normalized._meta = portfolio._meta; }
    return normalized;
}

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 1
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 2 — PROACTIVE HEAVY-FIELD STRIPPING
// ═══════════════════════════════════════════════════════════════════════════

var WFT_STRIP_CORRECTED_HTML_MAX = 10000;
var WFT_STRIP_MARKUP_MAX = 20000;
var WFT_STRIP_ORIGINAL_TEXT_MAX = 20000;

function makeImageMetadataLocalStorageSafe(image, index) {
    if (!image) { return image; }
    var safe = {};
    var keys = Object.keys(image);
    for (var imk = 0; imk < keys.length; imk++) {
        var ik = keys[imk];
        var iv = image[ik];
        if (ik === "dataUrl" || ik === "originalDataUrl") {
            safe[ik] = "";
            safe.dataUrlRemovedForStorage = true;
        } else if (ik === "extractedText") {
            safe[ik] = "";
            safe.extractedTextRemovedForStorage = true;
        } else {
            safe[ik] = iv;
        }
    }
    return safe;
}

function makeSessionLocalStorageSafe(session) {
    if (!session) { return session; }
    var safe = {};
    var keys = Object.keys(session);
    for (var sk = 0; sk < keys.length; sk++) {
        var k = keys[sk];
        var v = session[k];
        if (k === "images" && Array.isArray(v)) {
            safe[k] = [];
            for (var imj = 0; imj < v.length; imj++) {
                safe[k].push(makeImageMetadataLocalStorageSafe(v[imj], imj));
            }
        } else if (k === "correctedHtml" && typeof v === "string" && v.length > WFT_STRIP_CORRECTED_HTML_MAX) {
            safe[k] = v.substring(0, WFT_STRIP_CORRECTED_HTML_MAX);
            safe.correctedHtmlRemovedForStorage = true;
        } else if (k === "correctedMarkup" && typeof v === "string" && v.length > WFT_STRIP_MARKUP_MAX) {
            safe[k] = v.substring(0, WFT_STRIP_MARKUP_MAX);
            safe.correctedMarkupTruncatedForStorage = true;
        } else if (k === "originalText" && typeof v === "string" && v.length > WFT_STRIP_ORIGINAL_TEXT_MAX) {
            safe[k] = v.substring(0, WFT_STRIP_ORIGINAL_TEXT_MAX);
            safe.originalTextTruncatedForStorage = true;
        } else {
            safe[k] = v;
        }
    }
    return safe;
}

function makePortfolioLocalStorageSafe(data) {
    if (!data) { return data; }
    if (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode()) {
        return data;
    }
    var safe = Object.create(null);
    var keys = Object.keys(data);
    for (var pk = 0; pk < keys.length; pk++) {
        var k = keys[pk];
        var v = data[k];
        if (k === "_meta") {
            safe[k] = v;
        } else if (v && typeof v === "object" && v.sessions) {
            safe[k] = { sessions: [] };
            if (v.studentId) safe[k].studentId = v.studentId;
            for (var pj = 0; pj < v.sessions.length; pj++) {
                safe[k].sessions.push(makeSessionLocalStorageSafe(v.sessions[pj]));
            }
        } else {
            safe[k] = v;
        }
    }
    return safe;
}

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 2
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 3 — IMAGE COMPRESSION BEFORE DRIVE UPLOAD
// ═══════════════════════════════════════════════════════════════════════════

var WFT_IMAGE_FULL_MAX_WIDTH = 1600;
var WFT_IMAGE_FULL_JPEG_QUALITY = 0.78;

function loadImageElementFromDataUrl(dataUrl, callback) {
    var img = new Image();
    img.onload = function() { callback(null, img); };
    img.onerror = function() { callback(new Error("Failed to load image from data URL"), null); };
    if (dataUrl && dataUrl.indexOf("data:") === 0) {
        img.src = dataUrl;
    } else {
        callback(new Error("Invalid data URL"), null);
    }
}

function resizeImageDataUrlToBlob(dataUrl, options, callback) {
    options = options || {};
    var maxWidth = options.maxWidth || WFT_IMAGE_FULL_MAX_WIDTH;
    var quality = options.quality || WFT_IMAGE_FULL_JPEG_QUALITY;
    var outputType = options.outputType || "image/jpeg";

    loadImageElementFromDataUrl(dataUrl, function(err, img) {
        if (err) {
            try { var fb = dataUrlToBlob(dataUrl); callback(null, fb); }
            catch (e2) { callback(err, null); }
            return;
        }
        try {
            var origW = img.naturalWidth || img.width;
            var origH = img.naturalHeight || img.height;
            var targetW = origW;
            var targetH = origH;
            if (origW > maxWidth) {
                var ratio = maxWidth / origW;
                targetW = maxWidth;
                targetH = Math.round(origH * ratio);
            }
            var canvas = document.createElement("canvas");
            canvas.width = targetW;
            canvas.height = targetH;
            var ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, targetW, targetH);
            canvas.toBlob(function(blob) {
                if (blob) { callback(null, blob); }
                else {
                    var dataUrlOut = canvas.toDataURL(outputType, quality);
                    try { callback(null, dataUrlToBlob(dataUrlOut)); }
                    catch (e3) { callback(new Error("canvas.toBlob failed"), null); }
                }
            }, outputType, quality);
        } catch (e) {
            try { callback(null, dataUrlToBlob(dataUrl)); }
            catch (e2) { callback(e, null); }
        }
    });
}

function compressPortfolioImageForDrive(image, callback) {
    if (!image || !image.dataUrl) { callback(new Error("No image data URL"), null); return; }
    resizeImageDataUrlToBlob(image.dataUrl, {
        maxWidth: WFT_IMAGE_FULL_MAX_WIDTH,
        quality: WFT_IMAGE_FULL_JPEG_QUALITY,
        outputType: "image/jpeg"
    }, callback);
}

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 3
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 6 — PORTFOLIO INDEX
// ═══════════════════════════════════════════════════════════════════════════

var wftPortfolioIndexRevision = 0;
var wftPortfolioIndexDirty = false;

function markWftPortfolioIndexDirty(reason) {
    if (!WFT_PORTFOLIO_INDEX_V1 || (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode())) { return; }
    wftPortfolioIndexRevision += 1;
    // shortcut: failed hint writes retry in this tab; add durable revision storage if reload retry is required.
    wftPortfolioIndexDirty = true;
    try {
        var settings = readWftRequiredStorage("wft_settings");
        settings._indexDirty = true;
        settings._indexDirtyReason = reason || "portfolio-change";
        settings._indexDirtyAt = new Date().toISOString();
        wftLocal.setItem("wft_settings", JSON.stringify(settings));
    } catch (e) {
        wftDebugWarn("[PortfolioIndex] Failed to mark dirty:", e);
    }
}

function isWftPortfolioIndexDirty() {
    if (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode()) { return false; }
    if (wftPortfolioIndexDirty) { return true; }
    try {
        return readWftRequiredStorage("wft_settings")._indexDirty === true;
    } catch (e) {
        wftDebugWarn("[PortfolioIndex] Could not read dirty hint; retry required:", e);
        return true;
    }
}

function clearWftPortfolioIndexDirty(snapshot) {
    if (!snapshot || (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode())) { return false; }
    // An old upload cannot acknowledge writing changed while it was in flight.
    wftPortfolioIndexDirty = true;
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
    preflightWftRequiredStorage();
    var settings = readWftRequiredStorage("wft_settings");
    if (snapshot.revision !== wftPortfolioIndexRevision || snapshot.dirtyAt !== settings._indexDirtyAt ||
        snapshot.portfolioHash !== getPortfolioFingerprint(getLocalPortfolioSnapshot())) {
        wftSyncState.needsSyncAfterCurrent = true;
        return false;
    }
    delete settings._indexDirty;
    delete settings._indexDirtyReason;
    delete settings._indexDirtyAt;
    wftLocal.setItem("wft_settings", JSON.stringify(settings));
    wftPortfolioIndexDirty = false;
    return true;
}

function buildPortfolioIndexFromPortfolio(portfolio) {
    var index = {
        schemaVersion: 1,
        format: "portfolio-index-v1",
        updatedAt: new Date().toISOString(),
        source: "legacy-wft-portfolio",
        students: Object.create(null)
    };

    if (!portfolio) { return index; }
    var names = Object.keys(portfolio).filter(isWftPortfolioStudentKey);

    for (var pi = 0; pi < names.length; pi++) {
        var name = names[pi];
        var studentData = portfolio[name];
        if (!studentData || (!studentData.sessions && !Array.isArray(studentData))) { continue; }

        var sessions = Array.isArray(studentData) ? studentData : (studentData.sessions || []);
        var studentId = studentData.studentId || "";

        if (!studentId && WFT_STUDENT_ID_MAP_V1) {
            try {
                var settings = getRawSettings ? getRawSettings() : {};
                if (settings.studentIdMap && Object.prototype.hasOwnProperty.call(settings.studentIdMap, name)) {
                    studentId = settings.studentIdMap[name];
                }
            } catch (e) {}
        }

        var summary = summarizeSessions(sessions);

        var studentFileId = "";
        var cacheKey = "wft_drive_student_file_" + (studentId || sanitizeStudentIdPart(name));
        try { studentFileId = wftLocal.getItem(cacheKey) || ""; } catch (e) {}

        index.students[studentId || name] = {
            studentId: studentId || "",
            displayName: name,
            legacyNameKey: name,
            sessionCount: sessions.length,
            latestSessionAt: summary.latestSessionAt,
            averageScore: summary.averageScore,
            studentFileId: studentFileId,
            studentFileEtag: "",
            hasUnloadedDetails: true
        };
    }

    return index;

    function summarizeSessions(sessions) {
        var latestSessionAt = "";
        var totalScore = 0;
        var scorableCount = 0;
        for (var pj = 0; pj < sessions.length; pj++) {
            var s = sessions[pj];
            if (s.createdAt && (!latestSessionAt || Date.parse(s.createdAt) > Date.parse(latestSessionAt))) {
                latestSessionAt = s.createdAt;
            }
            var score = Object.prototype.hasOwnProperty.call(s, "overall") ? s.overall : s.overallScore;
            if (typeof score === "string" && score.trim()) { score = Number(score); }
            if (typeof score === "number" && isFinite(score)) {
                totalScore += score;
                scorableCount += 1;
            }
        }
        return { latestSessionAt: latestSessionAt, averageScore: scorableCount > 0 ? Math.round(totalScore / scorableCount) : null };
    }
}

function savePortfolioIndexToDrive(index, callback) {
    var filename = "portfolio-index.json";
    var snapshot, connection;
    function finish(err, fileId) {
        try {
            if (err) { throw err; }
            if (typeof fileId !== "string" || !fileId) { throw new Error("Portfolio index upload did not return a Drive file ID."); }
            if (!isCurrentWftGoogleAuthOperation(connection)) { throw new Error("Google connection changed during portfolio index upload; retry required."); }
            setCachedWftDriveFileId(filename, fileId);
            clearWftPortfolioIndexDirty(snapshot);
            updateWftStorageMeta("patch-6-index", "saved");
        } catch (e) {
            wftDebugWarn("[PortfolioIndex] Drive save failed:", e);
            if (callback) { callback(e, null); }
            return;
        }
        if (callback) { callback(null, fileId); }
    }
    try {
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        if (!WFT_PORTFOLIO_INDEX_V1 || isWftStorageSafeMode() || !navigator.onLine || !driveAccessToken || !isWftTokenValid()) {
            throw new Error("Portfolio index was not uploaded; reconnect and retry when online.");
        }
        preflightWftRequiredStorage();
        var portfolio = getLocalPortfolioSnapshot();
        if (stableStringify(index.students) !== stableStringify(buildPortfolioIndexFromPortfolio(portfolio).students)) {
            throw new Error("Portfolio index snapshot is out of date; rebuild and retry.");
        }
        snapshot = { revision: wftPortfolioIndexRevision, portfolioHash: getPortfolioFingerprint(portfolio), dirtyAt: readWftRequiredStorage("wft_settings")._indexDirtyAt };
        connection = captureWftGoogleAuthOperation();
        if (typeof uploadWftJsonFilePromise === "function") {
            uploadWftJsonFilePromise(filename, index).then(function(fileId) { finish(null, fileId); }, function(err) { finish(err, null); });
        } else if (typeof saveFileToDrive === "function") {
            saveFileToDrive(filename, JSON.stringify(index, null, 2), "application/json", finish);
        } else { throw new Error("Portfolio index upload is unavailable; retry required."); }
    } catch (e) {
        finish(e, null);
    }
}

function loadPortfolioIndexFromDrive(callback) {
    if (!WFT_PORTFOLIO_INDEX_V1) {
        if (callback) { callback(null, null); }
        return;
    }
    if (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode()) {
        if (callback) { callback(null, null); }
        return;
    }

    var cachedFileId = "";
    try { cachedFileId = getCachedWftDriveFileId("portfolio-index.json") || ""; } catch (e) {}

    if (cachedFileId && typeof downloadWftJsonFilePromise === "function") {
        downloadWftJsonFilePromise(cachedFileId, 'index')
            .then(function(data) {
                if (data && data.format === "portfolio-index-v1") {
                    wftDebugLog("[PortfolioIndex] Loaded from Drive");
                    callback(null, data);
                } else {
                    callback(null, null);
                }
            })
            .catch(function(err) {
                wftDebugWarn("[PortfolioIndex] Drive load failed, will rebuild:", err);
                callback(err, null);
            });
    } else {
        if (typeof findWftFilesByNamePromise === "function" && typeof isWftTokenValid === "function" && isWftTokenValid()) {
            findWftFilesByNamePromise("portfolio-index.json")
                .then(function(files) {
                    if (!(files && files.length > 0)) return null;
                    var canonical = (typeof chooseCanonicalWftFile === "function") ? chooseCanonicalWftFile(files) : files[0];
                    var fileId = canonical && canonical.id ? canonical.id : "";
                    if (!fileId) return null;
                    try { setCachedWftDriveFileId("portfolio-index.json", fileId); } catch (e) {}
                    if (typeof updateDuplicateSyncMaintenanceFromFiles === "function") {
                        try { updateDuplicateSyncMaintenanceFromFiles("portfolio-index.json", files); } catch (e2) {}
                    }
                    if (typeof downloadWftJsonFilePromise === "function") {
                        return downloadWftJsonFilePromise(fileId, 'index');
                    }
                    return null;
                })
                .then(function(data) {
                    if (data && data.format === "portfolio-index-v1") {
                        callback(null, data);
                    } else {
                        callback(null, null);
                    }
                })
                .catch(function(err) {
                    callback(err, null);
                });
        } else {
            callback(null, null);
        }
    }
}

function assignMissingPortfolioIndexStudentIds(index) {
    var indexNames = Object.keys(index.students);
    for (var ri = 0; ri < indexNames.length; ri++) {
        var entry = index.students[indexNames[ri]];
        if (!entry.studentId) {
            try { entry.studentId = getOrCreateStudentId(entry.displayName); } catch (e) {}
        }
    }
}

function rebuildPortfolioIndex(callback) {
    if (!WFT_PORTFOLIO_INDEX_V1) {
        if (callback) { callback(null, null); }
        return;
    }
    if (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode()) {
        if (callback) { callback(null, null); }
        return;
    }

    var portfolio;
    try { portfolio = getLocalPortfolioSnapshot(); }
    catch (e) {
        wftDebugError("[PortfolioIndex] Failed to get portfolio:", e);
        if (callback) { callback(e, null); }
        return;
    }

    var index = buildPortfolioIndexFromPortfolio(portfolio);

    if (WFT_STUDENT_ID_MAP_V1) {
        assignMissingPortfolioIndexStudentIds(index);
        index = buildPortfolioIndexFromPortfolio(portfolio);
    }

    savePortfolioIndexToDrive(index, function(err, fileId) {
        if (err) {
            wftDebugWarn("[PortfolioIndex] Rebuild — Drive save failed:", err);
        } else {
            updateWftStorageMeta("patch-6-index", "rebuilt");
            wftDebugLog("[PortfolioIndex] Rebuilt successfully, fileId:", fileId);
        }
        if (callback) { callback(err, index); }
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 6
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
function renderStorageHealthSummaryLines(summaryEl, lines) {
    if (!summaryEl) { return; }
    summaryEl.textContent = "";
    for (var i = 0; i < lines.length; i++) {
        if (i > 0) { summaryEl.appendChild(document.createElement("br")); }
        var line = String(lines[i] || "");
        var parts = line.split(/<b>|<\/b>/);
        for (var p = 0; p < parts.length; p++) {
            if (!parts[p]) { continue; }
            if (p % 2 === 1) {
                var strong = document.createElement("strong");
                strong.textContent = parts[p];
                summaryEl.appendChild(strong);
            } else {
                summaryEl.appendChild(document.createTextNode(parts[p]));
            }
        }
    }
}

// PATCH 13 — STORAGE & SYNC HEALTH UI
// ═══════════════════════════════════════════════════════════════════════════

function refreshStorageHealthUI() {
    if (!WFT_STORAGE_HEALTH_UI_V1) {
        var section = document.getElementById("storageHealthSection");
        if (section) { section.style.display = "none"; }
        return;
    }

    var section = document.getElementById("storageHealthSection");
    if (section) { section.style.display = "block"; }

    var safeMode = isWftStorageSafeMode();
    var meta = getWftStorageMeta();
    var lsSize = estimateLocalStorageSize();

    var lines = [];
    lines.push("Storage mode: <b>" + meta.activePortfolioFormat.replace(/-/g, " ") + "</b>");
    lines.push("Safe mode: <b>" + (safeMode ? "ON (" + meta.safeModeReason + ")" : "off") + "</b>");
    lines.push("localStorage est. size: <b>" + formatWftBytes(lsSize) + "</b>");
    lines.push("IndexedDB: <b>" + (checkIndexedDbAvailable() ? "available" : "unavailable") + "</b>");

    // Portfolio index status
    var indexDirty = isWftPortfolioIndexDirty();
    lines.push("Portfolio index: <b>" + (WFT_PORTFOLIO_INDEX_V1 ? (indexDirty ? "dirty" : "clean") : "disabled") + "</b>");

    // Cached data counts
    var portfolio = null;
    try { portfolio = getPortfolioData(); } catch (e) {}
    if (portfolio) {
        var names = Object.keys(portfolio).filter(isWftPortfolioStudentKey);
        var totalSessions = 0;
        for (var hi = 0; hi < names.length; hi++) {
            var sd = portfolio[names[hi]];
            if (sd && sd.sessions) { totalSessions += sd.sessions.length; }
        }
        lines.push("Cached students: <b>" + names.length + "</b>, sessions: <b>" + totalSessions + "</b>");
    }

    // Last sync info
    if (typeof wftSyncState !== "undefined" && wftSyncState) {
        if (wftSyncState.lastSyncAt) {
            lines.push("Last Drive sync: <b>" + formatWftRelativeTime(wftSyncState.lastSyncAt) + "</b>");
        } else {
            lines.push("Last Drive sync: <b>never</b>");
        }
    }

    // Last index rebuild
    var lastPatch = meta.lastSuccessfulPatch || "";
    if (lastPatch.indexOf("patch-6") !== -1) {
        lines.push("Last index rebuild: <b>" + formatWftRelativeTime(meta.updatedAt) + "</b>");
    }

    lines.push("Active source of truth: <b>" + meta.activePortfolioFormat.replace(/-/g, " ") + "</b>");

    var summaryEl = document.getElementById("storageHealthSummary");
    if (summaryEl) {
        renderStorageHealthSummaryLines(summaryEl, lines);
    }

    // Update safe mode button
    var btnSafe = document.getElementById("btnSafeMode");
    if (btnSafe) {
        btnSafe.textContent = safeMode ? "Exit Safe Mode" : "Enter Safe Mode";
    }
}

function estimateLocalStorageSize() {
    var total = 0;
    try {
        for (var key of wftLocal.keys()) {
            var value = wftLocal.getItem(key);
            total += (key ? key.length : 0) + (value ? value.length : 0);
        }
    } catch (e) {}
    return total * 2; // UTF-16 = ~2 bytes per char
}

function formatWftBytes(bytes) {
    if (bytes < 1024) { return bytes + " B"; }
    if (bytes < 1024 * 1024) { return (bytes / 1024).toFixed(1) + " KB"; }
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

function formatWftRelativeTime(isoString) {
    if (!isoString) { return "unknown"; }
    try {
        var diff = Date.now() - new Date(isoString).getTime();
        var seconds = Math.floor(diff / 1000);
        if (seconds < 60) { return seconds + "s ago"; }
        var minutes = Math.floor(seconds / 60);
        if (minutes < 60) { return minutes + "m ago"; }
        var hours = Math.floor(minutes / 60);
        if (hours < 24) { return hours + "h ago"; }
        var days = Math.floor(hours / 24);
        return days + "d ago";
    } catch (e) {
        return isoString;
    }
}

function checkIndexedDbAvailable() {
    try {
        return typeof indexedDB !== "undefined" && !!window.indexedDB;
    } catch (e) {
        return false;
    }
}

async function clearWftLocalCache() {
    if (typeof wftReports !== 'undefined' && wftReports) {
        if (await wftConfirm('Clear the optional cache? Reports and their photos stay on this device.')!==true) return false;
        try {
            await wftReports.flush();
            await WftIndexedDb.clearAll(()=>wftReports.guard());
            wftReports.guard();
            refreshStorageHealthUI();
            return true;
        } catch(e) { portfolioNotice('Cache clear failed. '+e.message, 'recovery'); return false; }
    }
    var previous, localMutationStarted = false, clearingStarted = false;
    var auth = captureWftGoogleAuthOperation();
    var watched = ['wft_portfolio', 'wft_storage_meta', 'wft_portfolio_upload', PENDING_PORTFOLIO_SYNC_KEY, 'wft_deletions'];
    function assertReviewed() {
        if (wftWorkspaceLocked || !isCurrentWftGoogleAuthOperation(auth) ||
            watched.some(function(key) { return wftLocal.getItem(key) !== previous[key]; })) {
            throw new Error('The class or its saved work changed. Review the latest work before clearing the cache.');
        }
    }
    try {
        previous = {};
        watched.forEach(function(key) { previous[key] = wftLocal.getItem(key); });
        var decision = await wftConfirm('Clear the local portfolio and cached photos? Drive files stay on Drive.\n\n' +
            'This deletes local-only portfolio entries and photos, including unsynced saves waiting for Drive. Drafts and reports still waiting for you to press Save are kept.\n\n' +
            'Check every open tab. Download and verify an Emergency Backup before clearing.', {
            title: 'Clear Local Cache', confirmText: 'Clear Cache', alternativeText: 'Download Emergency Backup', danger: true
        });
        if (decision === 'alternative' && !wftWorkspaceLocked) return downloadWftEmergencyBackup();
        if (decision !== true) return;
        assertReviewed();
        if (wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        preflightWftRequiredStorage();
        getLocalPortfolioSnapshot();
        if (typeof WftIndexedDb !== 'undefined' && WftIndexedDb.clearAll) {
            await WftIndexedDb.clearAll(function() { assertReviewed(); clearingStarted = true; });
        }
        if (wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        assertReviewed();
        localMutationStarted = true;
        wftLocal.removeItem("wft_portfolio");
        wftLocal.removeItem("wft_storage_meta");
        wftDebugLog("[StorageHealth] Local cache cleared");
    } catch (e) {
        var rollback = localMutationStarted && { wft_portfolio: previous.wft_portfolio, wft_storage_meta: previous.wft_storage_meta };
        if (rollback && !restoreWftStudentChangeStorage(rollback)) {
            wftStudentChangeRecovery = rollback;
            e = getWftStudentChangeRecoveryError();
        }
        wftDebugWarn("[StorageHealth] Failed to clear localStorage:", e);
        alert((clearingStarted || localMutationStarted
            ? 'Local cache could not be completely cleared. Some cache data may already have been removed. '
            : 'Local cache could not be cleared. ') + e.message);
        return false;
    }

    reconcileSavedReport();
    refreshChangedPortfolio();
    refreshStorageHealthUI();
    alert("Local cache cleared. Sync with Google Drive to restore saved entries.");
    return true;
}


// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 13
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 4 — ASYNC PORTFOLIO ACCESS WRAPPERS
// ═══════════════════════════════════════════════════════════════════════════

function loadPortfolioAsync() {
    return Promise.resolve().then(function() { return getLocalPortfolioSnapshot(); });
}

function savePortfolioAsync(portfolio) {
    return Promise.resolve().then(function() { return savePortfolioData(portfolio); });
}

function loadStudentPortfolioAsync(studentNameOrId) {
    return loadPortfolioAsync().then(function(portfolio) {
        if (portfolio[studentNameOrId]) {
            return portfolio[studentNameOrId];
        }
        if ((WFT_STUDENT_ID_MAP_V1 || getRawSettings().studentIdentityVersion === 2)) {
            var settings = readWftRequiredStorage('wft_settings');
            if (settings.studentIdMap) {
                var keys = Object.keys(settings.studentIdMap);
                for (var lsi = 0; lsi < keys.length; lsi++) {
                    if (settings.studentIdMap[keys[lsi]] === studentNameOrId) {
                        return portfolio[keys[lsi]] || { sessions: [] };
                    }
                }
            }
        }
        return { sessions: [] };
    });
}

function saveStudentPortfolioAsync(studentNameOrId, studentData) {
    return Promise.resolve().then(function() {
        // Keep the local read and write together so concurrent student saves retain each other.
        var portfolio = getLocalPortfolioSnapshot();
        var targetKey = studentNameOrId;
        if ((WFT_STUDENT_ID_MAP_V1 || getRawSettings().studentIdentityVersion === 2) && !portfolio[studentNameOrId]) {
            var settings = readWftRequiredStorage('wft_settings');
            if (settings.studentIdMap) {
                var keys = Object.keys(settings.studentIdMap);
                for (var ssi = 0; ssi < keys.length; ssi++) {
                    if (settings.studentIdMap[keys[ssi]] === studentNameOrId) {
                        targetKey = keys[ssi];
                        break;
                    }
                }
            }
        }
        portfolio[targetKey] = studentData;
        return savePortfolioData(portfolio);
    });
}

function renderStudentPortfolioAsync(studentName) {
    if (!WFT_ASYNC_PORTFOLIO_ACCESS_V1 || (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode())) {
        renderStudentPortfolio();
        return Promise.resolve();
    }

    var name = studentName || (typeof getActivePortfolioStudentName === "function" ? getActivePortfolioStudentName() : "");

    return loadStudentPortfolioAsync(name).then(function(studentData) {
        try {
            var sel = document.getElementById("portfolioStudentSelect");
            if (sel && name && sel.value !== name) { sel.value = name; }
            renderStudentPortfolio._asyncStudentData = studentData || { sessions: [] };
            renderStudentPortfolio._syncRender = true;
            renderStudentPortfolio();
        } catch (e) {
            wftDebugError("[AsyncPortfolio] renderStudentPortfolio failed:", e);
        } finally {
            renderStudentPortfolio._syncRender = false;
            renderStudentPortfolio._asyncStudentData = null;
        }
    });
}


// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 4
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 5 — INDEXEDDB LOCAL CACHE
// ═══════════════════════════════════════════════════════════════════════════

var WftIndexedDb = {
    dbName: wftStoragePrefix + "wft-cache",
    version: 1,
    db: null,
    _ready: false,

    open: function() {
        var self = this;
        return new Promise(function(resolve, reject) {
            if (self.db && self._ready) {
                resolve(self.db);
                return;
            }
            if (!window.indexedDB) {
                wftDebugWarn("[IndexedDB] Not available — using localStorage fallback");
                reject(new Error("IndexedDB not available"));
                return;
            }
            var request = indexedDB.open(self.dbName, self.version);
            request.onupgradeneeded = function(event) {
                var db = event.target.result;
                if (!db.objectStoreNames.contains("metadata")) {
                    db.createObjectStore("metadata", { keyPath: "key" });
                }
                if (!db.objectStoreNames.contains("portfolioIndex")) {
                    db.createObjectStore("portfolioIndex", { keyPath: "id" });
                }
                if (!db.objectStoreNames.contains("studentPortfolios")) {
                    db.createObjectStore("studentPortfolios", { keyPath: "studentId" });
                }
                if (!db.objectStoreNames.contains("thumbnails")) {
                    db.createObjectStore("thumbnails", { keyPath: "imageId" });
                }
                if (!db.objectStoreNames.contains("syncQueue")) {
                    db.createObjectStore("syncQueue", { keyPath: "id", autoIncrement: true });
                }
            };
            request.onsuccess = function(event) {
                self.db = event.target.result;
                self._ready = true;
                wftDebugLog("[IndexedDB] Database opened");
                resolve(self.db);
            };
            request.onerror = function(event) {
                wftDebugError("[IndexedDB] Failed to open:", event.target.error);
                self._ready = false;
                reject(event.target.error);
            };
            request.onblocked = function() {
                wftDebugWarn("[IndexedDB] Database blocked");
                reject(new Error("Database blocked"));
            };
        });
    },

    get: function(storeName, key) {
        var self = this;
        return self.open().then(function(db) {
            return new Promise(function(resolve, reject) {
                try {
                    var tx = db.transaction(storeName, "readonly");
                    var store = tx.objectStore(storeName);
                    var req = store.get(key);
                    tx.oncomplete = function() { resolve(req.result); };
                    tx.onabort = function() { reject(tx.error || new Error("IndexedDB read aborted")); };
                    req.onerror = function() { reject(req.error); };
                } catch (e) { reject(e); }
            });
        });
    },

    put: function(storeName, value) {
        var self = this;
        return self.open().then(function(db) {
            return new Promise(function(resolve, reject) {
                try {
                    var tx = db.transaction(storeName, "readwrite");
                    var store = tx.objectStore(storeName);
                    var req = store.put(value);
                    tx.oncomplete = function() { resolve(req.result); };
                    tx.onabort = function() { reject(tx.error || new Error("IndexedDB write aborted")); };
                    req.onerror = function() { reject(req.error); };
                } catch (e) { reject(e); }
            });
        });
    },

    delete: function(storeName, key) {
        var self = this;
        return self.open().then(function(db) {
            return new Promise(function(resolve, reject) {
                try {
                    var tx = db.transaction(storeName, "readwrite");
                    var store = tx.objectStore(storeName);
                    var req = store.delete(key);
                    tx.oncomplete = function() { resolve(); };
                    tx.onabort = function() { reject(tx.error || new Error("IndexedDB delete aborted")); };
                    req.onerror = function() { reject(req.error); };
                } catch (e) { reject(e); }
            });
        });
    },

    getAll: function(storeName) {
        var self = this;
        return self.open().then(function(db) {
            return new Promise(function(resolve, reject) {
                try {
                    var tx = db.transaction(storeName, "readonly");
                    var store = tx.objectStore(storeName);
                    var req = store.getAll();
                    tx.oncomplete = function() { resolve(req.result || []); };
                    tx.onabort = function() { reject(tx.error || new Error("IndexedDB read aborted")); };
                    req.onerror = function() { reject(req.error); };
                } catch (e) { reject(e); }
            });
        });
    },

    clear: function(storeName) {
        var self = this;
        return self.open().then(function(db) {
            return new Promise(function(resolve, reject) {
                try {
                    var tx = db.transaction(storeName, "readwrite");
                    var store = tx.objectStore(storeName);
                    var req = store.clear();
                    tx.oncomplete = function() { resolve(); };
                    tx.onabort = function() { reject(tx.error || new Error("IndexedDB clear aborted")); };
                    req.onerror = function() { reject(req.error); };
                } catch (e) { reject(e); }
            });
        });
    },

    clearAll: function(beforeClear) {
        var self = this;
        return self.open().then(function(db) {
            if (beforeClear) beforeClear();
            var storeNames = [];
            for (var sni = 0; sni < db.objectStoreNames.length; sni++) {
                storeNames.push(db.objectStoreNames[sni]);
            }
            return new Promise(function(resolve, reject) {
                var tx = db.transaction(storeNames, "readwrite");
                tx.oncomplete = function() { resolve(); };
                tx.onabort = function() { reject(tx.error || new Error("IndexedDB cache clear aborted")); };
                try {
                    for (var sn = 0; sn < storeNames.length; sn++) tx.objectStore(storeNames[sn]).clear();
                } catch (e) {
                    tx.abort();
                    reject(e);
                }
            });
        });
    },

    isReady: function() {
        return this._ready && !!this.db;
    }
};

var WftStorage = {
    isReady: false,
    mode: "localStorage",

    init: function() {
        var self = this;
        if (!WFT_INDEXEDDB_CACHE_V1 || (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode())) {
            self.mode = "localStorage";
            self.isReady = false;
            return Promise.resolve(self);
        }
        return WftIndexedDb.open().then(function() {
            self.mode = "indexeddb";
            self.isReady = true;
            wftDebugLog("[WftStorage] Initialized in indexeddb mode");
        }).catch(function(err) {
            self.mode = "localStorage";
            self.isReady = true;
            wftDebugWarn("[WftStorage] IndexedDB init failed, using localStorage fallback:", err);
        });
    },

    getPortfolioIndex: function() {
        if (this.mode === "indexeddb" && WFT_INDEXEDDB_CACHE_V1 && !isWftStorageSafeMode()) {
            return WftIndexedDb.get("portfolioIndex", "current").catch(function() { return null; });
        }
        return Promise.resolve(null);
    },

    savePortfolioIndex: function(index) {
        if (this.mode === "indexeddb" && WFT_INDEXEDDB_CACHE_V1 && !isWftStorageSafeMode()) {
            var record = { id: "current", data: index, updatedAt: new Date().toISOString() };
            return WftIndexedDb.put("portfolioIndex", record).catch(function() {});
        }
        return Promise.resolve();
    },

    getStudentPortfolio: function(studentId) {
        if (this.mode === "indexeddb" && WFT_INDEXEDDB_CACHE_V1 && !isWftStorageSafeMode()) {
            return WftIndexedDb.get("studentPortfolios", studentId).catch(function() { return null; });
        }
        return Promise.resolve(null);
    },

    saveStudentPortfolio: function(studentId, data) {
        if (this.mode === "indexeddb" && WFT_INDEXEDDB_CACHE_V1 && !isWftStorageSafeMode()) {
            var record = { studentId: studentId, data: data, cachedAt: new Date().toISOString() };
            return WftIndexedDb.put("studentPortfolios", record).catch(function() {});
        }
        return Promise.resolve();
    },

    getMetadata: function(key) {
        if (this.mode === "indexeddb" && WFT_INDEXEDDB_CACHE_V1 && !isWftStorageSafeMode()) {
            return WftIndexedDb.get("metadata", key).then(function(record) {
                return record ? record.value : null;
            }).catch(function() { return null; });
        }
        return Promise.resolve(null);
    },

    setMetadata: function(key, value) {
        if (this.mode === "indexeddb" && WFT_INDEXEDDB_CACHE_V1 && !isWftStorageSafeMode()) {
            var record = { key: key, value: value, updatedAt: new Date().toISOString() };
            return WftIndexedDb.put("metadata", record).catch(function() {});
        }
        return Promise.resolve();
    }
};

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 5
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 7 — STUDENT ID MAP
// ═══════════════════════════════════════════════════════════════════════════

function getStudentRecordByName(name, settings) {
    try {
        settings = settings || (getRawSettings ? getRawSettings() : {});
        if (!settings.studentRecords) { return null; }
        for (var sri = 0; sri < settings.studentRecords.length; sri++) {
            var rec = settings.studentRecords[sri];
            if (rec.displayName === name) { return rec; }
            if (rec.legacyNameKeys && rec.legacyNameKeys.indexOf(name) !== -1) { return rec; }
        }
    } catch (e) {}
    return null;
}

function getStudentRecordById(studentId) {
    try {
        var settings = getRawSettings ? getRawSettings() : {};
        if (!settings.studentRecords) { return null; }
        for (var sri = 0; sri < settings.studentRecords.length; sri++) {
            if (settings.studentRecords[sri].studentId === studentId) { return settings.studentRecords[sri]; }
        }
    } catch (e) {}
    return null;
}

function ensureStudentRecordsForRoster() {
    if (!WFT_STUDENT_ID_MAP_V1) { return; }
    if (typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode()) { return; }

    try {
        var settings = readWftRequiredStorage('wft_settings');
        if (!settings.studentRecords) { settings.studentRecords = []; }
        settings.studentIdMap = Object.assign(Object.create(null), settings.studentIdMap || {});

        var rosterStudents = [];
        try {
            if (typeof loadStudents === "function") { loadStudents(); }
            if (typeof students !== "undefined" && Array.isArray(students)) {
                rosterStudents = students.slice(0);
            }
        } catch (e) {
            rosterStudents = [];
        }

        try {
            var portfolio = getPortfolioData();
            var pNames = Object.keys(portfolio).filter(isWftPortfolioStudentKey);
            for (var pni = 0; pni < pNames.length; pni++) {
                if (rosterStudents.indexOf(pNames[pni]) === -1) { rosterStudents.push(pNames[pni]); }
            }
        } catch (e) {}

        for (var i = 0; i < rosterStudents.length; i++) {
            var name = rosterStudents[i];
            if (!settings.studentIdMap[name]) {
                settings.studentIdMap[name] = createStableStudentId(name, settings.studentIdMap);
            }
            var rec = getStudentRecordByName(name, settings);
            if (!rec) {
                settings.studentRecords.push({
                    studentId: settings.studentIdMap[name],
                    displayName: name,
                    legacyNameKeys: [name],
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                });
            }
        }

        if (typeof saveSettingsToLocalStorage === "function") {
            saveSettingsToLocalStorage(settings);
        }
    } catch (e) {
        wftDebugWarn("[StudentIdMap] ensureStudentRecordsForRoster failed:", e.message);
    }
}
function resolveStudentPortfolioKey(studentNameOrId) {
    var portfolio = getLocalPortfolioSnapshot();
    if (portfolio[studentNameOrId]) { return studentNameOrId; }

    if ((WFT_STUDENT_ID_MAP_V1 || getRawSettings().studentIdentityVersion === 2)) {
        var settings = readWftRequiredStorage('wft_settings');
        if (settings.studentIdMap) {
            var keys = Object.keys(settings.studentIdMap);
            for (var rk = 0; rk < keys.length; rk++) {
                if (settings.studentIdMap[keys[rk]] === studentNameOrId) {
                    return keys[rk];
                }
            }
        }
    }
    return studentNameOrId;
}

function updateStudentRecordOnRename(oldName, newName, settings) {
    if (settings.studentIdentityVersion === 2) return; // Transferred by the roster transaction.
    if (!WFT_STUDENT_ID_MAP_V1) return;
    settings.studentIdMap = Object.assign(Object.create(null), settings.studentIdMap || {});
    if (!settings.studentRecords) settings.studentRecords = [];
    var studentId = settings.studentIdMap[oldName] || createStableStudentId(oldName, settings.studentIdMap);
    settings.studentIdMap[oldName] = studentId;
    settings.studentIdMap[newName] = studentId;

    var found = false;
    for (var rni = 0; rni < settings.studentRecords.length; rni++) {
        var rec = settings.studentRecords[rni];
        if (rec.studentId === studentId || rec.displayName === oldName) {
            rec.studentId = studentId;
            rec.displayName = newName;
            if (!rec.legacyNameKeys) rec.legacyNameKeys = [];
            if (rec.legacyNameKeys.indexOf(oldName) === -1) rec.legacyNameKeys.push(oldName);
            rec.updatedAt = new Date().toISOString();
            found = true;
            break;
        }
    }
    if (!found) {
        settings.studentRecords.push({
            studentId: studentId,
            displayName: newName,
            legacyNameKeys: [oldName, newName],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        });
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 7
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 9 — PER-STUDENT DRIVE FILES
// ═══════════════════════════════════════════════════════════════════════════

var WFT_DRIVE_STUDENTS_FOLDER_ID_KEY = "wft_drive_students_folder_id";
var WFT_DRIVE_MEDIA_FOLDER_ID_KEY = "wft_drive_media_folder_id";

function getWftDriveFolderId() {
    if (driveFolderId) { return driveFolderId; }
    try { return wftLocal.getItem("wft_drive_folder_id") || ""; } catch (e) {}
    return "";
}

function createWftSubfolder(folderName, parentFolderId) {
    return new Promise(function(resolve, reject) {
        if (typeof parentFolderId !== "string" || !parentFolderId.trim()) { reject(new Error("No parent folder ID")); return; }
        if (!driveAccessToken) { reject(new Error("Not signed in")); return; }
        var metadata = { name: folderName, mimeType: "application/vnd.google-apps.folder", parents: [parentFolderId] };
        var xhr = new XMLHttpRequest();
        xhr.open("POST", "https://www.googleapis.com/drive/v3/files", true);
        xhr.setRequestHeader("Authorization", "Bearer " + driveAccessToken);
        xhr.setRequestHeader("Content-Type", "application/json");
        xhr.onload = function() {
            if (xhr.status >= 200 && xhr.status < 300) {
                try {
                    var folder = JSON.parse(xhr.responseText);
                    if (!folder || typeof folder.id !== "string" || !folder.id.trim()) { reject(new Error("Folder create did not return a Drive folder ID.")); return; }
                    resolve(folder.id);
                }
                catch (e) { reject(new Error("Failed to parse folder response")); }
            } else {
                var parsed = parseWftGoogleApiErrorText(xhr.responseText);
                var error = new Error(parsed.message || "Folder create failed: " + xhr.status);
                error.status = xhr.status; error.reason = parsed.reason; error.raw = parsed.raw;
                reject(error);
            }
        };
        xhr.onerror = function() { reject(new Error("Network error creating folder")); };
        xhr.send(JSON.stringify(metadata));
    });
}

function ensureWftSubfolderPromise(folderName, parentFolderId) {
    if (typeof parentFolderId !== "string" || !parentFolderId.trim()) { return Promise.reject(new Error("No parent folder ID")); }
    return findWftFilesByNameInFolderPromise(folderName, parentFolderId).then(function(files) {
        for (var fi = 0; fi < files.length; fi++) {
            if (files[fi].mimeType === "application/vnd.google-apps.folder") {
                if (typeof files[fi].id !== "string" || !files[fi].id.trim()) { throw new Error("Folder search did not return a Drive folder ID."); }
                return files[fi].id;
            }
        }
        return createWftSubfolder(folderName, parentFolderId);
    });
}

function ensureWftStudentsFolderPromise(connection) {
    connection = connection || captureWftArchiveConnection();
    var cachedId = "";
    try { cachedId = wftLocal.getItem(WFT_DRIVE_STUDENTS_FOLDER_ID_KEY) || ""; } catch (e) {}
    var parentId = getWftDriveFolderId();
    var validation = typeof cachedId === 'string' && cachedId.trim()
        ? wftDriveFetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(cachedId) + "?fields=id,name,mimeType,trashed,parents", undefined, connection)
            .then(function(response) { return response.json(); })
            .then(function(folder) { return !!(folder && folder.id === cachedId && folder.name === 'students' && folder.mimeType === 'application/vnd.google-apps.folder' && folder.trashed === false && Array.isArray(folder.parents) && folder.parents.indexOf(parentId) !== -1); })
            .catch(function(e) { if (e.notFound) return false; throw e; })
        : Promise.resolve(false);
    return validation.then(function(valid) {
        assertWftArchiveConnection(connection);
        if (valid) return cachedId;
        try { wftLocal.removeItem(WFT_DRIVE_STUDENTS_FOLDER_ID_KEY); } catch (e) {}
        return ensureWftSubfolderPromise("students", parentId);
    }).then(function(newId) {
        assertWftArchiveConnection(connection);
        try { wftLocal.setItem(WFT_DRIVE_STUDENTS_FOLDER_ID_KEY, newId); } catch (e) {}
        return newId;
    });
}

function ensureWftMediaFolderPromise() {
    var cachedId = "";
    try { cachedId = wftLocal.getItem(WFT_DRIVE_MEDIA_FOLDER_ID_KEY) || ""; } catch (e) {}
    if (cachedId) { return Promise.resolve(cachedId); }
    return ensureWftSubfolderPromise("media", getWftDriveFolderId()).then(function(newId) {
        try { wftLocal.setItem(WFT_DRIVE_MEDIA_FOLDER_ID_KEY, newId); } catch (e) {}
        return newId;
    });
}

function ensureWftStudentMediaFolderPromise(studentId) {
    var cacheKey = "wft_drive_media_folder_" + studentId;
    var cachedId = "";
    try { cachedId = wftLocal.getItem(cacheKey) || ""; } catch (e) {}

    return ensureWftMediaFolderPromise().then(function(mediaFolderId) {
        if (cachedId) { return cachedId; }
        return ensureWftSubfolderPromise("student-" + studentId, mediaFolderId).then(function(newId) {
            try { wftLocal.setItem(cacheKey, newId); } catch (e) {}
            return newId;
        });
    });
}

function findWftFilesByNameInFolderPromise(filename, folderId) {
    if (!folderId) { return Promise.resolve([]); }
    var query = "name='" + escapeDriveQueryValue(filename) + "'"
        + " and '" + escapeDriveQueryValue(folderId) + "' in parents"
        + " and trashed=false";
    var url = "https://www.googleapis.com/drive/v3/files"
        + "?q=" + encodeURIComponent(query)
        + "&fields=files(id,name,modifiedTime,createdTime,size,mimeType)"
        + "&orderBy=modifiedTime desc";
    return wftDriveFetch(url).then(function(response) { return response.json(); }).then(function(data) {
        return data && data.files ? data.files : [];
    });
}

function saveJsonToDriveFolderPromise(filename, data, folderId) {
    if (typeof folderId !== "string" || !folderId.trim()) { return Promise.reject(new Error("No parent folder ID")); }
    preflightWftRequiredStorage();
    var connection = captureWftArchiveConnection();
    return findWftFilesByNameInFolderPromise(filename, folderId).then(function(files) {
        assertWftArchiveConnection(connection);
        preflightWftRequiredStorage();
        var existing = chooseCanonicalWftFile(files);
        var url = existing && existing.id
            ? "https://www.googleapis.com/upload/drive/v3/files/" + encodeURIComponent(existing.id) + "?uploadType=multipart&fields=id,name,modifiedTime"
            : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime";
        var method = existing && existing.id ? "PATCH" : "POST";
        var boundary = "----WFTStudentFileBoundary" + Date.now();
        var metadata = existing && existing.id ? {} : { name: filename, parents: [folderId], mimeType: "application/json" };
        var body = new Blob([
            "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify(metadata) + "\r\n",
            "--" + boundary + "\r\nContent-Type: application/json\r\n\r\n",
            JSON.stringify(data || {}, null, 2),
            "\r\n--" + boundary + "--"
        ], { type: "multipart/related; boundary=" + boundary });
        return wftDriveFetch(url, {
            method: method,
            headers: { "Content-Type": "multipart/related; boundary=" + boundary },
            body: body
        }).then(function(response) { return response.json(); });
    }).then(function(fileData) {
        assertWftArchiveConnection(connection);
        if (!fileData || typeof fileData.id !== 'string' || !fileData.id.trim()) { throw new Error("Student file upload did not return a Drive file ID."); }
        return fileData;
    });
}

function buildStudentPortfolioFileName(studentId) {
    return "student-" + studentId + ".json";
}

function loadStudentFileFromDrive(studentId, callback) {
    if (!WFT_SPLIT_STUDENT_FILES_V1) { if (callback) { callback(null, null); } return; }
    var connection = captureWftArchiveConnection();
    var filename = buildStudentPortfolioFileName(studentId);
    ensureDriveFolderPromise(connection).then(function() {
        assertWftArchiveConnection(connection);
        return ensureWftStudentsFolderPromise(connection);
    }).then(function(studentsFolderId) {
        assertWftArchiveConnection(connection);
        return findWftFilesByNameInFolderPromise(filename, studentsFolderId);
    }).then(function(files) {
        assertWftArchiveConnection(connection);
        var canonical = chooseCanonicalWftFile(files);
        if (canonical && canonical.id) {
            try { wftLocal.setItem("wft_drive_student_file_" + studentId, canonical.id); } catch (e) {}
            return downloadWftJsonFilePromise(canonical.id, 'student');
        }
        return null;
    }).then(function(data) {
        assertWftArchiveConnection(connection);
        if (data && (data.studentId !== studentId || (data.sessions || []).some(function(session) {
            return session.studentId && session.studentId !== studentId;
        }))) throw new Error("Student portfolio file belongs to a different student.");
        if (data && data.format === "student-portfolio-v1") { callback(null, data); }
        else { callback(null, null); }
    }).catch(function(err) { if (callback) { callback(err, null); } });
}

function saveStudentFileToDrive(studentId, data, callback) {
    if (!WFT_SPLIT_STUDENT_FILES_V1) { if (callback) { callback(null, "feature-disabled"); } return; }
    if (!studentId || data.studentId && data.studentId !== studentId || (data.sessions || []).some(function(session) {
        return session.studentId && session.studentId !== studentId;
    })) {
        if (callback) callback(new Error('Student portfolio file belongs to a different student.'), null);
        return;
    }
    var connection = captureWftArchiveConnection();
    var record = {
        schemaVersion: 1, format: "student-portfolio-v1", studentId: studentId,
        displayName: data.displayName || "", legacyNameKeys: data.legacyNameKeys || [],
        createdAt: data.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
        sessions: data.sessions || []
    };
    var filename = buildStudentPortfolioFileName(studentId);
    ensureDriveFolderPromise(connection).then(function() {
        assertWftArchiveConnection(connection);
        return ensureWftStudentsFolderPromise(connection);
    }).then(function(studentsFolderId) {
        assertWftArchiveConnection(connection);
        return saveJsonToDriveFolderPromise(filename, record, studentsFolderId);
    }).then(function(fileData) {
        assertWftArchiveConnection(connection);
        if (fileData && fileData.id) {
            try { wftLocal.setItem("wft_drive_student_file_" + studentId, fileData.id); } catch (e) {}
        }
        if (callback) { callback(null, fileData && fileData.id ? fileData.id : "saved"); }
    }).catch(function(err) {
        if (callback) { callback(err, null); }
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 9
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 10 — SPLIT-FILE MERGE & DELETION HANDLING
// ═══════════════════════════════════════════════════════════════════════════

function mergeStudentPortfolioFiles(localFile, remoteFile, deletions) {
    if (localFile && remoteFile && localFile.studentId && remoteFile.studentId && localFile.studentId !== remoteFile.studentId) {
        throw new Error('Student IDs do not match. No records were combined.');
    }
    if (!localFile && !remoteFile) { return null; }
    if (!localFile) { return applyDeletionsToFile(remoteFile, deletions); }
    if (!remoteFile) { return applyDeletionsToFile(localFile, deletions); }
    return {
        schemaVersion: 1, format: "student-portfolio-v1",
        studentId: localFile.studentId || remoteFile.studentId,
        displayName: remoteFile.displayName || localFile.displayName,
        legacyNameKeys: mergeWftStringArrays(localFile.legacyNameKeys || [], remoteFile.legacyNameKeys || []),
        createdAt: chooseWftOlderDate(localFile.createdAt, remoteFile.createdAt),
        updatedAt: new Date().toISOString(),
        sessions: mergeStudentSessions(localFile.sessions || [], remoteFile.sessions || [], deletions || {}, localFile.studentId || remoteFile.studentId || "", localFile.displayName || remoteFile.displayName || "")
    };
}

function mergeStudentSessions(localSessions, remoteSessions, deletions, studentId, studentName) {
    var merged = Object.create(null);
    var allSessions = (localSessions || []).concat(remoteSessions || []);
    for (var i = 0; i < allSessions.length; i++) {
        var session = allSessions[i];
        if (!session) { continue; }
        var sessionId = session.id || "";
        if (!sessionId) {
            // Assign an ID before checking the deletion log so all later logic
            // works with one clear session identifier. A previously ID-less
            // legacy session cannot match an old deletion record by ID.
            session.id = createWftId("sess");
            sessionId = session.id;
        }
        var sessionStudentId = session.studentId || studentId || "";
        if (isStudentSessionDeleted(sessionId, sessionStudentId, deletions, session.updatedAt || session.createdAt, session.lamportClock, studentName)) { continue; }
        if (!merged[sessionId]) { merged[sessionId] = session; }
        else { merged[sessionId] = chooseNewerSession(merged[sessionId], session); }
    }
    var result = [];
    var keys = Object.keys(merged);
    for (var j = 0; j < keys.length; j++) { result.push(merged[keys[j]]); }
    result.sort(function(a, b) {
        if (!a.createdAt) { return 1; } if (!b.createdAt) { return -1; }
        if (a.createdAt < b.createdAt) { return 1; } if (a.createdAt > b.createdAt) { return -1; }
        return 0;
    });
    return result;
}

function getWftDeletionRecords(deletions) {
    var clean = normalizeDeletionsData(deletions || {});
    var records = Array.isArray(clean.records) ? clean.records.slice(0) : [];
    var keys = Object.keys(clean.deletedSessions || {});
    for (var i = 0; i < keys.length; i++) {
        var legacy = clean.deletedSessions[keys[i]] || {};
        var legacyRecord = {
            id: legacy.id || keys[i],
            type: legacy.type || "session",
            studentId: legacy.studentId || "",
            studentName: legacy.studentName || "",
            sessionId: legacy.sessionId || "",
            legacyKey: keys[i],
            deletedAt: legacy.deletedAt || clean.updatedAt || "",
            deviceId: legacy.deviceId || "",
            reason: legacy.reason || "teacher_delete"
        };
        if (typeof legacy.lamportClock === "number") { legacyRecord.lamportClock = legacy.lamportClock; }
        records.push(legacyRecord);
    }
    return records;
}

function isStudentSessionDeleted(sessionId, studentId, deletions, sessionUpdatedAt, sessionLamportClock, studentName) {
    if (!deletions || !sessionId) { return false; }
    var records = getWftDeletionRecords(deletions);
    var sessionUpdateMs = (sessionUpdatedAt && !isNaN(Date.parse(sessionUpdatedAt))) ? Date.parse(sessionUpdatedAt) : 0;
    var normalizedStudentId = String(studentId || "");
    function matchesStudentOwner(d, legacyKey, keyedSession, suffix) {
        function keyedOwnerDoesNotMatch() {
            if (!(keyedSession && !d.studentId && !d.studentName)) return false;
            var owner = legacyKey.slice(8, -suffix.length);
            return owner && owner !== normalizedStudentId && owner.toLowerCase() !== String(studentName || '').trim().toLowerCase();
        }
        function ownerIdCannotBeVerified() {
            return studentName && d.studentId && !normalizedStudentId && !d.studentName;
        }
        function namedOwnerDoesNotMatch() {
            return studentName && d.studentName && !(normalizedStudentId && d.studentId) && String(d.studentName).trim().toLowerCase() !== String(studentName).trim().toLowerCase();
        }
        if (keyedOwnerDoesNotMatch()) return false;
        if (ownerIdCannotBeVerified()) return false;
        if (normalizedStudentId && d.studentId && String(d.studentId) !== normalizedStudentId) { return false; }
        if (namedOwnerDoesNotMatch()) return false;
        return true;
    }

    function deletionIsNewer(d) {
        var useLamport = WFT_LAMPORT_V1 && typeof d.lamportClock === "number" && !isNaN(d.lamportClock);
        if (useLamport) {
            var sessLam = (typeof sessionLamportClock === "number" && !isNaN(sessionLamportClock)) ? sessionLamportClock : -1;
            // Deletion wins only if its Lamport clock is strictly higher than the session's.
            // If they are equal or the session is higher, the session survives.
            if (d.lamportClock > sessLam) { return true; }
            return false;
        }
        var deletedMs = (d.deletedAt && !isNaN(Date.parse(d.deletedAt))) ? Date.parse(d.deletedAt) : 0;
        if (!deletedMs) { return false; }
        if (!sessionUpdateMs || deletedMs > sessionUpdateMs) { return true; }
        return false;
    }

    for (var i = 0; i < records.length; i++) {
        var d = records[i] || {};
        var type = d.type || "session";
        if (type !== "session" && type !== "archive-remove") { continue; }
        var suffix = ':' + String(sessionId);
        var legacyKey = String(d.legacyKey || '');
        var keyedSession = legacyKey.indexOf('session:') === 0 && legacyKey.slice(-suffix.length) === suffix;
        if (String(d.sessionId || "") !== String(sessionId) && (d.sessionId || !keyedSession)) continue;
        if (!matchesStudentOwner(d, legacyKey, keyedSession, suffix)) { continue; }
        if (deletionIsNewer(d)) { return true; }
    }
    return false;
}

function applyDeletionsToFile(file, deletions) {
    if (!file) { return null; }
    var filtered = { schemaVersion: file.schemaVersion, format: file.format, studentId: file.studentId,
        displayName: file.displayName, legacyNameKeys: file.legacyNameKeys || [],
        createdAt: file.createdAt, updatedAt: new Date().toISOString(), sessions: [] };
    var sessions = file.sessions || [];
    for (var i = 0; i < sessions.length; i++) {
        if (!isStudentSessionDeleted(sessions[i].id, file.studentId || "", deletions, sessions[i].updatedAt || sessions[i].createdAt, sessions[i].lamportClock, file.displayName)) { filtered.sessions.push(sessions[i]); }
    }
    return filtered;
}

function syncStudentFileWithMerge(studentId, localData, callback) {
    if (!WFT_SPLIT_STUDENT_FILES_V1) { if (callback) { callback(null, localData); } return; }
    loadStudentFileFromDrive(studentId, function(err, remoteFile) {
        if (err) { if (callback) callback(err, null); return; }
        if (!remoteFile) {
            saveStudentFileToDrive(studentId, localData, function(saveErr) {
                if (saveErr) { wftDebugWarn("[Merge] Could not save local student file for", studentId, ":", saveErr.message || saveErr); }
                if (callback) { callback(saveErr, localData); }
            });
            return;
        }
        var deletions;
        try { preflightWftRequiredStorage(); deletions = normalizeDeletionsData(readWftRequiredStorage(WFT_DELETIONS_STORAGE_KEY)); }
        catch (e) { if (callback) callback(e, null); return; }
        var merged = mergeStudentPortfolioFiles(localData, remoteFile, deletions);
        saveStudentFileToDrive(studentId, merged, function(saveErr) {
            if (saveErr) { wftDebugWarn("[Merge] Could not save merged student file for", studentId, ":", saveErr.message || saveErr); }
            if (callback) { callback(saveErr, merged); }
        });
    });
}

function rebuildIndexFromStudentFiles(studentFiles) {
    var index = { schemaVersion: 1, format: "portfolio-index-v1", updatedAt: new Date().toISOString(),
        source: "split-student-files", students: Object.create(null) };
    if (!studentFiles) { return index; }
    var keys = Object.keys(studentFiles);
    for (var i = 0; i < keys.length; i++) {
        var file = studentFiles[keys[i]];
        if (!file || file.format !== "student-portfolio-v1") { continue; }
        var sessions = file.sessions || [], latest = "", totalScore = 0, scorable = 0;
        for (var j = 0; j < sessions.length; j++) {
            var s = sessions[j];
            if (s.createdAt && (!latest || s.createdAt > latest)) { latest = s.createdAt; }
            var score = Object.prototype.hasOwnProperty.call(s, "overall") ? s.overall : s.overallScore;
            if (typeof score === "string" && score.trim()) { score = Number(score); }
            if (typeof score === "number" && isFinite(score)) { totalScore += score; scorable += 1; }
        }
        index.students[file.studentId] = { studentId: file.studentId, displayName: file.displayName,
            legacyNameKey: (file.legacyNameKeys && file.legacyNameKeys.length > 0) ? file.legacyNameKeys[0] : file.displayName,
            sessionCount: sessions.length, latestSessionAt: latest, averageScore: scorable > 0 ? Math.round(totalScore / scorable) : null,
            studentFileId: "", studentFileEtag: "", hasUnloadedDetails: true };
    }
    return index;
}

function mergeWftStringArrays(arr1, arr2) {
    var seen = Object.create(null), result = [];
    for (var i = 0; i < arr1.length; i++) { if (!seen[arr1[i]]) { seen[arr1[i]] = true; result.push(arr1[i]); } }
    for (var j = 0; j < arr2.length; j++) { if (!seen[arr2[j]]) { seen[arr2[j]] = true; result.push(arr2[j]); } }
    return result;
}

function chooseWftOlderDate(a, b) {
    if (!a) { return b || new Date().toISOString(); }
    if (!b) { return a; }
    return (a < b) ? a : b;
}

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 10
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// PATCH 11 — FULL LAZY LOADING
// ═══════════════════════════════════════════════════════════════════════════

function loadStudentPortfolioLazy(studentId, displayName, callback) {
    function loadLocal(error) {
        try {
            var portfolio = getLocalPortfolioSnapshot();
            var resolvedKey = resolveStudentPortfolioKey(displayName || studentId);
            if (!portfolio[resolvedKey] && error) { callback(error, null); return; }
            callback(null, portfolio[resolvedKey] || { sessions: [] });
        } catch (e) { callback(e, null); }
    }
    if (!WFT_LAZY_PORTFOLIO_LOAD_V1 || isWftStorageSafeMode()) {
        loadLocal();
        return;
    }

    var checkCache = WFT_INDEXEDDB_CACHE_V1 ? WftStorage.getStudentPortfolio(studentId) : Promise.resolve(null);
    checkCache.then(function(cached) {
        if (cached && cached.data && Array.isArray(cached.data.sessions) && (!cached.data.studentId || cached.data.studentId === studentId)) {
            wftDebugLog("[LazyLoad] Cache hit:", studentId);
            callback(null, cached.data);
            if (WFT_SPLIT_STUDENT_FILES_V1) {
                loadStudentFileFromDrive(studentId, function(err, remoteFile) {
                    if (!err && remoteFile) {
                        var localTime = cached.cachedAt ? new Date(cached.cachedAt).getTime() : 0;
                        var remoteTime = remoteFile.updatedAt ? new Date(remoteFile.updatedAt).getTime() : 0;
                        if (remoteTime > localTime) {
                            WftStorage.saveStudentPortfolio(studentId, remoteFile);
                            syncStudentFileWithMerge(studentId, remoteFile, function() {});
                        }
                    }
                });
            }
            return;
        }
        if (WFT_SPLIT_STUDENT_FILES_V1) {
            loadStudentFileFromDrive(studentId, function(err, remoteFile) {
                if (!err && remoteFile) {
                    if (WFT_INDEXEDDB_CACHE_V1) { WftStorage.saveStudentPortfolio(studentId, remoteFile); }
                    callback(null, remoteFile);
                } else {
                    loadLocal(err || new Error("Student portfolio file is unavailable."));
                }
            });
        } else {
            loadLocal();
        }
    }).catch(function(error) {
        loadLocal(error);
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 11
// ═══════════════════════════════════════════════════════════════════════════


// ═══════════════════════════════════════════════════════════════════════════
// Initialize enabled storage features after their helpers are defined.
wftDebugLog("[WFT Upgrade] Patches 0-14 loaded. Active flags:",
    "proactive_strip=" + WFT_PROACTIVE_STRIP_V1,
    "image_compression=" + WFT_IMAGE_COMPRESSION_V1,
    "portfolio_index=" + WFT_PORTFOLIO_INDEX_V1,
    "storage_health=" + WFT_STORAGE_HEALTH_UI_V1,
    "async_access=" + WFT_ASYNC_PORTFOLIO_ACCESS_V1,
    "indexeddb=" + WFT_INDEXEDDB_CACHE_V1,
    "student_id_map=" + WFT_STUDENT_ID_MAP_V1,
    "split_files=" + WFT_SPLIT_STUDENT_FILES_V1,
    "lazy_load=" + WFT_LAZY_PORTFOLIO_LOAD_V1
);

// Initialize storage adapter if IndexedDB is enabled
if (WFT_INDEXEDDB_CACHE_V1 && !(typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode())) {
    WftStorage.init().then(function() {
        wftDebugLog("[WFT Upgrade] Storage adapter ready:", WftStorage.mode);
    }).catch(function() {
        wftDebugWarn("[WFT Upgrade] Storage adapter init failed — continuing with localStorage");
    });
}

// Initialize student records if ID map is enabled
if (WFT_STUDENT_ID_MAP_V1 && !(typeof isWftStorageSafeMode === "function" && isWftStorageSafeMode())) {
    try { ensureStudentRecordsForRoster(); } catch (e) {}
}

updateWftStorageMeta("patch-14-cleanup", "enabled");

// ═══════════════════════════════════════════════════════════════════════════
// END PATCH 14
// ═══════════════════════════════════════════════════════════════════════════

function redactWftSyncLogValue(value, depth) {
    var key;
    var copy;

    depth = depth || 0;

    if (value == null) return value;

    if (typeof value === "string") {
        return value
            .replace(/access_token=([^&\s#]+)/g, "access_token=[REDACTED]")
            .replace(/Authorization:\s*Bearer\s+[A-Za-z0-9._\-]+/gi, "Authorization: Bearer [REDACTED]")
            .replace(/Bearer\s+ya29\.[A-Za-z0-9._\-]+/g, "Bearer [REDACTED]")
            .replace(/ya29\.[A-Za-z0-9._\-]+/g, "[REDACTED_TOKEN]");
    }

    if (typeof value !== "object") return value;

    if (value instanceof Error) {
        return {
            name: value.name,
            message: redactWftSyncLogValue(value.message || "", depth + 1),
            status: value.status || null,
            reason: redactWftSyncLogValue(value.reason || "", depth + 1)
        };
    }

    if (depth > 2) return "[Object]";

    if (Array.isArray(value)) {
        return value.map(function (item) {
            return redactWftSyncLogValue(item, depth + 1);
        });
    }

    copy = {};
    for (key in value) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
        if (/token|authorization/i.test(key)) {
            copy[key] = value[key] ? "[REDACTED]" : value[key];
        } else {
            copy[key] = redactWftSyncLogValue(value[key], depth + 1);
        }
    }

    return copy;
}

function getRedactedWftSyncLogArgs(argsLike) {
    var args = Array.prototype.slice.call(argsLike);
    return args.map(function (arg) {
        return redactWftSyncLogValue(arg, 0);
    });
}

function wftSyncLog() {
    if (!WFT_SYNC_DEBUG) return;
    if (!window.console || !console.log) return;

    try {
        var args = getRedactedWftSyncLogArgs(arguments);
        args.unshift(new Date().toISOString());
        console.log.apply(console, args);
    } catch (e) { }
}

function wftSyncWarn() {
    if (!WFT_SYNC_DEBUG) return;
    if (!window.console || !console.warn) return;

    try {
        var args = getRedactedWftSyncLogArgs(arguments);
        args.unshift(new Date().toISOString());
        console.warn.apply(console, args);
    } catch (e) { }
}

function wftSyncErrorLog() {
    if (!WFT_SYNC_DEBUG) return;
    if (!window.console || !console.error) return;

    try {
        var args = getRedactedWftSyncLogArgs(arguments);
        args.unshift(new Date().toISOString());
        console.error.apply(console, args);
    } catch (e) { }
}

function getWftSyncDebugSnapshot() {
    return {
        signedIn: !!wftSyncState.signedIn,
        hasAccessToken: !!wftSyncState.accessToken,
        tokenExpiresAt: wftSyncState.tokenExpiresAt || 0,
        folderId: wftSyncState.folderId || driveFolderId || '',
        settingsFileId: wftSyncState.settingsFileId || getCachedWftDriveFileId(WFT_SETTINGS_FILENAME) || '',
        portfolioFileId: wftSyncState.portfolioFileId || getCachedWftDriveFileId(WFT_PORTFOLIO_FILENAME) || '',
        deletionsFileId: wftSyncState.deletionsFileId || getCachedWftDriveFileId(WFT_DELETIONS_FILENAME) || '',
        isSyncing: !!wftSyncState.isSyncing,
        explicitSaveInProgress: !!wftSyncState.explicitSaveInProgress,
        pendingSettingsPush: !!wftSyncState.pendingSettingsPush,
        pendingPortfolioPush: !!wftSyncState.pendingPortfolioPush,
        pendingDeletionsPush: !!wftSyncState.pendingDeletionsPush,
        needsSyncAfterCurrent: !!wftSyncState.needsSyncAfterCurrent,
        settingsCounter: wftSyncState.localSettingsCounter,
        portfolioCounter: wftSyncState.localPortfolioCounter,
        deletionsCounter: wftSyncState.localDeletionsCounter,
        quotaBlocked: !!wftSyncState.quotaBlocked,
        permissionBlocked: !!wftSyncState.permissionBlocked,
        authBlocked: !!wftSyncState.authBlocked,
        lastError: wftSyncState.lastError ? String(wftSyncState.lastError.message || wftSyncState.lastError) : null
    };
}

var googleUser = null;
var driveAccessToken = null;
var driveFolderId = null;
var driveAutoSyncInterval = null;

// ── WFT Sync Engine V2 central state ──
var wftSyncState = {
    signedIn: false,
    accessToken: null,
    tokenExpiresAt: 0,
    googleUser: null,

    folderId: null,
    settingsFileId: null,
    portfolioFileId: null,
    deletionsFileId: null,

    isSyncing: false,
    currentSyncPromise: null,
    folderResolutionPromise: null,
    folderResolutionRunId: 0,
    syncRunId: 0,
    explicitSaveInProgress: false,
    imageUploadInProgress: false,

    pendingSettingsPush: false,
    pendingPortfolioPush: false,
    portfolioNeedsApproval: false,
    pendingDeletionsPush: false,
    needsSyncAfterCurrent: false,

    lastSyncedSettingsHash: "",
    lastSyncedPortfolioHash: "",
    lastSyncedDeletionsHash: "",

    localSettingsCounter: 0,
    localPortfolioCounter: 0,
    localDeletionsCounter: 0,
    lastSyncedSettingsCounter: 0,
    lastSyncedPortfolioCounter: 0,
    lastSyncedDeletionsCounter: 0,

    syncDebounceTimer: null,
    pollTimer: null,
    lastPollAt: 0,

    quotaBlocked: false,
    permissionBlocked: false,
    authBlocked: false,
    lastError: null
};

function syncLegacyGoogleGlobalsFromState() {
    googleUser = wftSyncState.googleUser;
    driveAccessToken = wftSyncState.accessToken;
    driveFolderId = wftSyncState.folderId;
}

function syncStateFromLegacyGoogleGlobals() {
    wftSyncState.googleUser = googleUser;
    wftSyncState.accessToken = driveAccessToken;
    if (!driveFolderId) {
        driveFolderId = getCachedWftDriveFolderId();
    }
    wftSyncState.folderId = driveFolderId;
    if (!wftSyncState.settingsFileId) {
        wftSyncState.settingsFileId = getCachedWftDriveFileId(WFT_SETTINGS_FILENAME);
    }
    if (!wftSyncState.portfolioFileId) {
        wftSyncState.portfolioFileId = getCachedWftDriveFileId(WFT_PORTFOLIO_FILENAME);
    }
    if (!wftSyncState.deletionsFileId) {
        wftSyncState.deletionsFileId = getCachedWftDriveFileId(WFT_DELETIONS_FILENAME);
    }
    wftSyncState.signedIn = !!driveAccessToken;

    if (!wftSyncState.tokenExpiresAt) {
        try {
            wftSyncState.tokenExpiresAt = Number(getWftSessionTokenExpiry() || 0);
        } catch (e) { }
    }
}

function isWftTokenValid() {
    return isWftTokenPayloadValid(wftSyncState.accessToken, wftSyncState.tokenExpiresAt);
}

var wftGoogleAuthOperationId = 0;
var wftTokenSessionBlocked = false;
var wftTokenPersistenceWarning = '';

function captureWftGoogleAuthOperation() {
    return { id: wftGoogleAuthOperationId, token: wftSyncState.accessToken, legacyToken: driveAccessToken };
}

function isCurrentWftGoogleAuthOperation(operation) {
    return wftSessionCurrent() && operation.id === wftGoogleAuthOperationId && operation.token === wftSyncState.accessToken && operation.legacyToken === driveAccessToken;
}

function clearWftLegacyTokenCache() {
    var cleared = true;
    [DRIVE_TOKEN_CACHE_KEY, DRIVE_TOKEN_EXPIRY_CACHE_KEY].forEach(function(key) {
        try { wftLocal.removeItem(key); } catch (e) { cleared = false; }
    });
    return cleared;
}

function clearPersistedGoogleState() {
    var cleared = clearWftLegacyTokenCache();
    // Identity hints cannot authorize Drive; their removal is optional after token removal.
    [GOOGLE_USER_CACHE_KEY, GOOGLE_CONNECTED_CACHE_KEY].forEach(function(key) {
        try { wftLocal.removeItem(key); } catch (e) { }
    });
    return cleared;
}

function getCachedGoogleUser() {
    try {
        var cachedUserRaw = wftLocal.getItem(GOOGLE_USER_CACHE_KEY);
        if (!cachedUserRaw) return null;
        var cachedUser = JSON.parse(cachedUserRaw);
        if (cachedUser && (cachedUser.name || cachedUser.email)) {
            return cachedUser;
        }
    } catch (e) {}
    return null;
}

function hasPersistedGoogleConnection() {
    try { return wftLocal.getItem(GOOGLE_CONNECTED_CACHE_KEY) === "1"; } catch (e) { return false; }
}

// Sign-out deliberately preserves offline work. The owner therefore outlives
// OAuth tokens, cached profiles and successful upload receipts.
function assertWftWorkspaceAccount() {
    if (wftWorkspaceLocked || !wftSessionCurrent()) throw portfolioSyncProblem('Sign in to open this class.');
    if (wftSyncState.awaitingDriveIdentity) {
        throw portfolioSyncProblem('Drive account not verified. Wait for verification or sign out and reconnect.');
    }
    var owner = wftRetainedOwner();
    if (owner && (!googleUser || googleUser.id !== owner)) {
        throw portfolioSyncProblem('Reconnect the original Drive account before syncing this portfolio.');
    }
}

function wftLocalClassSummary() {
    preflightWftRequiredStorage();
    var settings = getRawSettings() || {};
    var portfolio = getLocalPortfolioSnapshot();
    var deleted = getDeletionsData().deletedStudents;
    var pending = loadPendingPortfolioSyncFromStorage() || getPendingPortfolioSync();
    var names = new Set(students.concat(readWftRequiredStorage('wft_students'), settings.students || [], Object.keys(portfolio)));
    if (pending) names.add(pending.studentName);
    Object.keys(deleted).forEach(function(k) { names.add(deleted[k].studentName); });
    var drafts = wftLocal.keys().concat(wftTab.keys()).filter(function(key) {
        return key.startsWith(WFT_WRITING_DRAFT_PREFIX);
    });
    drafts.forEach(function(k) { names.add(decodeURIComponent(k.slice(WFT_WRITING_DRAFT_PREFIX.length))); });
    var list = Array.from(names).filter(Boolean).sort().join(', ');
    return list || (drafts.length || wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY) ||
        wftLocal.getItem('wft_portfolio_upload') || wftLocal.getItem('wft_deletions') ? 'Local drafts or class history' : '');
}

// Compare the actual shared records, since names can stay the same while
// another tab revises writing or replaces a report awaiting approval.
function wftClassRevision() {
    var keys = ['wft_students', 'wft_settings', 'wft_portfolio', 'wft_deletions', 'wft_portfolio_upload',
        WFT_OAUTH_TEXTAREA_DRAFT_KEY, PENDING_PORTFOLIO_SYNC_KEY];
    var drafts = wftLocal.keys().filter(function(key) { return key.startsWith(WFT_WRITING_DRAFT_PREFIX); });
    return JSON.stringify(keys.concat(drafts.sort()).map(function(key) { return [key, wftLocal.getItem(key)]; }));
}

function wftChangedDrafts(previous, current) {
    var before = new Map(JSON.parse(previous));
    return JSON.parse(current).filter(function(entry) {
        return entry[0].startsWith(WFT_WRITING_DRAFT_PREFIX) && before.get(entry[0]) !== entry[1];
    }).map(function(entry) {
        var name = decodeURIComponent(entry[0].slice(WFT_WRITING_DRAFT_PREFIX.length));
        var draft = wftReadDraft(name).record;
        return '\nUpdated draft for ' + (name || 'Unassigned') + ': ' + (draft && draft.current.text.slice(0, 90) || 'No text');
    }).join('');
}

function preserveWftWorkspace() {
    assertPendingOwner(getPendingPortfolioSync());
    if (isAnalyzing || manualSyncInProgress || isPreparingImages || wftStudentChangeRecovery || selectedImages.length ||
        !wftSaveWritingDraft() || (getPendingPortfolioSync() && !persistPendingPortfolioSync())) {
        throw portfolioSyncProblem('Save your work and finish any photo changes before switching accounts. This class is still open.');
    }
}

function returnToLocalClass() {
    if (driveAccessToken || !wftWorkspaceId) return;
    try {
        preserveWftWorkspace();
        sessionStorage.removeItem(WFT_WORKSPACE_KEY);
        location.reload();
    } catch (e) { alert(e.message); }
}

async function repairWftReceipt(info, operation, prefix) {
    var key = prefix + 'wft_portfolio_upload';
    var raw = localStorage.getItem(key);
    var repair = await wftConfirm('Your Google account matches this class. Keep a copy of the damaged sync record and rebuild it? Review the class before syncing saved changes to Drive.', {
        title: 'Repair the sync record?', workspaceAccess: true, confirmText: 'Keep copy and repair'
    });
    if (!isCurrentWftGoogleAuthOperation(operation)) return false;
    if (repair !== true) throw portfolioSyncProblem('Your class is still on this device. Sign in again to repair the sync record.');
    if (wftRetainedOwner() !== info.id || raw !== localStorage.getItem(key)) {
        throw portfolioSyncProblem('The class changed. Sign in again to review it.');
    }
    try {
        localStorage.setItem('wft:recovery:' + prefix + createWftId('receipt'), raw);
        localStorage.setItem(key, JSON.stringify({ revision: createWftId('upload'), disconnected: true, settings: true, deletions: true }));
    } catch (e) {
        throw portfolioSyncProblem('There is not enough browser storage to keep a recovery copy. Your original work is still here. Free up device space and try again.');
    }
    document.getElementById('workspaceRecovery').hidden = true;
    return true;
}

// A linked session must start with a real marker. Missing storage cannot
// double as a valid initial session after a failed sign-out write.
function ensureWftGeneration(id) {
    var current = wftGeneration(id);
    if (!current) {
        current = createWftId('session');
        try { localStorage.setItem(wftSignOutKey(id), current); }
        catch (e) { throw portfolioSyncProblem('Could not secure this session. Check browser storage and sign in again.'); }
    }
    if (id === wftWorkspaceId) wftSessionGeneration = current;
    return current;
}

async function selectWftWorkspace(info, operation, token, expiresAt, changed) {
    if (!info || !info.id) throw portfolioSyncProblem('Drive account not verified. Sign in again.');
    var id = info.id;
    var label = info.email || info.name || 'this Google account';
    var owner = wftRetainedOwner();
    var separateKey = wftWorkspacePrefix(id) + 'linked';
    var hasSeparateClass = !!localStorage.getItem(separateKey);
    var separate = false;
    if (owner === WFT_UNKNOWN_OWNER) {
        separate = await wftConfirm('The damaged sync record can’t confirm who owns this class. Keep this browser data and ask your school’s support team to restore the original ownership record from a backup. You can still open a separate class for ' + label + ' without transferring any local writing.', {
            title: 'Keep the original class protected', workspaceAccess: true, confirmText: 'Open separate class'
        });
        if (!isCurrentWftGoogleAuthOperation(operation)) return false;
        if (separate !== true) throw portfolioSyncProblem('Your original class remains protected. Sign in to open a separate class.');
    } else if (owner === id && wftDamagedReceipt(wftWorkspacePrefix(wftWorkspaceId))) {
        if (!await repairWftReceipt(info, operation, wftWorkspacePrefix(wftWorkspaceId))) return false;
    }
    var revision = !owner && !hasSeparateClass && wftClassRevision();
    var summary = !owner && !hasSeparateClass && wftLocalClassSummary();
    if (summary || (changed && !owner && !hasSeparateClass)) {
        var waiting = loadPendingPortfolioSyncFromStorage();
        var note = waiting ? '\nReport waiting to be saved for ' + waiting.studentName + ': ' +
            String(waiting.sessionData.originalText || '').slice(0, 90) : '';
        if (changed) note += wftChangedDrafts(changed, revision);
        var decision = await wftConfirm((changed ? 'Local work changed in another tab. Review it again before connecting.\n\n' : '') + 'Connect all local writing and deletion history to ' + label + ' only if these records belong to you.\n\n' + (summary || 'No students') + note +
            '\n\nChoose “Open separate class” to leave these records here and load only this account’s class.', {
            title: 'Connect this class to Google Drive?', confirmText: 'Connect this class', alternativeText: 'Open separate class'
        });
        if (decision !== true && decision !== 'alternative') throw portfolioSyncProblem('Class kept on this device. Sign in with its original account to sync.');
        separate = decision === 'alternative';
    }
    if (!isCurrentWftGoogleAuthOperation(operation)) return false;

    // Serialize first claims across tabs. Never use a cached profile as proof.
    function claim() {
        if (!isCurrentWftGoogleAuthOperation(operation)) return;
        owner = wftRetainedOwner();
        if (owner === WFT_UNKNOWN_OWNER) {
            if (separate) return;
            throw portfolioSyncProblem('The sync record changed. Reload to review this class.');
        }
        if (wftWorkspaceId || localStorage.getItem(WFT_PRIMARY_OWNER)) return;
        if (!owner && (separate || localStorage.getItem(separateKey))) return;
        if (!owner && (revision !== wftClassRevision() || summary !== wftLocalClassSummary())) return 'changed';
        if (!owner && !wftSessionGeneration) {
            var initial = ensureWftGeneration('');
            if (operation.generations) operation.generations[wftSignOutKey('')] = initial;
        }
        if (typeof wftReports !== 'undefined' && wftReports && !owner) wftReports.claim(id);
        localStorage.setItem(WFT_PRIMARY_OWNER, owner || id);
        owner = wftRetainedOwner();
        if (!owner) throw new Error('Could not save class ownership. Check browser storage before signing in.');
    }
    // Unlinked draft writers hold this lock in shared mode until published.
    var result;
    if (navigator.locks && !owner && !separate && !hasSeparateClass) {
        result = await navigator.locks.request(WFT_PRIMARY_OWNER, { ifAvailable: true }, function(lock) {
            return lock ? claim() : 'waiting';
        });
        if (result === 'waiting') {
            setDriveSyncStatus('syncing', 'Waiting for writing to finish saving in other tabs…');
            // Other processes can deliver storage events after releasing a lock.
            // A contended claim always needs fresh approval, even if this tab
            // still sees the previous revision when it acquires the lock.
            await navigator.locks.request(WFT_PRIMARY_OWNER, function() {});
            if (isCurrentWftGoogleAuthOperation(operation) && revision === wftClassRevision()) {
                await new Promise(function(resolve) {
                    function finish(event) {
                        if (event && event.key && !event.key.startsWith(WFT_WRITING_DRAFT_PREFIX)) return;
                        window.removeEventListener('storage', finish);
                        clearTimeout(timeout);
                        resolve();
                    }
                    // A canceled or failed writer may never publish an event.
                    var timeout = setTimeout(finish, 1500);
                    window.addEventListener('storage', finish);
                });
            }
            result = 'changed';
        }
    } else {
        result = navigator.locks ? await navigator.locks.request(WFT_PRIMARY_OWNER, claim) : claim();
    }
    if (result === 'changed' && isCurrentWftGoogleAuthOperation(operation)) {
        return selectWftWorkspace(info, operation, token, expiresAt, revision);
    }
    if (!isCurrentWftGoogleAuthOperation(operation)) return false;
    if (operation.generations && owner === id && wftSessionGeneration !== (operation.generations[wftSignOutKey(wftWorkspaceId)] || '')) {
        throw portfolioSyncProblem('This class was signed out in another tab. Sign in again.');
    }
    if (!wftSignInOnly && owner === id && !separate && wftRetainedOwner() === id) {
        ensureWftGeneration(wftWorkspaceId);
        if (wftWritingDraft) wftWritingDraft.classOwner = id;
        return true;
    }

    if (selectedImages.length || isPreparingImages) {
        setDriveSyncStatus('error', 'Finish photo changes before switching accounts.');
        var review = await wftConfirm(wftWorkspaceLocked
            ? 'This tab has unfinished photos. Sign back in with the previous account to review them before switching.'
            : 'This class is still open. Finish reviewing or remove the photos before switching accounts. Your writing and photos are still here.',
            { title: 'Finish photo changes first', cancelText: 'Stay here', workspaceAccess: true, confirmText: wftWorkspaceLocked ? 'Back to sign-in' : 'Review photos' });
        if (review && !wftWorkspaceLocked && isCurrentWftGoogleAuthOperation(operation)) {
            switchTab('tool');
            var panel = document.getElementById('ocrPanel');
            panel.open = true;
            panel.querySelector('summary').focus();
            panel.scrollIntoView({ block: 'start' });
        }
        return false;
    }
    // Never relabel the loaded page or carry a pending Save callback across accounts.
    if (!token || (!separate && owner !== id && (await wftConfirm('Open the separate class for ' + label + '? This tab will reload. The current class stays on this device. No writing will transfer.', {
        title: 'Switch Google accounts?', workspaceAccess: true, confirmText: 'Open separate class'
    })) !== true)) throw portfolioSyncProblem('Account change canceled. Your current class was kept.');
    if (!isCurrentWftGoogleAuthOperation(operation)) return false;
    preserveWftWorkspace();
    var target = localStorage.getItem(WFT_PRIMARY_OWNER) === id ? '' : id;
    if (!wftSignInOnly && target === wftWorkspaceId) throw portfolioSyncProblem('The active class changed in another tab. Reload before signing in.');
    var generation = wftGeneration(target);
    if (operation.generations && generation !== (operation.generations[wftSignOutKey(target)] || '')) {
        throw portfolioSyncProblem('This class was signed out in another tab. Sign in again.');
    }
    if (!generation) generation = ensureWftGeneration(target);
    if (target) localStorage.setItem(separateKey, '1');
    if (wftSyncState.awaitingDriveIdentity && !clearWftTokenSession()) {
        throw portfolioSyncProblem('Could not disconnect this tab. Check browser storage before switching accounts.');
    }
    sessionStorage.setItem(WFT_WORKSPACE_KEY, JSON.stringify({ id: target, resume: { token: token, expiresAt: expiresAt, generation: generation } }));
    location.reload();
    return false;
}

function resumeWftWorkspace() {
    if (!wftWorkspace.resume) return false;
    var resume = wftWorkspace.resume;
    delete wftWorkspace.resume;
    sessionStorage.setItem(WFT_WORKSPACE_KEY, JSON.stringify(wftWorkspace));
    var seconds = Math.floor((resume.expiresAt - Date.now()) / 1000);
    if (!resume.generation || resume.generation !== wftGeneration(wftWorkspaceId) || !Number.isFinite(seconds) || seconds < 60 || !isWftTokenPayloadValid(resume.token, resume.expiresAt)) {
        setDriveSyncStatus('error', 'Session expired. Sign in again to load this class.');
        return true;
    }
    finishWftGoogleSignInWithAccessToken(resume.token, seconds, '', 'switch');
    return true;
}

function finishWftGoogleSignInWithAccessToken(accessToken, expiresIn, scope, source, onSuccess, generations) {
    if (!isWftTokenPayloadValid(accessToken, getWftOAuthTokenExpiry(expiresIn))) {
        setDriveSyncStatus('error', 'Google sign-in returned an invalid token or expiration. Please retry.');
        return false;
    }
    if (typeof WFT_STORAGE_ROOT !== 'undefined' && WFT_STORAGE_ROOT && scope &&
        !scope.split(/\s+/).includes('https://www.googleapis.com/auth/drive.file')) {
        setDriveSyncStatus('error','Allow access to files created by this app to connect Google Drive.');
        return false;
    }
    wftGoogleAuthOperationId += 1;
    var operation = captureWftGoogleAuthOperation();
    operation.generations = generations || wftSignOutSnapshot();
    setDriveSyncStatus('syncing', 'Checking saved Google work...');
    // This edition never requests the retired client or imports earlier Drive files.
    var profile = WFT_STORAGE_ROOT ? fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: 'Bearer ' + accessToken }
    }).then(async response => {
        if (!response.ok) throw portfolioSyncProblem('Google account lookup failed. Please sign in again.');
        const user=await response.json();
        if (!user?.id) throw portfolioSyncProblem('Google account not verified.');
        return {user};
    }) : window.GoogleDriveMigration.ensure({
        oldClient: '546695859117-18drps6vl0l8u6pcp9mgfhcc972rebl0.apps.googleusercontent.com',
        newClient: GOOGLE_CLIENT_ID,
        scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email',
        folderName: 'WritingFeedbackTool'
    }, accessToken);
    profile.then(async function(result) {
        if (!isCurrentWftGoogleAuthOperation(operation)) return;
        if (wftWorkspaceLocked && (!result.user || !result.user.id)) throw portfolioSyncProblem('Sign in again to verify your class.');
        if (result.user && result.user.id && !await selectWftWorkspace(result.user, operation, accessToken, getWftOAuthTokenExpiry(expiresIn))) return;
        if (!isCurrentWftGoogleAuthOperation(operation)) return;
        // Retire inaccessible old file IDs while keeping drafts, portfolios and settings.
        var keys = wftLocal.keys().filter(function(key) {return /^wft_drive_.*(?:file_id|folder_id|folder_)/.test(key);});
        keys.forEach(function(key) {wftLocal.removeItem(key);});
        if (result.ids) {
            wftLocal.keys().filter(function(key) {return key.indexOf('wft_') === 0;}).forEach(function(key) {
                var raw = wftLocal.getItem(key);
                if (raw && /^[\[{]/.test(raw)) wftLocal.setItem(key, JSON.stringify(window.GoogleDriveMigration.remap(JSON.parse(raw), result.ids)));
            });
            if (typeof pendingPortfolioSync !== 'undefined') pendingPortfolioSync = window.GoogleDriveMigration.remap(pendingPortfolioSync, result.ids);
            if (window.indexedDB) {
                var db = await WftIndexedDb.open();
                if (!isCurrentWftGoogleAuthOperation(operation)) return;
                var stores = Array.from(db.objectStoreNames);
                if (stores.length) await new Promise(function(resolve, reject) {
                    var tx = db.transaction(stores, 'readwrite');
                    tx.oncomplete = resolve;
                    tx.onerror = tx.onabort = function() {reject(tx.error || new Error('Local portfolio recovery failed.'));};
                    stores.forEach(function(store) {
                        var cursor = tx.objectStore(store).openCursor();
                        cursor.onsuccess = function() {
                            if (!isCurrentWftGoogleAuthOperation(operation)) { tx.abort(); return; }
                            var record = cursor.result;
                            if (!record) return;
                            record.update(window.GoogleDriveMigration.remap(record.value, result.ids));
                            record.continue();
                        };
                    });
                });
            }
        }
        if (!isCurrentWftGoogleAuthOperation(operation)) return;
        driveFolderId = null;
        wftSyncState.folderId = null;
        wftSyncState.settingsFileId = null;
        wftSyncState.portfolioFileId = null;
        wftSyncState.deletionsFileId = null;
        googleUser = result.user;
        wftSyncState.awaitingDriveIdentity = !googleUser || !googleUser.id;
        try { wftLocal.setItem(GOOGLE_USER_CACHE_KEY, JSON.stringify(result.user)); } catch (e) { }
        if (googleUser && googleUser.id) setWftWorkspaceLocked(false);
        completeWftGoogleSignInWithAccessToken(accessToken, expiresIn, scope, source, onSuccess);
    }).catch(function(error) { if (isCurrentWftGoogleAuthOperation(operation)) setDriveSyncStatus('error', error.message); });
    return true;
}

function completeWftGoogleSignInWithAccessToken(accessToken, expiresIn, scope, source, onSuccess) {
    var expiresAt = getWftOAuthTokenExpiry(expiresIn);
    if (!isWftTokenPayloadValid(accessToken, expiresAt)) {
        setDriveSyncStatus('error', 'Google sign-in returned an invalid token or expiration. Please retry.');
        return false;
    }
    wftGoogleAuthOperationId += 1;
    var persisted = saveWftTokenSession(accessToken, expiresAt);
    var legacyCleared = clearWftLegacyTokenCache();
    wftTokenPersistenceWarning = !persisted ? 'Connected in this tab, but the session could not be saved. Sign out and retry before reloading.'
        : (!legacyCleared ? 'Connected, but an old token could not be removed. Sign out and retry before reloading.' : '');
    try {
        wftLocal.setItem(GOOGLE_CONNECTED_CACHE_KEY, '1');
    } catch (storageErr) { }

    wftSyncState.accessToken = accessToken;
    wftSyncState.tokenExpiresAt = expiresAt;
    wftSyncState.signedIn = true;
    wftSyncState.authBlocked = false;
    wftSyncState.permissionBlocked = false;
    wftSyncState.lastError = null;
    driveAccessToken = accessToken;
    var operation = captureWftGoogleAuthOperation();
    try { wftLocal.removeItem("wft_oauth_pending_action"); } catch (e0) { }
    syncStateFromLegacyGoogleGlobals();

    // Give immediate visible feedback. User info fetch may take a moment or fail
    // independently, but a valid token means the app is connected.
    googleUser = googleUser || getCachedGoogleUser() || { name: "Connected" };
    showSignedInState(googleUser);

    wftSyncLog("[WFT Sync][AUTH] OAuth token received", {
        hasAccessToken: true,
        expiresIn: expiresIn == null ? 3600 : Number(expiresIn),
        scope: scope || "",
        source: source || "unknown"
    });

    fetchGoogleUserInfo(accessToken);

    if (typeof onSuccess === "function") {
        setTimeout(function() {
            if (!isCurrentWftGoogleAuthOperation(operation)) return;
            try { onSuccess(); } catch (e) { wftDebugError("Google sign-in success callback failed:", e); }
        }, 0);
    }

    return true;
}

function getWftOAuthRedirectUri() {
    try {
        var path = window.location.pathname || "/";
        if (!/\/$/.test(path)) {
            path = path.replace(/\/[^\/]*$/, "/");
            if (!path) path = "/";
        }
        return window.location.origin + path;
    } catch (e) {
        return "https://thepick.github.io/writing-feedback-tool/";
    }
}

function isWftGisTokenClientAvailable() {
    return !!(typeof window !== "undefined"
        && window.google
        && window.google.accounts
        && window.google.accounts.oauth2
        && typeof window.google.accounts.oauth2.initTokenClient === "function");
}

function clearWftOAuthFragment() {
    var message;
    try {
        history.replaceState(null, document.title || '', window.location.pathname + window.location.search);
        return;
    } catch (error) {
        message = "Google sign-in details could not be removed from this page's address. Save your writing or download Emergency Backup, then close this tab and reopen the app from its usual address.";
    }
    try {
        setOcrStatus(message, 'error');
    } catch (noticeError) {
        wftDebugWarn('[WFT Auth] Sign-in address cleanup failed; its recovery notice could not be shown.');
    }
    try {
        alert(message);
    } catch (alertError) {
        wftDebugWarn('[WFT Auth] Sign-in address cleanup failed; its recovery alert could not be shown.');
    }
}

// Read OAuth tokens delivered via the URL fragment (#) after Google redirects
// back to the app using the implicit grant fallback flow.
function checkHashForOAuthTokens() {
    var hash = window.location.hash;
    if (!hash) return false;

    try {
        var params = new URLSearchParams(hash.substring(1));
        var authError = params.get('error');
        if (authError) {
            var errorDescription = params.get('error_description') || authError;
            setDriveSyncStatus("error", "Google sign-in did not complete: " + errorDescription);
            clearWftOAuthFragment();
            return false;
        }

        var accessToken = params.get('access_token');
        var expiresIn = params.get('expires_in');

        if (!accessToken) return false;

        var generations = JSON.parse(wftTab.getItem('wft_login_start') || '{}');
        wftTab.removeItem('wft_login_start');
        var handled = finishWftGoogleSignInWithAccessToken(accessToken, expiresIn, params.get("scope") || "", "oauth-redirect", function() {
            // Redirects lose the initiating tab's in-memory report identity.
            if (getPendingPortfolioSync()) setDriveSyncStatus('connected', 'Connected. Review the pending report and press Save.');
        }, generations);
        clearWftOAuthFragment();
        return handled;
    } catch (e) {
        wftDebugError('[WFT Auth] Error reading OAuth tokens from hash:', e);
        return false;
    }
}

function restoreGoogleStateFromStorage() {
    if ((WFT_SESSION_TOKEN_STORAGE_V2 && restoreWftTokenSession()) || migrateOldWftTokenToSessionStorage()) {
        // Tokens belong to this tab. A profile cached by another tab cannot
        // establish which account owns this restored connection.
        wftSyncState.awaitingDriveIdentity = true;
        googleUser = wftSyncState.googleUser = null;
        showSignedInState({ name: 'Verifying account…' });
        showWftSessionActions(false);
        fetchGoogleUserInfo(wftSyncState.accessToken);
        return true;
    }

    var cachedUser = getCachedGoogleUser();
    var hasConnectionMarker = hasPersistedGoogleConnection();
    driveAccessToken = null;
    wftSyncState.accessToken = null;
    wftSyncState.tokenExpiresAt = 0;
    wftSyncState.signedIn = false;
    var legacyCleared = clearWftLegacyTokenCache();
    showSignedOutState();
    if (!legacyCleared) {
        setDriveSyncStatus('error', 'An old Google token could not be removed. Retry Sign Out before reloading.');
    } else if (cachedUser || hasConnectionMarker) {
        setDriveSyncStatus("error", "Session expired - please sign in again.");
    }
    return false;
}

var WFT_OAUTH_TEXTAREA_DRAFT_KEY = "wft_oauth_textarea_draft_v1";

function saveWftOAuthDraftBeforeRedirect(reason) {
    try {
        if (!canPreserveRedirectWork()) return false;
        var draft = captureCurrentDraft();
        if (draft.selectedStudent) {
            if (wftWritingDraft && !wftDraftMatchesStudent(wftWritingDraft)) throw studentIdentityConflict(draft.selectedStudent);
            draft.studentId = wftStudentId(draft.selectedStudent) || undefined;
        }
        var previousRaw = wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY);
        if (previousRaw) {
            var previous = JSON.parse(previousRaw);
            if (!isPreviousDraftCompatible()) {
                setDriveSyncStatus('error', 'A previous writing draft is kept for recovery. Restore or copy it before starting another redirect sign-in. Your current writing is still here.');
                return false;
            }
        }
        wftLocal.setItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY, JSON.stringify(draft));
        return true;
    } catch (e) {
        setDriveSyncStatus('error', 'Unsaved writing or photos could not be preserved for Google sign-in. Keep this tab open; retry or copy your work before leaving.');
        return false;
    }

    function canPreserveRedirectWork() {
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        // A redirect destroys this tab; the text draft does not contain pending work or selected photos.
        if (getPendingPortfolioSync()) assertPendingOwner(getPendingPortfolioSync());
        if (getPendingPortfolioSync() && !persistPendingPortfolioSync()) {
            setDriveSyncStatus('error', 'Writing or photos cannot be fully recovered after redirect sign-in. Keep this tab open and retry Sign In when the Google popup is available, or download Emergency Backup.');
            return false;
        }
        if (selectedImages.some(function(image) { return image && !image.driveFileId && (image.dataUrl || image.originalDataUrl); })) {
            setDriveSyncStatus('error', 'Google redirect sign-in cannot restore selected photos. Keep this tab open and retry Sign In when the Google popup is available.');
            return false;
        }
        return true;
    }

    function captureCurrentDraft() {
        var ta = document.getElementById("studentWriting");
        var text = ta ? String(ta.value || "") : "";
        var genreSelect = document.getElementById("writingGenreSelect");
        return {
            reason: reason || "google-oauth",
            savedAt: new Date().toISOString(),
            text: text,
            selectedStudent: selectedStudent || "",
            manualGenreOverrideValue: manualGenreOverrideValue || "__auto__",
            writingGenreSelectValue: genreSelect ? genreSelect.value : "__auto__"
        };
    }

    function isPreviousDraftCompatible() {
        if (!previous) return false;
        if (previous.studentId && previous.studentId !== draft.studentId) return false;
        if (previous.text !== draft.text) return false;
        if ((previous.selectedStudent || '') !== draft.selectedStudent) return false;
        if ((previous.manualGenreOverrideValue || '__auto__') !== draft.manualGenreOverrideValue) return false;
        if ((previous.writingGenreSelectValue || '__auto__') !== draft.writingGenreSelectValue) return false;
        return true;
    }
}

function restoreWftOAuthDraftAfterRedirect() {
    try {
        var raw = wftLocal.getItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY);
        if (!raw) return false;
        var draft = JSON.parse(raw);
        if (draft && draft.studentId && draft.studentId !== wftStudentId(draft.selectedStudent)) {
            setOcrStatus('The sign-in draft belongs to a different student. It has been kept for recovery.', 'error');
            return false;
        }
        if (!draft || typeof draft.text !== 'string' || ['selectedStudent', 'manualGenreOverrideValue', 'writingGenreSelectValue'].some(function(key) {
            return draft[key] !== undefined && typeof draft[key] !== 'string';
        })) throw new Error('Unreadable writing draft');

        if (typeof wftReadDraft === 'function') {
            var ordinaryDraft = wftReadDraft(draft.selectedStudent || '');
            if (ordinaryDraft.record && ordinaryDraft.record.deleted) {
                setOcrStatus('Sign-in draft belongs to a removed student or class. Its bytes are kept for manual recovery.', 'error');
                return false;
            }
            var incomingDraft = { text: draft.text, genre: draft.writingGenreSelectValue || draft.manualGenreOverrideValue || '__auto__', source: null };
            if (!wftValidateDraft(incomingDraft)) throw new Error('Unreadable sign-in draft genre');
            var ordinarySnapshot = ordinaryDraft.record && ordinaryDraft.record.current;
            var targetJournal = wftReadDraftJournal(draft.selectedStudent || '');
            if (targetJournal) {
                if (targetJournal.generation === (ordinaryDraft.record ? ordinaryDraft.record.generation : '')) ordinarySnapshot = targetJournal.current;
            }
            if (ordinarySnapshot && (ordinarySnapshot.text !== '' || ordinarySnapshot.genre !== '__auto__' || ordinarySnapshot.source)
                && JSON.stringify(ordinarySnapshot) !== JSON.stringify(incomingDraft)) {
                setOcrStatus('A different browser draft exists for this student. Both drafts were kept. Review that student’s writing before restoring the sign-in draft.', 'error');
                return false;
            }
        }

        var ta = document.getElementById("studentWriting");
        if (!ta) throw new Error('Writing field unavailable');
        // A removal retry may find the exact writing already restored; other writing must stay coherent.
        var alreadyRestored = ta.value === draft.text && selectedStudent === (draft.selectedStudent || '')
            && manualGenreOverrideValue === (draft.manualGenreOverrideValue || '__auto__')
            && document.getElementById('writingGenreSelect').value === (draft.writingGenreSelectValue || draft.manualGenreOverrideValue || '__auto__');
        if (ta.value !== '' && !alreadyRestored) {
            setOcrStatus('Saved writing is kept for recovery. Clear the current writing and retry restoration when ready.', 'error');
            return false;
        }
        ta.value = draft.text;
        selectedStudent = draft.selectedStudent || '';
        try { wftLocal.setItem("wft_selectedStudent", selectedStudent); } catch (e2) { }
        var studentSelect = document.getElementById("studentSelect");
        if (studentSelect) {
            if (selectedStudent && !Array.from(studentSelect.options).some(function(option) { return option.value === selectedStudent; })) {
                var recoveredOption = document.createElement('option');
                recoveredOption.value = selectedStudent;
                recoveredOption.textContent = selectedStudent + ' (recovered draft)';
                studentSelect.appendChild(recoveredOption);
            }
            studentSelect.value = selectedStudent;
        }
        manualGenreOverrideValue = draft.manualGenreOverrideValue || '__auto__';
        var genreSelect = document.getElementById("writingGenreSelect");
        if (genreSelect) genreSelect.value = draft.writingGenreSelectValue || manualGenreOverrideValue;
        if (typeof syncUiState === "function") syncUiState();
        if (ta.value !== draft.text) throw new Error('Writing could not be fully restored');
        if (typeof wftLoadWritingDraft === 'function' && wftWritingDraft) {
            var restoredSnapshot = { text: ta.value, genre: genreSelect.value || '__auto__', source: null };
            wftLoadWritingDraft(selectedStudent, true);
            wftWritingDraft.allowMissingOwner = true;
            wftApplyDraft(restoredSnapshot, true);
            if (!wftSaveWritingDraft(true)) throw new Error('Restored draft could not be preserved');
        }
        wftLocal.removeItem(WFT_OAUTH_TEXTAREA_DRAFT_KEY);
        if (typeof setOcrStatus === "function" && draft.text && draft.text.trim()) {
            setOcrStatus("Restored unsaved writing after Google sign-in.", "success");
        }
        return true;
    } catch (e) {
        setOcrStatus('Saved writing could not be fully restored or consumed. Its bytes are kept for recovery; retry when storage is available.', 'error');
        return false;
    }
}

// A popup or redirect can return for a different class. Check the target's
// generation from the start of sign-in before issuing a reload handoff.
function wftSignOutSnapshot() {
    var snapshot = {};
    Object.keys(localStorage).forEach(function(key) {
        if (key.startsWith(WFT_SIGNOUT_PREFIX)) snapshot[key] = localStorage.getItem(key);
    });
    return snapshot;
}

function requestDriveAccess(onSuccess, options) {
    wftGoogleAuthOperationId += 1;
    var operation = captureWftGoogleAuthOperation();
    var generations = wftSignOutSnapshot();
    var scope = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email";
    var opts = options || {};

    if (WFT_GIS_AUTH_V2 && isWftGisTokenClientAvailable()) {
        try {
            setDriveSyncStatus("syncing", "Opening Google sign-in...");
            var tokenClient = window.google.accounts.oauth2.initTokenClient({
                client_id: GOOGLE_CLIENT_ID,
                scope: scope,
                include_granted_scopes: true,
                callback: function(response) {
                    if (!isCurrentWftGoogleAuthOperation(operation)) return;
                    if (!response || response.error) {
                        var msg = response && (response.error_description || response.error) ? (response.error_description || response.error) : "Google sign-in was cancelled or blocked.";
                        setDriveSyncStatus("error", msg);
                        return;
                    }
                    finishWftGoogleSignInWithAccessToken(response.access_token, response.expires_in, response.scope || scope, "gis-popup", onSuccess, generations);
                },
                error_callback: function(error) {
                    if (!isCurrentWftGoogleAuthOperation(operation)) return;
                    var errMsg = error && (error.message || error.type) ? (error.message || error.type) : "Google sign-in popup could not open.";
                    setDriveSyncStatus("error", errMsg);
                }
            });
            tokenClient.requestAccessToken({ prompt: opts.prompt || "select_account" });
            return;
        } catch (gisErr) {
            wftDebugError("[WFT Auth] GIS sign-in failed; falling back to redirect:", gisErr);
        }
    }

    // Fallback: older implicit redirect flow. Use the current deployed URL
    // instead of a hardcoded GitHub URL so custom domains can complete auth.
    var redirectUri = getWftOAuthRedirectUri();
    var authUrl = "https://accounts.google.com/o/oauth2/v2/auth"
        + "?client_id=" + encodeURIComponent(GOOGLE_CLIENT_ID)
        + "&redirect_uri=" + encodeURIComponent(redirectUri)
        + "&response_type=token"
        + "&include_granted_scopes=true"
        + "&prompt=" + encodeURIComponent(opts.prompt || "select_account")
        + "&scope=" + encodeURIComponent(scope);

    if (!saveWftOAuthDraftBeforeRedirect(typeof onSuccess === "function" ? "sync" : "sign-in")) return;
    wftTab.setItem('wft_login_start', JSON.stringify(generations));
    window.location.href = authUrl;
}

function handleGoogleSignIn() {
    if (!GOOGLE_CLIENT_ID) {
      alert("Google OAuth Client ID is missing from the app configuration.");
      return;
    }
    requestDriveAccess();
}

function showSignedOutState() {
    googleUser = null;
    driveAccessToken = null;
    driveFolderId = null;
    resetWftSyncStateAfterSignOut();
    var signInBtnHeader = document.getElementById("googleSignInBtnHeader");
    var userInfoHeader = document.getElementById("googleUserInfoHeader");
    try { if (wftRetainedOwner()) setWftWorkspaceLocked(true); }
    catch (e) { setWftWorkspaceLocked(true); }
    if (signInBtnHeader) signInBtnHeader.style.display = "flex";
    if (userInfoHeader) userInfoHeader.style.display = "none";
    setDriveSyncStatus("", "Not synced");
    setDuplicateSyncMaintenanceStatus("Sign in with Google Drive to check for duplicate sync files.", 0, false);
}

function restoreGoogleSessionOnce() {
    if (!driveAccessToken) {
        restoreGoogleStateFromStorage();
    }
}

function showWftSessionActions(retry) {
    if (!wftWorkspaceLocked) return;
    document.getElementById('workspaceSignIn').hidden = retry;
    document.getElementById('workspaceRetry').hidden = !retry;
    document.getElementById('workspaceSignOut').hidden = false;
    document.getElementById(retry ? 'workspaceRetry' : 'workspaceSignOut').focus();
}

function retryWftVerification() {
    if (!wftSyncState.awaitingDriveIdentity || !isWftTokenValid()) return handleGoogleSignOut();
    wftGoogleAuthOperationId += 1;
    showWftSessionActions(false);
    setDriveSyncStatus('syncing', 'Checking your saved Google session…');
    fetchGoogleUserInfo(driveAccessToken);
}

function fetchGoogleUserInfo(token) {
    var operation = captureWftGoogleAuthOperation();
    operation.generations = wftSignOutSnapshot();
    fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: "Bearer " + token }
    }).then(function(r) {
        if (!r.ok) throw new Error('Google account lookup failed.');
        return r.json();
    }).then(async function(info) {
        if (!isCurrentWftGoogleAuthOperation(operation) || token !== driveAccessToken || !isWftTokenValid()) return;
        if (!info || !info.id) throw new Error('Google account not verified.');
        if (wftSyncState.awaitingDriveIdentity) {
            if (!await selectWftWorkspace(info, operation, token, wftSyncState.tokenExpiresAt)) return;
            if (!isCurrentWftGoogleAuthOperation(operation) || token !== driveAccessToken || !isWftTokenValid()) return;
        } else if (!googleUser || googleUser.id !== info.id) {
            throw new Error('Drive account changed.');
        }
        wftSyncState.awaitingDriveIdentity = false;
        setWftWorkspaceLocked(false);
        googleUser = info;
        wftSyncState.googleUser = info;
        try { wftLocal.setItem(GOOGLE_USER_CACHE_KEY, JSON.stringify(info)); } catch (e) { }

        showSignedInState(info);

        // ── WFT Sync V2: use V2 merge/sync instead of old Drive loading ──
        if (WFT_SYNC_ENGINE_V2) {
            startWftSyncPolling();
            syncWftNow("sign-in", { immediate: false });
        } else {
            loadSettingsFromDrive();
            loadPortfolioFromDrive();
            syncPendingPortfolioMedia();
            startDriveAutoSync();
        }
    }).catch(function(e) {
        if (!isCurrentWftGoogleAuthOperation(operation) || token !== driveAccessToken || !isWftTokenValid()) return;
        wftDebugError("Failed to fetch user info:", e);
        if (wftSyncState.awaitingDriveIdentity) {
            showSignedInState({ name: 'Account unverified' });
            if (!document.getElementById('workspaceRecovery').hidden) {
                setDriveSyncStatus('error', 'Your saved session is still here. Retry the repair or sign out on this device.');
                showWftSessionActions(true);
                return;
            }
            setDriveSyncStatus('error', wftWorkspaceLocked
                ? 'We couldn’t verify your Google account. Your session is still saved on this device. Retry or sign out to end the session.'
                : 'Could not verify your Drive account. Sign out and reconnect before syncing.');
            showWftSessionActions(true);
            return;
        }
        // A fresh sign-in already verified this profile during migration.
        if (googleUser && googleUser.id) return;
        var cachedUser = getCachedGoogleUser();
        if (cachedUser) {
            googleUser = cachedUser;
            showSignedInState(cachedUser);
        } else if (driveAccessToken || hasPersistedGoogleConnection()) {
            googleUser = { name: "Connected" };
            showSignedInState(googleUser);
        }
        setDriveSyncStatus("error", "Reconnect may be needed");
    });
}

function showSignedInState(info) {
    var signInBtnHeader = document.getElementById("googleSignInBtnHeader");
    var userInfoHeader = document.getElementById("googleUserInfoHeader");
    if (signInBtnHeader) signInBtnHeader.style.display = "none";
    if (userInfoHeader) userInfoHeader.style.display = "flex";
    var displayName = (info && (info.name || info.email)) ? (info.name || info.email) : "Connected";
    var photoUrl = (info && (info.picture || info.photoURL)) ? (info.picture || info.photoURL) : "";
    setDuplicateSyncMaintenanceStatus("Checking for duplicate sync files after Drive connects...", 0, true);
    var nameElHeader = document.getElementById("googleUserNameHeader");
    if (nameElHeader) nameElHeader.textContent = displayName;
    var avatarHeader = document.getElementById("googleUserAvatarHeader");
    if (avatarHeader) {
        if (photoUrl) {
            avatarHeader.src = photoUrl;
            avatarHeader.style.display = "inline-block";
        } else {
            avatarHeader.style.display = "none";
        }
    }
    setDriveSyncStatus("syncing", "Connecting...");
}

// ── WFT Sync V2: reset sync state on sign-out ──
function resetWftSyncStateAfterSignOut() {
    // A new sign-in can start a save while the old upload is still returning.
    manualSyncId += 1;
    manualSyncInProgress = false;
    wftGoogleAuthOperationId += 1;
    if (wftSyncState.syncDebounceTimer) {
        clearTimeout(wftSyncState.syncDebounceTimer);
        wftSyncState.syncDebounceTimer = null;
    }
    stopWftSyncPolling();
    wftSyncState.signedIn = false;
    wftSyncState.accessToken = null;
    wftSyncState.tokenExpiresAt = 0;
    wftSyncState.googleUser = null;
    wftSyncState.folderId = null;
    wftSyncState.settingsFileId = null;
    wftSyncState.portfolioFileId = null;
    wftSyncState.isSyncing = false;
    wftSyncState.currentSyncPromise = null;
    // A late request must never publish status or clear a newer run's lock.
    wftSyncState.syncRunId += 1;
    wftSyncState.explicitSaveInProgress = false;
    wftSyncState.imageUploadInProgress = false;
    wftSyncState.pendingSettingsPush = false;
    wftSyncState.pendingPortfolioPush = false;
    wftSyncState.portfolioNeedsApproval = false;
    wftSyncState.portfolioConflict = '';
    wftSyncState.awaitingDriveIdentity = false;
    wftSyncState.pendingDeletionsPush = false;
    wftSyncState.needsSyncAfterCurrent = false;
    wftSyncState.lastSyncedSettingsHash = "";
    wftSyncState.lastSyncedPortfolioHash = "";
    wftSyncState.lastSyncedDeletionsHash = "";
    wftSyncState.localSettingsCounter = 0;
    wftSyncState.localPortfolioCounter = 0;
    wftSyncState.localDeletionsCounter = 0;
    wftSyncState.lastSyncedSettingsCounter = 0;
    wftSyncState.lastSyncedPortfolioCounter = 0;
    wftSyncState.lastSyncedDeletionsCounter = 0;
    wftSyncState.lastPollAt = 0;
    clearWftSyncBlockState();
    // The channel belongs to this page; keep it for a later sign-in and close on unload.
}
// ── WFT_BROADCAST_CHANNEL_V1: BroadcastChannel for multi-tab sync coordination ──
// ES5 compatible; creation is guarded so it fails gracefully in older browsers.
var wftSyncChannel = null;

function clearWftLocalStorageAfterSignOut() {
    // v5: signing out disconnects Google/Drive but keeps local app data on this device.
    // Do not remove wft_settings, wft_students, wft_selectedStudent, wft_portfolio,
    // wft_deletions, or pending local sync data here.
    var exactKeys = [
        "wft_oauth_pending_action",
        WFT_DRIVE_FOLDER_ID_CACHE_KEY,
        WFT_SETTINGS_FILE_ID_CACHE_KEY,
        WFT_PORTFOLIO_FILE_ID_CACHE_KEY,
        WFT_DELETIONS_FILE_ID_CACHE_KEY,
        WFT_PORTFOLIO_INDEX_FILE_ID_CACHE_KEY,
        (typeof WFT_DRIVE_STUDENTS_FOLDER_ID_KEY !== "undefined") ? WFT_DRIVE_STUDENTS_FOLDER_ID_KEY : "",
        (typeof WFT_DRIVE_MEDIA_FOLDER_ID_KEY !== "undefined") ? WFT_DRIVE_MEDIA_FOLDER_ID_KEY : ""
    ];
    var prefixes = [
        "wft_drive_student_file_",
        "wft_drive_media_folder_"
    ];
    var i;
    var p;
    var key;
    var keysToRemove = [];

    for (i = 0; i < exactKeys.length; i += 1) {
        if (exactKeys[i] && keysToRemove.indexOf(exactKeys[i]) === -1) {
            keysToRemove.push(exactKeys[i]);
        }
    }

    try {
        for (key of wftLocal.keys()) {
            if (!key) continue;
            for (p = 0; p < prefixes.length; p += 1) {
                if (key.indexOf(prefixes[p]) === 0 && keysToRemove.indexOf(key) === -1) {
                    keysToRemove.push(key);
                    break;
                }
            }
        }
    } catch (e) { }

    for (i = 0; i < keysToRemove.length; i += 1) {
        try {
            wftLocal.removeItem(keysToRemove[i]);
        } catch (e2) { }
    }
}
// Discard this tab's access without clearing shared data or signing out
// another teacher. Recheck on resume even if the storage event was missed.
function disconnectWftTab(linked) {
    if (linked) {
        setWftWorkspaceLocked(true);
        // Preserve unsynced changes from every tab. Drafts are journaled on input.
        if (wftSyncState.pendingSettingsPush || wftSyncState.pendingDeletionsPush) markWftPortfolioDirty('sign-out');
    }
    var cleared = clearWftTokenSession();
    wftTokenPersistenceWarning = '';
    stopDriveAutoSync();
    showSignedOutState();
    updateSyncPortfolioButtonState();
    return cleared;
}

function checkWftSignOut() {
    if (wftSessionCurrent()) return;
    try { wftSessionGeneration = wftGeneration(wftWorkspaceId); }
    catch (e) { /* Leave the class locked until storage is available. */ }
    disconnectWftTab(true);
}

window.addEventListener('storage', function(event) {
    if (event.key === wftSignOutKey(wftWorkspaceId)) checkWftSignOut();
});
window.addEventListener('pageshow', checkWftSignOut);
document.addEventListener('visibilitychange', function() {
    if (!document.hidden) checkWftSignOut();
});

function handleGoogleSignOut() {
    wftGoogleAuthOperationId += 1;
    var linked = true;
    try { linked = !!wftRetainedOwner(); } catch (e) { /* Keep uncertain records locked. */ }
    var token = driveAccessToken;
    var published = true;
    if (linked) {
        try {
            var next = createWftId('logout');
            localStorage.setItem(wftSignOutKey(wftWorkspaceId), next);
            wftSessionGeneration = next;
        } catch (e) {
            // Deletion does not require free quota. Even a tab that missed
            // the broadcast must reject its old session on return.
            try {
                localStorage.removeItem(wftSignOutKey(wftWorkspaceId));
                wftSessionGeneration = '';
            } catch (removeError) { published = false; }
            try { if (!published && wftSyncChannel) wftSyncChannel.postMessage({ type: 'sign-out' }); } catch (ignore) {}
        }
    }
    var sessionCleared = disconnectWftTab(linked);
    var legacyCleared = clearPersistedGoogleState();
    clearWftLocalStorageAfterSignOut();
    var success = sessionCleared && legacyCleared && published;
    setDriveSyncStatus(success ? '' : 'error', success
        ? 'Signed out - local data kept on this device'
        : 'This tab is disconnected. Retry Sign Out before reloading and check other open tabs. Saved work is still on this device.');
    if (!success && linked) {
        showWftSessionActions(false);
        document.getElementById('workspaceSignOut').textContent = 'Retry sign-out';
        document.getElementById('workspaceSignIn').hidden = true;
    }
    if (token) {
        fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(token), {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" }
        }).catch(function() {});
    }
}

function setDriveSyncStatus(state, text) {
    if (wftWorkspaceLocked) {
        var gateStatus = document.getElementById('workspaceStatus');
        if (gateStatus) gateStatus.textContent = state === 'error' || state === 'syncing' ? text : '';
    }
    if (wftSyncState.portfolioConflict) {
        var detail = state === 'error' && text && text !== wftSyncState.portfolioConflict ? ' ' + text : '';
        state = 'error';
        text = wftSyncState.portfolioConflict + detail;
    }
    if (wftTokenPersistenceWarning && state !== 'error') { state = 'error'; text = wftTokenPersistenceWarning; }
    wftSyncLog("[WFT Sync] status", state || "", text || "", getWftSyncDebugSnapshot());
    var dot = document.getElementById("driveSyncDot");
    var txt = document.getElementById("driveSyncText");
    var dotHeader = document.getElementById("driveSyncDotHeader");
    var txtHeader = document.getElementById("driveSyncTextHeader");
    var dotClass = "drive-sync-dot" + (state ? " " + state : "");
    if (dot) { dot.className = dotClass; }
    if (dotHeader) { dotHeader.className = dotClass; }
    if (txt) txt.textContent = text || "";
    if (txtHeader) txtHeader.textContent = text || "";
    var visibleStatus = document.getElementById('portfolioSaveStatus');
    if (visibleStatus) visibleStatus.textContent = (/^Drive /i.test(text || '') ? '' : 'Drive: ') + (text || 'Not connected. Connect Drive to save a portfolio.')
        + (state === 'synced' && /^(Portfolio synced|Manual sync complete|Synced)(\s|$)/.test(text || '') ? ' · Confirmed at ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
    if (state === 'error' && typeof warnIfPortfolioUnsynced === 'function') warnIfPortfolioUnsynced();
    var recoveryAction = document.getElementById('syncRecoveryAction');
    if (recoveryAction) {
        recoveryAction.hidden = state !== 'error';
        recoveryAction.textContent = wftSyncState.portfolioConflict && document.getElementById('reviewReset')?.hidden === false
            ? 'Review reset' : 'Review recovery options';
    }
    var reason = document.getElementById('storageRecoveryReason');
    if (reason) {
        reason.hidden = state !== 'error';
        reason.textContent = reason.hidden ? '' : text;
    }
}

// ── WFT Sync Engine V2 guarded Drive fetch ──
function parseWftGoogleApiErrorText(text) {
    var parsed = null;
    var error = {
        status: 0,
        message: text || "Google Drive error",
        reason: "",
        raw: text || ""
    };

    try {
        parsed = JSON.parse(text);
        if (parsed && parsed.error) {
            error.status = Number(parsed.error.code || 0);
            error.message = parsed.error.message || error.message;

            if (parsed.error.errors && parsed.error.errors.length) {
                error.reason = parsed.error.errors[0].reason || "";
            } else if (parsed.error.status) {
                error.reason = parsed.error.status;
            }
        }
    } catch (e) { }

    return error;
}

function captureWftArchiveConnection() {
    return { token: wftSyncState.accessToken, legacyToken: driveAccessToken };
}

function assertWftArchiveConnection(connection) {
    // A refreshed token cannot prove the same account; require a fresh archive attempt.
    if (connection && (connection.token !== wftSyncState.accessToken || connection.legacyToken !== driveAccessToken)) {
        throw new Error('Drive connection changed during the archive. The current class was retained. Please retry with the intended account.');
    }
}

function wftDriveFetch(url, options, archiveConnection, isCurrentRequest) {
    options = options || {};
    var logUrl = url.includes('upload_id=') ? url.split('?')[0] : url;
    wftSyncLog("[WFT Sync] Drive fetch start", (options.method || "GET"), logUrl);

    if (url.indexOf("https://www.googleapis.com/") !== 0 &&
        url.indexOf("https://www.googleapis.com/upload/") !== 0) {
        return Promise.reject(new Error("Blocked non-Google API URL"));
    }

    if (!navigator.onLine) {
        setDriveSyncStatus("error", "Offline - will sync later");
        return Promise.reject(new Error("OFFLINE"));
    }

    if (!isWftTokenValid()) {
        wftSyncState.authBlocked = true;
        setDriveSyncStatus("error", "Session expired - please sign in again.");
        return Promise.reject(new Error("TOKEN_EXPIRED"));
    }

    options.headers = options.headers || {};
    options.headers.Authorization = "Bearer " + wftSyncState.accessToken;

    try { assertWftWorkspaceAccount(); assertWftArchiveConnection(archiveConnection); }
    catch (e) { return Promise.reject(e); }
    return fetch(url, options).then(function (response) {
        wftSyncLog("[WFT Sync] Drive fetch response", response.status, (options.method || "GET"), logUrl);
        if (response.ok) return response;

        return response.text().then(function (text) {
            var parsed = parseWftGoogleApiErrorText(text);
            wftSyncErrorLog("[WFT Sync] Drive fetch error body", response.status, parsed);
            var err = new Error(parsed.message || "Google Drive error");
            err.status = response.status;
            err.reason = parsed.reason;
            err.raw = parsed.raw;

            if (isCurrentRequest && !isCurrentRequest()) throw err;

            if (response.status === 401) {
                wftSyncState.authBlocked = true;
                setDriveSyncStatus("error", "Session expired - please sign in again.");
            } else if (response.status === 404) {
                err.notFound = true;
                setDriveSyncStatus("error", "Drive file not found - will recreate on next sync.");
            } else if (response.status === 403 && /quota|rate/i.test(parsed.reason + " " + parsed.message)) {
                wftSyncState.quotaBlocked = true;
                setDriveSyncStatus("error", "Drive quota or rate limit reached.");
            } else if (response.status === 403) {
                wftSyncState.permissionBlocked = true;
                setDriveSyncStatus("error", "Drive permission issue - please reconnect.");
            } else {
                setDriveSyncStatus("error", "Drive sync needs attention.");
            }

            throw err;
        });
    });
}

function clearWftSyncBlockState() {
    wftSyncState.quotaBlocked = false;
    wftSyncState.permissionBlocked = false;
    wftSyncState.authBlocked = false;
    wftSyncState.lastError = null;
}

/* --- Drive Folder Management --- */

function getCachedWftDriveFolderId() {
    try {
        return wftLocal.getItem(WFT_DRIVE_FOLDER_ID_CACHE_KEY) || "";
    } catch (e) {
        return "";
    }
}

function setCachedWftDriveFolderId(folderId) {
    if (!folderId) return;
    driveFolderId = folderId;
    wftSyncState.folderId = folderId;
    try {
        wftLocal.setItem(WFT_DRIVE_FOLDER_ID_CACHE_KEY, folderId);
    } catch (e) { }
    syncLegacyGoogleGlobalsFromState();
}

function getWftDriveFileCacheKey(filename) {
    if (filename === WFT_SETTINGS_FILENAME) return WFT_SETTINGS_FILE_ID_CACHE_KEY;
    if (filename === WFT_PORTFOLIO_FILENAME) return WFT_PORTFOLIO_FILE_ID_CACHE_KEY;
    if (filename === WFT_DELETIONS_FILENAME) return WFT_DELETIONS_FILE_ID_CACHE_KEY;
    if (filename === "portfolio-index.json") return WFT_PORTFOLIO_INDEX_FILE_ID_CACHE_KEY;
    return "";
}

function getCachedWftDriveFileId(filename) {
    var key = getWftDriveFileCacheKey(filename);
    if (!key) return "";
    try {
        return wftLocal.getItem(key) || "";
    } catch (e) {
        return "";
    }
}

function setCachedWftDriveFileId(filename, fileId) {
    var key = getWftDriveFileCacheKey(filename);
    if (!fileId || !key) return;
    if (filename === WFT_SETTINGS_FILENAME) {
        wftSyncState.settingsFileId = fileId;
    } else if (filename === WFT_PORTFOLIO_FILENAME) {
        wftSyncState.portfolioFileId = fileId;
    } else if (filename === WFT_DELETIONS_FILENAME) {
        wftSyncState.deletionsFileId = fileId;
    }
    try {
        wftLocal.setItem(key, fileId);
    } catch (e) { }
}

function clearCachedWftDriveFileId(filename) {
    var key = getWftDriveFileCacheKey(filename);
    if (filename === WFT_SETTINGS_FILENAME) {
        wftSyncState.settingsFileId = null;
    } else if (filename === WFT_PORTFOLIO_FILENAME) {
        wftSyncState.portfolioFileId = null;
    } else if (filename === WFT_DELETIONS_FILENAME) {
        wftSyncState.deletionsFileId = null;
    }
    if (!key) return;
    try {
        wftLocal.removeItem(key);
    } catch (e) { }
}

function validateCachedDriveFolderPromise(folderId, archiveConnection) {
    if (!folderId) return Promise.resolve(false);

    var url = "https://www.googleapis.com/drive/v3/files/"
        + encodeURIComponent(folderId)
        + "?fields=id,name,mimeType,trashed";

    if (!isWftTokenValid()) return Promise.resolve(false);

    wftSyncLog("[WFT Sync][FOLDER] cached folder validation start", folderId);
    assertWftArchiveConnection(archiveConnection);
    return fetch(url, {
        headers: { Authorization: "Bearer " + wftSyncState.accessToken }
    }).then(function (response) {
        wftSyncLog("[WFT Sync][FOLDER] cached folder validation response", response.status, folderId);
        if (!response.ok) return false;
        return response.json();
    }).then(function (folder) {
        var valid = !!(folder &&
            folder.id === folderId &&
            folder.name === DRIVE_FOLDER_NAME &&
            folder.mimeType === "application/vnd.google-apps.folder" &&
            folder.trashed === false);

        wftSyncLog("[WFT Sync][FOLDER] cached folder validation", { folderId: folderId, valid: valid });
        return valid;
    }).catch(function (e) {
        wftSyncWarn("[WFT Sync][FOLDER] cached folder validation failed", { folderId: folderId, error: e });
        return false;
    });
}

function getWftFolderSyncFileSummary(folderId, archiveConnection) {
    var query = "'" + escapeDriveQueryValue(folderId) + "' in parents"
        + " and trashed=false"
        + " and (name='" + escapeDriveQueryValue(WFT_SETTINGS_FILENAME) + "'"
        + " or name='" + escapeDriveQueryValue(WFT_PORTFOLIO_FILENAME) + "'"
        + " or name='" + escapeDriveQueryValue(WFT_DELETIONS_FILENAME) + "')";
    var url = "https://www.googleapis.com/drive/v3/files"
        + "?q=" + encodeURIComponent(query)
        + "&fields=files(id,name,modifiedTime,createdTime,size,mimeType)"
        + "&orderBy=modifiedTime desc";

    return wftDriveFetch(url, undefined, archiveConnection).then(function (response) {
        return response.json();
    }).then(function (data) {
        var files = data && data.files ? data.files : [];
        var summary = {
            folderId: folderId,
            hasSettings: false,
            hasPortfolio: false,
            hasDeletions: false,
            newestTime: "",
            settingsFileId: "",
            portfolioFileId: "",
            deletionsFileId: "",
            fileCount: files.length
        };
        var i;
        var file;
        var time;

        for (i = 0; i < files.length; i += 1) {
            file = files[i];
            time = file.modifiedTime || file.createdTime || "";
            if (!summary.newestTime || time > summary.newestTime) {
                summary.newestTime = time;
            }
            if (file.name === WFT_SETTINGS_FILENAME && !summary.settingsFileId) {
                summary.hasSettings = true;
                summary.settingsFileId = file.id;
            }
            if (file.name === WFT_PORTFOLIO_FILENAME && !summary.portfolioFileId) {
                summary.hasPortfolio = true;
                summary.portfolioFileId = file.id;
            }
            if (file.name === WFT_DELETIONS_FILENAME && !summary.deletionsFileId) {
                summary.hasDeletions = true;
                summary.deletionsFileId = file.id;
            }
        }

        return summary;
    }).catch(function (e) {
        assertWftArchiveConnection(archiveConnection);
        wftSyncWarn("[WFT Sync][FOLDER] sync file summary failed", { folderId: folderId, error: e });
        return { folderId: folderId, hasSettings: false, hasPortfolio: false, hasDeletions: false, newestTime: "", settingsFileId: "", portfolioFileId: "", deletionsFileId: "", fileCount: 0 };
    });
}

function chooseCanonicalDriveFolderPromise(folders, archiveConnection) {
    if (!folders || !folders.length) return Promise.resolve(null);
    if (folders.length === 1) return Promise.resolve(folders[0]);

    wftSyncWarn("[WFT Sync][FOLDER] duplicate WritingFeedbackTool folders detected", { count: folders.length, folders: folders });

    var chain = Promise.resolve([]);
    folders.forEach(function (folder) {
        chain = chain.then(function (summaries) {
            return getWftFolderSyncFileSummary(folder.id, archiveConnection).then(function (summary) {
                summary.folder = folder;
                summaries.push(summary);
                return summaries;
            });
        });
    });

    return chain.then(function (summaries) {
        assertWftArchiveConnection(archiveConnection);
        var best = null;
        var i;
        var score;
        var bestScore = -1;

        for (i = 0; i < summaries.length; i += 1) {
            score = 0;
            if (summaries[i].hasSettings) score += 10;
            if (summaries[i].hasPortfolio) score += 10;
            if (summaries[i].hasDeletions) score += 5;
            if (summaries[i].newestTime) score += 1;

            if (!best || score > bestScore || isNewerTiedSummary()) {
                best = summaries[i];
                bestScore = score;
            }
        }

        function isNewerTiedSummary() {
            if (score !== bestScore) return false;
            return String(summaries[i].newestTime || summaries[i].folder.modifiedTime || "") > String(best.newestTime || best.folder.modifiedTime || "");
        }

        if (!best) return folders[0];

        if (best.settingsFileId) setCachedWftDriveFileId(WFT_SETTINGS_FILENAME, best.settingsFileId);
        if (best.portfolioFileId) setCachedWftDriveFileId(WFT_PORTFOLIO_FILENAME, best.portfolioFileId);
        if (best.deletionsFileId) setCachedWftDriveFileId(WFT_DELETIONS_FILENAME, best.deletionsFileId);

        wftSyncWarn("[WFT Sync][FOLDER] selected canonical folder", {
            selectedFolderId: best.folderId,
            duplicateCount: folders.length,
            reason: best.hasSettings && best.hasPortfolio ? "contains both sync files" : (best.hasSettings || best.hasPortfolio ? "contains one sync file" : "newest folder fallback"),
            hasSettings: best.hasSettings,
            hasPortfolio: best.hasPortfolio,
            hasDeletions: best.hasDeletions
        });

        return best.folder;
    });
}

function ensureDriveFolder(callback, onError) {
    ensureDriveFolderPromise()
        .then(function (folderId) {
            callback(folderId);
        }, function (e) {
            wftSyncErrorLog("[WFT Sync][FOLDER] legacy folder resolver failed", e);
            wftDebugError("Drive folder error:", e);
            setDriveSyncStatus("error", "Sync error");
            if (onError) onError(e);
        });
}

function saveFileToDrive(filename, content, mimeType, callback, isCurrentSave, expected, signal) {
    if (!driveAccessToken) { if (callback) callback(new Error("Not signed in"), null, null); return; }
    var connection = captureWftArchiveConnection();
    try {
        preflightWftRequiredStorage();
        if (filename === WFT_SETTINGS_FILENAME) {
            var settings = JSON.parse(content);
            validateWftRequiredStorage('wft_settings', settings);
            delete settings.apiKey;
            content = JSON.stringify(settings);
        }
    }
    catch (e) { if (callback) callback(e, null, null); return; }
    if (!isCurrentSave) setDriveSyncStatus("syncing", "Syncing...");
    ensureDriveFolder(function(folderId) {
        findWftFilesByNamePromise(filename, !!expected).then(function(data) {
            assertWftArchiveConnection(connection);
            preflightWftRequiredStorage();
            if (filename === WFT_PORTFOLIO_FILENAME) {
                if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
                getLocalPortfolioSnapshot();
                validateWftPortfolioShape(JSON.parse(content));
            }
            var existing = data && data.length > 0 ? data[0].id : null;
            // Recheck on every attempt, including a retry after a timeout.
            // A newly created or changed file needs a fresh download and merge.
            if (expected?.check) expected.check();
            if (expected && ((typeof wftReports !== 'undefined' && wftReports && data.length>1) || existing !== expected.id || (existing &&
                (!expected.modifiedTime || expected.modifiedTime !== data[0].modifiedTime)))) {
                var kind = filename === WFT_SETTINGS_FILENAME ? 'class settings' :
                    filename === WFT_DELETIONS_FILENAME ? 'class history' : 'portfolio';
                throw portfolioSyncProblem('The Drive ' + kind + ' changed. Sync again to include the newer changes.');
            }
            if (existing && filename.startsWith('wft-unassigned-')) {
                throw portfolioSyncProblem('The separate Drive copy changed. Retry sync to verify it.');
            }
            var url, method, body;
            if (existing) {
                url = "https://www.googleapis.com/upload/drive/v3/files/" + existing + "?uploadType=multipart&fields=id,name,modifiedTime";
                method = "PATCH";
            } else {
                url = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime";
                method = "POST";
            }
            var boundary = "----WFTBoundary" + Date.now();
            var meta = existing ? "{}" : JSON.stringify({ name: filename, parents: [folderId] });
            const payload=new Blob([content],{type:mimeType});
            const large=payload.size>WFT_MULTIPART_LIMIT;
            var headers;
            if (large) {
                url=url.replace('uploadType=multipart','uploadType=resumable');
                headers={'Content-Type':'application/json','X-Upload-Content-Type':mimeType,
                    'X-Upload-Content-Length':String(payload.size)};
                body=meta;
            } else {
                headers={'Content-Type':'multipart/related; boundary='+boundary};
                body = "--" + boundary + "\r\nContent-Type: application/json\r\n\r\n" + meta + "\r\n--" + boundary + "\r\nContent-Type: " + mimeType + "\r\n\r\n" + content + "\r\n--" + boundary + "--";
            }
            if (existing && expected?.etag) headers['If-Match'] = expected.etag;
            if (isCurrentSave && !isCurrentSave()) throw new Error('The save has expired.');
            return wftDriveFetch(url,{method,headers,body,signal},connection,isCurrentSave).then(async function (r) {
                if (large) {
                    const session=r.headers.get('Location');
                    if (!session?.startsWith('https://www.googleapis.com/upload/drive/v3/files'))
                        throw portfolioSyncProblem('Drive did not return an upload session. Retry sync.');
                    if (isCurrentSave && !isCurrentSave()) throw new Error('The save has expired.');
                    if (expected?.check) expected.check();
                    r=await wftDriveFetch(session,{method:'PUT',body:payload,redirect:'error',signal,
                        headers:{'Content-Type':mimeType}},connection,isCurrentSave);
                }
                return r.json();
            }).then(function (fileData) {
                assertWftArchiveConnection(connection);
                if (!fileData || typeof fileData.id !== 'string' || !fileData.id.trim()) throw new Error("Drive upload did not return a Drive file ID.");
                if (fileData && fileData.id) {
                    setCachedWftDriveFileId(filename, fileData.id);
                }
                return fileData;
            });
        }).then(function(fileData) {
            preflightWftRequiredStorage();
            var now = new Date();
            var fileId = fileData && fileData.id ? fileData.id : getCachedWftDriveFileId(filename);
            if (!isCurrentSave) setDriveSyncStatus("synced", "Synced " + now.toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}));
            if (callback) callback(null, fileId, fileData || null);
        }).catch(function(e) {
            wftDebugError("Drive save error:", e);
            if (isCurrentSave && !isCurrentSave()) { if (callback) callback(e, null, null); return; }
            if (e && e.status === 404) {
                clearCachedWftDriveFileId(filename);
                if (!isCurrentSave) setDriveSyncStatus("error", "Drive file not found - retrying will recreate it.");
            } else {
                if (!isCurrentSave) setDriveSyncStatus("error", "Sync failed");
            }
            if (callback) callback(e, null, null);
        });
    }, function(e) { if (callback) callback(e, null, null); });
}

// ── WFT Sync Engine V2 Promise wrappers ──
function ensureDriveFolderPromise(archiveConnection) {
    archiveConnection = archiveConnection || captureWftArchiveConnection();
    assertWftArchiveConnection(archiveConnection);
    syncStateFromLegacyGoogleGlobals();
    assertWftArchiveConnection(archiveConnection);
    wftSyncLog("[WFT Sync][FOLDER] ensureDriveFolderPromise start", { memoryFolderId: driveFolderId || "", cachedFolderId: getCachedWftDriveFolderId() || "", runId: wftSyncState.syncRunId || 0 });

    if (wftSyncState.isSyncing &&
        wftSyncState.folderResolutionPromise &&
        wftSyncState.folderResolutionRunId === wftSyncState.syncRunId) {
        wftSyncLog("[WFT Sync][FOLDER] reusing run folder resolution", { runId: wftSyncState.syncRunId, folderId: wftSyncState.folderId || driveFolderId || "" });
        return wftSyncState.folderResolutionPromise;
    }

    var memoryFolderId = driveFolderId || wftSyncState.folderId || "";
    var cachedFolderId = memoryFolderId || getCachedWftDriveFolderId();

    // A cached folder may have acquired a same-name sibling on another device.
    var activeReports = typeof wftReports !== 'undefined' && wftReports;
    var validation = activeReports ? Promise.resolve(false) : validateCachedDriveFolderPromise(cachedFolderId, archiveConnection);
    var resolutionPromise = validation.then(function (valid) {
        assertWftArchiveConnection(archiveConnection);
        if (valid) {
            setCachedWftDriveFolderId(cachedFolderId);
            return cachedFolderId;
        }

        var query = "name='" + escapeDriveQueryValue(DRIVE_FOLDER_NAME) + "'"
            + " and mimeType='application/vnd.google-apps.folder'"
            + " and trashed=false";
        var searchUrl = "https://www.googleapis.com/drive/v3/files"
            + "?q=" + encodeURIComponent(query)
            + "&fields=nextPageToken,incompleteSearch,files(id,name,modifiedTime)"
            + "&orderBy=modifiedTime desc";

        return wftDriveFetch(searchUrl, undefined, archiveConnection).then(function(response) {
            return response.json();
        }).then(function(data) {
            var files = data && data.files ? data.files : [];
            wftSyncLog("[WFT Sync][FOLDER] folder search result", files.length, files);

            assertWftArchiveConnection(archiveConnection);
            if (activeReports && (!Array.isArray(data?.files) || files.length>1 || data.incompleteSearch || data.nextPageToken ||
                files.some(file=>!file.id || file.name!==DRIVE_FOLDER_NAME)))
                throw portfolioSyncProblem('Review duplicate class folders in Drive before syncing.');
            return chooseCanonicalDriveFolderPromise(files, archiveConnection).then(function (selected) {
                assertWftArchiveConnection(archiveConnection);
                if (selected && selected.id) {
                    setCachedWftDriveFolderId(selected.id);
                    return selected.id;
                }

                if (typeof reviewingClassReset !== 'undefined' && reviewingClassReset) {
                    throw portfolioSyncProblem('The class folder is missing. Check your Drive account before reviewing the reset.');
                }
                return wftDriveFetch("https://www.googleapis.com/drive/v3/files", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        name: DRIVE_FOLDER_NAME,
                        mimeType: "application/vnd.google-apps.folder"
                    })
                }, archiveConnection).then(function(createResponse) {
                    return createResponse.json();
                }).then(function(folder) {
                    assertWftArchiveConnection(archiveConnection);
                    if (!folder || !folder.id) {
                        throw new Error("NO_DRIVE_FOLDER");
                    }
                    wftSyncLog("[WFT Sync][FOLDER] created Drive folder", folder);
                    setCachedWftDriveFolderId(folder.id);
                    return folder.id;
                });
            });
        });
    }).then(function (folderId) {
        assertWftArchiveConnection(archiveConnection);
        if (folderId) {
            setCachedWftDriveFolderId(folderId);
        }
        return folderId;
    }).catch(function (e) {
        if (wftSyncState.folderResolutionPromise === resolutionPromise) {
            wftSyncState.folderResolutionPromise = null;
            wftSyncState.folderResolutionRunId = 0;
        }
        throw e;
    });

    if (wftSyncState.isSyncing) {
        wftSyncState.folderResolutionRunId = wftSyncState.syncRunId;
        wftSyncState.folderResolutionPromise = resolutionPromise;
    }

    return resolutionPromise;
}

function saveFileToDriveOncePromise(filename, content, mimeType, expected) {
    const controller=new AbortController();
    return new Promise(function (resolve, reject) {
        var settled = false;

        var timer = setTimeout(function () {
            if (settled) return;
            settled = true;
            controller.abort();
            reject(new Error("SAVE_FILE_TIMEOUT:" + filename));
        }, new Blob([content]).size>WFT_MULTIPART_LIMIT ? 4*WFT_SAVE_FILE_TIMEOUT_MS : WFT_SAVE_FILE_TIMEOUT_MS);

        try {
            saveFileToDrive(filename, content, mimeType, function (err, fileId, saved) {
                if (settled) return;
                if (err) {
                    settled = true;
                    clearTimeout(timer);
                    reject(err);
                    return;
                }
                settled = true;
                clearTimeout(timer);
                if (expected?.check) expected.saved=saved;
                resolve(fileId || null);
            }, function () { return !settled; }, expected, controller.signal); // The V2 caller owns status, including after timeout.
        } catch (e) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(e);
        }
    });
}

function isTransientWftDriveError(err) {
    if (!err) return false;
    var status = Number(err.status || 0);
    if ([0, 408, 429, 500, 502, 503, 504].includes(status)) return true;
    var msg = String(err.message || "");
    return /network|timeout|failed to fetch|SAVE_FILE_TIMEOUT/i.test(msg);
}

function saveFileToDrivePromise(filename, content, mimeType, expected) {
    var maxAttempts = 3;
    var connection = captureWftArchiveConnection();
    function attempt(n) {
        try { assertWftArchiveConnection(connection); } catch (e) { return Promise.reject(e); }
        return saveFileToDriveOncePromise(filename, content, mimeType, expected).catch(function (err) {
            if (err.wftPortfolioRecovery || err.status === 412) throw err;
            // An interrupted create may already have committed. Reconcile
            // against the full file list before attempting another upload.
            if (expected?.check && expected.id===null) throw err;
            var retryNotFound = false;
            if (err && err.status === 404) {
                clearCachedWftDriveFileId(filename);
                retryNotFound = true;
            }
            if (n >= maxAttempts || (!retryNotFound && !isTransientWftDriveError(err))) {
                throw err;
            }
            var delay = retryNotFound ? 250 : (500 * Math.pow(2, n - 1));
            wftSyncWarn("[WFT Sync][FILE] Drive save error; retrying", { filename: filename, attempt: n + 1, error: err && (err.message || err.status) });
            return new Promise(function (resolve) {
                setTimeout(resolve, delay);
            }).then(function () {
                return attempt(n + 1);
            });
        });
    }
    return attempt(1);
}

// ── WFT Sync Engine V2 fingerprints ──
function stableStringify(value) {
    if (value === null || typeof value !== "object") {
        return JSON.stringify(value);
    }

    if (Array.isArray(value)) {
        return "[" + value.map(function (item) {
            return stableStringify(item);
        }).join(",") + "]";
    }

    var keys = Object.keys(value).sort();

    return "{" + keys.map(function (key) {
        return JSON.stringify(key) + ":" + stableStringify(value[key]);
    }).join(",") + "}";
}

function getWftHash(value) {
    var json = "";
    var hash = 0;
    var i;
    var chr;

    try {
        json = typeof value === "string" ? value : stableStringify(value || {});
    } catch (e) {
        json = String(Date.now());
    }

    for (i = 0; i < json.length; i += 1) {
        chr = json.charCodeAt(i);
        hash = ((hash << 5) - hash) + chr;
        hash = hash | 0;
    }

    return String(hash);
}

function cloneWftJson(value) {
    try {
        return JSON.parse(JSON.stringify(value));
    } catch (e) {
        return value;
    }
}

function normalizeSettingsForFingerprint(settings) {
    var copy = cloneWftJson(settings || {});

    delete copy.lastSyncedAt;
    delete copy.lastSyncStatus;
    delete copy.syncMeta;
    delete copy.uiState;
    delete copy.updatedAt;
    delete copy.apiKey;

    return copy;
}

function normalizePortfolioForFingerprint(portfolio) {
    var copy = cloneWftJson(portfolio || {});

    delete copy.lastSyncedAt;
    delete copy.lastSyncStatus;
    delete copy.syncMeta;
    delete copy.uiState;
    delete copy.updatedAt;
    delete copy.__syncMeta;

    return copy;
}

function getSettingsFingerprint(settings) {
    return getWftHash(normalizeSettingsForFingerprint(settings || {}));
}

function getPortfolioFingerprint(portfolio) {
    return getWftHash(normalizePortfolioForFingerprint(portfolio || {}));
}

function normalizeDeletionsForFingerprint(deletions) {
    var copy = cloneWftJson(deletions || {});
    delete copy.updatedAt;
    delete copy.lastSyncedAt;
    delete copy.lastSyncStatus;
    delete copy.syncMeta;
    return copy;
}

function getDeletionsFingerprint(deletions) {
    return getWftHash(normalizeDeletionsForFingerprint(normalizeDeletionsData(deletions || {})));
}

// ── WFT Sync Engine V2 local snapshot helpers ──
function getLocalSettingsSnapshot() {
    preflightWftRequiredStorage();
    var settings = readWftRequiredStorage('wft_settings');
    // An older tab's in-memory list can lag behind the saved roster.
    var rawRoster = readWftStudentChangeStorage('wft_students');
    var roster = rawRoster !== null ? JSON.parse(rawRoster) : (typeof students !== 'undefined' ? students : null);
    try {
        updateSettingsFromForm(settings);
        if (Array.isArray(roster)) settings.students = applyDeletionsToStudents(roster, getDeletionsData());
    } catch (e2) {
        if (!settings.students && Array.isArray(roster)) {
            settings.students = applyDeletionsToStudents(roster, getDeletionsData());
        }
    }

    delete settings.apiKey;
    return settings;
}

function normalizePortfolioShape(portfolio) {
    validateWftPortfolioShape(portfolio);
    return normalizePortfolioData(portfolio);
}

function getLocalPortfolioSnapshot() {
    if (typeof wftReports !== 'undefined' && wftReports) {
        if (wftReports.failure) throw wftReports.failure;
        wftReports.fullReads++;
        return structuredClone(wftReports.portfolio);
    }
    var raw = readWftStudentChangeStorage("wft_portfolio");
    if (typeof wftIdentityFailure !== 'undefined' && wftIdentityFailure) throw wftIdentityFailure;
    var data = normalizePortfolioShape(raw === null ? {} : JSON.parse(raw));
    return typeof bindPortfolioStudents === 'function' ? bindPortfolioStudents(data, getRawSettings()) : data;
}

// ── WFT Sync Engine V2 true-delete helpers ──
function getEmptyDeletionsData() {
    return {
        schemaVersion: 2,
        updatedAt: new Date().toISOString(),
        deletedStudents: {},
        restoredStudents: {},
        deletedSessions: {},
        records: []
    };
}

// WFT_TOMBSTONE_V1 — 90-day compaction for tombstone records (ES5-safe)
function compactDeletions(deletions) {
    if (!WFT_TOMBSTONE_COMPACTION_V1) { return deletions; }
    var clean = normalizeDeletionsData(deletions || {}, true);
    var nowMs = Date.now();
    var NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

    // Compact records array (primary storage)
    if (Array.isArray(clean.records)) {
        clean.records = clean.records.filter(function(rec) {
            if (!rec || !rec.deletedAt) { return true; }
            var delMs = Date.parse(rec.deletedAt);
            if (isNaN(delMs)) { return true; }
            return (nowMs - delMs) < NINETY_DAYS_MS;
        });
    }

    // Also trim legacy deletedSessions map entries older than 90 days
    if (clean.deletedSessions && typeof clean.deletedSessions === "object") {
        var keys = Object.keys(clean.deletedSessions);
        for (var k = 0; k < keys.length; k++) {
            var key = keys[k];
            var entry = clean.deletedSessions[key];
            if (entry && entry.deletedAt) {
                var ems = Date.parse(entry.deletedAt);
                if (!isNaN(ems) && (nowMs - ems) >= NINETY_DAYS_MS) {
                    delete clean.deletedSessions[key];
                }
            }
        }
    }

    // Preserve optional deletionLog if present and keep bounded (drop oldest beyond 200)
    if (Array.isArray(clean.deletionLog)) {
        clean.deletionLog = clean.deletionLog.filter(function(logEntry) {
            if (!logEntry || !logEntry.deletedAt) { return true; }
            var lms = Date.parse(logEntry.deletedAt);
            if (isNaN(lms)) { return true; }
            return (nowMs - lms) < NINETY_DAYS_MS;
        });
        if (clean.deletionLog.length > 200) {
            clean.deletionLog = clean.deletionLog.slice(clean.deletionLog.length - 200);
        }
    }

    clean.updatedAt = new Date().toISOString();
    return clean;
}

function normalizeDeletionsData(data, skipCompaction) {
    var clean = getEmptyDeletionsData();

    if (data && typeof data === "object") {
        clean = Object.assign(Object.create(null), clean, cloneWftJson(data));
        clean.schemaVersion = data.schemaVersion || 1;
        if (clean.schemaVersion < 2) { clean.schemaVersion = 2; }
        clean.updatedAt = data.updatedAt || clean.updatedAt;
        clean.deletedStudents = clean.deletedStudents && typeof clean.deletedStudents === "object" ? clean.deletedStudents : {};
        clean.restoredStudents = clean.restoredStudents && typeof clean.restoredStudents === "object" ? clean.restoredStudents : {};
        clean.deletedSessions = clean.deletedSessions && typeof clean.deletedSessions === "object" ? clean.deletedSessions : {};
        clean.records = Array.isArray(data.records) ? data.records.slice(0) : [];
    }

    // WFT_TOMBSTONE_V1 — run on every normalize/load
    return skipCompaction ? clean : compactDeletions(clean);
}

function getDeletionsData() {
    try {
        var raw = readWftStudentChangeStorage(WFT_DELETIONS_STORAGE_KEY);
        if (!raw) return getEmptyDeletionsData();
        return normalizeDeletionsData(JSON.parse(raw));
    } catch (e) {
        wftDebugWarn("[WFT Deletions] Could not parse deletions data:", e);
        return getEmptyDeletionsData();
    }
}

function saveDeletionsData(data, localOnly) {
    preflightWftRequiredStorage();
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
    validateWftRequiredStorage(WFT_DELETIONS_STORAGE_KEY, data);
    var clean = normalizeDeletionsData(data);
    clean.updatedAt = new Date().toISOString();

    try {
        var raw = JSON.stringify(clean);
        wftLocal.setItem(WFT_DELETIONS_STORAGE_KEY, raw);
        if (wftLocal.getItem(WFT_DELETIONS_STORAGE_KEY) !== raw) throw new Error('Deletion history could not be verified.');
    } catch (e) {
        wftDebugWarn("[WFT Deletions] Could not save deletions data:", e);
        throw e;
    }

    if (!localOnly && WFT_SYNC_ENGINE_V2 && !wftSuppressDirtyMarks) {
        markWftDeletionsDirty("deletions-change");
        scheduleWftCloudSync("deletions-change");
    }

    return clean;
}

function getDeletedStudentKey(studentName) {
    return "student:" + String(studentName || "").trim().toLowerCase();
}

function getDeletedSessionKey(studentName, sessionId) {
    return "session:" + String(studentName || "").trim().toLowerCase() + ":" + String(sessionId || "").trim();
}

// Order a new local decision after the changes for this name that the
// teacher has already seen, including on a device whose clock runs behind.
function nextRosterTimestamp(history, key) {
    return new Date(Math.max(Date.now(),
        getWftTombstoneTimeMs(history.deletedStudents?.[key], 'deletedAt') + 1,
        getWftTombstoneTimeMs(history.restoredStudents?.[key], 'restoredAt') + 1)).toISOString();
}

function recordStudentDeletion(studentName, deletions, studentId) {
    var name = String(studentName || "").trim();
    if (!name) return;

    var staged = !!deletions;
    deletions = deletions || getDeletionsData();
    var key = getDeletedStudentKey(name);
    deletions.deletedStudents[key] = {
        studentName: name,
        deletedAt: nextRosterTimestamp(deletions, key),
        reason: "teacher_delete"
    };
    if (!studentId && typeof wftStudentId === 'function') studentId = wftStudentId(name);
    if (studentId) deletions.deletedStudents[key].studentId = studentId;
    if (!staged) saveDeletionsData(deletions);
}

function getWftTombstoneTimeMs(record, fieldName) {
    var parsed;
    if (!record || !record[fieldName]) return 0;
    parsed = Date.parse(record[fieldName]);
    return isNaN(parsed) ? 0 : parsed;
}

function isStudentDeletedByTombstone(studentName, deletions, normalized) {
    var name = String(studentName || "").trim();
    var clean;
    var key;
    var deletedEntry;
    var restoredEntry;
    var deletedMs;
    var restoredMs;

    if (!name) return false;
    clean = normalized ? deletions : normalizeDeletionsData(deletions || {});
    key = getDeletedStudentKey(name);
    deletedEntry = Object.prototype.hasOwnProperty.call(clean.deletedStudents, key) ? clean.deletedStudents[key] : null;
    if (!deletedEntry) return false;

    restoredEntry = Object.prototype.hasOwnProperty.call(clean.restoredStudents, key) ? clean.restoredStudents[key] : null;
    if (!restoredEntry) return true;

    deletedMs = getWftTombstoneTimeMs(deletedEntry, "deletedAt");
    restoredMs = getWftTombstoneTimeMs(restoredEntry, "restoredAt");

    if (!deletedMs && restoredMs) return false;
    if (deletedMs && !restoredMs) return true;

    // A restore at the same time or after a deletion means the teacher intentionally
    // re-added the student, usually through import after a mistaken reset/clear.
    return deletedMs > restoredMs;
}

function restoreStudentDeletion(studentName, reason, deletions) {
    var name = String(studentName || "").trim();
    var staged = !!deletions;
    var key;
    var now;

    if (!name) return;

    deletions = deletions || getDeletionsData();
    key = getDeletedStudentKey(name);
    now = nextRosterTimestamp(deletions, key);

    var retired = deletions.deletedStudents[key];
    if (retired) {
        delete deletions.deletedStudents[key];
    }

    if (!deletions.restoredStudents || typeof deletions.restoredStudents !== "object") {
        deletions.restoredStudents = {};
    }

    var priorRestore = deletions.restoredStudents[key];
    deletions.restoredStudents[key] = {
        studentName: name,
        restoredAt: now,
        reason: reason || "teacher_restore"
    };

    // Restoring a deleted record explicitly is different from enrolling
    // another student. Older markers with no intent remain unverified.
    if (retired && reason !== 'teacher_readd' && !retired.studentId) deletions.restoredStudents[key].sameStudent = true;
    if (retired && retired.studentId) {
        var replacement = deletions.restoredStudents[key];
        replacement.previousStudentId = retired.studentId;
        if (priorRestore && priorRestore.studentId === retired.studentId && priorRestore.previousStudentId) {
            var earlier = new Set(priorRestore.earlierStudentIds || []);
            earlier.add(priorRestore.previousStudentId);
            earlier.delete(retired.studentId);
            if (earlier.size) replacement.earlierStudentIds = Array.from(earlier);
        }
    }
    if (!staged) saveDeletionsData(deletions);
}

function clearStudentDeletion(studentName, deletions) {
    restoreStudentDeletion(studentName, "teacher_readd", deletions);
}

function recordSessionDeletion(studentName, sessionId, deletions, observed, reason) {
    var name = String(studentName || "").trim();
    var id = String(sessionId || "").trim();
    if (!name || !id) return;

    var staged = !!deletions;
    deletions = deletions || getDeletionsData();
    // Order the deletion after the specific version the teacher removed.
    // A later, unseen revision must still pass the normal review checks.
    var seen = observed && Date.parse(observed.updatedAt || observed.createdAt);
    var now = new Date(Math.max(Date.now(), (seen || 0) + 1)).toISOString();
    var studentId = "";
    try {
        var settings = getRawSettings ? getRawSettings() : {};
        studentId = settings.studentIdMap && Object.prototype.hasOwnProperty.call(settings.studentIdMap, name) ? settings.studentIdMap[name] : "";
    } catch (e) {}
    var record = {
        id: createWftId("del"),
        type: "session",
        studentId: studentId,
        studentName: name,
        sessionId: id,
        deletedAt: now,
        deviceId: getWftDeviceId(),
        reason: reason || "teacher_delete"
    };
    deletions.deletedSessions[getDeletedSessionKey(name, id)] = cloneWftJson(record);
    if (studentId) {
        deletions.deletedSessions["session:" + studentId + ":" + id] = cloneWftJson(record);
    }
    if (!Array.isArray(deletions.records)) { deletions.records = []; }
    deletions.records.push(record);
    if (!staged) saveDeletionsData(deletions);
}

function saveWftStudentChange(change) {
    if (wftWorkspaceLocked) throw new Error('Sign in to open this class before changing student records.');
    change.committed = false;
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) {
        if (!restoreWftStudentChangeStorage(wftStudentChangeRecovery)) throw getWftStudentChangeRecoveryError();
        wftStudentChangeRecovery = null;
    }
    preflightWftRequiredStorage();
    // Do not publish a stale tab's roster. Rebase only disjoint additions.
    var rosterRaw = wftLocal.getItem('wft_students');
    function rosterConflict() {
        var error = new Error('The roster changed in another tab. Copy any unsaved writing, reload and check the roster before trying again.');
        error.rosterConflict = true;
        throw error;
    }
    if (Array.isArray(change.students) && rosterRaw !== null) {
        var stored = JSON.parse(rosterRaw);
        if (JSON.stringify(stored) !== JSON.stringify(students)) {
            if (!change.addOnly || !students.every(function(name) { return stored.includes(name); })) rosterConflict();
            var extra = stored.filter(function(name) { return !students.includes(name); });
            if (extra.some(function(name) {
                return change.students.some(function(next) { return next.toLowerCase() === name.toLowerCase(); });
            })) rosterConflict();
            change.students = change.students.concat(extra).sort(function(a, b) { return a.localeCompare(b); });
            change.priorRoster = stored;
        }
    }
    var keys = ['wft_portfolio', WFT_DELETIONS_STORAGE_KEY];
    var rosterChanged = Array.isArray(change.students);
    var settings;
    if (rosterChanged) {
        keys.push('wft_students', 'wft_selectedStudent', 'wft_settings');
        if (change.addOnly) keys.push('wft_portfolio_upload');
        settings = cloneWftJson(change.settings || readWftRequiredStorage('wft_settings'));
        settings.students = change.students;
        var storedSettings = readWftRequiredStorage('wft_settings');
        if (Object.prototype.hasOwnProperty.call(storedSettings, 'apiKey')) settings.apiKey = storedSettings.apiKey;
        else delete settings.apiKey;
    }
    if (rosterChanged && typeof stageStudentDirectory === 'function') {
        change.identitySettings = stageStudentDirectory(change, settings, storedSettings);
    }
    var draftWrites = typeof prepareWritingDraftStudentChange === 'function' ? prepareWritingDraftStudentChange(change) : {};
    var previous = {};
    keys = keys.concat(Object.keys(draftWrites));
    keys.forEach(function(key) { previous[key] = wftLocal.getItem(key); });
    if (rosterChanged && previous.wft_students !== rosterRaw) rosterConflict();
    var savedPortfolio;
    var rosterView = typeof renderStudentList === 'function' && renderStudentList.versions;
    var reviewedRaw = rosterView && rosterView.raw;
    try {
        // Save writing before markers; publish sync changes only after every required write succeeds.
        if (change.portfolio !== undefined) savedPortfolio = savePortfolioData(change.portfolio, true, change.identitySettings);
        if (change.deletions !== undefined) saveDeletionsData(change.deletions, true);
        if (rosterChanged) {
            wftLocal.setItem('wft_students', JSON.stringify(change.students));
            wftLocal.setItem('wft_selectedStudent', change.selectedStudent);
            wftLocal.setItem('wft_settings', JSON.stringify(settings));
            if (change.addOnly && WFT_SYNC_ENGINE_V2 && !wftSuppressDirtyMarks) rememberClassEdit(true);
        }
        Object.keys(draftWrites).forEach(function(key) {
            if (draftWrites[key] === null) wftLocal.removeItem(key);
            else wftLocal.setItem(key, draftWrites[key]);
        });
    } catch (e) {
        if (rosterView) rosterView.raw = reviewedRaw;
        if (!restoreWftStudentChangeStorage(previous)) {
            wftStudentChangeRecovery = previous;
            throw getWftStudentChangeRecoveryError();
        }
        throw e;
    }
    // Publication/refresh errors after this point cannot roll back the committed class change.
    change.committed = true;
    if (change.nextPending) pendingPortfolioSync = change.nextPending;
    if (rosterChanged) {
        students = change.students;
        try {
            if (selectedStudent !== change.selectedStudent && typeof closeCropModal === "function") closeCropModal();
        } catch (e) {
            wftDebugWarn('Class change saved; crop UI could not close:', e);
        }
        selectedStudent = change.selectedStudent;
        try {
            if (typeof finishWritingDraftStudentChange === 'function') finishWritingDraftStudentChange(change, draftWrites);
        } catch (e) {
            wftDebugWarn('Class change saved; draft view could not refresh:', e);
        }
    }
    if (!wftSuppressDirtyMarks) {
        if (WFT_SYNC_ENGINE_V2) {
            if (rosterChanged) markWftSettingsDirty('roster-change');
            if (change.deletions !== undefined) markWftDeletionsDirty('deletions-change');
        }
        if (savedPortfolio !== undefined) syncSavedPortfolioData(savedPortfolio);
        if (WFT_SYNC_ENGINE_V2) {
            scheduleWftCloudSync('student-change');
        }
    }
}

function applyDeletionsToStudents(studentList, deletions) {
    var cleanDeletions = normalizeDeletionsData(deletions || {});
    var source = Array.isArray(studentList) ? studentList : [];
    var result = [];
    var i;
    var name;

    for (i = 0; i < source.length; i += 1) {
        name = getWftStudentName(source[i]);
        if (!name) continue;
        if (isStudentDeletedByTombstone(name, cleanDeletions)) continue;
        result.push(source[i]);
    }

    return result;
}

// A legacy move can predate the current namesake. Missing ownership
// evidence must not be used to discard a replacement student's work.
function moveMatchesStudent(move, owner, restoration) {
    var sourceId = move.studentId || (restoration && restoration.previousStudentId);
    if (sourceId) return !owner || sourceId === owner;
    if (!restoration) return true;
    return Date.parse(move.movedAt) > Date.parse(restoration.restoredAt);
}

// A replacement can be renamed before its first sync. The active deletion
// then names the replacement, while Drive still holds the retired owner.
function deletionFollowsReplacement(marker, owner, log) {
    var key = getDeletedStudentKey(marker.studentName);
    var restore = log.restoredStudents[key];
    return log.deletedStudents[key] === marker && restore &&
        restore.studentName === marker.studentName && restore.studentId === marker.studentId &&
        Date.parse(restore.restoredAt) < Date.parse(marker.deletedAt) && retiredStudentId(restore, owner);
}

// Older copies could rename a legacy enrollment before persisting its
// directory. Only use the source enrollment, never the new name or clock.
function renameSourceId(name, history) {
    var key = getDeletedStudentKey(name);
    var deletion = history.deletedStudents[key];
    if (!deletion || deletion.studentId) return deletion?.studentId;
    var source = history.restoredStudents[key];
    if (source?.studentId) return source.studentId;
    if (source?.reason === 'teacher_readd' && !source.previousStudentId &&
        Number.isFinite(Date.parse(source.restoredAt))) return legacyStudentId(name, source);
}

// The change log gets to a peer before settings. A spelling correction
// retires the original label but restores the same ID under the new one.
function renamedStudentTarget(name, id, history) {
    if (!id) return '';
    var source = history.restoredStudents[getDeletedStudentKey(name)];
    if (isStudentDeletedByTombstone(name, history, true)) {
        // The old label may already have been reused and deleted again.
        // Follow only a documented predecessor, never an unrelated owner.
        var deletion = history.deletedStudents[getDeletedStudentKey(name)];
        if (renameSourceId(name, history) !== id && !deletionFollowsReplacement(deletion, id, history)) return '';
    } else if (!retiredStudentId(source, id) &&
        !(source?.studentId === id && source.studentName !== name &&
          getDeletedStudentKey(source.studentName) === getDeletedStudentKey(name))) return '';
    var target = '';
    for (var marker of Object.values(history.restoredStudents)) {
        if (marker.studentId !== id || !marker.studentName || marker.studentName === name ||
            isStudentDeletedByTombstone(marker.studentName, history, true)) continue;
        if (target && target !== marker.studentName) throw studentIdentityConflict(name);
        target = marker.studentName;
    }
    return target;
}

function applyDeletionsToPortfolio(portfolio, deletions, options) {
    var review = options && options.review;
    var cleanPortfolio = normalizePortfolioShape(portfolio || {});
    var cleanDeletions = normalizeDeletionsData(deletions || {});
    var moves = cleanDeletions.sessionMoves || {};
    var verifiedLocal;
    var result = Object.create(null);
    var settings = getRawSettings() || {};
    var studentName;

    function holdRetired(name, marker, sessions) {
        if (!sessions.length) return;
        if (!review) throw studentIdentityConflict(name);
        (review.retired ||= new Set()).add(name);
        (review.markers ||= new Map()).set(name, marker);
        review.set(name, sessions);
    }

    for (studentName in cleanPortfolio) {
        if (!Object.prototype.hasOwnProperty.call(cleanPortfolio, studentName)) continue;

        var studentData = cloneWftJson(cleanPortfolio[studentName]);
        var enrollment = cleanDeletions.restoredStudents[getDeletedStudentKey(studentName)];
        var currentId = typeof portfolioStudentId === 'function' ? portfolioStudentId(studentName, studentData) : studentData.studentId;
        var deleted = isStudentDeletedByTombstone(studentName, cleanDeletions);
        if (options?.remote && !options.preflight && typeof renameSourceId === 'function') {
            // Reusing a spelling replaces its deletion marker. The old ID
            // still identifies the student at the verified destination.
            var sourceId = currentId || (deleted && renameSourceId(studentName, cleanDeletions));
            var target = renamedStudentTarget(studentName, sourceId, cleanDeletions);
            if (target && (!currentId || currentId === sourceId)) {
                // A move list can only mention essays known to the renaming
                // device. Keep newly arrived work under its immutable ID.
                if (wftStudentId(target, settings) !== sourceId) throw studentIdentityConflict(studentName);
                var remaining = unaccountedStudentSessions(studentName, studentData, cleanDeletions, target);
                var unknown = remaining.filter(function(piece) { return !piece.studentId; });
                holdRetired(studentName, { studentId: sourceId, studentName: studentName,
                    restoredAt: enrollment?.restoredAt || cleanDeletions.deletedStudents[getDeletedStudentKey(studentName)].deletedAt }, unknown);
                var tagged = remaining.filter(function(piece) { return piece.studentId === sourceId; });
                if (tagged.length) {
                    // Another input may be moving out of this slot (even in
                    // a swap). Check collisions at the final destinations.
                    if (Object.hasOwn(result, target)) throw studentIdentityConflict(target);
                    result[target] = { studentId: sourceId, sessions: tagged };
                }
                continue;
            }
        }
        if (deleted) {
            var deletion = cleanDeletions.deletedStudents[getDeletedStudentKey(studentName)];
            var deletedId = deletion.studentId || (options?.remote && !options.preflight &&
                typeof renameSourceId === 'function' && renameSourceId(studentName, cleanDeletions));
            if (deletedId && currentId && deletedId !== currentId) {
                // Never drop previously unseen work just because its owner retired.
                if (deletionFollowsReplacement(deletion, currentId, cleanDeletions)) {
                    if (options?.remote && options.preflight &&
                        renamedStudentTarget(studentName, currentId, cleanDeletions) &&
                        studentData.sessions.every(function(piece) { return piece.studentId === currentId; })) continue;
                    var retiredLog = { records: getWftDeletionRecords(cleanDeletions).filter(function(record) {
                        return record && record.studentId === currentId;
                    }) };
                    var unseen = cleanPortfolio[studentName].sessions.filter(function(session) {
                        return !isStudentSessionDeleted(getSessionKey(session), currentId, retiredLog,
                            session.updatedAt || session.createdAt, session.lamportClock, studentName);
                    });
                    if (!unseen.length) continue;
                    // A replacement can itself be renamed before the original
                    // owner's last upload arrives. Only a proven prior ID with
                    // a live successor may pass preflight for separate storage.
                    if (options?.remote && renamedStudentTarget(studentName, deletedId, cleanDeletions) &&
                        unseen.every(function(piece) { return piece.studentId === currentId; })) {
                        if (options.preflight) continue;
                        if (!Object.values(settings.studentIdMap || {}).includes(currentId)) {
                            holdRetired(studentName, enrollment, unseen);
                            continue;
                        }
                    }
                }
                throw portfolioOwnershipProblem('A deletion belongs to a different student named ' + studentName + '. Download a backup and review the class before syncing.');
            }
            continue;
        }

        if (options?.remote && enrollment && typeof priorLegacyOwner === 'function' &&
            priorLegacyOwner(studentName, enrollment, currentId)) {
            holdRetired(studentName, enrollment, studentData.sessions);
            continue;
        }
        if (options?.remote && enrollment && typeof retiredStudentId === 'function' && retiredStudentId(enrollment, currentId)) {
            var unaccounted = unaccountedStudentSessions(studentName, studentData, cleanDeletions);
            // A current student with another label is not a retired owner.
            // A missing move in that case needs review, never a silent archive.
            if (unaccounted.length && Object.values(settings.studentIdMap || {}).includes(currentId)) throw studentIdentityConflict(studentName);
            holdRetired(studentName, enrollment, unaccounted);
            continue;
        }
        var sessions = Array.isArray(studentData.sessions) ? studentData.sessions : [];
        var filteredSessions = [];
        var i;

        for (i = 0; i < sessions.length; i += 1) {
            var session = sessions[i];
            var sessionId = getSessionKey(session);
            // The same ID under the corrected name must survive a stale download.
            var move = moves[JSON.stringify([studentName, sessionId])];
            if (move && move.to && move.to !== studentName) {
                var owner = session.studentId || studentData.studentId;
                var restoredOwner = cleanDeletions.restoredStudents[getDeletedStudentKey(studentName)];
                if (moveMatchesStudent(move, owner, restoredOwner)) continue;
                if (!owner) throw studentIdentityConflict(studentName);
            }

            var studentId = session.studentId || portfolio[studentName].studentId || '';
            var reuse = cleanDeletions.restoredStudents[getDeletedStudentKey(studentName)];
            // A pure deletion filter can return unbound work. Check ownership
            // before any Drive import or lookup that could give it a local ID.
            var binding = options?.remote || Object.hasOwn(settings.studentIdMap || {}, studentName);
            var ambiguous = binding && !studentId && reuse && typeof uncertainLegacySession === 'function' &&
                uncertainLegacySession(studentName, session, cleanDeletions, true);
            if (!studentId && !ambiguous && !(reuse && reuse.previousStudentId) && settings.studentIdMap &&
                Object.hasOwn(settings.studentIdMap, studentName)) studentId = settings.studentIdMap[studentName];
            if (!isStudentSessionDeleted(sessionId, studentId, cleanDeletions, session.updatedAt || session.createdAt, session.lamportClock, studentName)) {
                if (ambiguous || (!studentId && reuse && reuse.previousStudentId)) {
                    if (!verifiedLocal) verifiedLocal = getLocalPortfolioSnapshot();
                    if (!sameLegacyPiece(verifiedLocal[studentName], session, wftStudentId(studentName, settings))) {
                        if (!review) throw studentIdentityConflict(studentName);
                        if (!review.has(studentName)) review.set(studentName, []);
                        review.get(studentName).push(session);
                    }
                }
                filteredSessions.push(session);
            }
        }

        var restored = cleanDeletions.restoredStudents[getDeletedStudentKey(studentName)];
        if (!filteredSessions.length && restored && typeof retiredStudentId === 'function' &&
            retiredStudentId(restored, studentData.studentId)) continue;
        // A peer may already have accepted the corrected spelling while its
        // old name-only portfolio still has the fully accounted-for source slot.
        if (!filteredSessions.length && restored && restored.studentId &&
            restored.studentName !== studentName && getDeletedStudentKey(restored.studentName) === getDeletedStudentKey(studentName) &&
            (!studentData.studentId || studentData.studentId === restored.studentId) &&
            settings.studentIdMap?.[restored.studentName] === restored.studentId) continue;
        studentData.sessions = filteredSessions;
        if (Object.hasOwn(result, studentName)) throw studentIdentityConflict(studentName);
        result[studentName] = studentData;
    }

    return rebuildWftPortfolioDerivedStats(result);
}

function mergeWftDeletions(localDeletions, cloudDeletions) {
    var localClean = normalizeDeletionsData(localDeletions || {});
    var cloudClean = normalizeDeletionsData(cloudDeletions || {});
    var merged = Object.assign(Object.create(null), cloneWftJson(cloudClean), cloneWftJson(localClean), getEmptyDeletionsData());
    var recordsByKey = {};

    if (localClean.sessionMoves || cloudClean.sessionMoves) merged.sessionMoves = {};
    ['deletedStudents', 'restoredStudents', 'deletedSessions', 'sessionMoves'].forEach(function (collection) {
        var timeField = collection === 'restoredStudents' ? 'restoredAt' : collection === 'sessionMoves' ? 'movedAt' : 'deletedAt';
        [cloudClean, localClean].forEach(function (source) {
            Object.keys(source[collection] || {}).forEach(function (key) {
                var incoming = source[collection][key];
                var current = merged[collection][key];
                if (!current || getWftTombstoneTimeMs(incoming, timeField) >= getWftTombstoneTimeMs(current, timeField)) {
                    merged[collection][key] = cloneWftJson(incoming);
                }
            });
        });
    });

    cloudClean.records.concat(localClean.records).forEach(function (record) {
        if (!record || typeof record !== 'object') return;
        var key = record.id ? 'id:' + record.id : 'content:' + stableStringify(record);
        var current = recordsByKey[key];
        if (!current || getWftTombstoneTimeMs(record, 'deletedAt') >= getWftTombstoneTimeMs(current, 'deletedAt')) {
            recordsByKey[key] = cloneWftJson(record);
        }
    });
    merged.records = Object.keys(recordsByKey).map(function (key) { return recordsByKey[key]; });

    merged.updatedAt = new Date().toISOString();
    return merged;
}

function saveDeletionsLocalOnly(deletions, reason) {
    preflightWftRequiredStorage();
    validateWftRequiredStorage(WFT_DELETIONS_STORAGE_KEY, deletions);
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
    try {
        wftLocal.setItem(WFT_DELETIONS_STORAGE_KEY, JSON.stringify(normalizeDeletionsData(deletions || {})));
    } catch (e) {
        wftDebugWarn("[WFT Sync] Could not save merged deletions locally:", e);
        throw e;
    }
}

function getWftDeletionCounts(deletions) {
    var clean = normalizeDeletionsData(deletions || {});
    return {
        students: Object.keys(clean.deletedStudents || {}).length,
        restores: Object.keys(clean.restoredStudents || {}).length,
        sessions: Object.keys(clean.deletedSessions || {}).length
    };
}

// ── WFT Sync Engine V2 dirty flags and debounced queue ──
function markWftSettingsDirty(reason) {
    wftSyncState.pendingSettingsPush = true;
    wftSyncState.localSettingsCounter += 1;
    wftSyncLog("[WFT Sync] settings dirty", reason, wftSyncState.localSettingsCounter);
}

// An enrollment or preference edit may be the only offline change. Retain
// the account and retry intent without authorizing a portfolio upload.
function rememberClassEdit(enrollment, before, after, form, gradeChanged) {
    if (!driveAccessToken && !googleUser?.id) return;
    var raw = wftLocal.getItem('wft_portfolio_upload');
    var intent = raw ? JSON.parse(raw) : { account: googleUser?.id || '', metadataOnly: true };
    var fields = new Set(intent.fields || []);
    if (!enrollment) {
        for (var field of new Set(Object.keys(before).concat(Object.keys(after)))) {
            if (['apiKey','students','studentIdMap','studentRecords','studentIdentityVersion'].includes(field)) continue;
            if (wftPreferenceView && Object.hasOwn(form,field) && form[field] === wftPreferenceView[field]) continue;
            if (stableStringify(before[field]) !== stableStringify(after[field])) fields.add(field);
        }
        // The other tab may already have saved the same grade for someone else.
        if (gradeChanged || wftGradeFields.some(function(key) { return fields.has(key); })) {
            wftGradeFields.forEach(function(key) { fields.add(key); });
        }
        if (!fields.size) return;
    }
    intent.fields = Array.from(fields);
    intent.settings = true;
    if (enrollment) intent.deletions = true;
    intent.revision = createWftId('upload');
    wftLocal.setItem('wft_portfolio_upload', JSON.stringify(intent));
}

// Keep retry intent separate from the Drive index. The index cannot restore writing.
function markWftPortfolioDirty(reason) {
    try {
        var account = googleUser && googleUser.id || '';
        var prior = JSON.parse(wftLocal.getItem('wft_portfolio_upload') || '{}');
        // Signing out must not promote a class-only retry to a writing upload.
        var classOnly = reason === 'sign-out' && !wftSyncState.pendingPortfolioPush && (!prior.revision || prior.metadataOnly);
        wftLocal.setItem('wft_portfolio_upload', JSON.stringify({
            account: prior.revision && reason !== 'explicit-sync-to-portfolio' ? prior.account : prior.account || account,
            revision: createWftId('upload'),
            fields: prior.fields,
            metadataOnly: classOnly || undefined,
            disconnected: reason !== 'explicit-sync-to-portfolio' && (prior.disconnected || (!prior.revision && !driveAccessToken)),
            settings: !!(prior.settings || wftSyncState.pendingSettingsPush),
            deletions: !!(prior.deletions || wftSyncState.pendingDeletionsPush || reason === 'reset-class')
        }));
    } catch (e) {
        wftSyncState.retryInMemory = true;
        wftDebugWarn('Could not persist upload status. Keep this tab open and retry.', e);
    }
    if (classOnly) return;
    if (reason === 'explicit-sync-to-portfolio') wftSyncState.portfolioNeedsApproval = false;
    wftSyncState.pendingPortfolioPush = true;
    wftSyncState.localPortfolioCounter += 1;
    wftSyncLog("[WFT Sync] portfolio dirty", reason, wftSyncState.localPortfolioCounter);
}

function markWftDeletionsDirty(reason) {
    wftSyncState.pendingDeletionsPush = true;
    wftSyncState.localDeletionsCounter += 1;
    wftSyncLog("[WFT Sync] deletions dirty", reason, wftSyncState.localDeletionsCounter);
}

function scheduleWftCloudSync(reason) {
    if (!WFT_SYNC_ENGINE_V2) return;

    syncStateFromLegacyGoogleGlobals();

    if (!wftSyncState.signedIn && !driveAccessToken) return;

    if (wftSyncState.syncDebounceTimer) {
        clearTimeout(wftSyncState.syncDebounceTimer);
    }

    wftSyncState.syncDebounceTimer = setTimeout(function () {
        wftSyncState.syncDebounceTimer = null;
        syncWftNow(reason || "local-change", { immediate: false });
    }, WFT_SYNC_DEBOUNCE_MS);
}

function flushWftCloudSyncNow(reason) {
    if (wftSyncState.syncDebounceTimer) {
        clearTimeout(wftSyncState.syncDebounceTimer);
        wftSyncState.syncDebounceTimer = null;
    }

    return syncWftNow(reason || "manual", { immediate: true });
}

// ── WFT Sync Engine V2 Drive file helpers ──
function escapeDriveQueryValue(value) {
    return String(value || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function validateCachedDriveFilePromise(fileId, filename, folderId) {
    if (!fileId || !folderId) return Promise.resolve(false);

    var url = "https://www.googleapis.com/drive/v3/files/"
        + encodeURIComponent(fileId)
        + "?fields=id,name,parents,trashed,modifiedTime,createdTime,size,mimeType";

    if (!isWftTokenValid()) return Promise.resolve(false);

    wftSyncLog("[WFT Sync][FILE] cached file validation start", { filename: filename, fileId: fileId });
    return fetch(url, {
        headers: { Authorization: "Bearer " + wftSyncState.accessToken }
    }).then(function (response) {
        wftSyncLog("[WFT Sync][FILE] cached file validation response", response.status, { filename: filename, fileId: fileId });
        if (!response.ok) return false;
        return response.json();
    }).then(function (file) {
        var parents = file && file.parents ? file.parents : [];
        var valid = !!(file && file.id === fileId && file.name === filename && file.trashed === false && parents.indexOf(folderId) !== -1);
        wftSyncLog("[WFT Sync][FILE] cached file validation", { filename: filename, fileId: fileId, valid: valid });
        if (!valid) clearCachedWftDriveFileId(filename);
        return valid ? file : false;
    }).catch(function (e) {
        wftSyncWarn("[WFT Sync][FILE] cached file validation failed", { filename: filename, fileId: fileId, error: e });
        clearCachedWftDriveFileId(filename);
        return false;
    });
}

function findWftFilesByNamePromise(filename, requireFullList, discovered) {
    wftSyncLog("[WFT Sync][FILE] find files start", filename);
    return ensureDriveFolderPromise().then(function (folderId) {
        var cachedFileId = "";
        if (filename === WFT_SETTINGS_FILENAME) cachedFileId = wftSyncState.settingsFileId;
        else if (filename === WFT_PORTFOLIO_FILENAME) cachedFileId = wftSyncState.portfolioFileId;
        else if (filename === WFT_DELETIONS_FILENAME) cachedFileId = wftSyncState.deletionsFileId;
        cachedFileId = cachedFileId || getCachedWftDriveFileId(filename);

        return (requireFullList ? Promise.resolve(null) : validateCachedDriveFilePromise(cachedFileId, filename, folderId)).then(function (cachedFile) {
            var query;
            var url;

            if (cachedFile) {
                wftSyncLog("[WFT Sync][FILE] using cached file", filename, cachedFile.id);
                return [cachedFile];
            }

            query = "name='" + escapeDriveQueryValue(filename) + "'";
            // Pre-ID clients strip portfolio metadata when saving. Discover
            // separate backups in the same class folder on the same request.
            if (discovered) query = "(" + query + " or name contains 'wft-unassigned-')";
            query += " and '" + escapeDriveQueryValue(folderId) + "' in parents"
                + " and trashed=false";

            url = "https://www.googleapis.com/drive/v3/files"
                + "?q=" + encodeURIComponent(query)
                + "&fields=nextPageToken,incompleteSearch,files(id,name,modifiedTime,createdTime,size,mimeType)"
                + (discovered ? "&pageSize=1000" : "") + "&orderBy=modifiedTime desc";

            return wftDriveFetch(url).then(function (response) {
                return response.json();
            }).then(function (data) {
                if (requireFullList && (!data || !Array.isArray(data.files) || data.incompleteSearch || data.nextPageToken)) {
                    throw new Error('Drive could not verify every portfolio file. Review duplicate files before archiving.');
                }
                var files = data && data.files ? data.files : [];
                if (discovered) files = files.filter(function(file) {
                    if (!file.name || file.name === filename) return true;
                    if (/^wft-unassigned-[a-f0-9]{64}\.json$/.test(file.name)) discovered.add(file.name);
                    return false;
                });
                wftSyncLog("[WFT Sync][FILE] find files result", filename, files.length, files);
                if (requireFullList && typeof wftReports !== 'undefined' && wftReports && files.length>1)
                    throw portfolioSyncProblem('Duplicate '+filename+' files. Review the copies on Drive before syncing.');
                if (files.length && !requireFullList) {
                    setCachedWftDriveFileId(filename, files[0].id);
                }
                return files;
            });
        });
    });
}

function chooseCanonicalWftFile(files) {
    if (!files || !files.length) return null;
    return files[0];
}

function downloadWftJsonFilePromise(fileId, requiredShape, version) {
    wftSyncLog("[WFT Sync][FILE] download JSON start", fileId);
    var url = "https://www.googleapis.com/drive/v3/files/"
        + encodeURIComponent(fileId)
        + "?alt=media";

    return wftDriveFetch(url).then(function (response) {
        if (version) version.etag = response.headers?.get?.('ETag');
        return response.text();
    }).then(function (text) {
        if (!text && !requiredShape) return null;

        try {
            var parsed = JSON.parse(text);
            if (requiredShape === 'settings') validateWftRequiredStorage('wft_settings', parsed);
            else if (requiredShape === 'deletions') validateWftRequiredStorage(WFT_DELETIONS_STORAGE_KEY, parsed);
            else if (requiredShape === 'student') {
                if (!parsed || parsed.format !== 'student-portfolio-v1') throw new TypeError('Invalid student portfolio file');
                validateWftPortfolioShape({ student: parsed });
            } else if (requiredShape === 'index') {
                if (parsed && parsed.format === 'portfolio-index-v1' && (!parsed.students || typeof parsed.students !== 'object' || Array.isArray(parsed.students))) throw new TypeError('Invalid portfolio index students');
            } else if (requiredShape) validateWftPortfolioShape(parsed);
            wftSyncLog("[WFT Sync][FILE] download JSON parsed", fileId, getWftHash(parsed));
            return parsed;
        } catch (e) {
            wftSyncWarn("[WFT Sync] download JSON parse failed", fileId, e);
            if (requiredShape) throw e;
            return null;
        }
    });
}

function uploadWftJsonFilePromise(filename, data, expected) {
    preflightWftRequiredStorage();
    if (filename === WFT_SETTINGS_FILENAME) {
        data = cloneWftJson(data);
        delete data.apiKey;
    }
    if (filename === WFT_SETTINGS_FILENAME) validateWftRequiredStorage('wft_settings', data);
    if (filename === WFT_DELETIONS_FILENAME) validateWftRequiredStorage(WFT_DELETIONS_STORAGE_KEY, data);
    if (filename === WFT_PORTFOLIO_FILENAME) {
        getLocalPortfolioSnapshot();
        validateWftPortfolioShape(data);
    }
    wftSyncLog("[WFT Sync][FILE] upload JSON start", filename);
    var content = JSON.stringify(data || {}, null, 2);
    var intendedHash = filename === WFT_SETTINGS_FILENAME
        ? getSettingsFingerprint(data)
        : (filename === WFT_DELETIONS_FILENAME ? getDeletionsFingerprint(data) : (filename === "portfolio-index.json" || filename.startsWith('wft-unassigned-') ? getWftHash(data || {}) : getPortfolioFingerprint(data)));

    return saveFileToDrivePromise(filename, content, "application/json", expected)
        .then(function () {
            wftSyncLog("[WFT Sync][FILE] upload JSON saved", filename, intendedHash);
            return findWftFilesByNamePromise(filename).then(function (files) {
                var canonical = chooseCanonicalWftFile(files);
                if (canonical && canonical.id) {
                    setCachedWftDriveFileId(filename, canonical.id);
                }
                return canonical && canonical.id ? canonical.id : files;
            });
        })
        .catch(function (e) {
            if (String(e.message || "").indexOf("SAVE_FILE_TIMEOUT:") !== 0) {
                throw e;
            }

            return findWftFilesByNamePromise(filename).then(function (files) {
                var canonical = chooseCanonicalWftFile(files);

                if (!canonical) {
                    throw e;
                }

                return downloadWftJsonFilePromise(canonical.id, filename === WFT_SETTINGS_FILENAME ? 'settings' : (filename === WFT_DELETIONS_FILENAME ? 'deletions' : filename === WFT_PORTFOLIO_FILENAME)).then(function (cloudData) {
                    var cloudHash = filename === WFT_SETTINGS_FILENAME
                        ? getSettingsFingerprint(cloudData || {})
                        : (filename === WFT_DELETIONS_FILENAME ? getDeletionsFingerprint(cloudData || {}) : (filename === "portfolio-index.json" || filename.startsWith('wft-unassigned-') ? getWftHash(cloudData || {}) : getPortfolioFingerprint(cloudData || {})));

                    if (cloudHash === intendedHash) {
                        if (canonical && canonical.id) {
                            setCachedWftDriveFileId(filename, canonical.id);
                            return canonical.id;
                        }
                        return files;
                    }

                    throw e;
                });
            });
        })
        .then(function (files) {
            var canonical;

            if (typeof files === "string") {
                return files;
            }

            canonical = chooseCanonicalWftFile(files);
            return canonical ? canonical.id : null;
        });
}

// ── WFT Sync Engine V2 duplicate detection ──
function noteDuplicateWftFiles(filename, files) {
    var duplicateCount = files && files.length > 1 ? files.length - 1 : 0;
    if (!duplicateCount) return;

    wftDebugWarn("[WFT Sync] Duplicate Drive files detected for " + filename, files);
    setDuplicateSyncMaintenanceStatus("Duplicate Google Drive sync files found. The tool is using the newest copy. Older duplicate files can be moved to Backup.", duplicateCount, false);

    if (WFT_DUPLICATE_DETECTION_V2) {
        setDriveSyncStatus("error", "Duplicate Drive files detected - using newest copy safely.");
    }
}

function downloadAndMergeDuplicatePortfolios(files, localPortfolio, refs, sources) {
    var chain = Promise.resolve(normalizePortfolioShape(localPortfolio));

    files.forEach(function (file) {
        chain = chain.then(function (current) {
            return downloadWftJsonFilePromise(file.id, true).then(function (data) {
                if (sources) sources.push(data);
                if (refs && data.__syncMeta?.unassigned) driveRecoveryRefs(data).forEach(function(ref) { refs.add(ref); });
                return mergeWftPortfolios(current, applyDeletionsToPortfolio(data, getDeletionsData(), { remote: true }));
            });
        });
    });

    return chain;
}

function downloadAndMergeDuplicateSettings(files, localSettings) {
    var chain = Promise.resolve(localSettings || {});

    files.forEach(function (file) {
        chain = chain.then(function (current) {
            return downloadWftJsonFilePromise(file.id, 'settings').then(function (data) {
                return mergeWftSettings(current, data || {}, true);
            });
        });
    });

    return chain;
}

// ── WFT Sync Engine V2 settings merge and sync ──
function getWftStudentName(student) {
    if (student == null) return "";
    if (typeof student === "string") return String(student).trim();
    if (typeof student === "object" && student.name != null) return String(student.name).trim();
    return String(student).trim();
}

function normalizeStudentKey(student) {
    var name;

    if (!student) return "";

    if (typeof student === "object" && student.id) {
        return "id:" + String(student.id);
    }

    name = getWftStudentName(student);
    if (name) return "name:" + name.toLowerCase();

    return "";
}

function mergeWftStudents(localStudents, cloudStudents) {
    var byKey = {};
    var result = [];
    var all = (cloudStudents || []).concat(localStudents || []);
    var deletions = getDeletionsData();
    var i;
    var key;
    var student;
    var name;

    for (i = 0; i < all.length; i += 1) {
        student = all[i];
        name = getWftStudentName(student);
        key = normalizeStudentKey(student);
        if (!key || !name) continue;

        // For a case-only correction both spellings share a key. Honor the
        // accepted history when one of the two rosters has the corrected label.
        // mergeStudentDirectories still verifies both IDs before publishing.
        var restored = deletions.restoredStudents?.[getDeletedStudentKey(name)];
        if (!restored || !restored.studentId || byKey[key] !== restored.studentName) byKey[key] = name;
    }

    for (key in byKey) {
        if (Object.prototype.hasOwnProperty.call(byKey, key)) {
            name = byKey[key];
            if (isStudentDeletedByTombstone(name, deletions)) continue;
            result.push(name);
        }
    }

    result.sort(function(a, b) { return a.localeCompare(b); });
    return result;
}

function mergeWftSettings(localSettings, cloudSettings, preferLocal) {
    var localCopy = cloneWftJson(localSettings || {});
    var cloudCopy = cloneWftJson(cloudSettings || {});
    var firstCopy = preferLocal ? cloudCopy : localCopy;
    var secondCopy = preferLocal ? localCopy : cloudCopy;
    var merged = Object.create(null);
    var key;

    for (key in firstCopy) {
        if (Object.prototype.hasOwnProperty.call(firstCopy, key)) {
            merged[key] = firstCopy[key];
        }
    }
    for (key in secondCopy) {
        if (Object.prototype.hasOwnProperty.call(secondCopy, key)) {
            merged[key] = secondCopy[key];
        }
    }

    if (cloudCopy && cloudCopy.students && localCopy && localCopy.students) {
        merged.students = mergeWftStudents(localCopy.students, cloudCopy.students);
    }

    if (typeof mergeStudentDirectories === 'function') mergeStudentDirectories(merged, localCopy, cloudCopy);
    // Never upload apiKey to Drive — it is a per-device credential
    delete merged.apiKey;
    return merged;
}

function saveSettingsLocalOnly(settings, reason) {
    var previousSuppress = wftSuppressDirtyMarks;
    try {
        wftSuppressDirtyMarks = true;
        return applyLoadedSettings(settings);
    } finally { wftSuppressDirtyMarks = previousSuppress; }
}

function syncWftSettingsIfNeeded(reason, retry) {
    preflightWftRequiredStorage();
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) return Promise.reject(getWftStudentChangeRecoveryError());
    wftSyncLog("[WFT Sync] settings sync start", reason);
    var localSettings = getLocalSettingsSnapshot();
    var localHash = getSettingsFingerprint(localSettings);
    var storedRoster = wftLocal.getItem('wft_students');
    var counterSnapshot = wftSyncState.localSettingsCounter;
    var hadPending = wftSyncState.pendingSettingsPush;
    var fields = retry && JSON.parse(retry).fields;
    // A different tab can save a preference without updating this tab's
    // form. Only replay explicitly edited fields from the durable copy.
    function replayPreferences(target) {
        if (!Array.isArray(fields) || !fields.length) return;
        var saved = readWftRequiredStorage('wft_settings');
        for (var field of fields) {
            if (['apiKey','students','studentIdMap','studentRecords','studentIdentityVersion','__proto__'].includes(field)) continue;
            if (Object.hasOwn(saved, field)) target[field] = saved[field];
            else delete target[field];
        }
    }
    function changedDuringRead() {
        if (retry === undefined || wftLocal.getItem('wft_portfolio_upload') === retry) return false;
        wftSyncState.needsSyncAfterCurrent = true;
        return true;
    }
    replayPreferences(localSettings);
    wftSyncLog("[WFT Sync] settings local snapshot", { hash: localHash, counter: counterSnapshot, hadPending: hadPending, studentCount: localSettings && localSettings.students ? localSettings.students.length : 0 });

    function recordSettingsSync(hash) {
        preflightWftRequiredStorage();
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        wftSyncState.lastSyncedSettingsHash = hash;
        wftSyncState.lastSyncedSettingsCounter = counterSnapshot;
        wftSyncState.pendingSettingsPush = wftSyncState.localSettingsCounter !== counterSnapshot;
        if (wftSyncState.pendingSettingsPush) wftSyncState.needsSyncAfterCurrent = true;
    }

    return findWftFilesByNamePromise(WFT_SETTINGS_FILENAME, true)
        .then(function (files) {
            var canonical;

            noteDuplicateWftFiles(WFT_SETTINGS_FILENAME, files);
            if (changedDuringRead()) return false;
            canonical = chooseCanonicalWftFile(files);

            if (canonical) {
                setCachedWftDriveFileId(WFT_SETTINGS_FILENAME, canonical.id);
            }

            if (!canonical) {
                if (!hadPending) {
                    wftSyncLog("[WFT Sync][SETTINGS] decision", "skip-no-cloud-no-local-pending", { localHash: localHash });
                    return false;
                }

                wftSyncLog("[WFT Sync][SETTINGS] decision", "create-remote", { localHash: localHash });
                return uploadWftJsonFilePromise(WFT_SETTINGS_FILENAME, localSettings, {id:null}).then(function (fileId) {
                    wftSyncState.settingsFileId = fileId || wftSyncState.settingsFileId;
                    recordSettingsSync(localHash);
                    return true;
                });
            }

            return downloadAndMergeDuplicateSettings(files.filter(function(f) { return f.id !== canonical.id; }), localSettings).then(function (mergedFromDuplicates) {
                var cloudHash;
                var merged;
                var mergedHash;

                var expected = {id:canonical.id, modifiedTime:canonical.modifiedTime};
                return downloadWftJsonFilePromise(canonical.id, 'settings', expected).then(function (cloudSettings) {
                    if (changedDuringRead()) return false;
                    cloudHash = getSettingsFingerprint(cloudSettings || {});
                    // Resolve edited preferences before the directory validates
                    // the grade owner against renames and removed student IDs.
                    var remote = cloneWftJson(cloudSettings || {});
                    replayPreferences(remote);
                    if (mergedFromDuplicates) replayPreferences(mergedFromDuplicates);
                    merged = mergeWftSettings(mergedFromDuplicates || localSettings, remote, !!hadPending && !Array.isArray(fields));
                    merged.students = applyDeletionsToStudents(merged.students || [], getDeletionsData());

                    // If the roster/settings changed while this Drive read was in flight,
                    // refresh the local snapshot before applying anything from the cloud.
                    // This prevents an older cloud copy from briefly overwriting a just-added student.
                    if (wftSyncState.localSettingsCounter !== counterSnapshot ||
                        storedRoster !== wftLocal.getItem('wft_students')) {
                        localSettings = getLocalSettingsSnapshot();
                        localHash = getSettingsFingerprint(localSettings);
                        counterSnapshot = wftSyncState.localSettingsCounter;
                        hadPending = true;
                        merged = mergeWftSettings(localSettings, merged, true);
                        merged.students = applyDeletionsToStudents(merged.students || [], getDeletionsData());
                    }

                    mergedHash = getSettingsFingerprint(merged);

                    if (mergedHash !== localHash) {
                        merged = saveSettingsLocalOnly(merged, "cloud-merge");
                        mergedHash = getSettingsFingerprint(merged);
                    }

                    var repair = !hadPending && files.length === 1 && typeof repairLegacyDriveDirectory === 'function' &&
                        repairLegacyDriveDirectory(cloudSettings, merged);
                    if ((hadPending || files.length > 1 || repair) && mergedHash !== cloudHash) {
                        wftSyncLog("[WFT Sync][SETTINGS] decision", "push-local", { localHash: localHash, cloudHash: cloudHash, mergedHash: mergedHash, hadPending: hadPending, duplicateCount: files.length });
                        return uploadWftJsonFilePromise(WFT_SETTINGS_FILENAME, repair || merged, expected).then(function () {
                            recordSettingsSync(mergedHash);
                            return true;
                        });
                    }

                    wftSyncLog("[WFT Sync][SETTINGS] decision", mergedHash !== localHash ? "pull-remote" : "skip-same-hash", { localHash: localHash, cloudHash: cloudHash, mergedHash: mergedHash, hadPending: hadPending });
                    recordSettingsSync(mergedHash);
                    return false;
                });
            });
        });
}

// ── WFT Sync Engine V2 deletion-log sync ──
function syncWftDeletionsIfNeeded(reason) {
    preflightWftRequiredStorage();
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) return Promise.reject(getWftStudentChangeRecoveryError());
    wftSyncLog("[WFT Sync] deletions sync start", reason);
    var localDeletions = getDeletionsData();
    var localHash = getDeletionsFingerprint(localDeletions);
    var storedDeletions = wftLocal.getItem(WFT_DELETIONS_STORAGE_KEY);
    var counterSnapshot = wftSyncState.localDeletionsCounter;
    var hadPending = wftSyncState.pendingDeletionsPush;
    var counts = getWftDeletionCounts(localDeletions);

    wftSyncLog("[WFT Sync] deletions local snapshot", { hash: localHash, counter: counterSnapshot, hadPending: hadPending, deletedStudents: counts.students, restoredStudents: counts.restores, deletedSessions: counts.sessions });

    // ID-bearing legacy deletions must be checked before they can change
    // either roster. Ordinary name-only histories need no extra downloads.
    async function verifyDeletionOwners(log) {
        var hasStudentIds = Object.values(log.deletedStudents || {}).some(function(marker) {
            return marker.studentId && isStudentDeletedByTombstone(marker.studentName, log, true);
        });
        if (!hasStudentIds) return;
        Object.values(log.deletedStudents).forEach(function(marker) {
            if (!marker.studentId || !isStudentDeletedByTombstone(marker.studentName, log, true)) return;
            var current = wftStudentId(marker.studentName);
            if (current && current !== marker.studentId && !deletionFollowsReplacement(marker, current, log)) {
                throw studentIdentityConflict(marker.studentName);
            }
        });
        var before = wftLocal.getItem(WFT_DELETIONS_STORAGE_KEY);
        function verify(data) {
            // Only inspect owners targeted by a deletion. The portfolio phase
            // handles unrelated legacy writing with a teacher review.
            var targeted = Object.create(null);
            Object.entries(normalizePortfolioShape(data)).forEach(function(pair) {
                if (isStudentDeletedByTombstone(pair[0], log, true)) targeted[pair[0]] = pair[1];
            });
            applyDeletionsToPortfolio(targeted, log, { remote: true, preflight: true });
        }
        var files = await findWftFilesByNamePromise(WFT_PORTFOLIO_FILENAME);
        for (var file of files) verify(await downloadWftJsonFilePromise(file.id, true));
        verify(getLocalPortfolioSnapshot());
        if (before !== wftLocal.getItem(WFT_DELETIONS_STORAGE_KEY)) throw portfolioSyncProblem('The class changed during sync. Review it and retry.');
    }

    function recordDeletionsSync(hash) {
        preflightWftRequiredStorage();
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        wftSyncState.lastSyncedDeletionsHash = hash;
        wftSyncState.lastSyncedDeletionsCounter = counterSnapshot;
        wftSyncState.pendingDeletionsPush = wftSyncState.localDeletionsCounter !== counterSnapshot;
        if (wftSyncState.pendingDeletionsPush) wftSyncState.needsSyncAfterCurrent = true;
    }

    return findWftFilesByNamePromise(WFT_DELETIONS_FILENAME, true)
        .then(async function (files) {
            var canonical;

            noteDuplicateWftFiles(WFT_DELETIONS_FILENAME, files);
            canonical = chooseCanonicalWftFile(files);

            if (canonical) {
                setCachedWftDriveFileId(WFT_DELETIONS_FILENAME, canonical.id);
            }

            if (!canonical) {
                if (!hadPending && counts.students === 0 && counts.restores === 0 && counts.sessions === 0 && !Object.keys(localDeletions.sessionMoves || {}).length) {
                    wftSyncLog("[WFT Sync][DELETIONS] decision", "skip-no-cloud-no-local-deletions", { localHash: localHash });
                    return false;
                }

                wftSyncLog("[WFT Sync][DELETIONS] decision", "create-remote", { localHash: localHash });
                await verifyDeletionOwners(localDeletions);
                return uploadWftJsonFilePromise(WFT_DELETIONS_FILENAME, localDeletions, {id:null}).then(function (fileId) {
                    wftSyncState.deletionsFileId = fileId || wftSyncState.deletionsFileId;
                    recordDeletionsSync(localHash);
                    return true;
                });
            }

            var expected = {id:canonical.id, modifiedTime:canonical.modifiedTime};
            return downloadWftJsonFilePromise(canonical.id, 'deletions', expected).then(async function (cloudDeletions) {
                var cloudHash = getDeletionsFingerprint(cloudDeletions || {});
                var merged = mergeWftDeletions(localDeletions, cloudDeletions || {});
                var mergedHash;

                if (wftSyncState.localDeletionsCounter !== counterSnapshot ||
                    storedDeletions !== wftLocal.getItem(WFT_DELETIONS_STORAGE_KEY)) {
                    localDeletions = getDeletionsData();
                    localHash = getDeletionsFingerprint(localDeletions);
                    counterSnapshot = wftSyncState.localDeletionsCounter;
                    hadPending = true;
                    merged = mergeWftDeletions(localDeletions, merged);
                }

                await verifyDeletionOwners(merged);
                mergedHash = getDeletionsFingerprint(merged);

                if (mergedHash !== localHash) {
                    if (Object.keys(merged.deletedStudents).length || Object.keys(merged.restoredStudents).length) {
                        await acceptRemoteRosterHistory(localDeletions, merged);
                    } else saveDeletionsLocalOnly(merged, 'cloud-merge');
                }

                if ((hadPending || files.length > 1) && mergedHash !== cloudHash) {
                    wftSyncLog("[WFT Sync][DELETIONS] decision", "push-local", { localHash: localHash, cloudHash: cloudHash, mergedHash: mergedHash, hadPending: hadPending, duplicateCount: files.length });
                    return uploadWftJsonFilePromise(WFT_DELETIONS_FILENAME, merged, expected).then(function () {
                        recordDeletionsSync(mergedHash);
                        return true;
                    });
                }

                wftSyncLog("[WFT Sync][DELETIONS] decision", mergedHash !== localHash ? "pull-remote" : "skip-same-hash", { localHash: localHash, cloudHash: cloudHash, mergedHash: mergedHash, hadPending: hadPending });
                recordDeletionsSync(mergedHash);
                return false;
            });
        });
}

// ── WFT Sync Engine V2 portfolio merge and sync ──
function getSessionKey(session) {
    if (!session) return "";
    if (session.id) return String(session.id);
    if (session.createdAt) return String(session.createdAt);

    return [
        session.studentName || "",
        session.date || session.createdAt || "",
        session.title || ""
    ].join("|");
}

function getTimeMs(value) {
    var time = Date.parse(value || "");
    return isNaN(time) ? 0 : time;
}

function mergeSessionImageRefs(primary, secondary) {
    var merged = cloneWftJson(primary || {});
    var primaryImages = merged.images || merged.photos || [];
    var secondaryImages = secondary ? (secondary.images || secondary.photos || []) : [];
    var byKey = Object.create(null);
    var result = [];
    var i;

    function addImage(img) {
        var key;

        if (!img) return;

        key = img.imageId || img.driveFileId || img.name || img.filename || "";

        if (!key) {
            key = stableStringify(img);
        }

        if (!byKey[key]) {
            byKey[key] = cloneWftJson(img);
            result.push(byKey[key]);
        } else {
            // A crop/reset revision belongs to the newer session; old media must not replace it.
            if ((byKey[key].imageRevision || img.imageRevision) && byKey[key].imageRevision !== img.imageRevision) return;
            if (byKey[key].driveFileId && img.driveFileId && byKey[key].driveFileId !== img.driveFileId) return;
            if (byKey[key].dataUrl && img.dataUrl && byKey[key].dataUrl !== img.dataUrl) return;
            // Older copies can fill missing media references, but cannot replace newer metadata.
            var refs = ["driveFileId", "dataUrl", "originalDataUrl"];
            for (var r = 0; r < refs.length; r += 1) {
                var ref = refs[r];
                if (!byKey[key][ref] && Object.prototype.hasOwnProperty.call(img, ref) && img[ref]) byKey[key][ref] = img[ref];
            }
            if (byKey[key].driveFileId) byKey[key].pendingDriveUpload = false;
        }
    }

    for (i = 0; i < primaryImages.length; i += 1) addImage(primaryImages[i]);
    for (i = 0; i < secondaryImages.length; i += 1) addImage(secondaryImages[i]);

    if (merged.images) merged.images = result;
    if (merged.photos) merged.photos = result;

    return merged;
}

function chooseNewerSession(a, b) {
    var aTime = getTimeMs(a && (a.updatedAt || a.createdAt || a.date));
    var bTime = getTimeMs(b && (b.updatedAt || b.createdAt || b.date));

    if (bTime > aTime) return mergeSessionImageRefs(b, a);
    return mergeSessionImageRefs(a, b);
}

function rebuildWftPortfolioDerivedStats(portfolio) {
    // WFT doesn't have a separate stats rebuild; portfolio UI is refreshed via renderStudentPortfolio
    return portfolio;
}

function mergeWftPortfolios(localPortfolio, cloudPortfolio) {
    // WFT portfolio is keyed by student name; use WFT's existing merge logic as base
    var localNorm = normalizePortfolioShape(localPortfolio);
    var cloudNorm = normalizePortfolioShape(cloudPortfolio);
    if (typeof alignStudentPortfolios === 'function') alignStudentPortfolios(localNorm, cloudNorm);

    // Start with cloud, overlay local
    var merged = Object.create(null);
    var studentName;

    // Copy all cloud students
    for (studentName in cloudNorm) {
        if (Object.prototype.hasOwnProperty.call(cloudNorm, studentName)) {
            merged[studentName] = cloneWftJson(cloudNorm[studentName]);
        }
    }

    // Merge local students
    for (studentName in localNorm) {
        if (!Object.prototype.hasOwnProperty.call(localNorm, studentName)) continue;

        if (!merged[studentName]) {
            merged[studentName] = cloneWftJson(localNorm[studentName]);
            continue;
        }

        var localId = localNorm[studentName].studentId;
        var cloudId = merged[studentName].studentId;
        if (localId && cloudId && localId !== cloudId) {
            throw portfolioOwnershipProblem('Different student IDs use the name ' + studentName + '. Download a backup and review both records before syncing.');
        }
        if (localId) merged[studentName].studentId = localId;

        // Merge sessions for this student
        var byKey = Object.create(null);
        var cloudSessions = merged[studentName].sessions || [];
        var localSessions = localNorm[studentName].sessions || [];
        var i;
        var key;

        for (i = 0; i < cloudSessions.length; i += 1) {
            key = getSessionKey(cloudSessions[i]);
            if (key) byKey[key] = cloudSessions[i];
        }

        for (i = 0; i < localSessions.length; i += 1) {
            key = getSessionKey(localSessions[i]);
            if (!key) continue;

            if (!byKey[key]) {
                byKey[key] = localSessions[i];
            } else {
                byKey[key] = chooseNewerSession(byKey[key], localSessions[i]);
            }
        }

        var resultSessions = [];
        for (key in byKey) {
            if (Object.prototype.hasOwnProperty.call(byKey, key)) {
                resultSessions.push(byKey[key]);
            }
        }

        resultSessions.sort(function (a, b) {
            return getTimeMs(b.date || b.createdAt || b.updatedAt) - getTimeMs(a.date || a.createdAt || a.updatedAt);
        });

        merged[studentName].sessions = resultSessions;
    }

    // DO NOT add root-level metadata keys (like updatedAt) - normalizePortfolioData
    // treats every top-level key as a student name, so metadata would become a fake student.
    return rebuildWftPortfolioDerivedStats(merged);
}

function savePortfolioLocalOnly(portfolio, reason) {
    preflightWftRequiredStorage();
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
    getLocalPortfolioSnapshot();
    validateWftPortfolioShape(portfolio);
    try {
        if (typeof wftSourcePresence !== 'undefined') wftSourcePresence = null;
        wftLocal.setItem("wft_portfolio", JSON.stringify(portfolio || {}));
    } catch (e) {
        wftDebugWarn("[WFT Sync] Could not save merged portfolio locally:", e);
        throw e;
    }
    markWftPortfolioIndexDirty(reason || "cloud-merge");
}

function refreshPortfolioUiAfterCloudMerge() {
    try {
        if (typeof renderStudentList === "function") renderStudentList();
        if (typeof renderStudentPortfolio === "function") renderStudentPortfolio();
        if (typeof refreshPortfolioDropdown === "function") refreshPortfolioDropdown();
    } catch (e) {
        wftDebugWarn("[WFT Sync] Could not refresh portfolio UI:", e);
    }
}

function portfolioSyncProblem(message) {
    var error = new Error(message);
    error.wftPortfolioRecovery = true;
    return error;
}

function checkPortfolioAccount(receipt, explicit) {
    if (wftSyncState.awaitingDriveIdentity) {
        throw portfolioSyncProblem('Drive account not verified. Wait for verification or sign out and reconnect.');
    }
    var intent = receipt && JSON.parse(receipt);
    var account = intent && intent.account;
    if (intent && !account && !explicit && ((googleUser && googleUser.id) || (intent.disconnected && driveAccessToken))) {
        throw portfolioSyncProblem('These changes were made while disconnected. Check your account, then sync saved changes to Drive.');
    }
    if (account && (!googleUser || googleUser.id !== account)) {
        throw portfolioSyncProblem('Reconnect the original Drive account before syncing this portfolio.');
    }
}

function canSyncSavedPortfolio(explicit) {
    try {
        assertWftWorkspaceAccount();
        var receipt = wftLocal.getItem('wft_portfolio_upload');
        checkPortfolioAccount(receipt, explicit);
        // Preserve the account association even when an older upload finishes
        // and its retry receipt is removed.
        if (receipt && JSON.parse(receipt).account && googleUser && googleUser.id && !wftWorkspaceId && !localStorage.getItem(WFT_PRIMARY_OWNER)) {
            localStorage.setItem(WFT_PRIMARY_OWNER, googleUser.id);
        }
        if (explicit && receipt) {
            var intent = JSON.parse(receipt);
            if (!intent.account) {
                intent.account = googleUser && googleUser.id || '';
                intent.disconnected = false;
                wftLocal.setItem('wft_portfolio_upload', JSON.stringify(intent));
            }
        }
        return true;
    } catch (error) {
        handleWftSyncError(error);
        return false;
    }
}

function portfolioOwnershipProblem(message) {
    var error = portfolioSyncProblem(message);
    error.ownershipConflict = true;
    return error;
}

function checkPortfolioOwnership(merged, sources, deletions) {
    // Older corrections can predate the move log. Never guess which owner to keep.
    var owners = Object.create(null);
    Object.keys(merged).forEach(function(name) {
        (merged[name].sessions || []).forEach(function(session) {
            var id = session.id;
            if (!id) return;
            if (owners[id] && owners[id] !== name) {
                throw portfolioOwnershipProblem('The same writing appears under two student names: ' + owners[id] + ' and ' + name + '. Download a backup and check both portfolios before retrying.');
            }
            owners[id] = name;
        });
    });

    // Drive can receive the move log before it receives the corrected portfolio.
    // Preserve the last copy until the destination or a subsequent deletion arrives.
    var moves = deletions.sessionMoves;
    if (!moves) return;
    sources.forEach(function(source) {
        Object.keys(source).forEach(function(name) {
            if (!source[name] || !Array.isArray(source[name].sessions)) return;
            source[name].sessions.forEach(function(session) {
                var id = getSessionKey(session);
                var move = moves[JSON.stringify([name, id])];
                if (!move || move.to === name || owners[id]) return;
                if (isStudentDeletedByTombstone(move.to, deletions) ||
                    isStudentSessionDeleted(id, session.studentId, deletions, session.updatedAt || session.createdAt, session.lamportClock, move.to)) return;
                throw portfolioOwnershipProblem('The corrected portfolio has not arrived yet for ' + move.to + '. Sync the device that renamed the student, then retry here.');
            });
        });
    });
}

function syncWftPortfolioIfNeeded(reason, peer) {
    if (typeof wftReports !== 'undefined' && wftReports)
        return peer ? syncVerifiedPortfolio(wftReports,peer) : syncDriveReports(wftReports);
    preflightWftRequiredStorage();
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) return Promise.reject(getWftStudentChangeRecoveryError());
    wftSyncLog("[WFT Sync] portfolio sync start", reason);
    var deletions = getDeletionsData();
    // Sync counters belong to one tab. A different tab may change the stored
    // portfolio while this one is waiting for Drive.
    var storedPortfolio = wftLocal.getItem('wft_portfolio');
    var original = getLocalPortfolioSnapshot();
    var localPortfolio = applyDeletionsToPortfolio(original, deletions);
    var localHash = getPortfolioFingerprint(localPortfolio);
    var counterSnapshot = wftSyncState.localPortfolioCounter;
    var receipt = wftLocal.getItem('wft_portfolio_upload');
    checkPortfolioAccount(receipt);
    var metadataOnly = receipt && JSON.parse(receipt).metadataOnly;
    var hadPending = !wftSyncState.portfolioNeedsApproval && (wftSyncState.pendingPortfolioPush || (!!receipt && !metadataOnly));
    wftSyncLog("[WFT Sync] portfolio local snapshot", { hash: localHash, counter: counterSnapshot, hadPending: hadPending, studentCount: Object.keys(localPortfolio || {}).length });

    function hasNewerLocalPortfolio() {
        preflightWftRequiredStorage();
        getLocalPortfolioSnapshot();
        if (wftSyncState.localPortfolioCounter === counterSnapshot &&
            wftLocal.getItem('wft_portfolio') === storedPortfolio) return false;
        // A slow Drive response must not overwrite or acknowledge a newer local save.
        wftSyncState.needsSyncAfterCurrent = true;
        return true;
    }

    function recordPortfolioSync(hash) {
        preflightWftRequiredStorage();
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        getLocalPortfolioSnapshot();
        wftSyncState.lastSyncedPortfolioHash = hash;
        wftSyncState.lastSyncedPortfolioCounter = counterSnapshot;
        wftSyncState.portfolioNeedsApproval = false;
        wftSyncState.pendingPortfolioPush = hasNewerLocalPortfolio();
        if (!wftSyncState.pendingPortfolioPush) wftSyncState.retryInMemory = false;
        if (!wftSyncState.pendingPortfolioPush && receipt && !metadataOnly && receipt === wftLocal.getItem('wft_portfolio_upload')) {
            wftLocal.removeItem('wft_portfolio_upload');
        }
    }

    var refs = new Set(), discovered = new Set(), expectedFile = { id: null };
    var copies = new Map(), missingCopies = [], sources = [];
    async function publish(portfolio, hash) {
        if (sources.length && typeof assertPortfolioCoverage === 'function') {
            assertPortfolioCoverage(sources, portfolio, getDeletionsData(), copies);
        }
        var outgoing = refs.size ? Object.assign(Object.create(null), portfolio, {
            __syncMeta: { unassigned: Array.from(refs) }
        }) : portfolio;
        var fileId = await uploadWftJsonFilePromise(WFT_PORTFOLIO_FILENAME, outgoing, expectedFile);
        if (receipt || wftSyncState.retryInMemory || refs.size) {
            // A file ID or an index alone cannot confirm that the writing arrived.
            if (!fileId) throw portfolioSyncProblem('Drive has not confirmed the portfolio file yet. Retry sync.');
            var saved = await downloadWftJsonFilePromise(fileId, true);
            validateWftPortfolioShape(saved);
            if ((refs.size && stableStringify(driveRecoveryRefs(saved)) !== stableStringify(Array.from(refs))) ||
                stableStringify(normalizePortfolioShape(saved)) !== stableStringify(normalizePortfolioShape(portfolio))) {
                throw portfolioSyncProblem('Drive did not confirm the saved writing. Keep this tab open and retry.');
            }
        }
        if (refs.size) {
            copies.forEach(function(copy, name) { markDriveRecovery(name, copy); });
            showRecoveredWork();
        }
        wftSyncState.portfolioFileId = fileId || wftSyncState.portfolioFileId;
        recordPortfolioSync(hash);
        return true;
    }

    return findWftFilesByNamePromise(WFT_PORTFOLIO_FILENAME, true, discovered)
        .then(function (files) {
            if (hasNewerLocalPortfolio()) return false;
            var canonical;

            noteDuplicateWftFiles(WFT_PORTFOLIO_FILENAME, files);
            canonical = chooseCanonicalWftFile(files);

            if (canonical) {
                setCachedWftDriveFileId(WFT_PORTFOLIO_FILENAME, canonical.id);
            }

            if (!canonical) {
                if (wftLocal.getItem('wft_unverified_archives')) throw portfolioSyncProblem('Restore the original Drive portfolio and missing backup before syncing.');
                if (!hadPending) {
                    if (Object.keys(localPortfolio).some(function(name) { return localPortfolio[name].sessions.length; })) {
                        wftSyncState.portfolioNeedsApproval = true;
                        updateSyncPortfolioButtonState();
                        throw portfolioSyncProblem('Writing is saved only on this device. Check your account, then sync saved changes to Drive.');
                    }
                    wftSyncLog("[WFT Sync][PORTFOLIO] decision", "skip-no-cloud-no-local-pending", { localHash: localHash });
                    return false;
                }

                wftSyncLog("[WFT Sync][PORTFOLIO] decision", "create-remote", { localHash: localHash });
                var outgoing = applyDeletionsToPortfolio(localPortfolio, getDeletionsData());
                if (typeof bindMergedPortfolio === 'function') bindMergedPortfolio(outgoing);
                checkPortfolioOwnership(outgoing, [original], getDeletionsData());
                return publish(outgoing, getPortfolioFingerprint(outgoing));
            }

            return downloadAndMergeDuplicatePortfolios(files.filter(function(f) { return f.id !== canonical.id; }), localPortfolio, refs, sources).then(function (mergedFromDuplicates) {
                var cloudNormalized;
                var cloudHash;
                var merged;
                var mergedHash;

                expectedFile = { id: canonical.id, modifiedTime: canonical.modifiedTime };
                return downloadWftJsonFilePromise(canonical.id, true, expectedFile).then(async function (cloudPortfolio) {
                    if (hasNewerLocalPortfolio()) return false;
                    validateWftPortfolioShape(cloudPortfolio);
                    sources.push(cloudPortfolio);
                    if (cloudPortfolio.__syncMeta?.unassigned !== undefined) {
                        driveRecoveryRefs(cloudPortfolio).forEach(function(ref) { refs.add(ref); });
                    }
                    var incoming = cloudPortfolio, separated = false;
                    var unresolved = wftLocal.getItem('wft_unverified_archives');
                    if (unresolved) {
                        var priorCheck = JSON.parse(unresolved);
                        if (priorCheck.portfolioId !== canonical.id) throw portfolioSyncProblem('Check the original Drive portfolio and its missing backup before syncing.');
                        priorCheck.files.forEach(function(filename) { refs.add(filename); });
                    }
                    if (refs.size || discovered.size) {
                        refs.forEach(function(filename) { discovered.delete(filename); });
                        await loadDriveRecovery(refs, canonical.id, false, copies, missingCopies);
                        await loadDriveRecovery(discovered, canonical.id, true, copies, missingCopies);
                        if (hasNewerLocalPortfolio()) return false;
                        copies.forEach(function(copy, filename) { refs.add(filename); });
                        // A device without the archive cannot tell which of its
                        // local essays were separated. Remember across reloads.
                        var unknown = missingCopies.filter(function(filename) { return !copies.has(filename); });
                        if (unknown.length) wftLocal.setItem('wft_unverified_archives', JSON.stringify({ portfolioId: canonical.id, files: unknown }));
                        else if (unresolved && wftLocal.getItem('wft_unverified_archives') === unresolved) wftLocal.removeItem('wft_unverified_archives');
                        var exclusions = separationIndex(copies.values());
                        incoming = normalizePortfolioShape(cloudPortfolio);
                        separated = excludeSeparatedWriting(incoming, exclusions);
                        excludeSeparatedWriting(mergedFromDuplicates, exclusions);
                        excludeSeparatedWriting(localPortfolio, exclusions);
                    }
                    var review = new Map();
                    var held = [];
                    var history = getDeletionsData();
                    cloudNormalized = applyDeletionsToPortfolio(incoming, history, { remote: true, review: review });
                    if (typeof queuedPeerSeparations === 'function') review.queued = queuedPeerSeparations(cloudNormalized, canonical.id);
                    if (review.size || review.queued?.length) {
                        held = await reviewLegacyDriveWriting(review, cloudNormalized, history, localPortfolio, canonical.id, cloudPortfolio);
                        if (hasNewerLocalPortfolio()) return false;
                        if (review.queued?.length) {
                            var queuedIndex = separationIndex(review.queued);
                            excludeSeparatedWriting(cloudNormalized, queuedIndex);
                            excludeSeparatedWriting(mergedFromDuplicates, queuedIndex);
                            excludeSeparatedWriting(localPortfolio, queuedIndex);
                        }
                    }
                    cloudHash = getPortfolioFingerprint(cloudNormalized);
                    merged = mergeWftPortfolios(applyDeletionsToPortfolio(mergedFromDuplicates || localPortfolio, getDeletionsData()), cloudNormalized);
                    merged = applyDeletionsToPortfolio(merged, getDeletionsData());
                    checkPortfolioOwnership(merged, [original, cloudPortfolio], getDeletionsData());
                    if (typeof bindMergedPortfolio === 'function') bindMergedPortfolio(merged);
                    mergedHash = getPortfolioFingerprint(merged);

                    var portfolioChanged = mergedHash !== getPortfolioFingerprint(original);
                    if (portfolioChanged) savePortfolioLocalOnly(merged, "cloud-merge");
                    // A canceled first review can leave the portfolio empty.
                    // Persist the roster IDs before the teacher can rename it.
                    var directoryChanged = review.size && initializeStudentIdentity();
                    if (review.size && wftIdentityFailure) throw wftIdentityFailure;
                    if (directoryChanged) {
                        renderStudentList();
                        populateStudentDropdown();
                    }
                    if (portfolioChanged || directoryChanged) {
                        reconcileSavedReport();
                        storedPortfolio = wftLocal.getItem('wft_portfolio');
                        refreshPortfolioUiAfterCloudMerge();
                        if (typeof showRecoveredWork === 'function') showRecoveredWork();
                    }

                    if (missingCopies.length) {
                        throw portfolioSyncProblem('Separate Drive backup missing or unreadable: ' + missingCopies.join(', ') +
                            '. Other writing is available locally. Repair from Recovered work on the original device or restore the file in Drive, then sync again.');
                    }
                    if (typeof reconcileRecoveryQueue === 'function') reconcileRecoveryQueue(review, canonical.id);
                    if (held.length) {
                        var conflict = studentIdentityConflict(held.join(', '));
                        conflict.message = 'Student ID conflict for ' + held.join(', ') +
                            '. Open Recovered work to review or keep writing separate. New writing stays on this device until sync succeeds. Drive portfolios were left unchanged.';
                        throw conflict;
                    }

                    if (!hadPending && mergedHash !== cloudHash) {
                        // Older clients could lose retry intent. Require an explicit save
                        // before sending writing missing from the connected account.
                        var missing = Object.keys(localPortfolio).some(function(name) {
                            var known = new Set((cloudNormalized[name] || {sessions: []}).sessions.map(getSessionKey));
                            return localPortfolio[name].sessions.some(function(session) { return !known.has(getSessionKey(session)); });
                        });
                        if (missing) {
                            wftSyncState.portfolioNeedsApproval = true;
                            updateSyncPortfolioButtonState();
                            throw portfolioSyncProblem('Some entries are saved only on this device. Check your account, then sync saved changes to Drive.');
                        }
                    }
                    var archives = review.archives || [];
                    var requested = separated || review.approved || archives.some(function(entry) { return entry.decision; });
                    if ((hadPending || files.length > 1 || requested) && (mergedHash !== cloudHash ||
                        getPortfolioFingerprint(normalizePortfolioShape(cloudPortfolio)) !== mergedHash)) {
                        if (archives.length) {
                            var settingsBefore = wftLocal.getItem('wft_settings');
                            for (var entry of archives) {
                                await verifiedDriveRecovery(entry.filename, entry.data);
                                copies.set(entry.filename, entry.data);
                                refs.add(entry.filename);
                            }
                            await review.verify();
                            if (hasNewerLocalPortfolio()) return false;
                            if (settingsBefore !== wftLocal.getItem('wft_settings') || archives.some(function(row) {
                                return row.decision && wftLocal.getItem(row.decision.key) !== row.decision.raw;
                            })) throw studentIdentityConflict();
                        }
                        wftSyncLog("[WFT Sync][PORTFOLIO] decision", "push-local", { localHash: localHash, cloudHash: cloudHash, mergedHash: mergedHash, hadPending: hadPending, duplicateCount: files.length });
                        var published = await publish(merged, mergedHash);
                        // A group decision can cover just part of the original
                        // batch after revisions. Retire its queue only on success.
                        if (review.queued?.length) {
                            review.queued.forEach(function(row) { review.activeFiles.delete(row.batch.driveFile); });
                            reconcileRecoveryQueue(review, canonical.id);
                        }
                        return published;
                    }

                    wftSyncLog("[WFT Sync][PORTFOLIO] decision", mergedHash !== localHash ? "pull-remote" : "skip-same-hash", { localHash: localHash, cloudHash: cloudHash, mergedHash: mergedHash, hadPending: hadPending });
                    recordPortfolioSync(mergedHash);
                    return false;
                });
            });
        });
}

// ── WFT Sync Engine V2 portfolio index sync ──
function syncWftPortfolioIndexIfNeeded(reason) {
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) return Promise.reject(getWftStudentChangeRecoveryError());
    if (!WFT_PORTFOLIO_INDEX_V1) return Promise.resolve(false);
    if (!isWftPortfolioIndexDirty()) return Promise.resolve(false);

    return new Promise(function(resolve) {
        try {
            var portfolio = getLocalPortfolioSnapshot();
            var index = buildPortfolioIndexFromPortfolio(portfolio);
            savePortfolioIndexToDrive(index, function(err) {
                if (err) {
                    wftSyncWarn("[WFT Sync][INDEX] save failed", reason, err);
                    resolve(false);
                    return;
                }
                wftSyncLog("[WFT Sync][INDEX] saved", reason);
                resolve(true);
            });
        } catch (e) {
            wftSyncWarn("[WFT Sync][INDEX] build failed", reason, e);
            resolve(false);
        }
    });
}

// ── WFT Sync Engine V2 main orchestrator ──
function handleWftSyncError(e) {
    wftSyncErrorLog("[WFT Sync] sync error", e && e.message ? e.message : e, e || null, getWftSyncDebugSnapshot());
    if (!e) {
        setDriveSyncStatus("error", "Drive sync needs attention.");
        return;
    }

    if (e.ownershipConflict) {
        if (typeof wftReports !== 'undefined' && wftReports?.owner && !students.length && !Object.keys(wftReports.portfolio).length) {
            e.message = 'Student ID conflict' + (e.studentName ? ' for ' + e.studentName : '') +
                '. Choose Review reset to check Drive.';
        }
        wftSyncState.portfolioConflict = e.message;
    }
    if (e.wftPortfolioRecovery) {
        setDriveSyncStatus('error', e.message);
        return;
    }
    if (e.wftStudentChangeRecovery) {
        setDriveSyncStatus('error', 'Drive sync needs attention: recovery needed. Download Emergency Backup and keep this tab open.');
        return;
    }
    if (e.wftSettingsApply) {
        setDriveSyncStatus('error', 'Drive sync needs attention: settings could not be saved locally. Check browser storage and retry.');
        return;
    }

    if (e.message === "OFFLINE") {
        setDriveSyncStatus("error", "Offline - will sync later");
        return;
    }

    if (e.message === "TOKEN_EXPIRED" || e.status === 401) {
        setDriveSyncStatus("error", "Session expired - please sign in again.");
        return;
    }

    if (e.status === 403 && /quota|rate/i.test(String(e.reason || "") + " " + String(e.message || ""))) {
        setDriveSyncStatus("error", "Drive quota or rate limit reached.");
        return;
    }

    if (e.status === 403) {
        setDriveSyncStatus("error", "Drive permission issue - please reconnect.");
        return;
    }

    setDriveSyncStatus("error", "Drive sync needs attention.");
}

function syncWftNow(reason, options) {
    if (typeof reviewingClassReset !== 'undefined' && reviewingClassReset) return Promise.resolve(false);
    if (typeof wftOpening !== 'undefined' && wftOpening && !wftReports) return Promise.resolve(false);
    options = options || {};
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) {
        setDriveSyncStatus('error', 'Recovery needed — download Emergency Backup and retry');
        return Promise.resolve(false);
    }

    syncStateFromLegacyGoogleGlobals();
    var connection = captureWftArchiveConnection();

    if (driveAccessToken && !canSyncSavedPortfolio()) return Promise.resolve(false);
    wftSyncLog("[WFT Sync] syncWftNow requested", reason, options, getWftSyncDebugSnapshot());

    if (!WFT_SYNC_ENGINE_V2) {
        wftSyncLog("[WFT Sync] sync skipped - V2 disabled", reason);
        return Promise.resolve(false);
    }

    if (!wftSyncState.signedIn && !wftSyncState.accessToken) {
        wftSyncLog("[WFT Sync] sync skipped - not signed in", reason);
        setDriveSyncStatus("", "Not synced");
        return Promise.resolve(false);
    }

    if (!navigator.onLine) {
        wftSyncLog("[WFT Sync] sync skipped - offline", reason);
        setDriveSyncStatus("error", "Offline - will sync later");
        return Promise.resolve(false);
    }

    if (wftSyncState.quotaBlocked || wftSyncState.permissionBlocked || wftSyncState.authBlocked) {
        wftSyncWarn("[WFT Sync] sync blocked state", reason, getWftSyncDebugSnapshot());
        if (reason === "manual" || reason === "explicit-sync-to-portfolio" || options.immediate) {
            clearWftSyncBlockState();
            wftSyncLog("[WFT Sync] block state cleared for explicit sync", reason);
        } else {
            return Promise.resolve(false);
        }
    }

    if (wftSyncState.isSyncing) {
        wftSyncState.needsSyncAfterCurrent = true;
        wftSyncLog("[WFT Sync] sync already running - queued behind active run", reason, getWftSyncDebugSnapshot());

        if (wftSyncState.currentSyncPromise) {
            return wftSyncState.currentSyncPromise.then(function (result) {
                wftSyncLog("[WFT Sync] queued request completed after active run", reason, result, getWftSyncDebugSnapshot());
                return result !== false;
            }).catch(function (e) {
                wftSyncErrorLog("[WFT Sync] queued request saw active-run failure", reason, e);
                return false;
            });
        }

        return Promise.resolve(false);
    }

    wftSyncState.isSyncing = true;
    wftSyncState.syncRunId += 1;
    var runId = wftSyncState.syncRunId;
    wftSyncState.folderResolutionPromise = null;
    wftSyncState.folderResolutionRunId = 0;

    if (options.immediate) {
        wftSyncState.explicitSaveInProgress = true;
    }

    setDriveSyncStatus("syncing", "Syncing...");
    wftSyncLog("[WFT Sync] run start", runId, reason, getWftSyncDebugSnapshot());

    var retry, restart = false;
    wftSyncState.currentSyncPromise = ensureDriveFolderPromise(connection)
        .then(function () {
            assertWftArchiveConnection(connection);
            retry = wftLocal.getItem('wft_portfolio_upload');
            checkPortfolioAccount(retry);
            if (retry) {
                // A rename or removal also needs its roster and deletion history.
                var intent = JSON.parse(retry);
                if (intent.settings) wftSyncState.pendingSettingsPush = true;
                if (intent.deletions) wftSyncState.pendingDeletionsPush = true;
            }
            wftSyncLog("[WFT Sync] run folder ready", runId, wftSyncState.folderId || driveFolderId || "");
            return syncWftDeletionsIfNeeded(reason);
        })
        .then(function (deletionsChanged) {
            assertWftArchiveConnection(connection);
            wftSyncLog("[WFT Sync] run deletions done", runId, deletionsChanged, getWftSyncDebugSnapshot());
            return syncWftSettingsIfNeeded(reason, retry);
        })
        .then(function (settingsChanged) {
            assertWftArchiveConnection(connection);
            wftSyncLog("[WFT Sync] run settings done", runId, settingsChanged, getWftSyncDebugSnapshot());
            var latest = wftLocal.getItem('wft_portfolio_upload');
            if (latest !== retry && (wftSyncState.needsSyncAfterCurrent || (latest && JSON.parse(latest).settings))) {
                // An edit in this tab or another tab missed the history phase.
                // Start over before the portfolio phase can clear its receipt.
                restart = true;
                wftSyncState.needsSyncAfterCurrent = true;
                return false;
            }
            if (retry && latest === retry && !wftSyncState.needsSyncAfterCurrent) {
                // Once Drive accepted the settings, a later portfolio failure must
                // not cause another device's next preference edit to be undone.
                var accepted = JSON.parse(retry);
                if (accepted.metadataOnly) wftLocal.removeItem('wft_portfolio_upload');
                else if (accepted.fields?.length) {
                    accepted.fields = [];
                    wftLocal.setItem('wft_portfolio_upload', JSON.stringify(accepted));
                }
            }
            return syncWftPortfolioIfNeeded(reason);
        })
        .then(function (portfolioChanged) {
            assertWftArchiveConnection(connection);
            if (restart) return false;
            var pending = wftLocal.getItem('wft_portfolio_upload');
            if (pending && JSON.parse(pending).settings && pending !== retry) {
                wftSyncState.needsSyncAfterCurrent = true;
                return false;
            }
            wftSyncLog("[WFT Sync] run portfolio done", runId, portfolioChanged, getWftSyncDebugSnapshot());
            if (initializeStudentIdentity()) {
                renderStudentList();
                populateStudentDropdown();
                refreshPortfolioDropdown();
            }
            if (wftIdentityFailure) throw wftIdentityFailure;
            return syncWftPortfolioIndexIfNeeded(reason).then(function(indexChanged) {
                assertWftArchiveConnection(connection);
                preflightWftRequiredStorage();
                if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
                if (WFT_PORTFOLIO_INDEX_V1 && !indexChanged && isWftPortfolioIndexDirty()) throw new Error("Portfolio index is still pending; retry required.");
                wftSyncLog("[WFT Sync] run portfolio index done", runId, indexChanged, getWftSyncDebugSnapshot());
                reconcileSavedReport();
                wftSyncState.lastPollAt = Date.now();
                // ── WFT_BROADCAST_CHANNEL_V1: notify other tabs that a sync completed ──
                if (WFT_BROADCAST_CHANNEL_V1 && wftSyncChannel && typeof wftSyncChannel.postMessage === "function") {
                    try {
                        wftSyncChannel.postMessage({ type: "sync-complete", ts: Date.now() });
                    } catch (e) { /* non-fatal */ }
                }
                return true;
            });
        })
        .catch(function (e) {
            if (runId !== wftSyncState.syncRunId) return false;
            wftSyncState.lastError = e;
            handleWftSyncError(e);
            return false;
        })
        .then(function (result) {
            if (runId !== wftSyncState.syncRunId) return false;
            var shouldRunAgain = wftSyncState.needsSyncAfterCurrent;

            wftSyncLog("[WFT Sync] run finishing", runId, { result: result, shouldRunAgain: shouldRunAgain }, getWftSyncDebugSnapshot());

            wftSyncState.isSyncing = false;
            wftSyncState.explicitSaveInProgress = false;
            wftSyncState.needsSyncAfterCurrent = false;
            wftSyncState.folderResolutionPromise = null;
            wftSyncState.folderResolutionRunId = 0;
            wftSyncState.currentSyncPromise = null;

            if (shouldRunAgain) {
                wftSyncLog("[WFT Sync] starting queued follow-up run", runId, reason);
                return syncWftNow("queued-after-current", { immediate: false });
            }

            if (result) {
                wftSyncState.lastError = null;
                wftSyncState.portfolioConflict = '';
                if (!manualSyncInProgress) updateSyncPortfolioButtonState();
                if (getPendingPortfolioSync()) setDriveSyncStatus("syncing", "New writing is ready to sync to portfolio");
                else if (document.getElementById('recoveredWork')?.hidden === false &&
                    document.getElementById('recoveredWork').dataset.review !== 'complete') {
                    setDriveSyncStatus('', 'Review recovered work on this device');
                } else setDriveSyncStatus("synced", "Synced");
                checkDuplicateSyncFilesStatus();
            }

            return result;
        });

    return wftSyncState.currentSyncPromise;
}


function getWftSyncDiagnostics() {
    syncStateFromLegacyGoogleGlobals();
    return {
        signedIn: !!wftSyncState.signedIn,
        hasAccessToken: !!wftSyncState.accessToken,
        tokenExpiresAt: wftSyncState.tokenExpiresAt || 0,
        folderId: wftSyncState.folderId || driveFolderId || getCachedWftDriveFolderId() || "",
        settingsFileId: wftSyncState.settingsFileId || getCachedWftDriveFileId(WFT_SETTINGS_FILENAME) || "",
        portfolioFileId: wftSyncState.portfolioFileId || getCachedWftDriveFileId(WFT_PORTFOLIO_FILENAME) || "",
        deletionsFileId: wftSyncState.deletionsFileId || getCachedWftDriveFileId(WFT_DELETIONS_FILENAME) || "",
        isSyncing: !!wftSyncState.isSyncing,
        explicitSaveInProgress: !!wftSyncState.explicitSaveInProgress,
        pendingSettingsPush: !!wftSyncState.pendingSettingsPush,
        pendingPortfolioPush: !!wftSyncState.pendingPortfolioPush,
        pendingDeletionsPush: !!wftSyncState.pendingDeletionsPush,
        needsSyncAfterCurrent: !!wftSyncState.needsSyncAfterCurrent,
        lastSyncedSettingsHash: wftSyncState.lastSyncedSettingsHash || "",
        lastSyncedPortfolioHash: wftSyncState.lastSyncedPortfolioHash || "",
        lastSyncedDeletionsHash: wftSyncState.lastSyncedDeletionsHash || "",
        quotaBlocked: !!wftSyncState.quotaBlocked,
        permissionBlocked: !!wftSyncState.permissionBlocked,
        authBlocked: !!wftSyncState.authBlocked,
        lastError: wftSyncState.lastError ? String(wftSyncState.lastError.message || wftSyncState.lastError) : null
    };
}

try {
    window.WFT_SYNC_DIAGNOSTICS = getWftSyncDiagnostics;
} catch (e) { }

// ── WFT Sync Engine V2 polling and lifecycle ──
function shouldPollWftCloudNow() {
    var now = Date.now();

    syncStateFromLegacyGoogleGlobals();

    if (!WFT_SYNC_ENGINE_V2) return false;
    if (!wftSyncState.signedIn && !driveAccessToken) return false;
    if (!navigator.onLine) return false;
    if (!isWftTokenValid()) return false;
    if (wftSyncState.isSyncing) return false;
    if (wftSyncState.explicitSaveInProgress) return false;
    if (wftSyncState.imageUploadInProgress) return false;
    if (wftSyncState.quotaBlocked) return false;
    if (wftSyncState.permissionBlocked) return false;
    if (wftSyncState.authBlocked) return false;

    if (wftSyncState.pendingSettingsPush || wftSyncState.pendingPortfolioPush || wftSyncState.pendingDeletionsPush) {
        return true;
    }

    if (wftSyncState.lastPollAt && now - wftSyncState.lastPollAt < WFT_POLL_INTERVAL_MS) {
        return false;
    }

    return true;
}

function startWftSyncPolling() {
    stopWftSyncPolling();

    wftSyncState.pollTimer = setInterval(function () {
        if (shouldPollWftCloudNow()) {
            syncWftNow("poll", { immediate: false });
        }
    }, WFT_POLL_INTERVAL_MS);
}

function stopWftSyncPolling() {
    if (wftSyncState.pollTimer) {
        clearInterval(wftSyncState.pollTimer);
        wftSyncState.pollTimer = null;
    }
}

function saveWftLocalSnapshotsBeforeHide() {
    if (wftWorkspaceLocked) return;
    // Never recreate a cleared workspace using the departing tab's stale roster.
    try {
        var rawRoster = wftLocal.getItem('wft_students');
        if (students.length && rawRoster === null || rawRoster !== null &&
            JSON.stringify(JSON.parse(rawRoster)) !== JSON.stringify(students)) return;
    } catch (e) { return; }
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) return;
    try { preflightWftRequiredStorage(); }
    catch (e) { wftDebugWarn('[WFT Storage] Page-hide save stopped; saved bytes were preserved:', e); return; }
    var previousSuppress = wftSuppressDirtyMarks;
    try {
        if (typeof saveSettingsToLocalStorage === "function") {
            wftSuppressDirtyMarks = true;
            saveSettingsToLocalStorage();
        }
    } catch (e) { wftDebugWarn('[WFT Storage] Page-hide preferences could not be saved; saved preferences kept.'); }
    finally { wftSuppressDirtyMarks = previousSuppress; }

    // Portfolio saves are durable. Rewriting on hide discards unknown legacy fields.
}

function initWftSyncLifecycleHandlers() {
    window.addEventListener("online", function () {
        clearWftSyncBlockState();
        if (!WFT_SYNC_ENGINE_V2) return;
        syncStateFromLegacyGoogleGlobals();
        if (!wftSyncState.signedIn && !driveAccessToken) return;
        setDriveSyncStatus("syncing", "Back online - syncing...");
        syncWftNow("online", { immediate: false });
    });

    window.addEventListener("offline", function () {
        if (WFT_SYNC_ENGINE_V2 && (wftSyncState.signedIn || driveAccessToken)) {
            setDriveSyncStatus("error", "Offline - will sync later");
        }
    });

    document.addEventListener("visibilitychange", function () {
        if (!WFT_SYNC_ENGINE_V2) return;
        if (document.visibilityState === "hidden") {
            saveWftLocalSnapshotsBeforeHide();
            return;
        }

        if (document.visibilityState === "visible" && shouldPollWftCloudNow()) {
            syncWftNow("visible", { immediate: false });
        }
    });

    // ── WFT_BROADCAST_CHANNEL_V1: initialize channel and message listener ──
    // Creates 'wft-sync' channel; guarded so it fails gracefully if unsupported.
    if (WFT_BROADCAST_CHANNEL_V1 && typeof BroadcastChannel === "function") {
        try {
            wftSyncChannel = new BroadcastChannel(wftStoragePrefix + "wft-sync");
            // Dedup guard: ignore sync-complete messages if this tab synced within
            // the last 10 seconds — prevents rapid re-sync cascades from closely-
            // spaced broadcasts.
            var _lastLocalSyncTs = 0;
            wftSyncChannel.onmessage = function (ev) {
                try {
                    var data = ev && ev.data;
                    if (data && data.type === 'sign-out') disconnectWftTab(true);
                    if (data && data.type === "sync-complete" && typeof data.ts === "number") {
                        // If this tab just completed its own sync within 10s, ignore the broadcast
                        if (_lastLocalSyncTs && (data.ts - _lastLocalSyncTs) < 10000) { return; }
                        // Treat a received sync-complete as if this tab just synced
                        wftSyncState.lastPollAt = data.ts;
                    }
                } catch (e) { /* defensive */ }
            };
            // Stash current local sync ts so onmessage can debounce
            var _origSyncFn = syncWftNow;
            syncWftNow = function(reason, options) {
                _lastLocalSyncTs = Date.now();
                return _origSyncFn(reason, options);
            };
        } catch (e) {
            // Older browsers or security contexts may throw; treat as unavailable
            wftSyncChannel = null;
        }
    }

    window.addEventListener("beforeunload", function (event) {
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) {
            event.preventDefault();
            event.returnValue = '';
            return;
        }
        if (WFT_SYNC_ENGINE_V2) {
            saveWftLocalSnapshotsBeforeHide();
        }
        // ── WFT_BROADCAST_CHANNEL_V1: close channel on unload ──
        if (WFT_BROADCAST_CHANNEL_V1 && wftSyncChannel && typeof wftSyncChannel.close === "function") {
            try { wftSyncChannel.close(); } catch (e) {}
        }
    });
}

// ── WFT Sync Engine V2 session token storage ──
function isWftTokenPayloadValid(token, expiresAt) {
    return typeof token === 'string' && token.trim().length > 0 && typeof expiresAt === 'number'
        && Number.isFinite(expiresAt) && Number.isFinite(new Date(expiresAt).getTime()) && expiresAt > Date.now();
}

function getWftOAuthTokenExpiry(expiresIn) {
    if (expiresIn == null) expiresIn = 3600;
    if (typeof expiresIn !== 'number' && typeof expiresIn !== 'string') return 0;
    var seconds = Number(expiresIn);
    if (!Number.isFinite(seconds) || seconds <= 0) return 0;
    return Date.now() + Math.max(60, seconds - 30) * 1000;
}

function saveWftTokenSession(token, expiresAt) {
    if (!isWftTokenPayloadValid(token, expiresAt)) return false;
    try {
        wftTab.setItem(DRIVE_TOKEN_SESSION_KEY, JSON.stringify({
            accessToken: token,
            tokenExpiresAt: expiresAt,
            generation: wftSessionGeneration
        }));
        wftTokenSessionBlocked = false;
        return true;
    } catch (e) {
        // A failed replacement must not silently restore an older connection in this tab.
        clearWftTokenSession();
        return false;
    }
}

function matchesWftSession(saved) {
    var generation = wftGeneration(wftWorkspaceId);
    return saved && (saved.generation || '') === generation && (!!generation || !wftRetainedOwner());
}

function restoreWftTokenSession() {
    if (wftTokenSessionBlocked) return false;
    var raw;
    var saved;

    try {
        raw = wftTab.getItem(DRIVE_TOKEN_SESSION_KEY);
        if (!raw) return false;

        saved = JSON.parse(raw);
        if (!matchesWftSession(saved) || !isWftTokenPayloadValid(saved.accessToken, saved.tokenExpiresAt)) {
            clearWftTokenSession();
            return false;
        }

        wftGoogleAuthOperationId += 1;
        wftSyncState.accessToken = saved.accessToken;
        wftSyncState.tokenExpiresAt = saved.tokenExpiresAt;
        wftSyncState.signedIn = true;

        driveAccessToken = saved.accessToken;

        return true;
    } catch (e) {
        return false;
    }
}

function clearWftTokenSession() {
    wftTokenSessionBlocked = true;
    try {
        wftTab.removeItem(DRIVE_TOKEN_SESSION_KEY);
        return true;
    } catch (e) { return false; }
}

function getWftSessionTokenExpiry() {
    if (wftTokenSessionBlocked) return 0;
    try {
        var raw = wftTab.getItem(DRIVE_TOKEN_SESSION_KEY);
        if (!raw) return 0;
        var saved = JSON.parse(raw);
        return matchesWftSession(saved) && isWftTokenPayloadValid(saved.accessToken, saved.tokenExpiresAt) ? saved.tokenExpiresAt : 0;
    } catch (e) {
        return 0;
    }
}

function migrateOldWftTokenToSessionStorage() {
    // Old-client tokens must not be labelled as the replacement client.
    return false;
}

function readJsonFileFromDrive(filename, callback) {
    if (!driveAccessToken) { if (callback) callback(null); return; }
    var connection = captureWftArchiveConnection();
    ensureDriveFolder(function(folderId) {
        wftDriveFetch("https://www.googleapis.com/drive/v3/files?q=name%3D%27" + encodeURIComponent(filename) + "%27+and+%27" + folderId + "%27+in+parents+and+trashed%3Dfalse&fields=files(id)", undefined, connection).then(function(r) { return r.json(); }).then(function(data) {
            assertWftArchiveConnection(connection);
            if (!(data.files && data.files.length)) {
                if (callback) callback(null);
                return;
            }
            return wftDriveFetch("https://www.googleapis.com/drive/v3/files/" + data.files[0].id + "?alt=media", undefined, connection).then(function(r) { return r.json(); }).then(function(fileData) {
                assertWftArchiveConnection(connection);
                if (callback) callback(fileData);
            });
        }).catch(function(e) {
            wftDebugError("Drive read error:", e);
            if (callback) callback(null);
        });
    }, function() { if (callback) callback(null); });
}

function dataUrlToBlob(dataUrl) {
    if (!dataUrl || dataUrl.indexOf(',') === -1) return null;
    var parts = dataUrl.split(',');
    var meta = parts[0] || '';
    var base64 = parts.slice(1).join(',');
    var mimeMatch = meta.match(/data:([^;]+)/);
    var mimeType = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    var binary = atob(base64);
    var len = binary.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mimeType });
}

function sanitizeDriveName(value) {
    return String(value || 'item').replace(/[\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
}

function uploadBlobToDrive(filename, blob, mimeType, callback, validateOwner) {
    if (!driveAccessToken || !blob) {
        if (callback) callback(null);
        return;
    }
    var uploadToken = driveAccessToken;
    setDriveSyncStatus('syncing', 'Syncing...');
    ensureDriveFolderPromise().then(function(folderId) {
        if (driveAccessToken !== uploadToken) throw new Error('Drive access changed before photo upload. Please retry.');
        assertWftWorkspaceAccount();
        if (validateOwner) validateOwner();
        var boundary = '----WFTBinaryBoundary' + Date.now();
        var metadata = JSON.stringify({ name: filename, parents: [folderId] });
        var preamble = '--' + boundary + '\r\n'
            + 'Content-Type: application/json\r\n\r\n'
            + metadata + '\r\n'
            + '--' + boundary + '\r\n'
            + 'Content-Type: ' + (mimeType || blob.type || 'application/octet-stream') + '\r\n\r\n';
        var closing = '\r\n--' + boundary + '--';
        var body = new Blob([preamble, blob, closing], { type: 'multipart/related; boundary=' + boundary });
        return fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + uploadToken, 'Content-Type': 'multipart/related; boundary=' + boundary },
            body: body
        });
    }).then(function(r) { return r.json(); }).then(function(data) {
            if (callback) callback(data || null);
        }).catch(function(e) {
            wftDebugError('Drive binary upload error:', e);
            setDriveSyncStatus('error', 'Sync failed');
            if (callback) callback(null, e);
        });
}

function loadSettingsFromDrive() {
    if (!driveAccessToken) return;
    ensureDriveFolder(function(folderId) {
        fetch("https://www.googleapis.com/drive/v3/files?q=name%3D%27wft-settings.json%27+and+%27" + folderId + "%27+in+parents+and+trashed%3Dfalse&fields=files(id)", {
            headers: { Authorization: "Bearer " + driveAccessToken }
        }).then(function(r) { return r.json(); }).then(function(data) {
            if (data.files && data.files.length > 0) {
                return fetch("https://www.googleapis.com/drive/v3/files/" + data.files[0].id + "?alt=media", {
                    headers: { Authorization: "Bearer " + driveAccessToken }
                }).then(function(r) { return r.json(); }).then(function(settings) {
                    applyLoadedSettings(settings);
                    setDriveSyncStatus("synced", "Settings loaded");
                });
            } else {
                setDriveSyncStatus("synced", "Ready");
            }
        }).catch(function(e) {
            setDriveSyncStatus('error', 'Settings could not be saved locally');
            alert(e.wftStudentChangeRecovery ? e.message : 'Cloud settings could not be saved locally. The saved preferences and roster were kept. Retry when browser storage is working.');
        });
    }, function() { setDriveSyncStatus('error', 'Cloud settings could not be loaded; retry when connected.'); });
}

function applyWftPreferenceForm(settings) {
    var defaults = { model: document.getElementById('modelSelect') ? document.getElementById('modelSelect').options[0].value : '', targetWordCount: '200', useWordCountTarget: true, grammarStrictness: 3, assessScriptQuality: false };
    settings = Object.assign(Object.create(null), defaults, settings || {});
    if (document.getElementById("modelSelect")) document.getElementById("modelSelect").value = DEFAULT_MODEL;
    if (settings.targetWordCount != null && document.getElementById("targetWordCount")) document.getElementById("targetWordCount").value = settings.targetWordCount;
    if (settings.useWordCountTarget != null && document.getElementById("useWordCountTarget")) document.getElementById("useWordCountTarget").checked = settings.useWordCountTarget;
    if (settings.grammarStrictness && document.getElementById("grammarStrictness")) {
        document.getElementById("grammarStrictness").value = settings.grammarStrictness;
        var valEl = document.getElementById("grammarStrictnessVal");
        if (valEl) valEl.textContent = settings.grammarStrictness;
    }
    if (settings.assessScriptQuality != null && document.getElementById("assessScriptQuality")) {
        document.getElementById("assessScriptQuality").checked = settings.assessScriptQuality;
    }
    if (document.getElementById("classGradeLevelSelect")) {
        var loadedClassGrade = parseGradeLevelValue(settings.classGradeLevel) || 5;
        document.getElementById("classGradeLevelSelect").value = String(loadedClassGrade);
    }
    // Old overrides had no owner. Never infer one from the last open student.
    wftGradeOwner = settings.gradeOverrideOwner;
    wftGradeOwnerId = settings.gradeOverrideOwnerId || wftStudentId(wftGradeOwner);
    wftStudentGradeLevelOverride = settings.studentGradeLevelOverride === true && wftGradeOwner === selectedStudent && wftGradeOwnerId === wftStudentId(selectedStudent);
    if (document.getElementById("gradeLevelSelect")) {
        var loadedStudentGrade = parseGradeLevelValue(settings.gradeLevel);
        var effectiveLoadedStudentGrade = wftStudentGradeLevelOverride && loadedStudentGrade ? loadedStudentGrade : getClassGradeLevel();
        document.getElementById("gradeLevelSelect").value = String(effectiveLoadedStudentGrade || 5);
    }
    applyGradeWordCountRange();
    refreshGradeProfileDescription();
    if (typeof updateGradeLevelResultNote === "function") updateGradeLevelResultNote();
    var target = document.getElementById('targetWordCount');
    var targetToggle = document.getElementById('useWordCountTarget');
    if (target) target.disabled = targetToggle ? !targetToggle.checked : !settings.useWordCountTarget;
    refreshScoreWeightingDescription();
    updateScriptQualityToggleVisibility();
    updateMeter();
    wftPreferenceView = {};
    updateSettingsFromForm(wftPreferenceView);
}

function applyLoadedSettings(settings) {
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
    preflightWftRequiredStorage();
    validateWftRequiredStorage('wft_settings', settings);
    var existing = readWftRequiredStorage('wft_settings');
    var merged = mergeWftSettings(existing, settings, false);
    var rosterChanged = Array.isArray(merged.students);
    var incomingHash = getSettingsFingerprint({ students: merged.students || [] });
    if (rosterChanged) merged.students = mergeWftStudents(mergeWftStudents(readWftRequiredStorage('wft_students'), students), merged.students);
    var previous = { wft_settings: wftLocal.getItem('wft_settings') };
    if (rosterChanged) previous.wft_students = wftLocal.getItem('wft_students');
    var renames = rosterChanged && typeof prepareRemoteDraftRenames === 'function'
        ? prepareRemoteDraftRenames(existing, merged, previous) : [];
    try {
        var durableSettings = cloneWftJson(merged);
        if (Object.prototype.hasOwnProperty.call(existing, 'apiKey')) durableSettings.apiKey = existing.apiKey;
        wftLocal.setItem('wft_settings', JSON.stringify(durableSettings));
        if (rosterChanged) wftLocal.setItem('wft_students', JSON.stringify(merged.students));
        for (var rename of renames) {
            for (var key of Object.keys(rename.writes)) {
                if (rename.writes[key] === null) wftLocal.removeItem(key);
                else wftLocal.setItem(key, rename.writes[key]);
            }
        }
    } catch (e) {
        e.wftSettingsApply = true;
        if (!restoreWftStudentChangeStorage(previous)) {
            wftStudentChangeRecovery = previous;
            throw getWftStudentChangeRecoveryError();
        }
        throw e;
    }
    // Required writes are committed before any runtime/form publication.
    if (rosterChanged) students = merged.students;
    if (Object.hasOwn(previous, 'wft_portfolio')) {
        wftSourcePresence = null;
        markWftPortfolioIndexDirty('roster-capitalization');
    }
    var selectedBeforeRename = selectedStudent;
    for (var rename of renames) {
        if (rename.change.nextPending) pendingPortfolioSync = rename.change.nextPending;
        if (rename.change.draftRename[0] === selectedBeforeRename) finishWritingDraftStudentChange(rename.change, rename.writes);
    }
    applyWftPreferenceForm(merged);
    if (rosterChanged) {
        renderStudentList();
        populateStudentDropdown();
        refreshPortfolioDropdown();
        if (!wftSuppressDirtyMarks && incomingHash !== getSettingsFingerprint({ students: merged.students })) {
            markWftSettingsDirty('roster-merge-preserved-local');
            scheduleWftCloudSync('roster-merge-preserved-local');
        }
    }
    return merged;
}

function saveSettingsToDrive() {
    if (!driveAccessToken) return;
    if (typeof wftReports !== 'undefined' && wftReports) {
        markWftSettingsDirty('settings-change');
        scheduleWftCloudSync('settings-change');
        return;
    }
    var settings = getLocalSettingsSnapshot();
    saveFileToDrive("wft-settings.json", JSON.stringify(settings, null, 2), "application/json");
}

function startDriveAutoSync() {
    stopDriveAutoSync();
    driveAutoSyncInterval = setInterval(function() {
        if (driveAccessToken) saveSettingsToDrive();
    }, 60000); // sync every 60 seconds
}

function stopDriveAutoSync() {
    if (driveAutoSyncInterval) {
        clearInterval(driveAutoSyncInterval);
        driveAutoSyncInterval = null;
    }
}

/* --- Student Portfolio Data --- */

function normalizePortfolioData(portfolio) {
    var source = portfolio && typeof portfolio === 'object' ? portfolio : {};
    var normalized = Object.create(null);
    Object.keys(source).forEach(function(studentName) {
        if (!isWftPortfolioStudentKey(studentName)) {
            return;
        }
        var studentData = source[studentName];
        if (!studentData || !Array.isArray(studentData.sessions)) {
            normalized[studentName] = { sessions: [] };
            return;
        }
        var occurrences = new Map();
        normalized[studentName] = { sessions: studentData.sessions.map(function(session) {
            var safe = session && typeof session === 'object' ? cloneWftJson(session) : {};
            // A legacy entry must get the same identity on every device. Keep
            // separate attempts even when their original records are identical.
            if (!safe.id) {
                var original = stableStringify([studentName, safe]);
                var second = 0;
                for (var pos = original.length - 1; pos >= 0; pos--) second = Math.imul(second, 37) + original.charCodeAt(pos) | 0;
                var signature = getWftHash(original) + '_' + second;
                var occurrence = (occurrences.get(signature) || 0) + 1;
                occurrences.set(signature, occurrence);
                safe.id = 'legacy_' + signature + '_' + occurrence;
            }
            safe.date = safe.date || (safe.createdAt && !safe.createdAtInferred ? new Date(safe.createdAt).toLocaleDateString('en-GB') : 'Unknown date');
            safe.title = safe.title || 'Untitled';
            safe.categoryScores = safe.categoryScores || {};
            delete safe.ocrText;
            safe.images = Array.isArray(safe.images) ? safe.images : [];
            for (var i = 0; i < safe.images.length; i++) {
                if (safe.images[i]) {
                    safe.images[i] = cloneWftJson(safe.images[i]);
                    delete safe.images[i].extractedText;
                    safe.images[i].pendingDriveUpload = !safe.images[i].driveFileId;
                }
            }
            return safe;
        }) };
        // Some legacy records already carry IDs. Keep that evidence even
        // while the current roster still uses names for lookup.
        if (studentData.studentId) normalized[studentName].studentId = studentData.studentId;
    });
    return normalized;
}

function validateWftPortfolioShape(portfolio) {
    if (!portfolio || typeof portfolio !== 'object' || Array.isArray(portfolio)) throw new TypeError('Portfolio data is unreadable. Download Emergency Backup before repairing browser storage.');
    Object.keys(portfolio).forEach(function(studentName) {
        if (!isWftPortfolioStudentKey(studentName)) {
            var value = portfolio[studentName];
            if (value && typeof value === 'object' && (Array.isArray(value) || Object.hasOwn(value, 'sessions') || value.studentId)) {
                throw reservedStudentConflict(studentName);
            }
            return;
        }
        var student = portfolio[studentName];
        if (!student || typeof student !== 'object' || Array.isArray(student) || !Array.isArray(student.sessions)) throw new TypeError('Invalid portfolio student: ' + studentName);
        student.sessions.forEach(function(session) {
            if (!session || typeof session !== 'object' || Array.isArray(session)) throw new TypeError('Invalid portfolio session for: ' + studentName);
        });
    });
}

function getPortfolioData() {
    // Display can remain usable; persistence and sync must use the strict snapshot reader.
    try { return getLocalPortfolioSnapshot(); }
    catch (e) {
        wftDebugWarn('Portfolio unavailable; saved bytes were preserved:', e);
        setDriveSyncStatus('error', 'Portfolio unreadable — download Emergency Backup before repairing');
        return {};
    }
}

function stripPortfolioHeavyFields(data, localOnly) {
    var wftSafeModeActive = (typeof isWftStorageSafeMode === 'function' && isWftStorageSafeMode());
    var normalized = normalizePortfolioData((!wftSafeModeActive && WFT_STORAGE_SCHEMA_VERSION >= 1 && typeof normalizeWftPortfolioForSchemaV1 === 'function') ? normalizeWftPortfolioForSchemaV1(data || {}, localOnly) : (data || {}));
    Object.keys(normalized).forEach(function(studentName) {
        var sessions = normalized[studentName] && normalized[studentName].sessions ? normalized[studentName].sessions : [];
        sessions.forEach(function(session) {
            if (!session) return;

            // Embedded image data URLs are the most common cause of localStorage quota failures.
            // Keep light metadata so the portfolio entry remains useful without storing megabytes locally.
            if (Array.isArray(session.images)) {
                session.images = session.images.map(function(image, index) {
                    image = image || {};
                    return {
                        id: image.id || ('img_' + (index + 1)),
                        imageId: image.imageId || '',
                        imageRevision: image.imageRevision || '',
                        name: image.name || ('image-' + (index + 1) + '.jpg'),
                        mimeType: image.mimeType || '',
                        driveFileId: image.driveFileId || '',
                        pendingDriveUpload: !!image.pendingDriveUpload,
                        dataUrlRemovedForStorage: !!(image.dataUrl || image.originalDataUrl || image.dataUrlRemovedForStorage)
                    };
                });
            }

            // These fields can also grow large. Preserve score/history data first.
            if (typeof session.correctedHtml === 'string' && session.correctedHtml.length > 50000) {
                session.correctedHtml = '';
                session.correctedHtmlRemovedForStorage = true;
            }
            if (typeof session.correctedMarkup === 'string' && session.correctedMarkup.length > 50000) {
                session.correctedMarkup = session.correctedMarkup.slice(0, 50000);
                session.correctedMarkupTruncatedForStorage = true;
            }
            if (typeof session.originalText === 'string' && session.originalText.length > 50000) {
                session.originalText = session.originalText.slice(0, 50000);
                session.originalTextTruncatedForStorage = true;
            }
        });
    });
    return normalized;
}

function stripPortfolioImageDataUrls(data) {
    // Backward-compatible name used by older save paths.
    return stripPortfolioHeavyFields(data);
}

function savePortfolioData(data, localOnly, identitySettings) {
    preflightWftRequiredStorage();
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
    getLocalPortfolioSnapshot();
    validateWftPortfolioShape(data);
    // A local save can normalize every entry, including unrelated students.
    // Advance only a roster that was current immediately before our own write.
    var view = typeof renderStudentList === 'function' && renderStudentList.versions;
    var currentView = view && view.raw === wftLocal.getItem('wft_portfolio');
    var serialized;
    var normalized;
    var savedData;
    var wftSafeModeActive = (typeof isWftStorageSafeMode === 'function' && isWftStorageSafeMode());
    try {
        normalized = normalizePortfolioData((!wftSafeModeActive && WFT_STORAGE_SCHEMA_VERSION >= 1 && typeof normalizeWftPortfolioForSchemaV1 === 'function') ? normalizeWftPortfolioForSchemaV1(data || {}, localOnly) : (data || {}));
    } catch (e) {
        wftDebugError('normalizePortfolioData failed while saving portfolio:', e);
        throw e;
    }

    if (typeof bindPortfolioStudents === 'function') bindPortfolioStudents(normalized, identitySettings || getRawSettings());
    // ── PATCH 2: Proactive heavy-field stripping ──
    try {
        savedData = (typeof wftReports !== 'undefined' && wftReports) ? normalized : (!wftSafeModeActive && WFT_PROACTIVE_STRIP_V1) ? makePortfolioLocalStorageSafe(normalized) : normalized;
        serialized = JSON.stringify(savedData);
        wftLocal.setItem('wft_portfolio', serialized);
    } catch (e) {
        if (typeof wftReports !== 'undefined' && wftReports) throw e;
        // Large photo data URLs can exceed the browser's localStorage quota.
        // Keep the portfolio session, scores, and notes by retrying without embedded image data.
        wftDebugWarn('Portfolio localStorage save failed; retrying without heavy embedded fields.', e);
        try {
            savedData = stripPortfolioHeavyFields(normalized, localOnly);
            serialized = JSON.stringify(savedData);
            wftLocal.setItem('wft_portfolio', serialized);
        } catch (e2) {
            wftDebugError('Portfolio save retry without heavy fields also failed:', e2);
            throw e2;
        }
    }
    if (typeof wftSourcePresence !== 'undefined') wftSourcePresence = null;
    // A storage wrapper can fail silently. Check the exact normalized bytes before
    // publishing dirty state or treating this write as a successful save.
    if (wftLocal.getItem('wft_portfolio') !== serialized) throw new Error('Portfolio write could not be verified.');
    if (currentView) view.raw = serialized;
    if (!localOnly) syncSavedPortfolioData(savedData);
    return savedData;
}

function syncSavedPortfolioData(savedData) {
    getLocalPortfolioSnapshot();
    var wftSafeModeActive = (typeof isWftStorageSafeMode === 'function' && isWftStorageSafeMode());
    // ── WFT Sync V2: use dirty flags + debounced sync instead of direct upload ──
    if (WFT_SYNC_ENGINE_V2 && (!wftSafeModeActive || (typeof wftReports !== 'undefined' && wftReports))) {
        markWftPortfolioDirty("portfolio-change");
        markWftPortfolioIndexDirty("portfolio-change");  // Patch 6
        scheduleWftCloudSync("portfolio-change");
    } else if (driveAccessToken) {
        saveFileToDrive('wft-portfolio.json', JSON.stringify(savedData, null, 2), 'application/json');
    }
}

function loadPortfolioFromDrive() {
    if (WFT_SYNC_ENGINE_V2) return;
    if (!driveAccessToken) return;
    readJsonFileFromDrive('wft-portfolio.json', function(data) {
        if (!data) return;
        try {
            var incoming = normalizePortfolioShape(data);
            var local = getLocalPortfolioSnapshot();
            var merged = mergePortfolioData(local, incoming);
            savePortfolioLocalOnly(merged, 'legacy-cloud-merge');
            refreshPortfolioDropdown();
            renderStudentPortfolio();
            setDriveSyncStatus('synced', 'Portfolio loaded');
        } catch (e) {
            wftDebugWarn('Portfolio load failed; saved bytes were preserved:', e);
            setDriveSyncStatus('error', 'Portfolio load failed — download Emergency Backup and retry');
        }
    });
}

function mergePortfolioData(base, incoming) {
    var merged = normalizePortfolioData(base || {});
    var next = normalizePortfolioData(incoming || {});
    Object.keys(next).forEach(function(studentName) {
        if (!merged[studentName]) {
            merged[studentName] = next[studentName];
            return;
        }
        var byId = Object.create(null);
        merged[studentName].sessions.forEach(function(session) {
            byId[session.id] = session;
        });
        next[studentName].sessions.forEach(function(session) {
            if (!byId[session.id]) {
                merged[studentName].sessions.push(session);
            }
        });
        merged[studentName].sessions.sort(function(a, b) {
            var aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
            var bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
            return aTime - bTime;
        });
    });
    return merged;
}

function scoreBadgeColor(score) {
    if (score == null) return '#475569';
    if (score >= 80) return '#04734f';
    if (score >= 65) return '#1d4ed8';
    if (score >= 50) return '#92400e';
    return '#b91c1c';
}

function getRubricScoreColorClass(score) {
    var value = getNumericAssessmentScore(score);
    if (value == null) return 'score-gray';
    if (value >= 9) return 'score-green';
    if (value >= 7) return 'score-blue';
    if (value >= 5) return 'score-amber';
    return 'score-red';
}

function getSessionImagePayloads() {
    if (!selectedImages || !selectedImages.length) return [];
    return selectedImages.map(function(image, index) {
        return {
            id: 'img_' + (index + 1),
            imageId: image.imageId || '',
            imageRevision: image.imageRevision || '',
            name: image.name || ('image-' + (index + 1) + '.jpg'),
            mimeType: image.mimeType || 'image/jpeg',
            dataUrl: image.dataUrl || '',
            driveFileId: image.driveFileId || '',
            pendingDriveUpload: !image.driveFileId
        };
    });
}

function reflowCorrectedWritingText(text) {
    var normalized = normalizeCorrectionMarkup(text || "");
    if (!normalized) return "";
    var parts = splitStoryTitleAndBody(normalized);
    function reflowBody(body) {
        var value = String(body || "").replace(/\r\n?/g, "\n").trim();
        if (!value) return "";
        return value.split(/\n{2,}/).map(function(paragraph) {
            return paragraph.replace(/\n+/g, " ").replace(/[ \t]{2,}/g, " ").trim();
        }).filter(function(paragraph) {
            return paragraph.length > 0;
        }).join("\n\n");
    }
    var body = reflowBody(parts.body || (!parts.title ? normalized : ""));
    if (parts.title) return parts.title + (body ? "\n\n" + body : "");
    return body;
}


function isWftSafeInlineStyle(styleValue) {
    var value = String(styleValue || "");
    if (!value) return false;
    if (/expression\s*\(/i.test(value)) return false;
    if (/javascript\s*:/i.test(value)) return false;
    if (/url\s*\(/i.test(value)) return false;
    if (/behavior\s*:/i.test(value)) return false;
    if (/-moz-binding\s*:/i.test(value)) return false;
    return true;
}

function sanitizeWftHtmlFragment(html) {
    var value = String(html || "");
    if (!value) return "";
    if (typeof document === "undefined" || !document.createElement) {
        return escapeHtml(value);
    }

    var allowedTags = {
        "A": true, "B": true, "BR": true, "CODE": true, "DIV": true, "EM": true,
        "H1": true, "H2": true, "H3": true, "H4": true, "H5": true, "H6": true,
        "I": true, "LI": true, "OL": true, "P": true, "PRE": true, "SMALL": true,
        "SPAN": true, "STRONG": true, "TABLE": true, "TBODY": true, "TD": true,
        "TH": true, "THEAD": true, "TR": true, "U": true, "UL": true
    };
    var allowedAttrs = { "class": true, "title": true, "aria-label": true, "role": true, "colspan": true, "rowspan": true };
    // Parse imported HTML inertly before removing unsafe elements and attributes.
    var wrapper = document.createElement("template");
    wrapper.innerHTML = value;

    function cleanLinkOrStyleAttribute(child, attr, name, attrValue) {
        var safe = name === "href" ? /^(https?:|mailto:|#)/i.test(attrValue) : isWftSafeInlineStyle(attrValue);
        if (safe) child.setAttribute(name, attrValue);
        else child.removeAttribute(attr.name);
    }

    function cleanAttribute(child, attr) {
        var name = String(attr.name || "").toLowerCase();
        var attrValue = String(attr.value || "");
        if (name.indexOf("on") === 0) {
            child.removeAttribute(attr.name);
        } else if (name === "href" || name === "style") {
            cleanLinkOrStyleAttribute(child, attr, name, attrValue);
        } else if (!allowedAttrs[name] && name.indexOf("data-") !== 0) {
            child.removeAttribute(attr.name);
        }
    }

    function cleanNode(node) {
        var child = node.firstChild;
        while (child) {
            var next = child.nextSibling;
            if (child.nodeType === 1) {
                var tag = child.tagName;
                if (!allowedTags[tag]) {
                    var textNode = document.createTextNode(child.textContent || "");
                    node.replaceChild(textNode, child);
                    child = next;
                    continue;
                }
                var attrs = Array.prototype.slice.call(child.attributes || []);
                for (var i = 0; i < attrs.length; i++) {
                    cleanAttribute(child, attrs[i]);
                }
                cleanNode(child);
            } else if (child.nodeType === 8) {
                node.removeChild(child);
            }
            child = next;
        }
    }

    cleanNode(wrapper.content);
    return wrapper.innerHTML;
}


function setWftSanitizedInnerHtml(target, html, fallbackHtml) {
    var el = typeof target === "string" ? document.getElementById(target) : target;
    if (!el) return;
    var value = html;
    if ((value === null || value === undefined || value === "") && fallbackHtml !== undefined) {
        value = fallbackHtml;
    }
    el.innerHTML = sanitizeWftHtmlFragment(value || "");
}

function textToWftHtml(text) {
    return escapeHtml(text || "").replace(/\n\n/g, "<br><br>").replace(/\n/g, "<br>");
}

function stripInlineTextColorStyles(html) {
    var value = String(html || "");
    if (!value) return "";
    if (typeof document === "undefined" || !document.createElement) {
        return value.replace(/\sstyle=("|')[^"']*\bcolor\s*:[^"']*("|')/gi, "");
    }
    var wrapper = document.createElement("template");
    wrapper.innerHTML = value;
    var nodes = wrapper.content.querySelectorAll("[style]");
    for (var i = 0; i < nodes.length; i++) {
        var style = nodes[i].getAttribute("style") || "";
        var kept = style.split(";").map(function(part) {
            return part.trim();
        }).filter(function(part) {
            return part && !/^color\s*:/i.test(part);
        });
        if (kept.length) nodes[i].setAttribute("style", kept.join("; "));
        else nodes[i].removeAttribute("style");
    }
    return wrapper.innerHTML;
}

function reflowCorrectedHtmlForDisplay(html) {
    var value = sanitizeWftHtmlFragment(stripInlineTextColorStyles(html || "")).trim();
    if (!value) return "";
    var paragraphMarker = "WFT_PARAGRAPH_MARKER_6E4C2";
    value = value.replace(/(?:\s*<br\s*\/?>(?:\s|&nbsp;)*){2,}/gi, paragraphMarker);
    value = value.replace(/\s*<br\s*\/?>(?:\s|&nbsp;)*/gi, " ");
    value = value.replace(/[ \t\r\n]+/g, " ");
    value = value.replace(new RegExp("\\s*" + paragraphMarker + "\\s*", "g"), "<br><br>");
    return value.trim();
}

function getPortfolioCorrectedHtml(sessionData) {
    if (!sessionData) return '';
    if (sessionData.assessment?.version === 1 && sessionData.correctedMarkup) {
        return renderCorrectionMarkdown(sessionData.correctedMarkup);
    }
    if (sessionData.correctedMarkup) {
        return reflowCorrectedHtmlForDisplay(renderCorrectionMarkdown(reflowCorrectedWritingText(sessionData.correctedMarkup)));
    }
    if (sessionData.correctedPlainText) {
        return reflowCorrectedHtmlForDisplay(buildStoryHtmlWithTitle(reflowCorrectedWritingText(sessionData.correctedPlainText)));
    }
    return reflowCorrectedHtmlForDisplay(sessionData.correctedHtml || '');
}

function buildSessionFeedbackSummary(analysisData) {
    var detailed = analysisData && analysisData.detailed ? analysisData.detailed : {};
    var genreInfo = normalizeWritingGenreInfo((analysisData && analysisData.writingGenre) || detailed.writingGenre || currentWritingGenreInfo || {});
    return {
        strength: detailed.strength || '',
        nextTime: detailed.nextTime || '',
        growGoal: detailed.growGoal || '',
        closing: detailed.keepWriting || '',
        writingGenre: genreInfo
    };
}

function buildPortfolioDetailedFeedback(analysisData) {
    var detailed = analysisData && analysisData.detailed ? analysisData.detailed : {};
    var sourceCategories = detailed.categories || {};
    var categoryScores = analysisData && analysisData.categoryScores ? analysisData.categoryScores : {};
    var keys = getBasePortfolioCategoryKeys().slice();
    var genreInfo = normalizeWritingGenreInfo((analysisData && analysisData.writingGenre) || detailed.writingGenre || currentWritingGenreInfo || {});
    var output = {
        writingGenre: genreInfo,
        categories: {},
        growGoal: {
            strength: detailed.strength || '',
            strengthCategory: detailed.strengthCategory || '',
            growGoal: detailed.growGoal || '',
            nextTime: detailed.nextTime || '',
            closing: detailed.keepWriting || ''
        }
    };

    if (categoryScores && categoryScores["Neatness"] != null && keys.indexOf("Neatness") === -1) {
        keys.push("Neatness");
    }
    Object.keys(sourceCategories).forEach(function(key) {
        if (keys.indexOf(key) === -1) keys.push(key);
    });

    keys.forEach(function(key) {
        var source = sourceCategories[key] || {};
        var savedScore = getNumericAssessmentScore(source.score);
        if (savedScore == null) savedScore = getNumericAssessmentScore(categoryScores[key]);
        if (!sourceCategories[key] && savedScore == null) return;
        var displaySource = cloneWftJson(source);
        displaySource.score = savedScore;
        var feedback = null;
        try {
            if (typeof buildStudentFeedbackForCategory === 'function') {
                feedback = buildStudentFeedbackForCategory(key, displaySource);
            }
        } catch (e) {
            feedback = null;
        }
        output.categories[key] = {
            score: savedScore,
            teacherComment: feedback ? feedback.teacherComment : '',
            noticeRows: (feedback && feedback.noticeRows ? feedback.noticeRows.slice(0, 8) : (Array.isArray(source.noticeRows) ? source.noticeRows.slice(0, 8) : [])).map(function(row) {
                row = row || {};
                return { area: row.area || '', comment: row.comment || '' };
            }),
            growthTip: feedback ? feedback.growthTip : '',
            evidence: source.evidence || ''
        };
    });

    return output;
}

function retainWftStudentSessions(studentName, sessions, newSession) {
    // Reserve a place for committed writing even when reassessment keeps an older date.
    return normalizeWftStudentRecord(studentName, sessions).slice(0, 49).concat([newSession]);
}

function saveStudentSession(studentName, sessionData) {
    if (typeof wftReports !== 'undefined' && wftReports) throw Error('Use the verified pending report to save writing.');
    if (!studentName) return;
    if (pendingRosterChange(studentName)) throw studentIdentityConflict(studentName);
    try { if (typeof normalizeWftSessionForStorage === "function") normalizeWftSessionForStorage(sessionData); } catch (e) {}
    // WFT_LAMPORT_V1 — stamp every new/changed session with the device lamport clock
    // so merge logic can resolve conflicts deterministically across devices.
    if (WFT_LAMPORT_V1) {
        try {
            sessionData.lamportClock = (typeof incrementDeviceLamport === "function")
                ? incrementDeviceLamport()
                : ((typeof getDeviceLamport === "function" ? getDeviceLamport() : 0) + 1);
        } catch (eLam) {
            // Non-fatal — fall back to timestamp-only merge
        }
    }
    var portfolio = getPortfolioData();
    if (!Object.prototype.hasOwnProperty.call(portfolio, studentName)) portfolio[studentName] = { sessions: [] };
    portfolio[studentName].sessions = retainWftStudentSessions(studentName, portfolio[studentName].sessions, sessionData);
    savePortfolioData(portfolio);
    if (WFT_INDEXEDDB_CACHE_V1 && typeof WftStorage !== "undefined") {
        try {
            var sid = portfolio[studentName].studentId || (WFT_STUDENT_ID_MAP_V1 && typeof getOrCreateStudentId === "function" ? getOrCreateStudentId(studentName) : studentName);
            WftStorage.saveStudentPortfolio(sid, portfolio[studentName]);
        } catch (e) {}
    }
    if (document.getElementById('portfolioStudentSelect') && document.getElementById('portfolioStudentSelect').value === studentName) {
        try {
            renderStudentPortfolio();
        } catch (e) {
            wftDebugError('Portfolio saved, but portfolio rendering failed:', e);
        }
    }
}

function sameStoredStudent(name, before, after) {
    if (before === undefined) return false;
    return before === after || JSON.stringify(JSON.parse(before || '{}')[name]) ===
        JSON.stringify(JSON.parse(after || '{}')[name]);
}

function refreshChangedPortfolio() {
    var select = document.getElementById('portfolioStudentSelect');
    var view = renderStudentPortfolio.view;
    if (!select || !select.value || !view || wftWorkspaceLocked) return;
    try {
        if (view.studentId !== wftStudentId(select.value) || view.generation !== writingOwnerGeneration(select.value)) select.value = '';
        else if (sameStoredStudent(select.value, view.raw, wftLocal.getItem('wft_portfolio'))) return;
    } catch (error) { /* Render the storage recovery state instead of stale work. */ }
    var restoreFocus = document.getElementById('portfolioContent').contains(document.activeElement)
        || document.activeElement.id === 'exportSelectedStudentBtn';
    renderStudentPortfolio();
    if (restoreFocus) select.focus();
}

function reconcileSavedReport() {
    var report = typeof latestAnalysisData !== 'undefined' && latestAnalysisData;
    if (!report || !report.portfolioSessionId || report.portfolioSessionId !== lastSyncedPortfolioSessionSignature) return;
    try {
        var name = report.inputContext.studentName;
        var record = getLocalPortfolioSnapshot()[name];
        var present = record && record.sessions.some(function(entry) { return entry.id === report.portfolioSessionId; });
        // A cache clear is not a teacher deletion. Reconcile both directions
        // when a sync or another tab brings the exact session back.
        var removed = !present && isStudentSessionDeleted(report.portfolioSessionId, record && record.studentId,
            getDeletionsData(), null, null, name);
        var missing = !present && !removed;
        if (!!report.removedFromPortfolio === removed && !!report.cacheMissing === missing) return;
        report.removedFromPortfolio = removed;
        report.cacheMissing = missing;
        updateSyncPortfolioButtonState();
    } catch (e) { wftDebugWarn('Could not verify the displayed report.', e); }
}

function removeStudentSession(studentName, sessionId) {
    if (!studentName || !sessionId) return false;
    var portfolio = getPortfolioData();
    if (!portfolio[studentName] || !Array.isArray(portfolio[studentName].sessions)) return false;
    var sessions = portfolio[studentName].sessions;
    var index = findPortfolioSessionIndex(sessions, sessionId);
    if (index < 0) return false;
    var removedSession = sessions.splice(index, 1)[0];
    var deletions = getDeletionsData();
    recordSessionDeletion(studentName, getSessionKey(removedSession), deletions, removedSession);
    saveWftStudentChange({ portfolio: portfolio, deletions: deletions });
    if (typeof latestAnalysisData !== 'undefined' && latestAnalysisData && latestAnalysisData.portfolioSessionId === sessionId) {
        latestAnalysisData.removedFromPortfolio = true;
    }
    try {
        var select = document.getElementById('portfolioStudentSelect');
        if (select && select.value === studentName) renderStudentPortfolio();
    } catch (e) { wftDebugError('Portfolio entry removed, but portfolio rendering failed:', e); }
    return true;
}

function practiceEntryLabel(session) {
    var time = portfolioClockTime(session);
    var excerpt = Array.from(String(session.originalText || '').trim().replace(/\s+/g, ' '));
    return (isNaN(time) ? '' : new Date(time).toLocaleTimeString() + ' · ') +
        excerpt.slice(0, 72).join('') + (excerpt.length > 72 ? '…' : '');
}

async function deletePortfolioSession(studentName, sessionId) {
    if (!studentName || !sessionId) return;
    var record = getPortfolioData()[studentName];
    var at = record && findPortfolioSessionIndex(record.sessions, sessionId);
    var entry = record && record.sessions[at];
    var pending = typeof getPendingPortfolioSync === 'function' && getPendingPortfolioSync();
    var source = pending && pending.replaceSource;
    var pendingRaw = typeof PENDING_PORTFOLIO_SYNC_KEY !== 'undefined' && wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY);
    var linked = source && (source.sourceStudentName || source.studentName) === studentName &&
        String(source.sourceSessionId || source.sessionId) === String(sessionId);
    var description = entry && (entry.title || 'Untitled writing') + (entry.date ? ' (' + entry.date + ')' : '');
    if (entry && isPracticeNotebook(entry)) description += ' — ' + practiceEntryLabel(entry);
    var notice = document.getElementById('portfolioActionNotice');
    var position = notice && Array.from(document.querySelectorAll('#portfolioContent .btn-delete')).findIndex(function(button) {
        return button.dataset.session === String(sessionId);
    });
    var message = 'Remove ' + (description || 'this piece of writing') + ' from the portfolio for ' + studentName + '?';
    if (linked) message += ' A reassessment is waiting to replace this piece. If you remove it, review the reassessment in Writing Tool to keep it as a new entry or discard it.';
    if (!(await wftConfirm(message, {
        title: 'Delete Portfolio Entry',
        confirmText: 'Remove Entry',
        danger: true
    }))) return;
    try {
        if (typeof PENDING_PORTFOLIO_SYNC_KEY !== 'undefined' && pendingRaw !== wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY)) {
            alert('A pending report changed. Reload and review the portfolio before removing this piece.');
            return;
        }
        var latest = getPortfolioData()[studentName];
        if (entry && (!latest || JSON.stringify(latest.sessions[findPortfolioSessionIndex(latest.sessions, sessionId)]) !== JSON.stringify(entry))) {
            alert('This piece changed while you were reviewing it. Reopen the portfolio and check the entry.');
            return;
        }
        if (!removeStudentSession(studentName, sessionId)) {
            alert('This portfolio entry could not be found. Please refresh the portfolio before trying again.');
        } else {
            if (typeof updateSyncPortfolioButtonState === 'function') updateSyncPortfolioButtonState();
            if (notice) {
                var remaining = document.querySelectorAll('#portfolioContent .portfolio-session-summary');
                var next = remaining[Math.min(position, remaining.length - 1)];
                (next || document.getElementById('portfolioStudentSelect')).focus();
                notice.textContent = 'Removed from ' + studentName + '’s portfolio. ' + description;
            }
        }
    } catch (e) {
        wftDebugError('Portfolio entry removal failed:', e);
        alert(e.wftStudentChangeRecovery ? e.message : 'The writing could not be removed. Please try again.');
    }
}

/*
 * Toggle the visibility of the roster management section on the Teacher Admin page.  When the
 * roster is hidden, the button text will prompt the user to show it.  When the roster is
 * visible, the button text switches to allow hiding it again.  This helps keep the student
 * progress and portfolio section in view without requiring excessive scrolling.
 */
function toggleRosterVisibility() {
    try {
        var roster = document.getElementById('rosterSection');
        var btn = document.getElementById('toggleRosterBtn');
        if (!roster || !btn) return;
        // Determine current state based on computed style or inline display property
        var isHidden = roster.style.display === 'none' || window.getComputedStyle(roster).display === 'none';
        if (isHidden) {
            roster.style.display = '';
            btn.textContent = '🎓 Hide Class Roster';
        } else {
            roster.style.display = 'none';
            btn.textContent = '🎓 Show Class Roster';
        }
        btn.setAttribute('aria-expanded', String(isHidden));
    } catch (e) {
        wftDebugError('toggleRosterVisibility error', e);
    }
}

function syncAllToDrive(callback) {
    if (!driveAccessToken || wftSyncState.portfolioNeedsApproval || !canSyncSavedPortfolio()) {
        if (callback) callback(false);
        return;
    }

    function failPortfolioSync(e) {
        wftDebugWarn('Portfolio sync failed; saved bytes were preserved:', e);
        setDriveSyncStatus('error', 'Portfolio sync failed — download Emergency Backup and retry');
        if (callback) callback(false);
    }
    try { getLocalPortfolioSnapshot(); }
    catch (e) { failPortfolioSync(e); return; }

    // ── WFT Sync V2: use immediate flush ──
    if (WFT_SYNC_ENGINE_V2) {
        markWftSettingsDirty("sync-all");
        markWftDeletionsDirty("sync-all");
        markWftPortfolioDirty("sync-all");
        syncPendingPortfolioMedia(function(mediaError) {
            if (mediaError) { failPortfolioSync(mediaError); return; }
            try {
                savePortfolioLocalOnly(getLocalPortfolioSnapshot(), 'sync-all');
            } catch (e) { failPortfolioSync(e); return; }
            flushWftCloudSyncNow("sync-all").then(function(result) {
                if (callback) callback(!!result);
            }).catch(function(e) {
                wftDebugError("syncAllToDrive flush failed:", normalizeWftAsyncErrorForLog(e));
                setDriveSyncStatus("error", "Drive sync failed - please retry");
                if (callback) callback(false);
            });
        });
        return;
    }

    try {
        saveSettingsToDrive();
        savePortfolioData(getLocalPortfolioSnapshot());
        syncPendingPortfolioMedia(function(mediaError) {
            if (mediaError) { failPortfolioSync(mediaError); return; }
            try {
                savePortfolioData(getLocalPortfolioSnapshot());
                if (callback) callback(true);
            } catch (e) { failPortfolioSync(e); }
        });
    } catch (e) { failPortfolioSync(e); }
}

// ── WFT Sync Engine V2 image idempotency ──
function ensureWftImageId(image, sessionId, index) {
    if (!image) return image;
    if (image.imageId) return image;

    image.imageId = [
        "img",
        sessionId || "session",
        image.name || image.filename || "image",
        image.size || "",
        index || 0
    ].join("_").replace(/[^a-zA-Z0-9_-]/g, "_");

    return image;
}

function uploadSessionImagesToDrive(studentName, sessionData, callback, skipPortfolioSave, pendingOwner) {
    if (!driveAccessToken || !studentName || !sessionData || !sessionData.images || !sessionData.images.length) {
        if (callback) callback();
        return;
    }

    var uploadToken = driveAccessToken;
    var pendingOwnerSignature = pendingOwner ? getPendingPortfolioOwnerSignature(pendingOwner) : '';
    var sourceImages = sessionData.images.slice();
    var expectedImages = cloneWftJson(sessionData.images);
    // ── WFT Sync V2 image idempotency ──
    var sessionId = sessionData.id || sessionData.createdAt || "";
    var i;
    for (i = 0; i < sessionData.images.length; i += 1) {
        var img = sessionData.images[i];
        if (img) {
            ensureWftImageId(img, sessionId, i);
            img.pendingDriveUpload = !img.driveFileId;
        }
    }

    var remaining = sessionData.images.filter(function(image) {
        return image && image.pendingDriveUpload && image.dataUrl &&
            !(WFT_IMAGE_IDEMPOTENCY_V2 && image.driveFileId);
    });
    if (!remaining.length) {
        if (callback) callback();
        return;
    }
    var index = 0;
    function findCurrentImage(portfolio, image) {
        var sessions = portfolio[studentName] ? portfolio[studentName].sessions : [];
        var session = sessions.filter(function(entry) { return getSessionKey(entry) === getSessionKey(sessionData); })[0];
        if (!session) return null;
        var imageIndex = sessionData.images.indexOf(image);
        var current = image.imageId ? session.images.filter(function(entry) { return entry && entry.imageId === image.imageId; })[0] : null;
        current = current || session.images[imageIndex];
        if (!current) return null;
        var expected = cloneWftJson(expectedImages[imageIndex]);
        var actual = cloneWftJson(current);
        // An unrelated save may trim these same bytes for storage while the upload is held.
        if (!actual.dataUrl && actual.dataUrlRemovedForStorage) {
            delete actual.dataUrl;
            delete actual.originalDataUrl;
            delete actual.dataUrlRemovedForStorage;
            delete expected.dataUrl;
            delete expected.originalDataUrl;
            delete expected.dataUrlRemovedForStorage;
        }
        return stableStringify(actual) === stableStringify(expected) ? current : null;
    }
    function nextUpload() {
        if (driveAccessToken !== uploadToken || sessionData.images.length !== sourceImages.length || sourceImages.some(function(image, index) { return sessionData.images[index] !== image; })) {
            if (callback) callback(new Error('Photo or Drive access changed during upload. Please retry.'));
            return;
        }
        if (!skipPortfolioSave) {
            try {
                if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
                getLocalPortfolioSnapshot();
            }
            catch (e) { if (callback) callback(e); return; }
        }
        if (index >= remaining.length) {
            if (callback) callback();
            return;
        }
        var image = remaining[index++];
        var expectedSource = stableStringify(image);
        var uploadImage = cloneWftJson(image);
        if (!skipPortfolioSave && !findCurrentImage(getLocalPortfolioSnapshot(), image)) { nextUpload(); return; }
        // ── PATCH 3: Image compression before Drive upload ──
        try {
            if (WFT_IMAGE_COMPRESSION_V1) {
                compressPortfolioImageForDrive(uploadImage, function(compressErr, compressedBlob) {
                    try { doUploadImage(compressedBlob || dataUrlToBlob(uploadImage.dataUrl)); }
                    catch (e) { if (callback) callback(e); }
                });
            } else {
                doUploadImage(dataUrlToBlob(uploadImage.dataUrl));
            }
        } catch (e) { if (callback) callback(e); }

        function doUploadImage(blob) {
            function validateCurrentUpload() {
                checkPortfolioAccount(wftLocal.getItem('wft_portfolio_upload'));
                if (driveAccessToken !== uploadToken || sessionData.images.length !== sourceImages.length ||
                    sourceImages.some(function(entry, index) { return sessionData.images[index] !== entry; }) || stableStringify(image) !== expectedSource) {
                    throw new Error('Photo or Drive access changed before upload. Please retry.');
                }
                if (pendingOwner && (getPendingPortfolioSync() !== pendingOwner || getPendingPortfolioOwnerSignature(pendingOwner) !== pendingOwnerSignature)) {
                    throw new Error('Pending writing changed before photo upload. Please sync the current writing.');
                }
                if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
                var portfolio = getLocalPortfolioSnapshot();
                if (!skipPortfolioSave && !findCurrentImage(portfolio, image)) throw new Error('Saved photo changed or was deleted before upload. Please retry.');
            }
            validateCurrentUpload();
            var uploadMimeType = blob && blob.type ? blob.type : (image.mimeType || 'application/octet-stream');
            var extension = uploadMimeType.indexOf('png') !== -1 ? '.png' : '.jpg';
            var filename = sanitizeDriveName(studentName) + '__' + sanitizeDriveName(sessionData.date || 'session') + '__' + sanitizeDriveName(image.name || ('image' + index)) + extension;
            uploadBlobToDrive(filename, blob, uploadMimeType, function(result, uploadError) {
                if (uploadError) { if (callback) callback(uploadError); return; }
                if (driveAccessToken !== uploadToken || sessionData.images.indexOf(image) < 0 || stableStringify(image) !== expectedSource) {
                    if (callback) callback(new Error('Photo or Drive access changed during upload. Please retry.'));
                    return;
                }
                if (!result || !result.id) { if (callback) callback(new Error('Photo upload failed. Please retry.')); return; }
                try {
                    var portfolio = !skipPortfolioSave ? getLocalPortfolioSnapshot() : null;
                    var current = portfolio ? findCurrentImage(portfolio, image) : image;
                    if (current) {
                        current.imageId = image.imageId;
                        current.driveFileId = result.id;
                        current.driveName = result.name || filename;
                        current.driveUploadedAt = new Date().toISOString();
                        current.pendingDriveUpload = false;
                        current.dataUrl = '';
                        current.dataUrlRemovedForStorage = true;
                        delete current.originalDataUrl;
                        delete current.extractedText;
                        if (portfolio) {
                            savePortfolioLocalOnly(portfolio, 'media-upload');
                            syncSavedPortfolioData(portfolio);
                        }
                    }
                } catch (e) { if (callback) callback(e); return; }
                nextUpload();
            }, validateCurrentUpload);
        }
    }
    nextUpload();
}

function syncPendingPortfolioMedia(callback) {
    callback = callback || function(error) {
        if (error) {
            wftDebugWarn('Portfolio photo sync failed:', error);
            setDriveSyncStatus('error', 'Photo sync failed - please retry');
        }
    };
    if (!driveAccessToken) {
        if (callback) callback();
        return;
    }
    var portfolio;
    try {
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        portfolio = getLocalPortfolioSnapshot();
    }
    catch (e) { if (callback) callback(e); return; }
    var studentNames = Object.keys(portfolio);
    var i = 0;
    function nextStudent() {
        if (i >= studentNames.length) {
            try { getLocalPortfolioSnapshot(); }
            catch (e) { if (callback) callback(e); return; }
            if (callback) callback();
            return;
        }
        var studentName = studentNames[i++];
        var sessions = portfolio[studentName] && portfolio[studentName].sessions ? portfolio[studentName].sessions : [];
        var j = 0;
        function nextSession(error) {
            if (error) { if (callback) callback(error); return; }
            if (j >= sessions.length) {
                nextStudent();
                return;
            }
            var session = sessions[j++];
            uploadSessionImagesToDrive(studentName, session, nextSession);
        }
        nextSession();
    }
    nextStudent();
}

function refreshPortfolioDropdown(directory) {
    var sel = document.getElementById('portfolioStudentSelect');
    if (!sel) return;
    var prev = sel.value;
    sel.innerHTML = '<option value="">-- Select a student to view progress --</option>';
    var portfolio = getPortfolioData();
    // Keep saved work reachable even if an older tab lost the roster entry.
    if (directory === undefined) directory = rosterRenderDirectory();
    var history = getDeletionsData();
    var available = students.concat(Object.keys(portfolio).filter(function(name) {
        return !students.includes(name) && portfolio[name] && Array.isArray(portfolio[name].sessions) && portfolio[name].sessions.length > 0;
    })).filter(function(name) {
        return !pendingRosterChange(name, directory?.get(name)?.id || '', history);
    });
    available.forEach(function(name) {
        var opt = document.createElement('option');
        opt.value = name;
        opt.textContent = students.includes(name) ? name : name + ' (saved work only)';
        sel.appendChild(opt);
    });
    if (prev && available.includes(prev)) {
        sel.value = prev;
    }
    updateExportSelectedStudentButton();
}

function updateExportSelectedStudentButton() {
    var btn = document.getElementById('exportSelectedStudentBtn');
    var sel = document.getElementById('portfolioStudentSelect');
    if (!btn || !sel) return;
    var view = renderStudentPortfolio.view;
    btn.disabled = !!exportSelectedStudentPortfolio.busy || !(sel.value && view && view.name === sel.value && view.hasSessions);
    var owner = document.getElementById('portfolioExportOwner');
    if (owner) {
        owner.hidden = !sel.value || !view || view.name !== sel.value;
        owner.textContent = owner.hidden ? '' : 'Export for ' + sel.value;
    }
    var hint = document.getElementById('portfolioExportHint');
    if (hint) hint.textContent = !sel.value ? 'Select a student with saved writing to export.'
        : !view || view.name !== sel.value ? 'Reopen the portfolio to verify the saved writing.'
        : view.hasSessions == null ? 'Checking saved writing…'
        : view.hasSessions ? 'Download a ZIP of this student’s saved writing.'
        : 'Save a piece of writing for this student to enable export.';
}

function openStudentPortfolio(name) {
    if (!name) return;
    if (typeof wftSwitchWritingOwner === 'function' && !wftSwitchWritingOwner(name)) return;
    if (selectedStudent !== name) closeCropModal();
    selectedStudent = name;
    try { wftLocal.setItem("wft_selectedStudent", selectedStudent); } catch (e) { }
    var studentSelect = document.getElementById('studentSelect');
    if (studentSelect) studentSelect.value = name;
    // The tab refreshes and renders immediately; select the target before switching.
    var sel = document.getElementById('portfolioStudentSelect');
    if (sel) {
        refreshPortfolioDropdown();
        sel.value = name;
    }
    switchTab('portfolio');
    if (!sel) return;
    var section = document.getElementById('portfolioSection');
    if (section && section.scrollIntoView) {
        if (!window.matchMedia('(max-width: 900px)').matches) { section.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    }
}

function getBasePortfolioCategoryKeys() {
    return [
        "Ideas & Details",
        "Grammar",
        "Word Choice",
        "Organization",
        "Flow",
        "Spelling & Punctuation"
    ];
}

function getSessionCategoryKeys(session) {
    var keys = getBasePortfolioCategoryKeys();
    var scores = reportCategories(session) || {};
    if (scores["Neatness"] != null || (session && (session.neatnessAssessed || session.assessScriptQuality))) {
        if (keys.indexOf("Neatness") === -1) keys.push("Neatness");
    }
    Object.keys(scores).forEach(function(key) {
        if (keys.indexOf(key) === -1) keys.push(key);
    });
    return keys;
}

function getPortfolioCategoryKeys(sessions) {
    var keys = getBasePortfolioCategoryKeys();
    (sessions || []).forEach(function(session) {
        getSessionCategoryKeys(session).forEach(function(key) {
            if (keys.indexOf(key) === -1) keys.push(key);
        });
    });
    return keys;
}

function getCategoryAverageMap(sessions) {
    var averages = {};
    var keys = getPortfolioCategoryKeys(sessions);
    for (var c = 0; c < keys.length; c++) {
        var key = keys[c];
        var values = sessions.map(function(session) {
            return getNumericAssessmentScore(reportCategories(session)?.[key]);
        }).filter(function(value) { return value != null; });
        averages[key] = values.length ? (values.reduce(function(a, b) { return a + b; }, 0) / values.length) : null;
    }
    return averages;
}


function hydratePortfolioDriveImages(root) {
    if (!root || !driveAccessToken) return;
    try { assertWftWorkspaceAccount(); } catch (error) { return; }
    var imgs = root.querySelectorAll ? root.querySelectorAll('img[data-drive-file-id]') : [];
    for (var i = 0; i < imgs.length; i += 1) {
        (function(img) {
            var fileId = img.getAttribute('data-drive-file-id');
            if (!fileId) return;
            img.alt = img.getAttribute('alt') || 'Student work image';
            fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?alt=media', {
                headers: { Authorization: 'Bearer ' + driveAccessToken }
            }).then(function(r) {
                if (!r.ok) throw new Error('Drive image fetch failed: ' + r.status);
                return r.blob();
            }).then(function(blob) {
                var url = URL.createObjectURL(blob);
                img.src = url;
                img.removeAttribute('data-drive-file-id');
                img.setAttribute('data-drive-loaded', 'true');
                var status = img.parentNode ? img.parentNode.nextElementSibling : null;
                if (status) status.textContent = 'Loaded from Drive';
            }).catch(function(e) {
                wftDebugWarn('Could not load portfolio image from Drive:', e);
                var status = img.parentNode ? img.parentNode.nextElementSibling : null;
                if (status) status.textContent = 'Image stored in Drive, but preview could not load.';
            });
        })(imgs[i]);
    }
}

function escapeHtmlAttr(value) {
    return escapeHtml(value).replace(/'/g, "&#39;");
}

function isSafeWftImageDataUrl(value) {
    var src = String(value || "").trim();
    if (!src) { return false; }
    var compactSrc = src.replace(/\s+/g, "");
    if (!/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(compactSrc)) { return false; }
    return /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(compactSrc);
}

function sanitizeWftDriveFileId(value) {
    var id = String(value || "").trim();
    return /^[A-Za-z0-9_-]+$/.test(id) ? id : "";
}

function renderPortfolioSessionImageHtml(image) {
    image = image || {};
    var name = escapeHtmlAttr(image.name || 'Student work image');
    if (image.dataUrl && isSafeWftImageDataUrl(image.dataUrl)) {
        return '<button type="button" class="wft-image-preview-button" aria-label="Enlarge ' + name + '" onclick="openImageLightbox(this.firstElementChild)"><img src="' + escapeHtmlAttr(image.dataUrl) + '" alt="' + name + '" data-caption="' + name + '"></button>';
    }
    if (image.driveFileId) {
        var safeDriveFileId = sanitizeWftDriveFileId(image.driveFileId);
        if (safeDriveFileId) {
            return '<button type="button" class="wft-image-preview-button" aria-label="Enlarge ' + name + '" onclick="openImageLightbox(this.firstElementChild)"><img data-drive-file-id="' + escapeHtmlAttr(safeDriveFileId) + '" alt="' + name + '" data-caption="' + name + '"></button><div class="thumb-caption drive-image-status">Loading from Drive...</div>';
        }
    }
    return '<div class="thumb-caption">Image not available offline.</div>';
}


function getPortfolioDetailedFeedbackForSession(session) {
    if (!session) return null;
    if (session.detailedFeedback && session.detailedFeedback.categories) return session.detailedFeedback;
    return null;
}

function getPortfolioFeedbackCategoryOrder(detailedFeedback, session) {
    var keys = getSessionCategoryKeys(session || {});
    var categories = detailedFeedback && detailedFeedback.categories ? detailedFeedback.categories : {};
    Object.keys(categories).forEach(function(key) {
        if (keys.indexOf(key) === -1) keys.push(key);
    });
    return keys;
}

function renderPortfolioFeedbackRows(rows) {
    rows = (Array.isArray(rows) ? rows : []).filter(function(row) { return row && (row.area || row.comment); });
    if (!rows.length) return '';
    var html = '<table class="portfolio-feedback-table"><thead><tr><th>Area</th><th>Comment</th></tr></thead><tbody>';
    for (var i = 0; i < rows.length; i++) {
        html += '<tr><td>' + escapeHtml(rows[i].area || '') + '</td><td>' + renderMarkdownBold(rows[i].comment || '') + '</td></tr>';
    }
    html += '</tbody></table>';
    return html;
}

function renderPortfolioFeedbackCategoryBlock(key, item, isOpen) {
    item = item || {};
    var scoreText = getNumericAssessmentScore(item.score) != null ? String(item.score) + '/10' : 'Not scored';
    var sections = [];
    if (item.teacherComment) sections.push('<div class="portfolio-feedback-section"><span class="portfolio-feedback-label">Teacher Comment</span><div class="portfolio-feedback-text">' + renderMarkdownBold(item.teacherComment) + '</div></div>');
    if (item.evidence) sections.push('<div class="portfolio-feedback-section"><span class="portfolio-feedback-label">Evidence</span><div class="portfolio-feedback-text">' + renderMarkdownBold(item.evidence) + '</div></div>');
    var rows = renderPortfolioFeedbackRows(item.noticeRows || []);
    if (rows) sections.push('<div class="portfolio-feedback-section"><span class="portfolio-feedback-label">What I noticed</span>' + rows + '</div>');
    if (item.growthTip) sections.push('<div class="portfolio-feedback-section"><span class="portfolio-feedback-label">Growth Tip</span><div class="portfolio-feedback-text">' + renderMarkdownBold(item.growthTip) + '</div></div>');
    return ''
        + '<details class="portfolio-feedback-category"' + (isOpen ? ' open' : '') + '>'
        + '<summary>' + escapeHtml(key) + ' - ' + escapeHtml(scoreText) + '</summary>'
        + '<div class="portfolio-feedback-category-body">'
        + sections.join('')
        + '</div>'
        + '</details>';
}

function renderPortfolioGrowGoalBlock(detailedFeedback, fallbackSummary) {
    var goal = detailedFeedback && detailedFeedback.growGoal ? detailedFeedback.growGoal : {};
    fallbackSummary = fallbackSummary || {};
    var strength = goal.strength || fallbackSummary.strength || '';
    var growGoal = goal.growGoal || fallbackSummary.growGoal || '';
    var nextTime = goal.nextTime || fallbackSummary.nextTime || '';
    var closing = goal.closing || fallbackSummary.closing || '';
    var parts = [];
    if (strength) parts.push('<div class="portfolio-feedback-section"><span class="portfolio-feedback-label">Writing Strength</span><div class="portfolio-feedback-text">' + renderMarkdownBold(strength) + '</div></div>');
    if (growGoal) parts.push('<div class="portfolio-feedback-section"><span class="portfolio-feedback-label">Grow Goal</span><div class="portfolio-feedback-text">' + renderMarkdownBold(growGoal) + '</div></div>');
    if (nextTime) parts.push('<div class="portfolio-feedback-section"><span class="portfolio-feedback-label">Try This Next Time</span><div class="portfolio-feedback-text">' + renderMarkdownBold(nextTime) + '</div></div>');
    if (closing) parts.push('<div class="portfolio-feedback-section"><span class="portfolio-feedback-label">Keep Writing</span><div class="portfolio-feedback-text">' + renderMarkdownBold(closing) + '</div></div>');
    if (!parts.length) return '';
    return '<div class="portfolio-feedback-goal"><h3 class="portfolio-feedback-title" style="font-size:1rem;margin-bottom:10px;">Grow Goal Selection</h3>' + parts.join('') + '</div>';
}

function buildPortfolioFeedbackModalShell(title, subtitle, bodyHtml) {
    return ''
        + '<div class="portfolio-feedback-modal" role="dialog" aria-modal="true" aria-label="Detailed writing feedback">'
        + '<div class="portfolio-feedback-header">'
        + '<div><h2 class="portfolio-feedback-title">' + escapeHtml(title || 'Detailed Writing Feedback') + '</h2><div class="portfolio-feedback-subtitle">' + escapeHtml(subtitle || '') + '</div></div>'
        + '<button type="button" class="portfolio-feedback-close" aria-label="Close detailed feedback" onclick="closePortfolioFeedbackModal()">&times;</button>'
        + '</div>'
        + '<div class="portfolio-feedback-body">' + bodyHtml + '</div>'
        + '</div>';
}

function showPortfolioFeedbackModal(html) {
    if (closePortfolioFeedbackModal() === false) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'portfolioFeedbackModalBackdrop';
    backdrop.className = 'portfolio-feedback-modal-backdrop';
    backdrop.innerHTML = html;
    document.body.appendChild(backdrop);
    var dialog = backdrop.querySelector('[role="dialog"]');
    wftOpenDialog(dialog, backdrop.querySelector('.portfolio-feedback-close'), closePortfolioFeedbackModal);
}

function closePortfolioFeedbackModal() {
    var existing = document.getElementById('portfolioFeedbackModalBackdrop');
    if (existing && wftCloseDialog(existing.querySelector('[role="dialog"]')) === false) return false;
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    return true;
}


document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') closePortfolioFeedbackModal();
});

function openPortfolioDetailedFeedback(studentName, sessionId) {
    var session = findPortfolioSession(studentName, sessionId);
    var detailedFeedback = getPortfolioDetailedFeedbackForSession(session);
    var title = 'Detailed Writing Feedback';
    var overall = getNumericAssessmentScore(reportOverall(session));
    var subtitle = (session && session.title ? session.title : 'Saved writing') + ' - ' + (overall != null ? overall + '%' : 'Not scored');
    var bodyHtml = '';
    if (!detailedFeedback) {
        bodyHtml = '<div class="portfolio-feedback-empty">Detailed feedback was not saved for this older portfolio entry.</div>';
        showPortfolioFeedbackModal(buildPortfolioFeedbackModalShell(title, subtitle, bodyHtml));
        return;
    }
    var keys = getPortfolioFeedbackCategoryOrder(detailedFeedback, session);
    var rendered = 0;
    for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        var item = detailedFeedback.categories && detailedFeedback.categories[key];
        if (!item) continue;
        bodyHtml += renderPortfolioFeedbackCategoryBlock(key, item, rendered === 0);
        rendered += 1;
    }
    if (!rendered) bodyHtml += '<div class="portfolio-feedback-empty">No detailed category feedback was saved for this portfolio entry.</div>';
    bodyHtml += renderPortfolioGrowGoalBlock(detailedFeedback, session ? session.feedbackSummary : null);
    showPortfolioFeedbackModal(buildPortfolioFeedbackModalShell(title, subtitle, bodyHtml));
}

function openPortfolioCategoryFeedback(studentName, sessionId, categoryName) {
    var session = findPortfolioSession(studentName, sessionId);
    var detailedFeedback = getPortfolioDetailedFeedbackForSession(session);
    var title = categoryName || 'Category Feedback';
    var overall = getNumericAssessmentScore(reportOverall(session));
    var subtitle = (session && session.title ? session.title : 'Saved writing') + ' - ' + (overall != null ? overall + '%' : 'Not scored');
    var bodyHtml = '';
    if (!detailedFeedback || !detailedFeedback.categories || !detailedFeedback.categories[categoryName]) {
        bodyHtml = '<div class="portfolio-feedback-empty">Detailed feedback was not saved for this category.</div>';
    } else {
        bodyHtml = renderPortfolioFeedbackCategoryBlock(categoryName, detailedFeedback.categories[categoryName], true);
    }
    bodyHtml += '<div class="session-feedback-actions" style="margin-top:12px;"><button type="button" class="btn-view-detailed-feedback" data-student="' + escapeHtml(studentName) + '" data-session="' + escapeHtml(sessionId) + '" onclick="openPortfolioDetailedFeedback(this.dataset.student, this.dataset.session)">View Detailed Feedback</button></div>';
    showPortfolioFeedbackModal(buildPortfolioFeedbackModalShell(title, subtitle, bodyHtml));
}

var wftPortfolioChartInstances = {};

function destroyWftPortfolioCharts() {
    var keys = Object.keys(wftPortfolioChartInstances || {});
    for (var i = 0; i < keys.length; i++) {
        var chart = wftPortfolioChartInstances[keys[i]];
        if (chart && typeof chart.destroy === "function") {
            try { chart.destroy(); } catch (e) { }
        }
        delete wftPortfolioChartInstances[keys[i]];
    }
}

function showWftChartUnavailableMessage(canvasId) {
    var canvas = document.getElementById(canvasId);
    var row = canvas && canvas.closest('.portfolio-charts-row');
    if (!row) return;
    destroyWftPortfolioCharts();
    var hint = row.parentNode.querySelector('.portfolio-chart-table-hint');
    var table = row.parentNode.querySelector('.portfolio-chart-data');
    if (table) table.id = 'portfolioHistory';
    if (hint) hint.remove();
    row.className = 'chart-fallback';
    row.innerHTML = '<span role="status">Charts unavailable.</span>'
        + (table ? '<a href="#portfolioHistory">View score history</a>' : '')
        + '<button type="button" class="secondary-btn">Retry charts</button>';
    row.querySelector('button').addEventListener('click', function() {
        renderStudentPortfolio();
        var history = document.querySelector('.portfolio-chart-data');
        if (history) history.focus();
    });
}

function renderWftPortfolioScoreStatHtml(label, score, trendHtml, unknown) {
    return '<div class="portfolio-stat-card"><div class="stat-label">' + label + '</div><div class="stat-value">' + (unknown ? 'Unknown' : formatStudentPortfolioScore(score)) + '</div>' + trendHtml + '</div>';
}

function formatWftTrend(trend) {
    if (trend == null) return '';
    if (trend === 0) return 'No change from previous writing';
    var change = Number(Math.abs(trend).toFixed(2));
    var amount = change === 0 ? 'less than 0.01 percentage point' : change + (change === 1 ? ' percentage point' : ' percentage points');
    return (trend > 0 ? 'Up ' : 'Down ') + amount + ' from previous writing';
}

function renderWftPortfolioStatsHtml(history, portfolioCategoryKeys) {
    function renderTrendHtml() {
        if (history.latestUnknown || history.previousUnknown) return '<div class="stat-trend">Writing order uncertain</div>';
        var trend = history.trend;
        if (trend == null) return '';
        var direction = trend > 0 ? 'up' : trend < 0 ? 'down' : 'flat';
        return '<div class="stat-trend trend-' + direction + '">' + formatWftTrend(trend) + '</div>';
    }

    var sessions = history.sessions;
    var categoryAverages = getCategoryAverageMap(sessions);
    var weakestCategory = null;
    var strongestCategory = null;
    portfolioCategoryKeys.forEach(function(key) {
        if (categoryAverages[key] == null) return;
        if (strongestCategory == null || categoryAverages[key] > categoryAverages[strongestCategory]) strongestCategory = key;
        if (weakestCategory == null || categoryAverages[key] < categoryAverages[weakestCategory]) weakestCategory = key;
    });
    var trendHtml = renderTrendHtml();
    return '<div class="portfolio-stats-grid">'
        + renderWftPortfolioScoreStatHtml('Latest Score', history.latest, trendHtml, history.latestUnknown)
        + renderWftPortfolioScoreStatHtml('Average Score', history.average, '')
        + renderWftPortfolioScoreStatHtml('Best Score', history.best, '')
        + '<div class="portfolio-stat-card"><div class="stat-label">Submissions</div><div class="stat-value">' + sessions.length + '</div></div>'
        + '<div class="portfolio-stat-card"><div class="stat-label">Strongest Area</div><div class="stat-value" style="font-size:0.85rem;">' + escapeHtml(strongestCategory || '-') + '</div></div>'
        + '<div class="portfolio-stat-card"><div class="stat-label">Focus Area</div><div class="stat-value" style="font-size:0.85rem;">' + escapeHtml(weakestCategory || '-') + '</div></div>'
        + '</div>';
}

function renderWftPortfolioSessionHeaderHtml(sess, scoreColor) {
    var overall = getNumericAssessmentScore(reportOverall(sess));
    return '<span class="session-card-header">'
    + '<span class="session-card-title-wrap"><span class="session-date">' + escapeHtml(getSessionDate(sess) || 'Unknown date') + '</span><span class="session-title">' + escapeHtml(sess.title || 'Untitled') + '</span></span>'
    + '<span class="session-score" style="color:' + scoreColor + ';border-color:' + scoreColor + '33;">' + (overall != null ? escapeHtml(overall + '%') : sess.sampleStatus?.label === 'Partial feedback' ? 'Partial feedback' : 'Not scored') + '</span>'
    + '</span>';
}

function renderWftPortfolioSessionMetaHtml(sess) {
    return '<div class="session-meta">Grade level: ' + escapeHtml(sess.gradeLabel || ('Grade ' + (sess.gradeLevel || 5))) + ' - ' + escapeHtml((sess.sourceType || 'typed').replace('+', ' + ')) + ' submission' + (Number.isFinite(portfolioClockTime(sess)) ? ' - ' + escapeHtml(new Date(portfolioClockTime(sess)).toLocaleTimeString()) : '') + ' - Writing type: ' + escapeHtml(getWritingGenreInfoFromSession(sess).mainGenre) + '</div>';
}

function renderWftPortfolioTeacherNotesHtml(feedback) {
    var notes = [feedback.strength ? ('Strength: ' + feedback.strength) : '', feedback.nextTime ? ('Next step: ' + feedback.nextTime) : '', feedback.growGoal ? ('Goal: ' + feedback.growGoal) : '', feedback.closing ? ('Encouragement: ' + feedback.closing) : ''];
    return renderSimpleMarkdown(cleanFeedbackDisplay(notes.filter(Boolean).join('\n\n')));
}

function renderWftPortfolioSessionActionsHtml(name, sess, si) {
    return '<div class="session-card-actions">'
    + '<button type="button" class="btn-reprint" data-student="' + escapeHtml(name) + '" data-session="' + escapeHtml(sess.id || sess.createdAt || String(si)) + '" onclick="printPortfolioNotebookSummary(this.dataset.student, this.dataset.session)">Re-print Notebook Summary</button>'
    + '<button type="button" class="btn-reassess" data-student="' + escapeHtml(name) + '" data-session="' + escapeHtml(sess.id || sess.createdAt || String(si)) + '" onclick="reassessPortfolioSession(this.dataset.student, this.dataset.session)">Reassess Writing</button>'
    + '</div>';
}

function practicePortfolioNote() {
    return 'Practice only. Spelling and grammar were not checked.';
}

function renderPracticePortfolioContent(session) {
    var text = session.originalText || '';
    return '<div class="session-practice"><h5>Original Writing</h5><pre>' + escapeHtml(text) + '</pre>'
        + '<p>' + practicePortfolioNote() + '</p></div>';
}

function renderWftPortfolioSessionCardHtml(name, sess, si) {
    var scoreColor = scoreBadgeColor(getNumericAssessmentScore(reportOverall(sess)));
    var chipsHtml = '';
    var sessionId = sess.id || sess.createdAt || String(si);
    var practice = isPracticeNotebook(sess);
    if (!practice) getSessionCategoryKeys(sess).forEach(function(key) {
        var value = getNumericAssessmentScore(reportCategories(sess)?.[key]);
        if (value == null) value = '-';
        var chipClass = getRubricScoreColorClass(value);
        chipsHtml += '<button type="button" class="session-chip session-chip-btn ' + chipClass + '" data-student="' + escapeHtml(name) + '" data-session="' + escapeHtml(sessionId) + '" data-category="' + escapeHtml(key) + '" onclick="openPortfolioCategoryFeedback(this.dataset.student, this.dataset.session, this.dataset.category)"><strong>' + escapeHtml(key) + ':</strong> ' + escapeHtml(String(value)) + (value !== '-' ? '/10' : '') + '</button>';
    });
    var detailedFeedbackButtonHtml = '<div class="session-feedback-actions"><button type="button" class="btn-view-detailed-feedback" data-student="' + escapeHtml(name) + '" data-session="' + escapeHtml(sessionId) + '" onclick="openPortfolioDetailedFeedback(this.dataset.student, this.dataset.session)">View Detailed Feedback</button></div>';
    var feedback = sess.feedbackSummary || {};
    var detailedGoal = sess.detailedFeedback && sess.detailedFeedback.growGoal ? sess.detailedFeedback.growGoal : {};
    var nextGoal = feedback.growGoal || feedback.nextTime || detailedGoal.growGoal || detailedGoal.nextTime || '';
    var imageStripHtml = '';
    if (sess.images && sess.images.length) {
        imageStripHtml = '<div class="session-photo-strip">' + sess.images.map(function(image) {
            image = image || {};
            return '<div class="session-photo-thumb">'
                + renderPortfolioSessionImageHtml(image)
                + '<div class="thumb-caption">' + escapeHtml(image.name || 'Image') + (image.pendingDriveUpload ? '<br>Waiting to sync to Drive' : (image.driveFileId ? '<br>Stored in Drive' : '')) + '</div>'
                + '</div>';
        }).join('') + '</div>';
    }
    return '<div class="session-card">'
        + '<details class="portfolio-session-details"><summary class="portfolio-session-summary">'
        + renderWftPortfolioSessionHeaderHtml(sess, scoreColor)
        + (practice ? '<span class="session-next-goal">Practice only</span>' : (nextGoal ? '<span class="session-next-goal"><strong>Next goal:</strong> ' + escapeHtml(cleanFeedbackDisplay(nextGoal)) + '</span>' : ''))
        + (practice ? '<span class="practice-excerpt">' + escapeHtml(practiceEntryLabel(sess)) + '</span>' : '')
        + '</summary><div class="portfolio-session-body">'
        + renderWftPortfolioSessionMetaHtml(sess)
        + (practice ? renderPracticePortfolioContent(sess) : '<div class="session-chip-row">' + chipsHtml + '</div>'
        + detailedFeedbackButtonHtml
        + '<div class="session-artifact-grid">'
        + '<div class="session-artifact-box"><h5>Original Writing</h5><pre>' + escapeHtml(sess.originalText || '') + '</pre></div>'
        + '<div class="session-artifact-box"><h5>Corrected Writing</h5>'
        + (correctionNote(sess.assessment) ? '<p>' + escapeHtml(correctionNote(sess.assessment)) + '</p>' : '')
        + '<div class="session-rich-html corrected-writing-html">' + getPortfolioCorrectedHtml(sess) + '</div></div>'
        + (feedback.strength || feedback.nextTime || feedback.growGoal || feedback.closing ? '<div class="session-artifact-box"><h5>Teacher Notes</h5><div class="session-rich-html">' + renderWftPortfolioTeacherNotesHtml(feedback) + '</div></div>' : '')
        + '</div>')
        + imageStripHtml
        + '<div class="session-remove-action"><button type="button" class="btn-delete" data-student="' + escapeHtml(name) + '" data-session="' + escapeHtml(sessionId) + '" onclick="deletePortfolioSession(this.dataset.student, this.dataset.session)">Remove from Portfolio</button></div>'
        + '</div></details>'
        + renderWftPortfolioSessionActionsHtml(name, sess, si)
        + '</div>';
}

function getWftPortfolioComparisonContext(sessions) {
    if (!sessions || sessions.length < 2) return '';
    var previous = sessions[sessions.length - 2];
    var latest = sessions[sessions.length - 1];
    function context(session) {
        var grade = session.gradeLabel || (session.gradeLevel != null ? 'Grade ' + session.gradeLevel : 'Grade not recorded');
        var genre = getWritingGenreInfoFromSession(session);
        return grade + ', ' + genre.mainGenre + (genre.subtype ? ' (' + genre.subtype + ')' : '');
    }
    var previousContext = context(previous);
    var latestContext = context(latest);
    if (previousContext !== latestContext) return 'Assessment context changed from ' + previousContext + ' to ' + latestContext + '. Scores are not directly comparable.';
    if (previous.gradeProfileVersion && latest.gradeProfileVersion && previous.gradeProfileVersion !== latest.gradeProfileVersion) return 'Scoring guide changed between entries in ' + latestContext + '. Scores are not directly comparable.';
    var previousPolicy = previous.assessmentPolicy;
    var latestPolicy = latest.assessmentPolicy;
    if (!previousPolicy || !latestPolicy) {
        var missingFor = !previousPolicy && !latestPolicy ? 'both entries' : (!previousPolicy ? 'the previous writing' : 'the latest writing');
        return 'Saved scoring settings are missing for ' + missingFor + '. Assessment context is unknown; scores are not directly comparable.';
    }
    function savedSetting(policy, key) {
        var value = policy[key];
        if (key === 'grammarStrictness' || key === 'targetWords') return getNumericAssessmentScore(value);
        if (key === 'model') return typeof value === 'string' && value.trim() ? value.trim() : null;
        return typeof value === 'boolean' ? value : null;
    }
    function settingLabel(value) {
        return typeof value === 'boolean' ? (value ? 'on' : 'off') : String(value);
    }
    var settings = [['grammarStrictness', 'grammar strictness'], ['targetEnabled', 'word-count target'], ['neatnessActive', 'neatness participation'], ['model', 'assessment model']];
    if (previousPolicy.targetEnabled === true && latestPolicy.targetEnabled === true) settings.push(['targetWords', 'word-count target size']);
    var changes = [];
    var unknown = [];
    settings.forEach(function(setting) {
        var before = savedSetting(previousPolicy, setting[0]);
        var after = savedSetting(latestPolicy, setting[0]);
        if (before == null || after == null) unknown.push(setting[1]);
        else if (before !== after) changes.push(setting[1] + ' (' + settingLabel(before) + ' to ' + settingLabel(after) + ')');
    });
    if (changes.length || unknown.length) {
        return (changes.length ? 'Assessment context changed: ' + changes.join('; ') + '. ' : '')
            + (unknown.length ? 'Saved scoring settings are unknown for: ' + unknown.join(', ') + '. ' : '')
            + 'Scores are not directly comparable.';
    }
    return 'Saved assessment context: ' + latestContext + '. Task difficulty may differ.';
}

function getWftPortfolioChartSummary(labels, history) {
    var overallData = history.overalls;
    var lastIndex = overallData.length - 1;
    var latest = overallData[lastIndex];
    var previous = lastIndex > 0 ? overallData[lastIndex - 1] : null;
    var summary;
    if (history.latestUnknown) {
        summary = 'Writing order uncertain. The saved dates do not establish which piece came last.';
    } else if (latest == null) {
        summary = 'The latest overall score is not scored.';
    } else if (history.previousUnknown) {
        summary = 'Latest overall score: ' + latest + '% on ' + labels[lastIndex] + '. The previous piece is uncertain.';
    } else if (lastIndex === 0) {
        summary = 'Overall score: ' + latest + '% on ' + labels[lastIndex] + '. Save another session to compare progress.';
    } else if (previous == null) {
        summary = 'Latest overall score: ' + latest + '% on ' + labels[lastIndex] + '. The previous session was not scored.';
    } else if (latest === previous) {
        summary = 'Overall score is unchanged at ' + latest + '% between ' + labels[lastIndex - 1] + ' and ' + labels[lastIndex] + '.';
    } else {
        summary = 'Overall score ' + (latest > previous ? 'increased' : 'decreased') + ' from ' + previous + '% on ' + labels[lastIndex - 1] + ' to ' + latest + '% on ' + labels[lastIndex] + '.';
    }
    var context = history.trend != null ? getWftPortfolioComparisonContext(history.sessions) : '';
    var order = history.uncertain ? ' The saved dates and times do not establish the order of all pieces.' : ' Saved sessions are listed oldest to newest.';
    return summary + (context ? ' ' + context : '') + order + ' Category scores are out of 10. Missing scores are marked Not scored.';
}

function renderWftPortfolioScoreHistoryHtml(name, sessions, overallData, catDatasets) {
    var html = '<div class="portfolio-chart-data" tabindex="0" role="region" aria-label="Scrollable score history for ' + escapeHtml(name) + '"><table>'
        + '<caption>Score history for ' + escapeHtml(name) + '</caption>'
        + '<thead><tr><th scope="col">Date</th><th scope="col">Writing</th><th scope="col">Overall (%)</th>';
    catDatasets.forEach(function(dataset) {
        html += '<th scope="col">' + escapeHtml(dataset.label) + ' (/10)</th>';
    });
    html += '</tr></thead><tbody>';
    sessions.forEach(function(session, index) {
        var date = getSessionDate(session) || 'Date not recorded';
        html += '<tr><th scope="row">' + escapeHtml(date) + '</th><td>' + escapeHtml(session.title || 'Untitled') + '</td>'
            + '<td>' + (overallData[index] == null ? 'Not scored' : escapeHtml(String(overallData[index])) + '%') + '</td>';
        catDatasets.forEach(function(dataset) {
            var value = dataset.data[index];
            html += '<td>' + (value == null ? 'Not scored' : escapeHtml(String(value)) + '/10') + '</td>';
        });
        html += '</tr>';
    });
    return html + '</tbody></table></div>';
}

function renderWftPortfolioChartLegendHtml(catDatasets) {
    var html = '<fieldset class="portfolio-chart-legend"><legend>Categories shown</legend>';
    catDatasets.forEach(function(dataset, index) {
        html += '<label class="portfolio-chart-series"><input type="checkbox" checked disabled data-dataset-index="' + index + '">'
            + '<svg width="40" height="16" viewBox="0 0 40 16" aria-hidden="true" focusable="false"><line x1="0" y1="8" x2="40" y2="8" stroke="' + dataset.borderColor + '" stroke-width="3" stroke-dasharray="' + dataset.borderDash.join(' ') + '"></line></svg>'
            + '<span>Show ' + escapeHtml(dataset.label) + '</span></label>';
    });
    return html + '</fieldset>';
}

function setupWftPortfolioCharts(chartId, catChartId, labels, overallData, catDatasets, uncertain) {
    var ctxOverall = document.getElementById(chartId);
    var ctxCat = document.getElementById(catChartId);
    if (!ctxOverall || !ctxCat || ctxOverall._wftChartSetupStarted) return;
    ctxOverall._wftChartSetupStarted = true;
    var ChartConstructor;
    function canvasesAreCurrent() {
        return ctxOverall.isConnected && ctxCat.isConnected
            && document.getElementById(chartId) === ctxOverall && document.getElementById(catChartId) === ctxCat;
    }
    function renderCharts() {
        if (!canvasesAreCurrent()) return;
        try { drawCharts(); }
        catch (error) { showWftChartUnavailableMessage(chartId); }
    }
    function drawCharts() {
        var validOverall = overallData.filter(function(v) { return v != null; });
        var overallMin = validOverall.length ? Math.max(0, Math.floor((Math.min.apply(null, validOverall) - 10) / 10) * 10) : 0;
        var overallMax = validOverall.length ? Math.min(100, Math.ceil((Math.max.apply(null, validOverall) + 10) / 10) * 10) : 100;
        var allCatValues = catDatasets.reduce(function(acc, ds) {
            return acc.concat(ds.data.filter(function(v) { return v != null; }));
        }, []);
        var catMin = allCatValues.length ? Math.max(0, Math.floor(Math.min.apply(null, allCatValues) - 1)) : 0;
        var catMax = allCatValues.length ? Math.min(10, Math.ceil(Math.max.apply(null, allCatValues) + 0.5)) : 10;
        if (ctxOverall) {
            wftPortfolioChartInstances.overall = new ChartConstructor(ctxOverall, {
                type: 'line',
                data: {
                    labels: labels,
                    datasets: [{
                        label: 'Overall %',
                        data: overallData,
                        borderColor: '#2563eb',
                        backgroundColor: '#2563eb22',
                        tension: 0.35,
                        fill: true,
                        pointRadius: 4
                    }]
                },
                options: {
                    responsive: true,
                    showLine: uncertain ? false : undefined,
                    scales: { y: { min: overallMin, max: overallMax, ticks: { callback: function(v) { return v + '%'; } } } },
                    plugins: { legend: { display: false }, tooltip: { callbacks: { label: function(c) { return c.parsed.y + '%'; } } } }
                }
            });
        }
        if (ctxCat) {
            wftPortfolioChartInstances.categories = new ChartConstructor(ctxCat, {
                type: 'line',
                data: { labels: labels, datasets: catDatasets },
                options: {
                    responsive: true,
                    showLine: uncertain ? false : undefined,
                    scales: { y: { min: catMin, max: catMax, ticks: { callback: function(v) { return v + '/10'; }, stepSize: 1 } } },
                    plugins: { legend: { display: false, position: 'bottom', labels: { boxWidth: 12, font: { size: 11 }, usePointStyle: true } } }
                }
            });
            var categoryChart = wftPortfolioChartInstances.categories;
            if (typeof categoryChart.setDatasetVisibility === 'function' && typeof categoryChart.update === 'function') {
                var controls = ctxCat.parentNode.querySelectorAll('.portfolio-chart-legend input');
                Array.prototype.forEach.call(controls, function(control) {
                    control.disabled = false;
                    control.addEventListener('change', function() {
                        categoryChart.setDatasetVisibility(Number(this.getAttribute('data-dataset-index')), this.checked);
                        categoryChart.update();
                    });
                });
            }
        }
    }
    if (typeof Chart === 'function') {
        ChartConstructor = Chart;
        setTimeout(renderCharts, 50);
        return;
    }
    var loading = document.createElement('p');
    loading.className = 'portfolio-chart-loading';
    loading.setAttribute('role', 'status');
    loading.textContent = 'Loading progress charts. The score history table is available below.';
    ctxOverall.parentNode.appendChild(loading);
    loadWftFeatureLibrary('chart').then(function(library) {
        loading.remove();
        ChartConstructor = library;
        setTimeout(renderCharts, 50);
    }, function() {
        loading.remove();
        if (!canvasesAreCurrent()) return;
        showWftChartUnavailableMessage(chartId);
    });
}

function renderStudentPortfolio() {
    var sel = document.getElementById('portfolioStudentSelect');
    var contentEl = document.getElementById('portfolioContent');
    if (!sel || !contentEl) return;
    destroyWftPortfolioCharts();
    var name = sel.value;
    if (!renderStudentPortfolio.view || renderStudentPortfolio.view.name !== name) {
        document.getElementById('studentExportImages').checked = false;
        if (!exportSelectedStudentPortfolio.busy) document.getElementById('studentExportStatus').textContent = '';
    }
    var snapshot = null;
    if (name) {
        try {
            snapshot = { name: name, studentId: wftStudentId(name), generation: writingOwnerGeneration(name), raw: wftLocal.getItem('wft_portfolio') };
        } catch (e) { wftDebugWarn('Could not verify the displayed portfolio.', e); }
    }
    var notice = document.getElementById('portfolioActionNotice');
    if (notice) notice.textContent = '';
    renderStudentPortfolio.view = snapshot;
    updateExportSelectedStudentButton();
    if (!name) {
        contentEl.innerHTML = students.length
            ? '<div class="portfolio-empty">Select a student above to view saved writing and progress.</div>'
            : '<div class="portfolio-empty">Add your first student to start a writing portfolio. <button type="button" class="secondary-btn" onclick="openRosterCreation()">Add first student</button></div>';
        return;
    }
    if (WFT_ASYNC_PORTFOLIO_ACCESS_V1 && !isWftStorageSafeMode() && !renderStudentPortfolio._syncRender) {
        contentEl.innerHTML = '<div class="portfolio-empty">Loading student portfolio...</div>';
        loadStudentPortfolioAsync(name).then(function(studentData) {
            if (sel.value !== name || renderStudentPortfolio.view !== snapshot) return;
            if (snapshot && snapshot.raw !== wftLocal.getItem('wft_portfolio')) {
                renderStudentPortfolio();
                return;
            }
            renderStudentPortfolio._asyncStudentData = studentData || { sessions: [] };
            renderStudentPortfolio._syncRender = true;
            try { renderStudentPortfolio(); }
            finally {
                renderStudentPortfolio._syncRender = false;
                renderStudentPortfolio._asyncStudentData = null;
            }
        }).catch(function(e) {
            if (sel.value !== name || renderStudentPortfolio.view !== snapshot) return;
            renderStudentPortfolio.view = null;
            updateExportSelectedStudentButton();
            wftDebugError('[AsyncPortfolio] Could not load student portfolio:', e);
            contentEl.innerHTML = '<div class="portfolio-empty">Could not load this student portfolio. Download Emergency Backup before repairing browser storage.</div>';
        });
        return;
    }
    var portfolio = renderStudentPortfolio._asyncStudentData ? null : getPortfolioData();
    var studentData = renderStudentPortfolio._asyncStudentData || (portfolio ? portfolio[name] : null);
    if (snapshot) {
        snapshot.hasSessions = !!(studentData && studentData.sessions && studentData.sessions.length);
        updateExportSelectedStudentButton();
    }
    if (!studentData || !studentData.sessions || studentData.sessions.length === 0) {
        contentEl.innerHTML = '<div class="portfolio-empty">No sessions recorded yet for ' + escapeHtml(name) + '. Analyze a piece of their writing, then press Save portfolio &amp; sync Drive to save it here.</div>';
        return;
    }
    var history = portfolioScoreHistory(studentData.sessions);
    var sessions = history.sessions;
    var portfolioCategoryKeys = getPortfolioCategoryKeys(sessions);
    var statsHtml = renderWftPortfolioStatsHtml(history, portfolioCategoryKeys);

    var labels = sessions.map(function(session, i) {
        return getSessionDate(session) || ('Session ' + (i + 1));
    });
    var overallData = history.overalls;
    var chartId = 'portfolioOverallChart_' + Date.now();
    var catChartId = 'portfolioCatChart_' + Date.now();
    var chartSummaryId = chartId + '_summary';
    var chartTableHintId = chartId + '_tableHint';
    var colors = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4', '#64748b', '#db2777'];
    var pointStyles = ['circle', 'rect', 'triangle', 'rectRot', 'cross', 'star', 'line', 'dash'];
    var catDatasets = portfolioCategoryKeys.map(function(key, idx) {
        var color = colors[idx % colors.length];
        return {
            label: key,
            data: sessions.map(function(session) {
                return getNumericAssessmentScore(reportCategories(session)?.[key]);
            }),
            borderColor: color,
            backgroundColor: color + '22',
            borderDash: idx === 0 ? [] : [2 + idx * 2, 3],
            pointStyle: pointStyles[idx % pointStyles.length],
            tension: 0.35,
            fill: false,
            pointRadius: 3
        };
    });

    var sessionCardsHtml = '';
    for (var si = sessions.length - 1; si >= 0; si--) {
        sessionCardsHtml += renderWftPortfolioSessionCardHtml(name, sessions[si], si);
    }

    if (sessions.every(isPracticeNotebook)) {
        contentEl.innerHTML = '<div class="portfolio-sessions-list"><h4>Practice writing (' + sessions.length + ')</h4>'
            + sessionCardsHtml + '</div><details class="practice-history"><summary>Score history</summary>'
            + '<p>Practice writing is not scored.</p>'
            + renderWftPortfolioScoreHistoryHtml(name, sessions, overallData, catDatasets) + '</details>';
        hydratePortfolioDriveImages(contentEl);
        return;
    }
    var chartScope = history.uncertain ? 'by Piece' : 'Over Time';
    contentEl.innerHTML = statsHtml
        + '<p id="' + chartSummaryId + '" class="portfolio-chart-summary">' + escapeHtml(getWftPortfolioChartSummary(labels, history)) + '</p>'
        + '<div class="portfolio-charts-row">'
        + '<div class="portfolio-chart-wrap"><h4>Overall Score ' + chartScope + '</h4><canvas id="' + chartId + '" class="portfolio-chart-canvas" role="img" aria-label="Overall score ' + chartScope.toLowerCase() + ' for ' + escapeHtml(name) + ' (percent)" aria-describedby="' + chartSummaryId + ' ' + chartTableHintId + '"></canvas></div>'
        + '<div class="portfolio-chart-wrap"><h4>Category Scores ' + chartScope + '</h4><canvas id="' + catChartId + '" class="portfolio-chart-canvas" role="img" aria-label="Category scores ' + chartScope.toLowerCase() + ' for ' + escapeHtml(name) + ' (out of 10)" aria-describedby="' + chartSummaryId + ' ' + chartTableHintId + '"></canvas>' + renderWftPortfolioChartLegendHtml(catDatasets) + '</div>'
        + '</div>'
        + '<p id="' + chartTableHintId + '" class="portfolio-chart-table-hint">The score history table below contains every chart value without hovering. ' + (history.uncertain ? 'Points are separate because the order is uncertain.' : 'Category lines also use different dashes and markers.') + '</p>'
        + renderWftPortfolioScoreHistoryHtml(name, sessions, overallData, catDatasets)
        + '<div class="portfolio-sessions-list"><h4>Saved Work</h4>' + sessionCardsHtml + '</div>';

    hydratePortfolioDriveImages(contentEl);

    setupWftPortfolioCharts(chartId, catChartId, labels, overallData, catDatasets, history.uncertain);
}

function saveCurrentSessionToPortfolio(analysisData) {
    if (!analysisData || !isCurrentWritingContext(analysisData.inputContext)) return;
    var input = analysisData.inputContext;
    var student = input.studentName || null;
    if (!student) {
        if (driveAccessToken) {
            setDriveSyncStatus('error', 'Select a student before syncing');
        }
        return;
    }
    if (pendingNeedsRecovery(getPendingPortfolioSync())) throw new Error('Review the previous report first.');
    if (wftWritingDraft && wftWritingDraft.owner === student && (!wftDraftMatchesStudent(wftWritingDraft) || wftWritingDraft.generation !== writingOwnerGeneration(student))) {
        throw new Error('Student changed in another tab. Reload the roster before saving.');
    }
    var now = new Date();
    var savedCategoryScores = reportCategories(analysisData) || {};
    var neatnessAssessed = !!(savedCategoryScores["Neatness"] != null);
    var sessionData = {
        id: 'sess_' + now.getTime() + '_' + Math.random().toString(36).slice(2, 8),
        createdAt: now.toISOString(),
        date: now.toLocaleDateString('en-GB'),
        title: getPreferredWritingTitle(
            input.writingText,
            analysisData.detailed && analysisData.detailed.titleSuggestion
        ) || 'Untitled',
        overall: reportOverall(analysisData),
        sampleStatus: analysisData.sampleStatus ? { status: analysisData.sampleStatus.status, label: analysisData.sampleStatus.label } : null,
        gradeLevel: analysisData.gradeLevel || getActiveGradeLevel(),
        gradeLabel: analysisData.gradeLabel || (getGradeProfile().gradeLabel || getGradeProfile().label),
        gradeTier: analysisData.gradeTier || getGradeProfile().tier,
        gradeProfileVersion: analysisData.gradeProfileVersion || GRADE_PROFILE_VERSION,
        assessmentPolicy: analysisData.assessmentPolicy ? cloneWftJson(analysisData.assessmentPolicy) : null,
        actualWords: analysisData.actualWords,
        targetWords: analysisData.targetWords,
        categoryScores: savedCategoryScores,
        assessScriptQuality: neatnessAssessed,
        neatnessAssessed: neatnessAssessed,
        originalText: input.writingText,
        correctedHtml: sanitizeWftHtmlFragment(renderCorrectionMarkdown(analysisData.correctedStory || '')),
        correctedMarkup: analysisData.correctedStory || '',
        correctedPlainText: stripCorrectionMarkdown(analysisData.correctedStory || '').trim(),
        writingGenreInfo: normalizeWritingGenreInfo(analysisData.writingGenre || currentWritingGenreInfo || detectWritingGenreInfo(String((document.getElementById('studentWriting') || {}).value || ''))),
        writingGenre: normalizeWritingGenreInfo(analysisData.writingGenre || currentWritingGenreInfo || {}).mainGenre,
        writingSubtype: normalizeWritingGenreInfo(analysisData.writingGenre || currentWritingGenreInfo || {}).subtype,
        writingSafeReference: normalizeWritingGenreInfo(analysisData.writingGenre || currentWritingGenreInfo || {}).safeReference,
        genreConfidence: normalizeWritingGenreInfo(analysisData.writingGenre || currentWritingGenreInfo || {}).confidence,
        feedbackSummary: buildSessionFeedbackSummary(analysisData),
        detailedFeedback: buildPortfolioDetailedFeedback(analysisData),
        notebookGuide: ensureNotebookGuide(analysisData, input.writingText),
        notebookGuideVersion: NOTEBOOK_GUIDE_VERSION,
        sourceType: input.images.length ? 'typed+photo' : 'typed',
        images: cloneWftJson(input.images),
        notebookPrintHtml: analysisData === latestAnalysisData ? captureNotebookPrintSnapshotForCurrentAnalysis() : ''
    };
    if (analysisData.assessment) sessionData.assessment = cloneWftJson(analysisData.assessment);
    // Distinguish repeated analyses even when their text, corrections and scores match.
    var ownerId = wftStudentId(student);
    if (input.studentId && input.studentId !== ownerId) throw studentIdentityConflict(student);
    if (ownerId) sessionData.studentId = ownerId;
    analysisData.portfolioSessionId = sessionData.id;
    var previousPending = pendingPortfolioSync, previousPersistence = pendingPortfolioSyncPersistence;
    pendingPortfolioSync = {
        studentName: student,
        studentId: ownerId || undefined,
        createdWhileSignedOut: !(driveAccessToken && googleUser && googleUser.id && !wftSyncState.awaitingDriveIdentity),
        ownerGeneration: writingOwnerGeneration(student),
        sessionData: sessionData,
        signature: getCurrentPortfolioSessionSignature(),
        replaceSource: cloneWftJson(input.reassessmentSource || analysisData.replaceSource || null)
    };
    function finishReassessment() {
        if (!analysisData.inputContext.reassessmentSource) return;
        // Only the pending report owns the replacement now. A stale reference
        // in the text draft would count as a competing version during rename.
        activePortfolioReassessmentSource = null;
        analysisData.inputContext.reassessmentSource = null;
        wftSaveWritingDraft();
    }
    var draftPersisted;
    try {
        draftPersisted = persistPendingPortfolioSync();
    } catch (error) {
        // A failed replacement leaves the older report as the only recoverable save target.
        if (previousPending) {
            pendingPortfolioSync = previousPending;
            pendingPortfolioSyncPersistence = previousPersistence;
            updatePendingPortfolioPersistenceNotice(previousPending);
            reportAnalysisIssue('Browser storage could not keep the new report. Print it before leaving this page. The pending report for '
                + previousPending.studentName + ' was kept. Save it first, then retry the new report.');
            throw error;
        }
        // First report remains in memory and can be synced without a reload.
        finishReassessment();
        throw error;
    }
    finishReassessment();
    updateSyncPortfolioButtonState();
    if (draftPersisted && wftSyncState.portfolioNeedsApproval) {
        setDriveSyncStatus('error', 'Local writing is waiting for approval. Review the class and Drive account before syncing.');
        return;
    }
    setDriveSyncStatus(draftPersisted ? 'syncing' : 'warning', draftPersisted
        ? 'Ready to sync to portfolio' : 'Photos are only in this tab. Sync before closing or reloading.');
}

var manualSyncInProgress = false;
var manualSyncId = 0;

function setSyncButtonsBusy(isBusy, busyLabel) {
    var ids = ['syncPortfolioBtnTop', 'syncPortfolioBtnBottom'];
    var thinkingIds = [];
    for (var i = 0; i < ids.length; i++) {
        var btn = document.getElementById(ids[i]);
        if (!btn) continue;
        btn.classList.remove('btn-ready');
        var label = btn.querySelector('.sync-label');
        if (isBusy) {
            btn.classList.add('is-syncing');
            btn.classList.remove('synced-done');
            btn.disabled = true;
            if (label) label.textContent = busyLabel || 'Syncing...';
        } else {
            btn.classList.remove('is-syncing');
            btn.classList.add('synced-done');
            btn.disabled = true;
            if (label) label.textContent = 'Synced';
        }
    }
    for (var j = 0; j < thinkingIds.length; j++) {
        var el = document.getElementById(thinkingIds[j]);
        if (el) { if (isBusy) el.classList.add('show'); else el.classList.remove('show'); }
    }
    if (!isBusy) {
        updateSyncPortfolioButtonState();
    }
}

function setSyncButtonsFailure(failureLabel) {
    var pending = getPendingPortfolioSync();
    var ids = ['syncPortfolioBtnTop', 'syncPortfolioBtnBottom'];
    var thinkingIds = [];
    for (var i = 0; i < ids.length; i++) {
        var btn = document.getElementById(ids[i]);
        if (!btn) continue;
        var label = btn.querySelector('.sync-label');
        btn.classList.remove('is-syncing', 'synced-done');
        if (pending || wftSyncState.pendingPortfolioPush) {
            btn.classList.add('btn-ready');
            btn.disabled = false;
            if (label) label.textContent = failureLabel || 'Retry Sync to Portfolio';
        } else {
            btn.classList.remove('btn-ready');
            btn.disabled = true;
            if (label) label.textContent = failureLabel || 'Sync failed';
        }
    }
    for (var j = 0; j < thinkingIds.length; j++) {
        var el = document.getElementById(thinkingIds[j]);
        if (el) el.classList.remove('show');
    }
}


function pendingPortfolioSessionHasUploadableImages(pending) {
    var images = pending && pending.sessionData && pending.sessionData.images;
    if (!images || !images.length) return false;
    for (var i = 0; i < images.length; i += 1) {
        if (images[i] && images[i].dataUrl && !images[i].driveFileId) return true;
    }
    return false;
}

function getPendingPortfolioOwnerSignature(pending) {
    if (pendingNeedsRecovery(pending)) throw new Error('Review the previous student’s report before saving.');
    var owner = cloneWftJson(pending);
    if (owner && owner.sessionData) delete owner.sessionData.images;
    if (owner && owner.studentName) {
        var deletions = getDeletionsData();
        if (isStudentDeletedByTombstone(owner.studentName, deletions)) throw new Error('This student was deleted. Pending writing has been kept for recovery.');
        owner.studentDeletion = deletions.deletedStudents[getDeletedStudentKey(owner.studentName)] || null;
    }
    return stableStringify(owner);
}

function uploadPendingPortfolioMediaBeforeCommit(callback) {
    var pending = getPendingPortfolioSync();
    var ownerSignature = getPendingPortfolioOwnerSignature(pending);
    if (!pending || !pending.studentName || !pending.sessionData) {
        if (callback) callback(false);
        return;
    }
    if (!driveAccessToken) {
        if (callback) callback(false);
        return;
    }
    if (!pendingPortfolioSessionHasUploadableImages(pending)) {
        if (callback) callback(false);
        return;
    }

    wftSyncLog("[WFT Media] pending image upload before portfolio commit", {
        studentName: pending.studentName,
        sessionId: pending.sessionData.id || pending.sessionData.createdAt || '',
        imageCount: pending.sessionData.images ? pending.sessionData.images.length : 0
    });
    setDriveSyncStatus('syncing', 'Uploading portfolio image...');
    uploadSessionImagesToDrive(pending.studentName, pending.sessionData, function(error) {
        if (error) { if (callback) callback(false, error); return; }
        // Persist the updated pending session after successful media upload metadata is added.
        // At this point uploaded images have driveFileId values and their dataUrl values have been cleared.
        try {
            if (getPendingPortfolioSync() !== pending || getPendingPortfolioOwnerSignature(pending) !== ownerSignature) throw new Error('Pending writing changed during photo upload. Please sync the current writing.');
            assertPendingOwner(pending);
            persistPendingPortfolioSync();
        } catch (e) {
            if (callback) callback(false, e);
            return;
        }
        if (callback) callback(true);
    }, true, pending);
}

function pendingOriginNote(pending) {
    if (!pending || pending.createdWhileSignedOut === false) return '';
    return pending.createdWhileSignedOut ? 'Created while signed out.' : 'The original account was not recorded.';
}

function manualSaveToDrive(reviewed) {
    if (wftWorkspaceLocked) return;
    wftSyncLog("[WFT Sync] manualSaveToDrive requested", getWftSyncDebugSnapshot());
    if (manualSyncInProgress) {
        wftSyncLog("[WFT Sync] manualSaveToDrive ignored - already in progress");
        return;
    }
    var pendingBeforeCommit;
    var pendingOwnerSignature;
    try {
        assertPendingOwner(pendingPortfolioSync);
        prepareCurrentAnalysisForPortfolioSync();
        pendingBeforeCommit = getPendingPortfolioSync();
        if (pendingPortfolioSessionHasUploadableImages(pendingBeforeCommit)) {
            ensurePendingPortfolioIdentity(pendingBeforeCommit);
        }
        pendingOwnerSignature = getPendingPortfolioOwnerSignature(pendingBeforeCommit);
    } catch (ePrepareBeforeDrive) {
        wftDebugError('Could not prepare portfolio sync:', ePrepareBeforeDrive);
        setSyncButtonsFailure('Retry Sync to Portfolio');
        setDriveSyncStatus('error', 'Could not prepare portfolio sync');
        if (typeof reportAnalysisIssue === 'function') reportAnalysisIssue(PENDING_CHANGED_NOTICE);
        return;
    }
    if (!driveAccessToken) {
        wftSyncLog("[WFT Sync] manualSaveToDrive needs Drive access");
        setDriveSyncStatus('syncing', 'Connecting to Drive...');
        requestDriveAccess(function() {
            try {
                assertPendingOwner(pendingBeforeCommit);
                if (isAnalyzing || manualSyncInProgress || getPendingPortfolioSync() !== pendingBeforeCommit
                    || getPendingPortfolioOwnerSignature(pendingBeforeCommit) !== pendingOwnerSignature) throw new Error('Report changed');
            } catch (error) {
                setDriveSyncStatus('error', 'Report changed during sign-in. Review the pending report before continuing.');
                return;
            }
            manualSaveToDrive();
        });
        return;
    }

    // Review the exact student, report and destination before any photo upload
    // or local commit. A confirmation cannot follow a changed account or report.
    try {
        assertWftWorkspaceAccount();
        if (pendingOriginNote(pendingBeforeCommit) && wftRetainedOwner() && !reviewed) {
            var auth = captureWftGoogleAuthOperation();
            var destination = googleUser.email || googleUser.name || googleUser.id;
            var original = String(pendingBeforeCommit.sessionData.originalText || '').trim();
            var excerpt = Array.from(original).slice(0, 140).join('');
            wftConfirm(pendingOriginNote(pendingBeforeCommit) + ' Save this report for ' + pendingBeforeCommit.studentName +
                ' in the class connected to ' + destination + '?\n\n' + excerpt + (excerpt.length < original.length ? '…' : ''),
                { title: 'Check the student and account', confirmText: 'Save this report' }).then(function(confirmed) {
                if (!confirmed) return;
                if (!isCurrentWftGoogleAuthOperation(auth) || isAnalyzing || manualSyncInProgress ||
                    getPendingPortfolioSync() !== pendingBeforeCommit) {
                    setDriveSyncStatus('error', 'The account or report changed. Review the report again.');
                    return;
                }
                manualSaveToDrive({ signature: pendingOwnerSignature });
            });
            return;
        }
        if (reviewed && reviewed.signature !== pendingOwnerSignature) throw new Error('The report changed. Review it again.');
    } catch (e) {
        setDriveSyncStatus('error', e.message);
        return;
    }
    if (!canSyncSavedPortfolio(true)) return;
    manualSyncInProgress = true;
    setSyncButtonsBusy(true, 'Syncing...');
    setDriveSyncStatus('syncing', 'Syncing saved work...');

    var hadPendingBeforeCommit = !!pendingBeforeCommit;
    var manualDriveToken = driveAccessToken;
    var saveId = ++manualSyncId;
    var committedPending = false;

    async function finishManualSaveToDrive() {
        try {
            if (getPendingPortfolioSync() !== pendingBeforeCommit || getPendingPortfolioOwnerSignature(pendingBeforeCommit) !== pendingOwnerSignature) throw new Error('Pending writing changed. Please sync the current writing.');
            if (hadPendingBeforeCommit) committedPending = await commitPendingPortfolioSync(pendingBeforeCommit, reviewed);
            wftSyncLog("[WFT Sync] manualSaveToDrive committed pending portfolio", committedPending);
        } catch (e) {
            wftDebugError('Portfolio commit failed before Drive sync:', e);
            if (hadPendingBeforeCommit) portfolioNotice('Report could not be saved. Keep this tab open and download a recovery copy. '+e.message, 'recovery');
            wftSyncLog("[WFT Sync] portfolio commit failed before Drive sync", {
                name: e && e.name ? e.name : '',
                message: e && e.message ? e.message : String(e),
                stack: e && e.stack ? e.stack : ''
            });
            manualSyncInProgress = false;
            setSyncButtonsFailure('Retry Sync to Portfolio');
            setDriveSyncStatus('error', 'Portfolio save failed before Drive sync');
            return;
        }

        if (hadPendingBeforeCommit && !committedPending) {
            manualSyncInProgress = false;
            setSyncButtonsFailure('Retry Sync to Portfolio');
            setDriveSyncStatus('error', 'Portfolio save failed before Drive sync');
            return;
        }

        if (committedPending) setDriveSyncStatus('syncing', 'Portfolio saved on this device; waiting for Drive.');

        // ── WFT Sync V2: use immediate flush for explicit Sync to Portfolio ──
        if (WFT_SYNC_ENGINE_V2) {
            markWftPortfolioDirty("explicit-sync-to-portfolio");
            flushWftCloudSyncNow("explicit-sync-to-portfolio").then(function (result) {
                wftSyncLog("[WFT Sync] manualSaveToDrive flush result", result, getWftSyncDebugSnapshot());
                if (saveId !== manualSyncId) return;
                manualSyncInProgress = false;
                if (driveAccessToken !== manualDriveToken) { updateSyncPortfolioButtonState(); return; }
                if (getPendingPortfolioSync()) {
                    updateSyncPortfolioButtonState();
                    setDriveSyncStatus('syncing', 'New writing is ready to sync to portfolio');
                    return;
                }
                if (!result) {
                    setSyncButtonsFailure('Retry Sync to Portfolio');
                    if (wftSyncState.lastError && wftSyncState.lastError.wftPortfolioRecovery) {
                        setDriveSyncStatus('error', wftSyncState.lastError.message);
                    } else setDriveSyncStatus('error', committedPending ? 'Saved locally - Drive sync failed' : 'Manual sync failed');
                } else {
                    setSyncButtonsBusy(false);
                    setDriveSyncStatus('synced', committedPending ? 'Portfolio synced' : 'Manual sync complete');
                }
            }).catch(function (e) {
                wftDebugError('Manual Drive flush failed:', e);
                wftSyncLog("[WFT Sync] manualSaveToDrive flush threw", {
                    name: e && e.name ? e.name : '',
                    message: e && e.message ? e.message : String(e),
                    stack: e && e.stack ? e.stack : ''
                }, getWftSyncDebugSnapshot());
                if (saveId !== manualSyncId) return;
                manualSyncInProgress = false;
                if (driveAccessToken !== manualDriveToken) { updateSyncPortfolioButtonState(); return; }
                setSyncButtonsFailure('Retry Sync to Portfolio');
                setDriveSyncStatus('error', committedPending ? 'Saved locally - Drive sync failed' : 'Manual sync failed');
            });
            return;
        }

        syncAllToDrive(function(success) {
            if (saveId !== manualSyncId) return;
            manualSyncInProgress = false;
            if (driveAccessToken !== manualDriveToken) { updateSyncPortfolioButtonState(); return; }
            if (getPendingPortfolioSync()) {
                updateSyncPortfolioButtonState();
                setDriveSyncStatus('syncing', 'New writing is ready to sync to portfolio');
                return;
            }
            if (success === false) {
                setSyncButtonsFailure('Retry Sync to Portfolio');
                setDriveSyncStatus('error', committedPending ? 'Saved locally - Drive sync failed' : 'Manual sync failed');
                return;
            }
            setSyncButtonsBusy(false);
            setDriveSyncStatus('synced', committedPending ? 'Portfolio synced' : 'Manual sync complete');
        });
    }

    if (hadPendingBeforeCommit && pendingPortfolioSessionHasUploadableImages(getPendingPortfolioSync())) {
        uploadPendingPortfolioMediaBeforeCommit(function(uploaded, error) {
            if (saveId !== manualSyncId) return;
            if (error) {
                manualSyncInProgress = false;
                setSyncButtonsFailure('Retry Sync to Portfolio');
                setDriveSyncStatus('error', error.message || 'Portfolio photo upload failed');
                return;
            }
            finishManualSaveToDrive();
        });
    } else {
        finishManualSaveToDrive();
    }
}

/* =============================================
   ZEN MODE TOGGLE
============================================= */
var zenModeActive = false;
function toggleZenMode() {
    var ta = document.getElementById('studentWriting');
    var btn = document.getElementById('expandTextBtn');
    zenModeActive = !zenModeActive;
    if (zenModeActive) {
        ta.classList.add('zen-mode');
        if (btn) { btn.textContent = 'Collapse'; btn.style.display = 'block'; }
    } else {
        ta.classList.remove('zen-mode');
        if (btn) { btn.textContent = 'Expand'; }
        checkExpandBtnVisibility();
    }
}
function checkExpandBtnVisibility() {
    var ta = document.getElementById('studentWriting');
    var btn = document.getElementById('expandTextBtn');
    if (!ta || !btn) return;
    var mobile = window.matchMedia('(max-width:640px)').matches;
    document.getElementById('jumpToAnalyze').hidden = !mobile || !ta.value.trim() || ta.offsetHeight < innerHeight * 0.8;
    var canGrow = !mobile && innerHeight - 140 > ta.offsetHeight + 8;
    var show = zenModeActive || (canGrow && ta.scrollHeight > ta.clientHeight + 2);
    if (!show && document.activeElement === btn) {
        ta.focus({ preventScroll: true });
        requestAnimationFrame(revealWritingCaret);
    }
    btn.style.display = show ? 'block' : 'none';
}

/* =============================================
   STATUS BAR UPDATE
   Called from the patched updateMeter
============================================= */
function updateStatusBar(words, target, targetEnabled, fillWidth, fillBackground, badgeText) {
    var sbWordCount = document.getElementById('statusBarWordCount');
    var sbStatus    = document.getElementById('statusBarStatus');
    var sbFill      = document.getElementById('statusBarMeterFill');
    if (sbWordCount) sbWordCount.textContent = words + ' words';
    if (sbStatus)    sbStatus.textContent    = badgeText || 'Start typing...';
    if (sbFill) {
        sbFill.style.width = fillWidth || '0%';
        sbFill.style.background = fillBackground || 'linear-gradient(90deg,#d29922,#3fb950)';
    }
}

/* =============================================
   DIFF VIEW TOGGLE
============================================= */
var originalTextForDiff   = '';
var correctedHtmlForDiff  = '';
var _diffSwitching = false; // guard: prevents observer from overwriting correctedHtmlForDiff during view switch

function showDiffView(mode) {
    var box    = document.getElementById('correctedStory');
    var btnC   = document.getElementById('diffBtnCorrected');
    var btnO   = document.getElementById('diffBtnOriginal');
    if (!box) return;
    _diffSwitching = true; // lock observer
    if (mode === 'original') {
        setWftSanitizedInnerHtml(box, originalTextForDiff
            ? textToWftHtml(originalTextForDiff)
            : '<em>No original text stored.</em>');
        if (btnC) btnC.classList.remove('active');
        if (btnO) btnO.classList.add('active');
    } else {
        setWftSanitizedInnerHtml(box, correctedHtmlForDiff || '<em>No corrected text yet.</em>');
        if (btnC) btnC.classList.add('active');
        if (btnO) btnO.classList.remove('active');
    }
    if (btnC) btnC.setAttribute('aria-pressed', String(mode !== 'original'));
    if (btnO) btnO.setAttribute('aria-pressed', String(mode === 'original'));
    // Small timeout to re-enable observer after DOM settles
    setTimeout(function() { _diffSwitching = false; }, 50);
}

/* =============================================
   ANALYZE BUTTON PULSE STATE
============================================= */
function updateAnalyzeBtnState() {
    var ta  = document.getElementById('studentWriting');
    var btn = document.getElementById('analyzeBtn');
    if (!ta || !btn) return;
    var hasText = ta.value.trim().length > 0;
    if (hasText && !btn.disabled) {
        btn.classList.add('btn-ready');
        btn.classList.add('pulse-ready');
    } else {
        btn.classList.remove('btn-ready');
        btn.classList.remove('pulse-ready');
    }
}

/* =============================================
   RESULTS SLIDE-IN ANIMATION
============================================= */
function triggerResultsSlideIn() {
    var panel = document.getElementById('studentPanel');
    if (!panel) return;
    panel.classList.remove('slide-in');
    // Force reflow
    void panel.offsetWidth;
    panel.classList.add('slide-in');
}


var PENDING_PORTFOLIO_SYNC_KEY = 'wft_pending_portfolio_sync_v1';
var pendingPortfolioSync = null;
var pendingPortfolioSyncPersistence = '';
var activePortfolioReassessmentSource = null;
var lastSyncedPortfolioSessionSignature = "";

function getActivePortfolioStudentName() {
    var select = document.getElementById("studentSelect");
    return String((select ? select.value : selectedStudent) || "").trim();
}

function captureCurrentWritingContext() {
    var studentName = getActivePortfolioStudentName();
    if (activePortfolioReassessmentSource && activePortfolioReassessmentSource.sourceStudentName !== studentName) {
        activePortfolioReassessmentSource = null;
    }
    return {
        studentName: studentName,
        studentId: wftStudentId(studentName) || undefined,
        writingText: String((document.getElementById("studentWriting") || {}).value || ""),
        images: getSessionImagePayloads(),
        primaryImage: selectedImageDataUrl || "",
        reassessmentSource: activePortfolioReassessmentSource ? cloneWftJson(activePortfolioReassessmentSource) : null
    };
}

function isCurrentWritingContext(context) {
    return !!context && JSON.stringify(context) === JSON.stringify(captureCurrentWritingContext());
}

function getCurrentPortfolioSessionSignature() {
    var student = getActivePortfolioStudentName();
    if (!latestAnalysisData || !student || !isCurrentWritingContext(latestAnalysisData.inputContext)) return "";
    if (latestAnalysisData.portfolioSessionId) return latestAnalysisData.portfolioSessionId;
    var writingEl = document.getElementById("studentWriting");
    var writingText = writingEl ? String(writingEl.value || "") : "";
    var createdFrom = {
        studentName: student,
        writingText: writingText,
        images: latestAnalysisData.inputContext.images,
        overall: latestAnalysisData.overall,
        categoryScores: latestAnalysisData.categoryScores || {},
        correctedStory: latestAnalysisData.correctedStory || ""
    };
    return getWftHash(createdFrom);
}

function prepareCurrentAnalysisForPortfolioSync() {
    if (getPendingPortfolioSync()) return true;
    if (!latestAnalysisData || !isCurrentWritingContext(latestAnalysisData.inputContext)) return false;
    var signature = getCurrentPortfolioSessionSignature();
    if (latestAnalysisData.removedFromPortfolio || (signature && lastSyncedPortfolioSessionSignature === signature)) return false;
    saveCurrentSessionToPortfolio(latestAnalysisData);
    return !!getPendingPortfolioSync();
}

function loadPendingPortfolioSyncFromStorage() {
    var raw = wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY);
    if (!raw) return null;
    try {
        var parsed = JSON.parse(raw);
        if (!parsed || !parsed.studentName || !parsed.sessionData) return null;
        pendingPortfolioSyncPersistence = hasMissingPendingPortfolioPhotos(parsed) ? 'missing-photos' : 'full';
        return parsed;
    } catch (e) {
        return null;
    }
}

function hasMissingPendingPortfolioPhotos(pending) {
    var images = pending && pending.sessionData && pending.sessionData.images;
    return Array.isArray(images) && images.some(function(image) {
        return image && image.dataUrlRemovedForStorage && !image.driveFileId && !image.dataUrl;
    });
}

function updatePendingPortfolioPersistenceNotice(pending) {
    var message = '';
    if (pending) {
        if (hasMissingPendingPortfolioPhotos(pending)) {
            message = 'Some photos could not be recovered. Reattach the photos and analyze again before syncing. Your writing is still available.';
        } else if (pendingPortfolioSyncPersistence === 'photos-in-tab') {
            message = 'Writing saved in this browser. Photos are only in this tab. Sync to Portfolio before closing or reloading.';
        } else if (pendingPortfolioSyncPersistence === 'memory') {
            message = 'Writing and photos are only in this tab. Keep it open and retry Sync to Portfolio, or download Emergency Backup.';
        }
    }
    ['syncPortfolioBtnTop', 'syncPortfolioBtnBottom'].forEach(function(id) {
        var button = document.getElementById(id);
        var notice = document.getElementById(id + 'PersistenceNotice');
        if (!notice && message && button) {
            notice = document.createElement('p');
            notice.id = id + 'PersistenceNotice';
            notice.setAttribute('role', 'alert');
            button.parentNode.insertAdjacentElement('afterend', notice);
        }
        if (notice) { notice.textContent = message; notice.hidden = !message; }
    });
}

function stripPendingPortfolioImageDataUrls(pending) {
    if (!pending || !pending.sessionData) return pending;
    var cleaned = cloneWftJson(pending);
    if (cleaned.sessionData && Array.isArray(cleaned.sessionData.images)) {
        cleaned.sessionData.images.forEach(function(image) {
            if (!image) return;
            if (image.dataUrl) {
                image.dataUrl = '';
                image.dataUrlRemovedForStorage = true;
            }
            if (image.originalDataUrl) delete image.originalDataUrl;
            if (image.extractedText) delete image.extractedText;
        });
    }
    return cleaned;
}

var PENDING_CHANGED_NOTICE = 'The pending report changed or could not be checked. Copy unsaved writing and keep original photos before reloading this tab to review the latest report.';
function assertPendingOwner(pending) {
    var raw = wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY);
    if (!raw && (!pending || pendingPortfolioSyncPersistence === 'memory')) return raw;
    var stored = raw && JSON.parse(raw);
    if (!pending || !stored || !stored.sessionData || stored.studentName !== pending.studentName
        || stored.studentId !== pending.studentId || stored.sessionData.studentId !== pending.sessionData.studentId
        || stored.ownerGeneration !== pending.ownerGeneration || stored.detached !== pending.detached
        || stored.ownerConfirmedAt !== pending.ownerConfirmedAt
        || stored.sessionData.originalText !== pending.sessionData.originalText
        || stableStringify(stored.replaceSource) !== stableStringify(pending.replaceSource)
        || stored.sessionData.overall !== pending.sessionData.overall
        || stableStringify(stored.sessionData.assessment) !== stableStringify(pending.sessionData.assessment)
        || stableStringify(stored.sessionData.categoryScores) !== stableStringify(pending.sessionData.categoryScores)
        || stableStringify(stored.sessionData.feedbackSummary) !== stableStringify(pending.sessionData.feedbackSummary)
        || stableStringify(stored.sessionData.detailedFeedback) !== stableStringify(pending.sessionData.detailedFeedback)
        // Saving a dated copy can fill in a missing or invalid legacy date in memory.
        || (stored.sessionData.createdAt !== pending.sessionData.createdAt &&
            (!stored.sessionData.id || (stored.sessionData.createdAt && !isNaN(Date.parse(stored.sessionData.createdAt)))))
        || stored.sessionData.id !== pending.sessionData.id || stored.signature !== pending.signature) {
        throw new Error('Pending report changed in another tab. Review that report before saving.');
    }
    return raw;
}

function ensurePendingPortfolioIdentity(pending) {
    var session = pending.sessionData;
    var raw = assertPendingOwner(pending);
    if (session.id) return;
    if (hasMissingPendingPortfolioPhotos(pending)) throw new Error(PENDING_CHANGED_NOTICE);

    // Keep the live photos and the quota-stripped copy separate. Publish the
    // identity in memory only after the same stored report accepts it.
    var stored = raw && JSON.parse(raw);
    var expected = pendingPortfolioSyncPersistence === 'photos-in-tab' ? stripPendingPortfolioImageDataUrls(pending) : pending;
    if (stored && JSON.stringify(stored) !== JSON.stringify(expected)) throw new Error(PENDING_CHANGED_NOTICE);
    var normalized = Object.assign({}, session);
    normalizeWftSessionDate(normalized);
    if (pendingNeedsRecovery(Object.assign({}, pending, { sessionData: normalized }))) throw new Error(PENDING_CHANGED_NOTICE);
    var identity = { id: normalized.id, createdAt: normalized.createdAt };
    if (normalized.createdAtInferred) identity.createdAtInferred = true;
    if (stored) Object.assign(stored.sessionData, identity);
    var next = stored && JSON.stringify(stored);
    if (pending !== pendingPortfolioSync || wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY) !== raw) throw new Error(PENDING_CHANGED_NOTICE);
    if (stored) wftLocal.setItem(PENDING_PORTFOLIO_SYNC_KEY, next);
    Object.assign(session, identity);
}

function persistPendingPortfolioSync() {
    function writeChecked(value) {
        var raw = JSON.stringify(value);
        wftLocal.setItem(PENDING_PORTFOLIO_SYNC_KEY, raw);
        if (wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY) !== raw) throw new Error(PENDING_CHANGED_NOTICE);
    }
    function persistWithoutEmbeddedPhotos() {
        try {
            // Keep the full in-memory photos available for the pending Drive upload.
            // shortcut: quota fallback cannot restore unuploaded photos after reload; add durable media storage if reload recovery is needed.
            var cleaned = stripPendingPortfolioImageDataUrls(pendingPortfolioSync);
            writeChecked(cleaned);
            pendingPortfolioSyncPersistence = hasMissingPendingPortfolioPhotos(cleaned) ? 'photos-in-tab' : 'full';
        } catch (e2) {
            wftDebugError('Pending portfolio save retry also failed:', e2);
            updatePendingPortfolioPersistenceNotice(pendingPortfolioSync);
            throw e2;
        }
    }

    if (pendingPortfolioSync && pendingPortfolioSync.studentName && pendingPortfolioSync.sessionData) {
        pendingPortfolioSyncPersistence = 'memory';
        try {
            writeChecked(pendingPortfolioSync);
            pendingPortfolioSyncPersistence = hasMissingPendingPortfolioPhotos(pendingPortfolioSync) ? 'missing-photos' : 'full';
        } catch (e) {
            wftDebugWarn('Pending portfolio save exceeded localStorage; saving without embedded image data.', e);
            persistWithoutEmbeddedPhotos();
        }
    } else {
        wftLocal.removeItem(PENDING_PORTFOLIO_SYNC_KEY);
        pendingPortfolioSyncPersistence = '';
    }
    updatePendingPortfolioPersistenceNotice(pendingPortfolioSync);
    return pendingPortfolioSyncPersistence === 'full';
}

function getPendingPortfolioSync() {
    if (!pendingPortfolioSync) {
        pendingPortfolioSync = loadPendingPortfolioSyncFromStorage();
    }
    return pendingPortfolioSync;
}

// A different tab may have finished the save. Never delete a shared record
// or discard a local-only report in response to a storage notification.
function reconcilePeerSave() {
    var pending = pendingPortfolioSync;
    if (!pending || wftWorkspaceLocked ||
        pendingPortfolioSyncPersistence === 'memory' || pending.detached) return;
    if (manualSyncInProgress || isAnalyzing) {
        clearTimeout(reconcilePeerSave.retry);
        reconcilePeerSave.retry = setTimeout(reconcilePeerSave, 250);
        return;
    }
    try {
        var session = pending.sessionData;
        var name = pending.studentName;
        if (!session || !session.id || !session.createdAt || pending.signature !== session.id ||
            pending.ownerGeneration !== writingOwnerGeneration(name)) return;
        var raw = wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY);
        if (raw && JSON.parse(raw).sessionData.id === session.id) return;
        var record = getLocalPortfolioSnapshot()[name];
        if (!record || !record.sessions.some(function(saved) {
            return saved.id === session.id && saved.createdAt === session.createdAt &&
                saved.originalText === session.originalText;
        })) return;
        var next = raw ? loadPendingPortfolioSyncFromStorage() : null;
        if (raw && !next) return;
        var uploading = !!wftLocal.getItem('wft_portfolio_upload');
        pendingPortfolioSync = next;
        if (!next) pendingPortfolioSyncPersistence = '';
        if (latestAnalysisData && latestAnalysisData.portfolioSessionId === session.id) {
            lastSyncedPortfolioSessionSignature = session.id;
        }
        var focused = document.getElementById('pendingReview').contains(document.activeElement) ||
            document.activeElement.id === 'syncPortfolioBtnBottom';
        updateSyncPortfolioButtonState();
        if (!next) {
            document.getElementById('reportEmptyState').textContent = name + ' · Saved in another tab. Open Portfolio to review the writing.';
            setDriveSyncStatus('', uploading ? 'Saved in another tab. Check Drive sync there.' : 'Saved in another tab.');
            if (focused) document.getElementById('portfolioTabBtn').focus();
        }
    } catch (error) { wftDebugWarn('Could not verify the other tab’s save. Keeping the report.', error); }
}

function clearPendingPortfolioSync() {
    assertPendingOwner(pendingPortfolioSync);
    wftLocal.removeItem(PENDING_PORTFOLIO_SYNC_KEY);
    // A read fault after successful removal cannot undo a verified write.
    // Detect a no-op remove without relying on a second getItem.
    if (wftLocal.keys().includes(PENDING_PORTFOLIO_SYNC_KEY)) throw new Error(PENDING_CHANGED_NOTICE);
    pendingPortfolioSync = null;
    pendingPortfolioSyncPersistence = '';
    try { updateSyncPortfolioButtonState(); }
    catch (e) { wftDebugError('Pending writing cleared, but sync button refresh failed:', e); }
}

function updateSyncPortfolioButtonState(history) {
    var pending = getPendingPortfolioSync();
    updatePendingPortfolioPersistenceNotice(pending);
    var hasAnalysis = !!latestAnalysisData;
    var activeStudent = getActivePortfolioStudentName();
    var currentSignature = getCurrentPortfolioSessionSignature();
    var removed = hasAnalysis && latestAnalysisData.removedFromPortfolio;
    var ids = ['syncPortfolioBtnTop', 'syncPortfolioBtnBottom'];
    var needsRecovery = pendingRecoveryReason(pending, true, history);
    for (var i = 0; i < ids.length; i++) {
        var btn = document.getElementById(ids[i]);
        if (!btn) continue;
        var label = btn.querySelector('.sync-label');
        if (needsRecovery) {
            btn.disabled = true;
            btn.classList.remove('btn-ready', 'is-syncing', 'synced-done');
            if (label) label.textContent = needsRecovery === 'source' ? 'Review reassessment first' : 'Review previous report first';
        } else if (isAnalyzing && !manualSyncInProgress) {
            btn.disabled = true;
        } else if (!pending && !wftSyncState.pendingPortfolioPush && !wftSyncState.portfolioNeedsApproval &&
            hasAnalysis && latestAnalysisData.cacheMissing && !manualSyncInProgress) {
            btn.classList.remove('synced-done', 'is-syncing', 'btn-ready');
            btn.disabled = true;
            if (label) label.textContent = 'Portfolio copy unavailable';
        } else if ((pending || wftSyncState.pendingPortfolioPush || wftSyncState.portfolioNeedsApproval) && !manualSyncInProgress) {
            btn.classList.remove('synced-done', 'is-syncing');
            btn.classList.add('btn-ready');
            btn.disabled = false;
            if (label) label.textContent = !pending && removed ? 'Sync removal to Drive' : pending || hasAnalysis ? 'Save portfolio & sync Drive' : 'Sync saved changes to Drive';
        } else if (manualSyncInProgress) {
            btn.classList.remove('btn-ready', 'synced-done');
            btn.classList.add('is-syncing');
            btn.disabled = true;
            if (label) label.textContent = 'Syncing...';
        } else if (removed) {
            btn.classList.remove('btn-ready', 'is-syncing', 'synced-done');
            btn.disabled = true;
            if (label) label.textContent = 'Removed from portfolio';
        } else if (hasAnalysis && activeStudent && currentSignature && lastSyncedPortfolioSessionSignature !== currentSignature) {
            btn.classList.remove('synced-done', 'is-syncing');
            btn.classList.add('btn-ready');
            btn.disabled = false;
            if (label) label.textContent = 'Save portfolio & sync Drive';
        } else if (hasAnalysis && !activeStudent) {
            btn.classList.remove('btn-ready', 'is-syncing', 'synced-done');
            btn.disabled = true;
            if (label) label.textContent = 'Unassigned • No portfolio save';
        } else if (hasAnalysis && currentSignature && lastSyncedPortfolioSessionSignature === currentSignature) {
            btn.classList.remove('btn-ready', 'is-syncing');
            btn.classList.add('synced-done');
            btn.disabled = true;
            if (label) label.textContent = 'Synced';
        } else {
            btn.classList.remove('btn-ready', 'is-syncing', 'synced-done');
            btn.disabled = true;
            if (label) label.textContent = 'Analyze First';
        }
    }
    if (typeof refreshTeacherWorkflow === 'function') refreshTeacherWorkflow(needsRecovery);
}

function commitPendingPortfolioReplacement(pending) {
    if (!pending || !pending.studentName || !pending.sessionData || !pending.replaceSource) return false;
    var source = pending.replaceSource || {};
    var sourceStudent = source.sourceStudentName || source.studentName || "";
    var sourceSessionId = source.sourceSessionId || source.sessionId || "";
    var targetStudent = pending.studentName;
    var newSession = pending.sessionData;
    if (!sourceStudent || !sourceSessionId || !targetStudent || !newSession) return false;

    var portfolio = getPortfolioData();
    var sourceData = portfolio[sourceStudent];
    var sourceSessions = sourceData && Array.isArray(sourceData.sessions) ? sourceData.sessions : [];
    var replaceIndex = findPortfolioSessionIndex(sourceSessions, sourceSessionId);
    if (replaceIndex < 0) return false;
    var oldSession = sourceSessions[replaceIndex];

    if (sourceStudent === targetStudent) {
        sourceSessions[replaceIndex] = newSession;
    } else {
        if (!portfolio[targetStudent]) portfolio[targetStudent] = { sessions: [] };
        sourceSessions.splice(replaceIndex, 1);
        portfolio[targetStudent].sessions = retainWftStudentSessions(targetStudent, portfolio[targetStudent].sessions, newSession);
    }

    var deletions;
    var oldSessionId = oldSession.id || oldSession.createdAt || sourceSessionId;
    if (sourceStudent !== targetStudent || String(oldSessionId) !== String(newSession.id || newSession.createdAt || "")) {
        deletions = getDeletionsData();
        recordSessionDeletion(sourceStudent, oldSessionId, deletions, oldSession);
    }
    saveWftStudentChange({ portfolio: portfolio, deletions: deletions });
    try { renderStudentPortfolio(); } catch (e) { wftDebugError('Portfolio saved, but portfolio rendering failed:', e); }
    return true;
}

function verifyCommittedSession(pending, workspace) {
    if (workspace !== wftStoragePrefix || wftWorkspaceLocked || !wftSessionCurrent()) throw new Error(PENDING_CHANGED_NOTICE);
    var name = pending.studentName, expected = pending.sessionData;
    var owner = checkedStudentId(name, [pending.studentId, expected.studentId, wftStudentId(name)]);
    var portfolio = JSON.parse(wftLocal.getItem('wft_portfolio') || '{}');
    var record = portfolio[name];
    var matches = record && record.sessions.filter(function(session) { return session.id === expected.id; });
    if (!matches || !matches.length) return false;
    if (matches.length !== 1 || (owner && (record.studentId !== owner || matches[0].studentId !== owner))) {
        throw studentIdentityConflict(name);
    }
    var saved = matches[0];
    if (saved.originalText !== expected.originalText || saved.overall !== expected.overall ||
        stableStringify(saved.assessment) !== stableStringify(expected.assessment) ||
        (expected.createdAt && saved.createdAt !== expected.createdAt) ||
        stableStringify(saved.categoryScores || {}) !== stableStringify(expected.categoryScores || {}) ||
        stableStringify(saved.feedbackSummary) !== stableStringify(expected.feedbackSummary) ||
        stableStringify(saved.detailedFeedback) !== stableStringify(expected.detailedFeedback) ||
        saved.correctedPlainText !== expected.correctedPlainText) {
        throw new Error('Saved report did not match the pending report.');
    }
    return true;
}

// After a tab closes between the portfolio write and pending cleanup, a
// replacement can be complete even though its original is no longer present.
function replacementAlreadySaved(pending, deletions, name, id) {
    var marker = deletions.deletedSessions[getDeletedSessionKey(name, id)];
    return !!marker && marker.studentName === name && marker.sessionId === id &&
        (!marker.studentId || marker.studentId === wftStudentId(name)) &&
        verifyCommittedSession(pending, wftStoragePrefix);
}

function commitPendingPortfolioSync(expectedPending) {
    if (typeof wftReports !== 'undefined' && wftReports) return wftReports.savePending(arguments.length ? expectedPending : getPendingPortfolioSync(), arguments[1]);
    var pending = getPendingPortfolioSync();
    if (arguments.length && pending !== expectedPending) return false;
    if (!pending || !pending.studentName || !pending.sessionData) return false;
    if (typeof pendingNeedsRecovery === 'function' && pendingNeedsRecovery(pending)) return false;
    var previous;
    try {
        if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        preflightWftRequiredStorage();
        if (hasMissingPendingPortfolioPhotos(pending)) {
            updatePendingPortfolioPersistenceNotice(pending);
            return false;
        }
        requireStudentName(pending.studentName);
        var workspace = wftStoragePrefix;
        ensurePendingPortfolioIdentity(pending);
        previous = { wft_portfolio: wftLocal.getItem('wft_portfolio'), wft_deletions: wftLocal.getItem(WFT_DELETIONS_STORAGE_KEY) };
        var pendingRaw = wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY);
        // A same-ID reassessment deliberately replaces different saved content.
        var source = pending.replaceSource;
        var inPlace = source && (source.sourceStudentName || source.studentName) === pending.studentName &&
            (source.sourceSessionId || source.sessionId) === pending.sessionData.id;
        if (inPlace || !verifyCommittedSession(pending, workspace)) {
            if (pending.replaceSource) {
                if (!commitPendingPortfolioReplacement(pending)) return false;
            } else {
                saveStudentSession(pending.studentName, pending.sessionData);
            }
        }
        if (getPendingPortfolioSync() !== pending ||
            wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY) !== pendingRaw ||
            !verifyCommittedSession(pending, workspace)) throw new Error(PENDING_CHANGED_NOTICE);
        var signature = pending.signature || getCurrentPortfolioSessionSignature();
        clearPendingPortfolioSync();
        lastSyncedPortfolioSessionSignature = signature;
        return true;
    } catch (e) {
        // A failed pending clear must not leave a saved copy that would be appended again on retry.
        if (previous && !restoreWftStudentChangeStorage(previous)) {
            wftStudentChangeRecovery = previous;
            e = getWftStudentChangeRecoveryError();
        }
        wftDebugError('saveStudentSession failed during pending portfolio commit:', e);
        if (e.wftStudentChangeRecovery) alert(e.message);
        wftSyncLog("[WFT Sync] pending portfolio commit failed", {
            name: e && e.name ? e.name : '',
            message: e && e.message ? e.message : String(e),
            stack: e && e.stack ? e.stack : ''
        });
        return false;
    }
}
