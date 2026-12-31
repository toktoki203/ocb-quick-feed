# OCB Quick Feed

Mobile-first, buildless HTML/CSS/JavaScript news feed. Source snapshot: 5 PDFs / 6 pages from the user-provided Google Drive folder, imported 2026-12-30.

## Reading

- Swipe vertically to change stories; the loaded selection repeats in a continuous loop.
- Swipe horizontally to change pages within a story.
- Menu filters by category and supports title search.
- Tap the publication to open the zoomable original page.
- Save/read markers are local to the current browser. They are not aggregate analytics.
- Share links identify a story by URL hash. Source links point to verified Google Drive items.
- The bottom navigation keeps menu, quick summary, save, share, and read within reach. Downloads, original source and Zalo card actions are in the summary sheet.
- The page image fits the available viewport in its original aspect ratio. Open the image for an on-demand 1500-pixel-wide preview and up to 3× zoom.

## Content

`dist/stories.json` is the editable content manifest; `dist/assets` holds optimized page images and the supplied PDF originals. Summaries are derived from those PDFs. Current validity has not been reconciled against later bank policy updates. The An Tam Tich Luy source contains unfinished placeholders, which are flagged in its detail view.

This version uses a static snapshot. It does not provide automatic Drive or SharePoint synchronization, server-side read analytics, or an admin CMS. No Microsoft API key or credentials are used.

## Run

Serve `dist/` using any static HTTP server. No package installation or build required.

## Hosting

Site identity and the static deployment directory are tracked in `.openai/hosting.json`. The Site starts owner-private. Version 2: inspected 320 × 568, 390 × 844, 430 × 900, 768 × 900, and 844 × 390 browser frames. Verified page switching, category filtering, vertical loop, save/read controls, summaries, and full-screen image fit/2× zoom. Native iOS/Android touch and safe-area behavior still need physical device checks.
