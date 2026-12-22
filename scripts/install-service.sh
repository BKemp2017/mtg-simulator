#!/usr/bin/env bash
# Builds the game and keeps it running in the background, including after a reboot.
# Run it again after an update to rebuild and restart. To remove it:
#   systemctl --user disable --now commander-trainer
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
root="$PWD"; node="$(command -v node)"; port="${PORT:-5180}"
npm install --no-fund --no-audit
npm run build
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/commander-trainer.service" <<UNIT
[Unit]
Description=Commander trainer
[Service]
WorkingDirectory=$root
Environment=PORT=$port
ExecStart="$node" server/index.mjs
Restart=on-failure
RestartSec=5
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable commander-trainer
systemctl --user restart commander-trainer
# Start at boot, not only after you log in.
loginctl enable-linger "$USER" || echo "Couldn't turn on start-at-boot. Run: sudo loginctl enable-linger $USER"
echo; echo "Running at http://localhost:$port"
