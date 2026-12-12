# Self-hosted card (sorter-card branch)

This branch can run the voice builder on a self-hosted GPU card instead of the paid hosted services:

| job | default | with the card |
|---|---|---|
| speech to text | ElevenLabs realtime (`app/stt.js`) | Parakeet TDT 0.6B v2, one request per phrase (`app/stt-parakeet.js`) |
| decisions (`/api/decide`) | Jev at api.typesafe.ai | Kev-4B, same `/v1/systemone` protocol |
| emotion | none | `POST /api/emotion` (ekman 7 labels, goemotions 28 labels) |
| spoken replies | ElevenLabs | ElevenLabs (unchanged; optional) |

## Use it

Add to the gitignored `.env`:

```
SORTER_URL=https://sorter.verdantbloom.bar
SORTER_KEY=<the card key you were given>
# KEV_MODEL=kev-latest
```

`npm start`, open http://127.0.0.1:5180. `/api/config` then reports `"sttProvider": "parakeet"` and the page uses
Parakeet for the microphone. Without the two lines everything behaves as on `main`.

The key stays in the local server (`app/server.mjs`); the browser only talks to its own server.

## Endpoints (local server)

- `POST /api/stt` — body: one phrase of audio (`Content-Type: audio/wav`, 16 kHz mono works best, ≤25 MB) →
  `{ "text", "ms" }`.
- `POST /api/decide` — `{ state, questions }` → Kev's `{ answers: { <id>: { choice, confidence, probabilities } | { noul } | { score } } }`, as from Jev.
- `POST /api/emotion` — `{ "input": "...", "model": "ekman" | "goemotions" }` → `{ model, scores: { label: p, ... } }`.

## The card itself

Card routes (Bearer key): `POST /v1/systemone`, `POST /v1/audio/transcriptions` (raw `audio/*` body),
`POST /v1/emotion` (`{model, input: string | string[]}`), `GET /api/v1/model` (readiness, no key).
Source and deployment: the `sorter-card` project (router, Kev + Parakeet + emotion services on one 24 GB GPU).

## Check

`scripts/parakeet-mic.browser.mjs`: headless Chrome with a fake microphone playing a wav
(`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>`), presses "Start talking" and prints
what the page heard.
