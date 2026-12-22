# Firefox Bookmark Screenshot Scanner

A local, private visual archive of Firefox bookmarks: a scanner that captures
pages, a gallery that shows them, and optional Firefox add-ons. Everything runs
on your machine; there is no telemetry, no account and no remote service.

## What is in this repository

- `src/` — Node.js scanner, gallery server and storage (`better-sqlite3`,
  Playwright).
- `addon/` — source-only Firefox add-on that applies reviewed bookmark removals
  through the Firefox API.
- `addon-capture/` — Manifest V3 Firefox add-on that captures the active tab and
  uploads it to the local gallery, and optionally registers new bookmarks.
- `portable/` + `scripts/` — optional Windows launcher and portable package build.
- `test/` — Node test-runner suites; `npm test` is not defined, run
  `node --test test/*.test.js`.

Not included on purpose: the bookmark archive (`output/`), screenshots, Firefox
profiles, cookies, the persistent scanner profile, build output (`dist/`) and
Chrome for Testing. `src/chrome-win64/` is ignored by Git; the scanner downloads
nothing, so either place a Chromium/Chrome build there or pass
`--executable-path`.

## Requirements

- Windows (the launcher and service scripts are Windows-specific; the Node code
  is otherwise portable).
- Node.js 20+ and `npm install`.
- Firefox profiles with `places.sqlite` for bookmark and cookie import.
- Chrome/Chromium for capturing pages.

## Quick start

```powershell
npm install
npm start -- profiles
npm start -- list --filter "Bookmarks Menu"
npm start -- scan --folder "Bookmarks Menu/EMAG" --limit 3
npm start -- gallery --out output
```

Open `http://127.0.0.1:8765/` for the gallery. See the sections below for
Cloudflare preparation, manual images, the local ingest API, the capture add-on
and the Windows service setup.

## Privacy

Screenshots, URLs, cookies and profiles stay local. `output/`,
`.scanner-profile/` and `dist/` are excluded from Git; keep them that way. The
optional capture API listens only on loopback and requires a token.

## License

MIT — see `LICENSE`.

## Prepare cookies for a Cloudflare-protected site

Use `--dry-run-url` to open one URL in the installed **Chrome or Edge as a
separate browser process**, using the persistent scanner profile. This is the
same approach as `tools/scrape_solve.py` in Gnomenall; it does not use the
bundled Chrome for Testing or Playwright to open the manual session. Complete
the site's human-verification or consent prompts manually, then close the
browser window. There is no dwell timeout: the program waits for the browser
process to exit so Chrome/Edge can save cookies and site data.
A later `--perma` scan uses that same profile. The URL may be outside your
bookmarks; this mode does not add or remove bookmarks.

```powershell
npm start -- scan --profile default-release --dry-run-url "https://example.com/"
```

With `scanner.exe`, omit `npm start -- scan`:

```powershell
scanner.exe --profile default-release --dry-run-url "https://example.com/"
```

`--challenge-wait` still applies to `--unique-first`, but is ignored by this
single-URL manual-close mode. This is not an automatic
CAPTCHA bypass and cannot guarantee that the site will accept the resulting
session. It intentionally ignores deferred-domain state so you can prepare a
blocked site. Do not use the same permanent profile concurrently in another
scan/check. Unlike normal dry runs, this option **does write browser profile
state**, but not screenshots or archive metadata. The manual mode does not
import Firefox cookies; it uses the browser profile directly. Use the same
package for preparation and subsequent scanning.

`--dry-run-url` cannot be combined with `--folder`, `--url`, `--unique-first`
or `--api-url`. `--perma` is implicit and does not need to be repeated.
Chrome or Edge must be installed. If auto-detection fails, pass its executable
path with `--executable-path`.

## Manual archive images

In the local gallery, open **Добави снимка ръчно** on a bookmark card. Paste a
screenshot with Ctrl+V or select a PNG/JPEG file, review the preview and choose
**Запази в архива**. No Firefox extension is needed. The gallery converts
the image to PNG, with a 16 MiB limit and a maximum of 24 megapixels (8192 pixels
per side). The image becomes a separate **Добавена ръчно** entry in **История**.
The latest automatic status stays unchanged. The newest available manual image
for that URL becomes the card cover and takes precedence over automatic images,
including later scans. Previous images remain in the archive.

This is a same-origin action for direct access via `http://127.0.0.1:<port>/`,
not the scanner ingest API. It needs no ingest token and does not visit the
original site. The service account needs write access to the archive.

## Capture the page from Firefox straight into the gallery

`addon-capture/` is a temporary Firefox add-on that captures the **currently
visible part of the active tab**, finds the matching bookmark for that URL and
uploads the PNG to the local gallery as a manual archive image. Use it when a
site (for example behind Cloudflare) opens correctly in Firefox but a separate
scanner browser is repeatedly challenged. It does not open, reload or modify the
site; it only reads the active tab after you click.

