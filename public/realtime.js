import { Blocks } from "./blocks.js";

const el = Object.fromEntries([...document.querySelectorAll("[id]")].map(node => [node.id, node]));
const keyName = "translator_openai_api_key";
const delayName = "translator_delay_seconds";
const delays = [0, 5, 10, 15, 20, 25, 30];
let delay = Number(localStorage.getItem(delayName) ?? 15);
if (!delays.includes(delay)) delay = 15;
const languages = ["Mandarin", "English", "Spanish", "French", "German", "Italian",
  "Japanese", "Korean", "Portuguese", "Russian", "Greek"];
let meeting = null;
let phase = "idle";
let clearId = 0;

function settings(open) {
  el.preferences.hidden = !open;
  el.settings.setAttribute("aria-expanded", String(open));
}

function notice(text = "") {
  el.notice.textContent = text;
  el.notice.hidden = !text;
}

function feedback(text = "") {
  el.feedback.textContent = text;
  el.feedback.hidden = !text;
}

function clearDraft() {
  el.draft.hidden = true;
  el.draftText.textContent = "";
  el.empty.hidden = Boolean(el.transcript.childElementCount);
}

async function listMics() {
  const devices = await navigator.mediaDevices?.enumerateDevices();
  const inputs = devices?.filter(d => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default");
  if (!inputs?.length) return;
  const original = el.microphone.value;
  el.microphone.replaceChildren(new Option("Device default", ""));
  inputs.forEach((device, index) => {
    el.microphone.add(new Option(device.label || `Microphone ${index + 1}`, device.deviceId));
  });
  if (inputs.some(d => d.deviceId === original)) el.microphone.value = original;
}

function updateUI() {
  const busy = phase !== "idle";
  const live = delay === 0;
  const speaking = el.outputMode.value !== "text-only";
  for (const field of [el.language, el.outputLanguage, el.outputMode, el.apiKey, el.saveKey,
    el.voiceGender, el.speechSpeed]) field.disabled = busy;
  el.microphone.disabled = busy && phase !== "paused";
  el.micRow.hidden = live || phase !== "listening";
  el.language.closest("label").hidden = live;
  el.direction.hidden = live;
  el.voiceSettings.hidden = live || !speaking;
  el.startBtn.hidden = busy;
  el.startBtn.lastChild.textContent = speaking ? "Start with speech" : "Start text only";
  el.pauseBtn.hidden = !["listening", "paused"].includes(phase);
  el.pauseBtn.textContent = phase === "paused" ? "Resume" : "Pause";
  el.stopBtn.hidden = !busy;
  el.stopBtn.textContent = phase === "finishing" ? "Cancel playback" : "Stop";
  el.progress.hidden = live || phase !== "listening";
  el.mode.textContent = live ? "Live" : "Reviewed";
  el.empty.textContent = el.outputMode.value === "speech-only"
    ? "Speech only. Listen through your headphones."
    : "Your translation will appear here.";
  for (const button of el.delays.children) {
    const seconds = Number(button.value);
    button.disabled = busy && (live !== (seconds === 0) || phase === "finishing");
    button.setAttribute("aria-pressed", String(delay === seconds));
  }
  el.explanation.textContent = live
    ? "Detects the spoken language automatically and translates immediately with no extra review."
    : `Checks the live draft against about ${delay} seconds of recorded speech at a time. Review${speaking ? " and audio" : ""} add a little more time and cost.`;
}

function updateStatus() {
  if (!meeting || phase !== "listening") return;
  const blocks = meeting.call?.blocks;
  const segments = [];
  if (blocks) {
    const sec = Math.floor(blocks.elapsed);
    el.progress.max = blocks.target;
    el.progress.value = blocks.elapsed;
    segments.push(`Listening · ${sec} / ${blocks.target}s`);
    if (blocks.next !== blocks.target) segments.push(`next ${blocks.next}s`);
    if (meeting.pending) segments.push(meeting.pending === 1 ? "reviewing" : `${meeting.pending} in review`);
  } else segments.push("Listening live");
  const next = segments.join(" · ");
  if (el.status.textContent !== next) el.status.textContent = next;
}

function setPhase(value, text) {
  phase = value;
  el.status.textContent = text;
  updateUI();
  updateStatus();
}

function setDelay(seconds) {
  delay = seconds;
  localStorage.setItem(delayName, String(delay));
  const blocks = meeting?.call?.blocks;
  if (blocks) {
    blocks.next = delay;
    if (!blocks.elapsed) blocks.target = delay;
  }
  updateUI();
  updateStatus();
}

function addTranslation(text, tag, source, draft) {
  const card = document.createElement("article");
  const meta = document.createElement("span");
  meta.className = "meta";
  meta.textContent = `${new Date().toLocaleTimeString()} · ${tag}`;
  const content = document.createElement("div");
  content.textContent = text;
  card.append(meta, content);
  if (source || draft) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = draft ? "Compare source and live draft" : "Show source";
    details.append(summary);
    for (const [name, value] of [["Source", source], ["Live draft (approx.)", draft]]) {
      if (!value) continue;
      const row = document.createElement("div");
      row.textContent = name + "\n" + value;
      details.append(row);
    }
    card.append(details);
  }
  el.empty.hidden = true;
  el.transcript.prepend(card);
  return content;
}

