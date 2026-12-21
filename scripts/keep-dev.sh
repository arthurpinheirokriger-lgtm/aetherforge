#!/bin/sh
# Restarts the Folio dev server when :8080 stops answering.
# Every half hour, pushes saved model progress to GitHub.
cd /workspace
n=0
while true; do
  if ! curl -sf -o /dev/null --max-time 2 http://127.0.0.1:8080/; then
    for p in /proc/[0-9]*; do
      cmd=$(tr "\0" " " < "$p/cmdline" 2>/dev/null || true)
      case "$cmd" in
        *vite\ dev*) kill "$(basename "$p")" 2>/dev/null || true ;;
      esac
    done
    sleep 1
    npm run dev >>/tmp/app-startup.log 2>&1 &
    i=0
    while [ "$i" -lt 30 ]; do
      curl -sf -o /dev/null --max-time 1 http://127.0.0.1:8080/ && break
      i=$((i + 1))
      sleep 1
    done
  fi
  n=$((n + 1))
  if [ "$n" -ge 120 ]; then
    n=0
    sh /workspace/scripts/push-avancos.sh >>/tmp/keep-dev.log 2>&1 || true
  fi
  sleep 15
done