Configure the capture token first, in the **same environment as the gallery
server**, with at least 32 bytes:

```powershell
$env:FFOX_CAPTURE_TOKEN = 'replace-with-a-random-secret-of-32-plus-bytes'
```

If `FFOX_CAPTURE_TOKEN` is unset, the server falls back to `FFOX_INGEST_TOKEN`.
With neither set, the capture endpoint is disabled (`503`). For the NSSM service
use `nssm set FirefoxBookmarkGallery AppEnvironmentExtra FFOX_CAPTURE_TOKEN=...`
and restart it.

1. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**,
   and select `addon-capture/manifest.json`. It disappears after a Firefox restart.
2. Open the add-on's **Настройки** (Options) page once and save the gallery address
   (`http://127.0.0.1:8765`) and the capture token. They are kept in the
   extension's local storage in this Firefox profile; the popup no longer asks
   for them and only has the capture button.
3. Open the page in Firefox, wait until it really shows the content you want,
   then click the add-on button and choose **Заснеми и качи**.
4. The add-on captures the visible area, ignores Cloudflare `__cf_chl*`
   parameters when matching the URL, and posts one PNG to
   `POST /api/manual-capture`. The gallery shows it as **Добавена ръчно** and it
   becomes the card cover; the automatic status stays unchanged.

The endpoint accepts only loopback requests carrying `X-Capture-Token` from a
`moz-extension://` origin (no `http`/`https` page origins). The add-on declares
`<all_urls>` as a host permission because Firefox requires it for
`tabs.captureVisibleTab`, plus `bookmarks`, `tabs` and `storage`; there is no
runtime permission prompt. The token is stored in the extension's local storage
in the Firefox profile, so use a dedicated token.

The capture is the visible viewport only, so scroll to the part you want before
capturing. If the URL is not in the archive yet, the add-on sends the Firefox
bookmark identity (GUID, title and folder path) and the server creates the
record, so you do not have to scan first; a later scan updates that same record
because the Firefox GUID is reused. `404` remains only when the page is not a
Firefox bookmark at all. The gallery applies the same limits as manual uploads:
16 MiB and at most 24 megapixels (8192 px per side). This add-on is source-only
and not yet tested in a real Firefox profile; the tests use mock APIs.

Firefox exposes `bookmarks.onCreated`, and the add-on uses it for registration
only: when you bookmark the page that is open in the active tab, a background
listener creates the archive record with the bookmark's GUID, title and folder
path — **without a screenshot**. The option **Регистрирай нов bookmark
автоматично** in the add-on settings controls this (on by default). Bookmarks
for other pages, synced bookmarks and folders are ignored. Capturing a PNG
remains a manual action through the popup button.

### Signing the add-on at addons.mozilla.org

The add-on now uses the same proven structure as the signed
`qBittorrent Download Folder Switcher` in `..\qbtfolder`: Manifest V3,
`action`, `host_permissions`, an ID ending in `@tonys.local`, and
`strict_min_version` 142. `web-ext lint` reports no errors or warnings, and a
ready upload archive is built as `dist/addon-capture-0.6.0.zip`.

1. Sign in at <https://addons.mozilla.org/developers/> and choose **Submit a New
   Add-on**. Select **On your own** (unlisted) to get a signed XPI without a
   public listing, then upload the ZIP.
2. Mozilla validates and signs it automatically; manual review can still happen
   later. Download the signed `.xpi` from **Manage my add-ons** and install it
   with Firefox's **Install Add-on From File**.
3. A signed self-distributed add-on does not update itself. Bump `version`, sign
   again and reinstall, or add an `update_url`.

The manifest declares `data_collection_permissions.required: ["none"]`, matching
the working qBittorrent add-on: the screenshot, URL and bookmark are handled only
by the user's own machine and the local gallery process; nothing is sent to a
remote server. If a reviewer disagrees, declare `bookmarksInfo`,
`browsingActivity` and `websiteContent` instead — that is the fallback, and it
only changes the install prompt.

When submitting, mention to reviewers that Firefox requires `<all_urls>` for
`tabs.captureVisibleTab`, so it is declared at install time and there is no
runtime permission prompt, and that the capture token is configured by the user
and sent only to the local gallery. There is no remote code and no network
destination other than loopback.

## Experimental local ingest API (development stage)

The server can receive one result via `POST /api/ingest`; this API is **disabled
by default**. Set `FFOX_INGEST_TOKEN` in the server's environment to a random
secret of at least 32 bytes before starting it. The client must send the same
secret in `X-Ingest-Token` and `Content-Type: application/json`; browser-origin
requests are rejected. Do not put the token in URLs or logs, and do not expose
this endpoint through Nginx. Loopback alone does not prevent other local
processes from attempting access; protect the token and service environment.