function appendDraft(call, delta) {
  if (!delta) return;
  if (call.blocks) {
    call.blocks.draft += delta;
    if (el.outputMode.value !== "speech-only") {
      el.empty.hidden = true;
      el.draft.hidden = false;
      el.draftText.textContent = call.blocks.draft.trimStart();
      el.draftText.scrollTop = el.draftText.scrollHeight;
    }
    return;
  }
  if (el.outputMode.value === "speech-only") return;
  if (!call.line || call.line.textContent.length >= 320 ||
      (call.line.textContent.length > 65 && /[.!?。！？]\s*$/.test(call.line.textContent))) {
    call.line = addTranslation("", "Live");
  }
  call.line.textContent += delta;
}

async function readResponse(response) {
  if (response.ok) return response;
  const data = await response.json().catch(() => ({}));
  const message = response.status === 401 && data.error === "Authentication required."
    ? "Login expired. Reload to sign in." : data.error || `Request failed (HTTP ${response.status}).`;
  throw Object.assign(new Error(message), { status: response.status });
}

function showCost(session, data) {
  if (session !== meeting) return;
  const estimate = session.streamCost + session.reviewCost;
  el.cost.textContent = `Est. $${estimate.toFixed(2)} · Month $${data.monthly.toFixed(2)} / $${data.limit.toFixed(2)}`;
  if (data.exhausted) fail(session, "Monthly usage limit reached.");
}

async function meter(session, call, end = false) {
  if (!call.id) return;
  try {
    const response = await readResponse(await fetch("/api/realtime-usage", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: call.id, end }), keepalive: end, signal: AbortSignal.timeout(8000)
    }));
    const data = await response.json();
    session.streamCost += Math.max(0, data.streamTotal - call.billed);
    call.billed = Math.max(call.billed, data.streamTotal);
    showCost(session, data);
  } catch (error) {
    if (!end && session.call === call) fail(session, error.message);
  }
}

const voiceLanguages = {
  english: "en", mandarin: "zh", spanish: "es", french: "fr", german: "de",
  italian: "it", japanese: "ja", korean: "ko", portuguese: "pt", russian: "ru"
};

// Only use a voice installed locally. Do not send translations to a second service.
function playOnDevice(session, text) {
  const synth = window.speechSynthesis;
  const code = voiceLanguages[el.outputLanguage.value];
  const voice = synth?.getVoices().find(v =>
    v.localService && v.lang.toLowerCase().split(/[-_]/)[0] === code);
  if (!voice) throw new Error("No matching local voice");
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = Number(el.speechSpeed.value);
  notice("Using the device voice for reviewed translations.");
  return new Promise((resolve, reject) => {
    // Some Android engines do not fire an end event on cancel.
    const timer = setTimeout(() => session.player?.stop(), 75_000);
    function finish(error) {
      clearTimeout(timer);
      session.player = null;
      if (error) reject(error);
      else resolve();
    }
    utterance.onend = () => finish();
    utterance.onerror = event => finish(event.error);
    session.player = { stop() {
      utterance.onend = utterance.onerror = null;
      synth.cancel();
      finish();
    } };
    synth.speak(utterance);
  });
}

function play(session, call, encoded, text) {
  // Schedule each reviewed clip after the preceding one, independently of capture.
  session.playback = session.playback.then(async () => {
    if (meeting !== session || call.silent) return;
    if (!encoded) return playOnDevice(session, text);
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const buffer = await session.context.decodeAudioData(bytes.buffer);
    if (meeting !== session || call.silent) return;
    const source = session.context.createBufferSource();
    source.buffer = buffer;
    source.connect(session.context.destination);
    session.player = source;
    await new Promise(resolve => {
      source.onended = resolve;
      source.start();
    });
    session.player = null;
  }).catch(() => {
    if (meeting === session) notice("Speech unavailable. Check audio permissions or install a voice for the output language.");
  });
}

