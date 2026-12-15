const $ = (s) => document.querySelector(s);
const token = location.pathname.split("/").pop();
const peers = new Map(), outbox = [];
let me, info, camStream, screenTrack, lastSignal = 0, lastEntry = 0, clock = 0, over = false;
let micOn = true, camOn = true, voiceOn = true, claudeSpeaking = false, firstSync = true, wake = () => {};

async function api(path, body, type = "application/json") {
  const headers = { "Content-Type": type };
  if (me) headers["X-Meet-Key"] = me.key;
  const r = await fetch(path, { method: body === undefined ? "GET" : "POST", headers, body: type === "application/json" && body !== undefined ? JSON.stringify(body) : body });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
  return data;
}

// ---- tiles ----

function tile(name, kind = "") {
  const box = document.createElement("div"), video = document.createElement("video"), label = document.createElement("span");
  box.className = "tile " + kind;
  label.textContent = name;
  video.autoplay = video.playsInline = true;
  if (kind === "claude") box.append(document.createElement("i"), label); else box.append(video, label);
  $("#tiles").append(box);
  return { box, video, label };
}
let selfTile, claudeTile;

// ---- connections: the newer participant offers, the older one answers ----

const localTracks = () => ({ audio: camStream?.getAudioTracks()[0] || null, video: screenTrack || camStream?.getVideoTracks()[0] || null });
function send(to, data) { outbox.push({ to, data }); wake(); }

function peer(id, name) {
  if (peers.has(id)) return peers.get(id);
  const pc = new RTCPeerConnection({ iceServers: me.ice });
  const p = { id, pc, early: [], stream: new MediaStream(), ...tile(name) };
  peers.set(id, p);
  p.video.srcObject = p.stream;
  pc.ontrack = ({ track }) => { p.stream.addTrack(track); p.video.play().catch(() => {}); };
  pc.onicecandidate = ({ candidate }) => candidate && send(id, { candidate });
  pc.onconnectionstatechange = () => {
    p.box.dataset.state = pc.connectionState;
    if (pc.connectionState === "failed" && me.id > id) offer(p, true);
  };
  if (me.id > id) {
    const t = localTracks();
    for (const kind of ["audio", "video"]) pc.addTransceiver(kind).sender.replaceTrack(t[kind]);
    offer(p, false);
  }
  return p;
}
async function offer(p, iceRestart) {
  await p.pc.setLocalDescription(await p.pc.createOffer({ iceRestart }));
  send(p.id, { description: p.pc.localDescription });
}
async function receive(p, { description, candidate }) {
  if (description) {
    await p.pc.setRemoteDescription(description);
    if (description.type === "offer") {
      const t = localTracks();
      for (const tr of p.pc.getTransceivers()) { tr.direction = "sendrecv"; await tr.sender.replaceTrack(t[tr.receiver.track.kind]); }
      await p.pc.setLocalDescription(await p.pc.createAnswer());
      send(p.id, { description: p.pc.localDescription });
    }
    for (const c of p.early.splice(0)) await p.pc.addIceCandidate(c);
  } else if (p.pc.remoteDescription) await p.pc.addIceCandidate(candidate);
  else p.early.push(candidate);
}
function drop(p) { p.pc.close(); p.box.remove(); peers.delete(p.id); }

function showOwnVideo() {
  const { video } = localTracks();
  selfTile.video.srcObject = video && new MediaStream([video]);
  selfTile.video.classList.toggle("mirror", !screenTrack);
  for (const p of peers.values()) for (const tr of p.pc.getTransceivers()) if (tr.receiver.track.kind === "video") tr.sender.replaceTrack(video);
}

// ---- the polling loop ----

async function sync() {
  const sending = outbox.splice(0, 50);
  let r;
  try {
    r = await api("/api/sync", { signal: lastSignal, entry: lastEntry, send: sending, state: { mic: micOn, speaking: selfTile.box.classList.contains("live") } });
  } catch (e) {
    outbox.unshift(...sending);
    if (e.status === 410) return finish("Der Call ist beendet.");
    $("#status").textContent = "Verbindung zum Server unterbrochen ...";
    return;
  }
  clock = r.now - Date.now();
  const others = r.people.filter((p) => p.id !== me.id);
  for (const p of [...peers.values()]) if (!others.some((o) => o.id === p.id)) drop(p);
  for (const o of others) {
    const p = peer(o.id, o.name), state = JSON.parse(o.state);
    p.box.classList.toggle("live", !!state.speaking);
    p.label.textContent = o.name + (state.mic === false ? " (stumm)" : "");
  }
  for (const s of r.signals) {
    lastSignal = Math.max(lastSignal, s.id);
    const p = peers.get(s.from_id);
    if (p) await receive(p, JSON.parse(s.payload)).catch(console.error);
  }
  for (const e of r.entries) { lastEntry = Math.max(lastEntry, e.id); show(e); }
  firstSync = false;
  if (claudeTile) {
    claudeTile.box.classList.toggle("away", !r.claude_online);
    claudeTile.box.classList.toggle("thinking", r.thinking && r.claude_online);
    claudeTile.label.textContent = r.claude_online ? "Claude" : "Claude (nicht verbunden)";
  }
  $("#status").textContent = others.length ? others.length + 1 + " Teilnehmer" : "Noch niemand sonst hier";
}
async function loop() {
  while (!over) {
    await sync();
    const busy = outbox.length || [...peers.values()].some((p) => p.pc.connectionState !== "connected");
    await new Promise((done) => { wake = done; setTimeout(done, busy ? 300 : 800); });
  }
}