The JSON body contains an RFC4122 v4 `id`, `bookmark` (`guid`, `url`, optional
`title`, `folderPath`, `position`), `result` (`status`, `scannedAt`, optional
`httpStatus`, `error`, `pageTitle`, `finalUrl`, `browserMode`) and optional
`pngBase64`. A success requires a PNG; requests are capped at 24 MiB and images
at 16 MiB. Only the PNG signature is checked, not a full decode. Files are
created with safe generated names and never overwrite existing images.

The server obtains the archive writer lock, rejects a changed bookmark URL,
flushes the image, atomically commits metadata and returns the receipt only
after commit. Repeating the identical payload and ID returns `duplicate: true`;
reusing an ID with different content is rejected. A failed commit can leave an
unreferenced image, which is retained. The API does not schedule scans or delete
Firefox bookmarks. The source scanner supports queued delivery as described below.
Previously built portable packages and installed services are not updated automatically.

### Scanner delivery queue

Start the gallery with `FFOX_INGEST_TOKEN` configured in its own environment.
Set the same secret in the scanner's environment; keep it private and never
pass it in a URL. For a development test, in separate PowerShell windows:

```powershell
$env:FFOX_INGEST_TOKEN = '<same-random-secret-at-least-32-bytes>'
npm start -- gallery --service --out "C:\path\gallery-output"
```

```powershell
$env:FFOX_INGEST_TOKEN = '<same-random-secret-at-least-32-bytes>'
npm start -- scan --profile default-release --folder EMAG --api-url http://127.0.0.1:8765 --out "C:\path\scanner-data"
```

`--out` on the scanner identifies its **local working directory**, not the
server archive. Results are captured in `.scanner-staging/`, queued as complete
JSON plus base64 images in `.scanner-outbox/`, then sent to the local server.
The server's `--out` selects the gallery archive. The two paths can share a
parent, but the scanner never writes the gallery manifest in API mode.

Queue files are flushed before the local scan checkpoint and removed only after
a validated server receipt. While the scan is active, delivery retries on a
subsequent result after a 30-second cooldown, or immediately on a restart. If
the scan ends while the service is offline, there is no background sender:

```powershell
npm start -- deliver --api-url http://127.0.0.1:8765 --out "C:\path\scanner-data"
```

The same token must be present for delivery. A permanent rejection (wrong token,
changed URL, oversized result) leaves the queue intact and stops delivery in
order. A crash between queue creation and the scanner checkpoint can lead to
revisiting that bookmark, although the same queued ID is idempotent on the server.
16 MiB is the image limit; larger images stop the scan instead of being silently
discarded. Pending queue images and staging archives contain private data.

Domain deferrals are currently kept separately in scanner staging and gallery
manifests; they are not synchronized on resume. A challenge result defers in
both after delivery, but clearing the gallery's deferral does not clear the
scanner's. `--unique-first` cannot be combined with API mode. Use only updated
processes and do not run direct old scanners against the gallery archive.

## Portable gallery and scanner for another Windows computer

Build a fresh package (the destination must not already exist):

```powershell
.\scripts\build-portable.ps1 -Destination "C:\path\gallery-portable"
```

Copy the **entire resulting folder**, not just the executables: it includes the
Node runtime and application dependencies. This launcher targets Windows x64
and requires Windows .NET Framework 4.x. The destination machine needs no
separate Node/npm installation. The build does not include the archive,
Firefox cookies or persistent browser profile. Chrome for Testing is included.

To view an existing archive, copy its `manifest.json`, `screenshots/` and
optionally `checks/` into the package's `output/`; these are private data.
Double-click `gallery.exe`, keep its console open, and open
`http://127.0.0.1:8765/` if the browser did not open automatically. Ctrl+C
stops it. Use `gallery.exe --port 8766` if needed. The included Chrome for
Testing is used for comparisons and scanning. Cookie import is disabled by
default in the gallery launcher; explicit CLI options can override it.

`scanner.exe` defaults to the `scan` command and shares the package's `output/`
with `gallery.exe`. It reads the current Windows user's local Firefox profiles,
not the profiles from the computer where the package was built:

```powershell
.\scanner.exe profiles
.\scanner.exe list --profile default-release --filter EMAG
.\scanner.exe --profile default-release --folder EMAG --limit 3 --perma
```

Use `--out` to choose another archive. Use the actual profile name shown by
`profiles` on the destination machine. The scanner imports cookies by default;
`--cookies-from-browser none` disables this. Persistent Chrome data from `--perma`
is stored separately in `app/.scanner-profile` and must not be shared inadvertently.

To install **gallery.exe** as a service on the destination machine, install NSSM
there and run the included `Install-Service.ps1` from Administrator PowerShell.
The default archive is the package's `output/`. To keep an existing archive,
pass `-Archive "D:\path\to\archive"`. If `FirefoxBookmarkGallery` already exists,
add `-Update`; this points it at the current package and archive and preserves
its environment settings. Review the printed paths, then start the service.
NSSM is the service wrapper: gallery.exe is not itself an SCM-native executable.
Keep the entire package in place. Test start/stop and account permissions on the target.

