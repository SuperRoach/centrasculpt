<p align="center">
  <a href="https://pliantsculpt.com/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="public/pliant-logo-light.png">
      <img src="public/pliant-logo.png" width="230" alt="Pliant">
    </picture>
  </a>
</p>

<h1 align="center">3D sculpting in your browser and VR</h1>

<p align="center">
  <a href="https://pliantsculpt.com/"><strong>Open Pliant</strong></a> ·
  <a href="https://pliantsculpt.com/read-the-docs/">Field guide</a> ·
  <a href="WHATS_NEW.md">What’s new</a> ·
  <a href="#run-locally">Run locally</a>
</p>

Pliant brings freehand clay and precision modelling into the same workspace. Build a case around a circuit board, sculpt a thumb rest onto the side, then move a screw hole without rebuilding the grip.

[![Pip, an orange two-horned character, in Pliant’s desktop editor with sculpt brushes on the left and layers on the right](src/about/studio.webp)](https://pliantsculpt.com/)

## Start with a lump of clay

On the starting sphere, use **Add** for two eyes, **Subtract** to draw a smile and **Smooth** to soften the edges. When you’re ready for finer details, choose **Sculpt → Resolution & detail → Refine a copy**. The original stays tucked away in Layers.

- **Shape both sides at once.** Mirror your strokes, mask areas you want to protect and paint colour directly onto the surface.
- **Reuse a detail.** Save a horn, scale or button to Personal Shapes. Use it as a stamp to build up clay or press a matching recess into another sculpt.
- **Try it in VR.** Pick your sculpting hand and turn the clay with the other. Tap the floating question mark to practise on a separate sphere, then return to your project.

## Start with a part that needs to fit

| Sculpt on a surface | Reshape an entire mesh |
| --- | --- |
| Choose **Sculpt → Sculpt overlay** to add a grip or carve a recess. The underlying part keeps its editable dimensions, posts and bores. | Select a closed STL in **References** and choose **Convert to Clay**. Sculpt the copy at its imported size and pose while keeping the original for comparison. |

### Print an enclosure and lid together

1. **Build the case.** Use the enclosure tools for the base and lid. Keep cutouts editable with live Boolean operations so you can adjust a port as the design changes.
2. **Look inside.** Open **Build → Assembly → Visual inspection**. Take a section through the case, check clearance around the board and point at a wall to measure it.
3. **Test the fit.** For a slide-on lid, print the short rail samples first. Try the three clearances on your printer and apply the best fit to the enclosure.
4. **Export the pair.** Choose **Export → 3MF → All visible parts**. Set the bed face for each piece and review the plate in your slicer. The assembly stays in place in the editor.

[Follow the print walkthrough](HANDBOOK.md#print-an-enclosure-and-lid-together) · [Explore the enclosure examples](HANDBOOK.md#modelling-examples)

## Keep working on your model

Save a **`.form`** project to keep layers and modelling settings editable. Use **GLB** for a 3D scene, **STL** for a mesh or **3MF** for a multi-part print plate. Keep a project file outside browser storage as a backup.

[Install Pliant for offline use](HANDBOOK.md#install-pliant-and-work-offline), [open it on a headset](docs/QUEST_WEBXR.md) or [place your model on a desk in phone AR](https://pliantsculpt.com/read-the-docs/quest.html#tracked-ar). VR requires a compatible WebXR browser. AR features vary by device. See [known limits and hardware testing](docs/DEVELOPMENT_STATUS.md).

## Work with an AI assistant

The optional [Pliant Connector](desktop/README.md) lets a local MCP client inspect the open scene and propose edits. Try asking it to **measure the mounting holes and propose a change to the post bores while keeping their centres fixed**. Review the proposed changes before applying them.

[Connector preview and developer setup](HANDBOOK.md#connect-an-ai-assistant-with-mcp) · [Modelling API](docs/MODELLING_COMMANDS.md)

## Run locally

Pliant uses TypeScript, Three.js and a sparse signed distance field (SDF) engine. With **Node.js 22.12+** and npm installed, run the following commands.

```sh
git clone https://github.com/SuperRoach/pliantsculpt.git
cd pliantsculpt
npm ci
npm run dev
```

Open the URL Vite prints, usually [localhost:5173](http://localhost:5173). The normal editor runs without the assistant bridge.

Run `npm run test:quick` for a fast check or `npm run check` for formatting, lint, types, the production build and the full test suite.

[Developer guide](DEVELOPMENT.md) · [Testing](docs/TESTING.md) · [Handbook](HANDBOOK.md) · [Roadmap](docs/ROADMAP.md)
