// Rounded seconds for the longer suites in Actions run 51797004835.
// The remaining suites averaged three seconds. Estimates affect placement
// only. Always take the full inventory from disk, including brand new tests.
const seconds = {
    'tests/teacher-accounts.browser.cjs': 121,
    'tests/analysis-pipeline.browser.cjs': 70,
    'tests/student-upgrade.browser.cjs': 69,
    'tests/draft-preservation.browser.cjs': 41,
    'tests/analysis-policy.browser.cjs': 39,
    'tests/auth-integrity.browser.cjs': 32,
    'tests/drive-lifecycle.browser.cjs': 27,
    'tests/recovery-cache.browser.cjs': 27,
    'tests/portfolio-renderer.browser.cjs': 26,
    'tests/teacher-integrity.browser.cjs': 26,
    'tests/media-ownership.browser.cjs': 25,
    'tests/portfolio-ux.browser.cjs': 23,
    'tests/teacher-reliability.browser.cjs': 23,
    'tests/notebook-preview.browser.cjs': 22,
    'tests/optional-storage.browser.cjs': 21,
    'tests/deletion-durability.browser.cjs': 20,
    'tests/teacher-followup.browser.cjs': 19,
    'tests/openrouter-admission.browser.cjs': 18,
    'tests/storage-integrity.browser.cjs': 18,
    'tests/storage-dialog-keyboard.browser.cjs': 18,
    'tests/rename-confirmation.browser.cjs': 16,
    'tests/crop-ownership.browser.cjs': 16,
    'tests/teacher-workflow.browser.cjs': 15,
    'tests/notebook-print-failure.browser.cjs': 14,
    'tests/analysis-identity.browser.cjs': 14,
    'tests/teacher-records.browser.cjs': 13,
    'tests/openrouter-failures.browser.cjs': 13,
    'tests/storage-upload-ownership.browser.cjs': 13,
    'tests/split-storage.browser.cjs': 13,
    'tests/student-id-migration.browser.cjs': 12,
    'tests/archive-connection.browser.cjs': 10,
};

module.exports = function releaseGroups(files, count) {
    if (!Number.isInteger(count) || count < 1 || count > files.length) throw Error('Invalid group count');
    const cost = file => seconds[file] || 3;
    const groups = Array.from({length: count}, () => ({load: 0, files: []}));
    // Sorting by path first gives every runner the same tie breaker.
    for (const file of [...files].sort().sort((a,b) => cost(b) - cost(a))) {
        const group = groups.reduce((a,b) => a.load <= b.load ? a : b);
        group.files.push(file);
        group.load += cost(file);
    }
    return groups.map(group => group.files.sort());
};
