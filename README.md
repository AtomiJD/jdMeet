# jdMeet

Self-hosted video calls in the browser for up to six people, with Claude as a
visible participant. Claude follows the transcript and the shared screen,
answers when addressed by name, and writes the minutes. Guests need a link and
a browser, nothing else. Server and bridge are written in
[jdBasic](https://github.com/AtomiJD/jdBasic). The pages are in German.

| File | What it is |
|------|------------|
| `meet.jdb` | The server: hosts, invitation links, WebRTC signals, the record. Built on `JDWEB` and SQLite. |
| `bridge.jdb` | Connects Claude: speech clips to text through a whisper server, live answers and minutes through the Claude CLI, the archive. |
| `start.jdb` | Runs server, whisper and bridge on one machine, for trying out. |
| `deploy/` | Example configuration and the scripts that roll out. |
| `static/` | The pages. JavaScript, because WebRTC, camera and microphone exist only there. |
| `meet_test.jdb` | The server over HTTP, 62 checks. |
| `browser_test.jdb` | A call between two participants in a real Chrome with a simulated camera. |

## Try it on one machine

Needed: jdBasic 1.4 with its `lib` folder, a `whisper-server` of
[whisper.cpp](https://github.com/ggml-org/whisper.cpp) with a model and the
silero VAD model, and a signed-in [Claude Code](https://claude.com/claude-code).

```
export JDBASIC_PATH=<jdBasic>/lib
export WHISPER_SERVER=<path>/whisper-server
export WHISPER_MODEL=<path>/ggml-large-v3-turbo-q5_0.bin
export WHISPER_VAD=<path>/ggml-silero-v5.1.2.bin
cd <this folder>
jdBasic <full path>/start.jdb
```

Open http://127.0.0.1:8130; the first sign-in creates the host account. The
spoken language is set in `bridge.json` and in the `-l` option of whisper.

Tests: `jdBasic meet_test.jdb`, and `jdBasic <full path>/browser_test.jdb` with
Chrome (`CHROME` names the program).

## Run it for others

Two machines: a small public server for the pages, the signals and the relay,
and a **worker** with a graphics card for whisper and Claude. The worker opens
an SSH tunnel to the server, so nothing has to be opened where it stands.

The files in `deploy/` are examples. Replace `meet.example.org` and
`203.0.113.10` with your name and address.

**Server**

| Part | Where |
|------|-------|
| App | `/opt/jdmeet` with the `jdBasic` program and an empty folder `static`, owned by root; service `jdmeet`, user `jdmeet` |
| Data | `/var/lib/jdmeet`, readable by the service only |
| Keys | `/etc/jdmeet.env`, root only: `MEET_WORKER_KEY` and `MEET_TURN_SECRET`, two long random values |
| Web | nginx: `nginx-acme.conf` for the certificate, then `nginx-site.conf`, and `nginx-ratelimit.conf` in `conf.d` |
| Tunnel | user `meettunnel` with `sshd-tunnel.conf`; the worker's public key in `/etc/ssh/jdmeet_tunnel_keys`, owned by root |
| Relay | coturn with `turnserver.conf` and `coturn-hardening.conf`; ports 3478 tcp and udp, 49200-49399 udp |

`MEET_HOST=user@address JDBASIC_LIB=<jdBasic>/lib ./deploy/deploy.sh` rolls out
the app: it runs the tests on the server first and goes back when the new
version does not answer.

The first host account: `make_host.jdb` at home makes a password and its hash,
`add_host.jdb` on the server, as user `jdmeet`, stores the hash. This host
manages the others on the start page, with links that work once, for seven days.

**Worker**, all in `~/jdmeet`

| What | Where |
|------|-------|
| whisper.cpp, built with CUDA | `whisper.cpp/build/bin/whisper-server` |
| The two models | `models/` |
| jdBasic | `jdbasic` |
| Claude Code, signed in | `npm install --prefix ~/jdmeet/claude @anthropic-ai/claude-code` |
| The key of the bridge | `worker.env`, mode 600: `MEET_WORKER_KEY=...` |
| The key of the tunnel | `~/.ssh/jdmeet_tunnel`; the server must be in `known_hosts` |

`WORKER_HOST=user@address JDBASIC_LIB=<jdBasic>/lib ./deploy/worker/install.sh`
puts the bridge and the user services there. Once, on the worker:
`systemctl --user enable --now jdmeet-whisper jdmeet-tunnel jdmeet-bridge`, and
`loginctl enable-linger` so that they start with the machine. Run one worker
only; two would answer twice.

While the worker is off, calls go on without Claude, and their record waits on
the server.

Limits: the relay speaks plain TURN on port 3478, so a network that lets out
nothing but port 443 may block it. A meeting stores up to 600 MB.

## Calls with a date

A call without a date is open at once, its link is valid for seven days. With a
date, up to a year ahead, guests join from 15 minutes before, the host at any
time. It ends when everyone has been away for two hours, at the latest a day
after the date. The page opens the mail program with a finished invitation;
the server sends no mail and learns no address. Guests take the date into their
calendar from the page of the call.

The minutes go back to the host of the call, who finds them on the start page
for 90 days, with the transcript, or removes them. The whole record with sound
and pictures stays in the archive of the worker only for the hosts under "keep" in
`deploy/worker/bridge.json`; of the calls of other hosts nothing is stored there.

## How it works

- Sound and picture go directly between the browsers (WebRTC mesh). The
  server passes the signals on; pages poll it with `/api/sync`.
- Each page cuts its own microphone into phrases, so every line of the
  transcript has its speaker. A shared screen is stored as a picture when it
  changes.
- A line that contains "Claude" is a question. The browser reads the answer
  aloud and sends no phrase that overlaps with it.
- An ended call becomes `archive/call-NNNN/`: `transcript.md`, `minutes.md`,
  `record.json`, the clips and the pictures.

## Rules it keeps

- Nobody joins without agreeing to the record. The time of consent is stored.
  A call created without Claude stores chat only.
- Guests supply what Claude reads, so the Claude process runs without tools,
  MCP servers and user settings. Its answers are text and nothing else.
- Joining needs the link; the bridge routes need `MEET_WORKER_KEY`.
- With `"secure": true` nobody claims an account by signing in. `/worker` is not
  reachable through the web, only through the tunnel.
- What was said, shown and written, except the minutes, leaves the server once the call is
  archived, or at its end when Claude was not in it.

## License

MIT, see `LICENSE`. The font Fira Code has its own license, see
`static/firacode-LICENSE.txt`.
