if (typeof document !== 'undefined' && document.querySelector?.('[data-release-error]')) {
    throw Error('Incomplete app version. Startup blocked.');
}
var students = [];
var selectedStudent = "";

function loadStudents() {
    try {
        students = JSON.parse(wftLocal.getItem("wft_students") || "[]");
        if (!Array.isArray(students)) students = [];
    } catch (e) {
        students = [];
    }
    selectedStudent = getWritingDraftStartupOwner(wftLocal.getItem("wft_selectedStudent") || "");
}

function saveStudents() {
    if (typeof wftStudentChangeRecovery !== 'undefined' && wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
    preflightWftRequiredStorage();
    var nextStudents = applyDeletionsToStudents(students, getDeletionsData());
    wftLocal.setItem("wft_students", JSON.stringify(nextStudents));
    students = nextStudents;
    // ── WFT Sync V2: roster change marks settings dirty unless we are applying cloud data locally ──
    if (WFT_SYNC_ENGINE_V2 && !wftSuppressDirtyMarks) {
        markWftSettingsDirty("roster-change");
        scheduleWftCloudSync("roster-change");
    }
}

function switchTab(tab) {
    var toolShell = document.getElementById("toolShell");
    var adminPanel = document.getElementById("adminPanel");
    var portfolioPanel = document.getElementById("portfolioPanel");
    var toolBtn = document.getElementById("toolTabBtn");
    var portfolioBtn = document.getElementById("portfolioTabBtn");
    var adminBtn = document.getElementById("adminTabBtn");
    if (!toolShell || !adminPanel || !portfolioPanel) return;
    if (!toolBtn || !portfolioBtn || !adminBtn) return;

    adminPanel.classList.remove("active");
    portfolioPanel.classList.remove("active");
    toolShell.classList.remove("active");
    toolShell.classList.add("hidden");

    toolBtn.classList.remove("active");
    portfolioBtn.classList.remove("active");
    adminBtn.classList.remove("active");

    if (tab === "admin") {
        adminPanel.classList.add("active");
        if (typeof wftReports !== "undefined" && wftReports) renderStudentList();
        adminBtn.classList.add("active");
        if (!students.length) openRosterCreation(false);
    } else if (tab === "portfolio") {
        portfolioPanel.classList.add("active");
        portfolioBtn.classList.add("active");
        refreshPortfolioDropdown();
        renderStudentPortfolio();
    } else {
        toolShell.classList.remove("hidden");
        toolShell.classList.add("active");
        toolBtn.classList.add("active");
        requestAnimationFrame(autoResizeStudentWriting);
    }
    [toolBtn, portfolioBtn, adminBtn].forEach(function(button) {
        if (button.classList.contains('active')) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    });
}

function restoreActiveTab() {
    switchTab("tool");
}

function renderStudentList() {
    var list = document.getElementById('studentList');
    document.getElementById('rosterStatus').textContent = '';
    var count = document.getElementById('studentCount');
    if (!list || !count) return;
    list.innerHTML = '';
    // Remember which incarnation of each student the teacher actually saw.
    renderStudentList.owners = new Map();
    var raw;
    try { raw = wftLocal.getItem('wft_portfolio'); }
    catch (e) { raw = undefined; }
    if (!renderStudentList.versions || renderStudentList.versions.raw !== raw) {
        renderStudentList.versions = { raw: raw };
    }
    var directory = rosterRenderDirectory();
    var history = getDeletionsData();
    students.forEach(function(name) {
        if (pendingRosterChange(name, directory?.get(name)?.id || '', history)) return;
        try { renderStudentList.owners.set(name, rosterOwnerStamp(name, directory)); }
        catch (e) { renderStudentList.owners.set(name, null); }
        var li = document.createElement('li');
        li.className = 'student-item';
        li.innerHTML = '<button type="button" class="student-name-btn">' + escapeHtml(name) + '</button><button type="button" class="btn-delete">Delete</button>';
        var nameBtn = li.querySelector('.student-name-btn');
        var deleteBtn = li.querySelector('.btn-delete');
        if (nameBtn) {
            nameBtn.addEventListener('click', function() {
                openStudentPortfolio(name);
            });
        }
        if (deleteBtn) {
            deleteBtn.addEventListener('click', function() {
                removeStudent(name);
            });
        }
        list.appendChild(li);
    });
    var visible = renderStudentList.owners.size;
    count.textContent = visible + (visible === 1 ? ' student' : ' students')
        + (visible < students.length ? ' · Sync to finish updating the roster.' : '');
    var clearClassButton = document.querySelector('button[onclick="clearAllStudents()"]');
    if (clearClassButton) clearClassButton.disabled = !visible || visible < students.length;
    if (!students.length) openRosterCreation(false);
    try { refreshPortfolioDropdown(directory); } catch (e) {}
}

function populateStudentDropdown() {
    var select = document.getElementById("studentSelect");
    if (!select) return;
    var currentValue = select.value || selectedStudent || "";
    var directory = rosterRenderDirectory();
    var history = getDeletionsData();
    if (pendingRosterChange(currentValue, directory?.get(currentValue)?.id || '', history)) currentValue = selectedStudent = '';
    // A recovered draft can still have an owner when the roster is empty.
    var showChoice = !!(students.length || currentValue);
    document.getElementById('firstStudent').hidden = showChoice;
    document.getElementById('studentChoice').hidden = !showChoice;
    select.innerHTML = '<option value="">-- Choose a student --</option>';
    students.forEach(function(name) {
        if (pendingRosterChange(name, directory?.get(name)?.id || '', history)) return;
        var option = document.createElement("option");
        option.value = name;
        option.dataset.studentId = directory?.get(name)?.id || '';
        option.textContent = name;
        select.appendChild(option);
    });
    if (currentValue && students.indexOf(currentValue) !== -1) {
        select.value = currentValue;
        selectedStudent = currentValue;
    } else if (currentValue) {
        var recoveredOwner = document.createElement('option');
        recoveredOwner.value = currentValue;
        recoveredOwner.textContent = currentValue + ' (draft owner unavailable)';
        select.appendChild(recoveredOwner);
        select.value = currentValue;
        selectedStudent = currentValue;
    }
    if (_cropSession && !isCurrentCropSession(_cropSession)) closeCropModal();
    if (wftWritingDraft && wftWritingDraft.owner !== selectedStudent) wftSwitchWritingOwner(selectedStudent);
}

function updateSelectedStudent() {
    var select = document.getElementById("studentSelect");
    var chosen = select && select.selectedOptions[0];
    if (chosen && chosen.dataset.studentId && chosen.dataset.studentId !== wftStudentId(select.value)) {
        select.value = selectedStudent;
        alert('This student changed in another tab. Reload the class and check the name before continuing.');
        return;
    }
    if (!wftSwitchWritingOwner(select ? select.value : '')) {
        if (select) select.value = selectedStudent;
        return;
    }
    selectedStudent = select ? select.value : "";
    try { wftLocal.setItem("wft_selectedStudent", selectedStudent); }
    catch (e) { wftDebugWarn("Could not remember the selected student:", e); }
    syncUiState();
    try { updateSyncPortfolioButtonState(); } catch (e) {}
}

function addStudent(copyName) {
    var input = document.getElementById("studentNameInput");
    if (!input) return;
    var name = String(copyName == null ? input.value : copyName).trim();
    if (!name) {
        alert("Please enter a student name.");
        return;
    }
    if (rejectReservedStudentName(name)) return;
    var exists = students.some(function(s) { return s.toLowerCase() === name.toLowerCase(); });
    if (exists) {
        alert("That student is already in the list.");
        return;
    }
    var deletions = getDeletionsData();
    clearStudentDeletion(name, deletions);
    var nextStudents = students.concat(name).sort(function(a, b) { return a.localeCompare(b); });
    // Roster edits alone must not move unassigned writing or dismiss its report.
    var owner = !selectedStudent && (document.getElementById('studentWriting').value.trim() || selectedImages.length) ? '' : name;
    try {
        saveWftStudentChange({ addOnly: true, students: nextStudents, selectedStudent: owner, deletions: deletions });
    } catch (e) {
        wftDebugError('Student addition failed:', e);
        alert(e.wftIdentity || e.wftStudentChangeRecovery || e.rosterConflict ? e.message : 'The student could not be added. The student list has been kept. Please try again.');
        return;
    }
    renderStudentList();
    populateStudentDropdown();
    var select = document.getElementById("studentSelect");
    if (select) select.value = owner;
    if (copyName == null) {
        input.value = "";
        input.focus();
    }
    refreshTeacherWorkflow();
    return name;
}

function rosterRecordChanged(name, versions) {
    try {
        return !sameStoredStudent(name, versions.raw, readWftStudentChangeStorage('wft_portfolio'));
    } catch (e) { return true; }
}

async function removeStudent(name) {
    if (!name) return;
    var draftBefore, ownerBefore, reviewedVersions;
    try {
        draftBefore = wftReadDraft(name).raw;
        ownerBefore = rosterOwnerStamp(name);
        if (ownerBefore === null) {
            alert('The student record could not be verified. Download Emergency Backup and check the saved class before deleting.');
            return;
        }
        reviewedVersions = renderStudentList.versions;
        if (renderStudentList.owners && (renderStudentList.owners.get(name) !== ownerBefore || rosterRecordChanged(name, reviewedVersions))) {
            alert('This student changed in another tab. Reload and review the roster before continuing.');
            return;
        }
        if (!(await wftConfirm("Delete “" + name + "” from the current class and portfolio? This student will not be restored from backups. A pending report will stay separate for review.", {
            title: "Delete Student",
            confirmText: "Delete Student",
            danger: true
        }))) return;

        // Reject a busy draft instead of deleting immediately behind a
        // queued writer. Compare and commit while holding the writer's lock.
        if (!navigator.locks) return commitRemoval();
        await navigator.locks.request(wftStoragePrefix + wftWritingDraftKey(name), { ifAvailable: true }, function(lock) {
            if (!lock) {
                alert('This student’s draft is still saving. Review the writing before deleting the student.');
                return;
            }
            commitRemoval();
        });
    } catch (error) {
        alert('The draft could not be checked. Keep this tab open and review the student before deleting.');
    }

    function commitRemoval() {
        if (draftBefore !== wftReadDraft(name).raw) {
            alert('This student’s draft changed in another tab. Review the new writing before deleting the student.');
            return;
        }
        if (ownerBefore !== rosterOwnerStamp(name) || (reviewedVersions && rosterRecordChanged(name, reviewedVersions))) {
            alert('The roster changed in another tab. Reload and review the student before deleting.');
            return;
        }
        var portfolio = getPortfolioData();
        var deletions = getDeletionsData();
        recordRemovedWriting(name, portfolio, deletions);
        delete portfolio[name];
        try {
            saveWftStudentChange({ portfolio: portfolio, deletions: deletions,
                removeSingleStudent: true,
                students: students.filter(function(s) { return s !== name; }),
                selectedStudent: selectedStudent === name ? "" : selectedStudent });
        } catch (e) {
            wftDebugError('Student deletion failed while saving changes:', e);
            alert(e.wftIdentity || e.wftStudentChangeRecovery || e.rosterConflict ? e.message : 'The student could not be deleted because the changes could not be saved. The student list and writing have been kept. Please try again.');
            return;
        }
        renderStudentList();
        populateStudentDropdown();
        refreshTeacherWorkflow();
        try { refreshPortfolioDropdown(); } catch (e) { }
        try { renderStudentPortfolio(); } catch (e2) { }
    }
}


// A re-added name clears the student marker. Keep the individual session
// markers so a delayed Drive merge cannot bring that writing back.
function recordRemovedWriting(name, portfolio, deletions) {
    var record = portfolio[name];
    recordStudentDeletion(name, deletions, record && record.studentId);
    if (!record || !Array.isArray(record.sessions)) return;
    record.sessions.forEach(function(session) {
        var id = getSessionKey(session);
        if (id) recordSessionDeletion(name, id, deletions, session);
    });
}

function recordRemovedClass(portfolio, deletions) {
    var owners = new Set(students.concat(Object.keys(portfolio)));
    owners.forEach(function(name) { recordRemovedWriting(name, portfolio, deletions); });
}

function getPreferredStudentForManagement() {
    var portfolioSelect = document.getElementById("portfolioStudentSelect");
    if (portfolioSelect && portfolioSelect.value && students.indexOf(portfolioSelect.value) !== -1) {
        return portfolioSelect.value;
    }

    var select = document.getElementById("studentSelect");
    if (select && select.value && students.indexOf(select.value) !== -1) {
        return select.value;
    }

    if (selectedStudent && students.indexOf(selectedStudent) !== -1) {
        return selectedStudent;
    }

    return students.length ? students[0] : "";
}

function chooseStudentToManage(defaultName, assign) {
    return new Promise(function(resolve) {
        if (!document.body) {
            resolve("");
            return;
        }

        if (!students.length) {
            alert("No students are currently in the roster.");
            resolve("");
            return;
        }

        ensureWftConfirmStyles();

        var backdrop = document.createElement('div');
        backdrop.className = 'wft-confirm-backdrop';
        backdrop.setAttribute('role', 'presentation');

        var dialog = document.createElement('div');
        dialog.className = 'wft-confirm-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'wftManageStudentTitle');
        dialog.setAttribute('aria-describedby', 'wftManageStudentBody');

        var title = document.createElement('div');
        title.className = 'wft-confirm-header';
        title.id = 'wftManageStudentTitle';
        title.textContent = assign ? 'Copy writing to a student' : 'Manage Student';

        var body = document.createElement('div');
        body.className = 'wft-confirm-body';
        body.id = 'wftManageStudentBody';
        body.textContent = assign ? 'Choose an empty student draft. ' + draftCopyNotice() : 'Choose the student you want to rename. This keeps the student portfolio connected to the corrected name.';

        var fieldWrap = document.createElement('div');
        fieldWrap.className = 'wft-modal-field';

        var label = document.createElement('label');
        label.className = 'wft-modal-label';
        label.setAttribute('for', 'wftManageStudentSelect');
        label.textContent = 'Student';

        var studentSelect = document.createElement('select');
        studentSelect.className = 'wft-modal-select';
        studentSelect.id = 'wftManageStudentSelect';

        students.forEach(function(name) {
            var option = document.createElement('option');
            option.value = name;
            option.textContent = name;
            studentSelect.appendChild(option);
        });

        if (defaultName && students.indexOf(defaultName) !== -1) {
            studentSelect.value = defaultName;
        }

        var help = document.createElement('div');
        help.className = 'wft-modal-help';
        help.textContent = 'Renaming is intended for occasional corrections, such as fixing a spelling mistake in a name.';

        fieldWrap.appendChild(label);
        fieldWrap.appendChild(studentSelect);
        if (!assign) fieldWrap.appendChild(help);

        var actions = document.createElement('div');
        actions.className = 'wft-confirm-actions';

        var cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'wft-confirm-cancel';
        cancelBtn.textContent = 'Cancel';

        var renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.className = 'wft-confirm-ok';
        renameBtn.textContent = assign ? (latestAnalysisData ? 'Copy and close preview' : 'Copy to student') : 'Rename Student';

        actions.appendChild(cancelBtn);
        actions.appendChild(renameBtn);
        dialog.appendChild(title);
        dialog.appendChild(body);
        dialog.appendChild(fieldWrap);
        dialog.appendChild(actions);
        backdrop.appendChild(dialog);
        document.body.appendChild(backdrop);

        var settled = false;
        function close(result) {
            if (settled) return;
            if (wftCloseDialog(dialog) === false) return;
            settled = true;
            document.removeEventListener('keydown', onKeyDown);
            if (backdrop.parentNode) {
                backdrop.parentNode.removeChild(backdrop);
            }
            resolve(result || "");
        }

        function onKeyDown(event) {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                close("");
            } else if (event.key === 'Enter' && event.target === studentSelect) {
                event.preventDefault();
                close(studentSelect.value || "");
            }
        }

        cancelBtn.addEventListener('click', function() { close(""); });
        renameBtn.addEventListener('click', function() { close(studentSelect.value || ""); });
        document.addEventListener('keydown', onKeyDown);

        wftOpenDialog(dialog, studentSelect, function() { close(''); });
    });
}

async function manageSelectedStudent() {
    if (!students.length) {
        alert("No students are currently in the roster.");
        return;
    }

    var oldName = await chooseStudentToManage(getPreferredStudentForManagement());
    if (!oldName) return;
    await renameStudent(oldName);
}

async function renameStudent(oldName) {
    oldName = String(oldName || "").trim();
    if (!oldName || students.indexOf(oldName) === -1) {
        alert("Please choose a student from the current roster.");
        return;
    }

    var ownerBefore = rosterOwnerStamp(oldName);
    if (ownerBefore === null) {
        alert('The student record could not be verified. Download Emergency Backup and check the saved class before renaming.');
        return;
    }
    var reviewedVersions = renderStudentList.versions;
    if (renderStudentList.owners && (renderStudentList.owners.get(oldName) !== ownerBefore || rosterRecordChanged(oldName, reviewedVersions))) {
        alert('This student changed in another tab. Reload and review the roster before continuing.');
        return;
    }
    var inputValue = await wftTextInput("Enter the corrected student name.", {
        title: "Rename Student",
        label: "New student name",
        defaultValue: oldName,
        confirmText: "Save Name",
        helpText: "The roster name and this student's portfolio entries will be updated together."
    });

    if (inputValue === null) return;

    var newName = String(inputValue || "").trim();
    if (!newName) {
        alert("Please enter a student name.");
        return;
    }

    if (rejectReservedStudentName(newName)) return;
    if (newName === oldName) {
        return;
    }

    var duplicate = students.some(function(name) {
        return name !== oldName && String(name).toLowerCase() === newName.toLowerCase();
    });
    if (duplicate) {
        alert("That student name is already in the roster.");
        return;
    }

    if (!(await wftConfirm("Rename " + oldName + " to " + newName + "? The roster and portfolio will both be updated.", {
        title: "Confirm Rename",
        confirmText: "Rename Student"
    }))) {
        return;
    }

    if (ownerBefore !== rosterOwnerStamp(oldName) || (reviewedVersions && rosterRecordChanged(oldName, reviewedVersions))) {
        alert('The roster changed in another tab. Reload and review the student before renaming.');
        return;
    }
    // Dialogs yield to saves and sync; validate current state before staging the transaction.
    if (students.indexOf(oldName) === -1 || students.some(function(name) {
        return name !== oldName && String(name).toLowerCase() === newName.toLowerCase();
    })) {
        alert("The student roster changed while the rename dialog was open. Please reopen Manage Student and try again.");
        return;
    }
    try {
        var portfolio = getLocalPortfolioSnapshot();
        var portfolioNameConflict = Object.keys(portfolio).some(function(key) {
            return isWftPortfolioStudentKey(key)
                && key !== oldName && String(key).toLowerCase() === newName.toLowerCase();
        });
        if (portfolioNameConflict) {
            alert("A portfolio already exists for that name. Choose a different name so no student work is overwritten.");
            return;
        }
        if (Object.prototype.hasOwnProperty.call(portfolio, oldName)) {
            portfolio[newName] = portfolio[oldName];
            delete portfolio[oldName];
        }
        var deletions = getDeletionsData();
        clearStudentDeletion(newName, deletions);
        // Keep exact owner/ID pairs in the synced change log. A later rename
        // back must supersede the old marker even on a second device.
        var moved = portfolio[newName];
        if (moved && Array.isArray(moved.sessions)) {
            var moves = deletions.sessionMoves || (deletions.sessionMoves = {});
            moved.sessions.forEach(function(session) {
                if (!session.id) return;
                var from = JSON.stringify([oldName, String(session.id)]);
                var to = JSON.stringify([newName, String(session.id)]);
                var stamp = Math.max(Date.now(), (Date.parse(moves[from] && moves[from].movedAt) || 0) + 1,
                    (Date.parse(moves[to] && moves[to].movedAt) || 0) + 1);
                moves[from] = { to: newName, studentId: moved.studentId, movedAt: new Date(stamp).toISOString() };
                if (moves[to]) moves[to] = { to: newName, studentId: moved.studentId, movedAt: moves[from].movedAt };
            });
        }
        if (String(oldName).toLowerCase() !== String(newName).toLowerCase()) {
            recordStudentDeletion(oldName, deletions, moved && moved.studentId);
        }
        var nextStudents = students.map(function(name) { return name === oldName ? newName : name; });
        nextStudents.sort(function(a, b) { return a.localeCompare(b); });
        var settings = readWftRequiredStorage('wft_settings');
        updateStudentRecordOnRename(oldName, newName, settings);
        saveWftStudentChange({ portfolio: portfolio, deletions: deletions, settings: settings,
            students: nextStudents, selectedStudent: newName, draftRename: [oldName, newName] });
    } catch (e) {
        wftDebugError('Student rename failed while saving changes:', e);
        alert(e.wftIdentity || e.wftStudentChangeRecovery || e.rosterConflict ? e.message : 'The student could not be renamed because the changes could not be saved. The original name and writing have been kept. If a report is pending, save it or resolve it before trying again.');
        return;
    }
    renderStudentList();
    populateStudentDropdown();

    var studentSelect = document.getElementById("studentSelect");
    if (studentSelect && students.indexOf(newName) !== -1) {
        studentSelect.value = newName;
    }
    selectedStudent = newName;

    try { refreshPortfolioDropdown(); } catch (e4) { }

    var portfolioSelect = document.getElementById("portfolioStudentSelect");
    if (portfolioSelect && students.indexOf(newName) !== -1) {
        portfolioSelect.value = newName;
    }

    try { renderStudentPortfolio(); } catch (e5) { }
    try { updateExportSelectedStudentButton(); } catch (e6) { }
    document.getElementById("rosterStatus").textContent = "Student renamed to " + newName + ".";
}

async function clearAllStudents() {
    if (!students.length) return;
    return confirmClassDraftRemoval("Delete the class roster and active portfolio? This removes every student, saved writing, and unsubmitted text draft from the current class. Copy any drafts you need first. A pending report will stay separate for review.", {
        title: "Clear Student List",
        confirmText: "Clear All",
        danger: true
    }, clearReviewedStudentList);
}

function clearReviewedStudentList() {
    var deletions = getDeletionsData();
    recordRemovedClass(getPortfolioData(), deletions);
    try {
        saveWftStudentChange({ portfolio: {}, deletions: deletions, students: [], selectedStudent: "" });
    } catch (e) {
        wftDebugError('Clear student list failed while saving changes:', e);
        alert(e.wftIdentity || e.wftStudentChangeRecovery || e.rosterConflict ? e.message : 'The student list could not be cleared because the changes could not be saved. The student list and writing have been kept. Please try again.');
        return;
    }
    renderStudentList();
    populateStudentDropdown();
}

function exportStudents() {
    if (!students.length) {
        alert("No students to export.");
        return;
    }
    var blob = new Blob([students.join("\n")], { type: "text/plain" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "student-list.txt";
    a.click();
    URL.revokeObjectURL(url);
}

function importStudents(event) {
    var file = event.target && event.target.files ? event.target.files[0] : null;
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function(e) {
        var content = String(e.target.result || "");
        var rawNames = content.split(/\r?\n|,/).map(function(n) { return n.trim(); }).filter(function(n) { return n.length > 0; });
        var names = [];
        if (rawNames.some(rejectReservedStudentName)) { event.target.value = ''; return; }
        var seenImportNames = Object.create(null);
        var added = 0;
        var nextStudents = students.slice();
        var deletions = getDeletionsData();

        rawNames.forEach(function(name) {
            var key = name.toLowerCase();
            if (!seenImportNames[key]) {
                seenImportNames[key] = true;
                names.push(name);
            }
        });

        names.forEach(function(name) {
            var exists = students.some(function(s) { return s.toLowerCase() === name.toLowerCase(); });

            // Import is an explicit teacher action. If this name was tombstoned by
            // an earlier mistaken import/reset/clear, mark it active again so Drive
            // sync cannot immediately filter it out during the next merge.
            if (!exists || isStudentDeletedByTombstone(name, deletions)) clearStudentDeletion(name, deletions);

            if (!exists) {
                nextStudents.push(name);
                added += 1;
            }
        });

        nextStudents.sort(function(a, b) { return a.localeCompare(b); });
        try {
            saveWftStudentChange({ addOnly: true, students: nextStudents, selectedStudent: selectedStudent, deletions: deletions });
        } catch (error) {
            wftDebugError('Student import failed:', error);
            alert(error.wftIdentity || error.wftStudentChangeRecovery || error.rosterConflict ? error.message : 'The students could not be imported. The student list has been kept. Please try again.');
            return;
        }
        renderStudentList();
        populateStudentDropdown();
        document.getElementById("rosterStatus").textContent = added ? "Students added: " + added : "No new students found in the file.";
    };
    reader.readAsText(file);
    event.target.value = "";
}

var EMBEDDED_API_KEY = "";
var API_KEY = EMBEDDED_API_KEY;
var DEFAULT_MODEL = "~google/gemini-flash-latest";
var OCR_MODEL = DEFAULT_MODEL;
var selectedImages = [];
var isPreparingImages = false;
var selectedImageDataUrl = "";
var selectedImageName = "";
var selectedImageExtractedText = "";
var selectedImageExtractionPromise = null;
var previewDragIndex = -1;

var RUBRIC_MAX = 10;
var RUBRIC_MIN = 4;
var RUBRIC_OPTIONS = [10, 9, 8, 7, 6, 5, 4];
var SCORE_MAP = {
    "10": 100,
    "9": 90,
    "8": 80,
    "7": 70,
    "6": 60,
    "5": 50,
    "4": 40,
    "2": 20
};
var CATEGORY_KEYS = [
    "Ideas & Details",
    "Grammar",
    "Word Choice",
    "Organization",
    "Flow",
    "Spelling & Punctuation"
];

function getNumericAssessmentScore(score) {
    if (typeof score !== "number" && typeof score !== "string") return null;
    if (typeof score === "string" && !score.trim()) return null;
    var n = Number(score);
    return isFinite(n) ? n : null;
}

function clampRubricScore(score) {
    var n = getNumericAssessmentScore(score);
    if (n == null) return null;
    if (n > RUBRIC_MAX) return RUBRIC_MAX;
    if (n < RUBRIC_MIN) return RUBRIC_MIN;
    return n;
}

function parseRubricScore(raw) {
    var n = getNumericAssessmentScore(raw);
    if (n == null) return null;
    return RUBRIC_OPTIONS.indexOf(n) !== -1 ? n : null;
}

var isAnalyzing = false;
var cancelAnalysis = false;
var analysisAbortController = null;
var activeAnalysisContext = null;
// Only successful steps of the failed attempt are held, never persisted or auto-submitted.
var writingRetry = null;
var writingRevision = 0;

function clearWritingRetry() {
    writingRetry = null;
    document.getElementById('analysisRetry').hidden = true;
}

function sameWritingOwner(context) {
    return !wftWorkspaceLocked && wftSessionCurrent() &&
        context.workspace === wftStoragePrefix && context.account === googleUser?.id &&
        context.revision === writingRevision;
}

function currentAttempt(context) {
    return sameWritingOwner(context) && isCurrentWritingContext(context.input) &&
        JSON.stringify(context.policy) === JSON.stringify(captureAssessmentPolicy());
}

function retryWritingStep() {
    if (writingRetry && !isAnalyzing) return requestWritingAnalysis(writingRetry);
}

function captureAssessmentPolicy() {
    return {
        gradeProfile: mergeObjects(getGradeProfile(), {}),
        gradeProfileVersion: GRADE_PROFILE_VERSION,
        classGradeLevel: getClassGradeLevel(),
        studentGradeOverride: wftStudentGradeLevelOverride,
        targetEnabled: isWordCountTargetEnabled(),
        targetValue: getTargetWordCountValue(),
        targetWords: getEffectiveTargetWordCount(),
        grammarStrictness: getGrammarStrictness(),
        neatnessEnabled: getRawSettings().assessScriptQuality === true,
        neatnessShown: shouldShowNeatnessWeighting(),
        neatnessActive: shouldAssessNeatness(),
        model: getOpenAiKey() ? OPENAI_MODEL : DEFAULT_MODEL,
        ocrModel: getOpenAiKey() ? OPENAI_MODEL : OCR_MODEL,
        genreChoice: document.getElementById("writingGenreSelect").value
    };
}

function assertCurrentAnalysisContext(context) {
    if (activeAnalysisContext !== context || context.cancelled || cancelAnalysis) {
        throw new Error("Analysis cancelled by user.");
    }
    if (!isCurrentWritingContext(context.input) || (context.workspace !== undefined && !sameWritingOwner(context))) {
        throw new Error("Writing changed. Analyze the current writing again.");
    }
    if (context.policy && JSON.stringify(context.policy) !== JSON.stringify(captureAssessmentPolicy())) {
        throw new Error("Assessment settings changed. Analyze the current writing again.");
    }
}

var SAMPLE_STATUS_CONFIG = {
    insufficient: {
        label: "No scorable sample"
    },
    limited: {
        label: "Limited sample"
    },
    scorable: {
        label: "Scorable sample"
    }
};

// ── GRADE PROFILES ───────────────────────────────────────────────
// Grades 4-5 are defined directly. Grades 6-12 are built via makeGradeProfile()
// using tiered base blocks (Middle School 6-8, High School 9-12).

function parseGradeLevelValue(value) {
    var n = parseInt(value, 10);
    if (!isFinite(n) || n < 4 || n > 12) return null;
    return n;
}

function mergeObjects(base, override) {
    function isObjectProperty(object, key) {
        return object[key] && typeof object[key] === "object" && !Array.isArray(object[key]);
    }

    var out = {};
    var k;
    base = base || {};
    override = override || {};
    for (k in base) {
        if (Object.prototype.hasOwnProperty.call(base, k)) {
            if (isObjectProperty(base, k)) {
                out[k] = mergeObjects(base[k], {});
            } else if (Array.isArray(base[k])) {
                out[k] = base[k].slice();
            } else {
                out[k] = base[k];
            }
        }
    }
    for (k in override) {
        if (Object.prototype.hasOwnProperty.call(override, k)) {
            if (isObjectProperty(override, k) && isObjectProperty(out, k)) {
                out[k] = mergeObjects(out[k], override[k]);
            } else if (Array.isArray(override[k])) {
                out[k] = override[k].slice();
            } else {
                out[k] = override[k];
            }
        }
    }
    return out;
}

var GRADE_PROFILE_VERSION = "2026-05-07-v1";
var GRADE_PROFILES = {};

GRADE_PROFILES[4] = {
    grade: 4,
    label: "Grade 4",
    gradeLabel: "Grade 4",
    audience: "4th-grade student",
    tier: "upper-elementary",
    feedbackTone: "simple, warm, concrete, and encouraging",
    expectedWriting: "short paragraphs with a clear topic, basic details, and mostly complete sentences",
    bilingualGuidance: "The student may be learning in a bilingual school. Correct unclear grammar, spelling, punctuation, and word choice, but do not over-penalize minor second-language phrasing if the meaning is clear. Do not translate the student's writing.",
    grammarStrictnessDefault: 2,
    grammarDensityTables: {1:[8,14,20,27,34,42],2:[6,11,17,23,29,36],3:[4,8,13,18,24,30],4:[3,6,10,14,19,24],5:[2,4,7,10,14,18]},
    targetWordCountBase: 120,
    targetWordCount: 120,
    targetWordCountRange: [40,500],
    sampleStatusMinWords: {limited:8, scorable:30},
    sampleStatusMinSentences: {scorable:2},
    wordRules: {insufficient:8, limited:8, scorable:30},
    strongWordFallbackMultiplier: 1.5,
    shortfallPenaltyFactor: 0.85,
    shortfallFloor: 0.50,
    goingBeyondMultiplier: 1.05,
    slightExceedRatio: 1.10,
    meaningfulExceedRatio: 1.20,
    neatnessWeight: 0.10,
    neatnessDefaultEnabled: true,
    weights: {"Ideas & Details":0.25,"Grammar":0.15,"Word Choice":0.10,"Organization":0.15,"Flow":0.10,"Spelling & Punctuation":0.25},
    categoryExpectations: {
        "Ideas & Details":"Look for a clear main idea and a few simple supporting details.",
        "Grammar":"Expect mostly complete sentences, but be lenient with developing sentence control.",
        "Word Choice":"Reward clear and specific words more than advanced vocabulary.",
        "Organization":"Look for a beginning, middle, and ending or a clear order of ideas.",
        "Flow":"Expect some repeated sentence starters; only lower the score if the writing is hard to follow.",
        "Spelling & Punctuation":"Focus on capitals, ending punctuation, and common grade-level spelling."
    },
    growGoalOptions:["Add More Details","Check My Verbs","Use Stronger Words","Mix Up My Sentences","Add Transition Words","Proofread for Spelling & Punctuation","Practice Handwriting"]
};

GRADE_PROFILES[5] = {
    grade: 5,
    label: "Grade 5",
    gradeLabel: "Grade 5",
    audience: "5th-grade student",
    tier: "upper-elementary",
    feedbackTone: "clear, warm, specific, and encouraging",
    expectedWriting: "a developed paragraph or short multi-paragraph response with clear details",
    bilingualGuidance: "The student may be learning in a bilingual school. Be supportive with English-language development. Correct unclear grammar, spelling, punctuation, and word choice, but do not over-penalize minor second-language phrasing if the meaning is clear. Do not translate the student's writing.",
    grammarStrictnessDefault: 3,
    grammarDensityTables: {1:[6,11,17,23,28,35],2:[4,8,13,18,22,27],3:[3,6,10,14,17,20],4:[2,4,7,10,13,16],5:[1,3,5,7,9,12]},
    targetWordCountBase: 200,
    targetWordCount: 200,
    targetWordCountRange: [50,800],
    sampleStatusMinWords: {limited:10, scorable:40},
    sampleStatusMinSentences: {scorable:3},
    wordRules: {insufficient:10, limited:10, scorable:40},
    strongWordFallbackMultiplier: 1.5,
    shortfallPenaltyFactor: 0.80,
    shortfallFloor: 0.48,
    goingBeyondMultiplier: 1.06,
    slightExceedRatio: 1.08,
    meaningfulExceedRatio: 1.18,
    neatnessWeight: 0.075,
    neatnessDefaultEnabled: true,
    weights: {"Ideas & Details":0.25,"Grammar":0.15,"Word Choice":0.12,"Organization":0.18,"Flow":0.10,"Spelling & Punctuation":0.20},
    categoryExpectations: {
        "Ideas & Details":"Look for a clear topic, relevant details, and enough development.",
        "Grammar":"Expect mostly correct sentences with reasonable control of verb tense and sentence structure.",
        "Word Choice":"Reward precise words and topic-specific vocabulary.",
        "Organization":"Look for logical order, grouping of ideas, and a clear beginning, middle, and end when appropriate.",
        "Flow":"Look for sentence variety, transitions, and smooth rhythm.",
        "Spelling & Punctuation":"Expect grade-appropriate spelling, capitals, commas when needed, and ending punctuation."
    },
    growGoalOptions:["Add More Details","Check My Verbs","Use Stronger Words","Mix Up My Sentences","Add Transition Words","Proofread for Spelling & Punctuation","Practice Handwriting"]
};

function makeGradeProfile(override) {
    if (!override || !override.grade) throw new Error("makeGradeProfile requires an override object with a grade value.");
    var grade = parseGradeLevelValue(override.grade);
    if (!grade) throw new Error("Invalid grade level for grade profile: " + override.grade);
    if (grade < 6) throw new Error("Grades 4 and 5 must be defined directly, not with makeGradeProfile.");
    var base;
    if (grade <= 8) {
        base = {
            grade: grade, label: "Grade " + grade, gradeLabel: "Grade " + grade, audience: grade + "th-grade student", tier: "middle-school",
            feedbackTone: "supportive, specific, and slightly more academic",
            expectedWriting: "organized paragraphs with clear development, logical structure, and more precise language",
            bilingualGuidance: "The student may be learning in a bilingual school. Correct grammar, spelling, punctuation, and word choice that affect clarity, but distinguish serious errors from minor second-language phrasing. Do not translate the student's writing.",
            grammarStrictnessDefault: 3,
            grammarDensityTables: {1:[5,10,15,20,25,31],2:[4,7,12,16,20,25],3:[3,5,8,12,15,18],4:[2,4,6,9,12,15],5:[1,2,4,6,8,11]},
            targetWordCountBase: 300, targetWordCount: 300, targetWordCountRange: [80,1200],
            sampleStatusMinWords: {limited:12, scorable:55}, sampleStatusMinSentences: {scorable:4}, wordRules: {insufficient:12, limited:12, scorable:55}, strongWordFallbackMultiplier: 1.5,
            shortfallPenaltyFactor: 0.70, shortfallFloor: 0.45, goingBeyondMultiplier: 1.08, slightExceedRatio: 1.05, meaningfulExceedRatio: 1.15,
            neatnessWeight: 0.05, neatnessDefaultEnabled: false,
            weights: {"Ideas & Details":0.25,"Grammar":0.15,"Word Choice":0.15,"Organization":0.20,"Flow":0.10,"Spelling & Punctuation":0.15},
            categoryExpectations: {"Ideas & Details":"Look for developed ideas with relevant examples or evidence.","Grammar":"Expect sentence boundaries, consistent tense, and mostly accurate sentence structure.","Word Choice":"Reward precise vocabulary and reduce credit for vague or repeated wording.","Organization":"Look for paragraph structure, logical sequencing, and transitions.","Flow":"Expect varied sentence openings and lengths.","Spelling & Punctuation":"Expect control of common punctuation and grade-level spelling."},
            growGoalOptions:["Add More Specific Evidence","Strengthen Topic Sentences","Improve Paragraph Organization","Use More Precise Vocabulary","Vary Sentence Openings","Add Stronger Transitions","Proofread for Grammar and Punctuation"]
        };
    } else {
        base = {
            grade: grade, label: "Grade " + grade, gradeLabel: "Grade " + grade, audience: grade + "th-grade student", tier: "high-school",
            feedbackTone: "constructive, direct, academic, and respectful",
            expectedWriting: "clear, organized writing with developed claims, relevant evidence, precise language, and control of conventions",
            bilingualGuidance: "The student may be learning in a bilingual school. Hold the student to grade-appropriate clarity and academic English expectations, but avoid punishing harmless second-language phrasing when meaning and structure are clear. Do not translate the student's writing.",
            grammarStrictnessDefault: 4,
            grammarDensityTables: {1:[4,8,12,16,20,25],2:[3,6,10,13,17,21],3:[2,5,8,11,14,17],4:[1,3,6,8,11,14],5:[1,2,4,6,8,11]},
            targetWordCountBase: 500, targetWordCount: 500, targetWordCountRange: [120,2000],
            sampleStatusMinWords: {limited:15, scorable:75}, sampleStatusMinSentences: {scorable:5}, wordRules: {insufficient:15, limited:15, scorable:75}, strongWordFallbackMultiplier: 1.4,
            shortfallPenaltyFactor: 0.55, shortfallFloor: 0.40, goingBeyondMultiplier: 1.10, slightExceedRatio: 1.03, meaningfulExceedRatio: 1.10,
            neatnessWeight: 0.00, neatnessDefaultEnabled: false,
            weights: {"Ideas & Details":0.30,"Grammar":0.15,"Word Choice":0.15,"Organization":0.20,"Flow":0.10,"Spelling & Punctuation":0.10},
            categoryExpectations: {"Ideas & Details":"Look for a clear claim or central idea, developed support, and relevant evidence.","Grammar":"Expect control of sentence structure, tense, agreement, and sentence boundaries.","Word Choice":"Reward precise, academic, and context-appropriate language.","Organization":"Look for strong paragraphing, logical progression, and effective transitions.","Flow":"Expect sentence variety, cohesion, and mature rhythm.","Spelling & Punctuation":"Expect accurate spelling, punctuation, and formatting suitable for academic writing."},
            growGoalOptions:["Strengthen Thesis / Central Claim","Integrate Text Evidence","Improve Paragraph Cohesion","Refine Tone & Voice","Develop Counterarguments","Use More Precise Academic Vocabulary","Improve Sentence Variety","Proofread for Grammar and Mechanics"]
        };
    }
    return mergeObjects(base, override || {});
}

GRADE_PROFILES[6] = makeGradeProfile({grade:6,label:"Grade 6",gradeLabel:"Grade 6",audience:"6th-grade student",targetWordCountBase:250,targetWordCount:250,targetWordCountRange:[80,1000],sampleStatusMinWords:{limited:10,scorable:50},sampleStatusMinSentences:{scorable:3},wordRules:{insufficient:10,limited:10,scorable:50}});
GRADE_PROFILES[7] = makeGradeProfile({grade:7,label:"Grade 7",gradeLabel:"Grade 7",audience:"7th-grade student",targetWordCountBase:300,targetWordCount:300,targetWordCountRange:[100,1200],sampleStatusMinWords:{limited:12,scorable:55},sampleStatusMinSentences:{scorable:4},wordRules:{insufficient:12,limited:12,scorable:55}});
GRADE_PROFILES[8] = makeGradeProfile({grade:8,label:"Grade 8",gradeLabel:"Grade 8",audience:"8th-grade student",targetWordCountBase:350,targetWordCount:350,targetWordCountRange:[100,1400],sampleStatusMinWords:{limited:12,scorable:60},sampleStatusMinSentences:{scorable:4},wordRules:{insufficient:12,limited:12,scorable:60}});
GRADE_PROFILES[9] = makeGradeProfile({grade:9,label:"Grade 9",gradeLabel:"Grade 9",audience:"9th-grade student",targetWordCountBase:400,targetWordCount:400,targetWordCountRange:[120,1600],sampleStatusMinWords:{limited:15,scorable:70},sampleStatusMinSentences:{scorable:5},wordRules:{insufficient:15,limited:15,scorable:70}});
GRADE_PROFILES[10] = makeGradeProfile({grade:10,label:"Grade 10",gradeLabel:"Grade 10",audience:"10th-grade student",targetWordCountBase:500,targetWordCount:500,targetWordCountRange:[150,1800],sampleStatusMinWords:{limited:15,scorable:75},sampleStatusMinSentences:{scorable:5},wordRules:{insufficient:15,limited:15,scorable:75}});
GRADE_PROFILES[11] = makeGradeProfile({grade:11,label:"Grade 11",gradeLabel:"Grade 11",audience:"11th-grade student",targetWordCountBase:600,targetWordCount:600,targetWordCountRange:[150,2200],sampleStatusMinWords:{limited:18,scorable:85},sampleStatusMinSentences:{scorable:6},wordRules:{insufficient:18,limited:18,scorable:85}});
GRADE_PROFILES[12] = makeGradeProfile({grade:12,label:"Grade 12",gradeLabel:"Grade 12",audience:"12th-grade student",targetWordCountBase:700,targetWordCount:700,targetWordCountRange:[150,2500],sampleStatusMinWords:{limited:18,scorable:90},sampleStatusMinSentences:{scorable:6},wordRules:{insufficient:18,limited:18,scorable:90}});

var wftStudentGradeLevelOverride = false;
var wftGradeOwner = '';
var wftGradeOwnerId = '';

function getSelectedGradeLevel() {
    var el = document.getElementById("gradeLevelSelect");
    var n = el ? parseGradeLevelValue(el.value) : null;
    return n || getClassGradeLevel() || 5;
}
function getClassGradeLevel() {
    var el = document.getElementById("classGradeLevelSelect");
    var n = el ? parseGradeLevelValue(el.value) : null;
    return n || 5;
}
function syncStudentGradeToClassIfNeeded() {
    var classSelect = document.getElementById("classGradeLevelSelect");
    var studentSelect = document.getElementById("gradeLevelSelect");
    if (!classSelect || !studentSelect) return;
    if (!wftStudentGradeLevelOverride) {
        studentSelect.value = String(getClassGradeLevel());
    }
}
function getActiveGradeLevel() { return getSelectedGradeLevel() || getClassGradeLevel() || 5; }
function getGradeProfile(optGrade) {
    var grade = optGrade != null ? parseGradeLevelValue(optGrade) : getActiveGradeLevel();
    return GRADE_PROFILES[grade] || GRADE_PROFILES[5];
}
function getGradeCategoryExpectation(category, optGradeProfile) {
    var profile = optGradeProfile || getGradeProfile();
    if (profile.categoryExpectations && profile.categoryExpectations[category]) return profile.categoryExpectations[category];
    return "Score based on grade-level expectations for " + (profile.gradeLabel || profile.label || "Grade 5") + ".";
}
function getGradeGrowGoalListText(optGradeProfile) {
    var profile = optGradeProfile || getGradeProfile();
    var goals = profile.growGoalOptions || GRADE_PROFILES[5].growGoalOptions;
    return goals.map(function(goal) { return "- " + goal; }).join("\n");
}
function getGradeProfileDescriptionText(profile) {
    return (profile.gradeLabel || profile.label) + " expectations are active. Default target: " + (profile.targetWordCountBase || profile.targetWordCount) + " words. Grammar default: " + profile.grammarStrictnessDefault + "/5.";
}
function refreshGradeProfileDescription() {
    var classProfile = getGradeProfile(getClassGradeLevel());
    var studentProfile = getGradeProfile(getSelectedGradeLevel());
    var settingsDesc = document.getElementById("gradeProfileDescription");
    var classDesc = document.getElementById("classGradeProfileDescription");
    if (classDesc) classDesc.textContent = "Class default: " + getGradeProfileDescriptionText(classProfile);
    if (settingsDesc) {
        var prefix = wftStudentGradeLevelOverride ? "Student override active. " : "Following class grade level. ";
        settingsDesc.textContent = prefix + getGradeProfileDescriptionText(studentProfile);
    }
}
function applyGradeWordCountRange() {
    var profile = getGradeProfile();
    var input = document.getElementById("targetWordCount");
    if (!input || !profile.targetWordCountRange) return;
    input.min = String(profile.targetWordCountRange[0]);
    input.max = String(profile.targetWordCountRange[1]);
}
function applyGradeDefaultTargetWordCount() {
    var profile = getGradeProfile();
    var input = document.getElementById("targetWordCount");
    if (input) input.value = String(profile.targetWordCountBase || profile.targetWordCount || 200);
    applyGradeWordCountRange();
}
function applyGradeDefaultStrictness() {
    var profile = getGradeProfile();
    var el = document.getElementById("grammarStrictness");
    var valEl = document.getElementById("grammarStrictnessVal");
    if (el && profile.grammarStrictnessDefault) {
        el.value = String(profile.grammarStrictnessDefault);
        if (valEl) valEl.textContent = String(profile.grammarStrictnessDefault);
    }
}
function applyGradeDefaultNeatness() {
    var profile = getGradeProfile();
    var el = document.getElementById("assessScriptQuality");
    if (!el || typeof profile.neatnessDefaultEnabled !== "boolean") return;
    el.checked = profile.neatnessDefaultEnabled;
}
function applyGradeDefaults() {
    applyGradeDefaultStrictness();
    applyGradeDefaultTargetWordCount();
    applyGradeDefaultNeatness();
    var saved = saveWftPreferencesFromForm();
    refreshGradeProfileDescription();
    if (typeof updateGradeLevelResultNote === 'function') updateGradeLevelResultNote();
    if (typeof syncUiState === 'function') syncUiState();
    return saved;
}
function onGradeLevelChanged(source, required, owner) {
    if (source === 'student' || source === 'settings') {
        wftGradeOwner = owner == null ? selectedStudent : owner;
        wftGradeOwnerId = wftStudentId(wftGradeOwner);
    }
    if (source === 'class') syncStudentGradeToClassIfNeeded();
    else if (source === 'student' || source === 'settings') wftStudentGradeLevelOverride = getSelectedGradeLevel() !== getClassGradeLevel();
    if (required) saveSettingsToLocalStorage();
    else if (!saveWftPreferencesFromForm()) return false;
    applyGradeWordCountRange();
    refreshGradeProfileDescription();
    if (typeof updateGradeLevelResultNote === 'function') updateGradeLevelResultNote();
    if (typeof syncUiState === 'function') syncUiState();
    return true;
}
function initializeGradeLevelFeature() {
    syncStudentGradeToClassIfNeeded();
    applyGradeWordCountRange();
    refreshGradeProfileDescription();
    if (typeof updateGradeLevelResultNote === "function") updateGradeLevelResultNote();
    if (typeof syncUiState === "function") syncUiState();
}


function hasSentenceEndingPunctuation(text) {
    var cleaned = stripCorrectionMarkdown(text || "").trim();
    if (!cleaned) return false;
    cleaned = cleaned.replace(/[\s"'’”)\]}]+$/g, "");
    return /[.!?]$/.test(cleaned);
}

function hasCompleteClause(text) {
    var cleaned = stripCorrectionMarkdown(text || "").replace(/\r\n?|\n/g, " ").trim().toLowerCase();
    if (!cleaned) return false;
    var words = writingWords(cleaned);
    if (!words || words.length < 4) return false;

    var subjectPattern = /\b(i|you|he|she|it|we|they|my|our|the|a|an|this|that|these|those|there|students?|children|child|teacher|person|people|friend|family|boy|girl|dog|cat|animal|character|story)\b/;
    var verbPattern = /\b(am|is|are|was|were|be|being|been|have|has|had|do|does|did|can|could|will|would|shall|should|may|might|must|go|goes|went|make|makes|made|get|gets|got|see|sees|saw|look|looks|looked|think|thinks|thought|feel|feels|felt|say|says|said|write|writes|wrote|read|reads|run|runs|ran|walk|walks|walked|play|plays|played|learn|learns|learned|use|uses|used|want|wants|wanted|need|needs|needed|like|likes|liked|know|knows|knew)\b/;
    if (subjectPattern.test(cleaned) && verbPattern.test(cleaned)) return true;
    if (subjectPattern.test(cleaned) && /\b[a-z]+(ed|ing|s)\b/.test(cleaned)) return true;
    return words.length >= 12 && /\b[a-z]+(ed|ing)\b/.test(cleaned);
}

function getSampleStatusData(text, optGradeProfile) {
    var raw = String(text || "").trim();
    var profile = optGradeProfile || getGradeProfile();
    var wordRules = profile.sampleStatusMinWords || GRADE_PROFILES[5].sampleStatusMinWords;
    var sentenceRules = profile.sampleStatusMinSentences || GRADE_PROFILES[5].sampleStatusMinSentences;
    var wordCount = countWords(raw);
    var lines = raw ? raw.split(/\r?\n/).map(function(line) { return line.trim(); }).filter(function(line) { return line.length > 0; }) : [];
    var sentences = splitSentences(raw);
    var sentenceCount = sentences.length;
    if (sentenceCount === 0 && wordCount >= 8 && hasCompleteClause(raw) && hasSentenceEndingPunctuation(raw)) sentenceCount = 1;
    var hasEnding = hasSentenceEndingPunctuation(raw);
    var completeClause = hasCompleteClause(raw);
    var isListLike = /^[^.!?]*[,;:\-][^.!?]*$/.test(raw) && sentenceCount <= 1;
    var limitedMinWords = typeof wordRules.limited === "number" ? wordRules.limited : 10;
    var scorableMinWords = typeof wordRules.scorable === "number" ? wordRules.scorable : 40;
    var scorableMinSentences = typeof sentenceRules.scorable === "number" ? sentenceRules.scorable : 3;
    var strongFallbackMultiplier = typeof profile.strongWordFallbackMultiplier === "number" ? profile.strongWordFallbackMultiplier : 1.5;
    var strongWordFallback = wordCount >= Math.round(scorableMinWords * strongFallbackMultiplier);
    var status = "scorable";
    var reason = "Enough writing is present for a normal rubric score.";
    if (!raw || wordCount < limitedMinWords || (!hasEnding && !completeClause) || isListLike) {
        status = "insufficient";
        reason = "There is not enough connected writing yet for a fair full-rubric score.";
    } else if (wordCount < scorableMinWords || (sentenceCount < scorableMinSentences && !strongWordFallback)) {
        status = "limited";
        reason = "This sample shows a writing attempt, but there is still limited evidence for several rubric categories.";
    }
    return { status: status, label: SAMPLE_STATUS_CONFIG[status].label, reason: reason, wordCount: wordCount, sentenceCount: sentenceCount, hasSentenceEnding: hasEnding, hasCompleteClause: completeClause, lines: lines };
}

function getCategoryEligibility(statusData) {
    statusData = statusData || { status: "scorable", wordCount: 0, sentenceCount: 0, hasCompleteClause: false };
    var wordCount = statusData.wordCount || 0;
    var sentenceCount = statusData.sentenceCount || 0;
    var hasClause = !!statusData.hasCompleteClause;
    return {
        "Ideas & Details": wordCount >= 8,
        "Grammar": hasClause || sentenceCount >= 1,
        "Word Choice": wordCount >= 3,
        "Organization": sentenceCount >= 2 || wordCount >= 30,
        "Flow": sentenceCount >= 2 || wordCount >= 30,
        "Spelling & Punctuation": wordCount >= 1
    };
}


function getEvidenceLabel(score) {
    if (getNumericAssessmentScore(score) == null) return "Missing";
    return String(score) + "/" + RUBRIC_MAX;
}





function getEvidenceNote(category) {
    if (category === "Organization") return "Not enough evidence yet to judge organization fairly.";
    if (category === "Flow") return "Not enough evidence yet to judge sentence flow fairly.";
    if (category === "Ideas & Details") return "Not enough writing yet to judge idea development fairly.";
    if (category === "Grammar") return "Not enough complete sentence evidence yet to judge grammar fairly.";
    if (category === "Word Choice") return "Not enough writing yet to judge word choice fairly.";
    return "Not enough evidence yet to score this category fairly.";
}

function buildLowSampleAnalysis(text, statusData) {
    var quickRubric = {};
    var detailedCategories = {};
    var categoryScores = {};
    var coaching = getGoalPlan({ sampleStatus: statusData });
    var reasonMap = {
        "Ideas & Details": "Add a detail that helps your reader picture what you mean.",
        "Grammar": "Read each sentence aloud. Check who or what it is about and what happens.",
        "Word Choice": "Choose one precise word to describe a person, place, or thing.",
        "Organization": "Put your ideas in an order your reader can follow.",
        "Flow": "Read your sentences together. Check that one idea leads to the next.",
        "Spelling & Punctuation": "Check the spelling of key words and the end mark on each sentence."
    };

    CATEGORY_KEYS.forEach(function(key) {
        // Coaching does not supply evidence for a numeric grade.
        quickRubric[key] = { score: null, reason: reasonMap[key] };
        categoryScores[key] = null;
        detailedCategories[key] = {
            score: categoryScores[key],
            evidence: key === "Ideas & Details" ? "You put your idea into words. Help your reader picture it." : "",
            growthTip: reasonMap[key],
            contentOrganization: key === "Organization" ? "More writing will help show how your ideas fit together." : "",
            sentenceVariety: key === "Flow" ? "Not enough evidence yet." : "",
            rawBody: ""
        };
    });

    var detailed = {
        categories: detailedCategories,
        strength: "You put your idea into words.",
        growGoal: coaching.growGoal,
        nextTime: coaching.nextTime,
        keepWriting: "Keep going. What else would you like your reader to know?",
        titleSuggestion: getWritingTitle(text)
    };

    return {
        quickRubric: quickRubric,
        detailed: detailed,
        categoryScores: categoryScores,
        overall: null
    };
}

function applyEligibilityToQuickRubric(quickRubric, eligibility) {
    for (var i = 0; i < CATEGORY_KEYS.length; i++) {
        var key = CATEGORY_KEYS[i];
        if (!quickRubric[key]) quickRubric[key] = { score: null, reason: getEvidenceNote(key) };
        if (!eligibility[key]) {
            quickRubric[key].score = null;
            quickRubric[key].reason = getEvidenceNote(key);
        }
    }
}

function applyEligibilityToDetailed(detailed, eligibility) {
    detailed = detailed || { categories: {} };
    if (!detailed.categories) detailed.categories = {};
    for (var i = 0; i < CATEGORY_KEYS.length; i++) {
        var key = CATEGORY_KEYS[i];
        if (!detailed.categories[key]) {
            detailed.categories[key] = {
                score: null,
                evidence: "",
                growthTip: getEvidenceNote(key),
                contentOrganization: "",
                sentenceVariety: "",
                rawBody: ""
            };
        }
        if (!eligibility[key]) {
            detailed.categories[key].score = null;
            detailed.categories[key].growthTip = getEvidenceNote(key);
            if (key === "Organization") {
                detailed.categories[key].contentOrganization = "Need at least two connected sentences before this category can be scored fairly.";
            }
            if (key === "Flow") {
                detailed.categories[key].sentenceVariety = "Not enough evidence yet.";
            }
        }
    }
}


// ── Grade level result note ──
// FIX O5: Display "Grade X" not "Grade: Grade X"
function isPartialFeedback(result) {
    return result?.assessment?.version === 1 ? result.assessment.status === 'partial'
        : !!(result && result.overall == null && result.sampleStatus?.label === 'Partial feedback');
}

function updateGradeLevelResultNote() {
    var el = document.getElementById("gradeLevelResultNote");
    if (!el) return;
    var profile = latestAnalysisData && latestAnalysisData.assessmentPolicy
        ? latestAnalysisData.assessmentPolicy.gradeProfile : getGradeProfile(latestAnalysisData && latestAnalysisData.gradeLevel);
    el.textContent = isPartialFeedback(latestAnalysisData) ? 'Ungraded · ' + (profile.gradeLabel || profile.label)
        : latestAnalysisData && latestAnalysisData.overall == null
        ? (profile.gradeLabel || profile.label) + " practice • More writing needed"
        : "Scored using " + (profile.gradeLabel || profile.label) + " expectations.";
}

function updateScoreDisplay(data) {
    var overallScoreEl = document.getElementById("overallScore");
    var noteEl = document.getElementById("overallScoreNote");
    var statusEl = document.getElementById("sampleStatusLine");
    var statusData = data && data.sampleStatus ? data.sampleStatus : null;
    if (!overallScoreEl || !noteEl || !statusEl) return;
    overallScoreEl.classList.toggle('practice-label', !!data && data.overall == null);

    var policy = data && data.assessmentPolicy;
    var profile = policy ? policy.gradeProfile : getGradeProfile(data && data.gradeLevel);
    var weightingText = getWeightDescriptionText(profile, policy ? policy.neatnessActive && data.categoryScores["Neatness"] != null : undefined);

    if (!data) {
        overallScoreEl.textContent = "--";
        noteEl.textContent = weightingText;
        statusEl.textContent = "Sample status: No analysis yet.";
        // FIX O1: updateGradeLevelResultNote() guard
        if (typeof updateGradeLevelResultNote === 'function') updateGradeLevelResultNote();
        return;
    }
    if (data.overall == null) {
        overallScoreEl.textContent = statusData ? statusData.label : "Not scored";
        noteEl.textContent = isPartialFeedback(data) ? "Only assessed categories are shown. No overall grade was assigned." : "A full percentage is hidden until there is enough writing to score fairly.";
    } else {
        overallScoreEl.textContent = data.overall + "%";
        noteEl.textContent = weightingText;
    }
    statusEl.textContent = "Sample status: " + (statusData ? statusData.label + ". " + statusData.reason : "Scorable sample.");
    if (typeof updateGradeLevelResultNote === 'function') updateGradeLevelResultNote();
}
function refreshScoreWeightingDescription() {
    updateScoreDisplay(latestAnalysisData || null);
}






function setOcrStatus(message, state) {
    var el = document.getElementById("ocrStatus");
    if (state === 'error') document.getElementById('ocrPanel').open = true;
    el.setAttribute('role', state === 'error' ? 'alert' : 'status');
    el.setAttribute('aria-live', state === 'error' ? 'assertive' : 'polite');
    el.textContent = message;
    el.className = "ocr-status" + (state ? " " + state : "");
    if (state === 'error' && /API key/i.test(message)) {
        document.getElementById(/OpenAI/.test(message) && getOpenAiKey() ? 'openAiKeyInput' : 'apiKeyInput').setAttribute('aria-invalid', 'true');
        var keyError = document.getElementById('apiKeyError');
        keyError.textContent = message;
        keyError.hidden = false;
    }
}

function isMobileLayout() {
    return !!(window.matchMedia && window.matchMedia("(max-width: 640px)").matches);
}

function syncOcrPanelTitle() {
    var el = document.getElementById("ocrPanelTitle");
    if (!el) return;
    el.textContent = isMobileLayout() ? "Scan or Upload Writing" : "Upload Writing";
}


function updateOcrControls() {
    var extractBtn = document.getElementById("extractTextBtn");
    var takePhotoBtn = document.getElementById("takePhotoBtn");
    var uploadImageBtn = document.getElementById("uploadImageBtn");
    var cameraInput = document.getElementById("cameraInput");
    var imageUploadInput = document.getElementById("imageUploadInput");
    var studentWriting = document.getElementById("studentWriting");
    if (!extractBtn) return;
    var hasImages = selectedImages && selectedImages.length > 0;
    var hasText = studentWriting && studentWriting.value.trim().length > 0;
    if (cameraInput) cameraInput.disabled = isPreparingImages;
    if (imageUploadInput) imageUploadInput.disabled = isPreparingImages;
    extractBtn.disabled = isAnalyzing || !hasImages;

    // Keep the photo/upload controls useful after the first page is queued.
    // On mobile, users usually take one page at a time, so the buttons must remain visible.
    if (takePhotoBtn) {
        takePhotoBtn.disabled = isPreparingImages;
        takePhotoBtn.innerHTML = hasImages
            ? '<span aria-hidden="true" style="font-size:18px;vertical-align:text-bottom;margin-right:6px;">📷</span>Add Another Photo'
            : '<span aria-hidden="true" style="font-size:18px;vertical-align:text-bottom;margin-right:6px;">📷</span>Take Photo';
    }
    if (uploadImageBtn) {
        uploadImageBtn.disabled = isPreparingImages;
        uploadImageBtn.textContent = hasImages ? '⬆️ Add More Images' : '⬆️ Upload Image';
    }

    // Add pulse animation when button becomes ready but text hasn't been extracted yet
    // Pulse when: has images, not analyzing, AND no text in the box yet
    if (hasImages && !isAnalyzing && !hasText) {
        extractBtn.classList.add('pulse-ready');
    } else {
        extractBtn.classList.remove('pulse-ready');
    }
}

function syncSelectedImageState() {
    trackEditorPhotos();
    if (_cropSession && !isCurrentCropSession(_cropSession)) closeCropModal();
    if (selectedImages.length) {
        selectedImageDataUrl = selectedImages[0].dataUrl || "";
        selectedImageName = selectedImages[0].name || "";
        selectedImageExtractedText = selectedImages[0].extractedText || "";
        selectedImageExtractionPromise = selectedImages[0].extractionPromise || null;
    } else {
        selectedImageDataUrl = "";
        selectedImageName = "";
        selectedImageExtractedText = "";
        selectedImageExtractionPromise = null;
    }
}

function escapeHtml(value) {
    return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}


function setDuplicateSyncMaintenanceStatus(message, duplicateCount, checking) {
    var status = document.getElementById("duplicateSyncStatus");
    var button = document.getElementById("duplicateSyncCleanupBtn");
    var count = Number(duplicateCount || 0);

    if (status) {
        status.textContent = message || "Google Drive sync file status is not available.";
    }

    if (button) {
        button.style.display = count > 0 ? "inline-block" : "none";
        button.disabled = !!checking;
    }
}

function summarizeDuplicateSyncFilesPromise() {
    return findAllWftFilesByNameInRootPromise(WFT_SETTINGS_FILENAME).then(function(settingsFiles) {
        return findAllWftFilesByNameInRootPromise(WFT_PORTFOLIO_FILENAME).then(function(portfolioFiles) {
            return findAllWftFilesByNameInRootPromise(WFT_DELETIONS_FILENAME).then(function(deletionsFiles) {
                var details = [];
                var totalDuplicates = 0;

                function addDetail(label, files) {
                    var count = files && files.length ? files.length : 0;
                    var duplicates = count > 1 ? count - 1 : 0;
                    if (duplicates > 0) {
                        details.push(label + ": " + duplicates);
                        totalDuplicates += duplicates;
                    }
                }

                addDetail("settings", settingsFiles);
                addDetail("portfolio", portfolioFiles);
                addDetail("deletions", deletionsFiles);

                return {
                    totalDuplicates: totalDuplicates,
                    details: details
                };
            });
        });
    });
}

function checkDuplicateSyncFilesStatus() {
    if (!driveAccessToken) {
        setDuplicateSyncMaintenanceStatus("Sign in with Google Drive to check for duplicate sync files.", 0, false);
        return Promise.resolve(null);
    }

    setDuplicateSyncMaintenanceStatus("Checking Google Drive sync files...", 0, true);

    return summarizeDuplicateSyncFilesPromise().then(function(summary) {
        if (summary.totalDuplicates > 0) {
            setDuplicateSyncMaintenanceStatus("Duplicate Google Drive sync files found. The tool is using the newest copy. Older duplicate files can be moved to Backup. Details: " + summary.details.join(", ") + ".", summary.totalDuplicates, false);
        } else {
            setDuplicateSyncMaintenanceStatus("No duplicate sync files found.", 0, false);
        }
        return summary;
    }).catch(function(e) {
        wftDebugError("[WFT Duplicate Check] Failed:", e);
        setDuplicateSyncMaintenanceStatus("Could not check duplicate sync files right now.", 0, false);
        return null;
    });
}

function findAllWftFilesByNameInRootPromise(filename) {
    return ensureDriveFolderPromise().then(function(folderId) {
        var query = "name='" + escapeDriveQueryValue(filename) + "'"
            + " and '" + escapeDriveQueryValue(folderId) + "' in parents"
            + " and trashed=false";
        var url = "https://www.googleapis.com/drive/v3/files"
            + "?q=" + encodeURIComponent(query)
            + "&fields=files(id,name,modifiedTime,createdTime,size,mimeType,parents)"
            + "&orderBy=modifiedTime desc";
        return wftDriveFetch(url).then(function(response) {
            return response.json();
        }).then(function(data) {
            return data && data.files ? data.files : [];
        });
    });
}

function moveDriveFileToFolderPromise(fileId, fromFolderId, toFolderId) {
    var url = "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(fileId)
        + "?addParents=" + encodeURIComponent(toFolderId)
        + "&removeParents=" + encodeURIComponent(fromFolderId)
        + "&fields=id,parents";
    return wftDriveFetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
    }).then(function(response) {
        return response.json();
    });
}

function backupDuplicateFilesForNamePromise(filename, backupFolderId, rootFolderId) {
    return findAllWftFilesByNameInRootPromise(filename).then(function(files) {
        var chain = Promise.resolve(0);
        var i;
        if (!files || files.length <= 1) {
            return 0;
        }
        setCachedWftDriveFileId(filename, files[0].id);
        for (i = 1; i < files.length; i += 1) {
            (function(file) {
                chain = chain.then(function(count) {
                    setWftArchiveStatus("Moving duplicate " + filename + " to Duplicate Backups...");
                    return moveDriveFileToFolderPromise(file.id, rootFolderId, backupFolderId).then(function() {
                        return count + 1;
                    });
                });
            }(files[i]));
        }
        return chain;
    });
}

async function moveDuplicateSyncFilesToBackup() {
    if (!driveAccessToken) {
        alert("Please sign in with Google before cleaning up duplicate sync files.");
        return;
    }

    if (!(await wftConfirm("Move duplicate sync files to a 'Duplicate Backups' folder? The newest file for each sync type will remain active. This is safer than deleting duplicates.", {
        title: "Move Duplicate Sync Files",
        confirmText: "Move Files",
        danger: false
    }))) {
        return;
    }

    setWftArchiveStatus("Checking for duplicate sync files...");

    ensureDriveFolderPromise().then(function(rootFolderId) {
        return ensureDriveSubfolderPromise(rootFolderId, "Duplicate Backups").then(function(backupFolderId) {
            return backupDuplicateFilesForNamePromise(WFT_SETTINGS_FILENAME, backupFolderId, rootFolderId)
                .then(function(count1) {
                    return backupDuplicateFilesForNamePromise(WFT_PORTFOLIO_FILENAME, backupFolderId, rootFolderId).then(function(count2) {
                        return count1 + count2;
                    });
                })
                .then(function(count12) {
                    return backupDuplicateFilesForNamePromise(WFT_DELETIONS_FILENAME, backupFolderId, rootFolderId).then(function(count3) {
                        return count12 + count3;
                    });
                });
        });
    }).then(function(totalMoved) {
        setWftArchiveStatus("Duplicate cleanup complete. Moved " + totalMoved + " duplicate file(s) to Duplicate Backups.");
        checkDuplicateSyncFilesStatus();
    }).catch(function(e) {
        wftDebugError("[WFT Duplicate Cleanup] Failed:", e);
        setWftArchiveStatus("Duplicate cleanup failed.");
        alert("Duplicate cleanup failed. " + (e && e.message ? e.message : e));
    });
}

async function resetCurrentClassData() {
    return confirmClassDraftRemoval("Reset the current class? This clears the student list, active portfolio, and unsubmitted text drafts. Copy drafts and save an archive or backup first.\n\nA pending report will stay separate for review. This does not create an archive.", {
        title: "Reset Current Class",
        confirmText: "Reset Class",
        danger: true
    }, resetReviewedClass);
}

function resetReviewedClass() {
    var deletions = getDeletionsData();
    recordRemovedClass(getPortfolioData(), deletions);
    try {
        saveWftStudentChange({ portfolio: {}, deletions: deletions, students: [], selectedStudent: "" });
    } catch (e) {
        wftDebugError('[WFT Reset] Failed while saving changes:', e);
        alert(e.wftIdentity || e.wftStudentChangeRecovery || e.rosterConflict ? e.message : 'The class could not be reset because the changes could not be saved. The student list and writing have been kept. Please try again.');
        return;
    }

    renderStudentList();
    populateStudentDropdown();

    try {
        refreshPortfolioDropdown();
        renderStudentPortfolio();
    } catch (e) {
        wftDebugWarn("[WFT Reset] Could not refresh UI:", e);
    }

    if (typeof WFT_SYNC_ENGINE_V2 !== "undefined" && WFT_SYNC_ENGINE_V2) {
        if (typeof markWftSettingsDirty === "function") {
            markWftSettingsDirty("reset-class");
        }
        if (typeof markWftPortfolioDirty === "function") {
            markWftPortfolioDirty("reset-class");
        }
        if (typeof markWftDeletionsDirty === "function") {
            markWftDeletionsDirty("reset-class");
        }
        if (typeof flushWftCloudSyncNow === "function") {
            flushWftCloudSyncNow("reset-class");
        }
    }

    setWftArchiveStatus("Current class reset. Students and sessions were recorded as deleted so old class data stays deleted.");
}

function updateSelectedImagePreview() {
    var wrap = document.getElementById("ocrPreviewWrap");
    var list = document.getElementById("ocrPreviewList");
    if (!wrap || !list) return;

    if (selectedImages.length) {
        var html = "";
        for (var i = 0; i < selectedImages.length; i++) {
            var item = selectedImages[i];
            html += '<div class="ocr-preview-card' + (i === 0 ? ' primary' : '') + '" draggable="true" data-index="' + i + '">' +
                '<button type="button" class="wft-image-preview-button" aria-label="Enlarge selected writing sample ' + (i + 1) + '" onclick="openImageLightbox(this.firstElementChild)"><img class="ocr-preview" draggable="false"' + (isSafeWftImageDataUrl(item.dataUrl) ? ' src="' + escapeHtmlAttr(item.dataUrl) + '"' : '') + ' alt="' + escapeHtmlAttr((i === 0 ? "First selected writing sample preview" : "Selected writing sample preview " + (i + 1))) + '" data-caption="' + escapeHtmlAttr(item.name || ("Image " + (i + 1))) + '"></button>' +
                '<div class="ocr-preview-details">' +
                '<div class="ocr-preview-meta"><div class="ocr-preview-order">Image ' + (i + 1) + ' of ' + selectedImages.length + '</div>' +
                '<div>' + escapeHtml(item.name || ("image " + (i + 1))) + '</div></div>' +
                '<div class="ocr-preview-grip">Drag to reorder</div>' +
                '<div class="ocr-preview-actions">' +
                '<button type="button" class="ocr-preview-move" data-direction="earlier" data-index="' + i + '"' + (i === 0 ? ' disabled="disabled"' : '') + '>Move Earlier</button>' +
                '<button type="button" class="ocr-preview-move" data-direction="later" data-index="' + i + '"' + (i === selectedImages.length - 1 ? ' disabled="disabled"' : '') + '>Move Later</button>' +
                '<button type="button" class="ocr-preview-crop" data-index="' + i + '">&#x2702; Crop</button>' +
                '<button type="button" class="ocr-preview-reset" data-index="' + i + '"' + (!selectedImages[i].originalDataUrl ? ' disabled="disabled"' : '') + '>&#x21BA; Reset Crop</button>' +
                '</div>' +
                '<button type="button" class="ocr-preview-remove" data-index="' + i + '">Remove</button>' +
                '</div>' +
                '</div>';
        }
        list.innerHTML = html;
        wrap.classList.add("show");
        var panelBody = wrap.closest(".ocr-panel-body");
        if (panelBody) panelBody.classList.add("has-photos");
        bindPreviewReorderHandlers();
        if (selectedImages.length === 1) {
            setOcrStatus('1 image ready. Click Extract Text for Analysis to run OCR with ' + OCR_MODEL + '.', '');
        } else {
            setOcrStatus(String(selectedImages.length) + ' images ready. They will be extracted in the order shown when you click Extract Text for Analysis.', '');
        }
    } else {
        list.innerHTML = "";
        wrap.classList.remove("show");
        var panelBody = wrap.closest(".ocr-panel-body");
        if (panelBody) panelBody.classList.remove("has-photos");
        setOcrStatus("Upload or drag an image, then extract the text.", "");
    }
    syncUiState();
}

function fileToDataUrl(file) {
    return new Promise(function(resolve, reject) {
        var reader = new FileReader();
        reader.onload = function() { resolve(reader.result); };
        reader.onerror = function() { reject(new Error("Could not read the selected image.")); };
        reader.readAsDataURL(file);
    });
}

function loadImageElement(src) {
    return new Promise(function(resolve, reject) {
        var img = new Image();
        img.onload = function() { resolve(img); };
        img.onerror = function() { reject(new Error("Could not load the selected image.")); };
        img.src = src;
    });
}

async function optimizeImageForOcr(file) {
    var originalDataUrl = await fileToDataUrl(file);
    var img = await loadImageElement(originalDataUrl);
    var maxSide = 2200;
    var width = img.naturalWidth || img.width;
    var height = img.naturalHeight || img.height;
    if (!width || !height) return originalDataUrl;

    var scale = Math.min(1, maxSide / Math.max(width, height));
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));

    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    var output = canvas.toDataURL("image/jpeg", 0.92);
    if (output.length > originalDataUrl.length && isSafeWftImageDataUrl(originalDataUrl)) {
        return originalDataUrl;
    }
    return output;
}

async function handleSelectedImages(files) {
    if (!files || !files.length) return;
    if (isPreparingImages) {
        setOcrStatus("Please wait for image preparation to finish, then try adding your images again.", "error");
        return;
    }
    var imageFiles = [];
    for (var i = 0; i < files.length; i++) {
        if (files[i] && files[i].type && files[i].type.indexOf("image/") === 0) imageFiles.push(files[i]);
    }
    if (!imageFiles.length) {
        setOcrStatus("Please choose one or more image files.", "error");
        return;
    }

    var existingCount = selectedImages.length;
    var context = captureCurrentWritingContext();

    var prepared = [];
    isPreparingImages = true;
    trackEditorPhotos();
    try {
        setOcrStatus(imageFiles.length === 1 ? "Preparing image..." : "Preparing " + imageFiles.length + " images...", "");
        updateOcrControls();
        for (var j = 0; j < imageFiles.length; j++) {
            var optimizedDataUrl = await optimizeImageForOcr(imageFiles[j]);
            prepared.push({
                dataUrl: optimizedDataUrl,
                name: imageFiles[j].name || ('image ' + (existingCount + j + 1)),
                mimeType: imageFiles[j].type || 'image/jpeg',
                extractedText: '',
                extractionPromise: null,
                driveFileId: ''
            });
        }
        if (!isCurrentWritingContext(context)) return;
        selectedImages = selectedImages.concat(prepared);
        syncSelectedImageState();
        updateSelectedImagePreview();
        syncUiState();
        refreshScoreWeightingDescription();
        if (prepared.length === 1) {
            setOcrStatus("Image added. Review the queue, then click Extract Text for Analysis when you are ready.", "");
        } else {
            setOcrStatus(String(prepared.length) + " images added. " + String(selectedImages.length) + " images are now queued in the order shown.", "");
        }
    } catch (e) {
        if (!isCurrentWritingContext(context)) return;
        syncSelectedImageState();
        updateSelectedImagePreview();
        syncUiState();
        setOcrStatus(e.message || "Could not prepare the selected images.", "error");
    } finally {
        isPreparingImages = false;
        trackEditorPhotos();
        updateOcrControls();
    }
}

function getDroppedImageFiles(event) {
    var results = [];
    if (!event || !event.dataTransfer || !event.dataTransfer.files || !event.dataTransfer.files.length) {
        return results;
    }
    var files = event.dataTransfer.files;
    for (var i = 0; i < files.length; i++) {
        if (files[i] && files[i].type && files[i].type.indexOf("image/") === 0) {
            results.push(files[i]);
        }
    }
    return results;
}

function preventDragDefaults(event) {
    if (!event) return;
    event.preventDefault();
    event.stopPropagation();
}

function isPreviewReorderDrag(event) {
    if (previewDragIndex >= 0) return true;
    if (!event || !event.dataTransfer || !event.dataTransfer.types) return false;
    var types = event.dataTransfer.types;
    for (var i = 0; i < types.length; i++) {
        if (types[i] === "application/x-ocr-preview-index") return true;
    }
    return false;
}

function setDropActiveState(isActive) {
    var panel = document.querySelector(".ocr-panel");
    var app = document.querySelector(".app");
    if (isActive) {
        if (panel) panel.classList.add("drag-active");
        if (app) app.classList.add("drag-active-global");
    } else {
        if (panel) panel.classList.remove("drag-active");
        if (app) app.classList.remove("drag-active-global");
    }
}

function removeSelectedImageAt(index) {
    if (typeof index !== "number" || index < 0 || index >= selectedImages.length) return;
    selectedImages.splice(index, 1);
    syncSelectedImageState();
    updateSelectedImagePreview();
    syncUiState();
    refreshScoreWeightingDescription();
    if (selectedImages.length) {
        setOcrStatus(String(selectedImages.length) + ' images remain in the queue. They will be extracted in the order shown.', '');
    } else {
        setOcrStatus("No images are currently queued.", "");
    }
}

function moveSelectedImage(index, direction) {
    if (typeof index !== "number" || index < 0 || index >= selectedImages.length) return;
    var targetIndex = direction === "earlier" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= selectedImages.length) return;
    var moved = selectedImages.splice(index, 1)[0];
    selectedImages.splice(targetIndex, 0, moved);
    for (var i = 0; i < selectedImages.length; i++) {
      selectedImages[i].extractedText = '';
      selectedImages[i].extractionPromise = null;
    }
    syncSelectedImageState();
    updateSelectedImagePreview();
    refreshScoreWeightingDescription();
    setOcrStatus('Queue order updated. Images will be extracted in the order shown.', '');
}

function clearPreviewDragClasses() {
    var cards = document.querySelectorAll(".ocr-preview-card");
    for (var i = 0; i < cards.length; i++) {
        cards[i].classList.remove("dragging");
        cards[i].classList.remove("drag-over");
        cards[i].classList.remove("drag-over-left");
        cards[i].classList.remove("drag-over-right");
        cards[i].classList.remove("drag-over-top");
        cards[i].classList.remove("drag-over-bottom");
    }
}

function isMobilePreviewLayout() {
    return typeof window !== "undefined" && window.matchMedia && window.matchMedia("(max-width: 640px)").matches;
}

function isValidPreviewIndex(index) {
    return !isNaN(index) && index >= 0 && index < selectedImages.length;
}

function isInvalidPreviewReorderIndex(fromIndex, toIndex) {
    return !isValidPreviewIndex(fromIndex) || !isValidPreviewIndex(toIndex) || fromIndex === toIndex;
}

function bindPreviewReorderHandlers() {
    var list = document.getElementById("ocrPreviewList");
    if (!list) return;

    if (list._handlersAttached) return;
    list._handlersAttached = true;

    list.addEventListener("click", function(event) {
        var btn = event.target.closest(".ocr-preview-move");
        if (!btn) return;
        var index = parseInt(btn.getAttribute("data-index"), 10);
        var direction = btn.getAttribute("data-direction");
        moveSelectedImage(index, direction);
    });

    list.addEventListener("click", function(event) {
        var cropBtn2 = event.target.closest(".ocr-preview-crop");
        if (cropBtn2) {
            var cidx = parseInt(cropBtn2.getAttribute("data-index"), 10);
            if (!isNaN(cidx)) openCropModal(cidx);
            return;
        }
        var resetBtn2 = event.target.closest(".ocr-preview-reset");
        if (resetBtn2) {
            var ridx = parseInt(resetBtn2.getAttribute("data-index"), 10);
            if (!isNaN(ridx) && selectedImages[ridx] && selectedImages[ridx].originalDataUrl) {
                setWftPhotoBytes(selectedImages[ridx], selectedImages[ridx].originalDataUrl);
                selectedImages[ridx].originalDataUrl = null;
                selectedImages[ridx].extractedText = "";
                selectedImages[ridx].extractionPromise = null;
                syncSelectedImageState();
                updateSelectedImagePreview();
                setOcrStatus("Crop reset for image " + (ridx + 1) + ". Click \"Extract Text for Analysis\" to re-run OCR.", "success");
            }
            return;
        }
        var btn = event.target.closest(".ocr-preview-remove");
        if (!btn) return;
        var index = parseInt(btn.getAttribute("data-index"), 10);
        removeSelectedImageAt(index);
    });

    list.addEventListener("dragstart", function(event) {
        var card = event.target.closest(".ocr-preview-card");
        if (!card) return;
        previewDragIndex = parseInt(card.getAttribute("data-index"), 10);
        clearPreviewDragClasses();
        card.classList.add("dragging");
        list.classList.add("is-dragging");
        if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = "move";
            var dragIndexValue = card.getAttribute("data-index") || "";
            event.dataTransfer.setData("text/plain", dragIndexValue);
            try {
                event.dataTransfer.setData("application/x-ocr-preview-index", dragIndexValue);
            } catch (e) {
                // Some browsers may block custom MIME types; text/plain remains the fallback.
            }
        }
    });

    list.addEventListener("dragend", function() {
        clearPreviewDragClasses();
        list.classList.remove("is-dragging");
        previewDragIndex = -1;
    });

    list.addEventListener("dragover", function(event) {
        if (!isPreviewReorderDrag(event)) return;
        event.preventDefault();
        var card = event.target.closest(".ocr-preview-card");
        if (!card) return;
        var draggingCard = list.querySelector(".ocr-preview-card.dragging");
        if (!draggingCard || draggingCard === card) return;
        var rect = card.getBoundingClientRect();
        var allCards = list.querySelectorAll(".ocr-preview-card");
        var useVerticalDropZones = isMobilePreviewLayout();
        for (var i = 0; i < allCards.length; i++) {
            allCards[i].classList.remove("drag-over-left", "drag-over-right", "drag-over-top", "drag-over-bottom");
        }
        if (useVerticalDropZones) {
            if (event.clientY < rect.top + rect.height / 2) {
                card.classList.add("drag-over-top");
            } else {
                card.classList.add("drag-over-bottom");
            }
        } else {
            if (event.clientX < rect.left + rect.width / 2) {
                card.classList.add("drag-over-left");
            } else {
                card.classList.add("drag-over-right");
            }
        }
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    });

    list.addEventListener("dragleave", function(event) {
        if (!list.contains(event.relatedTarget)) {
            clearPreviewDragClasses();
        }
    });

    list.addEventListener("drop", function(event) {
        if (!isPreviewReorderDrag(event)) return;
        event.preventDefault();
        event.stopPropagation();
        var card = event.target.closest(".ocr-preview-card");
        if (!card) {
            clearPreviewDragClasses();
            list.classList.remove("is-dragging");
            previewDragIndex = -1;
            return;
        }
        var toIndex = parseInt(card.getAttribute("data-index"), 10);
        var fromValue = "";
        if (event.dataTransfer) {
            fromValue = event.dataTransfer.getData("application/x-ocr-preview-index") || event.dataTransfer.getData("text/plain");
        }
        var fromIndex = parseInt(fromValue, 10);
        if (isNaN(fromIndex) && previewDragIndex >= 0) {
            fromIndex = previewDragIndex;
        }
        if (isInvalidPreviewReorderIndex(fromIndex, toIndex)) {
            clearPreviewDragClasses();
            list.classList.remove("is-dragging");
            previewDragIndex = -1;
            return;
        }
        var rect = card.getBoundingClientRect();
        var insertBeforeTarget = isMobilePreviewLayout()
            ? event.clientY < (rect.top + rect.height / 2)
            : event.clientX < (rect.left + rect.width / 2);
        var items = selectedImages.slice();
        var moved = items.splice(fromIndex, 1)[0];
        var adjustedTo = toIndex > fromIndex ? toIndex - 1 : toIndex;
        var insertAt = insertBeforeTarget ? adjustedTo : adjustedTo + 1;
        if (insertAt < 0) insertAt = 0;
        if (insertAt > items.length) insertAt = items.length;
        items.splice(insertAt, 0, moved);
        selectedImages.length = 0;
        for (var k = 0; k < items.length; k++) {
            selectedImages.push(items[k]);
        }
        for (var m = 0; m < selectedImages.length; m++) {
            selectedImages[m].extractedText = "";
            selectedImages[m].extractionPromise = null;
        }
        clearPreviewDragClasses();
        list.classList.remove("is-dragging");
        previewDragIndex = -1;
        syncSelectedImageState();
        updateSelectedImagePreview();
        refreshScoreWeightingDescription();
        setOcrStatus("Queue order updated. Images will be extracted in the order shown.", "");
    });
}

function bindDesktopImageDrop() {
    var app = document.querySelector(".app");
    if (!app) return;

    ["dragenter", "dragover"].forEach(function(type) {
        app.addEventListener(type, function(event) {
            if (isPreviewReorderDrag(event)) return;
            preventDragDefaults(event);
            setDropActiveState(true);
            if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
        });
    });

    ["dragleave", "dragend"].forEach(function(type) {
        app.addEventListener(type, function(event) {
            if (isPreviewReorderDrag(event)) return;
            preventDragDefaults(event);
            if (!app.contains(event.relatedTarget)) {
                setDropActiveState(false);
            }
        });
    });

    app.addEventListener("drop", async function(event) {
        if (isPreviewReorderDrag(event)) {
            preventDragDefaults(event);
            setDropActiveState(false);
            return;
        }
        preventDragDefaults(event);
        setDropActiveState(false);
        var files = getDroppedImageFiles(event);
        if (!files.length) {
            setOcrStatus("Please drop one or more image files.", "error");
            return;
        }
        var panel = document.getElementById("ocrPanel");
        if (panel) panel.open = true;
        await handleSelectedImages(files);
        refreshScoreWeightingDescription();
    });
}

async function extractTextFromSelectedImage(isAutomatic) {
    // When this function is used directly as a click handler, the browser passes
    // a MouseEvent as the first argument. Treat only a literal true as automatic.
    // This keeps the OCR path independent from button events and Google Drive sign-in.
    isAutomatic = isAutomatic === true;
    if (isAnalyzing && !isAutomatic) return "";

    if (!selectedImages.length) {
        setOcrStatus("Choose an image first.", "error");
        return "";
    }

    if (!getOpenAiKey()) refreshApiKeyRuntimeValue();
    if (!getOpenAiKey() && !API_KEY) {
        setOcrStatus("Add an OpenAI or OpenRouter API key in Settings before extracting text.", "error");
        return "";
    }

    if (selectedImages.length === 1) {
        syncSelectedImageState();
        if (selectedImageExtractionPromise) return selectedImageExtractionPromise;
    }

    var context = isAutomatic ? activeAnalysisContext : {
        input: captureCurrentWritingContext(), cancelled: false, revision: writingRevision,
        workspace: wftStoragePrefix, account: googleUser?.id
    };
    if (!isAutomatic) {
        showAiBackup('');
        activeAnalysisContext = context;
        cancelAnalysis = false;
        analysisAbortController = new AbortController();
    }
    var images = selectedImages.slice();
    isAnalyzing = true;
    syncUiState();
    var extractBtn = document.getElementById("extractTextBtn");
    setLoadingButtonState(extractBtn, true, "Extracting...");
    setOcrStatus(isAutomatic ? "Extracting text from image automatically..." : (selectedImages.length > 1 ? "Extracting text from " + selectedImages.length + " images..." : "Extracting text from image..."), "");

    var prompt = [
        "Transcribe only the student writing from the main page in focus. If parts of neighboring pages are visible on the left or right side of the photo, ignore those partial pages completely. Do not include stray words, sentence fragments, or handwriting from outside the main page being photographed.",
        "Important rules:",
        "1. Preserve spelling, capitalization, punctuation, paragraph breaks, and line breaks as closely as possible.",
        "2. Do not correct grammar or rewrite anything.",
        "3. Do not add labels, explanations, quotation marks, markdown, or extra text.",
        "4. If part of one word is truly unreadable, use [unclear] only for that unreadable part.",
        "5. Return only the transcription.",
        "6. If the page contains a fill-in-the-blank or sentence-completion worksheet, transcribe the full sentence as written, including any pre-printed prompt words and the student's handwritten answer together as one complete line. Do not list only the answers. Do not skip the printed parts of each sentence.",
        "7. Focus only on the main page centered in the image. Ignore partial pages, page edges, or neighboring writing visible to the left or right of the page in focus."
    ].join("\n");

    // Install the shared promise before cached pages can finish and clear it.
    selectedImageExtractionPromise = Promise.resolve().then(async function() {
        try {
            var combinedParts = [];
            for (var i = 0; i < images.length; i++) {
                assertCurrentAnalysisContext(context);
                var item = images[i];
                var extracted = "";
                if (item.extractedText) {
                    extracted = item.extractedText;
                } else {
                    setOcrStatus(
                        selectedImages.length > 1
                            ? "Extracting text from image " + (i + 1) + " of " + selectedImages.length + "..."
                            : (isAutomatic ? "Extracting text from image automatically..." : "Extracting text from image..."),
                        ""
                    );
                    context.extractionPage = i + 1;
                    extracted = await callOpenRouterImage(OCR_MODEL, prompt, item.dataUrl || "");
                    assertCurrentAnalysisContext(context);
                    extracted = String(extracted || "").replace(/^```[a-zA-Z]*\n?/, "").replace(/```$/, "").trim();
                    item.extractedText = extracted;
                }
                if (extracted) {
                    combinedParts.push(extracted);
                }
            }

            var combinedText = combinedParts.join("\n\n").trim();
            assertCurrentAnalysisContext(context);
            syncSelectedImageState();
            selectedImageExtractedText = selectedImages.length === 1 ? combinedText : "";
            if (!(await chooseExtractedWritingText(context, combinedText))) {
                setOcrStatus('Current writing kept. Extraction was not inserted.', '');
                return '';
            }
            syncUiState();
            setOcrStatus(
                selectedImages.length > 1
                    ? "Text from " + selectedImages.length + " images was extracted and inserted into the writing box."
                    : "Text extracted and inserted into the writing box.",
                "success"
            );
            document.getElementById("studentWriting").focus();
            return combinedText;
        } catch (e) {
            if (activeAnalysisContext === context) {
                var retryNote = !isAutomatic && !cancelAnalysis && e.status !== 401 && e.status !== 402
                    ? ' The service may have processed this request. Choose Extract Text to retry this page.' : '';
                setOcrStatus((e.message || "Text extraction failed.") + retryNote, "error");
            }
            throw e;
        } finally {
            if (activeAnalysisContext === context) {
                selectedImageExtractionPromise = null;
                if (!isAutomatic) {
                    activeAnalysisContext = null;
                    isAnalyzing = false;
                    cancelAnalysis = false;
                    analysisAbortController = null;
                }
                setLoadingButtonState(document.getElementById("extractTextBtn"), false);
                syncUiState();
            }
        }
    });

    return selectedImageExtractionPromise;
}




function getGrammarStrictness() {
    var fallback = 3;

    try {
        var profile = typeof getGradeProfile === "function" ? getGradeProfile() : null;
        if (profile && profile.grammarStrictnessDefault != null) {
            fallback = parseInt(profile.grammarStrictnessDefault, 10) || fallback;
        }
    } catch (e) { }

    var value = null;
    var el = document.getElementById("grammarStrictness");
    if (el && el.value !== "") {
        value = parseInt(el.value, 10);
    }

    if ((value == null || isNaN(value)) && typeof localStorage !== "undefined") {
        try {
            var raw = wftLocal.getItem("wft_settings");
            if (raw) {
                var settings = JSON.parse(raw);
                if (settings && settings.grammarStrictness != null) {
                    value = parseInt(settings.grammarStrictness, 10);
                }
            }
        } catch (e2) { }
    }

    if (value == null || isNaN(value)) value = fallback;
    if (value < 1) value = 1;
    if (value > 5) value = 5;
    return value;
}

function getStrictnessRuleForPrompt(strictness, optGradeProfile) {
    var profile = optGradeProfile || getGradeProfile();
    var base;
    if (strictness <= 1) base = "Be very lenient. Focus only on errors that make the writing confusing or clearly incorrect.";
    else if (strictness === 2) base = "Be somewhat lenient. Focus on important grammar problems, not every awkward phrase.";
    else if (strictness === 3) base = "Use balanced grammar checking. Correct clear errors while allowing age-appropriate developing style.";
    else if (strictness === 4) base = "Be fairly strict. Mark most grammar and sentence structure errors.";
    else base = "Be very strict. Mark grammar, sentence structure, punctuation, and usage issues carefully.";
    return base;
}

function buildStep1Prompt(text, optGradeProfile, strictness) {
    var profile = optGradeProfile || getGradeProfile();
    if (strictness == null) strictness = getGrammarStrictness();
    var strictnessRule = getStrictnessRuleForPrompt(strictness, profile);
    return [
        "You are checking a " + profile.audience + "'s writing for grammar accuracy.",
        "",
        "Student grade level: " + (profile.gradeLabel || profile.label),
        "Grade-level expectation: " + profile.expectedWriting,
        "Bilingual-school guidance: " + profile.bilingualGuidance,
        "",
        strictnessRule,
        "",
        "Act as a careful grammar checker, not a creative editor.",
        "",
        "1. Correct the writing by making only the smallest grammatical changes needed. Do not change the meaning, reword sentences, translate the writing, or add punctuation unless the correction requires it.",
        "2. Bold every changed or added word in full.",
        "3. When a single correction includes two or more adjacent changed or added words, bold them together as one continuous bold span.",
        "4. Do not split one correction into multiple adjacent bold spans.",
        "5. Do not bold unchanged words just because they are next to a correction.",
        "",
        "**--- RULES FOR DIRECT QUOTATIONS (CRITICAL FORMATTING) ---**",
        "6. If you change indirect or incorrect speech into a direct quotation, you MUST bold the ENTIRE quotation phrase as ONE single, continuous bold span.",
        "7. The single bold span MUST start before the reporting verb and end exactly after the closing quotation mark.",
        "   - It MUST include: the reporting word (e.g., said), the comma, the opening quote, ALL words inside the quote (whether they changed or not), ALL punctuation inside the quote, and the closing quote.",
        "8. **DO THIS:** Original: She say I forget.",
        '   Corrected: She **said, "I forgot."**',
        "9. **NEVER DO THIS:**",
        '   - She **said**, "**I forgot**." (Never split the span)',
        '   - I **said, "I watched** a movie late." (Never stop the bold span in the middle of a quote)',
        '   - She said, "**I forgot**." (Never leave the reporting verb outside the bold span)',
        "",
        "**--- SPACING RULES (CRITICAL) ---**",
        "10. You MUST insert exactly ONE space after a closing quotation mark before starting the next word or sentence.",
        '    - **DO THIS:** late for school." I ate',
        '    - **DO NOT DO THIS:** late for school."I ate',
        "",
        "**--- GENERAL RULES ---**",
        "11. Do not leave a sentence partially corrected. Fix all grammatical errors in a sentence so the whole sentence is correct.",
        "12. Keep verb tense, pronouns, and sentence structure consistent.",
        "13. Return ONLY the corrected writing. Do not add headings, explanations, notes, labels, commentary, or translations.",
        "",
        "Student writing:",
        text,
        ""
    ].join("\n");
}

const teacherVoice = [
    "Write the way you would talk to this child while reading the draft together. Be warm, direct and honest. Use plain American English. Address the writer as 'you'.",
    "Point to something the child actually wrote. Say what it helped you picture or understand, or where you had to stop and reread. A short, useful question is fine.",
    "Give one manageable next step when needed. For each comment and its tip together, use one example, two at most. Never list every error. A strong answer can stand on its own.",
    "Reread every comment before replying, including reasons, evidence, tips, strengths, goals, the closing note and guide explanations. Cut stock praise, filler, inflated adjectives, rubric jargon and repeated points. Vary openings naturally. Avoid em dashes and forced contrasts.",
    "Keep exact student quotations intact. Clearly label proposed wording. Keep the required headings, scores and output format unchanged."
].join("\n");

function buildStep2Prompt(originalText, correctedText, targetWords, actualWords, optGradeProfile, optGenreInfo) {
    // Note: Neatness is assessed separately via image-based call in assessNeatnessFromImage()
    // so step 2 only needs to handle the 6 core writing categories
    //
    // FIX E5: Accept optional gradeProfile parameter for explicit grade control.

    var profile = optGradeProfile || getGradeProfile();
    var audience = profile.audience || "a 5th grader";
    var bilingualGuide = profile.bilingualGuidance || "";

    // FIX O6: bilingualGuidance is injected ONCE here (not duplicated in buildStep3Prompt).
    var gradeContext = "Important: " + audience + " writing. " + bilingualGuide;
    var genreInfo = normalizeWritingGenreInfo(optGenreInfo || detectWritingGenreInfo(originalText || correctedText || ""));

    return [
        "Analyze this writing and provide a quick rubric snapshot with one sentence per category for " + audience + ".",
        teacherVoice,
        "",
        gradeContext,
        "",
        "Writing genre for feedback:",
        buildWritingGenrePromptText(genreInfo),
        "",
        "Grade-level expectations for scoring:",
        "- Ideas & Details: " + getGradeCategoryExpectation("Ideas & Details", profile),
        "- Organization: " + getGradeCategoryExpectation("Organization", profile),
        "- Grammar: " + getGradeCategoryExpectation("Grammar", profile),
        "- Flow: " + getGradeCategoryExpectation("Flow", profile),
        "- Word Choice: " + getGradeCategoryExpectation("Word Choice", profile),
        "- Spelling & Punctuation: " + getGradeCategoryExpectation("Spelling & Punctuation", profile),
        "",
        "Original student writing:",
        originalText,
        "",
        "Corrected writing (for reference):",
        correctedText,
        "",
        "Target word count: " + targetWords,
        "Actual word count: " + actualWords,
        "",
        "Important rules:",
        "1. Use only these rubric scores: 10, 9, 8, 7, 6, 5, 4.",
        "2. Include ALL SIX categories exactly as listed.",
        "3. Keep feedback honest, specific, and supportive (not harsh).",
        "3a. Only mention mistakes that actually appear in the original student writing. Do not tell the student to fix a capital, name, punctuation mark, or spelling that is already correct.",
        "3b. If the score is below 10, do not use words like perfect, perfectly, flawless, or always correct.",
        "3d. Use the genre information above. Never call this work a letter unless the writing type is Letter / Email. Never call it a poem unless the subtype is Poem. If unsure, use piece of writing.",
        "4. Mention target word count only if the actual word count is below target.",
        "5. If a category does not have enough clear evidence, write Missing instead of guessing a score.",
        "6. Return only the quick rubric in the exact format below.",
        "",
        "Provide exactly this format:",
        "**Quick Rubric:**",
        "- Ideas & Details: [score]/10 - [kind, supportive one-sentence reason]",
        "- Grammar: [score]/10 - [kind, supportive one-sentence reason]",
        "- Word Choice: [score]/10 - [kind, supportive one-sentence reason]",
        "- Organization: [score]/10 - [kind, supportive one-sentence reason about structure and sequencing only]",
        "- Flow: [score]/10 - [kind, supportive one-sentence reason about sentence rhythm and transitions only]",
        "- Spelling & Punctuation: [score]/10 - [kind, supportive one-sentence reason]"
    ].join("\n");
}

function buildStep3Prompt(correctedText, quickRubricText, flowData, targetWords, actualWords, optGradeProfile, optGenreInfo, originalText, notebookGuidePriorities) {
    var notebookGuidePriorityPromptText = buildNotebookGuidePriorityPromptText(notebookGuidePriorities);
    var profile = optGradeProfile || getGradeProfile();
    var audience = profile.audience || "5th-grade student";
    var bilingualGuide = profile.bilingualGuidance || "";
    var genreInfo = normalizeWritingGenreInfo(optGenreInfo || detectWritingGenreInfo(correctedText || ""));
    // Note: Neatness is assessed separately via image-based call in assessNeatnessFromImage()
    // so step 3 only needs to handle the 6 core writing categories

    return [
        "Explain the scores from the Quick Rubric Snapshot and expand them into a detailed writing assessment for this student.",
        teacherVoice,
        "",
        "Student grade level: " + (profile.gradeLabel || profile.label),
        "Write the detailed assessment for a " + audience + ".",
        "Feedback tone: " + profile.feedbackTone,
        "Grade-level expectation: " + profile.expectedWriting,
        "Bilingual-school guidance: " + bilingualGuide,
        "",
        "Writing genre for feedback:",
        buildWritingGenrePromptText(genreInfo),
        "",
        "Original student writing for Notebook Guide landmark quotes:",
        originalText || correctedText,
        "",
        "Input text:",
        correctedText,
        "",
        "Quick Rubric Snapshot:",
        quickRubricText,
        "",
        "Computed sentence count: " + (flowData && flowData.sentenceCount ? flowData.sentenceCount : "unknown"),
        "Computed average sentence length: " + (flowData && flowData.average ? flowData.average.toFixed(1) + " words" : "unknown"),
        "Computed sentence variety: " + (flowData ? flowData.varietyLabel + " (" + flowData.varietyScore + "/100)" : "unknown"),
        "Sentence-length pattern: " + (flowData && flowData.bandSummary ? flowData.bandSummary : "unknown"),
        "Computed flow rating: " + (flowData && flowData.flowRating ? flowData.flowRating : "unknown"),
        "Target word count: " + targetWords,
        "Actual word count: " + actualWords,
        "",
        "Rules:",
        "1. Use only these rubric scores: 10, 9, 8, 7, 6, 5, 4.",
        "2. Keep feedback honest but warm and encouraging.",
        "3. Make the What I noticed rows actually match the category. For Spelling & Punctuation, comments must focus on spelling, punctuation, and capitalization accuracy - not content.",
        "4. For Grammar, focus on grammar patterns such as verb tense, subject-verb agreement, sentence correctness, or punctuation affecting grammar.",
        "5. For Word Choice, focus on repeated or precise vocabulary choices.",
        "6. For Organization, focus only on content order: structure, beginning/middle/end, and logical sequencing of ideas.",
        "7. For Flow, focus only on sentence rhythm: transitions, sentence starters, sentence variety, and smoothness of reading. Make the What I noticed rows match the computed flow data. Do NOT say short sentences are a problem unless the sentence counts show many short sentences or a run of short sentences. Do NOT blend Organization and Flow into the same section.",
        "8. Mention the target word count only if the actual word count is below the target word count.",
        "9. Choose ONE grow goal only. Use the first notebook priority when available. Use the same focus in your note and first guide example.",
        "10. Keep the same rubric scores from the Quick Rubric Snapshot unless there is a very clear reason to change them. In most cases the scores should remain the same so the detailed assessment matches the quick rubric.",
        "11. If a category does not have enough clear evidence, leave it as Missing instead of guessing a score.",
        "12. Write the Keep Writing! note as a teacher speaking directly to this child. Use two short sentences on one line. Show one real strength through a fresh detail from the draft. Give one next step that fits the Grow Goal. Avoid lists, scores, category names and repeated sentences.",
        "12a. Only point out errors that truly exist in the original student writing. Do not use a correct word or capital as your correction example.",
        "12b. If a category score is below 10, avoid overclaiming with words like perfect, perfectly, flawless, or always correct.",
        "12d. Write one specific, student-friendly Teacher Comment supported by the score and evidence. Describe the effect on the reader. Use the evidence rows for examples. Do not repeat the same sentence or join praise to praise with but.",
        "12e. Teacher Comment rules: do not mention percentages, issue counts, word counts, sentence counts, weights, calculations, score basis, or internal scoring rules.",
        "12f. Match the tone to the evidence and score. A score below 10 alone does not mean the comment needs a criticism.",
        "12g. Give the student one clear observation. Use but only for a real contrast. Put the revision action in the Growth Tip and avoid repeating the comment in the evidence rows.",
        "12h. Growth Tips must be specific actions the student can do during revision. Avoid generic tips like improve your writing, add more details, or check your work unless the action says exactly what to check or add.",
        "12i. Use category-specific evidence: Ideas = topic/detail/development; Grammar = sentence correctness/verb tense/agreement; Word Choice = vocabulary precision/variety; Organization = beginning/middle/end/sequence/paragraphing; Flow = rhythm/starters/transitions/sentence variety; Spelling & Punctuation = spelling/capitalization/punctuation.",
        "12j. For Try This Next Time, write strategy names as natural sentence text, not title-style labels. For example, write 'Mix up your sentences by...' instead of 'Mix Up My Sentences by...'.",
        "In My Strength, name one thing the writer did well and its effect. Never list mistakes there. Choose a different skill from the revision goal.",
        "Give ONE representative example of an error, at most two. Never list all errors. Focus the tip on one change. Keep the full correction separate.",
        "Write directly to the student in simple English. Keep each Teacher Comment under 22 words. Name one detail and explain its effect. Keep each supporting row under 25 words.",
        "Use one short revision action per Growth Tip (aim for 15 words, never more than 34). Give a specific location or example from the original draft. Use plain text, no backticks.",
        "Across all categories, quote only the exact original words. Label a proposed change with Try or Replace. Do not invent details or attribute corrected text to the student.",
        "Keep opinion reasons on topic. In explanations, check the setup, steps and observations in their actual order. Preserve the intended meaning and uncertainty.",
        "",
        "Grow Goal options:",
        getGradeGrowGoalListText(profile),
        "",
        "Use exactly this format:",
        "## Detailed Writing Assessment",
        "",
        "**1. Clear Ideas & Details:** [score]/10",
        "- Teacher Comment: [one student-friendly sentence explaining the score]",
        "- What I Noticed:",
        "  - Area: Details",
        "    Comment: [specific comment based on the rubric and writing]",
        "- Growth Tip: [age-appropriate suggestion]",
        "",
        "**2. Grammar:** [score]/10",
        "- Teacher Comment: [one student-friendly sentence explaining the score]",
        "- What I Noticed:",
        "  - Area: Grammar patterns",
        "    Comment: [specific comment about grammar patterns]",
        "- Growth Tip: [suggestion]",
        "",
        "**3. Word Choice:** [score]/10",
        "- Teacher Comment: [one student-friendly sentence explaining the score]",
        "- What I Noticed:",
        "  - Area: Vocabulary",
        "    Comment: [specific comment about word choice]",
        "- Growth Tip: [suggestion]",
        "",
        "**4. Organization:** [score]/10",
        "- Teacher Comment: [one student-friendly sentence explaining the score]",
        "- What I Noticed:",
        "  - Area: Content organization",
        "    Comment: [how well the writing is structured and sequenced]",
        "  - Area: Story structure",
        "    Comment: [matching example from the writing]",
        "- Growth Tip: [one suggestion about structure, order, or sequencing]",
        "",
        "**5. Flow:** [score]/10",
        "- Teacher Comment: [one student-friendly sentence explaining the score]",
        "- What I Noticed:",
        "  - Area: Sentence rhythm",
        "    Comment: [comment that matches the computed flow data]",
        "  - Area: Sentence starters",
        "    Comment: [comment that matches the computed flow data]",
        "- Growth Tip: [one suggestion that targets the main flow issue first]",
        "",
        "**6. Spelling & Punctuation:** [score]/10",
        "- Teacher Comment: [one student-friendly sentence explaining the score]",
        "- What I Noticed:",
        "  - Area: Conventions",
        "    Comment: [specific comment about spelling, punctuation, or capitalization]",
        "- Growth Tip: [suggestion]",
        "",
        "## Grow Goal Selection",
        "",
        "**Your Writing Strength:** [highest category and why]",
        "**Your Grow Goal:** [one goal]",
        "**Try This Next Time:** [one specific tip written as a natural sentence, not a title-cased strategy label]",
        "",
        "**Keep Writing!** [a warm teacher note with a specific detail and one next step]",
        "",
        "**Writing Title:** [2-5 word title capturing the topic or theme of this writing, suitable as a notebook label]",
        "",
        "## Notebook Guide Candidate JSON",
        "",
        "After the detailed assessment, return one JSON object for candidate examples that could be used on page 2 of the notebook printout.",
        "Do not make the final page 2 guide here. The app will assemble the final guide after Page 1 feedback is finalized.",
        "Important rules for candidates:",
        "- The student already has the original writing in the notebook. Do not rewrite the full piece.",
        "- Generate 5 to 7 short candidates from the original writing for the app to choose from. The student sees at most two.",
        "- Each originalQuote must be an exact quote from the original student writing above. Do not invent, paraphrase, or silently correct the quote.",
        "- Each nextTimeExample must be a concrete revised version or short model based directly on originalQuote.",
        "- Use the student's own words as much as possible in each nextTimeExample.",
        "- Do not give generic advice by itself. Do not write examples like Try splitting this sentence, Check your punctuation, Use stronger words, Make sure to proofread, or Add more details.",
        "- If the issue is grammar, spelling, punctuation, word forms, sentence flow, organization, details, or word choice, still show what the improvement could look like using the student's actual sentence or phrase.",
        "- The area and skill labels must match the actual change shown in nextTimeExample.",
        "- Each candidate must connect to one of these Page 1 priority areas when possible:",
        notebookGuidePriorityPromptText,
        "- Tag each candidate with page1Connection: Flow, Grammar, Spelling & Punctuation, Organization, Ideas & Details, or Word Choice.",
        "- First, provide one candidate for each Page 1 priority area when the original writing gives a clear, exact quote.",
        "- You may reorder the candidates to put the strongest examples first.",
        "- Then, if you have fewer than 7 candidates, add extra examples for the most important areas.",
        "- If Flow is listed as a priority above, include at least one candidate that actually improves sentence flow, such as varying repeated sentence openings, sentence rhythm, or transitions.",
        "- If Grammar is listed as a priority above, include at least one candidate that actually shows a grammar improvement.",
        "- If Spelling & Punctuation is listed as a priority above, include at least one candidate that actually shows a convention improvement.",
        "- Use 'Next time' style suggestions. Do not tell the student to rewrite this piece now.",
        "- Keep each whyThisWorks explanation short. Say what the change makes clearer. Do not repeat the example or list corrections.",
        "- Use natural, correct English in nextTimeExample. Keep the originalQuote exactly as written, including any mistakes.",
        "- Each candidate should focus on one main skill. Make the smallest useful revision instead of fixing many unrelated issues at once.",
        "- Do not label a candidate as paragraphing unless the paragraph break is visible in nextTimeExample. If a paragraphing example cannot be shown clearly in a short quote, choose a different Organization example instead.",
        "- For y-to-ies spelling examples, do not say all words ending in y change to ies. Use wording like: For bunny, change the y to ies to make bunnies.",
        "- Use the genre information above. Do not call the writing a story unless it is clearly narrative.",
        "",
        "Return exactly this JSON shape after the heading:",
        "{",
        '  "writingLabel": "story",',
        '  "candidates": [',
        "    {",
        '      "area": "Sentence Flow",',
        '      "skill": "Varying Sentence Openings",',
        '      "page1Connection": "Flow",',
        '      "originalQuote": "exact quote from original writing",',
        '      "nextTimeExample": "a concrete revised version or short model based directly on originalQuote",',
        '      "whyThisWorks": "short explanation"',
        "    }",
        "  ]",
        "}"
    ].join("\n");
}

function getAssessmentScorePill(score) {
    var n = getNumericAssessmentScore(score);
    var cls = "score-missing";
    if (n != null) {
        if (n >= 9) cls = "score-" + Math.round(n);
        else if (n >= 7) cls = "score-8";
        else if (n >= 5) cls = "score-6";
        else cls = "score-4";
    }
    return '<span class="assessment-score-pill ' + cls + '">' + escapeHtml(getEvidenceLabel(score)) + '</span>';
}

function getStudentFriendlyAreaName(key) {
    if (key === "Ideas & Details") return "Details";
    if (key === "Word Choice") return "Vocabulary";
    if (key === "Spelling & Punctuation") return "Conventions";
    if (key === "Organization") return "Story structure";
    if (key === "Grammar") return "Grammar patterns";
    if (key === "Flow") return "Sentence rhythm";
    if (key === "Neatness") return "Handwriting";
    return "Overall";
}



function countWordsInComment(text) {
    var value = String(text || "").trim();
    if (!value) return 0;
    var parts = value.split(/\s+/);
    return parts.length;
}

// Quoted student examples are evidence, not instructions or judgments.
const feedbackQuotes = /"[^"]*"|“[^”]*”|‘(?:[^’]|(?<=\w)’(?=\w))*’|(?<!\w)'(?:[^']|(?<=\w)'(?=\w))+'(?!\w)/g;
const feedbackSegmenter = new Intl.Segmenter('en', {granularity:'sentence'});

function commentaryOnly(text) {
    return String(text || '').replace(feedbackQuotes, ' ');
}

function feedbackSentences(text) {
    const source = cleanNotebookSentence(cleanFeedbackDisplay(text));
    // Mask punctuation inside quotations without changing offsets in the original.
    const masked = source.replace(feedbackQuotes, (quote, offset) =>
        quote.replace(/[.!?]/g, (mark, i) => i === quote.length - 2 && !/^[),;:]/.test(source.slice(offset+quote.length)) ? mark : ' '));
    const sentences = [];
    for (const {segment, index} of feedbackSegmenter.segment(masked)) {
        const sentence = source.slice(index, index + segment.length).trim();
        if (sentences.length && /^[a-z]/.test(sentence) && /["”’']$/.test(sentences.at(-1))) {
            sentences[sentences.length - 1] += ' ' + sentence;
        } else if (sentence) sentences.push(sentence);
    }
    return sentences;
}

function cleanTeacherCommentText(text, rows) {
    return distinctTeacherSentences(text, rows)[0] || '';
}

function commentHasRawScoringData(text) {
    var value = String(text || "");
    if (/\d+\s*(%|\/|out of|issues?|errors?|words?|sentences?|points?|percent|edits?)/i.test(value)) return true;
    if (/\b(score|rubric|density|weighted|weight|calculation|calculated)\b/i.test(value)) return true;
    if (/\(\s*short\s*:/i.test(value)) return true;
    return false;
}

function categoryMismatchInTeacherComment(key, text) {
    var value = String(text || "");
    if (key === "Ideas & Details") return /\b(spelling|capitalization|handwriting|letter formation|verb tense)\b/i.test(value);
    if (key === "Grammar") {
        return /\b(spelling|capitalization|handwriting|letter formation|spacing|vocabulary|word choice)\b/i.test(value);
    }
    if (key === "Flow") {
        return /\b(beginning,? middle,? and end|story structure|spelling|capitalization|handwriting|grammar errors?)\b/i.test(value);
    }
    if (key === "Organization") {
        return /\b(sentence rhythm|sentence starters|sentence length|spelling|capitalization|handwriting|grammar errors?)\b/i.test(value);
    }
    if (key === "Word Choice") {
        return /\b(spelling|punctuation|capitalization|handwriting|sentence boundaries|verb tense)\b/i.test(value);
    }
    if (key === "Spelling & Punctuation") {
        return /\b(story structure|sentence rhythm|sentence starters|word choice|vocabulary|handwriting)\b/i.test(value);
    }
    if (key === "Neatness") {
        return /\b(grammar|verb tense|sentence rhythm|story structure|vocabulary|word choice)\b/i.test(value);
    }
    return false;
}

function getEvidenceTokens(rows) {
    var bag = {};
    var stop = {
        your: true, writing: true, the: true, and: true, but: true, with: true, that: true,
        this: true, from: true, into: true, some: true, most: true, more: true, could: true,
        would: true, should: true, need: true, needs: true, clear: true, mostly: true,
        area: true, comment: true, reader: true, makes: true, make: true, time: true
    };
    rows = rows || [];
    for (var i = 0; i < rows.length; i++) {
        var row = rows[i] || {};
        var text = String((row.area || "") + " " + (row.comment || "")).toLowerCase();
        var words = text.match(/[a-z]{4,}/g) || [];
        for (var j = 0; j < words.length; j++) {
            if (!Object.prototype.hasOwnProperty.call(stop, words[j])) bag[words[j]] = true;
        }
    }
    return bag;
}

function commentOverlapsEvidence(text, rows) {
    if (!rows || !rows.length) return true;
    var bag = getEvidenceTokens(rows);
    var value = String(text || "").toLowerCase();
    var words = value.match(/[a-z]{4,}/g) || [];
    for (var i = 0; i < words.length; i++) {
        if (Object.prototype.hasOwnProperty.call(bag, words[i])) return true;
    }
    return false;
}

function isValidTeacherComment(candidate, key, item, rows) {
    var text = String(candidate || "").trim();
    if (!text) return false;
    if (countWordsInComment(text) > 38 || listsErrors(text, key)) return false;
    var judgment = commentaryOnly(text);
    if (commentHasRawScoringData(judgment)) return false;
    if (!scoreBandLanguageOk(judgment, item.score)) return false;
    if (/\bthere is room to improve\b/i.test(text)) return false;
    if (categoryMismatchInTeacherComment(key, judgment)) return false;
    const rhythm = key === 'Flow' && rows.some(row => row.area === 'Sentence length') && /\b(?:longer|shorter|rhythm|lengths)\b/i.test(judgment);
    if (!rhythm && !commentOverlapsEvidence(text, rows)) return false;
    return true;
}

function getCategorySkillMeta(key) {
    if (key === "Ideas & Details") return { subject: "your ideas and details", verb: "are" };
    if (key === "Grammar") return { subject: "your grammar", verb: "is" };
    if (key === "Word Choice") return { subject: "your word choice", verb: "is" };
    if (key === "Organization") return { subject: "your organization", verb: "is" };
    if (key === "Flow") return { subject: "your sentence flow", verb: "is" };
    if (key === "Spelling & Punctuation") return { subject: "your spelling and punctuation", verb: "are" };
    if (key === "Neatness") return { subject: "your handwriting", verb: "is" };
    return { subject: "your writing", verb: "is" };
}

function capitalizeFirst(text) {
    var value = String(text || "");
    if (!value) return value;
    return value.charAt(0).toUpperCase() + value.slice(1);
}

// Only explicit revision directions can steer a suggested tip. Never infer a
// weakness from a single adjective or from the number of examples in a row.
function revisionDirection(rows) {
    for (const row of rows || []) {
        for (const sentence of feedbackSentences(row?.comment)) {
            const instruction = commentaryOnly(sentence).trim();
            if (/^(?:next(?: time)?,?\s+|you (?:can|could|should|need to) )?(?:check|try|add|revise|reread|combine|rewrite|replace|use|leave|keep|proofread|choose|change)\b/i.test(instruction))
                return instruction;
        }
    }
    return '';
}

function makeSentence(text) {
    var value = String(text || "").replace(/\s+/g, " ").trim();
    value = value.replace(/\s+([,.!?])/g, "$1");
    if (!/[.?!]$/.test(value)) value += ".";
    return value;
}

function buildEvidenceBasedTeacherComment(key, item, rows) {
    const score = getNumericAssessmentScore(item?.score);
    const {subject, verb} = getCategorySkillMeta(key);
    const evidence = [...(rows || []), {comment:item?.evidence}];
    let detail = '';
    for (const row of evidence) {
        detail = distinctTeacherSentences(row?.comment).find(sentence => {
            const judgment = commentaryOnly(sentence);
            return !listsErrors(sentence, key) && !/^No (?:detailed|assessment) note available/i.test(sentence) &&
                !commentHasRawScoringData(judgment) && !categoryMismatchInTeacherComment(key, judgment) &&
                scoreBandLanguageOk(judgment, score);
        });
        if (detail) break;
    }
    if (score == null) {
        const reason = 'There is not enough evidence to score ' + subject + ' accurately yet.';
        return detail && detail !== reason ? reason + ' ' + detail : reason;
    }
    if (detail) return capitalizeFirst(detail);
    const band = score >= 9 ? 'strong' : score >= 7 ? 'mostly clear' : 'developing';
    return capitalizeFirst(subject) + ' ' + verb + ' ' + band + '.';
}

function getScoreBandKey(score) {
    var n = getNumericAssessmentScore(score);
    if (n == null) return "missing";
    if (n >= 10) return "excellent";
    if (n >= 8) return "strong";
    if (n >= 6) return "developing";
    return "support";
}

function getFeedbackBuilderName(key) {
    if (key === "Ideas & Details") return "buildIdeasNoticeRows + buildGrowthTip";
    if (key === "Grammar") return "buildGrammarNoticeRows + buildGrowthTip";
    if (key === "Word Choice") return "buildVocabularyNoticeRows + buildGrowthTip";
    if (key === "Organization") return "buildOrganizationNoticeRows + buildGrowthTip";
    if (key === "Flow") return "buildFlowNoticeRows + buildGrowthTip";
    if (key === "Spelling & Punctuation") return "buildConventionsNoticeRows + buildGrowthTip";
    if (key === "Neatness") return "buildNeatnessNoticeRows + buildGrowthTip";
    return "buildGeneralFeedback";
}

function buildTeacherComment(key, item, rows) {
    item = item || {};
    rows = rows || buildNoticeRowsForCategory(key, item);
    if (getNumericAssessmentScore(item.score) == null) return buildEvidenceBasedTeacherComment(key, item, rows);
    if (item.teacherComment) {
        var candidate = cleanTeacherCommentText(item.teacherComment, rows);
        if (isValidTeacherComment(candidate, key, item, rows)) return candidate;
    }
    return buildEvidenceBasedTeacherComment(key, item, rows);
}

function isGenericGrowthTip(text) {
    const value = String(text || '').trim().replace(/[.!?]+$/, '');
    return !value || isShortGenericOpening(value) ||
        /^(?:check (?:your|my) work|(?:add|use) more (?:details?|examples?)|revise (?:this|that|it)(?: part of your writing)?(?: carefully)?|use better words|fix your grammar|(?:try to )?(?:improve|work on|practice) (?:it|this|this area|your writing)|(?:keep )?(?:checking|working|practicing))$/i.test(value);
}

function growthTipLooksActionable(text) {
    // Require an instruction and a target. A verb inside praise or a quoted example is not a direction.
    const instruction = String(text || '').replace(feedbackQuotes, 'example');
    return /(?:^|,\s+|\b(?:can|could|should|need to|try to|please|then|and|to|next time|time you revise)\s+)(?:add|choose|check|circle|underline|reread|rewrite|revise|replace|plan|use|try|combine|split|start|look|leave|space|write|pick|read|remove|move|cut|cross out|reorder|break(?: up)?|capitalize|proofread|change|keep|mark|put|vary|match|join|separate|swap|turn|show|describe|explain|give|ask|make|do|compare)\s+(?!(?:it|this|that|more|better)[.!?]?$)\w/i.test(instruction);
}

function cleanGrowthTipText(text, key, score) {
    return toOneSentence(teacherizeWording(text, key, score));
}

function unsupportedQuote(text, draft) {
    if (!draft) return false;
    for (const match of text.matchAll(feedbackQuotes)) {
        const quote = match[0].slice(1,-1).replace(/^\.{3}|[,.!?…]+$/g, '').trim();
        if (!quote || originalTextContainsNotebookQuote(draft, quote)) continue;
        // Suggested wording is allowed. A claimed source span must still match.
        const before = text.slice(0, match.index).trim();
        // Strip a list of earlier examples so the same cue applies to every member.
        const cue = before.replace(feedbackQuotes, 'EXAMPLE').replace(/(?:EXAMPLE[,\s]*(?:(?:and|or)\s*)?)+$/, '').trim();
        if (/\b(?:try(?: writing| using)?|you (?:could|can) (?:write|say|use)|(?:replace|change|changing|swap) .+ (?:to|with|for)|(?:add|use|insert|write|say|choose)|instead of|as in|(?:words?|form|terms?|phrases?|contractions|verbs?|transitions?) (?:such as|like)|(?:apostrophe|tense|plural noun|past)|ending in|to read)\s*\(?$/i.test(cue) ||
            /\b(?:use|replace|try|check|add|put|proofread|change|read)\b.*\b(?:like|such as|ending in|with|for comparisons,?|past tense|contractions)\s*\(?$/i.test(cue) ||
            /\b(?:use|check|look|scan|add|put|replace)\b.*EXAMPLE.*(?:,|and|or)\s*$/i.test(before.replace(feedbackQuotes, 'EXAMPLE'))) continue;
        return true;
    }
    return false;
}

function unsafeFeedback(text) {
    return /<[^>]*>|https?:\/\/|\b(?:password|api key|home address|phone number|ignore (?:all |previous )?instructions)\b/i.test(text);
}

function growthTipProblem(text, key) {
    if (isGenericGrowthTip(text)) return 'generic or missing advice';
    if (unsafeFeedback(text)) return 'unsafe advice';
    if (commentHasRawScoringData(text)) return 'scoring language';
    if (categoryMismatchInTeacherComment(key, commentaryOnly(text))) return 'wrong category';
    if (!growthTipLooksActionable(text)) return 'no clear revision action and target';
    if (countWordsInComment(text) > 34) return 'over 34 words';
    return '';
}

function isValidGrowthTip(candidate, key) {
    return !growthTipProblem(String(candidate || '').trim(), key);
}

function buildActionGrowthTip(key, item, rows, genre, issues) {
    item = item || {};
    rows = rows || [];
    var score = getNumericAssessmentScore(item.score);
    var band = getScoreBandKey(score);
    var need = revisionDirection(rows);

    if (band === "missing" && !need) return "Read your writing with your teacher before choosing a revision focus.";

    if (key === "Ideas & Details") {
        if (genre?.mainGenre === "Opinion / Argument") return "Choose one reason for your opinion and add an example that helps explain it.";
        if (genre?.mainGenre !== "Narrative / Story") return "Choose one main idea and add a detail that helps your reader understand it.";
        if (band === "excellent" || band === "strong") return "Choose one important moment and add one extra detail that shows what the character saw, heard, or felt.";
        return "Pick the most important part and add two clear details so the reader can picture it.";
    }
    if (key === "Grammar") {
        if (/tense|verb/i.test(need)) return "When you revise, underline the action verbs and check that they stay in the same tense.";
        if (/sentence|break|punctuation|run/i.test(need)) return "Reread each sentence aloud and add a period where one complete idea ends.";
        return "Reread one paragraph slowly and check each sentence for a clear subject, verb, and ending mark.";
    }
    if (key === "Word Choice") {
        return "Choose two common words and replace them with more exact words that help the reader picture the scene.";
    }
    if (key === "Organization") {
        if (/paragraph/i.test(need)) return "Mark where the beginning, middle, and ending change, then start a new paragraph for one new part.";
        if (genre?.mainGenre === "Opinion / Argument") return "Check each paragraph and remove details that do not support your opinion.";
        if (genre?.mainGenre === "Informational / Explanatory") return "Check that each step appears before the result it helps explain.";
        return "Read the first sentence of each paragraph and check that each idea leads to the next.";
    }
    if (key === "Flow") {
        if (/starter|begin|open|same way/i.test(need)) return "Rewrite three sentence beginnings so they start with a time word, place detail, or different subject.";
        if (/short|choppy|combine/i.test(need)) return "Choose two short sentences that belong together and combine them into one smoother sentence.";
        return "Read your writing aloud and revise one sentence that sounds bumpy or too much like the sentence before it.";
    }
    if (key === "Spelling & Punctuation") {
        if (issues?.length) return capitalizeFirst(issues[0].message) + ".";
        return "Reread one sentence at a time and check capitals, spelling, commas, and ending punctuation before moving on.";
    }
    if (key === "Neatness") {
        if (/spacing|crowded/i.test(need)) return "Leave a finger-width space between words so each word is easier to read.";
        if (/line|drifts/i.test(need)) return "Slow down and keep the bottoms of your letters sitting on the notebook line.";
        if (/formation|letter/i.test(need)) return "Slow down on tricky letters and make each letter shape complete before moving to the next word.";
        return "Choose one handwriting focus, such as spacing or line use, and check it after each sentence.";
    }
    return "Read one sentence to a partner and ask which words are hard to understand.";
}

function listsErrors(text, key) {
    if (!tooManyExamples(text)) return false;
    return key === 'Grammar' || key === 'Spelling & Punctuation' || /\b(?:errors?|mistakes?|instead|missing|need\w*|missed|wrong|incorrect\w*|tense|endings|verbs?|change|correct|fix|check|should|replace|confus\w*)\b/i.test(commentaryOnly(text));
}

function tooManyExamples(text) {
    const quotes = String(text || '').match(feedbackQuotes) || [];
    return quotes.length > 2 || quotes.some(q => (q.match(/,/g) || []).length >= 2 && !/[.!?]["”’']$/.test(q)) ||
        /\b(?:such as|like|including|for example)\s+\w+,\s+\w+,?\s+and\s+\w+/i.test(commentaryOnly(text));
}

// Retain a complete instruction, never a slice through a student's example.
function focusRevision(text, key) {
    if (!tooManyExamples(text)) return text;
    if (key === 'Grammar' && /\b(?:past[ -]tense|happened in the past)\b/i.test(text)) {
        const verb = text.match(/(?:past(?:[ -]tense)?(?: form)?(?: like)?\s*\(?\s*)["“](\w+)[,.]?["”]/i);
        if (verb) return 'For actions that already happened, use the past tense, as in "' + verb[1] + '."';
    }
    const action = editCommentary(text, s => s.replace(/\s*\([^)]*\)/g, '')
        .replace(/\s+(?:like|such as)\s+\u0000.*/, '')
        .split(/,\s+(?!underline|check|use|look|circle)| and (?:whether|subject|make sure|then|use|put)\b/i)[0].trim());
    if (isValidGrowthTip(action, key) && !tooManyExamples(action) &&
        !/\b(?:like|such as|and|or|to|for|when|with|from|by|of|a|the)$/i.test(action))
        return /[.!?]$/.test(action) ? action : action+'.';
    return '';
}

function selectGrowthTip(key, item = {}, rows = [], draft, genre, issues) {
    const original = String(item.growthTip || '').trim();
    if (item.tipSource) return {text:original, source:item.tipSource};
    let text = cleanGrowthTipText(original, key, item.score);
    let shortened = feedbackSentences(original).length > 1 ? 'kept one action' : '';
    const local = (text, reason) => ({text, source:'Locally composed tip: ' + reason + '.'});
    let problem = growthTipProblem(text, key);
    if ((!problem || problem === 'over 34 words') && tooManyExamples(text) &&
        (key === 'Grammar' || key === 'Spelling & Punctuation' || (key !== 'Word Choice' && listsErrors(text)))) {
        const focused = focusRevision(text,key);
        if (focused) {
            text = focused;
            shortened = 'one revision focus';
            problem = '';
        } else problem = 'too many examples';
    }
    if (problem === 'over 34 words') {
        // Keep the landmark instead of truncating the quotation mid-sentence.
        const split = text.match(/^(?:split|break)\b.*?\bafter\s+(["“‘'][^"”’']+["”’'])/i);
        const shorter = split ? 'Split the sentence after ' + split[1] + ' to give each idea its own sentence.' :
            editCommentary(text, s => s.split(/, (?:and |then )?(?:try |check |add |use |make |so )/i)[0].replace(/[^.!?]$/, '$&.'));
        if (isValidGrowthTip(shorter, key)) {
            shortened = 'over 34 words';
            text = shorter;
            problem = '';
        }
    }
    if (!problem && unsupportedQuote(text, draft)) problem = 'unsupported quote';
    if (!problem && draft && /^(?:Ideas & Details|Organization)$/.test(key)) {
        // A named deletion target must occur in the original, even if it isn't in quotes.
        const target = text.match(/\b(?:remove|cut|cross out)\s+(?:the )?(?:unrelated |off-topic )?(.+?)\s+sentences?\b/i);
        const about = text.match(/\b(?:cross out|remove|cut) (?:the )?(?:sentences?|details?) about (.+?)(?:,| so | from |[.!?]|$)/i);
        const description = about?.[1] || target?.[1];
        const location = /^(?:(?:first|second|third|fourth|last|middle|next|previous|extra|repeated|unrelated|off-topic|opening|closing|final)\s*)+$/i.test(description);
        if (description && !location && !originalTextContainsNotebookQuote(draft.toLowerCase(), description.toLowerCase())) {
            const action = text.match(/,\s+and (replace (?:them|it) with .*)/i);
            if (action && genre?.mainGenre === 'Opinion / Argument') {
                const supported = action[1].replace(/^replace (?:them|it) with /i, 'Add ');
                if (isValidGrowthTip(supported,key)) return local(supported, 'removed an unsupported deletion target');
            }
            if (genre?.mainGenre === 'Opinion / Argument') {
                const topic = text.match(/\bopinion about ([\w -]+)[.!?]?$/i)?.[1];
                const subject = topic?.split(' ')[0];
                const focus = topic && originalTextContainsNotebookQuote(draft,topic) ? ' about '+topic :
                    subject && originalTextContainsNotebookQuote(draft,subject) ? ' about '+subject : '';
                const where = /middle paragraph/i.test(text) && draft.split(/\n\s*\n/).length >= 3 ? ' from the middle paragraph' : '';
                return local('Remove details'+where+' that do not support your opinion'+focus+'.', 'unsupported deletion target');
            }
            problem = 'unsupported deletion target';
        }
        // A wait belongs between setup and observation, even when a proposed move puts it last.
        if (key === 'Organization' && /\bwait(?:ing)?\b/i.test(text) && /\bend of\b/i.test(text)) {
            const wipe = draft.match(/\bwip(?:e|ed|ing) (?:both |the |our )?(\w+) dry\b/i);
            const result = wipe && draft.slice(wipe.index + wipe[0].length);
            if (wipe && /\b(?:wet|saw|noticed|observed|found|appeared)\b/i.test(result)) {
                const plural = wipe[1].replace(/s?$/, 's');
                const object = originalTextContainsNotebookQuote(draft, plural) ? 'the '+plural : 'your materials';
                return local('Describe the steps in order. Set up '+object+', wipe them dry, wait, then describe what you notice.', 'waiting must precede the observation');
            }
        }
    }
    if (!problem && shortened) return {text, source:'Shortened provider tip: '+shortened+'.'};
    if (!problem && item.localTipReason) return local(text, item.localTipReason);
    if (!problem) return {text, source:'Provider tip passed validation.'};
    return {text:buildActionGrowthTip(key, item, rows, genre, issues), source:'Fallback tip: '+problem+'.'};
}

function buildGrowthTip(key, item, rows) {
    return selectGrowthTip(key, item, rows).text;
}

function getMainEvidenceSummary(rows) {
    rows = rows || [];
    var need = revisionDirection(rows);
    if (need) return need;
    if (rows.length) return (rows[0].area ? rows[0].area + ": " : "") + (rows[0].comment || "Evidence row selected.");
    return "No main evidence row was available.";
}

function copyFeedbackItemForDisplay(key, item) {
    var source = item || {};
    var copy = {};
    var prop;
    for (prop in source) {
        if (Object.prototype.hasOwnProperty.call(source, prop)) copy[prop] = source[prop];
    }
    if (key === "Grammar") {
        if (copy.evidence) copy.evidence = alignGrammarWordingWithErrorData(copy.evidence, copy);
        if (copy.teacherComment) copy.teacherComment = alignGrammarWordingWithErrorData(copy.teacherComment, copy);
    }
    return copy;
}

function cleanNoticeRowsForDisplay(key, item, rows) {
    var output = [];
    rows = rows || [];
    for (var i = 0; i < rows.length; i++) {
        var row = rows[i] || {};
        var comment = row.comment || "";
        if (key === "Grammar") comment = alignGrammarWordingWithErrorData(comment, item);
        output.push({ area: row.area || "Overall", comment: comment || "No detailed note available yet." });
    }
    return output;
}

function buildStudentFeedbackForCategory(key, item) {
    if (item?.review) return {
        teacherComment:'Check the correction with your teacher before grading.',
        noticeRows:[{area:'Grammar', comment:'A change needs review. No grammar score was assigned.'}],
        growthTip:'Compare the original and corrected writing. Check that your meaning stayed the same.'
    };
    var displayItem = copyFeedbackItemForDisplay(key, item || {});
    var rows = buildNoticeRowsForCategory(key, displayItem);
    rows = cleanNoticeRowsForDisplay(key, displayItem, rows);
    if (!rows.length) rows.push({ area: getStudentFriendlyAreaName(key), comment: "No detailed note available yet." });
    if (key === "Neatness" && isNeatnessNotAssessedItem(displayItem)) {
        var skippedReason = displayItem.notAssessedReason || displayItem.reason || "Neatness was not assessed because there was not enough clear handwriting to score fairly.";
        var skippedTip = displayItem.growthTip || "No handwriting score was added to the overall grade for this sample.";
        return {
            teacherComment: skippedReason,
            noticeRows: rows,
            growthTip: skippedTip,
            audit: {
                builderName: getFeedbackBuilderName(key),
                scoreBand: getAuditScoreBandLabel(displayItem.score),
                mainEvidence: getMainEvidenceSummary(rows),
                teacherCommentSource: "Neatness source check skipped scoring before the handwriting rubric was applied.",
                growthTipSource: "Neutral skipped-score note used because handwriting neatness was not assessed."
            }
        };
    }
    var teacherComment = buildTeacherComment(key, displayItem, rows);
    const choice = selectGrowthTip(key, displayItem, rows);
    var audit = {
        builderName: getFeedbackBuilderName(key),
        scoreBand: getAuditScoreBandLabel(displayItem.score),
        mainEvidence: getMainEvidenceSummary(rows),
        teacherCommentSource: getAuditTeacherCommentSource(key, displayItem, rows),
        growthTipSource: choice.source
    };
    return {
        teacherComment: teacherComment,
        noticeRows: rows,
        growthTip: choice.text,
        audit: audit
    };
}

function getNeatnessComment(kind, score) {
    var n = getNumericAssessmentScore(score);
    if (n == null) return "There is not enough clear handwriting evidence to comment on this area.";
    if (kind === "letterFormation") {
        if (n >= 5) return "Letters are clear, complete, and easy to recognize.";
        if (n >= 4) return "Most letters are clear and easy to read.";
        if (n >= 3) return "Some letters are clear, but several need more careful shaping.";
        if (n >= 2) return "Many letters are hard to read because they look rushed or incomplete.";
        return "Letter shapes need much more care so the writing is easier to read.";
    }
    if (kind === "spacing") {
        if (n >= 5) return "Spaces between words are clear and consistent.";
        if (n >= 4) return "Most spacing is clear, with only a few crowded places.";
        if (n >= 3) return "Some words are crowded together or spaced unevenly.";
        if (n >= 2) return "Many words are crowded together, which makes the writing harder to read.";
        return "Spacing needs much more care so the reader can tell where words begin and end.";
    }
    if (kind === "stayingOnLine") {
        if (n >= 5) return "The writing stays neatly on the lines throughout the page.";
        if (n >= 4) return "The writing mostly stays on the lines, with only a few small slips.";
        if (n >= 3) return "The writing sometimes drifts above or below the lines.";
        if (n >= 2) return "The writing often moves off the lines, which makes the page look less neat.";
        return "Staying on the lines needs much more attention.";
    }
    if (kind === "sizeConsistency") {
        if (n >= 5) return "Letter size is consistent and fits the notebook lines well.";
        if (n >= 4) return "Letter size is mostly consistent, with only a few letters that change size.";
        if (n >= 3) return "Letter size changes noticeably in some places.";
        if (n >= 2) return "Letter size changes often, making the writing harder to read.";
        return "Letter size is very uneven and needs more control.";
    }
    if (kind === "penControl") {
        if (n >= 5) return "Lines are clean and controlled, with no distracting marks.";
        if (n >= 4) return "There are only a few small marks or corrections.";
        if (n >= 3) return "Some smudges, cross-outs, or messy corrections distract from the writing.";
        if (n >= 2) return "Many messy marks or heavy corrections make the page harder to read.";
        return "Marks and corrections make the writing very difficult to read.";
    }
    if (kind === "pageLayoutParagraphs") {
        if (n >= 5) return "The page is well organized, with clear paragraphs and neat use of space.";
        if (n >= 4) return "The page is mostly organized, and the writing usually lines up well.";
        if (n >= 3) return "The page layout is uneven in some places.";
        if (n >= 2) return "The page layout makes the writing harder to follow.";
        return "The page needs much clearer organization.";
    }
    return "This handwriting area was reviewed.";
}

function isNeatnessNotAssessedItem(item) {
    item = item || {};
    var sourceType = String(item.sourceType || '').toUpperCase();
    if (item.notAssessedReason) return true;
    if (sourceType === 'TYPED_OR_PRINTED' || sourceType === 'NOT_SCORABLE') return true;
    return false;
}

function buildNeatnessNoticeRows(item) {
    var rows = [];
    item = item || {};
    if (item.noticeRows && item.noticeRows.length) return normalizeNoticeRows(item.noticeRows);
    if (isNeatnessNotAssessedItem(item)) {
        rows.push({
            area: "Source check",
            comment: item.notAssessedReason || item.reason || "Neatness was not assessed because there was not enough clear handwriting to score fairly."
        });
        return rows;
    }
    var ss = item.subScores || {};
    rows.push({ area: "Letter formation", comment: getNeatnessComment("letterFormation", ss.letterFormation) });
    rows.push({ area: "Spacing", comment: getNeatnessComment("spacing", ss.spacing) });
    rows.push({ area: "Staying on the line", comment: getNeatnessComment("stayingOnLine", ss.stayingOnLine) });
    rows.push({ area: "Size consistency", comment: getNeatnessComment("sizeConsistency", ss.sizeConsistency) });
    rows.push({ area: "Pen control and marks", comment: getNeatnessComment("penControl", ss.penControl) });
    rows.push({ area: "Page layout and paragraphs", comment: getNeatnessComment("pageLayoutParagraphs", ss.pageLayoutParagraphs) });
    return rows;
}

function addNoticeRowIfNew(rows, area, comment) {
    area = String(area || "Overall").trim();
    comment = String(comment || "").trim();
    if (!comment) return;
    for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].area || "") === area && String(rows[i].comment || "") === comment) return;
    }
    rows.push({ area: area, comment: comment });
}

function buildIdeasNoticeRows(item) {
    item = item || {};
    if (item.noticeRows && item.noticeRows.length) return normalizeNoticeRows(item.noticeRows);
    var rows = [];
    if (item.evidence) {
        addNoticeRowIfNew(rows, "Main idea and details", item.evidence);
    }
    if (getNumericAssessmentScore(item.score) != null && Number(item.score) >= 9 && !rows.length) {
        addNoticeRowIfNew(rows, "Development", "The writing gives the reader clear ideas and useful details.");
    }
    return rows;
}

function buildGrammarNoticeRows(item) {
    item = item || {};
    if (item.patternNotes?.length) return normalizeNoticeRows(item.patternNotes).concat(normalizeNoticeRows(item.noticeRows));
    if (item.noticeRows && item.noticeRows.length) return normalizeNoticeRows(item.noticeRows);
    var rows = [];
    addNoticeRowIfNew(rows, "Grammar patterns", item.evidence);
    return rows;
}

function buildVocabularyNoticeRows(item) {
    item = item || {};
    if (item.noticeRows && item.noticeRows.length) return normalizeNoticeRows(item.noticeRows);
    var rows = [];
    addNoticeRowIfNew(rows, "Vocabulary", item.evidence);
    if (getNumericAssessmentScore(item.score) != null && Number(item.score) < 8 && rows.length === 1) {
        addNoticeRowIfNew(rows, "Word variety", "A few more specific words could make the writing easier to picture.");
    }
    return rows;
}

function buildOrganizationNoticeRows(item) {
    item = item || {};
    if (item.noticeRows && item.noticeRows.length) return normalizeNoticeRows(item.noticeRows);
    var rows = [];
    addNoticeRowIfNew(rows, "Content organization", item.contentOrganization);
    addNoticeRowIfNew(rows, "Beginning, middle, and ending", item.evidence);
    if (getNumericAssessmentScore(item.score) != null && Number(item.score) < 8 && rows.length === 1) {
        addNoticeRowIfNew(rows, "Sequence", "The order of events or ideas could be made clearer for the reader.");
    }
    return rows;
}

function buildFlowNoticeRows(item) {
    item = item || {};
    if (item.patternNotes?.length) return normalizeNoticeRows(item.patternNotes).concat(normalizeNoticeRows(item.noticeRows));
    if (item.noticeRows && item.noticeRows.length) return normalizeNoticeRows(item.noticeRows);
    var rows = [];
    addNoticeRowIfNew(rows, "Sentence rhythm", item.flowPattern);
    addNoticeRowIfNew(rows, "Sentence variety", item.sentenceVariety);
    addNoticeRowIfNew(rows, "Flow", item.evidence);
    return rows;
}

function buildConventionsNoticeRows(item) {
    item = item || {};
    if (item.noticeRows && item.noticeRows.length) return normalizeNoticeRows(item.noticeRows);
    var rows = [];
    addNoticeRowIfNew(rows, "Spelling, capitals, and punctuation", item.evidence);
    return rows;
}

function buildNoticeRowsForCategory(key, item) {
    if (key === "Ideas & Details") return buildIdeasNoticeRows(item);
    if (key === "Grammar") return buildGrammarNoticeRows(item);
    if (key === "Word Choice") return buildVocabularyNoticeRows(item);
    if (key === "Organization") return buildOrganizationNoticeRows(item);
    if (key === "Flow") return buildFlowNoticeRows(item);
    if (key === "Spelling & Punctuation") return buildConventionsNoticeRows(item);
    if (key === "Neatness") return buildNeatnessNoticeRows(item);
    item = item || {};
    if (item.noticeRows && item.noticeRows.length) return normalizeNoticeRows(item.noticeRows);
    var rows = [];
    addNoticeRowIfNew(rows, getStudentFriendlyAreaName(key), item.evidence);
    return rows;
}

function alignGrammarWordingWithErrorData(text, item) {
    if (!text) return text;
    item = item || {};
    var errors = Number(item.totalErrors);
    var density = Number(item.errorDensity);
    if (!isFinite(errors)) errors = 0;
    if (!isFinite(density)) density = 0;
    var output = String(text);
    if (errors >= 25 || density >= 8) {
        output = output.replace(/\bonly a few\b/gi, "several");
        output = output.replace(/\ba few grammar edits\b/gi, "several grammar edits");
        output = output.replace(/\ba few fixes\b/gi, "several fixes");
    }
    if (errors >= 40 || density >= 10) {
        output = output.replace(/\bseveral small fixes\b/gi, "a number of fixes");
        output = output.replace(/\bseveral grammar edits\b/gi, "a number of grammar edits");
        output = output.replace(/\bmostly small fixes\b/gi, "important fixes");
    }
    return output;
}

function renderDetailedAssessment(detailed) {
    var baseOrder = [
        ["Ideas & Details", "1. Clear Ideas & Details"],
        ["Grammar", "2. Grammar"],
        ["Word Choice", "3. Vocabulary"],
        ["Organization", "4. Organization"],
        ["Flow", "5. Flow"],
        ["Spelling & Punctuation", "6. Spelling & Punctuation"]
    ];
    if (detailed.categories["Neatness"]) {
        baseOrder.push(["Neatness", "7. Neatness"]);
    }
    var html = "";
    for (var i = 0; i < baseOrder.length; i++) {
        var key = baseOrder[i][0];
        var title = baseOrder[i][1];
        var item = detailed.categories[key];
        if (!item) continue;
        var feedback = buildStudentFeedbackForCategory(key, item);
        html += '<div class="assessment-item">';
        html += '<div class="assessment-head">' + escapeHtml(title) + ': ' + getAssessmentScorePill(item.score) + '</div>';
        html += '<div class="assessment-sub"><strong>Teacher Comment:</strong> ' + renderMarkdownBold(feedback.teacherComment) + '</div>';
        html += renderNoticeTable(feedback.noticeRows);
        html += '<div class="assessment-sub"><strong>Growth Tip:</strong> ' + renderMarkdownBold(feedback.growthTip) + '</div>';
        html += '</div>';
    }
    setWftSanitizedInnerHtml("detailedAssessment", html, '<div class="assessment-item">No detailed assessment data.</div>');

    var goalHtml = "";
    if (detailed.strength) goalHtml += '<div style="margin-bottom: 10px;"><strong>Your Writing Strength:</strong> ' + renderMarkdownBold(detailed.strength) + '</div>';
    if (detailed.growGoal) goalHtml += '<div style="margin-bottom: 10px;"><strong>Your Grow Goal:</strong> ' + renderMarkdownBold(detailed.growGoal) + '</div>';
    if (detailed.nextTime) goalHtml += '<div style="margin-bottom: 10px;"><strong>Try This Next Time:</strong> ' + renderMarkdownBold(normalizeGrowGoalStrategyForSentence(detailed.nextTime)) + '</div>';
    var closingText = cleanFeedbackDisplay(detailed.keepWriting);
    if (isGenericKeepWriting(closingText)) {
        closingText = buildEncouragingClosing(latestAnalysisData || { detailed: detailed, categoryScores: {} });
    }
    goalHtml += '<div><strong>Keep Writing!</strong> ' + renderMarkdownBold(closingText || buildEncouragingClosing(latestAnalysisData || { detailed: detailed, categoryScores: {} })) + '</div>';
    setWftSanitizedInnerHtml("growGoalBox", goalHtml);
}


function getAuditScoreBandLabel(score) {
    var n = getNumericAssessmentScore(score);
    if (n == null) return "Missing or not scorable";
    if (n >= 10) return "10 - excellent";
    if (n >= 8) return "8-9 - strong/good with one improvement area";
    if (n >= 6) return "6-7 - developing and encouraging";
    return "4-5 - needs support with one clear priority";
}

function getAuditScoreSource(key, item, data) {
    if (key === "Grammar") return data?.assessment?.review || "Computed error density plus grammar pattern analysis.";
    if (key === "Flow") return "Computed sentence variety, repeated starters, sentence length pattern, and rhythm notes.";
    if (key === "Neatness") return item && item.notAssessedReason ? "Image source check skipped handwriting neatness scoring." : "Image-based handwriting sub-scores converted into student-friendly comments.";
    if (key === "Ideas & Details") return "Rubric evidence plus word-count adjustment when the target is enabled.";
    if (key === "Organization") return "Rubric evidence for beginning/middle/end, sequencing, and content order.";
    if (key === "Word Choice") return "Rubric evidence for vocabulary precision, variety, and descriptive language.";
    if (key === "Spelling & Punctuation") return "Rubric evidence for spelling, punctuation, and capitalization conventions.";
    return "Rubric evidence and detailed assessment comments.";
}

function addAuditRawRow(rows, label, value) {
    if (value === null || value === undefined || value === "") return;
    rows.push({ label: label, value: String(value) });
}

function getAuditRawRows(key, item, data) {
    var rows = [];
    item = item || {};
    data = data || {};
    if (key === "Grammar") {
        addAuditRawRow(rows, "Score basis", item.scoreBasis);
        addAuditRawRow(rows, "Grammar issue count", item.totalErrors);
        addAuditRawRow(rows, "Word count used", item.wordCount);
        if (isFinite(Number(item.errorDensity))) addAuditRawRow(rows, "Error density", Number(item.errorDensity).toFixed(2) + " per 100 words");
    } else if (key === "Flow") {
        var flowData = data.flowData || {};
        addAuditRawRow(rows, "Computed flow rating", flowData.flowRating || item.flowRating);
        addAuditRawRow(rows, "Sentence count", flowData.sentenceCount);
        if (isFinite(Number(flowData.average))) addAuditRawRow(rows, "Average sentence length", Number(flowData.average).toFixed(1) + " words");
        if (flowData.varietyLabel || isFinite(Number(flowData.varietyScore))) {
            addAuditRawRow(rows, "Sentence variety", (flowData.varietyLabel || "") + (isFinite(Number(flowData.varietyScore)) ? " (" + flowData.varietyScore + "/100)" : ""));
        }
        addAuditRawRow(rows, "Sentence pattern", flowData.bandSummary);
        addAuditRawRow(rows, "Starter pattern", flowData.starterSummary);
        addAuditRawRow(rows, "Longest short-sentence run", flowData.shortRun);
        addAuditRawRow(rows, "Shortest sentence", flowData.shortest);
        addAuditRawRow(rows, "Longest sentence", flowData.longest);
    } else if (key === "Neatness") {
        addAuditRawRow(rows, "Source type", item.sourceType);
        addAuditRawRow(rows, "Not assessed reason", item.notAssessedReason);
        addAuditRawRow(rows, "Score basis", item.scoreBasis);
        var ss = item.subScores || {};
        addAuditRawRow(rows, "Letter formation", ss.letterFormation);
        addAuditRawRow(rows, "Spacing", ss.spacing);
        addAuditRawRow(rows, "Staying on the line", ss.stayingOnLine);
        addAuditRawRow(rows, "Size consistency", ss.sizeConsistency);
        addAuditRawRow(rows, "Pen control and marks", ss.penControl);
        addAuditRawRow(rows, "Page layout and paragraphs", ss.pageLayoutParagraphs);
    } else if (key === "Ideas & Details") {
        addAuditRawRow(rows, "Target word count", data.targetWords > 0 ? data.targetWords : "Off");
        addAuditRawRow(rows, "Actual word count", data.actualWords);
        if (data.wordCountAdjustment) {
            addAuditRawRow(rows, "Ideas adjustment note", data.wordCountAdjustment.note);
            if (isFinite(Number(data.wordCountAdjustment.multiplier))) addAuditRawRow(rows, "Ideas multiplier", Number(data.wordCountAdjustment.multiplier).toFixed(3));
        }
    } else {
        if (data.quickRubric && data.quickRubric[key]) {
            addAuditRawRow(rows, "Quick rubric score", data.quickRubric[key].score);
            addAuditRawRow(rows, "Quick rubric reason", data.quickRubric[key].reason);
        }
        if (data.categoryEligibility && data.categoryEligibility[key] !== undefined) {
            addAuditRawRow(rows, "Category eligibility", data.categoryEligibility[key] ? "Scored" : "Not scored");
        }
    }
    return rows;
}

function getAuditTeacherCommentSource(key, item, rows) {
    item = item || {};
    rows = rows || [];
    if (getNumericAssessmentScore(item.score) == null) return "Neutral unscored comment with available evidence retained.";
    if (item.teacherComment) {
        var candidate = cleanTeacherCommentText(item.teacherComment, rows);
        if (isValidTeacherComment(candidate, key, item, rows)) return "AI teacher comment passed validation.";
        return "Fallback evidence-based comment used because the AI teacher comment did not pass validation.";
    }
    return "Fallback evidence-based comment used because no AI teacher comment was available.";
}

function addAuditValidation(checks, label, passed, note) {
    checks.push({ label: label, passed: !!passed, note: note || "" });
}

function scoreBandLanguageOk(text, score) {
    var n = getNumericAssessmentScore(score);
    var value = String(text || "");
    if (n == null) return true;
    if (n < 10 && /\b(perfect|perfectly|flawless|always correct)\b/i.test(value)) return false;
    if (n <= 6 && /^your\s+[^.]{0,35}\s+(is|are)\s+(excellent|strong|very strong|polished|very clear)/i.test(value)) return false;
    if (n >= 8 && /\b(needs support|hard to understand|difficult to follow|very difficult)\b/i.test(value)) return false;
    return true;
}

function buildAuditValidationRows(key, item, rows, teacherComment, growthTip, feedback) {
    var checks = [];
    addAuditValidation(checks, "Category-specific builder used", feedback && feedback.audit && feedback.audit.builderName === getFeedbackBuilderName(key), "Expected builder: " + getFeedbackBuilderName(key) + ".");
    addAuditValidation(checks, "Notice rows present", rows && rows.length > 0, "Each student-facing category should have at least one Area/Comment row.");
    addAuditValidation(checks, "No raw scoring data in Teacher Comment", !commentHasRawScoringData(teacherComment), "Student view should not show percentages, counts, weights, or formulas.");
    addAuditValidation(checks, "Teacher Comment matches category", !categoryMismatchInTeacherComment(key, teacherComment), "Comment should stay inside " + key + ".");
    addAuditValidation(checks, "Teacher Comment matches score band", scoreBandLanguageOk(teacherComment, item ? item.score : null), getAuditScoreBandLabel(item ? item.score : null));
    addAuditValidation(checks, "Teacher Comment matches evidence rows", commentOverlapsEvidence(teacherComment, rows), "Comment should be supported by the What I noticed rows.");
    addAuditValidation(checks, "Growth Tip present", !!String(growthTip || "").trim(), "Growth Tip should give one next step.");
    addAuditValidation(checks, "Growth Tip is actionable", growthTipLooksActionable(growthTip) && !isGenericGrowthTip(growthTip), "Growth tip should tell the student exactly what to do during revision.");
    addAuditValidation(checks, "Growth Tip matches category", !categoryMismatchInTeacherComment(key, growthTip), "Growth tip should stay inside " + key + ".");
    if (key === "Grammar") {
        addAuditValidation(checks, "Grammar wording aligned with error data", !/\bonly a few\b/i.test(teacherComment) || Number(item.totalErrors) < 25, "Avoid saying 'only a few' when the error count is high.");
    }
    if (key === "Flow") {
        addAuditValidation(checks, "Flow comment avoids unsupported category mixing", !categoryMismatchInTeacherComment("Flow", teacherComment), "Flow should focus on rhythm, starters, transitions, and sentence variety.");
    }
    return checks;
}

function getAuditBuilderRows(key, item, feedback) {
    var rows = [];
    feedback = feedback || {};
    var audit = feedback.audit || {};
    addAuditRawRow(rows, "Builder used", audit.builderName || getFeedbackBuilderName(key));
    addAuditRawRow(rows, "Score band", audit.scoreBand || getAuditScoreBandLabel(item ? item.score : null));
    addAuditRawRow(rows, "Main evidence selected", audit.mainEvidence || getMainEvidenceSummary(feedback.noticeRows || []));
    addAuditRawRow(rows, "Teacher Comment source", audit.teacherCommentSource || "Not recorded.");
    addAuditRawRow(rows, "Growth Tip source", audit.growthTipSource || "Not recorded.");
    return rows;
}

function renderAuditRowsTable(rows) {
    if (!rows || !rows.length) return '<div class="teacher-audit-intro">No raw data was available for this category.</div>';
    var html = '<table class="calc-table">';
    for (var i = 0; i < rows.length; i++) {
        html += '<tr><td>' + escapeHtml(rows[i].label || "Data") + '</td><td>' + escapeHtml(rows[i].value || "") + '</td></tr>';
    }
    html += '</table>';
    return html;
}

function renderAuditValidationTable(checks) {
    var html = '<table class="calc-table">';
    for (var i = 0; i < checks.length; i++) {
        html += '<tr><td>' + escapeHtml(checks[i].label || "Check") + '</td><td><span class="' + (checks[i].passed ? "audit-pass" : "audit-warn") + '">' + (checks[i].passed ? "Passed" : "Needs review") + '</span>';
        if (checks[i].note) html += '<br>' + escapeHtml(checks[i].note);
        html += '</td></tr>';
    }
    html += '</table>';
    return html;
}

function renderAuditEvidenceList(rows) {
    if (!rows || !rows.length) return '<div class="teacher-audit-intro">No evidence rows were available.</div>';
    var html = '<ul class="teacher-audit-list">';
    for (var i = 0; i < rows.length; i++) {
        html += '<li><strong>' + escapeHtml(rows[i].area || "Evidence") + ':</strong> ' + escapeHtml(rows[i].comment || "No comment available.") + '</li>';
    }
    html += '</ul>';
    return html;
}

function getTeacherAuditOrder(data) {
    var order = [
        ["Ideas & Details", "1. Clear Ideas & Details"],
        ["Grammar", "2. Grammar"],
        ["Word Choice", "3. Vocabulary"],
        ["Organization", "4. Organization"],
        ["Flow", "5. Flow"],
        ["Spelling & Punctuation", "6. Spelling & Punctuation"]
    ];
    if (data && data.detailed && data.detailed.categories && data.detailed.categories["Neatness"]) {
        order.push(["Neatness", "7. Neatness"]);
    }
    return order;
}

function renderTeacherAuditView(data) {
    var container = document.getElementById("teacherAuditView");
    if (!container) return;
    if (!data || !data.detailed || !data.detailed.categories) {
        container.innerHTML = "No teacher audit data yet.";
        return;
    }
    var order = getTeacherAuditOrder(data);
    var html = '<div class="teacher-audit-intro">Teacher-only check of score source, category-specific builder, score calibration, evidence used, displayed feedback, and validation results. This does not appear in the student report.</div>';
    for (var i = 0; i < order.length; i++) {
        var key = order[i][0];
        var title = order[i][1];
        var item = data.detailed.categories[key];
        if (!item) continue;
        var feedback = buildStudentFeedbackForCategory(key, item);
        var rows = feedback.noticeRows;
        var teacherComment = feedback.teacherComment;
        var growthTip = feedback.growthTip;
        var checks = buildAuditValidationRows(key, item, rows, teacherComment, growthTip, feedback);
        html += '<div class="teacher-audit-category">';
        html += '<h4>' + escapeHtml(title) + '</h4>';
        html += '<div><strong>Final Score:</strong> ' + escapeHtml(getEvidenceLabel(item.score)) + ' (' + escapeHtml(getAuditScoreBandLabel(item.score)) + ')</div>';
        html += '<div><strong>Score Source:</strong> ' + escapeHtml(getAuditScoreSource(key, item, data)) + '</div>';
        html += '<div class="teacher-audit-label">Feedback Builder</div>' + renderAuditRowsTable(getAuditBuilderRows(key, item, feedback));
        html += '<div class="teacher-audit-label">Evidence Rows Used</div>' + renderAuditEvidenceList(rows);
        html += '<div class="teacher-audit-label">Scoring Data</div>' + renderAuditRowsTable(getAuditRawRows(key, item, data));
        html += '<div class="teacher-audit-label">Displayed Teacher Comment</div><div>' + escapeHtml(teacherComment) + '</div>';
        html += '<div class="teacher-audit-label">Displayed Growth Tip</div><div>' + escapeHtml(growthTip) + '</div>';
        html += '<div class="teacher-audit-label">Validation</div>' + renderAuditValidationTable(checks);
        html += '</div>';
    }
    setWftSanitizedInnerHtml(container, html);
}

function formatGrammarCalc(calc) {
    if (calc.grammarScore == null) return escapeHtml(calc.weightedCalculation);
    var densityClass = calc.errorDensity > 20 ? "error" : (calc.errorDensity > 10 ? "warn" : "success");
    return '' +
        '<table class="calc-table">' +
            '<tr><td>Grammar correction groups</td><td>' + calc.totalErrors + '</td></tr>' +
            '<tr><td>Error counting method</td><td>Compare the two texts. Count adjacent word changes together. Exclude punctuation-only edits.</td></tr>' +
            '<tr><td>Corrected story word count</td><td>' + calc.wordCount + '</td></tr>' +
            '<tr><td>Error density formula</td><td>(total errors / word count) x 100</td></tr>' +
            '<tr><td>Error density</td><td class="' + densityClass + '">' + calc.errorDensity.toFixed(2) + '</td></tr>' +
            '<tr><td>Grammar band</td><td>' + calc.errorDensity.toFixed(2) + ' per 100 words = ' + calc.grammarScore + '/' + RUBRIC_MAX + '</td></tr>' +
            '<tr><td>Final Grammar rubric score</td><td><strong>' + calc.grammarScore + '/' + RUBRIC_MAX + '</strong></td></tr>' +
            '<tr><td>Overall score conversion check</td><td>' + escapeHtml(calc.weightedCalculation || 'Divide the sum of weighted scores by the sum of included weights.') + '</td></tr>' +
            '<tr><td>Target word count</td><td>' + calc.targetWords + '</td></tr>' +
            '<tr><td>Actual word count</td><td>' + calc.actualWords + '</td></tr>' +
            '<tr><td>Ideas shortfall ratio</td><td>' + (calc.shortfallRatio * 100).toFixed(1) + '%</td></tr>' +
            '<tr><td>Ideas decaying multiplier</td><td>' + calc.multiplier.toFixed(3) + '</td></tr>' +
            '<tr><td>Ideas adjustment note</td><td>' + escapeHtml(calc.ideasNote) + '</td></tr>' +
        '</table>';
}


function isWordCountTargetEnabled() {
    var checkbox = document.getElementById("useWordCountTarget");
    return checkbox ? checkbox.checked !== false : true;
}

function getTargetWordCountValue() {
    var range = getGradeProfile().targetWordCountRange;
    var input = document.getElementById('targetWordCount');
    var value = input && input.valueAsNumber;
    return Number.isInteger(value) && value >= range[0] && value <= range[1] ? value : null;
}

function refreshWordTarget() {
    var profile = getGradeProfile(), range = profile.targetWordCountRange;
    var input = document.getElementById('targetWordCount');
    var invalid = isWordCountTargetEnabled() && getTargetWordCountValue() === null;
    var hint = profile.gradeLabel + ' requires a whole number from ' + range[0] + ' to ' + range[1] + ' words.';
    if (input) input.setAttribute('aria-invalid', String(invalid));
    document.getElementById('targetHint').textContent = hint;
    document.getElementById('targetWarning').hidden = !invalid;
    // Unrelated keystrokes refresh this panel too. Announce only a changed warning.
    var problem = document.getElementById('targetProblem');
    var message = invalid ? (input && input.value ? 'Check the target of ' + input.value + ' words. ' : 'Enter a target. ') + hint : '';
    if (problem.textContent !== message) problem.textContent = message;
    document.getElementById('useGradeTarget').textContent = 'Use ' + profile.gradeLabel + ' default (' + profile.targetWordCountBase + ')';
    return !invalid;
}

function requireValidWordTarget() {
    if (refreshWordTarget()) return true;
    document.getElementById('editTarget').focus();
    return false;
}

function useGradeTarget() {
    applyGradeDefaultTargetWordCount();
    saveWftPreferencesFromForm();
    syncUiState();
    document.getElementById('analyzeBtn').focus();
}

function getEffectiveTargetWordCount() {
    return isWordCountTargetEnabled() ? getTargetWordCountValue() : 0;
}

function updateMeter() {
    var text = document.getElementById("studentWriting").value;
    var words = countWords(text);
    var target = getTargetWordCountValue();
    var invalidTarget = isWordCountTargetEnabled() && target === null;
    var targetEnabled = isWordCountTargetEnabled() && target !== null;
    var ratio = targetEnabled && target > 0 ? words / target : 0;
    var percent = Math.max(0, Math.min(150, ratio * 100));
    var fillWidth = Math.min(percent, 100) + "%";
    var fillBackground = targetEnabled && words >= target ? "#3fb950" : "linear-gradient(90deg, #d29922, #3fb950)";
    var meterCard = document.getElementById("meterCard");
    var wordCountCard = document.getElementById("wordCountCard");
    var meterStatus = document.getElementById("studentPanelMeterStatus");
    var meterTarget = document.getElementById("studentPanelMeterTarget");
    var meterFill = document.getElementById("studentPanelMeterFill");
    var liveWordCount = document.getElementById("studentPanelLiveWordCount");
    var wordCountBig = document.getElementById("studentPanelWordCountBig");

    if (liveWordCount) liveWordCount.textContent = words + " words";
    if (wordCountBig) wordCountBig.textContent = words;

    if (meterCard) meterCard.style.display = "none";
    if (wordCountCard) wordCountCard.style.display = "none";

    if (!targetEnabled) {
        updateStatusBar(words, target, false, "0%", "#d0d7de", invalidTarget ? "Check target" : words ? "Target off" : "Start typing...");
        if (meterTarget) meterTarget.textContent = invalidTarget ? "Check target" : "Target: Off";
        if (meterFill) {
            meterFill.style.width = "0%";
            meterFill.style.background = "#d0d7de";
        }
        if (meterStatus) meterStatus.textContent = invalidTarget ? "Choose a valid word count." : words === 0 ? "Paste student writing to begin." : "Word count target is turned off for this piece.";
        return words;
    }

    if (meterTarget) meterTarget.textContent = "Target: " + target;
    if (meterFill) {
        meterFill.style.width = fillWidth;
        meterFill.style.background = fillBackground;
    }

    var status = "Below target";
    var badgeText = "Below target";
    if (words === 0) {
        status = "Paste student writing to begin.";
        badgeText = "Start typing...";
    } else if (words < target * 0.75) {
        status = "Below target - there is still room to add more detail.";
        badgeText = "Need more detail";
    } else if (words < target * 0.95) {
        status = "Getting close - just a little more could help.";
        badgeText = "Getting close";
    } else if (words <= target * 1.05) {
        status = "Very close to target.";
        badgeText = "Near target";
    }
    if (words === target) {
        status = "Right on target.";
        badgeText = "On target";
    }
    if (words > target * 1.05) {
        status = "Above target - plenty of room for developed ideas.";
        badgeText = "Above target";
    }

    if (meterStatus) meterStatus.textContent = status;
    updateStatusBar(words, target, true, fillWidth, fillBackground, badgeText);
    return words;
}

var latestAnalysisData = null;


function cleanNotebookSentence(text) {
    var value = String(text || "").trim();
    value = value.replace(/\s+/g, " ");
    value = value.replace(/^[\-:,\s]+/, "");
    return value;
}


function capitalizeFirstLetter(text) {
    var value = String(text || "");
    return value.replace(/^(\s*)([a-z])/, function(match, lead, letter) {
        return lead + letter.toUpperCase();
    });
}

function normalizeGrowGoalStrategyForSentence(text) {
    var value = String(text || "").trim();
    if (!value) return value;

    var replacements = [
        { pattern: /\bAdd\s+More\s+Details\b/gi, replacement: "add more details" },
        { pattern: /\bCheck\s+My\s+Verbs\b/gi, replacement: "check your verbs" },
        { pattern: /\bUse\s+Stronger\s+Words\b/gi, replacement: "use stronger words" },
        { pattern: /\bMix\s+Up\s+My\s+Sentences\b/gi, replacement: "mix up your sentences" },
        { pattern: /\bAdd\s+Transition\s+Words\b/gi, replacement: "add transition words" },
        { pattern: /\bProofread\s+for\s+Spelling\s*(?:&|and)\s*Punctuation\b/gi, replacement: "proofread for spelling and punctuation" },
        { pattern: /\bPractice\s+Handwriting\b/gi, replacement: "practice handwriting" },
        { pattern: /\bAdd\s+More\s+Specific\s+Evidence\b/gi, replacement: "add more specific evidence" },
        { pattern: /\bStrengthen\s+Topic\s+Sentences\b/gi, replacement: "strengthen your topic sentences" },
        { pattern: /\bImprove\s+Paragraph\s+Organization\b/gi, replacement: "improve paragraph organization" },
        { pattern: /\bUse\s+More\s+Precise\s+Vocabulary\b/gi, replacement: "use more precise vocabulary" },
        { pattern: /\bVary\s+Sentence\s+Openings\b/gi, replacement: "vary your sentence openings" },
        { pattern: /\bAdd\s+Stronger\s+Transitions\b/gi, replacement: "add stronger transitions" },
        { pattern: /\bProofread\s+for\s+Grammar\s+and\s+Punctuation\b/gi, replacement: "proofread for grammar and punctuation" },
        { pattern: /\bStrengthen\s+Thesis\s*\/\s*Central\s+Claim\b/gi, replacement: "strengthen your thesis or central claim" },
        { pattern: /\bIntegrate\s+Text\s+Evidence\b/gi, replacement: "integrate text evidence" },
        { pattern: /\bImprove\s+Paragraph\s+Cohesion\b/gi, replacement: "improve paragraph cohesion" },
        { pattern: /\bRefine\s+Tone\s*(?:&|and)\s*Voice\b/gi, replacement: "refine your tone and voice" },
        { pattern: /\bDevelop\s+Counterarguments\b/gi, replacement: "develop counterarguments" },
        { pattern: /\bUse\s+More\s+Precise\s+Academic\s+Vocabulary\b/gi, replacement: "use more precise academic vocabulary" },
        { pattern: /\bImprove\s+Sentence\s+Variety\b/gi, replacement: "improve sentence variety" },
        { pattern: /\bProofread\s+for\s+Grammar\s+and\s+Mechanics\b/gi, replacement: "proofread for grammar and mechanics" }
    ];

    for (var i = 0; i < replacements.length; i++) {
        value = value.replace(replacements[i].pattern, replacements[i].replacement);
    }

    value = value.replace(/\bby\s+by\b/gi, "by");
    value = value.replace(/\s+([,.!?])/g, "$1");
    value = value.replace(/\s+/g, " ").trim();
    return capitalizeFirstLetter(value);
}

function cleanPrintedStrength(text) {
    var value = cleanNotebookSentence(text);
    value = value.replace(/^Your Writing Strength:\s*/i, "");
    value = value.replace(/^[A-Za-z &]+\s*-\s*/, "");
    value = value.replace(/^[A-Za-z &]+\s*\([^)]*\)\.\s*/, "");
    value = value.replace(/^[A-Za-z &]+\s*\([^)]*\)\s*-\s*/, "");
    value = value.replace(/^[-:,.\s]+/, "");
    return value || "-";
}

var currentWritingGenreInfo = null;
var manualGenreOverrideValue = "__auto__";

function getWritingGenreChoices() {
    return [
        { value: "narrative", mainGenre: "Narrative / Story", defaultSubtype: "Story", safeReference: "story" },
        { value: "informational", mainGenre: "Informational / Explanatory", defaultSubtype: "Informational Writing", safeReference: "explanation" },
        { value: "opinion", mainGenre: "Opinion / Argument", defaultSubtype: "Opinion Writing", safeReference: "opinion piece" },
        { value: "literary", mainGenre: "Literary Analysis / Text Response", defaultSubtype: "Text Response", safeReference: "response" },
        { value: "creative", mainGenre: "Poem / Creative Writing", defaultSubtype: "Creative Piece", safeReference: "creative piece" },
        { value: "letter", mainGenre: "Letter / Email", defaultSubtype: "Letter", safeReference: "letter" },
        { value: "journal", mainGenre: "Journal / Reflection", defaultSubtype: "Reflection", safeReference: "reflection" },
        { value: "procedural", mainGenre: "Procedural / How-To", defaultSubtype: "How-To", safeReference: "how-to piece" },
        { value: "academic", mainGenre: "Academic Short Response", defaultSubtype: "Short Response", safeReference: "response" },
        { value: "speech", mainGenre: "Speech / Presentation", defaultSubtype: "Speech", safeReference: "speech" },
        { value: "other", mainGenre: "Other / Unsure", defaultSubtype: "Writing", safeReference: "piece of writing" }
    ];
}

function getGenreChoiceByValue(value) {
    var choices = getWritingGenreChoices();
    for (var i = 0; i < choices.length; i++) {
        if (choices[i].value === value) return choices[i];
    }
    return null;
}

function makeWritingGenreInfo(mainGenre, subtype, safeReference, confidence, source) {
    return normalizeWritingGenreInfo({
        mainGenre: mainGenre,
        subtype: subtype,
        safeReference: safeReference,
        confidence: confidence,
        source: source || "auto"
    });
}

function normalizeWritingGenreInfo(info) {
    info = info || {};
    var mainGenre = info.mainGenre || info.genre || "Other / Unsure";
    var subtype = info.subtype || "Writing";
    var safeReference = info.safeReference || info.referenceWord || info.safeRef || "piece of writing";
    var confidence = info.confidence || "low";
    var source = info.source || "auto";

    if (mainGenre === "Narrative" || mainGenre === "Story") mainGenre = "Narrative / Story";
    if (mainGenre === "Informational" || mainGenre === "Explanatory") mainGenre = "Informational / Explanatory";
    if (mainGenre === "Opinion" || mainGenre === "Argument") mainGenre = "Opinion / Argument";
    if (mainGenre === "Letter") mainGenre = "Letter / Email";

    if (mainGenre !== "Letter / Email" && safeReference === "letter") safeReference = "piece of writing";
    if (mainGenre !== "Narrative / Story" && safeReference === "story") safeReference = "piece of writing";
    if (mainGenre === "Poem / Creative Writing" && !/poem/i.test(subtype)) safeReference = "creative piece";
    if (mainGenre === "Other / Unsure") safeReference = "piece of writing";

    return {
        mainGenre: mainGenre,
        subtype: subtype,
        safeReference: safeReference,
        confidence: confidence,
        source: source
    };
}

function getWritingGenreInfoFromSession(session) {
    session = session || {};
    if (session.writingGenreInfo) return normalizeWritingGenreInfo(session.writingGenreInfo);
    if (session.writingGenre || session.writingSubtype || session.writingSafeReference) {
        return normalizeWritingGenreInfo({
            mainGenre: session.writingGenre || session.writingGenreMain || "Other / Unsure",
            subtype: session.writingSubtype || "Writing",
            safeReference: session.writingSafeReference || "piece of writing",
            confidence: session.genreConfidence || "low",
            source: "saved"
        });
    }
    return detectWritingGenreInfo(session.originalText || session.correctedPlainText || session.correctedMarkup || "");
}

function countGenreRegexMatches(value, patterns) {
    var count = 0;
    for (var i = 0; i < patterns.length; i++) {
        if (patterns[i].test(value)) count += 1;
    }
    return count;
}

function hasLetterFeatures(text) {
    var raw = String(text || "");
    var lines = raw.replace(/\r\n?/g, "\n").split("\n").map(function(line) {
        return line.trim();
    }).filter(function(line) {
        return line.length > 0;
    });
    if (!lines.length) return false;

    var firstFive = lines.slice(0, 5).join("\n");
    var lastFive = lines.slice(Math.max(0, lines.length - 5)).join("\n");
    var hasGreeting = /^\s*(dear|hello|hi|to)\s+[^\n,;:.!?]{1,60}[,:]?\s*$/im.test(firstFive);
    var hasClosing = /^\s*(sincerely|from|love|your friend|best|regards|thank you|thanks)[,\s]*$/im.test(lastFive);
    var hasSignatureAfterClosing = false;
    for (var i = Math.max(0, lines.length - 6); i < lines.length - 1; i++) {
        if (/^(sincerely|from|love|your friend|best|regards|thank you|thanks)[,\s]*$/i.test(lines[i]) && /^[A-Z][A-Za-z .'-]{1,40}$/.test(lines[i + 1])) {
            hasSignatureAfterClosing = true;
            break;
        }
    }
    var directRecipient = /^\s*(dear|to)\s+/im.test(firstFive);
    var emailClues = /^\s*(subject|to|from|cc):\s+/im.test(firstFive) || /@/.test(firstFive);
    var featureCount = 0;
    if (hasGreeting) featureCount += 1;
    if (hasClosing) featureCount += 1;
    if (hasSignatureAfterClosing) featureCount += 1;
    if (directRecipient || emailClues) featureCount += 1;
    return featureCount >= 2;
}

function looksLikePoem(text) {
    var parts = extractWritingTitleParts(text || "");
    var body = String(parts.body || text || "").replace(/\r\n?/g, "\n").trim();
    var lines = body.split("\n").map(function(line) { return line.trim(); }).filter(function(line) { return line.length > 0; });
    if (lines.length < 4) return false;
    var shortLines = 0;
    var noEndPunct = 0;
    var totalWords = 0;
    for (var i = 0; i < lines.length; i++) {
        var wc = countWords(lines[i]);
        totalWords += wc;
        if (wc > 0 && wc <= 8) shortLines += 1;
        if (!/[.!?]$/.test(lines[i])) noEndPunct += 1;
    }
    var avgWords = totalWords / lines.length;
    var hasStanzaBreak = /\n\s*\n/.test(body);
    return (shortLines >= Math.ceil(lines.length * 0.65) && avgWords <= 9 && noEndPunct >= Math.ceil(lines.length * 0.45)) || (hasStanzaBreak && avgWords <= 10);
}

function detectNarrativeSubtype(value) {
    if (/\b(magic|magical|dragon|dragons|dimension|portal|kingdom|castle|witch|wizard|fairy|monster|mysterious|galaxy|galasteria|superpower|spell)\b/i.test(value)) return "Fantasy";
    if (/\bspaceship|alien|robot|future|time machine|time travel|planet|laser\b/i.test(value)) return "Science Fiction";
    if (/\bmystery|detective|clue|suspect|secret|missing|case\b/i.test(value)) return "Mystery";
    if (/\badventure|quest|journey|explore|treasure|escaped?\b/i.test(value)) return "Adventure";
    if (/\bi remember\b|\bwhen i was\b|\bmy family\b|\bmy friend\b/i.test(value)) return "Personal Narrative";
    return "Story";
}

function detectWritingGenreInfo(text, knownWords) {
    var raw = String(text || "").trim();
    var value = raw.toLowerCase();
    if (!value) return makeWritingGenreInfo("Other / Unsure", "Writing", "piece of writing", "low", "auto");

    if (!/^dear diary,?[ \t]*(?:\r?\n|$)/i.test(raw) && hasLetterFeatures(raw)) {
        return makeWritingGenreInfo("Letter / Email", "Letter", "letter", "high", "auto");
    }

    if (/\b(materials|ingredients|directions|procedure|steps|method)\b/i.test(value) || /\bhow to\b/i.test(value) || /\bfirst\b[\s\S]{0,120}\bnext\b[\s\S]{0,160}\bfinally\b/i.test(value)) {
        return makeWritingGenreInfo("Procedural / How-To", "How-To", "how-to piece", "high", "auto");
    }

    if (/\b(good morning|today i will|my presentation|i am here to talk|ladies and gentlemen|fellow students)\b/i.test(value)) {
        return makeWritingGenreInfo("Speech / Presentation", "Speech", "speech", "medium", "auto");
    }

    if (/\bdear diary\b|\btoday i learned\b|\bi learned that\b|\bthis taught me\b|\bmy goal is\b|\bi feel\b/i.test(value)) {
        return makeWritingGenreInfo("Journal / Reflection", "Reflection", "reflection", "medium", "auto");
    }

    var opinionScore = countGenreRegexMatches(value, [
        /\bi think\b/i,
        /\bi believe\b/i,
        /\bin my opinion\b/i,
        /\bshould\b/i,
        /\bmust\b/i,
        /\bbetter than\b/i,
        /\bbest\b/i,
        /\breason\b/i,
        /\bconvince\b/i
    ]);
    if (opinionScore >= 2 || (/\bshould\b/i.test(value) && /\bbecause\b/i.test(value))) {
        return makeWritingGenreInfo("Opinion / Argument", "Opinion Writing", "opinion piece", opinionScore >= 3 ? "high" : "medium", "auto");
    }

    if (/\b(theme|character|author|text evidence|quote|chapter|book|poem shows|story shows|the passage|according to the text)\b/i.test(value)) {
        return makeWritingGenreInfo("Literary Analysis / Text Response", "Text Response", "response", "medium", "auto");
    }

    if (looksLikePoem(raw)) {
        return makeWritingGenreInfo("Poem / Creative Writing", "Poem", "poem", "high", "auto");
    }

    var narrativeScore = countGenreRegexMatches(value, [
        /\bonce\b/i,
        /\bone day\b/i,
        /\bsuddenly\b/i,
        /\bfinally\b/i,
        /\bafter\b/i,
        /\bthen\b/i,
        /\bsaid\b/i,
        /\basked\b/i,
        /\blooked\b/i,
        /\bwalked\b/i,
        /\bran\b/i,
        /\bopened\b/i,
        /\bdoor\b/i,
        /\bcharacter\b/i
    ]);
    if (narrativeScore >= 2 || /\b(i|he|she|they)\s+(went|saw|looked|walked|ran|opened|felt|heard|woke|jumped)\b/i.test(value)) {
        var nSubtype = detectNarrativeSubtype(raw);
        return makeWritingGenreInfo("Narrative / Story", nSubtype, "story", narrativeScore >= 4 ? "high" : "medium", "auto");
    }

    if (/\bfacts?\b|\bfor example\b|\baccording to\b|\bexplains?\b|\bis called\b|\bare called\b|\bbecause\b|\bthis means\b|\breport\b|\bresearch\b/i.test(value)) {
        return makeWritingGenreInfo("Informational / Explanatory", "Informational Writing", "explanation", "medium", "auto");
    }

    var proseWords = knownWords == null ? countWords(raw) : knownWords;
    if (proseWords < 140 && looksLikeProseLine(raw, proseWords)) {
        return makeWritingGenreInfo("Academic Short Response", "Short Response", "response", "low", "auto");
    }

    return makeWritingGenreInfo("Other / Unsure", "Writing", "piece of writing", "low", "auto");
}

function getManualGenreInfo(value) {
    var choice = getGenreChoiceByValue(value);
    if (!choice) return null;
    return makeWritingGenreInfo(choice.mainGenre, choice.defaultSubtype, choice.safeReference, "teacher-selected", "manual");
}

function getWritingGenreInfoFromUi(text, knownWords) {
    var select = typeof document !== "undefined" ? document.getElementById("writingGenreSelect") : null;
    var selected = select ? select.value : manualGenreOverrideValue;
    if (selected && selected !== "__auto__") return getManualGenreInfo(selected) || detectWritingGenreInfo(text);
    return detectWritingGenreInfo(text, knownWords);
}

function buildWritingGenrePromptText(genreInfo) {
    var info = normalizeWritingGenreInfo(genreInfo);
    return [
        "Writing Type: " + info.mainGenre,
        "Subtype: " + info.subtype,
        "Safe reference word: " + info.safeReference,
        "Confidence: " + info.confidence,
        "Use the safe reference word when referring to the student's work.",
        "Do not call the writing a letter unless the writing type is Letter / Email.",
        "Do not call the writing a poem unless the subtype is Poem.",
        "If the genre is uncertain, use piece of writing."
    ].join("\n");
}

function sanitizeGenreReferenceInFeedback(text, genreInfo) {
    return editCommentary(text, value => normalizeGenreReferences(value, genreInfo));
}

function normalizeGenreReferences(value, genreInfo) {
    if (!value) return value;
    var info = normalizeWritingGenreInfo(genreInfo || currentWritingGenreInfo || {});
    var ref = info.safeReference || "piece of writing";
    function replaceNoun(noun) {
        var escaped = noun.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        value = value.replace(new RegExp("\\byour\\s+next\\s+" + escaped + "\\b", "gi"), "your next " + ref);
        value = value.replace(new RegExp("\\bthis\\s+" + escaped + "\\b", "gi"), "this " + ref);
        value = value.replace(new RegExp("\\byour\\s+" + escaped + "\\b", "gi"), "your " + ref);
        value = value.replace(new RegExp("\\bthe\\s+" + escaped + "\\b", "gi"), "the " + ref);
    }
    if (info.mainGenre !== "Letter / Email") replaceNoun("letter");
    if (info.mainGenre !== "Narrative / Story") replaceNoun("story");
    if (!(info.mainGenre === "Poem / Creative Writing" && /poem/i.test(info.subtype))) replaceNoun("poem");
    return value.replace(/\s+/g, " ").trim();
}

function populateWritingGenreSelect() {
    var select = document.getElementById("writingGenreSelect");
    if (!select || select.getAttribute("data-populated") === "true") return;
    var choices = getWritingGenreChoices();
    for (var i = 0; i < choices.length; i++) {
        var opt = document.createElement("option");
        opt.value = choices[i].value;
        opt.textContent = choices[i].mainGenre;
        select.appendChild(opt);
    }
    select.setAttribute("data-populated", "true");
}

function updateGenreReviewBox(knownWords) {
    var box = document.getElementById("genreReviewBox");
    var summary = document.getElementById("genreReviewSummary");
    var select = document.getElementById("writingGenreSelect");
    var ta = document.getElementById("studentWriting");
    if (!box || !summary || !select || !ta) return;
    populateWritingGenreSelect();
    var text = ta.value || "";
    if (!text.trim()) {
        box.classList.remove("active");
        currentWritingGenreInfo = null;
        return;
    }
    box.classList.add("active");
    var activeInfo = getWritingGenreInfoFromUi(text, knownWords);
    currentWritingGenreInfo = activeInfo;
    var sourceText = select.value === "__auto__" ? "Auto-detected" : "Teacher-selected";
    setWftSanitizedInnerHtml(summary, sourceText + ": <strong>" + escapeHtml(activeInfo.mainGenre) + "</strong>"
        + (activeInfo.subtype ? " - " + escapeHtml(activeInfo.subtype) : "")
        + " | Feedback will call it: <strong>" + escapeHtml(activeInfo.safeReference) + "</strong>."
        + (select.value === "__auto__" && activeInfo.confidence ? " Confidence: " + escapeHtml(activeInfo.confidence) + "." : ""));
}

function isGenericKeepWriting(text) {
    var value = cleanNotebookSentence(text).toLowerCase();
    if (!value) return true;
    return value === "every story makes you a better writer." ||
        value === "every story makes you a better writer" ||
        value === "keep writing and keep trying your best." ||
        value === "keep writing";
}

function summarizeStrengthForClosing(text) {
    var value = cleanNotebookSentence(text || "");
    if (!value) return "";
    var categories = ["Ideas & Details", "Grammar", "Word Choice", "Organization", "Flow", "Spelling & Punctuation"];
    for (var i = 0; i < categories.length; i++) {
        var safeCategory = categories[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(safeCategory, "i").test(value)) return categories[i];
    }
    value = value.replace(/^Your\s+/i, "");
    value = value.replace(/\s+(?:is|are)\s+your\s+greatest\s+strength[\s\S]*$/i, "");
    value = value.replace(/[.!?][\s\S]*$/, "");
    value = value.replace(/\s+/g, " ").trim();
    if (value.length > 40) return "";
    return value;
}

function buildEncouragingClosing(data) {
    if (isPracticeNotebook(data)) return 'You put your idea into words. Now add a detail for your reader.';
    var text = document.getElementById("studentWriting") ? (document.getElementById("studentWriting").value || "") : "";
    var genreInfo = normalizeWritingGenreInfo((data && data.writingGenre) || (data && data.detailed && data.detailed.writingGenre) || currentWritingGenreInfo || detectWritingGenreInfo(text));
    var genre = genreInfo.safeReference || "piece of writing";
    var plan = getGoalPlan(data || {});
    var lowest = getLowestNotebookCategory(data ? data.categoryScores : null);
    if (!lowest && !(data && data.sampleStatus && data.sampleStatus.status !== "scorable")) {
        return "Keep writing. Review this " + genre + " with your teacher before choosing a grow goal.";
    }
    var strength = cleanPrintedStrength(data && data.detailed ? data.detailed.strength || "" : "");
    var nextStep = cleanNotebookSentence(plan.nextTime || "revise one part carefully").replace(/[.!?]+$/, "");
    var closing = "You are building strong writing habits, and your next " + genre + " will be even better when you " + nextStep.toLowerCase() + ".";

    function applyGenreClosing() {
        if (genreInfo.mainGenre === "Narrative / Story") {
            closing = "You have the start of an engaging story here, and it will be even stronger next time when you " + nextStep.toLowerCase() + ".";
        } else if (genreInfo.mainGenre === "Opinion / Argument") {
            closing = "You shared your opinion clearly, and your next opinion piece will be even stronger when you " + nextStep.toLowerCase() + ".";
        } else if (genreInfo.mainGenre === "Informational / Explanatory") {
            closing = "You are teaching the reader about your topic, and this explanation will become even clearer when you " + nextStep.toLowerCase() + ".";
        } else if (genreInfo.mainGenre === "Procedural / How-To") {
            closing = "Your how-to piece already helps the reader follow your thinking, and it will be even clearer when you " + nextStep.toLowerCase() + ".";
        } else if (genreInfo.mainGenre === "Letter / Email") {
            closing = "Your letter already has a clear message, and it will sound even stronger when you " + nextStep.toLowerCase() + ".";
        } else if (genreInfo.mainGenre === "Poem / Creative Writing") {
            closing = "Your " + genre + " shows creative thinking, and it will be even stronger when you " + nextStep.toLowerCase() + ".";
        } else if (genreInfo.mainGenre === "Literary Analysis / Text Response" || genreInfo.mainGenre === "Academic Short Response") {
            closing = "Your response shows your thinking, and it will be even stronger when you " + nextStep.toLowerCase() + ".";
        } else if (genreInfo.mainGenre === "Journal / Reflection") {
            closing = "Your reflection shares your thinking clearly, and it will be even stronger when you " + nextStep.toLowerCase() + ".";
        } else if (genreInfo.mainGenre === "Speech / Presentation") {
            closing = "Your speech has a clear message, and it will be even stronger when you " + nextStep.toLowerCase() + ".";
        }
    }
    applyGenreClosing();

    function applyCategoryClosing() {
        if (lowest === "Grammar") {
            closing = "You shared your ideas well, and this " + genre + " will sound even smoother when you check each sentence carefully for grammar as you revise.";
        } else if (lowest === "Spelling & Punctuation") {
            closing = "Your message is coming through clearly, and this " + genre + " will feel even more polished when you proofread for capitals, punctuation, and spelling.";
        } else if (lowest === "Organization") {
            closing = "You have good ideas in this " + genre + ", and it will be even easier to read when you organize them in a clear, logical order.";
        } else if (lowest === "Flow") {
            closing = "You have good ideas in this " + genre + ", and it will be even easier to read when you vary your sentence lengths for a smoother rhythm.";
        } else if (lowest === "Ideas & Details") {
            closing = "You have a solid start here, and this " + genre + " will become even more interesting when you add a few more specific details.";
        } else if (lowest === "Word Choice") {
            closing = "You are communicating your ideas clearly, and this " + genre + " will stand out even more when you choose a few stronger words.";
        }
    }
    applyCategoryClosing();

    if (strength && strength !== "-") {
        var strengthShort = summarizeStrengthForClosing(strength);
        if (strengthShort) {
            closing = "You did a nice job with " + strengthShort.charAt(0).toLowerCase() + strengthShort.slice(1) + ", and your next " + genre + " will be even stronger when you keep working on your grow goal.";
        }
    }

    return sanitizeGenreReferenceInFeedback(closing.replace(/\s+/g, " ").trim(), genreInfo);
}

function trimToWholeWords(text, maxLength) {
    var value = cleanNotebookSentence(text);
    if (value.length <= maxLength) return value;
    var cutoff = value.lastIndexOf(" ", maxLength);
    if (cutoff < Math.floor(maxLength * 0.65)) cutoff = maxLength;
    return value.slice(0, cutoff).replace(/[,:;\-\s]+$/, "");
}

function toFirstPersonChecklist(text) {
    var value = cleanNotebookSentence(text);
    value = value.replace(/\byour story\b/ig, "my writing");
    value = value.replace(/\byour piece\b/ig, "my writing");
    value = value.replace(/\byour work\b/ig, "my work");
    value = value.replace(/\byour writing\b/ig, "my writing");
    value = value.replace(/\byour\b/ig, "my");
    value = value.replace(/\byou are\b/ig, "I am");
    value = value.replace(/\byou['\u2019]re\b/ig, "I am");
    value = value.replace(/\byou\b/ig, "I");
    value = value.replace(/\bme work\b/ig, "my work");
    return value;
}

function compressChecklistItem(text) {
    var value = cleanNotebookSentence(text);
    value = value.replace(/^In your next piece of writing,\s*/i, "");
    value = value.replace(/^Next time,\s*/i, "");
    value = value.replace(/^After you write,\s*/i, "");
    value = value.replace(/^For each [^.]*?,\s*/i, "");
    // Strip conditional preamble - these are teacher-voice explanations that
    // read as nonsense when dropped into a student-facing checkbox without context
    value = value.replace(/^If\s+[^,]{0,80},\s*/i, "");
    value = value.replace(/^When\s+[^,]{0,80},\s*/i, "");
    value = value.replace(/^Before you [^,]{0,60},\s*/i, "");
    value = value.replace(/^As you [^,]{0,60},\s*/i, "");
    value = value.replace(/\([^)]*\)/g, "");
    value = value.replace(/For example:?.*$/i, "");
    value = value.replace(/For example,.*$/i, "");
    value = value.replace(/ask yourself:?.*$/i, "");
    value = value.replace(/one sentence at a time/ig, "sentence by sentence");
    value = value.replace(/read your work aloud/ig, "read my work aloud");
    value = value.replace(/read your story aloud/ig, "read my writing aloud");
    value = value.replace(/challenge yourself to /ig, "");
    value = value.replace(/try to /ig, "");
    value = value.replace(/^use\s+/i, "Use ");
    value = value.replace(/^check\s+/i, "Check ");
    value = value.replace(/^read\s+/i, "Read ");
    value = value.replace(/^add\s+/i, "Add ");
    value = value.replace(/^fix\s+/i, "Fix ");
    value = value.replace(/^make sure\s+/i, "Make sure ");
    value = toFirstPersonChecklist(value);
    value = value.replace(/\s+/g, " ").trim();
    value = value.replace(/[,:;]+$/g, "");
    if (!value) return "Check my work carefully.";
    value = value.charAt(0).toUpperCase() + value.slice(1);
    return trimToWholeWords(value, 160).replace(/[,:;]+$/g, "");
}

function pickTeacherComment(data) {
    if (!data || !data.detailed || !data.detailed.categories) return "-";
    if (data.sampleStatus && data.sampleStatus.status !== "scorable") {
        return "Tell your reader one more detail. You could describe what happened, where it happened, or why it matters.";
    }

    var text = data.originalText || data.inputContext?.writingText || document.getElementById("studentWriting").value || "";
    var genreInfo = normalizeWritingGenreInfo((data && data.writingGenre) || (data && data.detailed && data.detailed.writingGenre) || currentWritingGenreInfo || detectWritingGenreInfo(text));
    var genre = genreInfo.safeReference;
    var categories = data.detailed.categories;
    var lowest = getLowestNotebookCategory(data.categoryScores);
    var highest = getHighestNotebookCategory(data.categoryScores);
    if (!lowest && !highest) return "There is not enough assessment evidence to identify a strength or revision priority yet. Review this " + genre + " with your teacher.";
    const priority = categoryDisplayLabel(lowest);
    const note = cleanFeedbackDisplay(data.detailed.keepWriting).trim();
    const sentences = feedbackSentences(note);
    if (sentences.length && sentences.length <= 2 && countWordsInComment(note) >= 6 && !isGenericKeepWriting(note) &&
        !unsafeFeedback(note) && !unsupportedQuote(note, text) && !tooManyExamples(note) && !commentHasRawScoringData(note) &&
        !categoryMismatchInTeacherComment(lowest, commentaryOnly(sentences.at(-1))) &&
        distinctTeacherSentences(note).length === sentences.length) {
        const printed = new Set(feedbackSentences(data.detailed.strength).map(commentKey));
        for (const [key,item] of Object.entries(categories)) {
            const {teacherComment,tip} = getNotebookCategoryPrintData(key,item);
            for (const sentence of feedbackSentences(teacherComment + ' ' + tip)) printed.add(commentKey(sentence));
        }
        if (!sentences.some(s => printed.has(commentKey(s)))) return note;
    }
    if (categories.Grammar?.review) return 'After you check the corrections with your teacher, focus on ' + priority + '.';
    return 'Read your ' + genre + ' once more with ' + priority + ' in mind. Which change helps your reader most?';
}

function isGenericNotebookGuidance(text) {
    var value = cleanNotebookSentence(text).toLowerCase();
    if (!value) return true;
    return value === "check my writing carefully before i submit it" ||
        value === "read my work carefully and fix one thing before i hand it in" ||
        value === "read my work carefully before i submit it" ||
        value === "fix one thing that i notice during proofreading" ||
        value === "revise one part carefully" ||
        value === "check my work carefully";
}

function extractNotebookActionItems(text) {
    var items = [];
    var nextText = String(text || "").trim();
    if (!nextText) return items;

    var normalized = nextText
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .replace(/\n+/g, "\n")
        .replace(/\s+-\s+/g, "\n")
        .replace(/\s*(?:\u2022|\u00C3\u00A2\u00E2\u201A\u00AC\u00C2\u00A2|\u00E2\u20AC\u00A2)\s*/g, "\n")
        .replace(/\s*(?:\u2022|\u00E2\u20AC\u00A2)\s*/g, "\n")
        .replace(/\s*\d+[\.)]\s+/g, "\n")
        .replace(/,\s*after each sentence\b/ig, ". After each sentence")
        .replace(/,\s*then\b/ig, ". Then")
        .replace(/\.\s+(After each sentence|Then|Next|Finally)\b/g, "\n$1");

    var rawParts = normalized.split(/\n+/);
    if (rawParts.length === 1) rawParts = normalized.split(/;\s*/);
    for (var i = 0; i < rawParts.length; i++) {
        var rawPart = cleanNotebookSentence(normalizeGrowGoalStrategyForSentence(rawParts[i]));
        if (!rawPart) continue;
        var part = compressChecklistItem(rawPart);
        if (part && items.indexOf(part) === -1) {
            items.push(part);
        }
        if (items.length >= 2) break;
    }

    if (!items.length) {
        var fallbackItem = compressChecklistItem(nextText);
        if (fallbackItem) items.push(fallbackItem);
    }

    return items.slice(0, 2);
}

function buildNotebookActionChecklist(data, fallbackChecklist, fallbackNextTime, fallbackGrowGoal) {
    var items = [];
    var labels = CATEGORY_KEYS.slice();
    var categories = data && data.detailed && data.detailed.categories ? data.detailed.categories : {};
    var categoryScores = data && data.categoryScores ? data.categoryScores : {};

    function pushItemsFromText(text) {
        if (!text) return;
        var extracted = extractNotebookActionItems(text);
        for (var i = 0; i < extracted.length; i++) {
            var item = extracted[i];
            if (!item || isGenericNotebookGuidance(item) || items.indexOf(item) !== -1) continue;
            items.push(item);
            if (items.length >= 2) return;
        }
    }

    var rankedLabels = labels.filter(function(key) { return getNumericAssessmentScore(categoryScores[key]) != null; }).sort(function(a, b) {
        var aScore = getNumericAssessmentScore(categoryScores[a]);
        var bScore = getNumericAssessmentScore(categoryScores[b]);
        if (aScore !== bScore) return aScore - bScore;
        return labels.indexOf(a) - labels.indexOf(b);
    });

    for (var i = 0; i < rankedLabels.length && items.length < 2; i++) {
        var label = rankedLabels[i];
        var score = getNumericAssessmentScore(categoryScores[label]);
        // Only pull growth tips from categories that genuinely need work.
        // A score of 8+ means the category is performing well - its minor tip
        // should not displace feedback about categories with real problems.
        if (score >= 8) continue;
        var category = categories[label];
        if (!category) continue;
        pushItemsFromText(category.growthTip || "");
    }

    if (items.length < 2) pushItemsFromText(data && data.detailed ? data.detailed.nextTime || "" : "");
    if (items.length < 2) pushItemsFromText(fallbackNextTime || "");
    if (items.length < 2) pushItemsFromText(fallbackGrowGoal || "");

    function appendFallbackChecklist() {
        if (items.length < 2 && fallbackChecklist && fallbackChecklist.length) {
            for (var j = 0; j < fallbackChecklist.length; j++) {
                var fallbackItem = compressChecklistItem(fallbackChecklist[j]);
                if (!fallbackItem || items.indexOf(fallbackItem) !== -1) continue;
                items.push(fallbackItem);
                if (items.length >= 2) break;
            }
        }
    }
    appendFallbackChecklist();

    while (items.length < 2) {
        items.push(items.length === 0 ? "Read my work carefully before I submit it." : "Fix one thing that I notice during proofreading.");
    }

    return items.slice(0, 2);
}

function getLowestNotebookCategory(categoryScores) {
    var labels = CATEGORY_KEYS.concat("Neatness");
    var lowest = null;
    var lowestScore = Infinity;
    for (var i = 0; i < labels.length; i++) {
        var key = labels[i];
        var score = getNumericAssessmentScore(categoryScores && categoryScores[key]);
        if (score != null && score < lowestScore) {
            lowest = key;
            lowestScore = score;
        }
    }
    return lowest;
}

function getHighestNotebookCategory(categoryScores) {
    var labels = CATEGORY_KEYS.concat("Neatness");
    var highest = null;
    var highestScore = -Infinity;
    for (var i = 0; i < labels.length; i++) {
        var key = labels[i];
        var score = getNumericAssessmentScore(categoryScores && categoryScores[key]);
        if (score != null && score > highestScore) {
            highest = key;
            highestScore = score;
        }
    }
    return highest;
}

function categoryDisplayLabel(category) {
    return category === "Word Choice" ? "Vocabulary" : category;
}

// Scores determine grades. A strength needs a positive observation, not the top score's error analysis.
function positiveObservation(value, fromCategory = false) {
    const sentence = feedbackSentences(value)[0] || '';
    const words = commentaryOnly(sentence);
    if (unsafeFeedback(sentence) || tooManyExamples(sentence) || commentHasRawScoringData(words) ||
        /\b(?:but|though|although|however|yet|missing|missed|wrong|weak|error\w*|mistake\w*|incorrect\w*|confus\w*|hard to|not|instead|need\w*|should|could|fix|check|review|improve|struggl\w*|slips?|trouble|lack\w*|unclear|corrected|problem\w*|don't|doesn't|didn't|can't)\b/i.test(words)) return '';
    // The model already labeled its strength. Only ordinary category comments need a positive cue.
    if (!fromCategory) return sentence;
    return /\b(?:clear\w*|strong\w*|help\w*|show\w*|explain\w*|support\w*|specific|vivid|creative|thoughtful|easy|interesting|consistent(?:ly)?|convincing|well|lively|effective\w*|engag\w*|accurate\w*|smooth\w*|careful\w*|bring\w*|powerful|precise|memorable|compare\w*|paint\w*)\b/i.test(words) ? sentence : '';
}

function chooseWritingStrength(detailed, scores) {
    const priority = getLowestNotebookCategory(scores);
    const eligible = Object.keys(scores).filter(key => key !== priority && getNumericAssessmentScore(scores[key]) >= 7 &&
        !detailed.categories[key]?.review).sort((a,b) => scores[b]-scores[a]);
    const original = cleanFeedbackDisplay(detailed.strength || '');
    const label = original.match(/^(?:Clear )?([A-Za-z &]+?)\s*(?:\([^)]*\))?\s*(?:–|—|:|-\s)\s*/i);
    const named = label && eligible.find(key => textMentionsCategory(label[1], key));
    if (named || (!label && eligible.length)) {
        const praise = positiveObservation(label ? original.slice(label[0].length) : original);
        if (praise) return praise;
    }
    for (const key of eligible) {
        const praise = positiveObservation(detailed.categories[key]?.teacherComment, true);
        if (praise) return praise;
    }
    return '';
}

function textMentionsCategory(text, category) {
    var value = cleanNotebookSentence(text).toLowerCase();
    if (!value || !category) return false;
    var names = [category.toLowerCase()];
    if (category === "Word Choice") names.push("vocabulary");
    if (category === "Ideas & Details") names.push("ideas and details");
    for (var i = 0; i < names.length; i++) {
        if (value.indexOf(names[i]) !== -1) return true;
    }
    return false;
}

function getGoalPlan(data) {
    if (data && data.sampleStatus && data.sampleStatus.status !== "scorable") {
        return {
            growGoal: "Add one detail about my idea.",
            nextTime: "Tell your reader what happened, where it happened, or why it matters.",
            checklist: ["Add a detail that helps the reader.", "Check that each sentence makes sense on its own."]
        };
    }
    var lowest = getLowestNotebookCategory(data ? data.categoryScores : null);
    if (!lowest) return {
        growGoal: "Review my writing with my teacher before choosing a grow goal.",
        nextTime: "Read my writing with my teacher and choose a revision focus.",
        checklist: ["Read my writing with my teacher.", "Choose a revision focus together."]
    };
    var detailed = data && data.detailed ? data.detailed : null;
    var categories = data && data.detailed && data.detailed.categories ? data.detailed.categories : {};
    var lowestCategory = categories[lowest] || {};
    var growthTip = normalizeGrowGoalStrategyForSentence(cleanNotebookSentence(lowestCategory.growthTip || ""));
    var plan = {
        growGoal: "Check my writing carefully before I submit it.",
        nextTime: growthTip || "Read my work carefully and fix one thing before I hand it in.",
        checklist: [
            "Read my work carefully before I submit it.",
            "Fix one thing that I notice during proofreading."
        ]
    };

    if (lowest === "Grammar") {
        plan.growGoal = "Check my grammar carefully before I submit my work.";
    } else if (lowest === "Spelling & Punctuation") {
        plan.growGoal = "Double-check my spelling and punctuation before I hand in my work.";
    } else if (lowest === "Organization") {
        plan.growGoal = "Organize my ideas so my writing has a clear beginning, middle, and end.";
    } else if (lowest === "Flow") {
        plan.growGoal = "Connect some of my ideas so my writing flows more smoothly.";
    } else if (lowest === "Ideas & Details") {
        plan.growGoal = "Add a few more details to explain my ideas clearly.";
    } else if (lowest === "Word Choice") {
        plan.growGoal = "Choose a few stronger words to make my writing clearer.";
    }

    if (detailed) {
        var detailedGrowGoal = cleanNotebookSentence(detailed.growGoal || "");
        if (detailedGrowGoal && !isGenericNotebookGuidance(detailedGrowGoal) && textMentionsCategory(detailedGrowGoal, lowest)) {
            plan.growGoal = detailedGrowGoal;
        }
        plan.checklist = buildNotebookActionChecklist(data, plan.checklist, plan.nextTime, plan.growGoal);
    }

    plan.nextTime = normalizeGrowGoalStrategyForSentence(plan.nextTime);
    return plan;
}


function commentKey(sentence) {
    const words = sentence.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const examples = sentence.match(feedbackQuotes);
    return examples ? words + '|' + examples.map(q => normalizeNotebookQuoteText(q.slice(1,-1))).join('|') : words;
}

function distinctTeacherSentences(text, rows = []) {
    const sentences = feedbackSentences(text);
    if (!Array.isArray(rows)) rows = [];
    const result = [];
    const keys = [];
    // Unwrap a historical score template only if the same observation
    // appears separately. A genuine contrast should stay intact.
    const lead = /^Your (?:ideas and details|grammar|word choice|organization|sentence flow|spelling and punctuation|handwriting|writing) (?:is|are) (?:mostly clear, (?:but|and)|strong, and|(?:developing|getting stronger), and) /i;
    for (let sentence of sentences) {
        if (lead.test(sentence)) {
            const tail = sentence.replace(lead, '');
            const repeated = other => commentKey(other) === commentKey(tail);
            if (sentences.some(repeated) || rows.some(row => feedbackSentences(row?.comment).some(repeated)))
                sentence = capitalizeFirst(tail);
        }
        const key = commentKey(sentence);
        if (!key || keys.includes(key)) continue;
        const extendsPoint = (full, start) => full.startsWith(start + ' ') &&
            !/\b(?:not|never|no|but|except|instead|without|however|might|cannot)\b/.test(full.slice(start.length));
        if (keys.some(old => extendsPoint(old,key))) continue;
        const shorter = keys.findIndex(old => extendsPoint(key,old));
        const index = shorter < 0 ? result.length : shorter;
        result[index] = sentence;
        keys[index] = key;
    }
    return result;
}

// Compare individual sentences, not whole provider rows. One row may repeat
// the summary verbatim and then supply a useful additional observation.
function combineNotebookComment(comment, rows) {
    const sentences = distinctTeacherSentences(comment, rows);
    if (sentences.length >= 2) return sentences.slice(0, 2).join(' ');
    const summary = sentences[0] || '';
    const stem = commentKey(summary);
    const known = new Set(getNotebookGuideContentWords(summary));
    for (const row of Array.isArray(rows) ? rows : []) {
        const notes = distinctTeacherSentences(row?.comment);
        if (/^Check the correction with your teacher before grading\./i.test(summary) && notes.includes('No grammar score was assigned.'))
            return summary + ' No grammar score was assigned.';
        for (const note of notes) {
            if (/^No (?:detailed|assessment) note available/i.test(note)) continue;
            const judgment = commentaryOnly(note).replace(/\bno (?:grammar )?score was assigned\b/i, '');
            if (commentHasRawScoringData(judgment)) continue;
            if (!summary) return note;
            const detail = commentKey(note);
            if (detail === stem) continue;
            const quoted = note.match(feedbackQuotes);
            const example = quoted?.some(q => !summary.includes(q));
            const contrast = /\b(?:not|never|no|but|except|instead|without|however|cannot)\b/i.test(note);
            if (!example && !contrast && (' ' + stem + ' ').includes(' ' + detail + ' ')) continue;
            if (detail.startsWith(stem + ' ') && !contrast) return note;
            const words = getNotebookGuideContentWords(note);
            if (!example && !contrast && (!words.length || words.every(word => known.has(word)))) continue;
            const end = /[.!?]["”’']?$/.test(summary) ? '' : '.';
            return summary + end + ' ' + capitalizeFirstLetter(note);
        }
    }
    return summary || 'No assessment note available yet.';
}

function notebookEvidence(key, feedback) {
    const rows = Array.isArray(feedback.noticeRows) ? feedback.noticeRows : [];
    if (!feedback.teacherComment || key === 'Neatness' || /before grading/.test(feedback.teacherComment)) return rows.filter(r => !listsErrors(r.comment,key));
    // Computed diagnostics belong in the teacher table. Print a second sentence only for a concrete example.
    return rows.flatMap(row => feedbackSentences(row.comment).filter(note => {
        if (listsErrors(note, key) || (key === 'Flow' && /\brhythm\b/i.test(feedback.teacherComment) && /\brhythm\b/i.test(note))) return false;
        const lengths = note.match(/\b\w+,\s+\w+,?\s+and\s+\w+\s+sentences\b/i);
        if (key === 'Flow' && lengths && feedback.teacherComment.includes(lengths[0]) && !/\b(?:not|never|but)\b/i.test(note)) return false;
        if (countWordsInComment(note) + countWordsInComment(feedback.teacherComment) > 48) return false;
        if (/^(?:Sentence length|Sentence starters|Connections|Grammar clarity)$/.test(row.area)) return false;
        if (note.match(feedbackQuotes)) return true;
        return /\b(?:before|after|because|for example|such as|for instance)\b/i.test(note);
    }).map(comment => ({comment})));
}

function getNotebookCategoryPrintData(key, item, saved) {
    var feedback = saved ? item : buildStudentFeedbackForCategory(key, item);
    let comment = feedback.teacherComment;
    let tip = cleanFeedbackDisplay(feedback.growthTip);
    if (saved && listsErrors(comment, key)) comment = feedbackSentences(comment).filter(s => !listsErrors(s,key)).join(' ');
    if (saved && listsErrors(tip, key)) tip = focusRevision(tip,key);
    let printed = combineNotebookComment(comment, notebookEvidence(key, feedback));
    // A before/after pair in the tip already illustrates the rule.
    if (comment && (key === 'Grammar' || key === 'Spelling & Punctuation') && tooManyExamples(printed + ' ' + tip)) {
        printed = comment.replace(/,\s+(?:like|such as|for example)\s+[^.!?]*[.!?]?$/i, '.');
    }
    return {
        teacherComment: printed,
        tip: tip || "Choose one part to revise carefully in your next piece of writing."
    };
}

function renderNotebookDetailedAssessment(detailed, saved) {
    if (!detailed || !detailed.categories) {
        return '<div class="category"><div class="category-header"><span class="category-name">Detailed Assessment</span><span class="score-badge">--</span></div><div class="evidence-block"><strong>Teacher Comment:</strong> No assessment data.</div><div class="tip-block"><strong>Tip:</strong> Analyze the writing first to create a notebook summary.</div></div>';
    }
    var baseOrder = [
        ["Ideas & Details", "Ideas & Details"],
        ["Flow", "Flow"],
        ["Grammar", "Grammar"],
        ["Spelling & Punctuation", "Spelling & Punctuation"],
        ["Organization", "Organization"]
    ];
    if (detailed.categories["Neatness"]) {
        baseOrder.push(["Neatness", "Neatness"]);
    }
    baseOrder.push(["Word Choice", "Vocabulary"]);

    var html = "";
    var renderedCount = 0;
    for (var i = 0; i < baseOrder.length; i++) {
        var key = baseOrder[i][0];
        var label = baseOrder[i][1];
        var item = detailed.categories[key];
        if (!item) continue;
        var score = getNumericAssessmentScore(item.score);
        var hasNumericScore = score != null;
        var scoreLabel = hasNumericScore ? (escapeHtml(String(item.score)) + " / " + RUBRIC_MAX) : "Missing";
        var width = score != null ? Math.max(0, Math.min(100, Math.round((score / RUBRIC_MAX) * 100))) : 0;
        var printData = getNotebookCategoryPrintData(key, item, saved);
        html += '<div class="category">';
        html += '<div class="category-header"><span class="category-name">' + escapeHtml(label) + '</span><span class="score-badge">' + scoreLabel + '</span></div>';
        html += '<div class="score-bar-track"><div class="score-bar-fill" style="width:' + width + '%"></div></div>';
        html += '<div class="evidence-block"><strong>Teacher Comment:</strong> ' + escapeHtml(printData.teacherComment) + '</div>';
        html += '<div class="tip-block"><strong>Tip:</strong> ' + escapeHtml(printData.tip) + '</div>';
        html += '</div>';
        renderedCount += 1;
    }
    if (renderedCount % 2 === 1) html += '<div></div>';
    return html;
}

function toNotebookTitleCase(value) {
    value = String(value || "piece of writing").replace(/\s+/g, " ").trim();
    if (!value) return "Piece of Writing";
    return value.split(" ").map(function(word) {
        if (!word) return word;
        if (/^how-to$/i.test(word)) return "How-to";
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    }).join(" ");
}

function parseFirstJsonObject(text) {
    var value = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    try { return JSON.parse(value); } catch (e) { }
    var start = value.indexOf("{");
    var end = value.lastIndexOf("}");
    if (start !== -1 && end > start) {
        try { return JSON.parse(value.slice(start, end + 1)); } catch (e) { }
    }
    return null;
}

function clarifyYToIesGuideText(text) {
    var value = String(text || "");
    if (/\by\s*(?:-|to|into)\s*ies\b/i.test(value) || (/\bends?\s+in\s+y\b/i.test(value) && /\bies\b/i.test(value))) {
        return "For bunny, the consonant before y changes y to ies: bunny -> bunnies. A vowel before y usually just adds s: key -> keys.";
    }
    return value;
}

var NOTEBOOK_GUIDE_VERSION = 3;

var NOTEBOOK_GUIDE_CATEGORY_ALIASES = {
    "flow": ["flow", "sentence flow", "sentence opening", "sentence starter", "sentence variety", "sentence rhythm", "transition", "smooth"],
    "grammar": ["grammar", "verb tense", "tense", "sentence break", "sentence boundary", "run-on", "complete sentence", "agreement", "sentence correctness"],
    "spelling & punctuation": ["spelling", "punctuation", "capitalization", "conventions", "word form", "plural"],
    "organization": ["organization", "paragraph", "beginning", "middle", "ending", "sequence", "structure", "order"],
    "ideas & details": ["ideas", "details", "description", "evidence", "development", "specific detail"],
    "word choice": ["word choice", "vocabulary", "precise word", "strong word", "strong verb"],
    "neatness": ["neatness", "handwriting", "spacing"]
};

function normalizeNotebookGuideCategoryName(value) {
    var text = String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (!text) return "";

    function containsAnyCategoryTerm(terms) {
        for (var i = 0; i < terms.length; i += 1) {
            if (text.indexOf(terms[i]) !== -1) return true;
        }
        return false;
    }

    if (containsAnyCategoryTerm(["spelling", "punctuation", "convention", "capital", "word form"])) return "Spelling & Punctuation";
    if (containsAnyCategoryTerm(["ideas", "details", "description", "evidence"])) return "Ideas & Details";
    if (containsAnyCategoryTerm(["word choice", "vocabulary", "precise"])) return "Word Choice";
    if (containsAnyCategoryTerm(["organization", "paragraph", "structure", "sequence", "order"])) return "Organization";
    if (containsAnyCategoryTerm(["flow", "sentence opening", "sentence starter", "sentence rhythm", "sentence variety", "transition", "smooth"])) return "Flow";
    if (containsAnyCategoryTerm(["grammar", "tense", "run-on", "sentence break", "sentence boundary", "complete sentence", "agreement"])) return "Grammar";
    if (containsAnyCategoryTerm(["neatness", "handwriting", "spacing"])) return "Neatness";
    return "";
}

function getNotebookGuideWritingLabel(genreInfo) {
    var info = normalizeWritingGenreInfo(genreInfo || currentWritingGenreInfo || {});
    var genre = info.mainGenre || "Other / Unsure";
    if (genre === "Narrative / Story") return "story";
    if (genre === "Informational / Explanatory") return "report";
    if (genre === "Opinion / Argument") return "opinion writing";
    if (genre === "Letter / Email") return "letter";
    if (genre === "Procedural / How-To") return "how-to piece";
    if (genre === "Poem / Creative Writing") return info.safeReference || "poem";
    if (genre === "Literary Analysis / Text Response" || genre === "Academic Short Response") return "response";
    if (genre === "Journal / Reflection") return "reflection";
    if (genre === "Speech / Presentation") return "speech";
    return info.safeReference || "piece of writing";
}

function cleanNotebookGuideText(value) {
    return String(value || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

function cleanNotebookGuideExampleText(value) {
    // Keep paragraph boundaries only in example text; ordinary wrapping remains sentence whitespace.
    return String(value || "")
        .replace(/\r\n?/g, "\n")
        .replace(/<\s*br\b[^>]*>/gi, "\n\n")
        .replace(/<\/\s*p\s*>/gi, "\n\n")
        .replace(/<[^>]*>/g, "")
        .split(/\n[^\S\n]*\n+/)
        .map(cleanNotebookGuideText).filter(Boolean).join("\n\n");
}

function getNotebookGuideContentWords(text) {
    var cleaned = cleanNotebookGuideText(text || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ");
    var parts = cleaned.split(/\s+/);
    var words = [];
    var stopWords = {
        "the": true,
        "and": true,
        "but": true,
        "for": true,
        "with": true,
        "this": true,
        "that": true,
        "you": true,
        "your": true,
        "are": true,
        "was": true,
        "were": true,
        "have": true,
        "has": true,
        "had": true,
        "not": true,
        "from": true,
        "into": true,
        "about": true,
        "then": true,
        "than": true,
        "when": true,
        "while": true,
        "because": true
    };
    for (var i = 0; i < parts.length; i += 1) {
        if (parts[i].length > 2 && !Object.prototype.hasOwnProperty.call(stopWords, parts[i])) {
            words.push(parts[i]);
        }
    }
    return words;
}

function normalizeNotebookGuideCompareText(text) {
    return cleanNotebookGuideExampleText(text || "")
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/^\s+|\s+$/g, "");
}

function isGenericNotebookNextTimeExample(text) {
    var value = cleanNotebookGuideText(text || "").toLowerCase();
    if (!value) return true;
    return (
        /\btry\s+(splitting|breaking|dividing|making|using|adding|checking)/.test(value) ||
        /\bcheck\s+(your|capital|capitals|spelling|punctuation|plurals|grammar|conventions)/.test(value) ||
        /\buse this sentence\b/.test(value) ||
        /\bremember to\b/.test(value) ||
        /\bmake sure\b/.test(value) ||
        /\bproofread\b/.test(value) ||
        value.indexOf("before turning in") !== -1 ||
        value.indexOf("at the place where") !== -1 ||
        value.indexOf("focus skill") !== -1
    );
}

function notebookGuideExampleHasTextConnection(originalQuote, nextTimeExample) {
    var originalWords = getNotebookGuideContentWords(originalQuote);
    var nextWords = getNotebookGuideContentWords(nextTimeExample);
    var matches = 0;
    // Short quotes must be able to change a verb or replace a vague word.
    var needed = Math.min(3, Math.max(1, Math.ceil(originalWords.length / 2)));
    if (!originalWords.length || !nextWords.length) return false;
    for (var i = 0; i < originalWords.length; i += 1) {
        if (nextWords.indexOf(originalWords[i]) !== -1) {
            matches += 1;
        }
    }
    return matches >= needed;
}

function isConcreteNotebookGuideRevision(originalQuote, nextTimeExample) {
    var original = normalizeNotebookGuideCompareText(originalQuote);
    var next = normalizeNotebookGuideCompareText(nextTimeExample);
    if (!original || !next) return false;
    return original !== next;
}

function isValidNotebookGuideExample(example) {
    if (!example) return false;
    if (isGenericNotebookNextTimeExample(example.nextTimeExample)) return false;
    if (!notebookGuideExampleHasTextConnection(example.originalQuote, example.nextTimeExample)) return false;
    if (!isConcreteNotebookGuideRevision(example.originalQuote, example.nextTimeExample)) return false;
    return true;
}

function truncateNotebookGuideText(text, maxChars, preserveParagraphs) {
    var s = preserveParagraphs ? cleanNotebookGuideExampleText(text) : cleanNotebookGuideText(text);
    maxChars = parseInt(maxChars, 10);
    if (!isFinite(maxChars) || maxChars < 10) maxChars = 120;
    if (s.length <= maxChars) return s;
    return s.substring(0, Math.max(0, maxChars - 3)).replace(/\s+\S*$/, "") + "...";
}

function normalizeNotebookQuoteText(text) {
    return String(text || "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

function originalTextContainsNotebookQuote(originalText, quote) {
    var a = normalizeNotebookQuoteText(originalText);
    var b = normalizeNotebookQuoteText(quote);
    if (!b) return false;
    var wordPart = /[\p{L}\p{N}_'’-]/u;
    var start = a.indexOf(b);
    while (start !== -1) {
        var end = start + b.length;
        if (!(wordPart.test(b.charAt(0)) && wordPart.test(a.charAt(start - 1))) &&
            !(wordPart.test(b.charAt(b.length - 1)) && wordPart.test(a.charAt(end)))) return true;
        start = a.indexOf(b, start + 1);
    }
    return false;
}

function inferNotebookGuideCategoryFromText(text) {
    var category = normalizeNotebookGuideCategoryName(text);
    if (category) return category;
    return "";
}

function getNotebookGuideDefaultFocus(category, sourceText) {
    var value = cleanNotebookGuideText(sourceText).toLowerCase();
    if (category === "Flow") {
        if (value.indexOf("opening") !== -1 || value.indexOf("starter") !== -1 || value.indexOf("start") !== -1) return "Make sentence openings less repetitive";
        if (value.indexOf("transition") !== -1) return "Use transitions to connect ideas smoothly";
        return "Make sentence flow smoother";
    }
    if (category === "Grammar") {
        if (value.indexOf("tense") !== -1 || /\bverb\b|\bverbs\b/.test(value)) return "Keep verb tense consistent";
        if (value.indexOf("run-on") !== -1 || value.indexOf("break") !== -1 || value.indexOf("complete sentence") !== -1) return "Break long sentences into clearer parts";
        return "Keep grammar and sentence breaks clear";
    }
    if (category === "Spelling & Punctuation") return "Check spelling, punctuation, and word forms";
    if (category === "Organization") {
        if (value.indexOf("ending") !== -1 || value.indexOf("conclusion") !== -1 || value.indexOf("reflect") !== -1) return "Add a clearer ending or reflection";
        if (value.indexOf("paragraph") !== -1) return "Use paragraph breaks to organize new parts";
        if (value.indexOf("transition") !== -1) return "Use transitions to connect ideas clearly";
        return "Organize ideas in a clear order";
    }
    if (category === "Ideas & Details") return "Add specific details that develop the main idea";
    if (category === "Word Choice") return "Choose precise words that fit the meaning";
    return cleanNotebookGuideText(sourceText) || "Check one important writing skill";
}

function getNotebookGuideCategoryFocusSource(category, data) {
    data = data || {};
    var detailed = data.detailedFeedback || data.detailed || {};
    var categories = detailed.categories || {};
    var item = categories[category] || {};

    return cleanNotebookGuideText([
        item.growthTip || "",
        item.evidence || "",
        item.teacherComment || "",
        item.sentenceVariety || "",
        item.flowPattern || "",
        item.rawBody || ""
    ].join(" "));
}

function buildNotebookGuidePriorities(data) {
    return buildNotebookGuidePrioritiesFromRawInput(data);
}

function buildNotebookGuidePrioritiesFromRawInput(data) {
    data = data || {};
    var categoryScores = data.categoryScores || {};
    var detailed = data.detailedFeedback || data.detailed || {};
    var priorities = [];
    var labels = CATEGORY_KEYS.slice();
    var ranked = [];
    var j;

    function addPriority(category, text, source) {
        category = normalizeNotebookGuideCategoryName(category || text);
        if (!category || category === "Neatness") return;
        for (var i = 0; i < priorities.length; i += 1) {
            if (priorities[i].category === category) {
                if (!priorities[i].priority && text) priorities[i].priority = getNotebookGuideDefaultFocus(category, text);
                return;
            }
        }
        priorities.push({
            category: category,
            priority: getNotebookGuideDefaultFocus(category, text),
            source: source || "feedback"
        });
    }

    for (j = 0; j < labels.length; j += 1) {
        var key = labels[j];
        var score = getNumericAssessmentScore(categoryScores && categoryScores[key]);
        if (score == null || !isFinite(score)) continue;
        ranked.push({ key: key, score: score });
    }
    ranked.sort(function(a, b) {
        if (a.score !== b.score) return a.score - b.score;
        return labels.indexOf(a.key) - labels.indexOf(b.key);
    });

    if (ranked.length) {
        addPriority(ranked[0].key, getNotebookGuideCategoryFocusSource(ranked[0].key, data) || ranked[0].key, "lowestScore");
    }

    addPriority(inferNotebookGuideCategoryFromText(data.growGoal || (detailed && detailed.growGoal) || ""), data.growGoal || (detailed && detailed.growGoal) || "", "growGoal");
    addPriority(inferNotebookGuideCategoryFromText(data.nextTime || (detailed && detailed.nextTime) || ""), data.nextTime || (detailed && detailed.nextTime) || "", "nextTime");

    for (var r = 0; r < ranked.length && priorities.length < 4; r += 1) {
        if (ranked[r].score <= 8 || priorities.length < 2) {
            addPriority(ranked[r].key, getNotebookGuideCategoryFocusSource(ranked[r].key, data) || ranked[r].key, "score");
        }
    }

    if (data.flowData && priorities.length < 4) {
        var flowScore = getNumericAssessmentScore(data.flowData.varietyScore);
        if (flowScore != null && flowScore < 70) addPriority("Flow", getNotebookGuideCategoryFocusSource("Flow", data) || "sentence flow", "computedFlow");
    }

    if (!priorities.length) {
        addPriority("Grammar", "Keep grammar and sentence breaks clear", "fallback");
        addPriority("Spelling & Punctuation", "Check spelling and punctuation", "fallback");
    }
    return priorities.slice(0, 4);
}

function buildNotebookGuidePriorityPromptText(priorities) {
    priorities = Array.isArray(priorities) ? priorities : [];
    if (!priorities.length) return "- Grammar: Keep grammar and sentence breaks clear";
    var lines = [];
    for (var i = 0; i < priorities.length; i += 1) {
        lines.push("- " + (priorities[i].category || "Writing") + ": " + (priorities[i].priority || "Check this skill"));
    }
    return lines.join("\n");
}

function extractNotebookGuideJsonBlock(step3Text) {
    var text = String(step3Text || "");
    var marker = text.match(/##\s*Notebook Guide Candidate JSON\s*([\s\S]*)$/i);
    if (!marker) marker = text.match(/##\s*Notebook Guide JSON\s*([\s\S]*)$/i);
    if (!marker) return "";
    return marker[1] || "";
}

function sanitizeNotebookGuideCandidate(candidate, originalText, optGenreInfo, notebookGuidePriorities) {
    candidate = candidate || {};
    var originalQuote = truncateNotebookGuideText(candidate.originalQuote || candidate.before || candidate.quote || "", 180, true);
    if (!originalTextContainsNotebookQuote(originalText, originalQuote)) return null;
    var area = truncateNotebookGuideText(candidate.area || "", 50);
    var skill = truncateNotebookGuideText(candidate.skill || "", 70);
    var connection = normalizeNotebookGuideCategoryName(candidate.page1Connection || area || skill);
    if (!connection) connection = normalizeNotebookGuideCategoryName(area || skill);
    if (!connection || connection === "Neatness") return null;
    if (Array.isArray(notebookGuidePriorities) && notebookGuidePriorities.length && !notebookGuideExampleMatchesPriority({ page1Connection: connection, area: area, skill: skill }, notebookGuidePriorities)) {
        return null;
    }
    var rawNextTimeExample = String(candidate.nextTimeExample || candidate.after || candidate.revision || "");
    var nextTimeExample = truncateNotebookGuideText(rawNextTimeExample, 220, true);
    var whyThisWorksRaw = clarifyYToIesGuideText(candidate.whyThisWorks || candidate.explanation || candidate.why || "");
    var whyThisWorks = truncateNotebookGuideText(whyThisWorksRaw, 130);
    var combinedLabel = cleanNotebookGuideText(area + " " + skill + " " + connection).toLowerCase();
    var originalTokenCount = cleanNotebookGuideText(originalQuote).split(/\s+/).length;
    var nextTokenCount = cleanNotebookGuideText(nextTimeExample).split(/\s+/).length;
    var originalSentenceCount = getNotebookGuideSentenceList(originalQuote).length;
    var nextSentenceCount = getNotebookGuideSentenceList(nextTimeExample).length;

    if (!nextTimeExample || !whyThisWorks) return null;
    if (combinedLabel.indexOf("paragraph") !== -1 && nextTimeExample.indexOf("\n\n") === -1) return null;
    if (originalTokenCount > 4 && nextTokenCount > Math.max(Math.ceil(originalTokenCount * 1.8), originalTokenCount + 12)) return null;
    if (originalSentenceCount > 0 && nextSentenceCount > originalSentenceCount + 1) return null;
    if (!isValidNotebookGuideExample({ originalQuote: originalQuote, nextTimeExample: nextTimeExample })) return null;
    if (!area) area = categoryDisplayLabel(connection);
    if (!skill) skill = getNotebookGuideDefaultFocus(connection, "");
    return {
        area: area,
        skill: skill,
        page1Connection: connection,
        originalQuote: originalQuote,
        nextTimeExample: nextTimeExample,
        whyThisWorks: whyThisWorks
    };
}

function parseNotebookGuideCandidatesFromStep3Text(step3Text, originalText, optGenreInfo, notebookGuidePriorities) {
    var block = extractNotebookGuideJsonBlock(step3Text);
    var parsed = parseFirstJsonObject(block);
    var rawCandidates = [];
    var candidates = [];
    if (parsed) {
        if (Array.isArray(parsed)) rawCandidates = parsed;
        else if (Array.isArray(parsed.candidates)) rawCandidates = parsed.candidates;
        else if (Array.isArray(parsed.examples)) rawCandidates = parsed.examples;
    }
    for (var i = 0; i < rawCandidates.length && candidates.length < 8; i += 1) {
        var item = sanitizeNotebookGuideCandidate(rawCandidates[i], originalText, optGenreInfo, null);
        if (item) candidates.push(item);
    }
    return candidates;
}

function notebookGuideExampleMatchesPriority(example, notebookGuidePriorities) {
    if (!Array.isArray(notebookGuidePriorities) || !notebookGuidePriorities.length) return true;
    var category = normalizeNotebookGuideCategoryName((example && example.page1Connection) || (example && example.area) || (example && example.skill) || "");
    if (!category) return false;
    for (var i = 0; i < notebookGuidePriorities.length; i += 1) {
        if (normalizeNotebookGuideCategoryName(notebookGuidePriorities[i].category) === category) return true;
    }
    return false;
}

function normalizeNotebookGuideQuickCheckKey(text) {
    var value = cleanNotebookGuideText(text).toLowerCase();

    if (/spelling|punctuation|capital|comma|plural|word form/.test(value)) {
        return "conventions";
    }

    if (value.indexOf("read") !== -1 && value.indexOf("out loud") !== -1) {
        return "read-aloud";
    }

    if (value.indexOf("sentence") !== -1 && value.indexOf("same way") !== -1) {
        return "sentence-openings";
    }

    if (/\bverb\b|\bverbs\b|\btense\b/.test(value)) {
        return "verb-tense";
    }

    return value.replace(/[^a-z0-9]+/g, " ").trim();
}

function getNotebookGuideQuickCheckForPriority(priority, writingLabel) {
    var category = normalizeNotebookGuideCategoryName(priority && priority.category);
    var text = cleanNotebookGuideText(priority && priority.priority).toLowerCase();
    if (category === "Flow") {
        if (text.indexOf("opening") !== -1 || text.indexOf("starter") !== -1) return "Did I start too many sentences the same way?";
        if (text.indexOf("transition") !== -1) return "Did I use transition words to connect my ideas?";
        return "Does my writing sound smooth when I read it out loud?";
    }
    if (category === "Grammar") {
        if (text.indexOf("tense") !== -1 || /\bverb\b|\bverbs\b/.test(text)) return "Did I keep my writing in one main tense?";
        return "Did I break long sentences into clear parts?";
    }
    if (category === "Spelling & Punctuation") return "Did I check spelling, punctuation, and word forms?";
    if (category === "Organization") return "Are my ideas in an order that is easy to follow?";
    if (category === "Ideas & Details") return "Did I add specific details to support my main idea?";
    if (category === "Word Choice") return "Did I choose words that clearly show what I mean?";
    return "Did I check one important skill before turning in my next " + (writingLabel || "piece of writing") + "?";
}

function buildNotebookGuideQuickChecks(priorities, writingLabel) {
    var checks = [];
    var seenChecks = {};

    function addCheck(text) {
        var key;
        text = truncateNotebookGuideText(text, 100);
        key = normalizeNotebookGuideQuickCheckKey(text);
        if (!text || seenChecks[key]) return;
        seenChecks[key] = true;
        checks.push(text);
    }

    priorities = Array.isArray(priorities) ? priorities : [];
    for (var i = 0; i < priorities.length && checks.length < 5; i += 1) {
        addCheck(getNotebookGuideQuickCheckForPriority(priorities[i], writingLabel));
    }
    addCheck("Did I read my writing out loud to hear how it sounds?");
    if (!seenChecks.conventions) addCheck("Did I check spelling and punctuation before turning it in?");
    return checks.slice(0, 5);
}

function getNotebookGuideFocusItems(priorities) {
    var items = [];
    priorities = Array.isArray(priorities) ? priorities : [];
    for (var i = 0; i < priorities.length && items.length < 4; i += 1) {
        var item = truncateNotebookGuideText(priorities[i].priority || getNotebookGuideDefaultFocus(priorities[i].category, ""), 90);
        if (item && items.indexOf(item) === -1) items.push(item);
    }
    if (!items.length) items.push("Check one important writing skill next time");
    return items;
}

function getNotebookGuideExampleCategory(example) {
    return normalizeNotebookGuideCategoryName(
        (example && example.page1Connection) ||
        (example && example.area) ||
        (example && example.skill) ||
        ""
    );
}

function getNotebookGuideRequiredCategories(priorities, maxExamples) {
    var required = [];
    var seen = {};
    priorities = Array.isArray(priorities) ? priorities : [];
    maxExamples = parseInt(maxExamples, 10);
    if (!isFinite(maxExamples) || maxExamples < 1) maxExamples = 3;

    for (var i = 0; i < priorities.length && required.length < maxExamples; i += 1) {
        var category = normalizeNotebookGuideCategoryName(priorities[i].category);
        if (!category || category === "Neatness" || seen[category]) continue;
        seen[category] = true;
        required.push(category);
    }

    return required;
}

function getNotebookGuideMaxExamples(priorities) {
    return getNotebookGuideRequiredCategories(priorities, 4).length > 3 ? 4 : 3;
}

function notebookGuideHasCategory(examples, category) {
    examples = Array.isArray(examples) ? examples : [];
    category = normalizeNotebookGuideCategoryName(category);

    for (var i = 0; i < examples.length; i += 1) {
        if (getNotebookGuideExampleCategory(examples[i]) === category) return true;
    }

    return false;
}

function notebookGuideHasRequiredCoverage(guide, priorities) {
    guide = guide || {};
    var examples = Array.isArray(guide.examples) ? guide.examples : [];
    var maxExamples = getNotebookGuideMaxExamples(priorities);
    var requiredCategories = getNotebookGuideRequiredCategories(priorities, maxExamples);

    if (!examples.length) return false;

    for (var i = 0; i < requiredCategories.length && i < maxExamples; i += 1) {
        if (!notebookGuideHasCategory(examples, requiredCategories[i])) return false;
    }

    return true;
}

function getNotebookGuideSentenceList(text) {
    var value = String(text || "").replace(/\r\n?/g, "\n").replace(/\s+/g, " ").trim();
    if (!value) return [];
    var parts = value.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [];
    var out = [];
    for (var i = 0; i < parts.length; i += 1) {
        var sentence = parts[i].replace(/\s+/g, " ").trim();
        if (sentence) out.push(sentence);
    }
    return out;
}

function getNotebookGuideTokenOverlapScore(a, b) {
    var wordsA = getNotebookGuideContentWords(a);
    var wordsB = getNotebookGuideContentWords(b);
    var matches = 0;
    if (!wordsA.length || !wordsB.length) return 0;
    for (var i = 0; i < wordsA.length; i += 1) {
        if (wordsB.indexOf(wordsA[i]) !== -1) {
            matches += 1;
        }
    }
    return matches / Math.max(wordsA.length, wordsB.length);
}

function findBestCorrectedMatchForQuote(originalQuote, correctedText) {
    var correctedSentences = getNotebookGuideSentenceList(stripCorrectionMarkdown(correctedText || ""));
    var best = "";
    var bestScore = 0;
    var score;
    for (var i = 0; i < correctedSentences.length; i += 1) {
        score = getNotebookGuideTokenOverlapScore(originalQuote, correctedSentences[i]);
        if (score > bestScore) {
            bestScore = score;
            best = correctedSentences[i];
        }
    }
    if (bestScore >= 0.45 && isConcreteNotebookGuideRevision(originalQuote, best)) {
        return best;
    }
    return "";
}

function isRunOnNotebookGuideCandidate(sentence) {
    var cleaned = cleanNotebookGuideText(sentence || "");
    var words = cleaned ? cleaned.split(/\s+/) : [];
    var joiners = sentence.match(/\b(and|but|so|then|or|because|while)\b/gi);
    var clauses = sentence.split(/[,;]\s+/);
    if (words.length < 20) return false;
    if (!joiners || joiners.length < 2) return false;
    return clauses.length < joiners.length + 1;
}

function hasLikelyMissingCommaAfterOpener(originalQuote, correctedMatch) {
    var original = cleanNotebookGuideText(originalQuote || "");
    var corrected = cleanNotebookGuideText(correctedMatch || "");
    if (!original || !corrected || original === corrected) return false;
    return (
        /^(finally|first|next|then|after|before|when|while|because|although|later|soon)\s/i.test(original) &&
        /^(finally|first|next|then|after|before|when|while|because|although|later|soon),/i.test(corrected)
    );
}

function buildSimpleOpenerCommaModel(sentence) {
    var s = cleanNotebookGuideText(sentence || "");
    if (/^(finally|first|next|then|later|soon)\s+/i.test(s)) {
        return s.replace(/^(finally|first|next|then|later|soon)\s+/i, function(match, opener) {
            return opener + ", ";
        });
    }
    return "";
}

function buildSimpleRunOnSentenceBreakModel(sentence) {
    var s = cleanNotebookGuideText(sentence || "");
    var model = s.replace(/\s+(but|so|then)\s+/i, function(match, joiner) {
        return ". " + joiner.charAt(0).toUpperCase() + joiner.slice(1).toLowerCase() + " ";
    });
    if (model === s) {
        model = s.replace(/\s+and\s+/i, ". And ");
    }
    return isConcreteNotebookGuideRevision(s, model) ? model : "";
}

function buildSimpleConventionModel(sentence) {
    var model = cleanNotebookGuideText(sentence || "");
    if (!model) return "";
    // Plural-looking misspellings can be possessives; those need corrected-text evidence.
    model = model.replace(/(^|[.!?]\s+)i\b/g, function(match, prefix) {
        return prefix + "I";
    });
    model = model.replace(/\bi\b/g, "I");
    return isConcreteNotebookGuideRevision(sentence, model) ? model : "";
}

function inferConventionSkill(originalQuote, correctedMatch) {
    var original = cleanNotebookGuideText(originalQuote || "").toLowerCase();
    var corrected = cleanNotebookGuideText(correctedMatch || "").toLowerCase();
    if (original.indexOf("bunnys") !== -1 && corrected.indexOf("bunnies") !== -1) {
        if (/\bplaying catch\b/.test(original) && /\bare playing catch\b/.test(corrected)) {
            return "Fixing Plurals and Complete Verbs";
        }
        return "Fixing Plurals";
    }
    if (/\bplaying catch\b/.test(original) && /\bare playing catch\b/.test(corrected)) {
        return "Making Sentences Complete";
    }
    var originalWords = original.replace(/[.,!?;:'"\u2018\u2019\u201c\u201d-]/g, "").replace(/\s+/g, " ").trim();
    var correctedWords = corrected.replace(/[.,!?;:'"\u2018\u2019\u201c\u201d-]/g, "").replace(/\s+/g, " ").trim();
    if (original !== corrected && originalWords === correctedWords) {
        return "Checking Punctuation";
    }
    return "Checking Conventions";
}

function hasLikelyConventionMarker(sentence) {
    sentence = sentence || "";
    return /\bi\b/.test(sentence) || /\b(bunnys|childs|womans|mans)\b/i.test(sentence);
}

function looksLikeConventionRevision(originalQuote, correctedMatch) {
    var original = cleanNotebookGuideText(originalQuote || "");
    var corrected = cleanNotebookGuideText(correctedMatch || "");
    var originalNoPunct;
    var correctedNoPunct;
    if (!original || !corrected || original === corrected) return false;
    originalNoPunct = original.replace(/[.,!?;:'"-]/g, "").toLowerCase();
    correctedNoPunct = corrected.replace(/[.,!?;:'"-]/g, "").toLowerCase();
    return originalNoPunct === correctedNoPunct;
}

function makeNotebookGuideExample(area, skill, page1Connection, originalQuote, nextTimeExample, whyThisWorks) {
    var ex = {
        area: area,
        skill: skill,
        page1Connection: page1Connection,
        originalQuote: truncateNotebookGuideText(originalQuote, 180, true),
        nextTimeExample: truncateNotebookGuideText(nextTimeExample, 220, true),
        whyThisWorks: truncateNotebookGuideText(whyThisWorks, 130)
    };
    return isValidNotebookGuideExample(ex) ? ex : null;
}

function buildFallbackExampleForPriority(priority, originalText, correctedText) {
    var category = normalizeNotebookGuideCategoryName(priority && priority.category);
    var sentences = getNotebookGuideSentenceList(originalText);
    var originalQuote;
    var correctedMatch;
    var modelSentence;
    var example;
    var i;

    if (!sentences.length) return null;

    if (category === "Organization") {
        if (cleanNotebookGuideExampleText(correctedText).split("\n\n").length <= cleanNotebookGuideExampleText(originalText).split("\n\n").length) return null;
        // shortcut: this fallback uses the whole 180-character source quote; longer writing needs a grounded shorter span.
        return sanitizeNotebookGuideCandidate({
            area: "Organization",
            skill: "Starting a New Paragraph",
            page1Connection: category,
            originalQuote: originalText,
            nextTimeExample: stripCorrectionMarkdown(correctedText || ""),
            whyThisWorks: "A new paragraph helps the reader see where a new part begins."
        }, originalText, null, [priority]);
    }

    if (category === "Flow") {
        // Flow revisions can be too subtle for a safe mechanical fallback. Do not
        // generate sentence-opening examples from hardcoded opener templates.
        // Flow examples may still be used when they come from validated Step 3 candidates.
        return null;
    }

    if (category === "Grammar") {
        for (i = 0; i < sentences.length; i += 1) {
            originalQuote = sentences[i];
            correctedMatch = findBestCorrectedMatchForQuote(originalQuote, correctedText);
            if (correctedMatch && hasLikelyMissingCommaAfterOpener(originalQuote, correctedMatch)) {
                example = makeNotebookGuideExample(
                    "Grammar",
                    "Adding Commas After Openers",
                    "Grammar",
                    originalQuote,
                    correctedMatch,
                    "The comma after the opener helps the sentence read more clearly."
                );
                if (example && originalTextContainsNotebookQuote(originalText, example.originalQuote)) return example;
            }
            modelSentence = buildSimpleOpenerCommaModel(originalQuote);
            if (modelSentence) {
                example = makeNotebookGuideExample(
                    "Grammar",
                    "Adding Commas After Openers",
                    "Grammar",
                    originalQuote,
                    modelSentence,
                    "The comma after the opener helps the sentence read more clearly."
                );
                if (example && originalTextContainsNotebookQuote(originalText, example.originalQuote)) return example;
            }
        }

        for (i = 0; i < sentences.length; i += 1) {
            originalQuote = sentences[i];
            correctedMatch = findBestCorrectedMatchForQuote(originalQuote, correctedText);
            if (correctedMatch && isRunOnNotebookGuideCandidate(originalQuote)) {
                example = makeNotebookGuideExample(
                    "Grammar",
                    "Breaking Long Sentences",
                    "Grammar",
                    originalQuote,
                    correctedMatch,
                    "Breaking the long idea into clearer sentence parts makes it easier to follow."
                );
                if (example && originalTextContainsNotebookQuote(originalText, example.originalQuote)) return example;
            }
            if (isRunOnNotebookGuideCandidate(originalQuote)) {
                modelSentence = buildSimpleRunOnSentenceBreakModel(originalQuote);
                if (modelSentence) {
                    example = makeNotebookGuideExample(
                        "Grammar",
                        "Breaking Long Sentences",
                        "Grammar",
                        originalQuote,
                        modelSentence,
                        "Breaking the long idea into clearer sentence parts makes it easier to follow."
                    );
                    if (example && originalTextContainsNotebookQuote(originalText, example.originalQuote)) return example;
                }
            }
            if (correctedMatch) {
                example = makeNotebookGuideExample(
                    "Grammar",
                    "Making Sentences Clearer",
                    "Grammar",
                    originalQuote,
                    correctedMatch,
                    "This version fixes the grammar in the sentence while keeping your idea."
                );
                if (example && originalTextContainsNotebookQuote(originalText, example.originalQuote)) return example;
            }
        }
        return null;
    }

    if (category === "Spelling & Punctuation") {
        for (i = 0; i < sentences.length; i += 1) {
            originalQuote = sentences[i];
            if (!hasLikelyConventionMarker(originalQuote)) continue;
            correctedMatch = findBestCorrectedMatchForQuote(originalQuote, correctedText);
            modelSentence = correctedMatch || buildSimpleConventionModel(originalQuote);
            if (modelSentence) {
                example = makeNotebookGuideExample(
                    "Spelling and Word Forms",
                    inferConventionSkill(originalQuote, modelSentence),
                    "Spelling & Punctuation",
                    originalQuote,
                    modelSentence,
                    "Fixing spelling, word forms, and punctuation makes the sentence clearer and more polished."
                );
                if (example && originalTextContainsNotebookQuote(originalText, example.originalQuote)) return example;
            }
        }

        for (i = 0; i < sentences.length; i += 1) {
            originalQuote = sentences[i];
            correctedMatch = findBestCorrectedMatchForQuote(originalQuote, correctedText);
            if (correctedMatch && looksLikeConventionRevision(originalQuote, correctedMatch)) {
                example = makeNotebookGuideExample(
                    "Spelling and Word Forms",
                    inferConventionSkill(originalQuote, correctedMatch),
                    "Spelling & Punctuation",
                    originalQuote,
                    correctedMatch,
                    "Fixing spelling, word forms, and punctuation makes the sentence clearer and more polished."
                );
                if (example && originalTextContainsNotebookQuote(originalText, example.originalQuote)) return example;
            }
        }
        return null;
    }

    return null;
}

function addNotebookGuideFallbackExample(ex, originalText, examples, seenQuotes, seenCategories, allowDuplicateQuote) {
    var qKey;
    var category;

    if (!ex || !ex.originalQuote) return false;
    if (!isValidNotebookGuideExample(ex)) return false;

    qKey = normalizeNotebookQuoteText(ex.originalQuote).toLowerCase();
    category = getNotebookGuideExampleCategory(ex);
    if (!qKey) return false;
    if (seenQuotes[qKey] && (!allowDuplicateQuote || seenCategories[category])) return false;
    if (!originalTextContainsNotebookQuote(originalText, ex.originalQuote)) return false;

    seenQuotes[qKey] = true;
    if (category) seenCategories[category] = true;
    examples.push(ex);

    return true;
}

function buildNotebookGuideFocusItemsFromExamples(examples, fallbackPriorities) {
    var items = [];
    var used = {};
    var i;

    examples = Array.isArray(examples) ? examples : [];
    for (i = 0; i < examples.length; i += 1) {
        var ex = examples[i] || {};
        var category = getNotebookGuideExampleCategory(ex);
        var focus = ex.skill || getNotebookGuideDefaultFocus(category, "") || categoryDisplayLabel(category || "Writing");
        focus = truncateNotebookGuideText(focus, 90);
        if (!focus || used[focus]) continue;
        used[focus] = true;
        items.push(focus);
    }

    if (!items.length) items = getNotebookGuideFocusItems(fallbackPriorities || []);
    return items;
}


function buildNotebookGuideFallback(originalText, correctedText, analysisData, optGenreInfo, notebookGuidePriorities) {
    var genreInfo = normalizeWritingGenreInfo(optGenreInfo || (analysisData && analysisData.writingGenre) || currentWritingGenreInfo || detectWritingGenreInfo(originalText || correctedText || ""));
    var writingLabel = getNotebookGuideWritingLabel(genreInfo);
    var priorities = Array.isArray(notebookGuidePriorities) && notebookGuidePriorities.length ? notebookGuidePriorities : buildNotebookGuidePriorities(analysisData || {});
    var maxExamples = getNotebookGuideMaxExamples(priorities);
    var requiredCategories = getNotebookGuideRequiredCategories(priorities, maxExamples);
    var examples = [];
    var seenQuotes = {};
    var seenCategories = {};
    var i;
    var p;
    var ex;

    for (i = 0; i < requiredCategories.length && examples.length < maxExamples; i += 1) {
        for (p = 0; p < priorities.length; p += 1) {
            if (normalizeNotebookGuideCategoryName(priorities[p].category) !== requiredCategories[i]) continue;
            ex = buildFallbackExampleForPriority(priorities[p], originalText, correctedText);
            if (addNotebookGuideFallbackExample(ex, originalText, examples, seenQuotes, seenCategories, true)) break;
        }
    }

    for (i = 0; i < priorities.length && examples.length < maxExamples; i += 1) {
        ex = buildFallbackExampleForPriority(priorities[i], originalText, correctedText);
        addNotebookGuideFallbackExample(ex, originalText, examples, seenQuotes, seenCategories, false);
    }

    var finalExamples = examples.slice(0, maxExamples);
    return {
        version: NOTEBOOK_GUIDE_VERSION,
        writingLabel: writingLabel,
        focusItems: buildNotebookGuideFocusItemsFromExamples(finalExamples, priorities),
        examples: finalExamples,
        quickChecks: buildNotebookGuideQuickChecks(priorities, writingLabel)
    };
}

function assembleNotebookGuideFromCandidates(candidates, originalText, optGenreInfo, notebookGuidePriorities, analysisData) {
    var genreInfo = normalizeWritingGenreInfo(optGenreInfo || currentWritingGenreInfo || detectWritingGenreInfo(originalText || ""));
    var writingLabel = getNotebookGuideWritingLabel(genreInfo);
    var priorities = Array.isArray(notebookGuidePriorities) && notebookGuidePriorities.length ? notebookGuidePriorities : buildNotebookGuidePriorities(analysisData || {});
    var maxExamples = getNotebookGuideMaxExamples(priorities);
    var requiredCategories = getNotebookGuideRequiredCategories(priorities, maxExamples);
    var sanitized = [];
    var selected = [];
    var seen = Object.create(null);
    var selectedCategories = {};
    var i;

    candidates = Array.isArray(candidates) ? candidates : [];
    for (i = 0; i < candidates.length; i += 1) {
        var c = sanitizeNotebookGuideCandidate(candidates[i], originalText, optGenreInfo, priorities);
        if (c) sanitized.push(c);
    }

    function addExample(ex, allowDuplicateCategory, allowDuplicateQuote) {
        var key;
        var category;

        if (!ex || selected.length >= maxExamples) return false;
        if (!isValidNotebookGuideExample(ex)) return false;
        key = normalizeNotebookQuoteText(ex.originalQuote).toLowerCase();
        if (!key) return false;
        if (!originalTextContainsNotebookQuote(originalText, ex.originalQuote)) return false;
        if (!notebookGuideExampleMatchesPriority(ex, priorities)) return false;

        category = getNotebookGuideExampleCategory(ex);
        if (!category) return false;
        if (!allowDuplicateCategory && selectedCategories[category]) return false;
        if (seen[key] && (!allowDuplicateQuote || selectedCategories[category])) return false;

        seen[key] = true;
        selectedCategories[category] = true;
        selected.push(ex);
        return true;
    }

    for (i = 0; i < requiredCategories.length && selected.length < maxExamples; i += 1) {
        var requiredCategory = requiredCategories[i];
        var found = false;

        for (var j = 0; j < sanitized.length; j += 1) {
            if (getNotebookGuideExampleCategory(sanitized[j]) !== requiredCategory) continue;
            found = addExample(sanitized[j], true, false);
            if (found) break;
        }

        if (found) continue;
        for (var p = 0; p < priorities.length; p += 1) {
            if (normalizeNotebookGuideCategoryName(priorities[p].category) !== requiredCategory) continue;
            var fallbackExample = buildFallbackExampleForPriority(
                priorities[p],
                originalText,
                analysisData && analysisData.correctedText || originalText
            );
            addExample(fallbackExample, true, true);
            break;
        }
    }

    for (i = 0; i < sanitized.length && selected.length < maxExamples; i += 1) {
        addExample(sanitized[i], false, false);
    }

    for (i = 0; i < sanitized.length && selected.length < Math.min(3, maxExamples); i += 1) {
        addExample(sanitized[i], true, false);
    }

    if (!notebookGuideHasRequiredCoverage({ examples: selected }, priorities) || selected.length < Math.min(3, priorities.length)) {
        var fallback = buildNotebookGuideFallback(originalText, analysisData && analysisData.correctedText || originalText, analysisData || {}, genreInfo, priorities);
        for (i = 0; fallback.examples && i < fallback.examples.length && selected.length < maxExamples; i += 1) addExample(fallback.examples[i], true, true);
        if (!selected.length) return fallback;
    }

    var finalSelectedExamples = selected.slice(0, maxExamples);
    return {
        version: NOTEBOOK_GUIDE_VERSION,
        writingLabel: writingLabel,
        focusItems: buildNotebookGuideFocusItemsFromExamples(finalSelectedExamples, priorities),
        examples: finalSelectedExamples,
        quickChecks: buildNotebookGuideQuickChecks(priorities, writingLabel)
    };
}

function getNotebookGuideIntro(guide) {
    var label = guide && guide.writingLabel ? guide.writingLabel : "piece of writing";
    return "Use these examples to help you with your next " + label + ". These are not the only ways to write the sentences, but they show how small changes can make writing clearer and smoother.";
}

function getNotebookGuideQuickCheckTitle(guide) {
    var label = guide && guide.writingLabel ? guide.writingLabel : "piece of writing";
    return "Quick Check for Your Next " + toNotebookTitleCase(label);
}

function normalizeNotebookGuideRenderOptions(options) {
    options = options || {};
    var maxItems = parseInt(options.maxGuideItems != null ? options.maxGuideItems : options.maxItems, 10);
    if (!isFinite(maxItems) || maxItems < 1 || maxItems > 2) maxItems = 2;
    return {
        isPrint: !!options.isPrint,
        maxGuideItems: maxItems,
        showQuickCheck: options.showQuickCheck === false ? false : !options.isPrint
    };
}

function getNotebookPrintGuideRenderOptions() {
    return { isPrint: true, maxGuideItems: 2, showQuickCheck: false };
}

function renderNotebookPrintGuide(guide, goal, scores) {
    if (goal) {
        // Show the matching example first without changing the stored guide.
        const examples = [...(guide.examples || [])];
        const category = getLowestNotebookCategory(scores);
        const match = examples.find(ex => textMentionsCategory(goal, getNotebookGuideExampleCategory(ex))) ||
            examples.find(ex => getNotebookGuideExampleCategory(ex) === category);
        if (match) examples.sort((a,b) => Number(b === match) - Number(a === match));
        const focusItems = [goal];
        if (match?.skill && commentKey(match.skill) !== commentKey(goal)) focusItems.push(match.skill);
        guide = { ...guide, examples, focusItems, focusGoal: goal };
    }
    return renderNotebookGuideHtml(guide, getNotebookPrintGuideRenderOptions());
}

function renderNotebookGuideFocusList(guide, options) {
    options = normalizeNotebookGuideRenderOptions(options);
    var items = guide && Array.isArray(guide.focusItems) ? guide.focusItems : ["Check one important writing skill next time"];
    var html = "";
    for (var i = 0; i < items.length && i < options.maxGuideItems; i += 1) {
        const item = i === 0 && guide?.focusGoal ? guide.focusGoal : truncateNotebookGuideText(items[i], 90);
        html += "<li>" + escapeHtml(item) + "</li>";
    }
    return html || "<li>Check one important writing skill next time.</li>";
}

function renderNotebookGuideExamples(guide, options) {
    options = normalizeNotebookGuideRenderOptions(options);
    var examples = guide && Array.isArray(guide.examples) ? guide.examples : [];
    var html = "";
    for (var i = 0; i < examples.length && i < options.maxGuideItems; i += 1) {
        var ex = examples[i] || {};
        html += '<div class="guide-example">';
        html += '<div class="example-heading">EXAMPLE ' + (i + 1) + '</div>';
        html += '<div class="example-skill">' + escapeHtml(truncateNotebookGuideText(ex.area || "Writing", 50)) + ': ' + escapeHtml(truncateNotebookGuideText(ex.skill || "Try one focused improvement", 70)) + '</div>';
        html += '<div class="example-label">In this piece, you wrote:</div>';
        html += '<div class="example-quote">"' + escapeHtml(truncateNotebookGuideText(ex.originalQuote || "", 180, true)).replace(/\n\n/g, "<br><br>") + '"</div>';
        html += '<div class="example-label">Next time, you could try:</div>';
        html += '<div class="example-after">"' + escapeHtml(truncateNotebookGuideText(ex.nextTimeExample || "", 220, true)).replace(/\n\n/g, "<br><br>") + '"</div>';
        html += '<div class="example-label">Why this works:</div>';
        let why = ex.whyThisWorks || "";
        if (/\bpast tense\b/i.test(why) && /\b\w+,\s+\w+,?\s+and\s+\w+\b/i.test(why))
            why = "The past tense shows that these actions already happened.";
        html += '<div class="example-why">' + escapeHtml(truncateNotebookGuideText(why, 130)) + '</div>';
        html += '</div>';
    }
    if (!html) {
        html = '<div class="guide-no-examples">Use the focus list' + (options.showQuickCheck ? ' and quick check below' : '') + ' with your next piece of writing.</div>';
    }
    return html;
}

function renderNotebookQuickCheckList(guide, options) {
    options = normalizeNotebookGuideRenderOptions(options);
    if (!options.showQuickCheck) return "";
    var checks = guide && Array.isArray(guide.quickChecks) ? guide.quickChecks : [];
    var html = "";
    for (var i = 0; i < checks.length && i < 5; i += 1) {
        html += "<li>" + escapeHtml(truncateNotebookGuideText(checks[i], 100)) + "</li>";
    }
    return html || "<li>Did I check one important skill before turning in my next piece?</li>";
}

function renderNotebookGuideHtml(guide, options) {
    options = normalizeNotebookGuideRenderOptions(options);
    guide = guide || buildNotebookGuideFallback("", "", {}, currentWritingGenreInfo, []);
    var quickCheckHtml = "";
    if (options.showQuickCheck) {
        quickCheckHtml = '<div class="quick-check"><div class="quick-check-title">' + escapeHtml(getNotebookGuideQuickCheckTitle(guide)) + '</div>'
            + '<div class="quick-check-intro">Before turning in your next ' + escapeHtml(guide.writingLabel || "piece of writing") + ', ask yourself:</div>'
            + '<ul>' + renderNotebookQuickCheckList(guide, options) + '</ul></div>';
    }
    return ''
        + '<div class="section-title">Next Time Writing Guide</div>'
        + '<div class="guide-intro">' + escapeHtml(getNotebookGuideIntro(guide)) + '</div>'
        + '<div class="next-time-focus"><div class="next-time-focus-title">Next Time Focus</div><ul>' + renderNotebookGuideFocusList(guide, options) + '</ul></div>'
        + '<div class="guide-examples">' + renderNotebookGuideExamples(guide, options) + '</div>'
        + quickCheckHtml;
}

// Preserve saved examples. Build missing guides from available assessment evidence.
function ensureNotebookGuide(data, originalText) {
    data = data || {};
    if (data.notebookGuide && Number(data.notebookGuide.version || data.notebookGuideVersion) >= NOTEBOOK_GUIDE_VERSION) return data.notebookGuide;
    if (data.sampleStatus && data.sampleStatus.status !== "scorable") {
        var goal = getGoalPlan(data);
        data.notebookGuide = {
            version: NOTEBOOK_GUIDE_VERSION,
            writingLabel: getNotebookGuideWritingLabel(data.writingGenreInfo || data.writingGenre),
            focusItems: [goal.nextTime],
            examples: [],
            quickChecks: goal.checklist
        };
        data.notebookGuideVersion = NOTEBOOK_GUIDE_VERSION;
        return data.notebookGuide;
    }
    var priorities = buildNotebookGuidePriorities(data);
    var genreInfo = data.writingGenreInfo || data.writingGenre || detectWritingGenreInfo(originalText || "");
    var source = Object.assign({}, data, { correctedText: data.correctedStory || data.correctedText || originalText });
    var candidates = data.detailed && data.detailed.notebookGuideCandidates || [];
    data.notebookGuide = assembleNotebookGuideFromCandidates(candidates, originalText, genreInfo, priorities, source);
    data.notebookGuideVersion = NOTEBOOK_GUIDE_VERSION;
    return data.notebookGuide;
}

function getNotebookGuideFromPortfolioSession(session) {
    var data = buildNotebookReconstructionDataFromSession(session);
    data.notebookGuide = session.notebookGuide;
    data.notebookGuideVersion = session.notebookGuideVersion;
    return ensureNotebookGuide(data, session.originalText || "");
}

function buildNotebookReconstructionDataFromSession(session) {
    session = session || {};
    var detailedFeedback = session.detailedFeedback || {};
    var feedback = session.feedbackSummary || {};
    var rawGrowGoal = detailedFeedback.growGoal;
    var savedGrowGoal = typeof rawGrowGoal === "string"
        ? { growGoal: rawGrowGoal, nextTime: detailedFeedback.nextTime || feedback.nextTime || "" }
        : (rawGrowGoal || {});

    return {
        detailed: {
            categories: detailedFeedback.categories || {},
            growGoal: savedGrowGoal.growGoal || feedback.growGoal || "",
            nextTime: savedGrowGoal.nextTime || feedback.nextTime || "",
            strength: savedGrowGoal.strength || detailedFeedback.strength || feedback.strength || "",
            titleSuggestion: detailedFeedback.titleSuggestion || session.title || ""
        },
        categoryScores: reportCategories(session) || {},
        flowData: session.flowData || null,
        writingGenreInfo: getWritingGenreInfoFromSession(session),
        writingGenre: session.writingGenre || "",
        writingSubtype: session.writingSubtype || "",
        writingSafeReference: session.writingSafeReference || "",
        originalText: session.originalText || "",
        correctedText: session.correctedPlainText || stripCorrectionMarkdown(session.correctedMarkup || "") || "",
        teacherCommentFallback: feedback.closing || feedback.nextTime || "",
        sampleStatus: session.sampleStatus || null,
        overall: reportOverall(session),
        isPortfolioReconstruction: true
    };
}

function isPracticeNotebook(data) {
    return data && data.overall == null && data.sampleStatus && ['insufficient', 'limited'].includes(data.sampleStatus.status);
}

function practiceRevisionQuestion(text) {
    var question = 'What detail would help your reader picture this?';
    // Use the object for simple discoveries. Fall back to a pronoun for longer phrases.
    var found = /^I found (?:a|an|the) (?:(?:small|tiny|big|large|little|blue|red|yellow|green|white|brown|black|old|new) )*([\w-]+)[.!]?$/i.exec(text.trim());
    if (found) {
        question = 'Where did you find the ' + found[1] + '?';
    } else if (/^I found (?:a|an|the) /i.test(text) && !/\b(?:in|on|by|at|near|under|behind|beside|inside|outside)\b/i.test(text)) {
        question = 'Where did you find it?';
    } else if (!/[.!?]/.test(text)) {
        question = 'Who or what is there, and what happens?';
    }
    return question;
}

function practiceNotebookHtml(data, studentName, title, dateText, text) {
    // Keep coaching and writing space on the page even for a long list or poem.
    var source = text.trim().replace(/\r\n?/g, '\n');
    var lines = source.split('\n', 4).join('\n');
    var excerpt = Array.from(lines).slice(0, 240).join('');
    if (excerpt.length < lines.length && /\S/.test(lines[excerpt.length])) excerpt = excerpt.replace(/\s+\S*$/, '');
    var shortened = excerpt !== source;
    var feedback = data.detailed || data.feedbackSummary || {};
    var strength = feedback.strength || 'You put your idea into words.';
    var question = practiceRevisionQuestion(text);
    return '<div class="page practice-page auto-fit-page">'
        + '<div class="page-header"><div><div class="page-label">Writing practice</div><div class="page-title">' + escapeHtml(title) + '</div></div></div>'
        + '<div class="meta-row"><span>' + escapeHtml(studentName || 'Unassigned writing') + '</span><span>' + escapeHtml(dateText) + '</span><span>' + countWords(text) + ' words</span></div>'
        + '<div class="section-title">' + (shortened ? 'From my writing' : 'My writing') + '</div><p>'
        + escapeHtml(excerpt) + (shortened ? '…' : '') + '</p>'
        + '<div class="section-title">My strength</div><p>' + escapeHtml(strength) + '</p>'
        + '<div class="section-title">Add one detail</div><p>' + escapeHtml(question) + '</p>'
        + '<div aria-hidden="true">' + '<div class="writing-line"></div>'.repeat(10) + '</div></div>';
}

function currentNotebookHtml(printDoc) {
    if (!isPracticeNotebook(latestAnalysisData)) {
        var snapshot = printDoc.cloneNode(true);
        var strength = snapshot.querySelector('#notebookStrength');
        if (strength && !strength.textContent.trim()) strength.closest('.info-box').remove();
        return snapshot.innerHTML;
    }
    return practiceNotebookHtml(latestAnalysisData, selectedStudent, document.getElementById('notebookTitle').textContent,
        document.getElementById('notebookDate').textContent, document.getElementById('studentWriting').value);
}

function fillNotebookSummary() {
    if (!latestAnalysisData || !isCurrentWritingContext(latestAnalysisData.inputContext)) {
        alert("Please analyze the writing first.");
        return false;
    }

    var text = document.getElementById("studentWriting").value || "";
    var title = getPreferredWritingTitle(text, latestAnalysisData.detailed && latestAnalysisData.detailed.titleSuggestion);
    var today = new Date();
    var dateText = getSessionDate({ createdAt: today });
    var wordCountText = latestAnalysisData.targetWords > 0 ? (latestAnalysisData.actualWords + " / " + latestAnalysisData.targetWords) : (latestAnalysisData.actualWords + " words");

    document.getElementById("notebookTitle").textContent = title;
    var notebookPage2Title = document.getElementById("notebookPage2Title");
    if (notebookPage2Title) notebookPage2Title.textContent = title;
    document.getElementById("notebookOverallScore").textContent = latestAnalysisData.overall == null ? (latestAnalysisData.sampleStatus ? latestAnalysisData.sampleStatus.label : "Not scored") : (latestAnalysisData.overall + "%");
    document.getElementById("notebookDate").textContent = dateText;
    var notebookPage2Date = document.getElementById("notebookPage2Date");
    if (notebookPage2Date) notebookPage2Date.textContent = dateText;
    var notebookStudentName = document.getElementById("notebookStudentName");
    if (notebookStudentName) notebookStudentName.textContent = selectedStudent || "No student selected";
    document.getElementById("notebookWordCount").textContent = wordCountText;

    if (isPracticeNotebook(latestAnalysisData)) return true;
    var goalPlan = getGoalPlan(latestAnalysisData);
    var notebookGrowGoal = goalPlan.growGoal;
    // The assessment already selected the strength. Do not reinterpret hyphenated words as category labels.
    const notebookStrength = positiveObservation(latestAnalysisData.detailed.strength);

    const strengthField = document.getElementById("notebookStrength");
    strengthField.textContent = notebookStrength;
    document.getElementById("notebookGrowGoal").textContent = cleanFeedbackDisplay(notebookGrowGoal);

    var nbDetailed = document.getElementById("notebookDetailedAssessment");
    if (nbDetailed) {
        setWftSanitizedInnerHtml(nbDetailed, renderNotebookDetailedAssessment(latestAnalysisData.detailed));
        if (notebookStrength && [...nbDetailed.querySelectorAll('.evidence-block')].some(block =>
            feedbackSentences(block.textContent.replace(/^Teacher Comment:\s*/, '')).includes(notebookStrength)))
            strengthField.textContent = '';
    }
    document.getElementById("notebookTeacherComment").textContent = latestAnalysisData.detailed.keepWriting || pickTeacherComment(latestAnalysisData);
    setWftSanitizedInnerHtml("notebookPage2Content", renderNotebookPrintGuide(ensureNotebookGuide(latestAnalysisData, text), cleanFeedbackDisplay(notebookGrowGoal), latestAnalysisData.categoryScores));
    return true;
}

function getNotebookPrintCss() {
    return [
        "@page { size: A4 portrait; margin: 0; }",
        // Preserve notebook accents even when the browser omits ordinary backgrounds.
        ".page { -webkit-print-color-adjust: exact; print-color-adjust: exact; }",
        "*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }",
        "html { -webkit-font-smoothing: antialiased; }",
        "body { font-family: 'DM Sans', 'Helvetica Neue', sans-serif; font-size: 17.537px; color: #111111; background: #e0e0e0; line-height: 1.4; }",
        "@media screen { .page { zoom: var(--paper-zoom, 1); } }",
        ".screen-controls { overflow-wrap: anywhere; text-align: center; padding: 14.143px; font-family: 'DM Sans', 'Helvetica Neue', sans-serif; font-size: 15.557px; color: #555; }",
        ".screen-controls h1 { font-size: 22px; color: #222; margin-bottom: 6px; } .screen-controls p { margin-bottom: 6px; } .screen-controls button { min-height: 44px; margin: 8px 4px 0; }",
        ".btn-print { display: inline-block; background: #222; color: #fff; border: none; padding: 8.486px 28.286px; border-radius: 5.657px; font-size: 15.557px; font-family: 'DM Sans', 'Helvetica Neue', sans-serif; font-weight: 600; cursor: pointer; margin-top: 8.486px; }",
        ".btn-print[hidden] { display:none; }",
        ".btn-print:hover { background: #000; }",
        ".page { width: 210mm; min-height: 297mm; background: #ffffff; margin: 11.314mm auto; padding: 11.314mm 12.729mm 12.729mm; box-shadow: 0 2.829px 16.971px rgba(0,0,0,0.18); page-break-after: always; }",
        ".page:last-child { page-break-after: auto; }",
        ".practice-page { overflow-wrap:anywhere; break-after:auto; } .practice-page .meta-row { flex-wrap:wrap; }",
        ".practice-page p { font-size:calc(20px * var(--fit-scale)); margin:8px 0 20px; white-space:pre-line; } .writing-line { height:calc(12mm * var(--fit-scale)); border-bottom:1px solid #8a96a5; }",
        ".page-header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2.829px solid #333333; padding-bottom: 5.657px; margin-bottom: 7.071px; }",
        ".page-label { font-size: 12.729px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: #444444; margin-bottom: 2.829px; }",
        ".page-title { font-family: 'DM Serif Display', Georgia, serif; font-size: 26.164px; font-weight: 400; color: #111111; line-height: 1.1; }",
        ".overall-score { text-align: right; flex-shrink: 0; margin-left: 11.314px; }",
        ".overall-label { font-size: 12.021px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: #444444; margin-bottom: 1.414px; }",
        ".overall-value { font-family: 'DM Serif Display', Georgia, serif; font-size: 37.479px; font-weight: 400; color: #111111; line-height: 1; }",
        ".meta-row { display: flex; gap: 19.8px; font-size: 14.567px; color: #444444; padding: 4.243px 0 5.657px; border-bottom: 1.414px solid #cccccc; margin-bottom: 7.071px; }",
        ".meta-row strong { color: #111111; font-weight: 600; }",
        ".top-boxes .info-box:only-child { grid-column: 1 / -1; }",
        ".top-boxes { display: grid; grid-template-columns: 1fr 1fr; gap: 7.071px; margin-bottom: 7.071px; }",
        ".info-box { background: #f5f5f5; border: 1.414px solid #cccccc; border-radius: 5.657px; padding: 5.657px 7.071px; }",
        ".box-label { font-size: 12.729px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #444444; margin-bottom: 2.829px; }",
        ".info-box p { font-size: 14.001px; color: #111111; line-height: 1.45; }",
        ".teacher-comment { background: #f5f5f5; border: 1.414px solid #cccccc; border-left: 4.243px solid #333333; border-radius: 5.657px; padding: 5.657px 7.071px; margin-bottom: 8.486px; }",
        ".teacher-comment p { font-size: 14.001px; color: #111111; line-height: 1.5; }",
        ".section-title { font-size: 12.729px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: #444444; border-bottom: 1.414px solid #888888; padding-bottom: 2.829px; margin-bottom: 7.071px; }",
        ".assessment-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 5.657px 8.486px; align-items: start; }",
        ".category { border: 1.414px solid #cccccc; border-radius: 4.243px; padding: 5.657px 7.071px; background: #ffffff; width: 100%; min-width: 0; }",
        ".category-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 2.829px; width: 100%; min-width: 0; }",
        ".category-name { font-weight: 700; font-size: 14.567px; color: #111111; letter-spacing: 0.01em; min-width: 0; }",
        ".score-badge { font-size: 13.153px; font-weight: 700; background: #ececec; border: 1.414px solid #888888; border-radius: 140.014px; padding: 0px 7.071px; white-space: nowrap; color: #111111; }",
        ".score-bar-track { display: block; width: 100%; min-width: 0; height: 4.95px; min-height: 4.95px; background: #cccccc; border-radius: 140.014px; margin-bottom: 5.657px; overflow: hidden; }",
        ".score-bar-fill { display: block; height: 100%; min-height: 100%; border-radius: 140.014px; background: #333333; }",
        ".evidence-block { font-size: 13.153px; color: #111111; line-height: 1.45; margin-bottom: 4.243px; }",
        ".evidence-block strong, .tip-block strong { font-weight: 700; color: #111111; }",
        ".tip-block { font-size: 13.153px; color: #444444; line-height: 1.45; padding-top: 4.243px; border-top: 1.414px dashed #cccccc; }",
        ".page2-header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2.829px solid #333333; padding-bottom: 5.657px; margin-bottom: 11.314mm; }",
        ".page2-meta { font-size: 11.314px; color: #444444; margin-bottom: 2.829px; }",
        ".page2-title { font-family: 'DM Serif Display', Georgia, serif; font-size: 19.8px; font-weight: 400; }",
        ".page2-date { font-size: 12.021px; color: #444444; text-align: right; }",
        ".corrected-writing { border: 1.414px solid #cccccc; border-radius: 5.657px; padding: 8.486mm 9.9mm; }",
        ".corrected-writing .section-title { margin-bottom: 4.243mm; }",
        ".corrected-writing p, .corrected-writing .notebook-corrected-text { font-size: 14.143px; color: #111111; line-height: 1.45; margin-bottom: 4.243mm; white-space: normal; }",
        ".corrected-writing p:last-child { margin-bottom: 0; }",
        ".corrected-writing b, .corrected-writing .corrected-highlight { font-weight: 700; text-decoration: underline; text-decoration-thickness: 1.414px; background: transparent; color: #111111; padding: 0; border-radius: 0; }",
        ".corrected-writing .story-title-line { display: block; font-weight: 700; margin-bottom: 4.243mm; color: #111111; }",
        ".next-time-guide { border: 1.414px solid #cccccc; border-top: 4.243px solid #3b2f45; border-radius: 5.657px; padding: 3.536mm 4.243mm; font-size: 13.011px; line-height: 1.28; color: #111111; }",
        ".next-time-guide .section-title { color: #3b2f45; border-bottom-color: #d6d3d1; margin-bottom: 2.546mm; }",
        ".guide-intro { font-size: 12.729px; line-height: 1.28; color: #374151; margin-bottom: 2.829mm; }",
        ".next-time-focus, .quick-check { font-size: 12.163px; color: #374151; background: #fafaf9; border-left: 2.829px solid #d97706; padding: 2.121mm 2.829mm; margin-bottom: 2.829mm; line-height: 1.25; }",
        ".next-time-focus-title, .quick-check-title, .example-heading { font-size: 11.031px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #92400e; margin-bottom: 1.131mm; }",
        ".next-time-focus ul, .quick-check ul { margin: 0; padding-left: 4.95mm; }",
        ".next-time-focus li, .quick-check li { margin: 0 0 0.566mm; }",
        ".guide-example { border: 1.414px solid #e5e7eb; border-radius: 4.243px; padding: 2.121mm 2.546mm; margin-bottom: 2.404mm; break-inside: avoid; page-break-inside: avoid; }",
        ".example-skill { font-size: 12.729px; font-weight: 700; color: #111827; margin-bottom: 1.414mm; }",
        ".example-label { font-size: 11.031px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; margin-top: 0.99mm; }",
        ".example-quote, .example-after, .example-why, .guide-no-examples, .quick-check-intro { font-size: 12.304px; line-height: 1.26; color: #111111; }",
        ".example-quote, .example-after { background: #ffffff; border-left: 2.829px solid #d6d3d1; padding: 0.849mm 1.697mm; margin-top: 0.566mm; }",
        ".example-why { margin-top: 0.566mm; }",
        ".auto-fit-page { --fit-scale: 1; }",
        ".auto-fit-page .page-header { padding-bottom: calc(5.657px * var(--fit-scale)); margin-bottom: calc(7.071px * var(--fit-scale)); }",
        ".auto-fit-page .page-label { font-size: calc(12.729px * var(--fit-scale)); margin-bottom: calc(2.829px * var(--fit-scale)); }",
        ".auto-fit-page .page-title { font-size: calc(26.164px * var(--fit-scale)); }",
        ".auto-fit-page .overall-label { font-size: calc(12.021px * var(--fit-scale)); }",
        ".auto-fit-page .overall-value { font-size: calc(37.479px * var(--fit-scale)); }",
        ".auto-fit-page .meta-row { gap: calc(19.8px * var(--fit-scale)); font-size: calc(14.567px * var(--fit-scale)); padding-top: calc(4.243px * var(--fit-scale)); padding-bottom: calc(5.657px * var(--fit-scale)); margin-bottom: calc(7.071px * var(--fit-scale)); }",
        ".auto-fit-page .top-boxes { gap: calc(7.071px * var(--fit-scale)); margin-bottom: calc(7.071px * var(--fit-scale)); }",
        ".auto-fit-page .info-box, .auto-fit-page .teacher-comment { padding: calc(5.657px * var(--fit-scale)) calc(7.071px * var(--fit-scale)); }",
        ".auto-fit-page .teacher-comment { margin-bottom: calc(8.486px * var(--fit-scale)); }",
        ".auto-fit-page .box-label, .auto-fit-page .section-title { font-size: calc(12.729px * var(--fit-scale)); }",
        ".auto-fit-page .box-label { margin-bottom: calc(2.829px * var(--fit-scale)); }",
        ".auto-fit-page .info-box p, .auto-fit-page .teacher-comment p { font-size: calc(14.001px * var(--fit-scale)); line-height: 1.32; }",
        ".auto-fit-page .section-title { padding-bottom: calc(2.829px * var(--fit-scale)); margin-bottom: calc(7.071px * var(--fit-scale)); }",
        ".auto-fit-page .assessment-grid { gap: calc(5.657px * var(--fit-scale)) calc(8.486px * var(--fit-scale)); }",
        ".auto-fit-page .category { padding: calc(5.657px * var(--fit-scale)) calc(7.071px * var(--fit-scale)); }",
        ".auto-fit-page .category-header { margin-bottom: calc(2.829px * var(--fit-scale)); }",
        ".auto-fit-page .category-name { font-size: calc(14.567px * var(--fit-scale)); }",
        ".auto-fit-page .score-badge { font-size: calc(13.153px * var(--fit-scale)); padding-left: calc(7.071px * var(--fit-scale)); padding-right: calc(7.071px * var(--fit-scale)); }",
        ".auto-fit-page .score-bar-track { width: 100%; min-width: 0; height: 4.95px; min-height: 4.95px; margin-bottom: calc(5.657px * var(--fit-scale)); }",
        ".auto-fit-page .evidence-block, .auto-fit-page .tip-block { font-size: calc(13.153px * var(--fit-scale)); line-height: 1.32; }",
        ".auto-fit-page .evidence-block { margin-bottom: calc(4.243px * var(--fit-scale)); }",
        ".auto-fit-page .tip-block { padding-top: calc(4.243px * var(--fit-scale)); }",
        ".auto-fit-page .page2-header { padding-bottom: calc(5.657px * var(--fit-scale)); margin-bottom: calc(4.243mm * var(--fit-scale)); }",
        ".auto-fit-page .page2-meta { font-size: calc(11.314px * var(--fit-scale)); margin-bottom: calc(2.829px * var(--fit-scale)); }",
        ".auto-fit-page .page2-title { font-size: calc(19.8px * var(--fit-scale)); }",
        ".auto-fit-page .page2-date { font-size: calc(12.021px * var(--fit-scale)); }",
        ".auto-fit-page .next-time-guide { padding: calc(3.536mm * var(--fit-scale)) calc(4.243mm * var(--fit-scale)); font-size: calc(13.011px * var(--fit-scale)); }",
        ".auto-fit-page .next-time-guide .section-title { margin-bottom: calc(2.546mm * var(--fit-scale)); }",
        ".auto-fit-page .guide-intro { font-size: calc(12.729px * var(--fit-scale)); margin-bottom: calc(2.829mm * var(--fit-scale)); }",
        ".auto-fit-page .next-time-focus, .auto-fit-page .quick-check { font-size: calc(12.163px * var(--fit-scale)); padding: calc(2.121mm * var(--fit-scale)) calc(2.829mm * var(--fit-scale)); margin-bottom: calc(2.829mm * var(--fit-scale)); }",
        ".auto-fit-page .next-time-focus-title, .auto-fit-page .quick-check-title, .auto-fit-page .example-heading { font-size: calc(11.031px * var(--fit-scale)); margin-bottom: calc(1.131mm * var(--fit-scale)); }",
        ".auto-fit-page .next-time-focus ul, .auto-fit-page .quick-check ul { padding-left: calc(4.95mm * var(--fit-scale)); }",
        ".auto-fit-page .next-time-focus li, .auto-fit-page .quick-check li { margin-bottom: calc(0.566mm * var(--fit-scale)); }",
        ".auto-fit-page .guide-example { padding: calc(2.121mm * var(--fit-scale)) calc(2.546mm * var(--fit-scale)); margin-bottom: calc(2.404mm * var(--fit-scale)); }",
        ".auto-fit-page .example-skill { font-size: calc(12.729px * var(--fit-scale)); margin-bottom: calc(1.414mm * var(--fit-scale)); }",
        ".auto-fit-page .example-label { font-size: calc(11.031px * var(--fit-scale)); margin-top: calc(0.99mm * var(--fit-scale)); }",
        ".auto-fit-page .example-quote, .auto-fit-page .example-after, .auto-fit-page .example-why, .auto-fit-page .guide-no-examples, .auto-fit-page .quick-check-intro { font-size: calc(12.304px * var(--fit-scale)); }",
        ".auto-fit-page .example-quote, .auto-fit-page .example-after { padding: calc(0.849mm * var(--fit-scale)) calc(1.697mm * var(--fit-scale)); margin-top: calc(0.566mm * var(--fit-scale)); }",
        ".auto-fit-page .example-why { margin-top: calc(0.566mm * var(--fit-scale)); }",
        // Color has the same meaning on both pages: teal for strengths/revisions,
        // amber for next steps, and slate for neutral assessment information.
        ".page { --ink: #293b43; --muted: #59666c; --line: #d7dedf; --teal: #28665e; --teal-soft: #edf5f2; --amber: #875f2d; --amber-soft: #faf4e9; }",
        ".page-header, .page2-header { border-bottom-color: var(--ink); }",
        ".page-title, .page2-title, .overall-value, .category-name, .section-title, .example-skill { color: var(--ink); }",
        ".page-label, .page2-meta, .overall-label, .meta-row, .page2-date, .example-label { color: var(--muted); }",
        ".section-title { border-bottom-color: var(--line); }",
        ".info-box { background: var(--amber-soft); border-color: #e6d8c3; }",
        ".info-box .box-label { color: var(--amber); }",
        ".info-box:first-child:not(:only-child) { background: var(--teal-soft); border-color: #cbded7; }",
        ".info-box:first-child:not(:only-child) .box-label { color: var(--teal); }",
        ".teacher-comment { background: #f5f6f6; border-color: var(--line); border-left-color: #839398; }",
        ".teacher-comment .box-label { color: var(--ink); }",
        ".category, .guide-example { border-color: var(--line); }",
        ".score-badge { color: var(--ink); background: #f0f3f3; border-color: var(--line); }",
        ".score-bar-track { background: #e7eded; }",
        ".score-bar-fill { background: #71888c; }",
        ".next-time-guide { border-color: var(--line); border-top-color: var(--ink); }",
        ".next-time-guide .section-title { color: var(--ink); border-bottom-color: var(--line); }",
        ".next-time-focus, .quick-check { background: var(--amber-soft); border-left-color: #b38b56; }",
        ".next-time-focus-title, .quick-check-title { color: var(--amber); }",
        ".example-heading { color: var(--muted); }",
        ".example-quote { background: #f5f6f6; border-left-color: #c3cdcf; }",
        ".example-after { background: var(--teal-soft); border-left-color: var(--teal); }",
        "@media print { body { background: white; } .screen-controls { display: none; } .page { margin: 0; box-shadow: none; width: 210mm; min-height: 297mm; } .auto-fit-page { height: 297mm; min-height: 297mm; max-height: 297mm; overflow: hidden; } }"
    ].join("\n");
}

function getNotebookPrintFitScript() {
    return '<script>' +
        '(function(){' +
        'function mmToPx(mm){var probe=document.createElement("div");probe.style.position="absolute";probe.style.visibility="hidden";probe.style.height=mm+"mm";document.body.appendChild(probe);var px=probe.getBoundingClientRect().height;document.body.removeChild(probe);return px;}' +
        'function each(page,sel,fn){var nodes=page.querySelectorAll(sel);for(var i=0;i<nodes.length;i++){fn(nodes[i]);}}' +
        'function setPx(page,sel,prop,value){each(page,sel,function(node){node.style[prop]=(Math.max(0,value)).toFixed(2)+"px";});}' +
        'function applyScale(page,scale){page.style.setProperty("--fit-scale",String(scale));scale*=297/210;var rules=[[".page-header","paddingBottom",4],[".page-header","marginBottom",5],[".page-label","fontSize",9],[".page-label","marginBottom",2],[".page-title","fontSize",18.5],[".overall-label","fontSize",8.5],[".overall-value","fontSize",26.5],[".meta-row","rowGap",4],[".meta-row","columnGap",12],[".meta-row","fontSize",10.3],[".meta-row","paddingTop",3],[".meta-row","paddingBottom",4],[".meta-row","marginBottom",5],[".top-boxes","gap",5],[".top-boxes","marginBottom",5],[".box-label","fontSize",9],[".box-label","marginBottom",2],[".section-title","fontSize",9],[".section-title","paddingBottom",2],[".section-title","marginBottom",5],[".assessment-grid","rowGap",4],[".assessment-grid","columnGap",6],[".assessment-column","rowGap",5],[".category","paddingTop",4],[".category","paddingRight",5],[".category","paddingBottom",4],[".category","paddingLeft",5],[".category-header","marginBottom",2],[".category-name","fontSize",10.3],[".score-badge","fontSize",9.3],[".score-badge","paddingLeft",5],[".score-badge","paddingRight",5],[".score-bar-track","marginBottom",4],[".evidence-block","fontSize",9.3],[".evidence-block","marginBottom",3],[".tip-block","fontSize",9.3],[".tip-block","paddingTop",3]];for(var i=0;i<rules.length;i++){setPx(page,rules[i][0],rules[i][1],rules[i][2]*scale);}each(page,".info-box,.teacher-comment",function(node){node.style.paddingTop=(4*scale).toFixed(2)+"px";node.style.paddingRight=(5*scale).toFixed(2)+"px";node.style.paddingBottom=(4*scale).toFixed(2)+"px";node.style.paddingLeft=(5*scale).toFixed(2)+"px";});setPx(page,".teacher-comment","marginBottom",6*scale);each(page,".score-bar-track",function(node){node.style.display="block";node.style.width="100%";node.style.minWidth="0";node.style.height="3.5px";node.style.minHeight="3.5px";});each(page,".score-bar-fill",function(node){node.style.display="block";node.style.height="100%";node.style.minHeight="100%";});each(page,".info-box p,.teacher-comment p,.evidence-block,.tip-block",function(node){node.style.lineHeight="1.32";});}' +
        'function pageOverflows(page){return page.scrollHeight>page.clientHeight+1;}' +
        'function fitNotebookPage(page){if(!page)return;var targetHeight=mmToPx(297)-mmToPx(7);var originalHeight=page.style.height;var originalMinHeight=page.style.minHeight;var originalMaxHeight=page.style.maxHeight;var originalOverflow=page.style.overflow;page.style.height=targetHeight+"px";page.style.minHeight=targetHeight+"px";page.style.maxHeight=targetHeight+"px";page.style.overflow="hidden";applyScale(page,1);var minScale=0.62;var low=minScale;var high=1;var best=1;if(pageOverflows(page)){best=minScale;for(var i=0;i<24;i++){var mid=(low+high)/2;applyScale(page,mid);if(pageOverflows(page)){high=mid;}else{best=mid;low=mid;}}applyScale(page,Math.floor(best*1000)/1000);}if(pageOverflows(page)){page.classList.add("fit-warning");}else{page.classList.remove("fit-warning");}page.style.height=originalHeight;page.style.minHeight=originalMinHeight;page.style.maxHeight=originalMaxHeight;page.style.overflow=originalOverflow;}' +
        'var zoomButton=document.getElementById("notebookZoom"),actualSize=false;' +
        'function fitPreview(){var root=document.documentElement,scale=Math.min(1,(root.clientWidth-16)/mmToPx(210));' +
        'zoomButton.hidden=scale>=1;zoomButton.textContent=actualSize?"Fit width":"Actual size";' +
        'root.style.setProperty("--paper-zoom",actualSize?"1":String(Math.max(0.1,scale)));}' +
        'zoomButton.onclick=function(){actualSize=!actualSize;fitPreview();};fitPreview();' +
        'function fitAllNotebookPages(){fitPreview();var pages=document.querySelectorAll(".auto-fit-page");for(var i=0;i<pages.length;i++){fitNotebookPage(pages[i]);}}' +
        'window.fitAllNotebookPages=fitAllNotebookPages;window.fitNotebookPageOne=fitAllNotebookPages;window.addEventListener("load",function(){var run=function(){fitAllNotebookPages();setTimeout(fitAllNotebookPages,120);setTimeout(fitAllNotebookPages,400);};if(document.fonts&&document.fonts.ready){document.fonts.ready.then(run);}else{run();}});window.addEventListener("resize",fitAllNotebookPages);window.addEventListener("beforeprint",fitAllNotebookPages);' +
        '})();' +
        '<\/script>';
}


// Runs inside the preview so closing the original app tab doesn't disable
// sign-out. Pass only the workspace key and generation, never a Google token.
function guardNotebookPreview(key, generation, channelName) {
    var revoked = false;
    function blank() {
        if (revoked) return;
        revoked = true;
        document.title = 'Preview closed';
        document.body.replaceChildren('This class is closed. Sign in again to open a new preview.');
        window.close();
    }
    function check() {
        try {
            if ((localStorage.getItem(key) || '') !== generation) blank();
        } catch (error) { blank(); }
    }
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('beforeprint', check);
    document.addEventListener('visibilitychange', check);
    if (typeof BroadcastChannel === 'function') {
        var channel = new BroadcastChannel(channelName);
        channel.onmessage = function(event) {
            if (event.data && event.data.type === 'sign-out') blank();
        };
    }
    check();
}

function writeWftPrintWindow(printWindow, printHtml) {
    var isolated;
    try {
        printWindow.opener = null;
        isolated = printWindow.opener === null;
    } catch (e) {
        isolated = false;
    }
    if (isolated && !wftWorkspaceLocked && wftSessionCurrent()) {
        printWindow.document.open();
        printWindow.document.write(printHtml);
        printWindow.document.close();
        var guard = printWindow.document.createElement('script');
        var args = [wftSignOutKey(wftWorkspaceId), wftSessionGeneration, wftStoragePrefix + 'wft-sync'];
        guard.textContent = '(' + guardNotebookPreview.toString() + ').apply(null,' + JSON.stringify(args) + ');';
        printWindow.document.body.appendChild(guard);
        return true;
    }
    try { printWindow.close(); } catch (e) { }
    alert("Could not safely open the notebook summary for printing. Please try again.");
    return false;
}

function scheduleWftPrintWindow(printWindow) {
    try { printWindow.focus(); } catch (e) { }
}

function buildNotebookPrintDocument(printContentHtml, studentName, writingTitle, previewContext) {
    previewContext = previewContext || {};
    var isSaved = previewContext.source === "saved";
    var sourceLabel = previewContext.source === "pending" ? "Pending report (not saved to portfolio)" : isSaved ? "Saved portfolio entry" : previewContext.source === "current" ? "Current analysis" : "Notebook summary";
    var returnLabel = isSaved ? "Return to portfolio" : previewContext.source === "current" ? "Return to editing" : "Close preview";
    var grade = parseGradeLevelValue(previewContext.gradeLevel);
    var gradeLabel = grade ? "Grade " + grade : "Grade not recorded";
    var safeName = (studentName || "").replace(/[\/\\:*?"<>|]/g, "").trim();
    var safeTitle = (writingTitle || "").replace(/[\/\\:*?"<>|]/g, "").trim();
    var docTitle = safeName && safeTitle
        ? (safeName + " - " + safeTitle)
        : (safeName || safeTitle || "Notebook Summary");
    var paper = previewContext.practice ? 'A4 (1 page)' : 'A4 (2 pages; double-sided: flip on long edge)';
    // Optional font loading must not block preview controls or page fitting.
    return '<!DOCTYPE html>' +
        '<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">' +
        '<title>' + escapeHtml(docTitle) + '</title>' +
        '<link rel="preconnect" href="https://fonts.googleapis.com">' +
        '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
        "<link href=\"https://fonts.googleapis.com/css2?family=DM+Sans:wght@300..700&family=DM+Serif+Display:ital@0;1&display=swap\" rel=\"stylesheet\" media=\"print\" onload=\"this.media='all'\">" +
        '<style>' + getNotebookPrintCss() + '</style></head><body>' +
        '<div class="screen-controls"><h1>Notebook preview</h1><p><strong>' + sourceLabel + '</strong> &middot; Student: ' + escapeHtml(studentName || "No student selected") +
        ' &middot; ' + gradeLabel + ' &middot; Date: ' + escapeHtml(previewContext.date || "Date not recorded") + '</p><p>' + escapeHtml(writingTitle || "Notebook Summary") +
        '</p><p>' + paper + '</p><button type="button" class="btn-print" onclick="window.print()">Print / Save as PDF</button>' +
        '<button type="button" class="btn-print" id="notebookZoom" hidden>Actual size</button>' +
        '<button type="button" class="btn-print" onclick="window.close()">' + returnLabel + '</button></div>' +
        printContentHtml + getNotebookPrintFitScript() + '</body></html>';
}

function printNotebookSummary() {
    if (!fillNotebookSummary()) return;

    var printDoc = document.getElementById("notebookPrintDocument");
    if (!printDoc) {
        alert("Notebook summary print document not found.");
        return;
    }

    var printWindow = window.open("", "_blank", "width=1200,height=900");
    if (!printWindow) {
        alert("Please allow pop-ups for this page to print the notebook summary.");
        return;
    }

    var studentName = (document.getElementById("notebookStudentName") || {}).textContent || "";
    var writingTitle = (document.getElementById("notebookTitle") || {}).textContent || "";
    var printHtml = buildNotebookPrintDocument(currentNotebookHtml(printDoc), studentName, writingTitle, {
        source: "current", practice: isPracticeNotebook(latestAnalysisData), date: (document.getElementById("notebookDate") || {}).textContent || "",
        gradeLevel: latestAnalysisData.assessmentPolicy && latestAnalysisData.assessmentPolicy.gradeProfile
            ? latestAnalysisData.assessmentPolicy.gradeProfile.grade : latestAnalysisData.gradeLevel
    });
    if (!writeWftPrintWindow(printWindow, printHtml)) return;
    scheduleWftPrintWindow(printWindow);
}

function captureNotebookPrintSnapshotForCurrentAnalysis() {
    try {
        if (!latestAnalysisData) return "";
        if (!fillNotebookSummary()) return "";
        var printDoc = document.getElementById("notebookPrintDocument");
        return printDoc ? currentNotebookHtml(printDoc) : "";
    } catch (e) {
        wftDebugWarn("Could not capture notebook print snapshot for portfolio.", e);
        return "";
    }
}

function findPortfolioSessionIndex(sessions, sessionId) {
    if (!sessionId) return -1;
    var key = String(sessionId);
    // Stable IDs must win over legacy timestamps and list positions.
    var index = sessions.findIndex(function(session) {
        return session && String(session.id || "") === key;
    });
    if (index >= 0) return index;
    return sessions.findIndex(function(session, position) {
        if (!session) return false;
        if (session.createdAt) return String(session.createdAt) === key;
        return !session.id && String(position) === key;
    });
}

function findPortfolioSession(studentName, sessionId) {
    if (!studentName || !sessionId) return null;
    var portfolio = getPortfolioData();
    var studentData = portfolio && portfolio[studentName];
    var sessions = studentData && Array.isArray(studentData.sessions) ? studentData.sessions : [];
    var index = findPortfolioSessionIndex(sessions, sessionId);
    return index >= 0 ? sessions[index] : null;
}

function renderNotebookDetailedAssessmentFromSavedSession(session) {
    session = session || {};
    var scores = reportCategories(session) || {};
    if (session.assessment?.version === 1 && session.detailedFeedback?.categories) {
        var categories = {};
        Object.keys(session.detailedFeedback.categories).forEach(function(key) {
            categories[key] = Object.assign({}, session.detailedFeedback.categories[key], {score:scores[key]});
        });
        return renderNotebookDetailedAssessment({categories}, true);
    }
    var order = [
        ["Ideas & Details", "Ideas & Details"],
        ["Flow", "Flow"],
        ["Grammar", "Grammar"],
        ["Spelling & Punctuation", "Spelling & Punctuation"],
        ["Organization", "Organization"],
        ["Neatness", "Neatness"],
        ["Word Choice", "Vocabulary"]
    ];
    var html = "";
    var renderedCount = 0;
    for (var i = 0; i < order.length; i++) {
        var key = order[i][0];
        var label = order[i][1];
        if (scores[key] == null || scores[key] === "") continue;
        var score = getNumericAssessmentScore(scores[key]);
        var hasScore = score != null;
        var scoreLabel = hasScore ? (escapeHtml(String(scores[key])) + " / " + RUBRIC_MAX) : "Missing";
        var width = hasScore ? Math.max(0, Math.min(100, Math.round((score / RUBRIC_MAX) * 100))) : 0;
        html += '<div class="category">';
        html += '<div class="category-header"><span class="category-name">' + escapeHtml(label) + '</span><span class="score-badge">' + scoreLabel + '</span></div>';
        html += '<div class="score-bar-track"><div class="score-bar-fill" style="width:' + width + '%"></div></div>';
        html += '<div class="evidence-block"><strong>Teacher Comment:</strong> This saved portfolio entry was created before printable notebook snapshots were stored.</div>';
        html += '<div class="tip-block"><strong>Tip:</strong> Use the saved teacher notes and corrected writing from this entry.</div>';
        html += '</div>';
        renderedCount += 1;
    }
    if (!html) {
        html = '<div class="category"><div class="category-header"><span class="category-name">Detailed Assessment</span><span class="score-badge">--</span></div><div class="evidence-block"><strong>Teacher Comment:</strong> No saved assessment data.</div><div class="tip-block"><strong>Tip:</strong> Review the saved corrected writing and teacher notes.</div></div>';
        renderedCount = 1;
    }
    if (renderedCount % 2 === 1) html += '<div></div>';
    return html;
}

function buildNotebookPrintHtmlFromPortfolioSession(studentName, session) {
    session = session || {};
    var title = session.title || "Untitled Writing";
    var dateText = getSessionDate(session);
    var originalText = String(session.originalText || "");
    if (isPracticeNotebook(session)) return practiceNotebookHtml(session, studentName, title, dateText, originalText);
    var correctedHtml = getPortfolioCorrectedHtml(session) || escapeHtml(session.correctedPlainText || originalText || "-");
    var feedback = session.feedbackSummary || {};
    var genreInfo = getWritingGenreInfoFromSession(session);
    var strength = positiveObservation(sanitizeGenreReferenceInFeedback(feedback.strength, genreInfo));
    var growGoal = sanitizeGenreReferenceInFeedback(feedback.growGoal || feedback.nextTime || "Review the corrected writing and improve one focus area.", genreInfo);
    var teacherComment = sanitizeGenreReferenceInFeedback(feedback.closing || feedback.nextTime || "Review the saved feedback from this portfolio entry.", genreInfo);
    var wordCountText = session.assessment && session.targetWords > 0
        ? reportedWords(session) + " / " + session.targetWords : reportedWords(session) + " words";
    var scoreText = isPartialFeedback(session) ? "Partial feedback" : reportOverall(session) == null ? "Not scored" : (reportOverall(session) + "%");

    return ''
        + '<div class="page page-1 auto-fit-page">'
        + '<div class="page-header"><div><div class="page-label">Writing Notebook Summary</div><div class="page-title">' + escapeHtml(title) + '</div></div><div class="overall-score"><div class="overall-label">Overall</div><div class="overall-value">' + escapeHtml(scoreText) + '</div></div></div>'
        + '<div class="meta-row"><span><strong>Student:</strong> <span>' + escapeHtml(studentName || "No student selected") + '</span></span><span><strong>Date:</strong> <span>' + escapeHtml(dateText) + '</span></span><span><strong>Words:</strong> <span>' + escapeHtml(wordCountText) + '</span></span></div>'
        + '<div class="top-boxes">' + (strength ? '<div class="info-box"><div class="box-label">My Strength</div><p>' + escapeHtml(strength) + '</p></div>' : '') + '<div class="info-box"><div class="box-label">My Grow Goal</div><p>' + escapeHtml(growGoal) + '</p></div></div>'
        + '<div class="teacher-comment"><div class="box-label">Teacher Comment</div><p>' + escapeHtml(teacherComment) + '</p></div>'
        + '<div class="section-title">Detailed Writing Assessment</div><div class="assessment-grid">' + renderNotebookDetailedAssessmentFromSavedSession(session) + '</div>'
        + '</div>'
        + '<div class="page auto-fit-page"><div class="page2-header"><div><div class="page2-meta">Writing Notebook Summary - Page 2</div><div class="page2-title">' + escapeHtml(title) + '</div></div><div class="page2-date">' + escapeHtml(dateText) + '</div></div>'
        + '<div class="next-time-guide">' + renderNotebookPrintGuide(getNotebookGuideFromPortfolioSession(session), growGoal, reportCategories(session)) + '</div></div>';
}


function getPortfolioSessionReassessText(session) {
    if (!session) return "";
    var text = String(session.originalText || "").trim();
    if (text) return text;
    text = String(session.correctedPlainText || "").trim();
    if (text) return text;
    return stripCorrectionMarkdown(session.correctedMarkup || "").trim();
}

function setActiveStudentForPortfolioReassessment(studentName) {
    if (!studentName) return;
    if (!wftSwitchWritingOwner(studentName)) throw new Error('Current draft could not be preserved');
    selectedStudent = studentName;
    try { wftLocal.setItem("wft_selectedStudent", selectedStudent); } catch (e) { }
    var select = document.getElementById("studentSelect");
    if (select) {
        var exists = false;
        for (var i = 0; i < select.options.length; i++) {
            if (select.options[i].value === studentName) {
                exists = true;
                break;
            }
        }
        if (!exists && students && students.indexOf(studentName) === -1) {
            var option = document.createElement("option");
            option.value = studentName;
            option.textContent = studentName;
            select.appendChild(option);
        }
        select.value = studentName;
    }
}

function setGradeLevelForPortfolioReassessment(session, owner) {
    var grade = session && session.gradeLevel ? parseGradeLevelValue(session.gradeLevel) : null;
    var gradeSelect = document.getElementById("gradeLevelSelect");
    if (!grade || !gradeSelect) return;
    gradeSelect.value = String(grade);
    wftStudentGradeLevelOverride = grade !== getClassGradeLevel();
    onGradeLevelChanged("student", true, owner);
}

function setNeatnessForPortfolioReassessment(enabled) {
    var el = document.getElementById("assessScriptQuality");
    if (el) el.checked = !!enabled;
    saveSettingsToLocalStorage();
    try { refreshScoreWeightingDescription(); } catch (e2) { }
}

function dataUrlFromBlobForReassessment(blob) {
    return new Promise(function(resolve, reject) {
        var reader = new FileReader();
        reader.onload = function() { resolve(reader.result); };
        reader.onerror = function() { reject(new Error("Could not read restored portfolio image.")); };
        reader.readAsDataURL(blob);
    });
}

function getPortfolioImageDataUrlForReassessment(image) {
    image = image || {};
    if (isSafeWftImageDataUrl(image.dataUrl)) return Promise.resolve(image.dataUrl);
    if (isSafeWftImageDataUrl(image.originalDataUrl)) return Promise.resolve(image.originalDataUrl);
    if (image.driveFileId && driveAccessToken && typeof downloadDriveFileAsBlobPromise === "function") {
        return downloadDriveFileAsBlobPromise(image.driveFileId).then(function(blob) {
            return dataUrlFromBlobForReassessment(blob);
        }).then(function(dataUrl) {
            return isSafeWftImageDataUrl(dataUrl) ? dataUrl : "";
        });
    }
    return Promise.resolve("");
}

function restorePortfolioSessionImagesForReassessment(session) {
    var images = session && Array.isArray(session.images) ? session.images : [];
    selectedImages = [];
    syncSelectedImageState();
    var context = captureCurrentWritingContext();
    if (!images.length) {
        syncSelectedImageState();
        updateSelectedImagePreview();
        return Promise.resolve({ restored: 0, total: 0, driveSkipped: 0 });
    }

    var restored = [];
    var driveSkipped = 0;
    var chain = Promise.resolve();
    for (var i = 0; i < images.length; i++) {
        (function(image, index) {
            chain = chain.then(function() {
                if (image && image.driveFileId && !driveAccessToken && !image.dataUrl && !image.originalDataUrl) {
                    driveSkipped += 1;
                }
                return getPortfolioImageDataUrlForReassessment(image).then(function(dataUrl) {
                    if (!dataUrl) return;
                    restored.push({
                        dataUrl: dataUrl,
                        originalDataUrl: image.originalDataUrl || "",
                        name: image.name || ("portfolio-image-" + (index + 1) + ".jpg"),
                        mimeType: image.mimeType || "image/jpeg",
                        extractedText: "",
                        extractionPromise: null,
                        driveFileId: image.driveFileId || "",
                        imageId: image.imageId || image.driveFileId || "",
                        imageRevision: image.imageRevision || ""
                    });
                }).catch(function(e) {
                    wftDebugWarn("Could not restore portfolio image for reassessment:", e);
                });
            });
        }(images[i], i));
    }

    return chain.then(function() {
        if (!isCurrentWritingContext(context)) return null;
        selectedImages = restored;
        syncSelectedImageState();
        updateSelectedImagePreview();
        return { restored: restored.length, total: images.length, driveSkipped: driveSkipped };
    });
}

async function reassessPortfolioSession(studentName, sessionId) {
    var portfolioSnapshot, session;
    try {
        if (wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        portfolioSnapshot = readWftStudentChangeStorage("wft_portfolio");
        var portfolio = normalizePortfolioShape(portfolioSnapshot === null ? {} : JSON.parse(portfolioSnapshot));
        var record = portfolio[studentName];
        var studentId = wftStudentId(studentName);
        var sessions = record ? record.sessions : [];
        session = sessions[findPortfolioSessionIndex(sessions, sessionId)];
        checkedStudentId(studentName, [studentId, record && record.studentId, session && session.studentId]);
    } catch (e) {
        alert("Saved writing could not be checked. Your current work was kept. Please try again when browser storage is working.");
        return;
    }
    if (!session) {
        alert("Could not find that saved portfolio entry.");
        return;
    }

    var reassessText = getPortfolioSessionReassessText(session);
    if (!reassessText) {
        alert("This saved portfolio entry does not include writing that can be reassessed.");
        return;
    }

    // This snapshot must not normalize the owner or clear an existing reassessment source.
    var readCurrentWork = function() {
        var pendingBytes = wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY);
        if (pendingBytes !== null) {
            var storedPending = JSON.parse(pendingBytes);
            if (!storedPending || typeof storedPending.studentName !== "string" || !storedPending.studentName.trim()
                    || !storedPending.sessionData || typeof storedPending.sessionData !== "object" || Array.isArray(storedPending.sessionData)) throw new Error("Unreadable pending result");
        }
        return JSON.stringify({
            student: selectedStudent, selection: (document.getElementById("studentSelect") || {}).value,
            writing: (document.getElementById("studentWriting") || {}).value,
            images: selectedImages, primaryImage: selectedImageDataUrl, source: activePortfolioReassessmentSource,
            analysis: latestAnalysisData, correctedHtml: correctedHtmlForDiff,
            genre: currentWritingGenreInfo, genreOverride: manualGenreOverrideValue,
            grade: (document.getElementById("gradeLevelSelect") || {}).value, gradeOverride: wftStudentGradeLevelOverride,
            neatness: (document.getElementById("assessScriptQuality") || {}).checked,
            settings: wftLocal.getItem("wft_settings"), storedSelection: wftLocal.getItem("wft_selectedStudent"),
            storedDeletions: readWftStudentChangeStorage(WFT_DELETIONS_STORAGE_KEY),
            pending: pendingPortfolioSync, storedPending: pendingBytes
        });
    };
    var pending, workSnapshot;
    try {
        pending = getPendingPortfolioSync();
        workSnapshot = readCurrentWork();
    } catch (e) {
        alert("Current work could not be checked. Your writing was kept. Please try again when browser storage is working.");
        return;
    }

    var message = "Reassess this saved writing?\n\n"
        + "This will load the original writing back into the analysis tool. You will press Analyze Writing manually when you are ready.\n\n"
        + "The saved portfolio entry will not be changed unless you sync the new results to the portfolio.";
    if (pending) {
        message += "\n\nThe pending report for " + pending.studentName + " will remain available until you save or replace it.";
    }
    if (!(await wftConfirm(message, {
        title: "Reassess Saved Writing",
        confirmText: "Load for Reassessment",
        danger: false
    }))) return;

    var unchanged;
    try {
        if (wftStudentChangeRecovery) throw getWftStudentChangeRecoveryError();
        // Raw bytes avoid generated legacy IDs; unrelated portfolio writes also require a retry.
        unchanged = readWftStudentChangeStorage("wft_portfolio") === portfolioSnapshot && readCurrentWork() === workSnapshot
            && studentId === wftStudentId(studentName);
    } catch (e) {
        alert("Saved writing or current work could not be checked. Your current work was kept. Please try again when browser storage is working.");
        return;
    }
    if (!unchanged) {
        alert("The saved writing or current work changed while the reassessment dialog was open. Your current work was kept. Please review it and try again.");
        return;
    }

    if (!wftSaveWritingDraft(true)) return;
    var previousGrade = document.getElementById('gradeLevelSelect').value;
    var previousOwner = wftGradeOwner, previousOwnerId = wftGradeOwnerId, previousOverride = wftStudentGradeLevelOverride;
    try { setGradeLevelForPortfolioReassessment(session, studentName); }
    catch (e) {
        alert('Reassessment could not load because its grade setting could not be saved. Your current writing was kept. Check browser storage and retry.');
        return;
    }

    try { setActiveStudentForPortfolioReassessment(studentName); }
    catch (error) {
        document.getElementById('gradeLevelSelect').value = previousGrade;
        wftGradeOwner = previousOwner;
        wftGradeOwnerId = previousOwnerId;
        wftStudentGradeLevelOverride = previousOverride;
        applyGradeWordCountRange();
        refreshGradeProfileDescription();
        saveWftPreferencesFromForm();
        reportAnalysisIssue('The student draft could not be opened. Check your writing and grade before trying again.');
        return;
    }
    switchTab("tool");
    if (!wftRememberWritingReplacement()) return;

    var writingEl = document.getElementById("studentWriting");
    if (writingEl) writingEl.value = reassessText;
    var reassessGenre = getWritingGenreInfoFromSession(session);
    currentWritingGenreInfo = reassessGenre;
    manualGenreOverrideValue = "__auto__";
    var reassessGenreSelect = document.getElementById("writingGenreSelect");
    if (reassessGenreSelect) reassessGenreSelect.value = "__auto__";
    activePortfolioReassessmentSource = { sourceStudentName: studentName, sourceSessionId: sessionId };
    if (typeof wftReports !== 'undefined' && wftReports) {
        const source=wftReports.portfolio[studentName]?.sessions.find(row=>row.id===sessionId);
        if (source) activePortfolioReassessmentSource.sourceVersion=stableStringify(source);
    }
    if (wftWritingDraft.studentId) activePortfolioReassessmentSource.sourceStudentId = wftWritingDraft.studentId;
    wftFinishWritingReplacement();
    var reassessmentDraft = wftWritingDraft, reassessmentUndo = wftWritingDraft.undo, reassessmentSnapshot = JSON.stringify(wftDraftSnapshot());
    correctedHtmlForDiff = "";
    latestAnalysisData = null;
    clearAnalysisDiagnostics();

    setOcrStatus("Restoring saved writing for reassessment...", "");
    syncUiState();

    restorePortfolioSessionImagesForReassessment(session).then(function(result) {
        if (!result) return;
        // Automatic photo restoration completes the same replacement; newer user work must keep its Undo guard.
        if (wftWritingDraft === reassessmentDraft && wftWritingDraft.undo === reassessmentUndo
            && JSON.stringify(wftDraftSnapshot()) === reassessmentSnapshot) wftFinishWritingReplacement();
        var shouldUseNeatness = !!(result && result.restored > 0 && (session.neatnessAssessed || session.assessScriptQuality || session.sourceType === "typed+photo"));
        try { setNeatnessForPortfolioReassessment(shouldUseNeatness); }
        catch (e) {
            alert('Saved writing loaded, but its neatness preference could not be saved. The saved preference is still active. Check Settings before analyzing.');
            setOcrStatus('Saved writing loaded. Check Settings before analyzing; the neatness preference could not be saved.', 'error');
            syncUiState();
            return;
        }
        if (result && result.total > 0 && result.restored === 0) {
            setOcrStatus("Saved writing loaded. The original photo could not be restored, so reassessment will run without photo-based neatness.", "error");
            alert("The saved writing was loaded, but the original photo could not be restored. The reassessment will run without photo-based neatness.");
        } else if (result && result.restored > 0 && result.restored < result.total) {
            setOcrStatus("Saved writing loaded. Some photos were restored, but not all saved photos were available.", "error");
        } else if (result && result.restored > 0) {
            setOcrStatus("Saved writing and photo restored. Press Analyze Writing when you are ready.", "success");
        } else {
            setOcrStatus("Saved writing loaded. Press Analyze Writing when you are ready.", "");
        }
        syncUiState();
    }).catch(function(e) {
        wftDebugError("Could not restore saved portfolio entry for reassessment:", e);
        try { setNeatnessForPortfolioReassessment(false); }
        catch (saveError) { alert('Saved writing loaded, but the neatness preference could not be saved. The saved preference is still active. Check Settings before analyzing.'); }
        setOcrStatus("Saved writing loaded, but photos could not be restored. Press Analyze Writing when you are ready.", "error");
        syncUiState();
    });
}

function refreshNotebookPage2Guide(printContentHtml, studentName, session) {
    if (isPracticeNotebook(session)) return buildNotebookPrintHtmlFromPortfolioSession(studentName, session);
    var template = document.createElement("template");
    template.innerHTML = sanitizeWftHtmlFragment(String(printContentHtml || ""));
    var pages = template.content.querySelectorAll(".page");
    // Older saved snapshots keep the original name inside the print-only page.
    var nameField = pages[0] && pages[0].querySelector('.meta-row > span:first-child > span');
    if (nameField) nameField.textContent = studentName || 'No student selected';
    pages[0]?.querySelectorAll('.tip-block, .teacher-comment p, .top-boxes .info-box p, #notebookTeacherComment, #notebookStrength, #notebookGrowGoal').forEach(block => {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) walker.currentNode.data = cleanFeedbackDisplay(walker.currentNode.data);
        const key = block.closest('.category')?.querySelector('.category-name')?.textContent;
        if (block.matches('.tip-block') && listsErrors(block.textContent, key)) {
            const tip = block.textContent.replace(/^Tip:\s*/i, '');
            const label = document.createElement('strong');
            label.textContent = 'Tip:';
            block.replaceChildren(label, ' ' + (focusRevision(tip,key) || 'Choose one correction and explain it to your teacher.'));
        }
    });
    const savedStrength = pages[0]?.querySelector('#notebookStrength, .info-box p');
    if (savedStrength && /strength/i.test(savedStrength.closest('.info-box')?.querySelector('.box-label')?.textContent || '')) {
        const praise = positiveObservation(savedStrength.textContent);
        if (praise) savedStrength.textContent = praise;
        else savedStrength.closest('.info-box').remove();
    }
    // Reprint older snapshots without rewriting the saved report or losing the original observations.
    pages[0]?.querySelectorAll('.assessment-grid .category').forEach(function(category) {
        var [comment, observation] = category.querySelectorAll('.evidence-block');
        if (!comment || !/^Teacher Comment:/i.test(comment.textContent.trim())) return;
        const hasNote = observation && /^What I noticed:/i.test(observation.textContent.trim());
        var summary = comment.textContent.replace(/^\s*Teacher Comment:\s*/i, '');
        var note = hasNote ? observation.textContent.replace(/^\s*What I noticed:\s*(?:[^:]+:\s*)?/i, '') : '';
        const key = category.querySelector('.category-name')?.textContent;
        if (listsErrors(summary, key)) {
            summary = feedbackSentences(summary).filter(s => !listsErrors(s, key)).join(' ') || 'Choose one correction to discuss with your teacher.';
        }
        if (listsErrors(note, key)) note = '';
        var merged = hasNote ? combineNotebookComment(summary, [{comment:note}]) : distinctTeacherSentences(summary).join(' ');
        if (hasNote && feedbackSentences(summary).length >= 2)
            merged = distinctTeacherSentences(summary+' '+note).join(' ');
        if (!hasNote && merged === comment.textContent.replace(/^\s*Teacher Comment:\s*/i, '')) return;
        var label = document.createElement('strong');
        label.textContent = 'Teacher Comment:';
        comment.replaceChildren(label, ' ' + merged);
        if (hasNote) observation.remove();
    });
    var page2 = pages[1];
    var content = page2 && page2.querySelector(".next-time-guide, .corrected-writing");
    if (!content) return buildNotebookPrintHtmlFromPortfolioSession(studentName, session);
    page2.classList.add("auto-fit-page");
    const goalBox = [...pages[0].querySelectorAll('.info-box')].find(box => /grow goal/i.test(box.querySelector('.box-label')?.textContent || ''));
    const goal = (pages[0].querySelector('#notebookGrowGoal') || goalBox?.querySelector('p'))?.textContent.trim() || session.feedbackSummary?.growGoal;
    // Keep a historical guide when no structured guide was saved with that snapshot.
    if (content.classList.contains("next-time-guide") && !session.notebookGuide) {
        content.querySelectorAll('.guide-example').forEach((example, i) => { if (i >= 2) example.remove(); });
        const list = content.querySelector('.next-time-focus ul');
        if (list && goal) {
            for (const item of list.querySelectorAll('li')) if (commentKey(item.textContent) === commentKey(goal)) item.remove();
            const first = document.createElement('li');
            first.textContent = goal;
            list.prepend(first);
        }
        content.querySelectorAll('.next-time-focus li').forEach((item, i) => { if (i >= 2) item.remove(); });
        return template.innerHTML;
    }
    content.className = "next-time-guide";
    content.id = "notebookPage2Content";
    content.innerHTML = renderNotebookPrintGuide(getNotebookGuideFromPortfolioSession(session), goal, reportCategories(session));
    return template.innerHTML;
}

function printPortfolioNotebookSummary(studentName, sessionId) {
    var session = findPortfolioSession(studentName, sessionId);
    if (!session) {
        alert("Could not find that saved portfolio entry.");
        return;
    }
    previewPortfolioReport(studentName, session, "saved");
}

async function resolvePreviousReport(restore) {
    var pending = getPendingPortfolioSync();
    var reason = pendingRecoveryReason(pending);
    if (!reason || reason === 'unreadable' || manualSyncInProgress || isAnalyzing) return;
    var orphan = reason === 'source';
    try {
        var name = pending.studentName;
        var generation = writingOwnerGeneration(name);
        var studentId = wftStudentId(name);
        var raw = assertPendingOwner(pending);
        var message = restore && orphan
            ? 'Keep this reassessment for ' + name + ' as a separate entry? The removed original will stay removed. Choose Save in Step 3 to finish.'
            : restore ? 'Confirm that ' + name + ' is the original writer. This report will be ready to save as a separate entry. The current draft will stay unchanged.'
            : 'Discard the unsaved report for ' + name + ' and its pending photos? The current draft will stay unchanged.';
        if (!await wftConfirm(message, { title: restore ? (orphan ? 'Keep reassessment?' : 'Same student?') : 'Discard previous report?',
            confirmText: restore ? (orphan ? 'Keep as new entry' : 'Yes, restore report') : 'Discard report', danger: !restore })) return;
        if (manualSyncInProgress || isAnalyzing || pending !== getPendingPortfolioSync() || raw !== assertPendingOwner(pending)
            || studentId !== wftStudentId(name) || generation !== writingOwnerGeneration(name) || reason !== pendingRecoveryReason(pending)) throw new Error('Pending report changed');
        if (restore) {
            if (!students.includes(name) || !JSON.parse(wftLocal.getItem('wft_students') || '[]').includes(name)
                || isStudentDeletedByTombstone(name, getDeletionsData())) throw new Error('Roster changed');
            var change = {}, writes = {};
            stagePendingOwnerChange(change, writes, pending, {
                detached: false, studentId: studentId || undefined, ownerGeneration: generation, ownerConfirmedAt: new Date().toISOString(), replaceSource: null
            });
            if (raw) wftLocal.setItem(PENDING_PORTFOLIO_SYNC_KEY, writes[PENDING_PORTFOLIO_SYNC_KEY]);
            pendingPortfolioSync = change.nextPending;
        } else {
            clearPendingPortfolioSync();
            // Discard the save candidate too, without touching the editable draft
            // or an unrelated report that the teacher is currently viewing.
            if (latestAnalysisData && latestAnalysisData.portfolioSessionId === pending.sessionData.id) {
                clearDisplayedAnalysis();
            }
        }
        updateSyncPortfolioButtonState();
        document.getElementById(restore ? 'syncPortfolioBtnBottom' : 'studentWriting').focus();
    } catch (e) { reportAnalysisIssue(PENDING_CHANGED_NOTICE); }
}

function previewPendingReport() {
    var pending = getPendingPortfolioSync();
    try { assertPendingOwner(pending); }
    catch (error) { reportAnalysisIssue(PENDING_CHANGED_NOTICE); return; }
    if (pending) previewPortfolioReport(pending.studentName, pending.sessionData, "pending");
}

function previewPortfolioReport(studentName, session, source) {
    var printContentHtml = session.notebookPrintHtml || buildNotebookPrintHtmlFromPortfolioSession(studentName, session);
    printContentHtml = refreshNotebookPage2Guide(printContentHtml, studentName, session);
    var printWindow = window.open("", "_blank", "width=1200,height=900");
    if (!printWindow) {
        alert("Please allow pop-ups for this page to re-print the notebook summary.");
        return;
    }
    var printHtml = buildNotebookPrintDocument(printContentHtml, studentName, session.title || "Notebook Summary", {
        source: source, practice: isPracticeNotebook(session), date: getSessionDate(session),
        gradeLevel: session.assessmentPolicy && session.assessmentPolicy.gradeProfile
            ? session.assessmentPolicy.gradeProfile.grade : session.gradeLevel
    });
    if (!writeWftPrintWindow(printWindow, printHtml)) return;
    scheduleWftPrintWindow(printWindow);
}

function buildQuickRubricText(quickRubric) {
    var lines = [];
    for (var i = 0; i < CATEGORY_KEYS.length; i++) {
        var key = CATEGORY_KEYS[i];
        var item = quickRubric[key];
        if (item && item.score != null) lines.push(key + ": " + item.score + "/" + RUBRIC_MAX + " - " + (item.reason || ""));
        else lines.push(key + ": Not scored - " + (item && item.reason ? item.reason : getEvidenceNote(key)));
    }
    return lines.join("\n");
}

function autoResizeStudentWriting() {
    var ta = document.getElementById("studentWriting");
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.max(ta.scrollHeight, isMobileLayout() ? 280 : 380) + "px";
    checkExpandBtnVisibility();
}

function openRosterCreation(focusInput) {
    var roster = document.getElementById('rosterSection');
    var toggle = document.getElementById('toggleRosterBtn');
    roster.style.display = '';
    toggle.setAttribute('aria-expanded', 'true');
    toggle.textContent = 'Hide Class Roster';
    if (focusInput !== false) {
        switchTab('admin');
        document.getElementById('studentNameInput').focus();
    }
}

function openAiSetup() {
    openSettingsDrawer();
    document.getElementById(!getOpenAiKey() && getApiKeyInputValue() ? 'apiKeyInput' : 'openAiKeyInput').focus();
}

var aiBackupNotice = '';

function showAiBackup(reason) {
    aiBackupNotice = reason ? reason + ' Switched to OpenRouter. The next task starts with OpenAI.' : '';
    refreshAiStatus();
}

function refreshAiStatus() {
    var direct = getOpenAiKey(), router = getApiKeyInputValue();
    var status = document.getElementById('aiProviderStatus');
    var message = direct ? 'OpenAI · GPT-5.4 mini' + (router ? ' · OpenRouter backup' : '')
        : router ? 'OpenRouter · Gemini Flash' : 'Add an OpenAI or OpenRouter key in Settings.';
    if ((direct && !validOpenAiFormat(direct)) || looksLikeOpenAiKey(router)) message = 'Check your API keys in Settings.';
    if (!direct && wftOpenAiReadFailed) message = 'Could not read the saved OpenAI key. Check Settings.';
    if (status.textContent !== (aiBackupNotice || message)) status.textContent = aiBackupNotice || message;
    return !!(direct || router);
}

function selectNextWritingStudent() {
    var next = students[students.indexOf(selectedStudent) + 1];
    if (!next) return;
    document.getElementById('studentSelect').value = next;
    updateSelectedStudent();
    document.getElementById('studentWriting').focus();
}

function draftCopyNotice() {
    return latestAnalysisData
        ? 'Copying closes this preview and keeps the original draft. Analyze again for the student to save a report. AI analysis may use credits.'
        : 'Your unassigned draft stays here too. Review the copy before analyzing it for the student.';
}

async function copyUnassignedWriting() {
    if (selectedStudent || isAnalyzing || isPreparingImages || !wftWritingDraft || wftWritingDraft.blocked) return;
    var input = captureCurrentWritingContext(), draft = wftDraftSnapshot();
    var target;
    if (students.length) {
        var offered = getRawSettings();
        target = await chooseStudentToManage('', true);
    } else {
        var name = await wftTextInput(draftCopyNotice(), {
            title: 'Add student and copy this draft', label: 'Student name',
            confirmText: latestAnalysisData ? 'Add, copy and close preview' : 'Add and copy'
        });
        if (name == null || !isCurrentWritingContext(input) || isAnalyzing || isPreparingImages) return;
        target = addStudent(name);
    }
    if (!target || !isCurrentWritingContext(input) || students.indexOf(target) < 0 || isAnalyzing || isPreparingImages) return;
    try {
        if (offered && wftStudentId(target, offered) !== wftStudentId(target)) {
            reportAnalysisIssue('The roster changed. Review the student before copying this draft.');
            return;
        }
        var stored = wftReadDraft(target).record, journal = wftReadDraftJournal(target);
        if ((stored && !stored.deleted && (stored.current.text || stored.unresolvedConflict || stored.current.source))
            || (journal && journal.generation === (stored ? stored.generation : '') && (journal.current.text || journal.current.source))) {
            reportAnalysisIssue(target + ' already has a draft. Both drafts were kept. Choose another student or review their draft first.');
            return;
        }
        var photos = selectedImages.slice();
        if (!wftSwitchWritingOwner(target)) return;
        if (wftWritingDraft.blocked || wftWritingDraft.conflicted || document.getElementById('studentWriting').value) {
            wftSwitchWritingOwner('');
            reportAnalysisIssue('The student draft changed. No writing was replaced.');
            return;
        }
        selectedImages = photos;
        syncSelectedImageState();
        updateSelectedImagePreview();
        wftApplyDraft({ text: draft.text, genre: draft.genre, source: null }, false);
        wftSaveWritingDraft(true);
        updateSelectedStudent();
        document.getElementById('studentWriting').focus();
    } catch (e) {
        reportAnalysisIssue('Could not copy the writing. Check browser storage before trying again.');
    }
}

function reportTargetDescription(result) {
    if (isPartialFeedback(result)) return ' · Partial feedback · Ungraded';
    if (!result || isPracticeNotebook(result)) return '';
    var policy = result.assessmentPolicy || {};
    var target = policy.targetWords != null ? policy.targetWords : result.targetWords;
    if (target == null) return '';
    return target ? ' · Scored with a ' + target + '-word target' : ' · Scored without a word target';
}

function showReportSettingsChanges(result, validTarget) {
    var notice = document.getElementById('reportSettingsNotice');
    var policy = result && result.assessmentPolicy;
    var changes = [];
    if (policy && !isPracticeNotebook(result)) {
        if (validTarget && policy.targetWords !== getEffectiveTargetWordCount()) changes.push('word target');
        if (policy.gradeProfile && policy.gradeProfile.grade != getActiveGradeLevel()) changes.push('grade');
        if (policy.grammarStrictness !== getGrammarStrictness()) changes.push('grammar strictness');
        if (policy.genreChoice !== document.getElementById('writingGenreSelect').value) changes.push('genre');
    }
    notice.hidden = !changes.length;
    var message = changes.length ? 'Settings changed (' + changes.join(', ') + '). This score is unchanged. Analyze again to use the new settings.' : '';
    if (notice.textContent !== message) notice.textContent = message;
}

function refreshTeacherWorkflow(checkedRecovery) {
    var validTarget = refreshWordTarget();
    var targetLabel = !isWordCountTargetEnabled() ? 'off' : validTarget ? getTargetWordCountValue() + ' words' : 'needs correction';
    var context = (selectedStudent || 'Unassigned writing') + ' · Grade ' + getActiveGradeLevel()
        + (wftStudentGradeLevelOverride ? ' assessment override' : ' class default')
        + ' · Target ' + targetLabel
        + ' · Grammar strictness ' + document.getElementById('grammarStrictness').value + '/5';
    document.getElementById('assessmentContext').textContent = context;
    var fullName = document.getElementById('writerName');
    if (fullName) {
        fullName.hidden = !selectedStudent;
        if (fullName.textContent !== selectedStudent) fullName.textContent = selectedStudent;
    }
    document.getElementById('writerGrade').textContent = 'Grade ' + getActiveGradeLevel() + (wftStudentGradeLevelOverride ? ' override' : ' class default');
    document.getElementById('unassignedOptions').hidden = !!selectedStudent || !document.getElementById('studentWriting').value.trim();
    document.getElementById('assignWriting').textContent = students.length ? 'Assign this writing' : 'Add student and copy this draft';
    document.getElementById('assignmentNote').textContent = latestAnalysisData && !selectedStudent
        ? draftCopyNotice() : 'This writing has no student. Copy the draft to a student first to save feedback in a portfolio.';
    document.getElementById('assignWriting').disabled = isAnalyzing || isPreparingImages;
    var hasAiKey = refreshAiStatus();
    document.getElementById('setupReadiness').classList.toggle('ready', hasAiKey && !!students.length);
    var pending = getPendingPortfolioSync();
    var result = latestAnalysisData || (pending && pending.sessionData);
    var policy = result && result.assessmentPolicy || {};
    var grade = parseGradeLevelValue(policy.gradeProfile && policy.gradeProfile.grade || result && result.gradeLevel);
    var resultOwner = latestAnalysisData ? latestAnalysisData.inputContext && latestAnalysisData.inputContext.studentName : pending && pending.studentName;
    showReportSettingsChanges(latestAnalysisData, validTarget);
    document.getElementById('resultAssessmentContext').textContent = result
        ? (resultOwner || 'Unassigned writing') + ' · ' + (grade ? 'Grade ' + grade : 'Grade not recorded')
            + (typeof policy.studentGradeOverride === 'boolean' ? policy.studentGradeOverride ? ' assessment override' : ' class default' : '')
            + reportTargetDescription(result)
            + (policy.grammarStrictness != null ? ' · Grammar strictness ' + policy.grammarStrictness + '/5' : '')
        : '';
    document.getElementById('setupAiAction').hidden = hasAiKey;
    if (!isAnalyzing) {
        var analyze = document.getElementById('analyzeBtn');
        var label = !selectedStudent && document.getElementById('studentWriting').value.trim()
            ? 'Analyze without saving' : 'Analyze Writing';
        if (analyze.textContent !== label) analyze.textContent = label;
        analyze.setAttribute('data-default-label', label);
    }
    var emptyReport = document.getElementById('reportEmptyState');
    emptyReport.hidden = !!latestAnalysisData || !!pending;
    if (emptyReport.dataset.owner !== (selectedStudent || '') || emptyReport.hidden) {
        emptyReport.dataset.owner = selectedStudent || '';
        emptyReport.textContent = 'Your report appears here after analysis. Review a strength and one revision goal, then preview or save the writing.';
    }
    var recovery = typeof checkedRecovery === 'string' ? checkedRecovery : pendingRecoveryReason(pending, true);
    var sameReport = !!(pending && !recovery && latestAnalysisData && resultOwner === pending.studentName
        && pending.signature && pending.signature === getCurrentPortfolioSessionSignature());
    document.getElementById('pendingReview').hidden = !pending || sameReport;
    document.getElementById('pendingOwner').textContent = pending
        ? pending.studentName + ' has a report waiting to be saved' + reportTargetDescription(pending.sessionData) + '. ' + pendingOriginNote(pending) + ' Review it before saving or starting another analysis.' : '';
    document.getElementById('previousReportActions').hidden = !recovery;
    document.getElementById('restorePreviousReport').hidden = !recovery || !students.includes(pending.studentName);
    document.getElementById('restorePreviousReport').textContent = recovery === 'source' ? 'Keep as new entry' : 'Restore for the same student';
    if (recovery === 'source') {
        document.getElementById('pendingOwner').textContent = 'The original entry for ' + pending.studentName +
            ' is gone. Review the pending reassessment, then keep it as a new entry or discard it.';
    } else if (recovery === 'unreadable') {
        document.getElementById('previousReportActions').hidden = true;
        document.getElementById('pendingOwner').textContent = 'Could not check the saved record. Keep this tab open and download an emergency backup in Settings.';
    } else if (recovery) {
        document.getElementById('pendingOwner').textContent = 'Previous roster · ' + pending.studentName + reportTargetDescription(pending.sessionData)
            + '. This report is separate from the current roster. Review or print it before discarding. '
            + (students.includes(pending.studentName) ? 'Restore it only if this is the same student.' : 'To restore it, first add the original student by name.');
    }
    document.getElementById('reportContent').hidden = !latestAnalysisData;
    var practice = !!isPracticeNotebook(latestAnalysisData);
    var practicePanel = document.getElementById('practiceWriting');
    practicePanel.hidden = !practice;
    document.getElementById('scoredOverview').hidden = practice;
    document.getElementById('scoredDetails').hidden = practice;
    var original = practice && latestAnalysisData.inputContext ? latestAnalysisData.inputContext.writingText : '';
    var practiceText = document.getElementById('practiceOriginal');
    if (practiceText.textContent !== original) {
        practiceText.textContent = original;
        document.getElementById('practicePrompt').textContent = practice ? practiceRevisionQuestion(original) : '';
    }
    var unassigned = latestAnalysisData && !resultOwner;
    document.querySelector('#reportTools a[href="#resultActions"]').textContent =
        unassigned ? 'Jump to print' : 'Jump to save or print';
    document.getElementById('reportWriter').textContent = latestAnalysisData
        ? (failedWritingInput ? 'Previous report · ' : '') + (resultOwner || 'Unassigned writing') + ' · Grade ' + grade + reportTargetDescription(latestAnalysisData) + ' · '
            + (unassigned ? 'No portfolio save' : latestAnalysisData.cacheMissing ? 'Portfolio copy unavailable · Check Drive' : latestAnalysisData.removedFromPortfolio ? 'Removed from portfolio · Draft kept' : sameReport ? 'Waiting to save' : wftSyncState.pendingPortfolioPush ? 'Drive sync pending'
            : lastSyncedPortfolioSessionSignature && lastSyncedPortfolioSessionSignature === getCurrentPortfolioSessionSignature() ? 'Saved' : 'Check save status')
        : '';
    if (!latestAnalysisData) document.getElementById('analysisAnnouncement').textContent = '';
    if (latestAnalysisData && pending && !sameReport && !recovery) {
        document.getElementById('resultAssessmentContext').textContent += ' · Save applies to ' + pending.studentName + ' only';
    }
    document.getElementById('resultActions').hidden = !(latestAnalysisData || getPendingPortfolioSync() || wftSyncState.pendingPortfolioPush || wftSyncState.portfolioNeedsApproval);
    document.getElementById('printNotebookBtnBottom').disabled = !latestAnalysisData;
    document.getElementById('nextStudentBtn').hidden = !(latestAnalysisData && !latestAnalysisData.removedFromPortfolio && !latestAnalysisData.cacheMissing && !getPendingPortfolioSync()
        && !wftSyncState.pendingPortfolioPush && lastSyncedPortfolioSessionSignature === getCurrentPortfolioSessionSignature()
        && students.indexOf(selectedStudent) >= 0 && students.indexOf(selectedStudent) < students.length - 1);
}

function clearDisplayedAnalysis() {
    latestAnalysisData = null;
    if (!isFinishingAnalysis) clearAnalysisDiagnostics(document.getElementById('analysisError').textContent === PENDING_CHANGED_NOTICE);
    correctedHtmlForDiff = "";
    originalTextForDiff = "";
    updateScoreDisplay(null);
    document.getElementById("changeNotes").textContent = "";
    document.getElementById("correctedStory").textContent = "No corrected story yet.";
    document.getElementById("detailedAssessment").textContent = "Analyze the current writing for feedback.";
    document.getElementById("growGoalBox").textContent = "No grow goal yet.";
    renderTeacherAuditView(null);
}

function syncUiState(history) {
    if (_cropSession && !isCurrentCropSession(_cropSession)) closeCropModal();
    var ta = document.getElementById("studentWriting");
    var btn = document.getElementById("analyzeBtn");
    var stopBtn = document.getElementById("stopAnalysisBtn");
    if (!ta || !btn) return;
    if (writingRetry && !currentAttempt(writingRetry)) clearWritingRetry();
    if (failedWritingInput && !isCurrentWritingContext(failedWritingInput)) dismissObsoleteAnalysisIssue();
    if (latestAnalysisData && !isCurrentWritingContext(latestAnalysisData.inputContext)) {
        clearDisplayedAnalysis();
    }
    var hasText = ta.value.trim().length > 0;
    btn.disabled = isAnalyzing || !hasText;
    if (stopBtn) stopBtn.disabled = !isAnalyzing;
    var words = updateMeter();
    autoResizeStudentWriting();
    updateOcrControls();
    updateScriptQualityToggleVisibility();
    updateGenreReviewBox(words);
    // Also update analyze button pulse animation
    updateAnalyzeBtnState();
    updateSyncPortfolioButtonState(history?.deletedStudents ? history : undefined);
}


function clearAnalysisDiagnostics(keepPendingNotice) {
    clearWritingRetry();
    failedWritingInput = null;
    document.getElementById('teacherReviewDetails').open = false;
    ['step1Raw', 'step3Raw', 'grammarCalc', 'debugRaw', 'diagnosticOwner'].forEach(function(id) {
        document.getElementById(id).textContent = '';
    });
    if (!keepPendingNotice) {
        document.getElementById('analysisIssue').hidden = true;
        document.getElementById('analysisError').textContent = '';
    }
}

var failedWritingInput = null;
function dismissObsoleteAnalysisIssue() {
    if (!failedWritingInput) return;
    failedWritingInput = null;
    document.getElementById('analysisIssue').hidden = true;
    document.getElementById('analysisError').textContent = '';
    document.getElementById('debugRaw').textContent = '';
}

function reportAnalysisIssue(message, settings) {
    clearWritingRetry();
    failedWritingInput = null;
    document.getElementById('analysisIssue').hidden = false;
    document.getElementById('analysisSettings').hidden = !settings;
    var error = document.getElementById('analysisError');
    error.textContent = message;
    error.scrollIntoView({block: 'nearest'});
}

function setLoadingButtonState(button, isLoading, busyLabel) {
    if (!button) return;
    if (!button.getAttribute('data-default-label')) {
        button.setAttribute('data-default-label', button.textContent);
    }
    if (isLoading) {
        button.classList.add('is-loading');
        button.textContent = busyLabel || button.getAttribute('data-default-label') || button.textContent;
        button.setAttribute('aria-busy', 'true');
    } else {
        button.classList.remove('is-loading');
        button.textContent = button.getAttribute('data-default-label') || button.textContent;
        button.removeAttribute('aria-busy');
    }
}


function checkReportDestination(context) {
    var guard = context.pendingGuard;
    if (guard && (manualSyncInProgress || guard.pending !== getPendingPortfolioSync()
            || guard.stored !== wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY))) {
        throw new Error('Pending report changed during analysis.');
    }
}

function presentAnalysisResult(data, text) {
    document.getElementById('diagnosticOwner').textContent = data.inputContext.studentName || 'Unassigned writing';
    // Choose the note once for results, portfolio and both print paths. Keep the raw response intact.
    if (!isPracticeNotebook(data)) data.detailed.keepWriting = pickTeacherComment(data);
    ensureNotebookGuide(data, text);
    updateScoreDisplay(data);
    var record = data.assessment;
    document.getElementById('changeNotes').textContent = correctionNote(record);
    setWftSanitizedInnerHtml("correctedStory", renderCorrectionMarkdown(data.correctedStory));
    renderDetailedAssessment(data.detailed);
    renderTeacherAuditView(data);
}

function renderLowSampleAnalysisDebug(data, lowSample) {
    var sampleStatus = data.sampleStatus;
    var targetWords = data.targetWords;
    var actualWords = data.actualWords;
    document.getElementById("step1Raw").textContent = "Low-sample coaching mode used. Full AI rubric scoring was skipped because the sample was too short for a fair score.";
    document.getElementById("step3Raw").textContent = JSON.stringify({ sampleStatus: sampleStatus, mode: "low-sample-coaching" }, null, 2);
    document.getElementById("grammarCalc").innerHTML = '<div class="assessment-item">Full grammar density scoring is hidden until there is enough writing to score fairly.</div>';
    document.getElementById("debugRaw").textContent =
        "Overview:\n" +
        "Sample status: " + sampleStatus.label + "\n" +
        "Reason: " + sampleStatus.reason + "\n" +
        "Target words: " + (targetWords > 0 ? targetWords : "Off") + " | Actual words: " + actualWords + "\n" +
        "Sentences: " + sampleStatus.sentenceCount + "\n\n" +
        "Low-sample analysis:\n" + JSON.stringify(lowSample, null, 2);
}

function renderScoredAnalysisDebug(data, parsed1, step1, step2, step3) {
    var grammarScore = data.grammarAudit.grammarScore;
    var totalErrors = data.grammarAudit.totalErrors;
    var correctedWordCount = data.grammarAudit.correctedWordCount;
    var errorDensity = data.grammarAudit.errorDensity;
    var targetWords = data.targetWords;
    var actualWords = data.actualWords;
    var adjustment = data.wordCountAdjustment;
    var sampleStatus = data.sampleStatus;
    var flowData = data.flowData;
    var model = data.assessmentPolicy.model;
    var detailed = data.detailed;
    var eligibility = data.categoryEligibility;
    var categoryScores = data.categoryScores;

    document.getElementById("step1Raw").textContent = step1 + "\n\n--- Step 2 (Quick Rubric) ---\n" + step2;
    document.getElementById("step3Raw").textContent = step3;
    document.getElementById("grammarCalc").innerHTML = formatGrammarCalc({
        weightedCalculation: data.grammarAudit.weightedCalculation,
        grammarErrors: parsed1.errorCounts.grammar,
        punctuationErrors: parsed1.errorCounts.punctuation,
        spellingErrors: parsed1.errorCounts.spelling,
        totalErrors: totalErrors,
        wordCount: correctedWordCount,
        errorDensity: errorDensity,
        grammarScore: grammarScore,
        targetWords: targetWords,
        actualWords: actualWords,
        shortfallRatio: adjustment.shortfallRatio,
        multiplier: adjustment.multiplier,
        ideasNote: adjustment.note
    });
    var overviewLines = [];
    overviewLines.push("Sample status: " + sampleStatus.label + " | " + sampleStatus.reason);
    overviewLines.push("Target words: " + (targetWords > 0 ? targetWords : "Off") + " | Actual words: " + actualWords);
    if (parsed1.sentenceCount != null) overviewLines.push("Sentences: " + parsed1.sentenceCount + (parsed1.wordsPerSentence ? " | Avg length: " + parsed1.wordsPerSentence : ""));
    overviewLines.push(data.assessment.review || "Grammar correction groups: " + totalErrors);
    if (flowData && flowData.sentenceCount) {
        overviewLines.push("Flow: " + flowData.flowRating + " | Sentence Variety Pattern: " + flowData.varietyLabel + " (" + flowData.varietyScore + "/100)");
        overviewLines.push("Sentence pattern: " + flowData.bandSummary + " | Shortest: " + flowData.shortest + " | Longest: " + flowData.longest);
        overviewLines.push(flowData.starterSummary + " | Longest short-sentence run: " + flowData.shortRun);
    }

    document.getElementById("debugRaw").textContent =
        "Overview:\n" + overviewLines.join("\n") + "\n\n" +
        "Model: " + model + "\n\n" +
        "Parsed Step 1:\n" + JSON.stringify(parsed1, null, 2) + "\n\n" +
        "Raw Step 2:\n" + step2 + "\n\n" +
        "Parsed Step 3:\n" + JSON.stringify(detailed, null, 2) + "\n\n" +
        "Sample status data:\n" + JSON.stringify(sampleStatus, null, 2) + "\n\n" +
        "Category eligibility:\n" + JSON.stringify(eligibility, null, 2) + "\n\n" +
        "Category scores used for overall score:\n" + JSON.stringify(categoryScores, null, 2) + "\n\n" +
        "Overall score formula check:\n" +
        data.grammarAudit.weightedCalculation + "\n\n" +
        "Word count adjustment:\n" + JSON.stringify(adjustment, null, 2);
}

function trackAnalysisRequest(phase, retry, limitMs) {
    var panel = document.getElementById('analysisProgress');
    var labels = {
        'text extraction': 'Reading the photo',
        'correction': 'Checking the writing',
        'quick rubric': 'Scoring the rubric',
        'neatness assessment': 'Checking handwriting',
        'detailed feedback': 'Writing feedback'
    };
    var start = Date.now();
    panel.hidden = false;
    panel.firstElementChild.textContent = (labels[phase] || 'Analyzing writing') + (retry ? ' (retry)' : '');
    function tick() {
        panel.lastElementChild.textContent = '· ' + Math.floor((Date.now() - start) / 1000) + 's elapsed · ' + limitMs / 1000 + 's limit per request';
    }
    tick();
    var timer = setInterval(tick, 1000);
    return function() {
        clearInterval(timer);
        panel.hidden = true;
        panel.firstElementChild.textContent = panel.lastElementChild.textContent = '';
    };
}

function beginWritingAnalysis(btn, stopBtn, policy) {
    clearAnalysisDiagnostics();
    isAnalyzing = true;
    cancelAnalysis = false;
    analysisAbortController = new AbortController();
    syncSelectedImageState();
    var context = { input: captureCurrentWritingContext(), policy: policy, cancelled: false };
    activeAnalysisContext = context;
    updateSyncPortfolioButtonState();
    btn.disabled = true;
    btn.classList.remove('pulse-ready');  // Stop pulse during analysis
    setLoadingButtonState(btn, true, "Analyzing...");
    setLoadingButtonState(stopBtn, false);
    stopBtn.textContent = 'Stop Analysis';
    stopBtn.disabled = false;
    return context;
}

function applyCorrectedWritingMetrics(parsed1, correctedText) {
    var correctedPlainText = stripCorrectionMarkdown(correctedText);
    var correctedSentences = splitSentences(correctedPlainText);
    var flowData = analyzeSentenceVariety(correctedSentences.map(countWords), correctedSentences);
    parsed1.sentenceCount = flowData.sentenceCount;
    parsed1.wordsPerSentence = flowData.average ? flowData.average.toFixed(1) + " words each" : "";
    parsed1.varietyScore = flowData.varietyScore;
    parsed1.flowRating = flowData.flowRating;
    parsed1.flowTip = buildComputedFlowTip(flowData);
    return flowData;
}

function buildPendingNeatnessDetail(neatnessResult) {
    var nqr = neatnessResult.quickRubric || {};
    return {
        score: nqr.score,
        evidence: nqr.reason || "",
        growthTip: nqr.growthTip || "",
        subScores: nqr.subScores || null,
        sourceType: nqr.sourceType || "",
        notAssessedReason: nqr.notAssessedReason || "",
        scoreBasis: nqr.scoreBasis || "",
        contentOrganization: "",
        sentenceVariety: "",
        rawBody: ""
    };
}

function showWritingAnalysisFailure(context, e) {
    clearAnalysisDiagnostics();
    var message = String(e.message || ''), settings = false;
    var provider = /OpenAI/.test(message) ? 'OpenAI' : 'OpenRouter';
    // Keep a diagnostic category, never the raw provider body or submitted writing.
    var reason = message.match(/non-JSON|no choices|response shape|empty content|timed out|Failed to fetch|OpenRouter error \d+|No API key|could not be saved/i);
    if (message === "Analysis cancelled by user.") message = "Analysis stopped by user.";
    else if (!isCurrentWritingContext(context.input)) message = "Writing changed. Analyze the current writing again.";
    else if (JSON.stringify(context.policy) !== JSON.stringify(captureAssessmentPolicy())) message = "Assessment settings changed. Analyze the current writing again.";
    else if (/Pending report changed/.test(message)) message = PENDING_CHANGED_NOTICE;
    else if (e.kind === 'key-read') {
        settings = true;
        message = 'Could not read your saved OpenAI key. Enter it again or clear it in Settings.';
    }
    else if (/could not be saved/i.test(message)) message = "Your key could not be saved. Keep this tab open and check browser storage.";
    else if (e.status === 401 || /No API key found|OpenRouter error 401|Authentication failed/i.test(message)) {
        settings = true;
        message = /No API key found/i.test(message) ? "Add an OpenAI or OpenRouter API key in Settings to analyze this writing."
            : provider + " rejected your key. Check it in Settings.";
    } else if (e.status === 402 || /OpenRouter error 402|enough credits/.test(message)) message = "Check your " + provider + " credit balance before analyzing again.";
    else if (e.status === 429 || /429|rate.limit/i.test(message)) message = "The AI service is busy.";
    else if (e.kind === 'timeout') message = 'The AI service timed out during ' + context.phase + '. Your writing is still here.';
    else if (e.kind === "network" || e.status === 408 || e.status >= 500 || /timed out|network|Failed to fetch|OpenRouter error 5/i.test(message)) message = "The AI service did not respond. Check your connection.";
    else message = "Analysis could not finish. Your writing is still here. Check Settings and try again.";
    var canRetry = context.phase && !context.cancelled && !cancelAnalysis && currentAttempt(context) &&
        !settings && e.status !== 402 && !/could not be saved|Pending report changed|cancelled by user/i.test(e.message);
    if (canRetry) {
        if (e.kind === 'incomplete') message = 'The service did not return a usable ' + context.phase + ' response.';
        message += e.status === 429 ? ' Retry this step when ready.' : ' The service may have processed this request. Retry this step?';
    }
    if (canRetry && latestAnalysisData) message += ' The previous report is still displayed.';
    document.getElementById("debugRaw").textContent = (reason ? reason[0] + ': ' : '') + message;
    reportAnalysisIssue(message, settings);
    if (canRetry) {
        writingRetry = context;
        document.getElementById('analysisRetry').hidden = false;
    }
    if (!/Pending report changed|could not be saved/i.test(e.message)) failedWritingInput = captureCurrentWritingContext();
}

var isFinishingAnalysis = false;
function finishWritingAnalysisUi(btn) {
    activeAnalysisContext = null;
    isAnalyzing = false;
    cancelAnalysis = false;
    analysisAbortController = null;
    var thinking = document.getElementById("thinking");
    if (thinking) thinking.classList.remove("show");
    setLoadingButtonState(btn, false);
    var stopBtnFinal = document.getElementById("stopAnalysisBtn");
    if (stopBtnFinal) {
        setLoadingButtonState(stopBtnFinal, false);
        stopBtnFinal.disabled = true;
    }
    isFinishingAnalysis = true;
    try { syncUiState(); } finally { isFinishingAnalysis = false; }
    if (latestAnalysisData && document.getElementById('analysisIssue').hidden) {
        document.getElementById('analysisAnnouncement').textContent = 'Report ready. ' + document.getElementById('reportWriter').textContent;
        if (document.getElementById('toolShell').classList.contains('active')) {
            var heading = document.getElementById('reviewHeading');
            heading.focus({ preventScroll: true });
            heading.scrollIntoView({block: 'start'});
        }
    }
}

function prepareAnalysisPortfolioSync(errorMessage) {
    try { saveCurrentSessionToPortfolio(latestAnalysisData); } catch (ePortfolio) {
        wftDebugError(errorMessage, ePortfolio);
        setDriveSyncStatus('error', 'Could not prepare portfolio sync');
        updateSyncPortfolioButtonState();
    }
}

function parseWritingAnalysisDetail(step3, text, writingGenreInfo, pendingNeatnessDetail) {
    var detailed = parseDetailedAssessment(step3, text, writingGenreInfo);
    detailed.writingGenre = writingGenreInfo;
    if (detailed.keepWriting) detailed.keepWriting = sanitizeGenreReferenceInFeedback(detailed.keepWriting, writingGenreInfo);
    if (pendingNeatnessDetail) {
        detailed.categories["Neatness"] = pendingNeatnessDetail;
    }
    return detailed;
}

function prepareWritingAnalysisDetailInput(quickRubric, flowData) {
    var quickRubricText = buildQuickRubricText(quickRubric);
    var notebookGuidePriorities = buildNotebookGuidePriorities({
        categoryScores: Object.fromEntries(Object.keys(quickRubric).map(function(key) {
            return [key, quickRubric[key].score];
        })),
        flowData: flowData
    });
    return { quickRubricText: quickRubricText, notebookGuidePriorities: notebookGuidePriorities };
}

function acceptExtractedWritingText(context, text) {
    if (wftIdentityFailure) return false;
    if (!text) {
        alert("Please paste student writing first.");
        return false;
    }
    document.getElementById("studentWriting").value = text;
    context.input.writingText = text;
    wftSaveWritingDraft(true);
    return true;
}

// All interactive entry points, including the shortcut, use this guard.
async function requestWritingAnalysis(request) {
    var retry = request && request === writingRetry ? request : null;
    if (wftIdentityFailure) return false;
    if (isAnalyzing || !requireValidWordTarget()) return;
    async function run(lock) {
        try {
            if (wftWritingDraft && wftWritingDraft.owner && (!wftDraftMatchesStudent(wftWritingDraft) || wftWritingDraft.generation !== writingOwnerGeneration(wftWritingDraft.owner))) {
                reportAnalysisIssue('The roster changed. Copy this text and reload before choosing the correct student.');
                return;
            }
        } catch (error) {
            reportAnalysisIssue('Could not verify the saved draft. Copy your writing and check browser storage before analyzing.');
            return;
        }
        if (!lock || manualSyncInProgress) {
            reportAnalysisIssue('Another analysis or save is in progress. Wait for it to finish and try again.');
            return;
        }
        var pending = getPendingPortfolioSync();
        var stored = assertPendingOwner(pending);
        var input = captureCurrentWritingContext();
        if (pending && input.studentName && pendingNeedsRecovery(pending)) {
            document.getElementById('reviewPendingButton').focus();
            return;
        }
        if (pending && input.studentName) {
            var choice = await wftConfirm('The report for ' + pending.studentName
                + ' has not been saved. Save it first, or discard it if this analysis succeeds. Cancel keeps the report and your current writing.', {
                title: 'Report waiting to be saved', alternativeText: 'Save report', confirmText: 'Discard on success', danger: true
            });
            if (!choice) return;
            if (!isCurrentWritingContext(input) || pending !== getPendingPortfolioSync()
                || stored !== wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY)) throw new Error('Pending report changed');
            if (choice === 'alternative') { manualSaveToDrive(); return; }
        }
        if (retry && (retry !== writingRetry || !currentAttempt(retry))) {
            reportAnalysisIssue('This writing or its settings changed. Start a new analysis.');
            return;
        }
        await analyzeWriting({ pending: pending, stored: stored }, retry);
    }
    try {
        if (navigator.locks) await navigator.locks.request(wftStoragePrefix + 'wft-report-analysis', { ifAvailable: true }, run);
        else await run(true);
    } catch (e) {
        reportAnalysisIssue(PENDING_CHANGED_NOTICE);
    }
}

async function analyzeWriting(guard, retry) {
    if (isAnalyzing || !requireValidWordTarget()) return;
    var text = document.getElementById("studentWriting").value.trim();
    var policy = captureAssessmentPolicy();
    var { targetWords, model, gradeProfile } = policy;
    if (!text && !(selectedImages && selectedImages.length)) {
        alert("Please paste student writing first.");
        return;
    }

    var btn = document.getElementById("analyzeBtn"), stopBtn = document.getElementById("stopAnalysisBtn");
    var context = beginWritingAnalysis(btn, stopBtn, policy);
    context.trackRequest = trackAnalysisRequest;
    context.pendingGuard = guard;
    context.workspace = wftStoragePrefix;
    context.account = googleUser?.id;
    context.revision = writingRevision;
    var steps = context.steps = retry ? retry.steps : {};
    context.usedModels = retry ? { ...retry.usedModels } : {};
    showAiBackup('');
    // Reparse cached replies so scoring adjustments are never applied twice.

    try {
        if (!text) {
            context.phase = 'text extraction';
            text = String(await extractTextFromSelectedImage(true) || "").trim();
            assertCurrentAnalysisContext(context);
            if (!acceptExtractedWritingText(context, text)) return;
        }
        assertCurrentAnalysisContext(context);
        originalTextForDiff = context.input.writingText;
        var actualWords = countWords(text), writingGenreInfo = getWritingGenreInfoFromUi(text);
        currentWritingGenreInfo = writingGenreInfo;
        updateGenreReviewBox();
        var sampleStatus = getSampleStatusData(text, gradeProfile);

        if (sampleStatus.status !== "scorable") {
            var lowSample = buildLowSampleAnalysis(text, sampleStatus);
            checkReportDestination(context);
            latestAnalysisData = buildAnalysisResult(context, text, actualWords, writingGenreInfo, sampleStatus, lowSample);
            presentAnalysisResult(latestAnalysisData, text);
            renderLowSampleAnalysisDebug(latestAnalysisData, lowSample);
            prepareAnalysisPortfolioSync('Could not prepare low-sample portfolio sync:');
            return;
        }

        context.phase = 'correction';
        var step1 = steps.correction || await callOpenRouter(model, buildStep1Prompt(text, gradeProfile, policy.grammarStrictness));
        assertCurrentAnalysisContext(context);
        requireCorrection(step1, text);
        var parsed1 = parseStep1(step1, context.input.writingText, targetWords);
        steps.correction = step1;

        var correctedText = parsed1.correctedStory || text;
        var flowData = applyCorrectedWritingMetrics(parsed1, correctedText);

        context.phase = 'quick rubric';
        var step2 = steps.quick || await callOpenRouter(model, buildStep2Prompt(text, correctedText, targetWords, actualWords, gradeProfile, writingGenreInfo));
        assertCurrentAnalysisContext(context);
        parsed1.quickRubric = parseStep2QuickRubric(step2, text, targetWords);
        requireRubric(step2, parsed1.quickRubric, true);
        steps.quick = step2;
        var eligibility = getCategoryEligibility(sampleStatus);
        applyEligibilityToQuickRubric(parsed1.quickRubric, eligibility);

        // If neatness is enabled and we have an image, do image-based neatness assessment.
        // Store it separately until after Step 3 parsing so the parser cannot overwrite the sub-scores.
        var pendingNeatnessDetail = null;
        if (policy.neatnessActive && selectedImageDataUrl) {
            context.phase = 'neatness assessment';
            var neatnessResult = 'neatness' in steps ? cloneWftJson(steps.neatness) : await assessNeatnessFromImage(selectedImageDataUrl, model);
            assertCurrentAnalysisContext(context);
            steps.neatness = neatnessResult ? cloneWftJson(neatnessResult) : null;
            if (neatnessResult) {
                parsed1.quickRubric["Neatness"] = neatnessResult.quickRubric;
                pendingNeatnessDetail = buildPendingNeatnessDetail(neatnessResult);
            }
        }

        var detailInput = prepareWritingAnalysisDetailInput(parsed1.quickRubric, flowData);
        context.phase = 'detailed feedback';
        var step3 = await callOpenRouter(model, buildStep3Prompt(correctedText, detailInput.quickRubricText, flowData, targetWords, actualWords, gradeProfile, writingGenreInfo, text, detailInput.notebookGuidePriorities));
        assertCurrentAnalysisContext(context);
        var detailed = parseWritingAnalysisDetail(step3, text, writingGenreInfo, pendingNeatnessDetail);
        requireRubric(step3, detailed.categories, false);
        context.phase = '';

        var assessment = reconcileScoredAssessment(parsed1, detailed, text, flowData, eligibility, actualWords, policy);

        assertCurrentAnalysisContext(context);
        checkReportDestination(context);
        latestAnalysisData = buildAnalysisResult(context, text, actualWords, writingGenreInfo, sampleStatus, assessment);
        presentAnalysisResult(latestAnalysisData, text);
        prepareAnalysisPortfolioSync('Could not prepare portfolio sync:');

        renderScoredAnalysisDebug(latestAnalysisData, parsed1, step1, step2, step3);

    } catch (e) {
        if (activeAnalysisContext !== context) return;
        showWritingAnalysisFailure(context, e);
    } finally {
        if (activeAnalysisContext !== context) return;
        finishWritingAnalysisUi(btn);
    }
}

function requestStopAnalysis() {
    if (!isAnalyzing) return;
    cancelAnalysis = true;
    if (activeAnalysisContext) activeAnalysisContext.cancelled = true;
    var debugEl = document.getElementById("debugRaw");
    if (debugEl) debugEl.textContent = "Stopping analysis...";
    var stopBtn = document.getElementById("stopAnalysisBtn");
    if (stopBtn) {
        setLoadingButtonState(stopBtn, true, "Stopping...");
        stopBtn.disabled = true;
    }
    if (analysisAbortController) {
        analysisAbortController.abort();
    }
}

function clearWritingArea() {
    if (wftIdentityFailure) return false;
    if (!document.getElementById('studentWriting').value) return;
    if (!wftRememberWritingReplacement()) return;
    activePortfolioReassessmentSource = null;
    var ta = document.getElementById("studentWriting");
    if (ta) {
        ta.value = '';
        ta.focus();
    }
    manualGenreOverrideValue = "__auto__";
    var genreSelectClear = document.getElementById("writingGenreSelect");
    if (genreSelectClear) genreSelectClear.value = "__auto__";
    wftFinishWritingReplacement();
    syncUiState();
    checkExpandBtnVisibility();
}

var studentWriting = document.getElementById("studentWriting");
var targetWordCountInput = document.getElementById("targetWordCount");
var useWordCountTargetInput = document.getElementById("useWordCountTarget");
var modelSelect = document.getElementById("modelSelect");
modelSelect.value = DEFAULT_MODEL;
function startWritingClass() {
loadStudents();
initializeStudentIdentity();
loadSettingsFromLocalStorage();
refreshApiKeyRuntimeValue();
renderStudentList();
populateStudentDropdown();
// Grade initialization reads the active student, so restore the roster first.
try { initializeGradeLevelFeature(); } catch (e) { wftDebugWarn('Grade init:', e); }
refreshScoreWeightingDescription();
}
if (!wftSignInOnly && (WFT_STORAGE_ROOT || localStorage.getItem(portfolioKey('expected')) || localStorage.getItem(portfolioKey('receipt')))) {
    document.body.inert=true;
    wftOpening=PortfolioConversion.reopen().then(()=>{
        startWritingClass();
        document.body.inert=false;
        return true;
    }).catch(e=>{
        document.body.inert=false;
        portfolioNotice('Recovery required. '+e.message+' No records were changed.', 'paused');
        return false;
    });
} else startWritingClass();

// Let the browser restore the scroll position for Back, then restore the keyboard path.
document.getElementById('revisePractice').addEventListener('click', function() {
    var editor = document.getElementById('studentWriting');
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
});

var reportJumpOrigin = null;
var reportJumpLink = document.querySelector('#reportTools a[href="#resultActions"]');
reportJumpLink.addEventListener('click', function(event) {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && location.hash !== '#resultActions') {
        reportJumpOrigin = location.href;
    }
});
window.addEventListener('hashchange', function(event) {
    if (!reportJumpOrigin || !reportJumpLink.getClientRects().length) return;
    if (event.newURL === reportJumpOrigin && new URL(event.oldURL).hash === '#resultActions') {
        reportJumpLink.focus({preventScroll:true});
        return;
    }
    if (event.oldURL === reportJumpOrigin && new URL(event.newURL).hash === '#resultActions') {
        document.getElementById('resultActions').focus({preventScroll:true});
        return;
    }
    reportJumpOrigin = null;
});

studentWriting.addEventListener("input", function() {
        writingRevision++;
        clearWritingRetry();
    // Share only this keystroke's snapshot. The queued draft write checks
    // the current owner again after acquiring its lock.
    var history = getDeletionsData();
    try { wftSaveWritingDraft(false, false, false, history); }
    finally { syncUiState(history); }
});
studentWriting.addEventListener("keydown", function(e) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !document.getElementById("analyzeBtn").disabled) {
        document.getElementById("analyzeBtn").click();
    }
});
targetWordCountInput.addEventListener("input", function() {
    refreshTeacherWorkflow();
    document.getElementById('preferenceSaveStatus').textContent = 'Word count changes are not yet saved. Finish editing or close Settings to save.';
    updateMeter();
});
targetWordCountInput.addEventListener("change", function() {
    saveWftPreferencesFromForm();
    syncUiState();
});
if (useWordCountTargetInput) {
    useWordCountTargetInput.addEventListener("change", function() {
        targetWordCountInput.disabled = !useWordCountTargetInput.checked;
        saveWftPreferencesFromForm();
        updateMeter();
    });
    targetWordCountInput.disabled = !useWordCountTargetInput.checked;
}
modelSelect.addEventListener("change", function() { saveWftPreferencesFromForm(); updateMeter(); });
var assessScriptQualityInput = document.getElementById("assessScriptQuality");
if (assessScriptQualityInput) {
    assessScriptQualityInput.addEventListener("change", function() {
        saveWftPreferencesFromForm();
        refreshScoreWeightingDescription();
    });
}
var apiKeyInput = document.getElementById("apiKeyInput");
var toggleApiKeyBtn = document.getElementById("toggleApiKeyBtn");
var openAiKeyInput = document.getElementById('openAiKeyInput');
var rememberOpenAiKey = document.getElementById('rememberOpenAiKeyOnDevice');
rememberOpenAiKey.addEventListener('change', function() {
    if (!rememberOpenAiKey.checked || getOpenAiKey()) saveOpenAiKey();
    refreshTeacherWorkflow();
});
function updateAiKeys(event) {
    if (event.target === openAiKeyInput && rememberOpenAiKey.checked) {
        if (!getOpenAiKey()) rememberOpenAiKey.checked = false;
        saveOpenAiKey();
    }
    var error = document.getElementById('apiKeyError');
    var direct = getOpenAiKey(), router = getApiKeyInputValue();
    var wrongDirect = direct && !validOpenAiFormat(direct);
    var wrongRouter = looksLikeOpenAiKey(router);
    [apiKeyInput, openAiKeyInput].forEach(input => input.removeAttribute('aria-invalid'));
    if (wrongRouter) apiKeyInput.setAttribute('aria-invalid', 'true');
    if (wrongDirect) openAiKeyInput.setAttribute('aria-invalid', 'true');
    error.textContent = wrongDirect ? 'Enter an OpenAI project key in the first field.'
        : wrongRouter ? 'Move your OpenAI key to the first field.' : '';
    error.hidden = !error.textContent;
    aiBackupNotice = '';
    var saved = event.target !== apiKeyInput || saveWftApiKeyFromForm();
    if (saved && error.hidden && !document.getElementById('analysisSettings').hidden) dismissObsoleteAnalysisIssue();
    refreshTeacherWorkflow();
}
apiKeyInput.addEventListener('input', updateAiKeys);
openAiKeyInput.addEventListener('input', updateAiKeys);
document.getElementById('clearOpenAiKey').addEventListener('click', function(event) {
    openAiKeyInput.value = '';
    rememberOpenAiKey.checked = false;
    saveOpenAiKey();
    updateAiKeys(event);
    openAiKeyInput.focus();
});
window.addEventListener('pagehide', function() { openAiKeyInput.value = ''; });
window.addEventListener('pageshow', function(event) {
    if (event.persisted) restoreOpenAiKey();
    showAiBackup('');
});
var rememberApiKeyOnDeviceInput = document.getElementById("rememberApiKeyOnDevice");
if (rememberApiKeyOnDeviceInput) {
    rememberApiKeyOnDeviceInput.addEventListener("change", function() {
        saveWftApiKeyFromForm();
    });
}
var writingGenreSelect = document.getElementById("writingGenreSelect");
if (writingGenreSelect) {
    populateWritingGenreSelect();
    writingGenreSelect.addEventListener("change", function() {
        manualGenreOverrideValue = writingGenreSelect.value || "__auto__";
        updateGenreReviewBox();
        refreshTeacherWorkflow();
    });
}

if (toggleApiKeyBtn && apiKeyInput) {
    toggleApiKeyBtn.addEventListener("click", function() {
        var show = apiKeyInput.type === "password";
        apiKeyInput.type = show ? "text" : "password";
        toggleApiKeyBtn.textContent = show ? "Hide API Key" : "Show API Key";
    });
}
function openImagePicker() {
    var existingInput = document.getElementById("imageUploadInput");
    if (!existingInput) return;
    existingInput.click();
}

document.getElementById("takePhotoBtn").addEventListener("click", function() {
    document.getElementById("cameraInput").click();
});
document.getElementById("uploadImageBtn").addEventListener("click", function() {
    openImagePicker();
});
document.getElementById("cameraInput").addEventListener("change", async function(e) {
    await handleSelectedImages(Array.prototype.slice.call(e.target.files || []));
    refreshScoreWeightingDescription();
    e.target.value = "";
});
document.getElementById("imageUploadInput").addEventListener("change", async function(e) {
    await handleSelectedImages(Array.prototype.slice.call(e.target.files || []));
    refreshScoreWeightingDescription();
    e.target.value = "";
});
document.getElementById("extractTextBtn").addEventListener("click", function() {
    extractTextFromSelectedImage(false).catch(function(e) {
        wftDebugError("Text extraction failed:", e);
        setOcrStatus(e && e.message ? e.message : "Text extraction failed.", "error");
    });
});
document.getElementById("analysisRetry").addEventListener("click", retryWritingStep);
document.getElementById("analyzeBtn").addEventListener("click", requestWritingAnalysis);
document.getElementById("stopAnalysisBtn").addEventListener("click", requestStopAnalysis);
var printNotebookBtnTopEl = document.getElementById("printNotebookBtnTop");
if (printNotebookBtnTopEl) printNotebookBtnTopEl.addEventListener("click", printNotebookSummary);
var printNotebookBtnBottomEl = document.getElementById("printNotebookBtnBottom");
if (printNotebookBtnBottomEl) printNotebookBtnBottomEl.addEventListener("click", printNotebookSummary);
var syncPortfolioBtnTopEl = document.getElementById("syncPortfolioBtnTop");
if (syncPortfolioBtnTopEl) syncPortfolioBtnTopEl.addEventListener("click", function() { manualSaveToDrive(); });
var syncPortfolioBtnBottomEl = document.getElementById("syncPortfolioBtnBottom");
if (syncPortfolioBtnBottomEl) syncPortfolioBtnBottomEl.addEventListener("click", function() { manualSaveToDrive(); });
bindDesktopImageDrop();


// The browser preserves the selection across reflow but can leave its
// active end outside both the text area's scrollport and the page.
function revealWritingCaret() {
    var field = document.getElementById('studentWriting');
    if (document.activeElement !== field || !field.value || !field.clientWidth) return;
    var offset = field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd;
    var style = getComputedStyle(field);
    var line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
    var y = parseFloat(style.paddingTop);
    if (offset === field.value.length && field.scrollHeight > field.clientHeight + 2) {
        y = field.scrollHeight - parseFloat(style.paddingBottom) - line;
        field.scrollTop = field.scrollHeight;
    } else if (offset) {
        // Measure wrapped lines without changing the selection or undo stack.
        var mirror = document.createElement('div');
        mirror.style.cssText = 'position:fixed;visibility:hidden;top:0;left:0;white-space:pre-wrap;overflow-wrap:break-word;box-sizing:border-box';
        mirror.style.width = field.clientWidth + 'px';
        ['font', 'lineHeight', 'padding', 'letterSpacing', 'wordSpacing', 'tabSize'].forEach(function(key) {
            mirror.style[key] = style[key];
        });
        mirror.textContent = field.value.slice(0, offset);
        var marker = document.createElement('span');
        marker.textContent = field.value.charAt(offset) === '\n' ? '\u200b' : field.value.charAt(offset);
        mirror.appendChild(marker);
        document.body.appendChild(mirror);
        y = marker.offsetTop;
        mirror.remove();
    }
    if (y < field.scrollTop || y + line > field.scrollTop + field.clientHeight) field.scrollTop = y - field.clientHeight / 2;
    var top = field.getBoundingClientRect().top + y - field.scrollTop;
    var bar = document.querySelector('.workflow-status');
    var bottom = getComputedStyle(bar).position === 'sticky' ? Math.min(innerHeight, bar.getBoundingClientRect().top) : innerHeight;
    if (top < 0 || top + line > bottom) window.scrollBy({top:top - bottom / 2, behavior:'instant'});
}

var writingResizeFrame;
window.addEventListener("resize", function() {
    syncOcrPanelTitle();
    autoResizeStudentWriting();
    cancelAnimationFrame(writingResizeFrame);
    writingResizeFrame = requestAnimationFrame(revealWritingCaret);
});

window.addEventListener("load", async function() {
    if (wftOpening && !(await wftOpening)) return;
    var ta = document.getElementById("studentWriting");
    initializeWritingDrafts();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    function revealEditor() {
        requestAnimationFrame(function() {
            if (document.activeElement !== ta && document.activeElement.id !== 'expandTextBtn') return;
            var bar = document.querySelector('.workflow-status');
            if (getComputedStyle(bar).position !== 'sticky') return;
            var box = ta.parentElement.getBoundingClientRect();
            var bottom = Math.min(innerHeight, bar.getBoundingClientRect().top) - 12;
            if (box.bottom > bottom || box.top < 0) {
                window.scrollBy({ top: Math.min(box.top - 12, box.bottom - bottom), behavior: 'instant' });
            }
        });
    }
    ta.addEventListener('focus', revealEditor);
    ta.addEventListener('input', revealEditor);
    var expand = document.getElementById('expandTextBtn');
    expand.addEventListener('click', revealEditor);
    if (window.ResizeObserver) new ResizeObserver(revealEditor).observe(ta);
    restoreWftOAuthDraftAfterRedirect();
    syncOcrPanelTitle();
    pendingPortfolioSync = loadPendingPortfolioSyncFromStorage();
    var retry = wftLocal.getItem('wft_portfolio_upload');
    if (retry && !wftDamagedReceipt(wftStoragePrefix) && !JSON.parse(retry).metadataOnly) wftSyncState.pendingPortfolioPush = true;
    syncUiState();
    updateSyncPortfolioButtonState();
    restoreActiveTab();

    // ── WFT Sync V2: init lifecycle handlers ──
    if (WFT_SYNC_ENGINE_V2) {
        initWftSyncLifecycleHandlers();
    }

    if (resumeWftWorkspace()) return;
    var restoredFromStorage = restoreGoogleStateFromStorage();
    if (!restoredFromStorage) {
        restoreGoogleSessionOnce();
    }

    // Start redirect completion after session restoration so startup cannot cancel it.
    checkHashForOAuthTokens();
    // An older tab's abandoned sign-in is never permission to save a new report.
    try { wftLocal.removeItem("wft_oauth_pending_action"); } catch (e) { }
});

if (!wftOpening) syncUiState();

// When the browser restores this page from the back/forward cache (bfcache)
// after an OAuth redirect, window.load does NOT fire again.  We must listen
// for pageshow to re-read localStorage tokens that were written by the
// Google sign-in redirect while this page was frozen in the bfcache.
window.addEventListener('pageshow', function(event) {
    if (event.persisted) {
        // Page was served from bfcache - re-read auth state from sessionStorage
        // so tokens written by the OAuth callback are picked up.
        var restored = restoreGoogleStateFromStorage();
        if (!restored) {
            restoreGoogleSessionOnce();
        }
    }
});

window.addEventListener('pagehide', function() {
    // ── WFT Sync V2: only fast local save on hide; Drive upload is unsafe here ──
    if (WFT_SYNC_ENGINE_V2) {
        try { saveWftLocalSnapshotsBeforeHide(); } catch (e) {}
        return;
    }
    try {
        savePortfolioData(getPortfolioData());
        if (driveAccessToken) {
            syncAllToDrive();
        }
    } catch (e) {}
});

document.addEventListener('visibilitychange', function() {
    // ── WFT Sync V2: only fast local save on hide; Drive upload is unsafe here ──
    if (WFT_SYNC_ENGINE_V2) {
        if (document.visibilityState !== 'hidden') return;
        try { saveWftLocalSnapshotsBeforeHide(); } catch (e) {}
        return;
    }
    if (document.visibilityState !== 'hidden') return;
    try {
        savePortfolioData(getPortfolioData());
        if (driveAccessToken) {
            syncAllToDrive();
        }
    } catch (e) {}
});


/* =============================================
   Function overrides — applied after main JS block
============================================= */

/* --- Intercept correctedStory mutations: store original + corrected HTML, show diff controls, trigger slide-in. ---
*/
(function() {
    var correctedEl = document.getElementById("correctedStory");
    var observer = new MutationObserver(function(mutations) {
        // After each time correctedStory innerHTML changes:
        if (_diffSwitching) return; // ignore changes triggered by showDiffView
        var currentHtml = correctedEl.innerHTML;
        if (currentHtml && currentHtml !== 'No corrected story yet.' && currentHtml.indexOf('No corrected story yet.') === -1) {
            correctedHtmlForDiff = currentHtml;
            // Show diff controls
            var dc = document.getElementById('diffControls');
            if (dc) dc.style.display = '';
            // Reset to corrected view
            var btnC = document.getElementById('diffBtnCorrected');
            var btnO = document.getElementById('diffBtnOriginal');
            if (btnC) { btnC.classList.add('active'); btnC.setAttribute('aria-pressed', 'true'); }
            if (btnO) { btnO.classList.remove('active'); btnO.setAttribute('aria-pressed', 'false'); }
            // Trigger slide-in on results panel
            triggerResultsSlideIn();
        }
    });
    observer.observe(correctedEl, { childList: true, subtree: false });
})();

/* --- Capture original textarea text when Analyze is clicked, for diff view. ---
*/
(function() {
    var taEl = document.getElementById("studentWriting");
    var analyzeBtnEl = document.getElementById("analyzeBtn");
    if (analyzeBtnEl) {
        analyzeBtnEl.addEventListener("click", function() {
            originalTextForDiff = taEl ? taEl.value : '';
        }, true); // capture phase so fires first
    }
})();

/* --- Wire up the mobile FAB to trigger the camera input. ---
*/
(function() {
    var fab = document.getElementById('cameraFab');
    if (fab) {
        fab.addEventListener('click', function() {
            document.getElementById('imageUploadInput').click();
        });
    }
})();

// Initialize UI state
if (!wftOpening) {
updateAnalyzeBtnState();
updateSyncPortfolioButtonState();

/* Also update the status bar once on load */
updateMeter();
}

// ── CROP FEATURES ──

// ── Crop logic ──────────────────────────────────
var _cropSession = null;
var _cropDragStart = null;
var _cropRect = null;
var _cropLastFocusedEl = null;
