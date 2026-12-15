// Two participants in two frames; the findings go into the meeting as a chat
// message of a third one, where browser_test.jdb reads them.
const post = async (path, body, key) => (await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", ...(key && { "X-Meet-Key": key }) }, body: JSON.stringify(body) })).json();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms) => { for (const end = Date.now() + ms; Date.now() < end; await pause(200)) if (check()) return true; return false; };

async function enter(token, name) {
  const frame = document.createElement("iframe");
  frame.allow = "camera; microphone; autoplay; display-capture";
  frame.src = "/m/" + token;
  document.body.append(frame);
  await new Promise((r) => { frame.onload = r; });
  const d = frame.contentDocument;
  await until(() => d.querySelector("#terms").textContent, 5000);
  d.querySelector("[name=name]").value = name;
  d.querySelector("[name=consent]").checked = true;
  d.querySelector("#lobby button").click();
  await until(() => !d.querySelector("#call").hidden, 10000);
  return d;
}
const remote = (d) => d.querySelector(".tile:not(.self):not(.claude)");

(async () => {
  const token = new URLSearchParams(location.search).get("token"), found = {};
  const a = await enter(token, "Anna"), b = await enter(token, "Bob");
  for (const [who, d] of [["anna", a], ["bob", b]]) {
    found[who + "_connected"] = await until(() => remote(d)?.dataset.state === "connected", 15000);
    const video = remote(d)?.querySelector("video");
    found[who + "_picture"] = await until(() => video?.videoWidth > 0 && video.currentTime > 0.5, 8000);
    found[who + "_sound"] = !!video?.srcObject.getAudioTracks().some((t) => !t.muted);
  }
  a.querySelector("aside input").value = "Hallo Bob";
  a.querySelector("aside button").click();
  found.chat = await until(() => b.querySelector("#log").textContent.includes("Hallo Bob"), 5000);
  a.querySelector("#screen").click();
  found.screen = await until(() => b.querySelector("#log").textContent.includes("geteilten Bildschirm"), 15000);
  const me = await post("/api/join", { token, name: "Report", consent: true });
  await post("/api/chat", { text: JSON.stringify(found) }, me.key);
  await post("/api/leave", {}, me.key);
})().catch(async (e) => {
  const me = await post("/api/join", { token: new URLSearchParams(location.search).get("token"), name: "Report", consent: true });
  await post("/api/chat", { text: JSON.stringify({ crashed: String(e) }) }, me.key);
});
