# BIMcollab Model Tag Matrix

A lightweight, zero-dependency local web UI for managing **BIMcollab Nexus Model Tags** in an Excel-style matrix.

## Features

- **Bearer Token Auto-Detection & Project Picker** — Paste your Bearer token to decode expiry status, auto-detect your Space URL (when present in the JWT), and fetch a searchable list of your accessible projects by name (no manual GUID copy-pasting needed).
- **Interactive Matrix Grid** — Rows = Models, Columns = Model Tags. Click any cell to toggle assignments (`+X` pending assign, strikethrough `X` pending unassign).
- **Rich Filtering** — Filter models by name/ID, assignment status (`Tagged`, `Untagged`, `Modified`, `Pending assigns`, `Pending unassigns`), **Has tag / Missing tag**, and filter visible **tag columns**.
- **Bulk Editing** — `Shift + Click` down a column to toggle a range of models, or use column header checkboxes to toggle all filtered models.
- **Batched API Updates** — Review diffs before pushing `assignedModelIdList` / `unassignedModelIdList` per tag in a single `POST` request.
- **Create New Tags** — Add new model tags directly from the UI.
- **Excel / CSV Matrix Import & Export** — Import an Excel-exported CSV (`Model Name` + `X` columns), preview diffs on the grid, and export the live matrix back to UTF-8 BOM CSV for Excel.
- **Demo Mode** — Preview and test the interface without connecting to a live project.
- **Zero Dependencies** — Runs on Python 3 standard library (`http.server` + `urllib.request`) with a built-in local proxy to avoid browser CORS restrictions.

## Quick Start

1. Start the local server (Python 3 required):
   ```bash
   python server.py
   ```
2. Open **http://127.0.0.1:8765** in your browser.
3. Paste your **Bearer Token** (from DevTools → Network → `Authorization: Bearer <token>`):
   - Your **Space URL** is auto-filled if present in the JWT (otherwise enter `https://your-space.bimcollab.com`).
   - Click **Fetch Projects** (or let it auto-fetch) and pick your project by name.
   - Choose **Shared** or **Private** view and click **Load Models**.
4. Or click **Load Demo** to test the UI immediately with sample data.

## Security & Privacy

- Your Bearer token is kept in browser memory only and is never written to disk or logged by `server.py`.
- The local proxy only forwards `/moma/` and `/bcf/` paths to `https://*.bimcollab.com` origins.
