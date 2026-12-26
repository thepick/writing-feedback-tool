# Straightforward GitHub Update Workflow

This project is a static web tool. The important idea is that the live app is made from several files working together, especially:

- `index.html` - page layout and most of the visual structure
- `js/app/00-storage-sync-patches.js` - storage, settings, and sync behavior
- `js/app/10-main-app.js` - main app logic
- `google-drive-migration.js` - Google Drive file migration support
- `js/app/99-lightbox.js` - image lightbox

Use the script tags in `index.html` as the current list. When changing a script, refresh its version query in the same commit.

## Release checks and publication

The [Classroom release workflow](.github/workflows/release.yml) runs fast student record checks on every branch push except `wft-pages`. Pull requests to `main`, pushes to `main` or `release/**`, and manual runs also run the full inventory on Windows with Edge. Only a push to `main` or a manual run on `main` can publish after all checks pass.

The daily run at 6:17 a.m. Bangkok time checks the public app and replays the upgrade scenarios with simulated Drive files. It has read-only access. A mismatch between the deployed revision and `main` fails this check. Look at the most recent release before investigating the individual tests.

The Windows jobs divide suites by estimated runtime. `scripts/release-groups.cjs` stores approximate durations for slower suites. Update those estimates from successful Actions logs if job times drift apart. The runner discovers the inventory on disk and verifies that each suite appears exactly once.

1. Check the job summaries for missing or failing suites. Download the GitHub run log for the per-suite exit codes and failure excerpts. Detailed local JSON reports stay in the chosen local test directory.
2. The publishing job checks that GitHub Pages still serves the root of `wft-pages` at `wft.mtomlinson.ca` and that the tested revision is still current. It creates a new commit containing only the site files and the source commit in `release.json`. Never edit this branch by hand.
3. The job reuses a Pages build for that exact site commit or requests one if needed. It checks the public revision marker, the scripts in the served page and each JavaScript file against the source commit. A clean Edge profile then checks the anonymous practice report at phone and desktop widths. This step blocks external requests and does not sign in.
4. A failed test group keeps the previous site live. A failed **post-publication** check needs investigation. Check the [public revision](https://wft.mtomlinson.ca/release.json), the Pages build and the live page before retrying. Revert a faulty release on `main` and let the same checks republish. Reverting a site does not restore student records or browser storage.

The workflow uses the existing package lock and disables install scripts. Only the publish job gets write permission. For the local process and integration checks, read [Classroom reliability](docs/classroom-reliability.md).

## Recommended workflow for future updates

1. Create a backup first.
   - Download the current repository as a zip from GitHub.
   - Keep that zip unchanged in case you need to roll back.

2. Use GitHub Desktop for the easiest multi-file workflow.
   - Install GitHub Desktop.
   - Clone the repository to your computer.
   - Make a new branch before editing, such as `reorganize-settings`.

3. Replace or edit files locally.
   - For a ChatGPT-generated update, copy the changed files into the cloned folder.
   - Keep the same folder structure. For example, `js/app/10-main-app.js` must stay inside `js/app/`.

4. Test locally before publishing.
   - Open the project folder.
   - Run the full checks described in [the README](README.md#local-regression-tests).
   - Start a simple local server.

   ```bash
   python -m http.server 8000
   ```

   - Open `http://localhost:8000` in your browser.
   - Check the main flows: Writing Tool, Portfolio, Manage Class, System Settings, saving settings, and Google sign-in if needed.

5. Commit the change.
   - In GitHub Desktop, review the changed files.
   - Write a clear commit message, such as `Reorganize class and system settings`.
   - Commit to your branch.

6. Publish the branch and open a pull request.
   - This lets you review the changes before they affect the main site.
   - Merge only after you are satisfied.

7. Roll back if needed.
   - In GitHub Desktop or on GitHub, revert the commit.
   - Because each update is committed, you do not have to guess which files changed.

## Quick method for small updates

For very small fixes, you can edit files directly on GitHub.com. This is fine for one file, but it becomes harder to manage safely when several files need to change together.

For multi-file updates, GitHub Desktop is the safest beginner-friendly method.

## What to send ChatGPT next time

When asking for another code update, send:

1. The current repository zip.
2. A short description of the change you want.
3. Any important constraints, such as "do not change the data format" or "keep this working on GitHub Pages."

Then ask for a modified zip plus a summary of changed files.
