#!/bin/bash
# TechShelf monitor.sh
# Follows this VM's app log, hides personal info (PII), and sends every line
# to the logging VM (10.0.0.40, port 5140).
# Usage: monitor.sh <service to watch> <label for this VM>
#   FE: monitor.sh techshelf-web FE
#   BE: monitor.sh techshelf-api BE

SERVICE="$1"
LABEL="$2"
LOG_SERVER="10.0.0.40"
LOG_PORT="5140"

# Step 1: journalctl follows the app's log live
#         (-f follow, -n 0 only new lines, -o cat just the log text; it already has a timestamp)
# Step 2: sed censors PII before it leaves this VM:
#         search/login values -> [HIDDEN], emails -> [EMAIL-HIDDEN], last 2 parts of IPs -> x.x
# Step 3: the loop sends each line to the logging VM over TCP
journalctl -u "$SERVICE" -f -n 0 -o cat |
  sed -u -E \
    -e 's/(search|q|code|identifier|password)=[^& ]*/\1=[HIDDEN]/g' \
    -e 's/[A-Za-z0-9._+-]+(@|%40)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/[EMAIL-HIDDEN]/g' \
    -e 's/([0-9]{1,3}\.[0-9]{1,3})\.[0-9]{1,3}\.[0-9]{1,3}/\1.x.x/g' |
  while IFS= read -r line; do
    echo "$LABEL $line" > "/dev/tcp/$LOG_SERVER/$LOG_PORT" || echo "Log server unreachable" >&2
  done