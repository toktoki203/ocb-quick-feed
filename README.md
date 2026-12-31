# OCB Quick Feed V3
Mobile-first editorial bulletin reader. Every PDF is a single story; horizontal swipes navigate its pages and vertical swipes move between stories, with a continuous loop. Artwork stays in its original aspect ratio and never under the control rail. The mobile interface uses dynamic viewport heights and safe-area insets. Desktop arrows and keyboard navigation are supported. Tap a page for high-resolution zoom. The category menu includes search, saved, unread, sync timestamp and refresh. Saved/read are browser-local, not aggregate analytics.

## Drive data
The authorized Google Drive folder is the source of truth. The site keeps an owner-private last-good catalog and immutable optimized image/PDF assets in the hosted R2 bucket, not expiring Drive image links. New or changed files are labeled for editorial review; existing curated summaries are retained when unchanged. Check sales policies and expiry in original documents. A source PDF still requires Drive permission if opening the original link.

The independent GitHub Actions workflow is documented in [sync/README.md](sync/README.md) and configured in `.github/workflows/drive-sync.yml`. It is scheduled for 00:01 Vietnam time, guarded by a repository variable and a read-only Google service account credential stored as an Actions secret. It does not run in ChatGPT. The manual Site writer remains implemented in `scripts/drive_sync.py` and `worker/index.js`; no Microsoft API key is required. GitHub snapshot sync and the private Site deployment are independent. The Site must remain owner-private for the sync writer's platform access boundary to be valid. Do not make this Site public without a separate server authentication design.

## Run and build
- `npm run dev`: local UI preview backed by the checked-in baseline.
- `npm run build`: builds dependency-free Worker JavaScript in `dist/server/index.js`.
- `npm test` and `node scripts/test-worker.mjs`: syntax and worker route/storage tests.
- Python sync dependencies: PyMuPDF, Pillow. The Google Drive connector supplies metadata and downloaded files; do not attempt to use guessed public download URLs.
- Tracked source files, original PDFs, and baseline optimized images are retained. Generated Worker bytes are excluded from Git and rebuilt from source. Initial preview images are embedded for safe first load; remaining assets are initialized in R2 using the seed mode.

## Hosting
The existing ChatGPT Site is owner-private. Deploy the generated Worker with the manifest's R2 binding. Use the Site workflow to save/deploy; keep its identity and audience unchanged. Push source changes separately to `toktoki203/ocb-quick-feed`. GitHub Actions updates the repository snapshot only; it does not deploy the ChatGPT Site. Enable automatic runs only after a verified dry-run and the required Google permissions.
