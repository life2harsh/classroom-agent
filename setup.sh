#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

[ -f .env ] || { cp .env.example .env; sed -i "s|^CA_HOME=.*|CA_HOME=$HOME/.config/classroom-agent|; s|^QUEUE_TOKEN=.*|QUEUE_TOKEN=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')|" .env; }
set -a; . ./.env; set +a
mkdir -p "$CA_HOME" && chmod 700 "$CA_HOME"

mode=${1:-}
need() { command -v "$1" >/dev/null || { echo "Missing $1: $2"; exit 1; }; }
need docker "https://docs.docker.com/engine/install/"
docker info >/dev/null 2>&1 || { echo "Docker is installed but not usable by $USER (start it, or add yourself to the docker group)"; exit 1; }
if [ "$mode" = "--docker" ]; then
  docker compose build -q
  run() { docker compose run --rm -T agent "$@"; }
else
  need bun "curl -fsSL https://bun.sh/install | bash"
  need git "install it with your package manager"
  need unzip "install it with your package manager"
  bun install --frozen-lockfile --production
  run() { "$@"; }
fi

[ -f "$CA_HOME/client.json" ] || { echo "Download your Google OAuth client (Desktop app) JSON to $CA_HOME/client.json, then run ./setup.sh again. See README."; exit 1; }

if [ ! -s "$CA_HOME/gemini.key" ]; then
  read -rsp "Gemini API key (several keys: separate with spaces): " key; echo
  (umask 077; printf '%s\n' "$key" > "$CA_HOME/gemini.key")
fi

if [ ! -f "$CA_HOME/profile.json" ]; then
  echo "Your details (used on PDFs and the lab file cover):"
  args=()
  for k in name roll batch institute department program term; do read -rp "  $k: " v; args+=("$k" "$v"); done
  run bun -e 'const a = process.argv.slice(1), o = {}; for (let i = 0; i < a.length; i += 2) o[a[i]] = a[i + 1]; await Bun.write(process.env.CA_HOME + "/profile.json", JSON.stringify(o, null, 2))' "${args[@]}"
fi

[ -f "$CA_HOME/token.json" ] || run bun src/auth.ts

for r in python ns2 nodered; do echo "Building runner image $r"; docker build -q -t "classroom-agent/$r:1" "runners/$r" >/dev/null; done

if [ "$mode" = "--docker" ]; then
  docker compose up -d
  echo "Panel: http://$HOST:$PORT/#t=$QUEUE_TOKEN   logs: docker compose logs -f"
elif [ "$mode" = "--service" ]; then
  mkdir -p ~/.config/systemd/user
  cat > ~/.config/systemd/user/classroom-agent.service <<UNIT
[Unit]
Description=classroom-agent
After=network-online.target

[Service]
WorkingDirectory=$PWD
ExecStart=$(command -v bun) src/serve.ts
Restart=on-failure

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now classroom-agent
  loginctl enable-linger "$USER" 2>/dev/null || true
  echo "Running as a user service: journalctl --user -u classroom-agent -f"
else
  echo "Panel: http://$HOST:$PORT/#t=$QUEUE_TOKEN"
  exec bun src/serve.ts
fi
