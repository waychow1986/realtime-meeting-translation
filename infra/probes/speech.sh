#!/usr/bin/env bash
# Probe for dependency "speech" (Azure AI Foundry speech-to-text).
# Reports: reachable, authenticated, and constraints
#   realtime-streaming-stt, language-auto-detection
# Authenticates only with the managed identity (platform-identity, the default when the auth mode is
# not set): the organisation's policy has disabled key authentication, so no key is read (016 TD-1605).
# Pass criterion = the application's path: Entra token -> STS issueToken -> short-lived speech token ->
# real-time WebSocket. When STS refuses the Entra token, a diagnostic handshake with the Entra token sent
# directly to the regional host (with Ocp-Apim-Custom-Domain-Name) tells "STS refuses this identity/role"
# apart from "the identity has no access at all" (016 TD-1612). The diagnostic never satisfies a constraint.
# Never prints secrets or tokens. Uses only bash/curl/jq/openssl/timeout/sed.
set -u

RESULT_PATH="${AIDH_PROBE_RESULT:?AIDH_PROBE_RESULT not set}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

reachable=false
authenticated=false
rt_status=unsatisfied
rt_evidence="not evaluated"
lid_status=unsatisfied
lid_evidence="not evaluated"

write_result() {
  jq -n \
    --argjson reachable "$reachable" \
    --argjson authenticated "$authenticated" \
    --arg rt_status "$rt_status" --arg rt_evidence "$rt_evidence" \
    --arg lid_status "$lid_status" --arg lid_evidence "$lid_evidence" \
    '{reachable: $reachable, authenticated: $authenticated, results: [
        {name: "realtime-streaming-stt", status: $rt_status, evidence: $rt_evidence},
        {name: "language-auto-detection", status: $lid_status, evidence: $lid_evidence}
     ]}' > "$RESULT_PATH"
}

host_of() { # "host:443" -> "host"; "host:8443" -> "host:8443"
  local v="${1#https://}"; v="${v#wss://}"; v="${v%%/*}"
  case "$v" in *:443) echo "${v%:443}";; *) echo "$v";; esac
}

ENDPOINT_HOST="$(host_of "${AIDH_DEP_SPEECH_ENDPOINT:-}")"
STT_HOST="$(host_of "${AIDH_DEP_SPEECH_STT_HOST:-}")"
AUTH_MODE="${AIDH_DEP_SPEECH_AUTH_MODE:-platform-identity}"

if [ -z "$ENDPOINT_HOST" ] || [ -z "$STT_HOST" ]; then
  rt_evidence="ENDPOINT or STT_HOST access field is empty"
  lid_evidence="$rt_evidence"
  write_result; exit 0
fi

# --- Entra token for platform-identity (workload identity, then IMDS) ---
get_entra_token() {
  local scope="https://cognitiveservices.azure.com/.default" tok=""
  if [ -n "${AZURE_FEDERATED_TOKEN_FILE:-}" ] && [ -r "${AZURE_FEDERATED_TOKEN_FILE}" ] \
     && [ -n "${AZURE_CLIENT_ID:-}" ] && [ -n "${AZURE_TENANT_ID:-}" ]; then
    local authority="${AZURE_AUTHORITY_HOST:-https://login.microsoftonline.com/}"
    tok="$(curl -sS --max-time 15 -X POST "${authority%/}/${AZURE_TENANT_ID}/oauth2/v2.0/token" \
      --data-urlencode "client_id=${AZURE_CLIENT_ID}" \
      --data-urlencode "scope=${scope}" \
      --data-urlencode "grant_type=client_credentials" \
      --data-urlencode "client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer" \
      --data-urlencode "client_assertion=$(cat "${AZURE_FEDERATED_TOKEN_FILE}")" 2>/dev/null \
      | jq -r '.access_token // empty' 2>/dev/null)"
  fi
  if [ -z "$tok" ]; then
    local cid=""; [ -n "${AZURE_CLIENT_ID:-}" ] && cid="&client_id=${AZURE_CLIENT_ID}"
    tok="$(curl -sS --max-time 5 -H 'Metadata: true' \
      "http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https://cognitiveservices.azure.com/${cid}" 2>/dev/null \
      | jq -r '.access_token // empty' 2>/dev/null)"
  fi
  printf '%s' "$tok"
}

# WebSocket upgrade on the regional real-time host. $1 = file holding the Authorization header line,
# $2 = path. Prints the HTTP status of the upgrade response (101 = accepted). The response body is discarded.
ws_handshake_with() {
  local code
  code="$(timeout 20 curl -sS --http1.1 -o /dev/null -w '%{http_code}' --max-time 8 \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
    -H "Sec-WebSocket-Key: $(openssl rand -base64 16)" -H "X-ConnectionId: $(openssl rand -hex 16)" \
    -H @"$1" "https://${STT_HOST}$2" 2>/dev/null || true)"
  printf '%s' "${code:-000}"
}

