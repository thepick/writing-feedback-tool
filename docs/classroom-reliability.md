# Classroom reliability review

## What a teacher can rely on

A saved report belongs to one workspace and one student. The teacher must resolve a changed owner before committing a pending report. Recovery copies stay on the device that created them. They do not rejoin a class automatically. Keep a separate copy of photos until the report and attachments are verified.

The site runs in the browser. It has no central transaction that covers local storage, an editor in another tab, and Google Drive. A successful write in one location does not prove that the others have the same data. This review treats those boundaries separately.

## Student identity and migration

Each active student has an ID within the teacher’s workspace. The ID stays with the student through corrections and capitalization changes. Removing the student and enrolling the same name again creates a new ID. The roster still requires distinct display names. A name change should use Rename. Deleting and adding someone again starts a separate record.

When you open an existing class, the app checks the roster, the local portfolio, saved identity information and deletion history. A verified account must unlock its own workspace first. Existing IDs take precedence. If a legacy student has no ID, copies of that legacy roster derive the same initial ID from the original label and restoration history. This only establishes continuity within the class. It cannot prove that two old records with indistinguishable names belong to the same person. New enrollments receive random IDs.

The app adds a versioned directory to the class settings in one storage write. It leaves original portfolio files, drafts, photos and pending reports unchanged during that step. The app attaches IDs as it reads legacy entries and includes them in subsequent saves, sync and exports. Existing backups and archives are historical snapshots and stay untouched. There is no central database migration. Open each device with the current app before editing. Keep older tabs closed once their work has been saved or copied.

If the app reports conflicting IDs, **download Emergency Backup** and keep the original browser data. Check which records belong to each student before attempting a repair. Do not delete a class or import another roster to clear a conflict. Where storage is full, preserve a backup, free space without removing this site’s data, and reload. A blocked migration can retry after reload. A successful local migration does not prove that a different device or Drive file has been updated.

For maintainers, `studentIdentityVersion: 2` in `wft_settings` identifies the directory. `studentRecords` and its active `studentIdMap` must agree. Names remain compatibility keys for older roster, portfolio and draft readers. The app checks the IDs on records and sessions, draft ownership, confirmation state and deletion history. A rename removes the old active lookup. Restoration history links a replacement to the retired ID only to distinguish old work. A partial sync must preserve unaccounted writing before it changes the roster. Recovery copies stay separate.

If the roster key is missing, the app restores the list from validated settings and applies deletion history. An explicitly empty list stays empty. When a student is added, unmatched drafts go into local recovery. An ID conflict makes the writing editor read-only. Copy the writing or use Emergency Backup while reviewing the class. A Drive report with no owner ID after a name was restored can pause sync even if its date is recent. Check both original copies. A late offline edit may belong to the previous student. On a fresh device, the app can ask you to verify older writing before restoring it. Confirm only when you recognize every piece. Cancel to keep a recovery copy separate from the class.

When you restore an older class, approved writing is available locally even if you cancel another review or an essay has no reliable date. While ownership is unresolved, new writing stays on that device and Drive portfolio uploads pause. Keep the tab open and check **Recovered work on this device**.

- Choose **Review writing** to revisit a canceled decision while connected. New essays can coexist with the older pieces if the enrollment still matches and their session IDs are distinct. **Already restored** follows the student ID through a name correction and requires every recovered essay to match.
- Choose **Keep separate on Drive** when you are unsure who wrote the pieces. Confirm and sync. **Waiting for sync** means the decision is still pending. Check for **Kept separately on Drive** before clearing any local data. Separate files stay out of student exports.
- If sync stops between a roster change and the updated student list, the affected student becomes unavailable. Download recovered drafts as needed. You can work with another student while waiting to retry sync.

Save your work and refresh older tabs before editing the roster. A device running a version from before student IDs can reuse a name without recording the new ID. When that happens, the app keeps the earlier owner's writing in local recovery and assigns a separate ID to the new enrollment. Check the writing before sharing an export.

