const $ = (s) => document.querySelector(s);

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  return { status: r.status, data: await r.json().catch(() => ({ error: "Der Server antwortet gerade nicht." })) };
}

function button(text, action, kind = "") {
  const b = document.createElement("button");
  b.textContent = text;
  b.className = kind;
  b.onclick = () => action(b);
  return b;
}
// A button that acts on the second press.
function careful(text, action) {
  return button(text, (b) => {
    if (b.dataset.armed) return action();
    b.dataset.armed = "1";
    b.textContent = "Wirklich?";
    b.className = "danger";
    setTimeout(() => { delete b.dataset.armed; b.textContent = text; b.className = ""; }, 4000);
  });
}
const copier = (label, text) => button(label, async (b) => {
  try { await navigator.clipboard.writeText(text); b.textContent = "Kopiert"; setTimeout(() => { b.textContent = label; }, 2000); } catch { b.replaceWith(text); }
});
function row(kind, title, note, ...buttons) {
  const box = document.createElement("div"), text = document.createElement("div"), small = document.createElement("small");
  box.className = kind;
  small.textContent = note;
  text.append(title, small);
  box.append(text, ...buttons);
  return box;
}

// ---- calls ----

function invitation(m, link) {
  return `Hallo,\n\nich lade dich zu einem Videocall ein.\n\nThema: ${m.title}\n` +
    (m.starts_ms ? `Termin: ${when(m.starts_ms)}\n` : "") + `Link: ${link}\n\n` +
    "Der Call läuft im Browser, am besten in Chrome oder Edge. Du brauchst kein Konto und musst nichts installieren." +
    (m.starts_ms ? " Ab 15 Minuten vorher kannst du beitreten. Auf der Seite kannst du den Termin auch in deinen Kalender übernehmen." : "") +
    (m.claude ? "\n\nClaude, eine KI, nimmt teil und schreibt das Protokoll. Beim Beitreten wirst du um dein Einverständnis gebeten." : "") + "\n";
}

function meeting(m) {
  const link = location.origin + "/m/" + m.token, time = m.starts_ms || m.created_ms;
  if (m.ended_ms) {
    const state = m.minutes ? "beendet, Protokoll liegt 90 Tage bereit" : m.claude && !m.archived ? "beendet, Protokoll folgt" : "beendet";
    return row("meeting ended", m.title, when(time) + " - " + state, ...(m.minutes ? [button("Protokoll", () => minutes(m), "cyan")] : []),
      careful("Löschen", async () => { await api("/api/meetings/end", { token: m.token, remove: true }); show(); }));
  }
  return row("meeting", m.title, (m.starts_ms ? "Termin: " : "Sofort-Call, angelegt ") + when(time),
    button("Beitreten", () => { location.href = link; }, "cyan"),
    button("Per E-Mail einladen", () => mail((m.starts_ms ? "Einladung: " : "Videocall: ") + m.title, invitation(m, link))),
    copier("Einladung kopieren", invitation(m, link)), copier("Link kopieren", link),
    ...(m.starts_ms ? [button("Kalenderdatei", () => saveCalendar(m, link)), button("Verschieben", () => move(m))] : []),
    careful(m.starts_ms > Date.now() ? "Absagen" : "Beenden", async () => { await api("/api/meetings/end", { token: m.token }); show(); }));
}