## Windows service using NSSM

The repository can run as a Windows service using NSSM (a service wrapper for
Node), without a separate packaged `gallery.exe`. Node, `node_modules`, the
project and its archive remain required on disk. No service is installed
automatically by the application.

In an **Administrator PowerShell**, from the project directory:

```powershell
.\scripts\service-config.ps1
```

The script checks that Node, NSSM, the archive and service name are available,
prints the exact Application settings and opens NSSM's installation dialog.
Enter the printed Node path, startup directory and arguments. On the **Log on**
tab choose an account with permission to read the project and read/write the
archive; for comparison jobs it also needs access to the browser/profile it uses.
Configure stdout/stderr log files in **I/O** if desired, outside the public
archive. Review settings and click **Install service**. The script does not
replace an existing service or request passwords on the command line.

Then start it from an administrator terminal:

```powershell
Start-Service FirefoxBookmarkGallery
Get-Service FirefoxBookmarkGallery
Stop-Service FirefoxBookmarkGallery
```

Open `http://127.0.0.1:8765/` manually. `--service` does not open a browser and
binds only to loopback; it defaults to no Firefox cookie import. For cookies or
`--perma`, explicitly configure arguments and an account with the correct user
profile; test access and profile locking first. Headed interaction is not suitable
for a Windows service. The application uses the project-root persistent profile.

If an old gallery already occupies the port, stop it or choose a different port
with `.\scripts\service-config.ps1 -Port 8766`. Service start/stop and behavior
under the selected Windows account still require verification on the actual host.
NSSM's configuration and service recovery policy are administrator-controlled.
An Nginx proxy needs additional explicit trusted-origin support for modifying
actions; direct loopback access works, but proxy write actions are not configured.

## Deferred domains after human verification

If a Cloudflare/human-verification challenge remains after `--challenge-wait`,
the scanner records the original hostname as deferred in `manifest.json`, stops
retrying that bookmark (including headed fallback), and skips remaining URLs for
that domain. Other domains continue. Existing bookmark results and images for
skipped URLs are not changed; the triggering attempt remains in history. This
also prevents deletion of the challenged bookmark even when HTTP status is 403.

Deferrals persist across restarts and apply even with `--force`, to `--unique-first`
preparation and to gallery comparisons. Comparison jobs that encounter a challenge
also record the deferral in the main manifest. The comparison and scan share the
same manifest writer lock; run one at a time to avoid lock errors or already-running
requests. A challenge in a preparation page is not automatically detected yet.

```powershell
npm start -- deferred
npm start -- resume-domain example.com
# With another archive directory, add --out DIR to both commands.
```

Review and resolve the site's verification manually before resuming. Resuming
only clears the local deferral; it does not automatically open the website.
Matching is hostname-based (`www` is grouped; Facebook subdomains are grouped),
not a general registrable-domain grouping. Challenge detection is heuristic:
some non-Cloudflare verification pages also qualify, and others may be missed.
A plain 403 without recognized challenge does not automatically defer a domain.

## Review candidates for removal

The scanner never deletes Firefox bookmarks. The old `--delete-removed` flag is
disabled and stops with an error. After a new scan, a final HTTP 403, a clear
standalone 403 error message, or a matching `Обява/Обявата … е била изтрита`
message (up to two intervening words) creates a proposal in the local archive.
Cloudflare/human challenges, 404, timeouts and network errors are not proposals.
403 means access denied, not necessarily a missing page.

Open **Предложения за премахване** in the gallery to approve a candidate for
future removal or reject it. Neither action changes Firefox; applying approved
decisions requires the separate Firefox add-on below. A new scan invalidates an
older decision and creates a fresh pending candidate if it still qualifies.
Only new batch results create proposals; old results are not automatically
backfilled, and gallery comparison checks remain separate.

### Firefox add-on: apply approved removals

The source-only extension is in `addon/`. To try it temporarily in Firefox:

1. Back up your Firefox bookmarks first using **Bookmarks → Manage bookmarks →
   Import and Backup → Backup**. Firefox Sync may propagate any removals.
2. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**,
   and select `addon/manifest.json`. Temporary add-ons disappear after a Firefox
   restart. This is not a signed distributable extension.
3. In the gallery's removal proposals, approve the entries you want, then select
   **Изнеси одобрените за Firefox add-on**. The downloaded JSON contains private
   bookmark URLs; keep it locally and delete it yourself when no longer needed.
4. In the **same Firefox profile**, open the extension, select that file, review
   the entries and individually tick the bookmarks. Nothing is preselected.
5. Click **Премахни избраните…** and confirm. The add-on uses Firefox's
   `bookmarks.remove`, checking both GUID and exact URL immediately before each
   deletion; missing, changed, protected or folder entries are skipped. Archive
   screenshots are not deleted.