ws_handshake() { # $1 = path ; uses the short-lived STS token
  printf 'Authorization: Bearer %s\n' "$(cat "$WORK/sts.token")" > "$WORK/ws.hdr"
  local code; code="$(ws_handshake_with "$WORK/ws.hdr" "$1")"
  rm -f "$WORK/ws.hdr"
  printf '%s' "$code"
}

# --- 1. Exchange for a short-lived speech token at the STS endpoint ---
HDR_FILE="$WORK/sts.hdr"
case "$AUTH_MODE" in
  platform-identity)
    ENTRA="$(get_entra_token)"
    if [ -z "$ENTRA" ]; then
      reachable=true
      rt_evidence="auth mode platform-identity but no identity token could be obtained in the probe environment"
      lid_evidence="$rt_evidence"
      # still check reachability of the STS host
      code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 -X POST -H 'Content-Length: 0' \
        "https://${ENDPOINT_HOST}/sts/v1.0/issueToken" 2>/dev/null || true)"
      [ "$code" = "000" ] || [ -z "$code" ] && reachable=false
      write_result; exit 0
    fi
    printf 'Authorization: Bearer %s\n' "$ENTRA" > "$HDR_FILE" ;;
  *)
    # credential or any other value: never fall back to a key (FR-016); the value itself is not echoed.
    rt_evidence="auth mode not supported: only platform-identity is accepted"; lid_evidence="$rt_evidence"
    write_result; exit 0 ;;
esac

STS_CODE="$(curl -sS -o "$WORK/sts.token" -w '%{http_code}' --max-time 20 -X POST \
  -H @"$HDR_FILE" -H 'Content-Length: 0' \
  "https://${ENDPOINT_HOST}/sts/v1.0/issueToken" 2>/dev/null || true)"

if [ -z "$STS_CODE" ] || [ "$STS_CODE" = "000" ]; then
  rt_evidence="STS endpoint did not respond"; lid_evidence="$rt_evidence"
  write_result; exit 0
fi
reachable=true
if [ "$STS_CODE" != "200" ] || [ ! -s "$WORK/sts.token" ]; then
  # Error code only (e.g. PermissionDenied); the response body is never copied as a whole.
  sts_err="$(jq -r '.error.code // empty' "$WORK/sts.token" 2>/dev/null | tr -cd 'A-Za-z0-9_-' | cut -c1-40)"
  rm -f "$WORK/sts.token"
  # Diagnostic only: Entra token sent directly to the regional real-time host.
  diag="$(ws_handshake_with "$HDR_FILE" "/speech/universal/v2?Ocp-Apim-Custom-Domain-Name=${ENDPOINT_HOST}")"
  rm -f "$HDR_FILE"
  rt_evidence="STS issueToken returned HTTP ${STS_CODE}${sts_err:+ (${sts_err})}; diagnostic: universal/v2 with the Entra token sent directly returned HTTP ${diag}"
  if [ "$diag" = "101" ]; then
    rt_evidence="${rt_evidence} -> the identity can use real-time STT but STS refuses to exchange its Entra token (role lacks the STS token operation)"
  fi
  lid_evidence="$rt_evidence"
  write_result; exit 0
fi
rm -f "$HDR_FILE"
authenticated=true
# Stated in every evidence so the platform probe shows the STS exchange itself succeeded (016 D-1, H-6).
STS_OK="STS issueToken returned HTTP 200 for the managed identity's Entra token"

# --- 2. WebSocket upgrade on the real-time endpoints with the short-lived token ---

RT_CODE="$(ws_handshake '/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=simple')"
if [ "$RT_CODE" = "101" ]; then
  rt_status=satisfied
  rt_evidence="${STS_OK}; real-time conversation recognition WebSocket accepted the short-lived token (HTTP 101 Switching Protocols)"
else
  rt_evidence="${STS_OK}; real-time recognition WebSocket upgrade returned HTTP ${RT_CODE}"
fi

LID_CODE="$(ws_handshake '/speech/universal/v2')"
if [ "$LID_CODE" = "101" ]; then
  lid_status=satisfied
  lid_evidence="${STS_OK}; universal/v2 endpoint (continuous language identification) accepted the short-lived token (HTTP 101 Switching Protocols)"
else
  lid_evidence="${STS_OK}; universal/v2 WebSocket upgrade returned HTTP ${LID_CODE}"
fi

write_result
exit 0
