# classroom-agent

Clears your Google Classroom lab backlog. For every pending assignment it:

1. **tracks** it (Classroom API, every 30 minutes),
2. **reads** the brief and attachments (PDF, Docs, Slides, Office files, zips),
3. **drafts** answers with Gemini,
4. **runs** the code in throwaway Docker containers (C, C++, Python, shell, Node-RED, ns-2, MongoDB, MQTT; Android apps on a GitHub Actions emulator),
5. **fixes** whatever failed and re-runs it,
6. **typesets** a PDF with the code, real output and screenshots (typst),
7. waits for **you** to approve it in the panel,
8. **submits** it from your own Classroom tab via a small Chrome extension.

It can also compile a whole course into one **lab file** (cover, index, every assignment you submitted) and send **chat alerts** with the PDF attached.

Nothing is submitted without your approval. Check your course's rules before you use it.

## What you need

- Linux with Docker (generated code only ever runs inside containers)
- A Google account that is in the Classroom courses
- A free Gemini API key
- Chrome or any Chromium browser for the extension
- One of: [Bun](https://bun.sh), Docker Compose, or Nix

## 1. Google Cloud (one time, about 5 minutes)

1. Open <https://console.cloud.google.com/>, create a project.
2. **APIs & Services → Library**: enable **Google Classroom API** and **Google Drive API**.
3. **APIs & Services → OAuth consent screen**: user type **External**, fill the app name and your email, add your own Google account under **Test users**.
4. **Credentials → Create credentials → OAuth client ID → Desktop app**. Download the JSON.
5. Save it as `client.json` in your data folder (`~/.config/classroom-agent/` by default):
   ```sh
   mkdir -p ~/.config/classroom-agent && mv ~/Downloads/client_secret_*.json ~/.config/classroom-agent/client.json
   ```

While the consent screen is in **Testing**, Google expires your login after 7 days. To avoid that, press **Publish app** on the consent screen. You'll see a "Google hasn't verified this app" warning when you sign in; click **Advanced → Go to (app name)**. That's fine for an app only you use.

## 2. Gemini key

Create one at <https://aistudio.google.com/apikey>. The free tier is limited per project per day, so keys from several projects stretch it further. The setup script asks for them.

## 3. Run it

Pick one.

**Script (Bun on the host)**
```sh
git clone https://github.com/life2harsh/classroom-agent && cd classroom-agent
./setup.sh            # runs in the foreground
./setup.sh --service  # or: install as a systemd user service
```

**Docker Compose**
```sh
git clone https://github.com/life2harsh/classroom-agent && cd classroom-agent
./setup.sh --docker
```
The container uses the host's Docker socket to start the sandbox containers, and mounts your data folder at the same path so those containers can see it. Anything with that socket is effectively root on the host; only run it on a machine you trust.

**Nix**
```sh
nix run github:life2harsh/classroom-agent          # starts the server
nix run github:life2harsh/classroom-agent -- auth  # Google sign-in
nix develop                                        # shell with bun, typst, docker client
```
Put `client.json`, `gemini.key` (keys separated by spaces) and `profile.json` (copy `profile.example.json`) in `~/.config/classroom-agent/` yourself, and build the runner images once:
```sh
for r in python ns2 nodered; do docker build -t classroom-agent/$r:1 runners/$r; done
```

The script prints the panel link: `http://127.0.0.1:7878/#t=<QUEUE_TOKEN>`.

## 4. Chrome extension

1. `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick the `ext/` folder.
2. Open the extension popup → settings: server URL (`http://127.0.0.1:7878`) and the `QUEUE_TOKEN` from `.env`.
3. Stay signed in to classroom.google.com. The popup shows the server and Classroom status, the approved items, and a **Submit** button.

Submission goes through your browser session on purpose: the Classroom API only lets the app that created an assignment accept submissions, so a third-party app can't turn work in for you.

## 5. Daily use

1. In the panel, open **Tracked courses** and tick the courses you want.
   Each course shows how many assignments were posted, how many you've turned in, and what's still pending or overdue.
2. Press **Draft** on an assignment. Each one takes a few minutes; Android ones take 6–10.
3. Open the PDF, then **Approve**, **Redo** or **Reject**.
4. Click **Submit** in the extension popup.

## Optional

### Android assignments

Apps are built and run on a free GitHub Actions emulator (Java only), with screenshots taken from a scripted UI walk.

1. Create a **private** GitHub repo **with a README** (it needs a `main` branch).
2. Create a fine-grained token for just that repo with **Contents: read and write** and **Actions: read**.
3. Save `~/.config/classroom-agent/github.json`:
   ```json
   { "token": "github_pat_…", "repo": "you/classroom-agent-android" }
   ```

Each run pushes a `run/…` branch, waits for the workflow in `runners/android`, pulls the results and deletes the branch.

### Lab file

The **Lab file** card in each course tab builds one PDF: a cover (institute, department, course name and code, teachers, your details), an index with page numbers, then every assignment in posting order. It uses what you submitted, and falls back to the agent's PDF. Course name, code and teachers fill themselves in; edit them before you build.

- `profile.json` supplies your details (`name`, `roll`, `batch`, `institute`, `department`, `program`, `term`).
- Add your institute's logo as `logo.png` and any fonts as `fonts/*.ttf` in the data folder.
- **Send to review as this** sets the lab file as the PDF for the "Lab file" assignment, so you can approve and submit it like any other.

### Chat alerts and commands

Set `WA_NOTIFY_URL` (and `WA_NOTIFY_TOKEN`) and the agent sends `POST {text, pdf?, name?}` (PDF as base64) when a draft is ready or fails, when a new assignment shows up, and after each submission. A bot can relay your replies to `POST /api/wa {"text": "list"}` (same bearer token as the panel) and send back the text response. Commands: `stats`, `list`, `list all`, `draft N`, `redo N`, `approve N`, `reject N`, `pdf N`, `sync`.

### Local Model Evaluation Harness

The project includes an evaluation harness in `eval/` supporting ~30 realistic assignment briefs covering C programming, Python with services, Node-RED, Tcl, and Mathematics.

#### Preparing Ollama or Llama-server
1. Install Ollama (<https://ollama.com>) or llama-server.
2. Pull required local models:
   ```sh
   ollama pull qwen2.5-coder:7b-instruct-q4_K_M
   ollama pull qwen2.5-coder:14b-instruct-q4_K_M
   ollama pull llama3.1:8b-instruct
   ```
3. Start local server:
   ```sh
   ollama serve
   ```

#### Configuring Local Model Providers
Configure via environment variables:
- `EVAL_PROVIDER=openai` (or `gemini`)
- `EVAL_MODEL=qwen2.5-coder:7b-instruct-q4_K_M`
- `EVAL_API_BASE=http://localhost:11434/v1`
- `EVAL_THRESHOLD=70` (minimum pass-rate percentage required for automatic review status)

#### Running Evaluations
- Run local model evaluation:
  ```sh
  bun eval/run.ts --provider openai --model qwen2.5-coder:7b-instruct-q4_K_M
  ```
- Run Gemini evaluation:
  ```sh
  bun eval/run.ts --provider gemini --model gemini-3.5-flash
  ```

#### Evaluation Metrics & Reports
Generated reports are saved as `eval/report-<model>.md` containing a metrics table:
- **Compile/run pass rate**: Percentage of briefs successfully compiled or executed.
- **Judge pass rate**: Percentage of briefs passing correctness evaluation.
- **Average fix iterations**: Average number of fix-loop iterations.
- **Wall time**: Total and average execution time.
- **Peak RAM**: Maximum observed memory usage.

#### Reliability Thresholds
Models must meet or exceed the configurable `EVAL_THRESHOLD` (default 70%) to automatically mark assignments as `review`. Assignments processed by models below this threshold or without a valid evaluation report are marked as `review (unverified)`. Gemini models are backward-compatible and always trusted.

## Reference

Data folder (`CA_HOME`, default `~/.config/classroom-agent`):

| File | What |
| --- | --- |
| `client.json` | Google OAuth desktop client |
| `token.json` | your Google login (created by `bun src/auth.ts`) |
| `gemini.key` | one or more Gemini keys |
| `profile.json` | your details for PDFs |
| `github.json` | optional, Android runner |
| `logo.png`, `fonts/` | optional, lab file cover |
| `agent.db` | state |
| `briefs/`, `runs/`, `labfiles/` | downloads and generated PDFs |

Environment (`.env`, see `.env.example`): `CA_HOME`, `QUEUE_TOKEN`, `HOST`, `PORT`, `CONCURRENCY`, `GEMINI_MODELS`, `AUTH_PORT`, `WA_NOTIFY_URL`, `WA_NOTIFY_TOKEN`.

Signing in again (new scopes, or a different account): `bun src/auth.ts`. If the new account can't see your tracked courses, the old login is put back. On a headless server, set `AUTH_PORT=8765`, run `ssh -L 8765:127.0.0.1:8765 server` from your laptop, and open the printed link there.

## License

MIT
