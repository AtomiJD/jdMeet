// What home.js and call.js share: dates, mails and calendar files.

const HOUR = 3600000;

function when(ms) {
  return new Date(ms).toLocaleString("de", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
}

function mail(subject, text) {
  location.href = "mailto:?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(text.replace(/\n/g, "\r\n"));
}

function download(name, type, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "jdMeet";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// An iCalendar file with one hour from the start and a reminder. Lines are
// folded to at most 75 bytes, as RFC 5545 asks.
function calendar(m, link) {
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, "");
  const text = (s) => s.replace(/[\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
  const fold = (line) => {
    const out = [""];
    let size = 0;
    for (const c of line) {
      const n = new TextEncoder().encode(c).length;
      if (size + n > 73) { out.push(" "); size = 1; }
      out[out.length - 1] += c;
      size += n;
    }
    return out.join("\r\n");
  };
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//jdMeet//DE", "METHOD:PUBLISH", "BEGIN:VEVENT",
    "UID:" + link.split("/").pop() + "@jdmeet", "DTSTAMP:" + stamp(Date.now()),
    "DTSTART:" + stamp(m.starts_ms), "DTEND:" + stamp(m.starts_ms + HOUR),
    "SUMMARY:" + text(m.title), "LOCATION:" + text(link), "DESCRIPTION:" + text("Videocall im Browser: " + link),
    "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + text(m.title), "TRIGGER:-PT10M", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", ""].map(fold).join("\r\n");
}
const saveCalendar = (m, link) => download(m.title + ".ics", "text/calendar", calendar(m, link));
