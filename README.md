# Live Translator (PWA)

Installable web app for Windows + Android Chrome that listens to microphone input and translates speech into text and/or audio in the selected output language.

## Requirements
- Node.js 20+
- OpenAI API key
- Chrome/Edge on Windows; Chrome on Android for install + microphone use

## Setup
```bash
npm install
npm run dev
```
Open `http://localhost:8787`. The default page is Live Translator.

## Use
### Live Translator
Open `/` or `/realtime`. The page starts with Mandarin to English, 15 seconds of context, text and AI speech at 1.25×. Choose **Settings** for text only, speech only, the review voice and speed, the API key or links to the older modes. Use headphones to avoid feeding the translation into the microphone.

- **Live** streams microphone audio over WebRTC to `gpt-realtime-translate`. It detects the source language and returns a remote audio track and incremental captions. Live uses the model's own voice and pacing.
- **5s through 30s** use the same stream for a draft. The app also captures successive blocks of the original audio in memory and sends them through the server. It transcribes each block with `gpt-transcribe`, then uses `gpt-5.4-mini` to check and correct the draft against the transcript and recent context. You see a provisional live draft as it arrives. The reviewed caption appears before speech synthesis finishes. If the transcript or review is empty, an available draft is marked and used as a fallback. Speech uses `gpt-4o-mini-tts`. If cloud speech fails, the app uses a matching on-device voice when available and shows the reviewed text. A failed review is labeled when a live draft is available.
- For a room speaker, check the microphone level below the timer. If it stays flat, pause and select another microphone in **Settings** if the browser lists one. The review boosts weak recordings and reports silent audio, unrecognized speech, or speech already in the output language.
- The number controls how much audio is gathered before review. Blocks may end a little early at a pause. Processing and playback take additional time. Select a new interval during capture to apply it to the next block. To switch between Live and reviewed translation, stop and start. Only the interval preference and a key explicitly remembered on the device persist.
- **Pause** closes the microphone and streaming connection. A pending block can finish as text without playing. **Resume** opens a fresh connection and keeps the reviewed context. **Stop** finishes queued blocks, including the last partial one. Press again to cancel pending playback.
- For comparison, play the same short recording at multiple settings. Check names, dates, amounts and negation. Expand **Compare source and live draft** under a translation. The stream may lag the recording, so the draft boundaries are approximate. Each result shows captured duration and processing time.

The translator accepts the existing browser key or a server `OPENAI_API_KEY` for Live Translator. Set a private `APP_PASSWORD` before hosting. Browser keys are sent to the server for API requests. The server exchanges the WebRTC offer for an answer using a short-lived translation token. The app does not save recordings or transcripts to disk. Use HTTPS or localhost, allow microphone access and keep the page open.

The monthly estimate is shared in process memory and resets on restart. Streaming estimates use connected time at $0.034 per minute. Review adds transcription ($0.0045 per minute), token usage ($0.75 input and $4.50 output per million) and optional speech (approximated by characters). The estimate can differ from the bill. Check actual charges in the API dashboard.

Run `node --test` after installing dependencies. Tests simulate provider requests and use generated audio frames. They do not use a paid API key.

### High Accuracy Live
Open `/accuracy` after logging in.

This mode is designed for speeches. It records continuously, waits for natural pauses or a maximum segment length, transcribes each segment, sends recent transcript context with the new segment, then translates with the selected response configuration.

Default controls:
- Input Language: `Mandarin`
- Output Language: `English`
- Output: `Text and Speech`
- Response: `Fast`
- Quality / Delay: `More Realtime`
- Speech Speed: `1.25`
- Voice: `Male`

Response configurations:
- `Fast`: `gpt-4.1-mini`
- `Balanced`: `gpt-4.1`
- `Best Accuracy`: `gpt-5.5`

Use this mode when accuracy matters more than the lowest possible delay.

### Stable chunk translator
Open `/stable` after logging in.

1. Log in with the app password.
2. Enter your OpenAI API key.
3. Select input and output languages.
4. Select output mode: `Text Only`, `Text and Speech`, or `Speech Only`.
5. Select speech speed and voice when speech output is enabled.
6. Press `Start`.
7. Press `Pause` to keep listening but suppress translation/output.
8. Press `Resume` to continue translation.
9. Press `Stop` to end the session and reset session-cost totals.

## Access password
- Default password: `Translate`
- Override for hosting: set `APP_PASSWORD` in your host environment variables.
- Login uses an HTTP-only session cookie.

## Older modes and cost estimates
- Shows running session estimate only.
- Estimate is computed from usage tokens when available plus TTS characters.
- Stops translation when estimated monthly usage reaches the configured monthly limit.
- Default monthly usage limit: `$50`.
- Pricing constants can be tuned via env vars:
  - `PRICE_TRANSCRIBE_INPUT_PER_1M`
  - `PRICE_TRANSLATE_INPUT_PER_1M`
  - `PRICE_TRANSLATE_OUTPUT_PER_1M`
  - `PRICE_TTS_PER_1M_CHARS`
  - `MONTHLY_USAGE_LIMIT_USD`

## Model env overrides
- `TRANSCRIBE_MODEL` (default `gpt-4o-transcribe`)
- `TRANSLATE_MODEL` (default `gpt-4.1-mini`)
- `TRANSLATE_FAST_MODEL` (default `gpt-4.1-mini`)
- `TRANSLATE_BALANCED_MODEL` (default `gpt-4.1`)
- `TRANSLATE_BEST_MODEL` (default `gpt-5.5`)
- `TTS_MODEL` (default `gpt-4o-mini-tts`)
- `TTS_VOICE` (optional override for all voices)
- `TTS_MALE_VOICE` (default `cedar`)
- `TTS_FEMALE_VOICE` (default `marin`)
- `APP_PASSWORD` (default `Translate`)
- `MONTHLY_USAGE_LIMIT_USD` (default `50`)

High Accuracy Live pricing overrides:
- `PRICE_TRANSLATE_FAST_INPUT_PER_1M`
- `PRICE_TRANSLATE_FAST_OUTPUT_PER_1M`
- `PRICE_TRANSLATE_BALANCED_INPUT_PER_1M`
- `PRICE_TRANSLATE_BALANCED_OUTPUT_PER_1M`
- `PRICE_TRANSLATE_BEST_INPUT_PER_1M`
- `PRICE_TRANSLATE_BEST_OUTPUT_PER_1M`

## Notes
- Supported input/output languages: English, Mandarin, Russian, Korean, Spanish, French, Japanese, German, Portuguese, Italian, Greek.
- The app does not save transcript history.
- The app is optimized for accuracy over minimum latency.
- PWA install: in Chrome, open app menu and choose `Install`.