The release gate runs `tests/student-upgrade.browser.cjs` against three pinned Git snapshots. They cover the pre-ID app at `f19401e7ca95952375af595a5e6c354e4d6ba202`, the ID-aware app at `647d87b04d9fe980e8cdb2461d80f29043010a48` and the last release before separate Drive backups at `607c1859f612b052ce0695483956c891815a64cb`. For a shallow clone, fetch these commits first. CI fetches them automatically.

Isolated Edge sessions simulate Drive transfers, including interruptions between files, edits on another device, failed writes, reloads, ZIP downloads and recovery on a blank device. Each case in `scripts/upgrade-cases.json` must appear exactly once and pass. Missing snapshots, unexpected cases and browser errors fail the gate. After publication, the workflow checks the release marker and script bytes, runs a live practice check, then replays the upgrade suite against the delivered page and scripts with external services blocked. A failed replay flags the release after publication and requires investigation.

Regression tests in `student-id-migration.browser.cjs` and `identity-export.browser.cjs` exercise legacy and supplied IDs, rollback, interruption during sync, stale decisions, namesakes, corrupted identity links and exported writing.

## Ownership and persistence

| Boundary | What can go wrong | Control and verification |
| --- | --- | --- |
| Account and tab | An old session reads another class | Freeze the workspace prefix for each document. Check the sign-out generation before showing or downloading recovery data. Exercise account switching, offline sign-out, previews and fresh tabs in `teacher-accounts.browser.cjs`. |
| Roster and draft | A name is reused while another device is offline | Compare deletion and restoration history and the draft generation. Preserve unaccounted work before accepting the new owner. Verify a fresh device and the returning device independently. |
| Editor photos | The tab accepting a new roster cannot read another tab’s in-memory files | A tab advertises affected owners through Web Locks during preparation and while photos are selected. The other tab pauses that merge. Sync from the photo tab first. The emergency backup includes the current editor photos. Test the recovered download against the bytes originally in the editor. |
| Recovery and retry | The browser runs out of space between writes | Store the recovery copy before resetting the original. On retry, compare the roster event and the still-present data with the copy. A changed version gets separate storage. Exercise each individual write with draft-only, report-only and combined work in `recovery-retries.browser.cjs`. |
| Damaged storage | A bad copy stops the recovery list | Parse each entry separately. Keep valid entries usable and offer the original unreadable contents as a text download. Never overwrite a damaged entry during recovery. |
| Pending report | Creating an ID in memory makes the stored owner look different | Compare the live report with its stored representation. For reports without an ID, save the generated ID before committing to the portfolio. Keep any photos omitted by the storage quota fallback in memory. Test retry, write failure, changed content and reload in `session-retention.browser.cjs`. |
| Progress and export | Missing times produce a false trend or a misleading latest score | Use one history calculation for the portfolio, charts and export. Represent a date-only record as a whole local day. Overlapping possible times suppress unsupported conclusions. Test reversed input order and missing dates. |
| ZIP and photo files | Original filenames repeat or a download changes the extension | Associate each entry with the source session and image, then render the actual exported filenames. Compare per-file bytes and titles after asynchronous downloads in `portfolio-order-export.browser.cjs`. |

## Remaining architectural limits

