import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { installTranslationRoutes } from "../translation.js";
import { Blocks, wav } from "../public/blocks.js";

const frame = (value = 0.1) => new Float32Array(960).fill(value);

test("delay changes take effect on the next block without losing audio", async () => {
  const b = new Blocks(10);
  b.draft = "草稿";
  for (let i = 0; i < 249; i++) {
    if (i === 120) b.next = 20;
    assert.equal(b.push(frame()), undefined);
  }
  const first = b.push(frame());
  assert.equal(first.draft, "草稿");
  assert.equal(first.duration, 10);
  assert.equal(b.target, 20);
  assert.equal(b.draft, "");
  for (let i = 0; i < 499; i++) assert.equal(b.push(frame()), undefined);
  const next = b.push(frame());
  assert.equal(next.duration, 20);
  const view = new DataView(await next.file.arrayBuffer());
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(view.getUint32(40, true), 20 * 48000);
});

test("cuts at pauses near the target, preserves the tail and skips silence", async () => {
  const b = new Blocks(5);
  for (let i = 0; i < 125; i++) assert.equal(b.push(frame(0)), undefined);
  b.take();
  let first;
  for (let i = 0; i < 125; i++) first = b.push(frame(i >= 110 && i < 117 ? 0 : i / 200));
  const last = b.take();
  assert.ok(first.duration < 5 && first.duration > 4);
  const joined = Buffer.concat(await Promise.all([first, last].map(async block =>
    Buffer.from(await block.file.arrayBuffer()).subarray(44))));
  assert.equal(joined.length, 5 * 48000);
  for (let i = 0; i < 125; i++) {
    assert.equal(joined.readInt16LE(i * 1920), i >= 110 && i < 117 ? 0 : Math.trunc(i / 200 * 32768));
  }
});

async function fixture(t, provider) {
  const app = express();
  const month = { estimatedUsd: 0 };
  app.use(express.json());
  installTranslationRoutes(app, {
    serverOpenAiApiKey: "server-key", monthlyUsageLimitUsd: 50, currentMonthlyUsage: () => month,
    supportedLanguages: { mandarin: "zh", english: "en", greek: "el" },
    languageNames: { mandarin: "Mandarin", english: "English" },
    supportedOutputModes: new Set(["text-only", "text-and-speech", "speech-only"]),
    selectedSpeechSpeed: Number, selectedVoice: () => "cedar"
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", provider);
  return { month, request: (path, body, headers = {}) =>
    realFetch(`http://127.0.0.1:${server.address().port}/api/realtime-${path}`, { method: "POST", headers, body }) };
}

test("translation SDP uses a dedicated session and a temporary credential", async t => {
  const sent = [];
  const { request, month } = await fixture(t, (url, options) => {
    sent.push([url, options]);
    return sent.length === 1 ? Response.json({ value: "temporary" }) : new Response("v=0 answer");
  });
  const headers = { "Content-Type": "application/sdp" };
  assert.equal((await request("session?outputLanguage=greek", "v=0", headers)).status, 400);
  assert.equal((await request("session?outputLanguage=english", "", headers)).status, 400);
  const res = await request("session?outputLanguage=english", "v=0 offer", headers);
  assert.equal(await res.text(), "v=0 answer");
  const [[secretUrl, secret], [sdpUrl, sdp]] = sent;
  assert.equal(secretUrl, "https://api.openai.com/v1/realtime/translations/client_secrets");
  assert.equal(secret.headers.Authorization, "Bearer server-key");
  assert.deepEqual(JSON.parse(secret.body).session, {
    model: "gpt-realtime-translate", audio: { output: { language: "en" } }
  });
  assert.equal(sdpUrl, "https://api.openai.com/v1/realtime/translations/calls");
  assert.equal(sdp.headers.Authorization, "Bearer temporary");
  assert.equal(sdp.headers["Content-Type"], "application/sdp");
  assert.equal(sdp.body, "v=0 offer");
  const id = res.headers.get("X-Translation-Id");
  assert.ok(id);
  const end = () => request("usage", JSON.stringify({ id, end: true }), { "Content-Type": "application/json" });
  assert.equal((await end()).status, 200);
  assert.equal((await end()).status, 404);
  month.estimatedUsd = 50;
  assert.equal((await request("session?outputLanguage=english", "v=0", headers)).status, 402);
  assert.equal(sent.length, 2);
});

function block(outputMode) {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    language: "mandarin", outputLanguage: "english", outputMode, speechSpeed: "1.25",
    draft: "The decision was made.", sourceContext: "當時", translationContext: "At that time"
  })) form.set(name, value);
  form.set("audio", wav(Array(125).fill(frame())), "segment.wav");
  return form;
}

test("review uses fresh audio, both histories and live draft, with optional speech", async t => {
  const sent = [];
  const { request, month } = await fixture(t, (url, options) => {
    sent.push(options);
    if (url.endsWith("/transcriptions")) return Response.json({ text: "還沒決定。" });
    if (url.endsWith("/speech")) return new Response("mp3");
    return Response.json({
      usage: { input_tokens: 100, output_tokens: 20 },
      output: [{ content: [{ type: "output_text", text: "It was still undecided." }] }]
    });
  });
  const run = async mode => (await request("review", block(mode), { "x-openai-api-key": "user-key" })).json();
  const textOnly = await run("text-only");
  assert.equal(textOnly.audio, undefined);
  assert.equal(textOnly.text, "It was still undecided.");
  assert.ok(month.estimatedUsd > 0);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].body.get("model"), "gpt-transcribe");
  assert.deepEqual(sent[0].body.getAll("languages[]"), ["zh", "en"]);
  const review = JSON.parse(sent[1].body);
  assert.equal(review.store, false);
  assert.deepEqual(JSON.parse(review.input), {
    priorSource: "當時", priorTranslation: "At that time", liveDraft: "The decision was made.", newSource: "還沒決定。"
  });
  assert.equal((await run("text-and-speech")).audio, Buffer.from("mp3").toString("base64"));
  assert.equal(JSON.parse(sent.at(-1).body).input, textOnly.text);
  assert.ok(sent.every(item => item.headers.Authorization === "Bearer user-key"));
});

test("errors never forward upstream key details", async t => {
  const { request } = await fixture(t, () => Response.json({ error: "server-key" }, { status: 401 }));
  const res = await request("review", block("text-only"));
  assert.equal(res.status, 401);
  assert.doesNotMatch(await res.text(), /server-key/);
});

test("review preserves text and requests device playback when speech is unavailable", async t => {
  const { request } = await fixture(t, url => {
    if (url.endsWith("/transcriptions")) return Response.json({ text: "還沒決定。" });
    if (url.endsWith("/speech")) return new Response(null, { status: 404 });
    return Response.json({ output: [{ content: [{ type: "output_text", text: "It was still undecided." }] }] });
  });
  const result = await (await request("review", block("speech-only"))).json();
  assert.equal(result.useDeviceSpeech, true);
  assert.equal(result.audio, undefined);
  assert.equal(result.text, "It was still undecided.");
});
