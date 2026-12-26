# Current browser script locations

## Fresh release startup

The browser loads these classic scripts in document order. The Google sign-in client is deferred and independent. Chart.js 4.4.4 and JSZip 3.10.2 load on demand. The ZIP loader checks the runtime version, including when another script has already defined the global.

1. `js/app/feature-libraries.js`
2. `google-drive-migration.js`
3. `js/app/dialogs.js`
4. `js/app/storage-recovery.js`
5. `js/app/portfolio-store.js`
6. `js/app/10-neatness.js`
7. `js/app/00-storage-sync-patches.js`
8. `js/app/portfolio-export.js`
9. `js/app/20-text-metrics.js`
10. `js/app/21-diff-engine.js`
11. `js/app/22-openrouter-client.js`
12. `js/app/23-feedback-wording.js`
13. `js/app/24-feedback-parsing.js`
14. `js/app/25-writing-titles.js`
15. `js/app/student-identity.js`
16. `js/app/writing-drafts.js`
17. `js/app/assessment.js`
18. `js/app/portfolio-workspace.js`
19. `js/app/portfolio-peer.js`
20. `js/app/portfolio-conversion.js`
21. `js/app/photo-crop.js`
22. `js/app/99-lightbox.js`
23. `js/app/10-main-app.js`

The early storage script selects the account and sign-out generation. The sync script defines storage defaults once, then runs initialization after defining its helpers. The student identity and draft helpers load before assessment and the portfolio workspace. Main starts an ordinary class immediately. A receipt or expected generation makes main wait for a verified database reopen. Failure pauses editing. Crop defers binding until DOMContentLoaded. Lightbox follows its markup. Main runs last so a failed script cannot start class initialization.

| Setting in `00-storage-sync-patches.js` | Default |
|---|---|
| Schema | 1 |
| Proactive stripping, image compression, portfolio index, storage health | On |
| Split student file helpers | On. Ordinary Drive sync still uses `wft-portfolio.json`. |
| Lazy portfolio loading, async portfolio adapter, optional IndexedDB cache, optional student ID map | Off |

Permanent student IDs are handled separately in `student-identity.js`. The optional cache flag does not control the authoritative report database. Its editor lock, transactions, recovery journal and receipts belong to the portfolio scripts. Publishing alone does not convert a class. A fresh profile starts on the ordinary path until activation is approved. Converted classes keep their local save control and block live Drive publishing. The verified peer is exercised with simulated files only.

Each local script URL has a revision derived from its exact LF bytes and a matching SHA-256 integrity attribute. Refresh both when editing a script. A failed integrity check stops normal startup. The release test exercises a real HTTP cache and an intentionally mismatched script. `node scripts/publish-pages.cjs --preview` builds the local site tree from the committed files without publishing.

## Historical source moves

Stage 3 follows accepted source `4fc43d8e4df08feb6d63de579adc1ea6ba5085dc` (13 October 2026, Asia/Bangkok). These are classic scripts sharing the existing globals. This table maps source moves; it does not replace historical audit outcomes or claim moved complexity warnings are resolved.

| Original source block | Current owner | Contracts retained |
| --- | --- | --- |
| `00-storage-sync-patches.js`, APP CONFIRMATION DIALOG, `ensureWftConfirmStyles` through `wftTextInput` | `js/app/dialogs.js` | Promise results, focus, keyboard cancellation and IME handling |
| `00-storage-sync-patches.js`, PATCH 0, metadata through `saveWftPreMigrationBackupToDrive` | `js/app/storage-recovery.js` | Required reads/validation, rollback recovery, safe mode, Lamport/device metadata and emergency backups |
| `00-storage-sync-patches.js`, Neatness scoring, `assessNeatnessFromImage` through `parseNeatnessAssessmentResponse` | `js/app/10-neatness.js` | Handwriting quality scoring from image OCR/analysis; global names unchanged |
| `10-main-app.js`, Version 2 archive/export helpers, `setWftArchiveStatus` through `exportSelectedStudentPortfolio` | `js/app/portfolio-export.js` | Export formats/sanitization, photo manifests, archive ownership and acknowledgement before class clearing |
| `10-main-app.js`, `isCurrentCropSession` through crop DOMContentLoaded wiring | `js/app/photo-crop.js` | Delayed callback identity, photo revisions, apply/reset/close, focus and mouse/touch wiring |
| `10-main-app.js`, Text metrics cluster, `countWords` through `computeOverallScore` | `js/app/20-text-metrics.js` | Word count, sentence variety, grammar density band, overall score; global names unchanged |
| `10-main-app.js`, Diff/correction engine, `renderMarkdownBold` through `renderCorrected` | `js/app/21-diff-engine.js` | Tokenization, LCS diff, markdown helpers, corrected-writing render; global names unchanged |
| `10-main-app.js`, OpenRouter client, `sleepMs` through `callOpenRouterImage` | `js/app/22-openrouter-client.js` | Model fallback chain, retry/timeout, response parsing, text/image request wrappers; global names unchanged |
| `10-main-app.js`, Feedback wording/polish, `softenOverclaim` through `softFallback` | `js/app/23-feedback-wording.js` | Convention detection, grammar/flow phrasing, notice tables, diff-driven grammar analysis; global names unchanged |
| `10-main-app.js`, Feedback parsing/reconciliation, `parseStep1` through `applyOrganizationFallback` | `js/app/24-feedback-parsing.js` | Three-step OpenRouter response parsing, word-count and flow adjustments; global names unchanged |
| `10-main-app.js`, Writing titles, `normalizeSuggestedTitle` through `getWritingTitle` | `js/app/25-writing-titles.js` | Title normalization, title-casing, standalone-title detection and extraction; global names unchanged |

The four crop-state declarations and assignments remain at the original main-tail execution point. Main startup can read its hoisted state before crop functions load; interactive crop callbacks execute after the next blocking script loads. Recovery definitions load before storage PATCH 14 performs its original metadata update. Export declarations load before main; they use main collaborators only when invoked. `escapeHtml`, configuration/flags and the coupled auth/sync engine retain their existing homes.

`openSettingsDrawer` now directly refreshes storage health after opening both drawer elements. Its former `_origOpenSettingsDrawer` wrapper was removed. The captured `updateMeter` and broadcast `syncWftNow` wrappers remain because listener identity and closure lifetime affect their behavior.

Historical `docs/repowise-audit` rows, original IDs, public IDs, scanner histories, classifications, source locations and publication records are unchanged. For example, `buildStudentPortfolioHtml` public finding `finding_d808623185241f9634e9` now follows the same function into `portfolio-export.js`; its existing shape/performance disposition remains historical. Stage 1 renderer and Stage 2 analysis mappings remain separate. New scanner observations must be mapped by unchanged function/source identity, not treated as resolutions because an old path disappeared.
