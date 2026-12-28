#!/usr/bin/env bash
# Builds the game and keeps it running in the background. After a reboot it starts by itself, gets the
# latest version from GitHub and rebuilds if there's something new.
# Run it again to rebuild and restart. To remove it:
#   systemctl --user disable --now commander-trainer commander-trainer-update
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
root="$PWD"; node="$(command -v node)"; port="${PORT:-5180}"
npm ci --no-fund --no-audit
npm run build
# The update script compares this with the latest version.
git rev-parse HEAD > dist/.built-from 2>/dev/null || true
units="$HOME/.config/systemd/user"
mkdir -p "$units"
cat > "$units/commander-trainer.service" <<UNIT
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
# At boot there's no terminal setup, so this has to say where Node is.
cat > "$units/commander-trainer-update.service" <<UNIT
[Unit]
Description=Update Commander trainer
[Service]
Type=oneshot
WorkingDirectory=$root
Environment=PORT=$port
Environment="PATH=$(dirname "$node"):/usr/local/bin:/usr/bin:/bin"
ExecStart=/usr/bin/env bash scripts/update.sh
TimeoutStartSec=20min
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable commander-trainer commander-trainer-update
systemctl --user restart commander-trainer
# Start at boot, not only after you log in.
loginctl enable-linger "$USER" || echo "Couldn't turn on start-at-boot. Run: sudo loginctl enable-linger $USER"
echo; echo "Running at http://localhost:$port"
