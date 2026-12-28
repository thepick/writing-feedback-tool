# Writing Feedback Tool

A browser-only writing analysis tool for teachers. It provides rubric scoring, corrected writing, structured feedback, student tracking, and optional Google Drive syncing.

The page loads classic scripts in [document order](docs/script-locations.md). Feature loading and account recovery run first. The storage and export helpers precede text analysis, student identity, drafts and assessment. The portfolio database and recovery helpers load before main starts the class. Crop and lightbox helpers load before main. Crop binds after the document loads. Charts and ZIP exports load their libraries on demand. ZIP exports require JSZip 3.10.2.

This edition starts with an empty class. It uses a separate browser namespace and stores reports and attachments in IndexedDB. Keep this site’s browser data and use one editor tab at a time. Download a recovery copy before clearing browser data. Sign in to Google to sync the class across devices. The app uses the new `WritingFeedbackTool-v2` folder and leaves earlier classes and Drive folders alone.

**Save on this device** commits the report locally. **Save portfolio & sync Drive** also requests a Drive sync. Check for confirmation before changing devices. If the same paper was edited in two places, use **Review conflicting reports** to keep both copies. A duplicate folder or duplicate portfolio pauses sync until the duplicate is resolved.

There is no per-student report limit. Saving a new paper keeps older reports. Available browser and Drive storage still matter, especially for photos. If a save fails, keep the tab open and download a recovery copy. Removing the limit cannot restore papers already removed by an earlier version.

Short samples produce an ungraded practice sheet. If an AI response contains only marks, retry the feedback step to reuse the corrections and rubric. Review any missing feedback before saving or printing.

The release-version, portfolio-capacity and fresh-drive suites exercise the default storage and sign-in paths. The previous-workspace fixture supplies the old namespace to tests of earlier storage and upgrade contracts. Those tests do not establish current-version Drive behavior.

Dialogs, storage recovery/backup, portfolio exports/archives, and photo cropping each have one source file. The storage script retains settings, configuration, authentication, sync, portfolio persistence and display. Main retains roster, analysis, feedback, notebook printing, image input and page initialization. Public functions and state remain browser globals used by existing handlers. Tests under `tests/` exercise shipped code. See [current script locations](docs/script-locations.md) when following historical audit references, which retain their original source locations.

## Features

- Analyze student writing with AI
- View rubric-based scores and feedback
- Save settings per browser
- Sync class data and portfolios to Google Drive
- No backend server required for the basic setup
- Google Sign-In is preconfigured in the tool

## Requirements

Before using the tool, you will need:

- An OpenAI or OpenRouter API key for full assessments and photos
- A static host such as GitHub Pages

## Setup

### 1. AI access

Open Settings on a trusted private device. Enter one or both keys.