function show(e) {
  const line = document.createElement("p"), who = document.createElement("b");
  if (e.kind === "claude") line.className = "claude-line";
  who.textContent = e.name + " " + new Date(e.t0 - clock).toLocaleTimeString("de", { hour: "2-digit", minute: "2-digit" });
  line.append(who, e.kind === "shot" ? "Bild vom geteilten Bildschirm gespeichert" : e.body);
  $("#log").append(line);
  $("#log").scrollTop = $("#log").scrollHeight;
  if (e.kind === "claude" && voiceOn && !firstSync) speak(e.body);
}

// ---- Claude's voice ----

function speak(text) {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = /[äöüß]|\b(der|die|das|und|ist|nicht|ich|wir)\b/i.test(text) ? "de-DE" : "en-US";
  u.voice = speechSynthesis.getVoices().find((v) => v.localService && v.lang === u.lang) || null;
  u.onstart = () => { claudeSpeaking = true; claudeTile?.box.classList.add("live"); };
  u.onend = u.onerror = () => { claudeSpeaking = false; claudeTile?.box.classList.remove("live"); };
  speechSynthesis.speak(u);
}

// ---- the record: phrases and pictures of the shared screen ----

function wav(pcm) {
  const v = new DataView(new ArrayBuffer(44)), text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); v.setUint32(4, 36 + pcm.byteLength, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, pcm.byteLength, true);
  return new Blob([v, pcm]);
}
async function listen() {
  if (!camStream?.getAudioTracks().length) return;
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule("/static/phrases.js");
  const node = new AudioWorkletNode(ctx, "phrases", { channelCount: 1, channelCountMode: "explicit", numberOfOutputs: 0 });
  ctx.createMediaStreamSource(camStream).connect(node);
  let overlapped = false;
  node.port.onmessage = ({ data }) => {
    selfTile.box.classList.toggle("live", data.speaking);
    overlapped = data.speaking ? claudeSpeaking : overlapped || claudeSpeaking;
    if (!data.pcm || !info.claude || overlapped) return;
    const ms = Math.round(data.pcm.length / 16);
    if (ms > 1100) api(`/api/clip?ago=${ms}&ms=${ms}`, wav(data.pcm), "audio/wav").catch(console.error);
  };
}

const canvas = document.createElement("canvas"), small = document.createElement("canvas");
let lastPicture;
async function capture() {
  if (!screenTrack || !info.claude || !selfTile.video.videoWidth) return;
  const v = selfTile.video, scale = Math.min(1, 1600 / v.videoWidth);
  small.width = 64; small.height = 36;
  const g = small.getContext("2d", { willReadFrequently: true });
  g.drawImage(v, 0, 0, 64, 36);
  const now = g.getImageData(0, 0, 64, 36).data;
  const change = lastPicture ? now.reduce((a, x, i) => a + Math.abs(x - lastPicture[i]), 0) / now.length : 255;
  if (change < 2) return;
  lastPicture = now;
  canvas.width = v.videoWidth * scale; canvas.height = v.videoHeight * scale;
  canvas.getContext("2d").drawImage(v, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.8));
  api("/api/shot", blob, "image/jpeg").catch(console.error);
}

// ---- controls ----