The add-on has only the `bookmarks` permission, no host/network permission, and
does not access SQLite. An exported file is a point-in-time list: if a decision
is later revoked in the gallery, an older downloaded file does not update.
Export a fresh file and review it immediately before use. The add-on currently
does not report removals back to the gallery: it displays a result summary, and
gallery statuses/old export files do not automatically change. Reloading the
list in the add-on will show already-removed items as missing. Unit tests use
mock Firefox APIs; test on disposable bookmarks before using on important data.

## Interrupted scans and reliable storage

### Check and capture history (storage foundation)

Each completed bookmark check is appended to its `checkHistory` in the same
atomic manifest commit as the latest result. It records timestamp, URL, status,
HTTP status, successful or diagnostic screenshot path, and attempt details.
Images use unique filenames; a failed check never deletes an older capture.
Existing manifests stay compatible and are migrated lazily when a bookmark is
next checked: only the existing current result and `lastSuccessful` can be
imported. Previously overwritten records cannot be reconstructed automatically.
Unvisited entries are not changed. A malformed history stops the scan.

Batch checks are stored in `output/manifest.json`; on-demand comparisons have
their own independent history in `output/checks/<bookmark-id>/manifest.json`.
The gallery's **История** button displays both histories together, sorted by
date. Select two checks to compare their archived or diagnostic images; missing
images remain labelled as missing. From the right-hand selection, a successful
comparison created with history enabled can be saved as an archival version.
The image is copied under a fresh filename and added to the main history using
the existing writer lock and atomic manifest save. The current gallery cover and
latest status are not changed. Saving the same comparison twice is idempotent.
Older comparison entries without a persistent history ID can be viewed, but
cannot be promoted; perform a new comparison to save a version.

Results are committed after each bookmark. `manifest.json` is written through a
same-directory temporary file, flushed, and renamed over the previous version.
On Windows, a rename returning EPERM, EACCES or EBUSY is retried with bounded
delays (up to 4.5 seconds total). Other errors fail immediately. If the rename
still fails, the previous file is not deleted and the flushed `.tmp` file is
retained for manual inspection; it is never loaded automatically. Persistent
permission errors will not be fixed merely by retrying.
The previous valid JSON is retained in `manifest.json.bak`. A malformed manifest
stops the scan; it is never silently treated as an empty catalog. A missing
manifest alongside existing images/backup also requires recovery first.

One writer may use a results directory at a time (`.scan.lock`). Ctrl+C/Ctrl+Break
behavior varies by terminal; **Ctrl+C** requests a graceful stop: cancel the
current page, commit an interrupted result, close browsers, and release the lock.
Do not immediately close/kill the terminal while that cleanup is in progress.
The gallery also stops queued comparisons when its server is stopped.

After the Internet connection is lost, explicit network/DNS failures stop the
scan immediately without trying headed fallback or touching remaining bookmarks.
Three consecutive navigation failures without an HTTP response also stop the
run conservatively. This is not proof that the entire Internet connection is
down: a DNS failure can be specific to a site. HTTP 403/404 remain page results,
not connectivity failures. Unique-first preparation also stops on explicit
network/DNS failure. No third-party connectivity probe is used.

When connectivity is restored, restart the same scan **without `--force`**:

```powershell
npm start -- scan --profile default-release --folder EMAG --perma
```

Successful existing entries are skipped; interrupted/failed/unprocessed entries
are attempted. `manifest.run` records running/completed/interrupted/network state
and the bookmark pending at the last checkpoint. After a power loss, the last
in-flight capture may need to be repeated; already committed metadata is retained.

A hard crash can leave `.scan.lock`. After verifying the old scanner has exited:

```powershell
npm start -- recover-lock
# For a different results directory: add --out DIR
```

This checks the recorded PID and refuses to unlock a running process; a stale
lock is renamed, not destroyed. Invalid locks require manual inspection. A
corrupt manifest is not automatically restored: preserve it and inspect the
backup/recovery copies before restoring metadata. Unfinished `.tmp` files are
not used as catalogs.

New captures use immutable `URL-hash.UUID.png` filenames, while old hash-only
images still work. Screenshots are flushed before committing their references.
Failed checks keep `lastSuccessful` metadata for the same URL, and the gallery
shows that saved image alongside the latest check status. Old image files are
not deleted automatically. This preserves images but is not yet a full version
history UI. Checks use the same storage protections in their separate folders.

Metadata can be copied without altering originals:

```powershell
node scripts/backup-metadata.js
```

This saves the manifest, backup, static gallery and image-name inventory under
`output/recovery/`; it does not copy all image bytes. Atomic writes and file flushes
reduce interruption risk but are not a replacement for a separate device backup.

Node.js CLI for reading bookmark folders from a local Firefox profile and capturing screenshots with Playwright. Scanning reads Firefox data without modifying it.

## Setup

```powershell
npm install
npx playwright install chromium
```

### Manually downloaded Chrome for Testing (Windows)

