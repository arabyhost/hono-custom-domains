#!/bin/bash
# run.sh <address>: asks a running app about real names
set -eu
for i in $(seq 30); do curl -s -o /dev/null "$1/domains" && break; sleep 1; done
{
  curl -s -G "$1/domains" --data-urlencode 'domain=printer.local' -w ' %{http_code}\n'
  curl -s -G "$1/domains" --data-urlencode 'domain=no-such-name-7c1f0a.com' | grep -oE '"code":"[a-z_]+"'
  curl -s -G "$1/domains" --data-urlencode 'domain=no-such-host.example.org' | grep -oE '"zone":"[a-z.]+"|"code":"[a-z_]+"|"host":"[a-z-]+"'
  curl -s -H 'X-Forwarded-Host: xn--pgbep1f.com' "$1/shop"; echo
} | tee /tmp/names.txt
diff /tmp/names.txt - <<'EXPECTED'
{"error":"private","message":"This name works only inside a private network."} 422
"code":"not_registered"
"zone":"example.org"
"host":"no-such-host"
"code":"no_record"
{"shop":"B"}
EXPECTED
echo "every answer is right"
