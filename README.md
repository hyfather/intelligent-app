# The Intelligent App: animated explainer

`intelligent-app-request-lifecycle.mp4` is a hand-drawn explainer of a web app whose core is an agentic loop, about 2 minutes 20 seconds at 1080p. It is drawn in the style of the original whiteboard sketch: ink lines that draw themselves on, handwritten labels, and one caption at a time along the bottom.

The diagram is revealed in stages, each with its own short example:

1. The basic path draws itself: Users & Agents → Frontend → Queue → Core Agentic Loop → DB.
2. Alice reads her order. The model works out who is asking, checks the order is hers, and writes the response (200).
3. Bob, a viewer, tries to delete an account. The model looks up his role and refuses (403).
4. The Support Portal appears. A shopping agent's $640 refund is over the limit, so the loop emails a person and waits for approval.
5. 3rd Party APIs appear. The loop pays through a sandboxed vendor integration, saves the result and answers.
6. Observability and Deployment appear. The loop sees errors rising after a release and rolls production back.
7. GitHub/CI and the engineering team appear. New logic arrives by git and is tried in a sandbox.
8. The camera pulls back to the whole diagram.

## Files

- `animation/index.html` is a live preview that plays in a browser and loops. Space pauses it and the arrow keys skip back or forward.
- `animation/scene.js` holds the drawing code and the timeline; every frame depends only on the time `t`.
- `animation/render.mjs` captures each frame with Playwright and encodes the MP4 with ffmpeg:

```bash
node animation/render.mjs
```

- `animation/fonts/` holds Excalifont (the Excalidraw handwriting font) and Instrument Serif, both under the SIL Open Font License 1.1.
