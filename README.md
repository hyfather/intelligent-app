# Intelligent App: request lifecycle animation

`intelligent-app-request-lifecycle.mp4` is a 30-second 1080p animation. It shows a web service whose core is an agentic loop: each request goes through identity, access, state and integration checks before the model writes the HTTP response.

Scenarios: a customer reads an order (200), an AI agent asks for a refund that gets escalated (202), a request is blocked for missing permission (403), the loop rolls back a bad release after a latency alert, and engineers ship new logic through CI and the sandbox.

- `animation/index.html` is a live preview that plays in a browser and loops. Space pauses it and the arrow keys skip back or forward.
- `animation/scene.js` draws the scene; every frame depends only on the time `t`.
- `animation/render.mjs` captures each frame with Playwright and encodes the MP4 with ffmpeg:

```bash
node animation/render.mjs
```
