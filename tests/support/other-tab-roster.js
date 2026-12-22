const assert = require('node:assert/strict');
const localApp = require('./local-app-route');

// The tab saving photos blocks its own roster changes. Exercise the actual
// cross-tab deletion path and verify it happened before resuming the upload.
module.exports = async function otherTabRoster(page, root) {
    await page.exposeFunction('changeRosterInOtherTab', async reset => {
        const tab = await page.context().newPage();
        try {
            await tab.route('**/*', route => localApp(route,root));
            await tab.goto('http://127.0.0.1:8765/');
            const result = await tab.evaluate(async reset => {
                stopWftSyncPolling();
                let flushes = 0;
                flushWftCloudSyncNow = async () => { flushes++; return true; };
                wftConfirm = async () => true;
                if (reset) await resetCurrentClassData();
                else await removeStudent('Alice');
                return {students, flushes, detached:getPendingPortfolioSync()?.detached};
            },reset);
            assert.deepEqual(result.students, reset ? [] : ['Bob']);
            assert.equal(result.detached,true);
            return result.flushes;
        } finally { await tab.close(); }
    });
};
