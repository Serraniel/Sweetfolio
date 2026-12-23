#!/bin/sh
# Writes an nginx `resolver` line from the container's DNS servers, so the
# /proxy/ locations can look up their upstream when a request comes in rather
# than at startup (nginx then also starts without network). nginx.conf includes
# the file; when it is missing, the proxy answers 502 and the app falls back.
set -eu
servers=$(awk '/^nameserver/ { ip = $2; if (ip ~ /:/) ip = "[" ip "]"; printf "%s ", ip }' /etc/resolv.conf 2>/dev/null || true)
if [ -n "$servers" ]; then
	echo "resolver ${servers}valid=300s ipv6=off;" > /tmp/sweetfolio-resolver.conf
fi