// The form for a new call also changes the title and date of an existing one.
let moving = null;
function move(m) {
  const form = $("#create");
  moving = m;
  form.reset();
  if (m) {
    form.title.value = m.title;
    form.date.value = new Date(m.starts_ms - new Date(m.starts_ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    form.date.focus();
  }
  form.date.required = form.claude.disabled = !!m;
  form.querySelector(".main").textContent = m ? "Termin speichern" : "Call anlegen";
  $("#keepdate").hidden = !m;
  $("#datenote").textContent = m ? "Der Link bleibt gleich. Schick die Einladung danach noch einmal, damit alle den neuen Termin haben." : "Ohne Termin ist der Call sofort offen.";
  $("#home>.error").textContent = "";
}
$("#keepdate").onclick = () => move(null);

async function minutes(m) {
  const { data } = await api("/api/meeting/" + m.token);
  if (!data.minutes) return show();
  $("#minutes pre").textContent = data.minutes;
  $("#save").onclick = () => download("Protokoll " + m.title + ".md", "text/markdown", data.minutes);
  $("#savetext").hidden = !data.transcript;
  $("#savetext").onclick = () => download("Transkript " + m.title + ".md", "text/markdown", data.transcript);
  $("#minutes").showModal();
}
$("#close").onclick = () => $("#minutes").close();

async function show() {
  const { status, data } = await api("/api/meetings");
  if (status !== 200 && status !== 401) { $("#home>.error").textContent = data.error; return; }
  $("#login").hidden = status !== 401;
  $("#home").hidden = status === 401;
  if (status === 401) return;
  $("#whoami").textContent = data.name;
  $("#bridge").textContent = data.claude_online ? "Claude ist bereit." : data.hosts
    ? "Claude ist nicht verbunden: Läuft die Bridge?"
    : "Claude ist gerade nicht verbunden. Calls gehen trotzdem, das Protokoll kommt dann später.";
  const order = (a, b) => !!a.ended_ms - !!b.ended_ms || (a.ended_ms ? b.ended_ms - a.ended_ms : (a.starts_ms || a.created_ms) - (b.starts_ms || b.created_ms));
  $("#list").replaceChildren(...data.meetings.sort(order).map(meeting));
  $("#hosts").hidden = !data.hosts;
  $("#hostlist").replaceChildren(...(data.hosts || []).map((h) => row(h.active ? "meeting" : "meeting ended", h.name, h.active ? "kann Calls anlegen" : "eingeladen, hat noch kein Passwort gewählt",
    button(h.active ? "Neues Passwort" : "Neuer Link", () => inviteHost(h.name)),
    careful("Entfernen", async () => { await api("/api/hosts/remove", { name: h.name }); $("#hostlink").replaceChildren(); show(); }))));
}

$("#create").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target, body = { title: form.title.value, claude: form.claude.checked };
  if (form.date.value) body.starts_ms = String(new Date(form.date.value).getTime());
  if (moving) body.token = moving.token;
  const { status, data } = await api("/api/meetings", body);
  $("#home>.error").textContent = status === 422 ? "Der Termin muss in der Zukunft und im nächsten Jahr liegen." : data.error || "";
  if (!data.error) { move(null); show(); }
};

// ---- hosts ----

async function inviteHost(name) {
  const { status, data } = await api("/api/hosts", { name });
  $("#hosts .error").textContent = status === 409 ? "Dieser Name geht nicht." : data.error || "";
  if (data.error) return;
  // Behind the #, the key in the link is never sent to a server or logged.
  const link = location.origin + "/#einladung=" + data.token + "&name=" + encodeURIComponent(data.name);
  const text = `Hallo ${data.name},\n\nmit jdMeet kannst du eigene Videocalls anlegen. Öffne diesen Link und wähle ein Passwort:\n\n${link}\n\n` +
    `Der Link gilt 7 Tage und nur einmal, bitte gib ihn nicht weiter. Danach meldest du dich hier an:\n${location.origin}\nDein Name dort: ${data.name}\n\n` +
    "So lädst du zu einem Call ein: Thema und Termin eintragen, \"Call anlegen\", dann \"Per E-Mail einladen\".\n";
  $("#hostlink").replaceChildren(row("meeting fresh", "Link für " + data.name, "Wird nur jetzt angezeigt. Gilt 7 Tage und nur einmal.",
    button("Per E-Mail senden", () => mail("Dein Zugang zu jdMeet", text), "cyan"), copier("Text kopieren", text)));
  show();
}
$("#hosts form").onsubmit = (e) => {
  e.preventDefault();
  inviteHost(e.target.name.value.trim());
  e.target.reset();
};

// ---- signing in ----

$("#login form").onsubmit = async (e) => {
  e.preventDefault();
  const { status, data } = await api("/api/login", Object.fromEntries(new FormData(e.target)));
  $("#login .error").textContent = status === 429 ? "Zu viele Versuche, bitte eine Minute warten." : data.error ? "Anmeldung fehlgeschlagen." : "";
  if (!data.error) { e.target.reset(); show(); }
};
$("#logout").onclick = async () => { await api("/api/logout", {}); show(); };

function welcome(fragment) {
  const form = $("#welcome form");
  $("#welcome").hidden = false;
  form.elements.name.value = fragment.get("name") || "";
  form.onsubmit = async (e) => {
    e.preventDefault();
    const password = form.password.value, error = $("#welcome .error");
    if (password !== form.again.value) { error.textContent = "Die Passwörter sind verschieden."; return; }
    const { status, data } = await api("/api/login", { invite: fragment.get("einladung"), password });
    if (data.error) {
      error.textContent = { 410: "Dieser Link gilt nicht mehr. Bitte lass dir einen neuen schicken.", 422: "Das Passwort braucht mindestens 12 Zeichen.", 429: "Zu viele Versuche, bitte eine Minute warten." }[status] || "Das hat nicht geklappt.";
      return;
    }
    await api("/api/login", { name: data.name, password });
    history.replaceState(null, "", "/");
    $("#welcome").hidden = true;
    show();
  };
}
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.has("einladung")) welcome(fragment); else show();
addEventListener("focus", () => { if (!$("#home").hidden && !$("#minutes").open && !document.querySelector("[data-armed]")) show(); });
addEventListener("hashchange", () => location.reload());
