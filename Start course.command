#!/bin/bash
# Serves the course on http://localhost:8765 and opens it in your browser.
# Browsers block the course's modules when opened straight from a file, so it needs this small local server.
cd "$(dirname "$0")" || exit 1
PORT=8765
if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 was not found. Install it with: xcode-select --install"
  read -r -p "Press Return to close."; exit 1
fi
( sleep 1; open "http://localhost:$PORT/#m1-s1" ) &
echo "Course running at http://localhost:$PORT  (press Ctrl+C to stop)"
python3 -m http.server "$PORT" --bind 127.0.0.1