- Web Locks coordinate participating tabs on the same origin and browser profile. They cannot see a second device. Keep editing tabs open until photos are backed up. A crashed tab, cleared browser data or an older version without the coordination code can leave photos unrecoverable.
- Draft recovery is local. For unresolved Drive writing the app verifies a content-addressed `wft-unassigned-*.json` file before replacing the shared portfolio. The portfolio lists those backups in `__syncMeta.unassigned`. If an older client removes the list, a matching portfolio file ID allows the app to rediscover a backup in the same Drive folder. Discarding a local copy leaves Drive copies intact, so they can reappear. Keep the files private and check the exported records before clearing a class.
- Each write to the portfolio, class settings or deletion history checks the file ID and modification time again. When Drive exposes an ETag, the write also sends If-Match. If another teacher saved a change first, sync again to merge the newer copy. The three files still change separately.
- A linked workspace remembers pending enrollments and the names of edited preferences across reloads. These retries do not authorize uploading local writing. After Drive accepts a preference, a later portfolio interruption does not replay that preference over a newer edit.
- Storage checks reduce conflicting writes. They do not make multiple browser writes atomic. If a retry cannot verify the previous state, retain the current work and ask the teacher to review it.
- The application still shares state between large browser scripts. Keep date comparisons in the shared history function, recovery handling in the draft layer and pending identity checks at the save boundary. Move additional code only with behavioral tests for its callers.

## When devices disagree

Before replacing a shared portfolio, sync checks every incoming essay against the active student ID, applicable deletion history and verified separate copies. A spelling change keeps the same ID. Reusing a name creates a new ID. Unseen writing from the retired student belongs in Recovered work.

A decision to keep an essay separate applies to the reviewed version. It takes precedence over a peer's approval of that same piece. If the writing changes, check the new version before deciding again. Review and download copies from Recovered work privately.

If a backup disappears, open Recovered work on the device that kept the verified copy. Choose **Repair Drive backup**, confirm and sync. For a damaged file, restore the file in Drive first. Other students' work can still be read. Shared portfolio uploads pause until verification succeeds. Devices that cannot identify the missing writing also pause student exports. Sync each device after repair.

## Release evidence

The release suite runs two fixed 160-step sequences from `tests/support/record-sequences.cjs`. The nightly production replay adds a sequence seeded by the GitHub run number. Each step compares the roster, student IDs and essays against a separate model. The test syncs every 13 actions, reloads every 37 and checks a fresh browser at the end. Short cases also check swaps and deletion after name reuse on a device that still holds the earlier class.

To reproduce a failure, use the seed and step number from the log with the same revision. For example, in PowerShell run `$env:WFT_SEEDS='302009859'`, then `$env:WFT_STEPS='156'`, then `node tests/student-upgrade.browser.cjs`. Use a comma-separated seed list for longer runs. Remove both environment variables afterward to restore the default cases. The seeds reproduce the action order. Browser timing and generated student IDs can vary.

The upgrade suite includes `tests/support/sync-stress.cjs`. Two isolated browser contexts share simulated, versioned Drive files. A separate tab in the same context exercises shared browser storage. Tests pause reads and writes, disconnect a browser, interrupt transfers and reopen the workspace. They check student IDs, individual essays, preference values and pending changes. These checks exercise the app with a simulated Drive service. They cannot establish which conditional headers a live Drive account exposes.

Start with `npm run test:sync` for the generated ownership checks. Use `npm run test:upgrade` for browser scenarios with historical apps, two writers, a blank reader, recovery downloads and ZIP contents. Keep the pinned history available as in the release workflow. Both checks run before publication. The workflow replays the browser upgrade cases against the verified production files.

Run all discovered suites, including the root migration suite. A missing contract report, failed assertion, failed process, syntax error or timeout must stop publication. Review the failing scenario before changing an expectation. A test must prove its setup succeeded before checking a late callback. The corrected crop test verifies deletion first, and the upload test separates disconnected-account behavior from a delayed corruption failure.

Use synthetic records to check ownership after sign-out, rename, deletion, offline edits, archive, name reuse, a second tab and a second device. Compare saved text and photo bytes, not just status messages. When a failure is found, exercise the same transition in related workflows and keep the smallest reproduction.

The automated browser suites intercept external services. Before relying on new integration behavior, use a disposable Google account and synthetic work to check OAuth, Drive upload and download, sign-out, a real phone, and an AI request with approved credits. These checks require separate access. Never put live student work or account keys in the repository, test artifacts or workflow logs.