- **OpenAI** uses [GPT-6.1 Terra (low reasoning)](https://developers.openai.com/api/docs/models/gpt-6.1-terra) for writing, transcription and handwriting feedback. Create a [restricted project key](https://platform.openai.com/api-keys) with permission to write Chat Completions. If you have a [monthly API grant](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions), choose a project in the linked organization. Check Billing for your balance. Paid usage can continue after credits run out.
- **OpenRouter** uses [Gemini Flash Latest](https://openrouter.ai/~google/gemini-flash-latest). Enter an [OpenRouter key](https://openrouter.ai/settings/keys) for backup or to use Gemini alone. Leave this field empty to keep requests on OpenAI only.

With both keys, OpenAI goes first. If it rejects the key or returns a billing or rate limit, the app sends that step and the rest of the task to OpenRouter. The next task starts with OpenAI again. A timeout or connection failure can happen after billing, so the app leaves that retry to you.

### 2. Google Sign-In, grading records, and portfolios

Google Sign-In is used for optional Google Drive syncing.

When Google Drive syncing is used, the tool can help save and organize student writing records over time. This makes it easier to review progress, compare earlier and later writing, and keep portfolio evidence in one place.

The tool can save records that include:

- Student name
- Date of the writing analysis
- Original student writing
- Corrected version of the writing
- Overall score
- Rubric category scores
- Strengths and areas for improvement
- Teacher-facing feedback
- Student-friendly feedback
- Writing goals or next steps
- Uploaded handwriting images, when included
- Neatness feedback, when handwriting assessment is enabled

Portfolio records can be used to:

- Track growth across multiple writing samples
- Review a student's progress over time
- Compare rubric scores between assignments
- Keep evidence for parent conferences or report comments
- Support targeted writing instruction
- Print or review individual feedback records
- Maintain writing history without relying only on the current browser

To use Google Drive syncing:

1. Open the Writing Feedback Tool
2. Sign in with Google when prompted
3. Allow the requested permissions
4. Run writing analyses for your students
5. Use the sync options in the tool to save class data and student portfolio records to Google Drive

If you do not sign in with Google, the tool can still be used for writing analysis. However, portfolio syncing and Google Drive backup features will not be available.

## Google Cloud setup notes

This version is intended to work with the included Google Sign-In configuration.

If the tool is hosted somewhere else, the built-in Google Sign-In configuration may not work unless that new deployed URL is also added to the OAuth client's authorized origins and redirect URIs in Google Cloud Console.

## Student records

The app assigns permanent student IDs when a class opens. Rename a student to correct a name. Enrolling the same name after removal starts a new record. See [Student identity and migration](docs/classroom-reliability.md#student-identity-and-migration) for backup and recovery instructions.

## GitHub Pages notes

The [release workflow](GITHUB_UPDATE_GUIDE.md#release-checks-and-publication) publishes tested site files from `main` through the `wft-pages` branch. See [Classroom reliability](docs/classroom-reliability.md) for storage ownership, recovery, testing boundaries and safety checks.

This project uses a browser-only OAuth redirect flow, so no backend server is required for Google Sign-In.

If you deploy to a different GitHub Pages URL, make sure the Google OAuth client has been updated to include:

- The correct Authorized JavaScript origin
- The correct Authorized redirect URI

Both must exactly match the deployed site.

## Settings behavior

The Settings panel includes:

- OpenAI and OpenRouter API keys
- Grammar strictness
- Target word count
- The option to assess script quality

Important:

- Check **Remember OpenAI key on this private device** to keep the key when you close and reopen the browser. Set this once per browser and workspace.
- Google Sign-In is configured in the code
- Uncheck the box to remove the saved copy and keep using the key on the current page. **Clear OpenAI key** removes both copies. OpenRouter has its own checkbox.

## Basic usage

1. Open the tool
2. Add your preferred API key in Settings
3. Set your writing options
4. Enter or upload student writing
5. Run the analysis
6. Review feedback, corrected writing, and scores
7. Optionally sign in with Google and sync portfolios to Google Drive

## Troubleshooting

### Google Sign-In does not work

Check the following:

- The site is being opened from an authorized URL
- The Authorized JavaScript origin matches the deployed site
- The Authorized redirect URI exactly matches the deployed app URL
- The required Google APIs are enabled
- Pop-ups or redirects are not being blocked by the browser
- You are using the updated version of the tool with Google Sign-In configured in the code

### Google Drive sync does not work

Check the following:

- You are signed in with Google
- You allowed the requested Google permissions
- Google Drive API is enabled for the OAuth project
- Your browser is not blocking third-party sign-in or pop-up windows
- The deployed URL is authorized in the Google Cloud OAuth settings

### AI analysis does not work

Check the following:

- The selected provider's key is in the correct field in Settings
- Your account has model access and available credit
- You entered your OpenAI key again after reloading, if needed
- Your browser allows storage for OpenRouter settings

## Security note

This static app calls providers directly. Scripts running on the page and privileged browser extensions can read keys. Use a dedicated, restricted key on a trusted device and revoke it if exposed. OpenAI [recommends a backend](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety) for protecting keys. Never embed a shared credential in the site. By default, OpenAI uses page memory and OpenRouter uses browser session storage. Remembered keys are stored in this browser’s local storage, where scripts running on this site can read them. The app excludes them from synced settings, reports and emergency backups.

## Local regression tests

Run `npm run test:sync` to check student ownership, revisions and backup decisions with synthetic records. On Windows, `npm run test:watch` repeats those checks whenever an app script or the matrix changes. Leave it open while editing and press Ctrl+C to stop it. Both use Node without a browser or account.

When you find a bug, add the smallest failing case first. Check that it fails for the expected reason. For changes involving multiple devices, add a browser case in `tests/student-upgrade.browser.cjs`, register its name in `scripts/upgrade-cases.json` and run `npm run test:upgrade`. The browser checks need the pinned historical commits from the [release workflow](.github/workflows/release.yml).

Install the test dependencies once (Playwright and JSZip; the browser suites drive the installed Microsoft Edge), then run:

```powershell
npm ci --ignore-scripts
node scripts/check-test-runner.cjs
npm test
node scripts/run-tests.cjs --out ./test-results-focused --suite tests/openrouter-failures.browser.cjs
```

Use `npm test` for a local release check. The repository discovers new suites automatically. Keep `scripts/release-suites.json` up to date when adding or renaming suites so that an accidental removal fails the check.

The runner syntax checks the application, tests and scripts, then runs each discovered top-level `tests/*.cjs` suite and the root migration test in a separate process, sequentially. A failed or timed-out suite makes the final exit status nonzero. Logs and `suite-results.json` record the inventory, selection, status and duration; suites with case reports also save their JSON. Focused selections are marked partial. Reports are refreshed each run, and expected missing or empty reports fail. There are no automatic retries. Browser tests intercept external services and use synthetic writing and accounts.

Case-report requirements for repository suites are declared in `scripts/case-report-suites.json`; add a suite there when it starts emitting a report. Source text, including fixture strings and comments, does not determine this contract. Programmatic fixture callers can supply a `reportSuites` array instead.

Reports must contain a nonempty `cases` or `checks` array with an explicit boolean `pass` or `passed` result for every entry, or a positive integer `count`, `total` or `cases` equal to the numeric `passed` count. Empty objects, malformed result rows, incomplete summaries and explicit failure flags fail validation.

Native coverage is optional evidence tooling: `WFT_COVERAGE_PRELOAD` selects an external reviewed collector, and `WFT_SUPPLEMENTAL_MANIFEST` selects a JSON array of external drivers. String paths require reports. For a driver that intentionally emits none, use an explicit entry such as `{ "file": "scripts/check-test-runner.cjs", "reportRequired": false }`; paths resolve from the invoking working directory. Supplied reports are validated even when optional. Existing manifests with reportless string drivers must use this object form. The runner alone does not certify coverage. Source hashes, the scripts loaded by the current index, executable-line denominators and excluded frozen reference contexts must be verified separately. VM snippets do not establish native browser coverage; branch coverage and live service behavior remain unmeasured.