async function readReview(response, showCaption) {
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) return response.json();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error("The speech response ended early.");
      buffer += value;
      let end;
      while ((end = buffer.indexOf("\n")) !== -1) {
        const row = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (row.caption) showCaption(row);
        else return row;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function queueReview(session, call, block) {
  if (!block) return;
  if (block.silent) {
    if (block.duration > 0.5) feedback("No microphone signal. Pause and check the microphone in Settings.");
    return;
  }
  const generation = clearId;
  const sentAt = performance.now();
  const tag = `${block.seconds}s setting · ${block.duration.toFixed(1)}s audio`;
  let displayed = false;
  function showCaption(result) {
    if (displayed || meeting !== session || generation !== clearId) return;
    if (call === session.call && !call.blocks.draft) clearDraft();
    if (!result.text) {
      const language = el.outputLanguage.selectedOptions[0].text;
      const message = {
        "target-language": `Heard ${language}, which is already the output language.`,
        "no-speech": "Audio arrived, but no words were recognized. Move closer or try another microphone."
      }[result.outcome] || "The review returned no translation. Check the source language.";
      feedback(message + (result.source && el.outputMode.value !== "speech-only" ? " Heard “" + result.source.slice(-150) + "”" : ""));
      return;
    }
    feedback(result.outcome === "draft" ? "Review unavailable. Using the live translation." : "");
    if (el.outputMode.value === "speech-only" && !session.deviceSpeech) return;
    const wait = (performance.now() - sentAt) / 1000;
    const label = result.outcome === "draft" ? "Live draft · " + tag : `${tag} + ${wait.toFixed(1)}s review`;
    addTranslation(result.text, label, result.source, result.outcome === "draft" ? "" : block.draft);
    displayed = true;
  }
  session.pending++;
  updateStatus();
  // Finish reviews in order so the next request can use the corrected context.
  session.reviews = session.reviews.then(async () => {
    if (session !== meeting) return;
    const form = new FormData();
    for (const name of ["language", "outputLanguage", "outputMode", "speechSpeed", "voiceGender"]) {
      form.append(name, el[name].value);
    }
    if (session.deviceSpeech || call.silent) form.set("outputMode", "text-only");
    form.append("sourceContext", session.source);
    form.append("translationContext", session.translated);
    form.append("draft", block.draft);
    form.append("audio", block.file, "block.wav");
    const response = await readResponse(await fetch("/api/realtime-review", {
      method: "POST", headers: { ...session.headers, Accept: "application/x-ndjson" }, body: form,
      signal: AbortSignal.any([session.abort.signal, AbortSignal.timeout(80_000)])
    }));
    const result = await readReview(response, showCaption);
    if (meeting !== session) return;
    session.reviewCost += result.cost;
    showCost(session, result);
    if (meeting !== session) return;
    if (result.source) session.source = (session.source + "\n" + result.source).slice(-1800);
    if (result.text && result.outcome !== "draft") {
      session.translated = (session.translated + "\n" + result.text).slice(-1800);
    }
    if (result.useDeviceSpeech) session.deviceSpeech = true;
    showCaption(result);
    if (result.text && el.outputMode.value !== "text-only" && (result.audio || session.deviceSpeech)) {
      play(session, call, result.audio, result.text);
    }
  }).catch(error => {
    if (session !== meeting) return;
    if ([401, 402, 429].includes(error.status)) return fail(session, error.message);
    if (!displayed && block.draft) {
      showCaption({ text: block.draft, outcome: "draft" });
      if (el.outputMode.value !== "text-only") play(session, call, null, block.draft);
    }
    notice(`${displayed ? "Review or speech interrupted" : "Review failed"}. ${error.message}`);
  }).finally(() => {
    session.pending--;
    if (session === meeting) updateStatus();
  });
}

async function capture(session, call) {
  if (!session.workletLoaded) {
    await session.context.audioWorklet.addModule("/mic-worklet.js");
    session.workletLoaded = true;
  }
  if (session.call !== call) return;
  call.blocks = new Blocks(delay);
  call.input = session.context.createMediaStreamSource(call.stream);
  call.processor = new AudioWorkletNode(session.context, "mic-frames", { numberOfOutputs: 0 });
  call.processor.onprocessorerror = () => {
    if (session.call === call) fail(session, "Microphone processing failed. Start again.");
  };
  call.processor.port.onmessage = ({ data }) => {
    if (session.call !== call || phase !== "listening") return;
    const block = call.blocks.push(data);
    // A fast attack and slower decay keep the meter readable between syllables.
    const level = call.blocks.currentLevel;
    const db = 20 * Math.log10(Math.max(level, 1e-6));
    el.micLevel.value = Math.max(el.micLevel.value * 0.88, (db + 85) * 1.25);
    if (level > 0) call.heardAudio = true;
    if (!call.heardAudio && call.blocks.elapsed >= 2 && !call.inputWarned) {
      call.inputWarned = true;
      feedback("No microphone signal. Pause and check the microphone in Settings.");
    }
    if (call.inputWarned && call.heardAudio) {
      call.inputWarned = false;
      feedback();
    }
    queueReview(session, call, block);
    updateStatus();
    if (session.pending > 6) {
      notice("Review is falling behind. Let it finish, then try a longer delay.");
      stop();
    }
  };
  call.input.connect(call.processor);
}

function onMessage(session, call, message) {
  if (session.call !== call) return;
  let event;
  try { event = JSON.parse(message.data); } catch { return; }
  if (event.type === "session.output_transcript.delta") appendDraft(call, event.delta);
  if (event.type === "error" || event.type === "session.closed") {
    fail(session, event.error?.message || "The translation session ended. Start again.");
  }
}

async function connect(session) {
  const call = { billed: 0, abort: new AbortController() };
  session.call = call;
  clearDraft();
  feedback();
  el.micLevel.value = 0;
  setPhase("connecting", "Connecting…");
  notice();
  try {
    if (session.context) await session.context.resume();
    if (session.call !== call) return;
    call.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1, echoCancellation: true, autoGainControl: true,
        // Voice isolation can filter out a speaker across the room.
        noiseSuppression: false,
        ...(el.microphone.value ? { deviceId: { exact: el.microphone.value } } : {})
      }
    });
    if (session.call !== call) {
      call.stream.getTracks().forEach(track => track.stop());
      return;
    }
    call.timeout = setTimeout(() => {
      if (session.call === call) fail(session, "Could not connect. Check the network or try High Accuracy Live.");
    }, 35_000);
    const pc = call.pc = new RTCPeerConnection();
    const track = call.stream.getAudioTracks()[0];
    el.micName.textContent = track.label || "Microphone";
    listMics().catch(() => {});
    track.onended = () => {
      if (session.call === call) fail(session, "Microphone disconnected.");
    };
    pc.addTrack(track, call.stream);
    if (delay > 0) await capture(session, call);
    if (session.call !== call) return;

    pc.ontrack = ({ streams, track }) => {
      if (session.call !== call || delay > 0 || el.outputMode.value === "text-only") return;
      el.remoteAudio.srcObject = streams[0] || new MediaStream([track]);
      el.remoteAudio.play().catch(() => {
        if (session.call === call) {
          el.remoteAudio.controls = true;
          notice("Tap the audio player to enable speech.");
        }
      });
    };
    pc.onconnectionstatechange = () => {
      if (session.call !== call) return;
      if (["failed", "closed"].includes(pc.connectionState)) fail(session, "Connection lost. Start again.");
      if (pc.connectionState === "disconnected") {
        notice("Connection interrupted. Reconnecting…");
        clearTimeout(call.disconnectTimer);
        call.disconnectTimer = setTimeout(() => {
          if (session.call === call && pc.connectionState === "disconnected") fail(session, "Connection lost. Start again.");
        }, 8000);
      } else if (pc.connectionState === "connected" && call.disconnectTimer) {
        clearTimeout(call.disconnectTimer);
        notice();
      }
    };
    const channel = call.channel = pc.createDataChannel("oai-events");
    channel.onmessage = msg => onMessage(session, call, msg);
    channel.onclose = () => {
      if (session.call === call) fail(session, "Translation channel closed. Start again.");
    };
    channel.onopen = () => {
      if (session.call !== call) return;
      clearTimeout(call.timeout);
      setPhase("listening", "Listening");
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const params = new URLSearchParams({ outputLanguage: el.outputLanguage.value });
    const response = await readResponse(await fetch(`/api/realtime-session?${params}`, {
      method: "POST", headers: { ...session.headers, "Content-Type": "application/sdp" },
      body: offer.sdp, signal: call.abort.signal
    }));
    if (session.call !== call) return;
    call.id = response.headers.get("X-Translation-Id");
    call.timer = setInterval(() => meter(session, call), 10_000);
    await pc.setRemoteDescription({ type: "answer", sdp: await response.text() });
  } catch (error) {
    if (session.call === call) fail(session, error.message);
  }
}

