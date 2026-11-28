# Intelligent App: request lifecycle animation

`intelligent-app-request-lifecycle.mp4` is a 30-second 1080p animation. It shows a web service whose core is an agentic loop: each request goes through identity, access, state and integration checks before the model writes the HTTP response.

The camera starts close on Users & Agents and follows each request through the system, zooming in on the core loop while the model reasons. A caption bar along the bottom explains each step. At the end the camera pulls back to the full diagram with background traffic flowing.

Scenarios: a customer reads an order (200), a viewer tries to delete a user and is denied (403), and an AI agent asks for a refund that is escalated to support, puts a hold on the payment through Stripe in a sandbox, and saves the new state (202).

- `animation/index.html` is a live preview that plays in a browser and loops. Space pauses it and the arrow keys skip back or forward.
- `animation/scene.js` draws the scene; every frame depends only on the time `t`.
- `animation/render.mjs` captures each frame with Playwright and encodes the MP4 with ffmpeg:

```bash
node animation/render.mjs
```
