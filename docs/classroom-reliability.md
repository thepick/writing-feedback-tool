# Classroom reliability review

## What a teacher can rely on

A saved report belongs to one workspace and one student. The teacher must resolve a changed owner before committing a pending report. Recovery copies stay on the device that created them. They do not rejoin a class automatically. Keep a separate copy of photos until the report and attachments are verified.

The site runs in the browser. It has no central transaction that covers local storage, an editor in another tab, and Google Drive. A successful write in one location does not prove that the others have the same data. This review treats those boundaries separately.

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

- The existing portfolio is still keyed by student name. Stable session IDs, supplied student IDs, workspace IDs, deletion history and draft generations serve different purposes. Do not infer identity from a name alone. A future migration to immutable student keys needs a versioned reader, a reversible backup and explicit teacher review for ambiguous names. This release does not rewrite historical records.
- Web Locks coordinate participating tabs on the same origin and browser profile. They cannot see a second device. Keep editing tabs open until photos are backed up. A crashed tab, cleared browser data or an older version without the coordination code can leave photos unrecoverable.
- A recovery copy is local. It does not guarantee that another device has an archive. Once a teacher confirms a discard, the local recovery copy is removed. Test a restore or open the exported files before clearing a class.
- Storage checks reduce conflicting writes. They do not make multiple browser writes atomic. If a retry cannot verify the previous state, retain the current work and ask the teacher to review it.
- The application still shares state between large browser scripts. Keep date comparisons in the shared history function, recovery handling in the draft layer and pending identity checks at the save boundary. Move additional code only with behavioral tests for its callers.

## Release evidence

Run all discovered suites, including the root migration suite. A missing contract report, failed assertion, failed process, syntax error or timeout must stop publication. Review the failing scenario before changing an expectation. A test must prove its setup succeeded before checking a late callback. The corrected crop test verifies deletion first, and the upload test separates disconnected-account behavior from a delayed corruption failure.

Use synthetic records to check ownership after sign-out, rename, deletion, offline edits, archive, name reuse, a second tab and a second device. Compare saved text and photo bytes, not just status messages. When a failure is found, exercise the same transition in related workflows and keep the smallest reproduction.

The automated browser suites intercept external services. Before relying on new integration behavior, use a disposable Google account and synthetic work to check OAuth, Drive upload and download, sign-out, a real phone, and an AI request with approved credits. These checks require separate access. Never put live student work or account keys in the repository, test artifacts or workflow logs.