function start() {
  if (meeting) return;
  const key = el.apiKey.value.trim();
  if (el.saveKey.checked && key) localStorage.setItem(keyName, key);
  else localStorage.removeItem(keyName);
  settings(false);
  el.cost.textContent = "Estimated session cost $0.00";
  meeting = {
    headers: key ? { "x-openai-api-key": key } : {},
    abort: new AbortController(), reviews: Promise.resolve(), playback: Promise.resolve(),
    pending: 0, streamCost: 0, reviewCost: 0, source: "", translated: ""
  };
  if (delay > 0) {
    try {
      meeting.context = new AudioContext({ sampleRate: 24000 });
      window.speechSynthesis?.getVoices();
    } catch {
      return fail(meeting, "This browser cannot record review blocks. Try Live.");
    }
  }
  connect(meeting);
}

function disconnect(session, flush, silent) {
  const call = session.call;
  if (!call) return;
  session.call = null;
  call.silent = silent;
  clearDraft();
  clearTimeout(call.timeout);
  clearTimeout(call.disconnectTimer);
  clearInterval(call.timer);
  call.abort.abort();
  call.stream?.getTracks().forEach(track => track.stop());
  call.input?.disconnect();
  call.processor?.port.close();
  call.processor?.disconnect();
  call.channel?.close();
  call.pc?.close();
  el.remoteAudio.srcObject = null;
  el.remoteAudio.controls = false;
  if (silent) session.player?.stop();
  if (flush && call.blocks?.elapsed) queueReview(session, call, call.blocks.take());
  return meter(session, call, true);
}