function finish(text) {
  if (over) return;
  over = true;
  for (const p of [...peers.values()]) drop(p);
  camStream?.getTracks().forEach((t) => t.stop());
  screenTrack?.stop();
  speechSynthesis.cancel();
  $("#call").hidden = true;
  $("#lobby").hidden = false;
  $("#lobby form").hidden = $("#ics").hidden = true;
  $("#title").textContent = text;
}
$("#mic").onclick = (e) => {
  micOn = !micOn;
  camStream?.getAudioTracks().forEach((t) => { t.enabled = micOn; });
  e.target.textContent = micOn ? "Mikro aus" : "Mikro an";
  e.target.classList.toggle("off", !micOn);
};
$("#cam").onclick = (e) => {
  camOn = !camOn;
  camStream?.getVideoTracks().forEach((t) => { t.enabled = camOn; });
  e.target.textContent = camOn ? "Kamera aus" : "Kamera an";
  e.target.classList.toggle("off", !camOn);
};
$("#voice").onclick = (e) => {
  voiceOn = !voiceOn;
  if (!voiceOn) speechSynthesis.cancel();
  e.target.textContent = voiceOn ? "Claudes Stimme aus" : "Claudes Stimme an";
};
function stopScreen() {
  screenTrack?.stop();
  screenTrack = lastPicture = null;
  $("#screen").textContent = "Bildschirm teilen";
  showOwnVideo();
}
$("#screen").onclick = async () => {
  if (screenTrack) return stopScreen();
  try { screenTrack = (await navigator.mediaDevices.getDisplayMedia({ video: true })).getVideoTracks()[0]; } catch { return; }
  screenTrack.onended = stopScreen;
  $("#screen").textContent = "Teilen beenden";
  showOwnVideo();
};
$("#leave").onclick = async () => { await api("/api/leave", {}).catch(() => {}); finish("Du hast den Call verlassen."); };
$("aside form").onsubmit = async (e) => {
  e.preventDefault();
  const field = e.target.text, text = field.value.trim();
  if (!text) return;
  try { await api("/api/chat", { text }); field.value = ""; wake(); } catch { $("#status").textContent = "Nachricht nicht gesendet."; }
};
addEventListener("pagehide", () => { if (me && !over) fetch("/api/leave", { method: "POST", keepalive: true, headers: { "X-Meet-Key": me.key }, body: "{}" }); });

$("#lobby form").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target, go = form.querySelector("button");
  go.disabled = true;
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  for (const want of [{ audio, video: { width: { ideal: 1280 } } }, { audio }]) {
    try { camStream = await navigator.mediaDevices.getUserMedia(want); break; } catch (err) { console.warn(err.name); }
  }
  try {
    me = await api("/api/join", { token, name: form.name.value, consent: form.consent.checked });
  } catch (err) {
    camStream?.getTracks().forEach((t) => t.stop());
    $("#lobby .error").textContent = { 409: "Der Name ist vergeben oder der Call ist voll.", 410: "Der Call ist schon beendet.", 425: "Der Call ist noch nicht offen." }[err.status] || "Beitritt nicht möglich.";
    go.disabled = false;
    return;
  }
  $("#lobby").hidden = true;
  $("#call").hidden = false;
  $("#heading").textContent = me.title;
  selfTile = tile(form.name.value + " (du)", "self");
  if (info.claude) claudeTile = tile("Claude", "claude");
  if (!camStream) { $("#mic").disabled = $("#cam").disabled = true; micOn = false; }
  showOwnVideo();
  selfTile.video.muted = true;
  listen().catch(console.error);
  setInterval(capture, 4000);
  loop();
};

api("/api/meeting/" + encodeURIComponent(token)).then((m) => {
  info = m;
  document.title = $("#title").textContent = m.title;
  $("#terms").textContent = m.claude
    ? "Claude, eine KI von Anthropic, nimmt an diesem Call teil. Meine Sprache wird aufgezeichnet und in Text umgewandelt. Transkript, Chat und Bilder geteilter Bildschirme werden gespeichert, von Claude verarbeitet und für das Protokoll genutzt. Protokoll und Transkript bekommt der Gastgeber. Die Aufnahme verarbeitet der Betreiber von jdMeet und bewahrt sie nur für eigene Calls auf."
    : "Chatnachrichten dieses Calls werden gespeichert. Ton und Bild werden nicht aufgezeichnet.";
  if (m.ended_ms) return finish("Der Call ist beendet.");
  if (!m.starts_ms) return;
  $("#when").textContent = when(m.starts_ms);
  $("#ics").hidden = false;
  $("#ics").onclick = () => saveCalendar(m, location.origin + "/m/" + token);
  const go = $("#lobby form button"), ahead = m.now - Date.now();
  const check = () => {
    const open = Date.now() + ahead >= m.opens_ms;
    go.disabled = !open;
    go.textContent = open ? "Beitreten" : "Offen ab " + new Date(m.opens_ms).toLocaleString("de", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
    if (!open) setTimeout(check, 5000);
  };
  check();
}, () => finish("Diesen Call gibt es nicht."));