If the Playwright download times out, extract the full `chrome-win64.zip`
archive into `src`, keeping its directory structure. The scanner automatically
uses `src/chrome-win64/chrome.exe` when present; no Playwright browser download
is needed. Keep the accompanying DLLs and resources alongside the executable.
The local browser is detected relative to the source files, independent of the
working directory. Prefer the Chrome for Testing version requested by Playwright.

Alternatively, use `--executable-path "C:\\path\\to\\chrome.exe"` to select an
executable explicitly. With neither a local browser nor an explicit path, the
scanner uses the standard Playwright-managed Chromium installation.

## Commands

A single URL does not require a folder:

```powershell
npm start -- scan --profile default-release --url "https://example.com/page" --perma
```

Without `--folder`, the URL is matched across all folders of the selected Firefox
profile, preserving existing bookmark GUIDs, titles, folder paths and positions.
An unmatched URL is stored under `Direct URLs` with a stable synthetic ID, without
creating a Firefox bookmark. With `--folder`, matching remains restricted to that
folder/subfolders. Only HTTP(S) URLs are accepted. `--force` is still required to
recapture an already successful entry. Without any Firefox profile, standalone
URLs can be used with `--cookies-from-browser none`.

```powershell
npm start -- profiles
npm start -- list
npm start -- list --filter EMAG
npm start -- scan --profile default-release --folder "toolbar/EMAG" --limit 3
```

## Local visual gallery

```powershell
npm start -- gallery
# Or use a different existing results directory:
npm start -- gallery --out my-results
```

### Compare an archived page with its current state

Start with the Firefox profile whose cookies you want to use for requested checks:

```powershell
npm start -- gallery --profile default-release
```

Each card has **„Сравни със сега“**. On first use it queues a single headless
capture of that bookmark and displays archive/current images side by side.
The current capture is viewport-only (1440×1000), with cookie import, cookie
banner handling, visual readiness and challenge detection from the scanner.
Only explicitly selected bookmarks are visited. Requests are serialized and
duplicate pending requests for the same bookmark share one job; the per-domain
pause is shared across this server's comparison jobs (not other scanner processes).

After completion, reopening shows the last stored result. **„Провери отново“**
requests a new capture. The panel shows progress, date, HTTP status and errors.
403/challenge is distinguished from 404. No automatic headed fallback or popup
is used: a blocked result tells you that a visible browser check may be needed.
Closing the panel does not cancel an already requested job.

Comparison data is isolated in `output/checks/<bookmark-id>/`, with its own
manifest and screenshots. The original `output/manifest.json` and archived
images are never written by comparison jobs. Each bookmark retains its latest
comparison record, not a full version history. New results update the current
comparison metadata; images have unique names and older images remain on disk.
Saving a comparison as a permanent archive version is not implemented yet.

`--cookies-from-browser none` disables cookie import for checks;
`--executable-path` selects the capture browser. Without `--profile`, normal
Firefox default-profile discovery is used. GET polling only reads local results;
the POST capture endpoint accepts known bookmark IDs and same-origin gallery
requests, not arbitrary URLs supplied by web pages.

The command starts a local server at `http://127.0.0.1:8765/` and automatically
opens your default browser. Keep the terminal running; Ctrl+C stops the server.
Use `--port 8766` if the port is occupied, or `--port 0` for an available port.
The server listens only on loopback and serves the gallery, its local data API,
and screenshot files. No external libraries/CDNs or automatic site visits.

The gallery checks local data every five seconds and updates when the manifest
changes, keeping search and filter selections. You can run the scanner in another
terminal. During a temporary read error it retains the last loaded data and retries.
Old generated `gallery.html` files remain static snapshots; use the server URL
for live updates. No regeneration command is needed.

The desktop layout has three columns. Preview frames use a 1440:1000 ratio;
images are fitted by width, kept proportional, aligned to the top, and cropped
visually at the bottom. Originals remain unchanged. Click an image for the full
local capture; only the separate site link visits the original URL.

Includes text search, folder selection, grouping by folder or hostname, and
saved/problem filters. Diagnostic images are labelled separately. Folder mode
uses recorded bookmark positions within each folder; complete Firefox folder
ordering is not yet stored in the manifest. This is a view of existing results,
not a versioned archive or a live preview. Missing image files get placeholders.

Folder paths depend on the bookmark's actual parent folder. Use `list --filter EMAG` to find its exact path. `scan` includes nested folders. Screenshots go into `output/screenshots/`; `output/manifest.json` stores titles, URLs, folder paths, positions, status, screenshot paths, timestamps, and errors. Successful entries with existing screenshots are skipped on subsequent scans. Failed and challenge entries are retried.

The scanner processes one page at a time by default, uses a 30-second navigation timeout and 1.5-second delay, and marks likely Cloudflare/human-verification pages as `challenge` instead of treating them as successful captures. Use `--timeout`, `--delay`, and `--limit` to adjust a run.

