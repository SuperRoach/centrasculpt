# Quest handoff

Use **Pliant Sculpt → Quest handoff** to move an editable `.form` copy from a desktop to Quest Browser, or to bring a sculpt back to the desktop. The project keeps its layers, CAD settings and embedded references. Save locations, browser history, recovery records and filesystem permissions stay on their original device.

## Start the pairing service

The two devices need the same running Pliant Sculpt server and a direct network path between them. Use a trusted private Wi-Fi network without guest isolation. Keep both browsers in their normal windows during transfer and enter immersive VR after opening the copy.

**Built PWA over HTTPS**. Set up a certificate trusted by both devices using the [Quest network guide](QUEST_WEBXR.md#wireless-lan-https-requires-trust-on-the-quest), then run the following from the repository root.

```sh
npm run build
CENTRA_HANDOFF=1 CENTRA_HANDOFF_TLS=1 npm run preview
```

Open the HTTPS address printed by Vite on both devices. Use the hostname covered by the certificate. For a development session with the same certificate, run `CENTRA_HANDOFF=1 npm run dev:https`. The preview supports installation and offline editing. The development server does not register an offline worker.

**USB localhost alternative**. Follow the [USB setup](QUEST_WEBXR.md#reliable-quest-development-route-usb-localhost), starting the development server with `CENTRA_HANDOFF=1 npm run dev`. Use `adb reverse tcp:5173 tcp:5173` and open `http://localhost:5173/` on each device. USB forwards the editor and pairing requests. WebRTC still needs direct peer connectivity, generally over Wi-Fi.

Only enable pairing on a trusted network. Stop the server when finished. Ordinary Pliant Sculpt startup leaves this feature disabled. Static hosts, including GitHub Pages, cannot serve these pairing requests on their own. Offline editing remains available in an installed app. Use **Save As** and open the resulting `.form` manually if the service or a direct peer connection is unavailable.

## Transfer a copy

1. On both devices, open **Quest handoff**. On the device holding the project, select **Create a code to send this project**.
2. Enter the eight digits on the receiving device and select **Pair** within two minutes. Each code accepts a single receiver.
3. Compare both six-character groups on the two screens. They show the beginning of each device’s WebRTC certificate fingerprint in the same order. If either group differs or you did not start the pairing, cancel. When both match, choose **Send copy** on the sender and **Accept copy** on the receiver.
4. Wait for delivery. On the receiving device choose **Open copy** to validate the native file, or **Close** to discard it. Pliant Sculpt asks before replacing unsaved changes. Use **Save As** to choose where the new copy goes.
5. To send changes back, exit VR and repeat with the roles reversed. The copies remain independent. Edits made on both devices are not merged.

## Data and limits

The local server exchanges connection descriptions and short-lived pairing credentials. These can include network addresses. Pairing records stay in memory and are removed when the answer is collected, on cancellation or after two minutes. The server allows 16 simultaneous pairings and up to 60 create/join attempts per minute.

After both approvals, the browser sends project data over a [WebRTC data channel](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels). Pliant Sculpt configures no external STUN or TURN services. The project bytes travel directly between browsers. Delivery confirms receipt of the bytes. Opening and saving remain separate actions.

Keep both devices awake until delivery. A stalled transfer expires after two minutes. Browser support, local network controls, available memory and Pliant Sculpt’s native project limits still apply. If opening fails, keep the original file and retry from a fresh tab.

## Verification

Run `npm test -- quest-handoff` for the protocol and pairing checks. After `npm run build`, run `node scripts/quest-handoff-browser-smoke.mjs` with Playwright Chromium installed. The smoke test exercises real WebRTC with two isolated browser contexts on loopback. Verify the network and memory limits on a physical headset before relying on a particular project size.
