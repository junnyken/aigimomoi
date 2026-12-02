#!/bin/sh
set -eu

export API_PORT="${API_PORT:-${PORT:-3000}}"
export API_URL="${API_URL:-https://angimom-cobalt.vibe.tinhgon.xyz/}"

if [ -n "${COBALT_API_KEY:-}" ]; then
  KEYS_FILE="/tmp/cobalt-keys.json"
  node -e '
    const fs = require("node:fs");
    const key = (process.env.COBALT_API_KEY || "").trim();
    const payload = {
      [key]: {
        name: "angimom",
        limit: 120,
        allowedServices: ["facebook", "tiktok", "instagram", "youtube"]
      }
    };
    fs.writeFileSync("/tmp/cobalt-keys.json", JSON.stringify(payload, null, 2), { mode: 0o600 });
  '
  export API_AUTH_REQUIRED="1"
  export API_KEY_URL="file://${KEYS_FILE}"
fi

if [ "$#" -gt 0 ]; then
  exec "$@"
fi

if [ -f "src/cobalt.js" ]; then
  exec node src/cobalt.js
elif [ -f "src/cobalt" ]; then
  exec node src/cobalt
elif [ -f "api/src/cobalt.js" ]; then
  exec node api/src/cobalt.js
elif [ -f "cobalt.js" ]; then
  exec node cobalt.js
else
  exec npm start
fi