There is also a **mandatory minimum two-second pause per hostname** (www and
non-www are grouped) after a completed visit before the next scanner-initiated
navigation to that host. It covers failures, navigation retries, and the
headless-to-headed fallback. `--delay 0` cannot disable this minimum; a larger
`--delay` increases it. Subresources and page-initiated redirects are browser
traffic, not separate scanner attempts. This does not guarantee that a site
will not apply its own rate limits.

After each 30 scanner-initiated navigations to a site, the next navigation waits
until at least five seconds have elapsed since the previous visit completed.
This replaces the ordinary two-second minimum for that interval (not an extra
five seconds on top); a longer configured delay takes precedence. Retries and
headed fallback count as navigations. Facebook subdomains such as `www`, `m`
and `mbasic` share one counter. Other sites use the hostname grouping above.
Counters are in memory for the current scan or gallery server session; no
requests are made solely to count or test the pause.

## Visual readiness

Captures now include at least five seconds of readiness observation, continuously
checking for delayed cookie banners, even if the initial content is already
stable. After dismissing a banner, content must stabilize again before capture.
This applies to batch scans and on-demand comparisons. Extremely late widgets
can still require site-specific handling; keep `--ready-wait` above this minimum.

During readiness polling, the scanner also looks for visible cookie-consent
containers/dialogs with cookie-related text and an explicit accept button
(Bulgarian/English and selected German/French labels). It attempts one acceptance
click per page visit, including accessible iframe banners, then waits for the
recognized container to disappear and content to stabilize. Hidden banners and
unrelated "Accept all" controls are ignored. A recognized banner that remains
visible blocks readiness instead of being treated as a clean capture.

`cookieConsent` in the manifest records `not_found`, `clicked`, `dismissed`, or
`failed`, plus the attempt count. Acceptance is stored only as the site normally
stores it in the current temporary browser session, not in your Firefox profile.
Imported Firefox cookies do not include localStorage or isolated cookies, so
consent banners can still appear. Detection is heuristic: custom labels, closed
shadow DOM, very late banners and unusual widgets may need additional rules.

Cookiebot also has explicit handling for its allow-all controls inside
`#CybotCookiebotDialog`, including localized anchor-style controls and the older
accept control. `cookieConsent.provider` identifies `cookiebot` or `generic`.
Its separate allow-selection/preferences controls are not used by this handler.

The `commonPrivacy__bar` banner used on CDRmarket is also recognized, including
the Bulgarian “Да, съгласен съм” label. Its remaining GDPR/settings tab does not
block readiness after the banner disappears (`provider: commonprivacy`).

Before capturing a successful page, the scanner checks visible loading indicators,
large pending images in the viewport, and basic content/layout stability (1.5s).
It waits up to 30 seconds (`--ready-wait MS`). Hidden loaders and small peripheral
widgets are ignored where possible. Persistent loading produces `loading_timeout`
and a diagnostic image, triggering the normal headed fallback. These checks are
heuristics, not a guarantee for every site or off-screen lazy-loaded image.
Use `--force` to recapture older screenshots already marked successful.

## Firefox cookies

### Persistent scanner profile (`--perma`)

For a preparation pass visiting just the first bookmarked URL from each site:

```powershell
npm start -- scan --profile default-release --folder EMAG --unique-first --challenge-wait 30000
```

`--unique-first` lists and opens one representative URL per site from the selected
folder/subfolders. It automatically uses headed mode and the permanent profile,
including the usual one-time Firefox cookie import. Each page remains open for
`--challenge-wait` milliseconds after navigation (default 20 seconds), so you can
accept banners or log in manually. It advances automatically: no terminal input.
There are no automatic consent clicks, screenshots, or archive writes in this
preparation pass. Existing successful screenshots do not cause sites to be skipped.
`--limit` limits the number of unique sites. www/non-www and Facebook subdomains
are grouped as for domain pauses. After preparation, run a normal scan with
`--perma` to use the saved state. The remaining URLs are not scanned automatically.

```powershell
npm start -- scan --profile default-release --folder EMAG --perma
npm start -- gallery --profile default-release --perma
```

`--perma` stores Chrome's cookies, localStorage and other site data in
`.scanner-profile/` at the project root. It is separate from Firefox, excluded
from git, and must also be excluded from distribution ZIPs. Cookies can still
expire or be revoked by the site; session-only cookies are not guaranteed to
survive a restart.

Firefox cookies are imported once into this profile, on the first run with
cookie import enabled. Later runs keep the scanner's own consent/login state
instead of overwriting it. Switching `--profile` does not reimport cookies into
an already initialized permanent profile. `--cookies-from-browser none` skips
import; it does not erase cookies already present in the permanent profile.

For a batch headed fallback, Chrome is closed and the same profile reopened
visibly; the rest of that run stays headed. No competing headless/headed contexts
use the permanent directory simultaneously. Gallery comparisons remain headless,
but reuse its saved data across individual checks and server restarts.