function pauseToggle() {
  if (phase === "paused") return connect(meeting);
  if (phase !== "listening") return;
  disconnect(meeting, true, true);
  setPhase("paused", "Paused · microphone off");
}

function reset(session) {
  if (meeting !== session) return;
  meeting = null;
  session.abort.abort();
  session.player?.stop();
  session.context?.close().catch(() => {});
  setPhase("idle", "Ready");
}

function fail(session, message) {
  if (meeting !== session) return;
  disconnect(session, false, true);
  reset(session);
  notice(message);
  if (/key/i.test(message)) settings(true);
}

async function stop() {
  if (!meeting) return;
  const session = meeting;
  if (phase === "finishing") return reset(session);
  const finalCost = disconnect(session, true, false);
  setPhase("finishing", "Microphone off · finishing translation…");
  await session.reviews;
  await session.playback;
  await finalCost;
  reset(session);
}

for (const language of languages) {
  el.language.add(new Option(language, language.toLowerCase()));
  if (language !== "Greek") el.outputLanguage.add(new Option(language, language.toLowerCase()));
}
el.outputLanguage.value = "english";
for (const seconds of delays) {
  const button = document.createElement("button");
  button.value = seconds;
  button.textContent = seconds === 0 ? "Live" : `${seconds}s`;
  button.addEventListener("click", () => setDelay(seconds));
  el.delays.append(button);
}
el.settings.onclick = () => {
  settings(el.preferences.hidden);
  if (!el.preferences.hidden) listMics().catch(() => {});
};
el.apiKey.value = localStorage.getItem(keyName) || "";
el.saveKey.checked = Boolean(el.apiKey.value);
el.saveKey.onchange = () => {
  if (!el.saveKey.checked) localStorage.removeItem(keyName);
};
el.startBtn.onclick = start;
el.pauseBtn.onclick = pauseToggle;
el.stopBtn.onclick = stop;
el.outputMode.onchange = updateUI;
el.clearBtn.onclick = () => {
  clearId++;
  el.transcript.replaceChildren();
  el.empty.hidden = false;
  clearDraft();
  feedback();
  if (meeting?.call) meeting.call.line = null;
};
window.addEventListener("pagehide", () => {
  if (!meeting) return;
  disconnect(meeting, false, true);
  reset(meeting);
});
setPhase("idle", "Ready");
fetch("/api/health", { cache: "no-store" }).then(readResponse).then(r => r.json()).then(data => {
  if (!meeting && !data.serverKeyAvailable && !el.apiKey.value) {
    settings(true);
    el.status.textContent = "Enter an OpenAI API key in Settings.";
  }
}).catch(error => notice(error.message));
