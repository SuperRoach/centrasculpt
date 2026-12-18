# Clay audio audition

Run `node scripts/render-clay.mjs` from the repository root to render three
48 kHz mono PCM files into `work/clay-audio/`. The generator uses seeded noise
and oscillators. It leaves the shipped audio in `public/clay-audio/` untouched.

Open `work/clay-audio/clay-AB.wav` to hear the original pressure experiment.
Both passes follow the same light–firm–light envelope with short fades.

- 0–4 seconds — fixed pitch
- 4.5–8.5 seconds — pitch rises up to one semitone with pressure
- 9 seconds — dry impact

The three-second `foam.wav` loops continuously. The short `tup.wav` supplies
the impact. To verify the generated sources, run

```sh
cmp work/clay-audio/foam.wav public/clay-audio/foam.wav
cmp work/clay-audio/tup.wav public/clay-audio/tup.wav
```

## Listening in the editor

Run `npm run dev`, open the printed address and use **Sculpt sounds** to set
volume and pitch. The current editor links pitch to brush size. Change the
radius during a stroke and try the fixed pitch setting for comparison.

For Quest setup, follow [the WebXR guide](docs/QUEST_WEBXR.md). Check that
the spray stops on release, tracking loss, menu interruption and cancellation.
Listen for a single impact when committing a stamp trail or Move.
