# The Intelligent App

`the-intelligent-app.mp4` is a two-and-a-half-minute film about a web app run by a model in a loop. The premise: people build the product; the loop runs the site and keeps it safe. It is flat motion graphics: solid shapes, one accent colour, very large type, one idea on screen at a time.

| Scene | What happens |
|---|---|
| 1 | Someone asks, the app answers. |
| 2 | Ordinary apps plan every answer in advance, in code. Here a model reads each request and decides. |
| 3 | Alice asks for her order. The loop asks three things, then writes the reply. |
| 4 | The same login arrives from the other side of the world. The loop notices and asks for proof. |
| 5 | An AI agent places an order. The loop reaches a payment vendor through a narrow window. |
| 6 | People write the rules of the business. The loop carries them out. |
| 7 | Errors climb and customers write in after a release. The loop undoes it. |
| 8 | Many requests, one loop. |

- `film/index.html` is a live preview that plays in a browser and loops. Space pauses it and the arrow keys skip five seconds.
- `film/scene.js` holds the drawing code and the timeline; every frame depends only on the time `t`.
- `film/render.mjs` captures each frame with Playwright and encodes the MP4 with ffmpeg:

```bash
node film/render.mjs
```

- `film/fonts/` holds Bricolage Grotesque, under the SIL Open Font License 1.1.

The sections below describe the earlier hand-drawn version and the detection coverage page, which are kept in the repository.

## Earlier version: hand-drawn explainer

`intelligent-app-request-lifecycle.mp4` is a hand-drawn explainer of a web app whose core is an agentic loop, about 2 minutes 25 seconds at 1080p. It is drawn in the style of the original whiteboard sketch: ink lines that draw themselves on, handwritten labels, and one caption at a time along the bottom.

The message: people build the product; the loop runs the site and keeps it safe. The diagram is revealed in stages, each with its own short example:

1. The basic path draws itself: Users & Agents → Frontend → Queue → Core Agentic Loop → DB.
2. Alice reads her order. The model works out who is asking, checks the order is hers, and writes the HTTP response (200).
3. Keeping it safe: a request arrives with Alice's valid login, asking to change her email, but from an unfamiliar IP address in a country she does not usually sign in from. The loop asks for proof and changes nothing (401).
4. 3rd Party APIs appear. A shopping agent places an order; the loop checks what the agent may do, charges the card through a sandboxed vendor integration, saves the order and answers (201).
5. GitHub/CI and the engineering team appear. People build the product and push it through git; the loop only runs that code, inside a sandbox.
6. Keeping the site up: Observability, the Support Portal and Deployment appear. Errors rise, trouble reports are pulled in from the support portal, both point to the latest release, and the loop rolls production back.
7. The camera pulls back to the whole diagram.

## Detection coverage page

`detection-coverage.html` asks which detection rules the loop catches. It sorts all 3,164 rules in SigmaHQ's core rule set by the log each one reads:

- 30 are caught by the loop: it sees the same request, error or query the rule reads.
- 61 are sign-in rules for identity providers; the loop makes the same call for the app's own users.
- 215 read audit logs of systems the loop acts on, so they become the check on the loop.
- 2,858 read logs that never pass through the loop.

The page is generated from a Sigma checkout (read as data only). The counts above are for commit `ddf1d4f` (2026-11-28):

```bash
python3 -I tools/sigma_coverage.py /path/to/sigma
```

Rule titles, descriptions and authors are quoted from the Sigma rules, which are released under the Detection Rule License 1.1.

## Files

- `animation/index.html` is a live preview that plays in a browser and loops. Space pauses it and the arrow keys skip back or forward.
- `animation/scene.js` holds the drawing code and the timeline; every frame depends only on the time `t`.
- `animation/render.mjs` captures each frame with Playwright and encodes the MP4 with ffmpeg:

```bash
node animation/render.mjs
```

- `animation/fonts/` holds Excalifont (the Excalidraw handwriting font) and Instrument Serif, both under the SIL Open Font License 1.1.