Use the permanent profile in only one active scan/check at a time. A gallery
showing local cards does not occupy it until a comparison starts. Close other
`--perma` jobs if Chrome reports a profile lock. To start fresh, close all such
processes and rename `.scanner-profile/`; the next run creates a new profile.
Without `--perma`, the existing temporary-context behavior remains in effect.

Scanning now imports cookies from the selected Firefox profile by default, before
opening any pages. No cookie export is needed. `cookies.sqlite` is read through a
read-only SQLite connection, including committed WAL data. Cookies remain in the
temporary browser context; values are not logged or written to the manifest, and
browser changes are not written back to Firefox.

```powershell
# Recapture the first three bookmarks using Firefox cookies
npm start -- scan --profile default-release --folder EMAG --limit 3 --force

# Explicit selection (same as the default)
npm start -- scan --profile default-release --folder EMAG --cookies-from-browser firefox

# Scan without importing cookies
npm start -- scan --profile default-release --folder EMAG --cookies-from-browser none
```

`--force` creates new captures for previously successful entries without overwriting their old image files. Entries made
before cookie support, or with a different cookie source, are also recaptured.
Cookie expiry accepts Firefox seconds and milliseconds formats. Domain, path,
Secure, HttpOnly and SameSite are transferred; insecure unspecified cookies use
Chromium's Lax behavior. Expired cookies and isolated container/partitioned
cookies are skipped and counted. Import errors stop scanning if the database
cannot be read or all eligible cookies are rejected.

Only cookies saved in the database are imported; memory-only sessions and other
site storage are not transferred. Some sites may still request login or a
verification challenge. If the database is locked, close Firefox and retry.

Cookie integration test (requires an available browser):

```powershell
node --test test/cookies.test.js
```

## Sites returning 403 in headless mode

**Automatic fallback is enabled by default.** Each bookmark is tried headless
first. If it fails (HTTP error, challenge, navigation/capture error or timeout),
the scanner tries it in a visible browser during the same run. There is at most
one headed fallback per bookmark; the existing bounded navigation retries still
apply within each mode. Successful headless captures do not open a window.

Before deciding that a challenge or HTTP 403/429/503 has failed, the scanner
waits up to 20 seconds for the page to clear or navigate automatically. It uses
the latest main-document HTTP response after navigation, not the initial error.
Normal pages do not incur this extra wait. Configure with `--challenge-wait MS`
(e.g. `--challenge-wait 30000`, or `0` to disable). The wait applies in both
headless and headed mode and does not repeatedly reload the page.

In headed mode only, during a recognized challenge or HTTP 403, the scanner
tries **one click** on a visible, enabled, unchecked human-verification checkbox.
It looks for a checkbox labelled as human verification on the page, or a checkbox
inside an HTTPS `challenges.cloudflare.com` frame. No guessed screen coordinates
or repeated clicking is used. Closed shadow DOM and inaccessible widgets may not
be actionable. A click does not mean the check passed: the scanner continues
waiting and uses the resulting page/status. `humanCheckClick` records
`not_attempted`, `clicked`, or `failed`. You can interact manually in the visible
window during `--challenge-wait`; increase that timeout if needed.

The visible browser starts lazily and is reused for subsequent fallback attempts.
On creation it inherits the headless context's cookies and local storage in memory,
including imported Firefox cookies. Its own session then persists during the run.
Both browsers close at the end. `attemptHistory` preserves each mode's result and
separate diagnostic image; `attempts` counts total navigation attempts. `--headed`
starts visible immediately and does not launch an additional fallback browser.

```powershell
npm start -- scan --profile default-release --folder EMAG
```

Use `--headed` to scan in a visible Chrome window. Some sites reject headless
browsers even with imported cookies. This mode succeeded for the tested Pavirani
product page, which returned 403 in headless mode; other sites may behave differently.

```powershell
npm start -- scan --profile default-release --folder EMAG --headed

# Retest only an exact URL already present in the selected folder
npm start -- scan --profile default-release --folder EMAG --headed --force --url "https://pavirani.com/product/obratna-osmoza-bez-rezervoar-ro-digital-600g"
```

Successful entries are skipped unless `--force` is supplied; failed entries are
retried. HTTP error and challenge pages now get a separate `.diagnostic.png`
image, referenced by `diagnosticScreenshot` in the manifest. They retain their
error status. The manifest also records `httpStatus`, `finalUrl`, `pageTitle`
and `browserMode` for completed navigations. A mere mention of Cloudflare in page
text no longer automatically marks a page as a challenge.

Transient navigation failures (`ERR_HTTP_RESPONSE_CODE_FAILURE`, connection
reset/closed, navigation timeout) are retried once after a five-second pause.
Explicit HTTP error responses are not automatically retried. Failed navigations
record the observed HTTP status when available (otherwise null), attempt count,
and a diagnostic screenshot when the browser can capture one. A browser error
page screenshot is diagnostic only and never considered a successful capture.
