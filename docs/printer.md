# Upload sliced G-code to a printer

1. Export a 3MF plate or STL from Pliant Sculpt. Slice it in your usual slicer using the intended printer and material profile. Save the resulting text `.gcode` file.
2. Choose **Printer…** from the project menu. Select **OctoPrint** or **Moonraker (Klipper)** and enter the server’s base URL, such as `https://printer.local`. Include a reverse proxy path if applicable. Leave off API routes, query strings and credentials.
3. Enter a printer API key if required. Choose **Connect** for a snapshot of the printer state, filename and percentage when available. **Refresh** checks again.
4. Choose the sliced file, verify the destination and click **Upload G-code**. Each upload adds a random suffix to the filename to avoid collisions. After a successful upload, Pliant Sculpt displays the server’s filename.
5. Check the file in the printer’s own controls and start the job there. Pliant Sculpt sends no selection, queue or start command. Verify any automation on your printer server before uploading.

Pliant Sculpt does not slice models or validate machine commands. Only upload files you trust. For printers that use another workflow, including the standard Bambu Studio workflow, open the exported 3MF or STL in your slicer and use its print controls. For a case and lid, see the [multi-part workflow](../README.md#print-an-enclosure-and-lid-together).

## Connection requirements

- The browser contacts the printer directly. There is no background queue, cloud relay or automatic retry. Editing and file export remain available offline. A printer on the same network can still be reachable without internet access.
- Prefer HTTPS. For local HTTP addresses the panel requires explicit acknowledgement because the key and file travel unencrypted. Some browsers block HTTP requests from HTTPS pages or require [local network access permission](https://developer.chrome.com/blog/local-network-access). Use a trusted HTTPS endpoint if needed. Requests do not follow redirects.
- Where supported, grant only job status and file upload permissions. Pliant Sculpt sends the key in the `X-Api-Key` header, omits cookies, skips the browser cache and clears the key on close or destination change. Keep credentials out of the URL.
- A server on another origin must allow browser requests from your app origin. Use a restricted proxy or configure the server to allow the required origin, methods and header. Check [OctoPrint API configuration](https://docs.octoprint.org/en/main/configuration/config_yaml.html) or [Moonraker authorization and CORS](https://moonraker.readthedocs.io/en/latest/configuration/#authorization). Keep authentication enabled.
- Closing the panel cancels the browser request. If an upload times out or is interrupted, check the server’s file list before trying again. The file may already have arrived.

## Supported endpoints

| Server | Status | Upload |
| --- | --- | --- |
| OctoPrint | [GET /api/job](https://docs.octoprint.org/en/main/api/job.html) | [POST /api/files/local](https://docs.octoprint.org/en/main/api/files.html) |
| Moonraker | [GET /printer/objects/query](https://moonraker.readthedocs.io/en/latest/external_api/printer/) with [Klipper print_stats and virtual_sdcard](https://www.klipper3d.org/Status_Reference.html#print_stats) | [POST /server/files/upload](https://moonraker.readthedocs.io/en/latest/external_api/file_manager/) in the `gcodes` root |

## Verification

Run `npm test -- printer` for API coverage and `node scripts/printer-browser-smoke.mjs` for the isolated Chromium workflow. Both use simulated printer responses and inert files.
