# Workspace windows

On desktop, open the Centra Sculpt menu and choose **Detach panels…**. Allow pop-ups for the editor if prompted. Each button opens one window. Drag it to another display or resize it beside the canvas. The browser may open a tab depending on its window settings.

## Edit layers on a second screen

Choose **Detach layers**. The canvas expands and the existing Layers controls move to the new window. Select or rename a layer, edit its numeric position, change the surface view or adjust its Boolean order there. Use **Layers** at the top right of the canvas to bring the inspector forward.

There is one open project and one undo history. Use **Show editor** for the canvas, Undo, Redo, Save and other editor shortcuts. Dialogs such as the colour picker open in the editor and pause interaction with the detached inspector. Finish the dialog to continue.

**Dock layers** or the window’s close button returns the controls to the editor. If the sidebar was collapsed, use **Layers** to show it again.

## Keep a reference in view

Choose **Open viewer**. Import PNG or JPEG files through **References** in the editor, then choose an image in the viewer. Toggle **100%** to switch between actual pixels and fitting the window. The viewer displays the original source image even if the scene reference is hidden. It follows the current project and keeps STL references in the 3D viewport.

Both windows work locally with an offline-ready installation. Closing or reloading the main editor or entering immersive XR closes the secondary windows. No additional project copy or screen access permission is required.

## Browser check

Run `node scripts/detachable-windows-smoke.mjs` against the development build. After `npm run build`, run `WINDOWS_PREVIEW=1 node scripts/detachable-windows-smoke.mjs` to check an offline reload and both windows using the production service worker.
