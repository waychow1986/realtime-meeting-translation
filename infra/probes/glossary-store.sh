#!/usr/bin/env bash
# Probe for dependency "glossary-store" (Azure Storage blob container holding the team glossary).
# Checks, with the access fields and auth mode the app will use:
#   reachable     : the blob endpoint answers HTTPS
#   authenticated : a small probe blob can be written, read back and deleted in CONTAINER
#                   (the app needs read + conditional write on blob "glossary.json")
# No constraints are declared, so "results" is empty.
# The probe never touches "glossary.json" and never prints keys, tokens or blob content.
set -u

RESULT_PATH="${AIDH_PROBE_RESULT:?AIDH_PROBE_RESULT not set}"

python3 -I - "$RESULT_PATH" <<'PY'
import base64, hashlib, hmac, json, os, sys, time, uuid
import urllib.error, urllib.parse, urllib.request
from email.utils import formatdate

result_path = sys.argv[1]
result = {"reachable": False, "authenticated": False, "results": []}


def finish():
    with open(result_path, "w", encoding="utf-8") as fh:
        json.dump(result, fh)
    sys.exit(0)


def host_of(value):
    v = (value or "").strip()
    for prefix in ("https://", "http://"):
        if v.startswith(prefix):
            v = v[len(prefix):]
    v = v.split("/")[0]
    return v[:-4] if v.endswith(":443") else v


host = host_of(os.environ.get("AIDH_DEP_GLOSSARY_STORE_ENDPOINT"))
account = (os.environ.get("AIDH_DEP_GLOSSARY_STORE_ACCOUNT") or "").strip()
container = (os.environ.get("AIDH_DEP_GLOSSARY_STORE_CONTAINER") or "").strip()
mode = (os.environ.get("AIDH_DEP_GLOSSARY_STORE_AUTH_MODE") or "credential").strip()
key = (os.environ.get("AIDH_DEP_GLOSSARY_STORE_KEY") or "").strip()
VERSION = "2023-11-03"

if not host or not container:
    finish()


def request(method, path, query=None, body=b"", headers=None, auth=None, timeout=15):
    """Returns the HTTP status, or None when the endpoint could not be reached."""
    query = query or {}
    url = f"https://{host}{path}" + (("?" + urllib.parse.urlencode(query)) if query else "")
    hdrs = {"x-ms-version": VERSION, "x-ms-date": formatdate(usegmt=True)}
    hdrs.update(headers or {})
    if body:
        hdrs["Content-Length"] = str(len(body))
    if auth:
        hdrs["Authorization"] = auth(method, path, query, hdrs)
    req = urllib.request.Request(url, data=body if body else None, method=method, headers=hdrs)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp.read()
            return resp.status
    except urllib.error.HTTPError as err:
        return err.code
    except Exception:
        return None


def shared_key(method, path, query, hdrs):
    canon_headers = "".join(
        f"{k.lower()}:{hdrs[k].strip()}\n" for k in sorted(hdrs, key=str.lower) if k.lower().startswith("x-ms-")
    )
    canon_resource = f"/{account}{path}" + "".join(f"\n{k.lower()}:{query[k]}" for k in sorted(query))
    get = lambda name: hdrs.get(name, "")
    string_to_sign = "\n".join([
        method, get("Content-Encoding"), get("Content-Language"), get("Content-Length"), get("Content-MD5"),
        get("Content-Type"), "", get("If-Modified-Since"), get("If-Match"), get("If-None-Match"),
        get("If-Unmodified-Since"), get("Range"),
    ]) + "\n" + canon_headers + canon_resource
    digest = hmac.new(base64.b64decode(key), string_to_sign.encode("utf-8"), hashlib.sha256).digest()
    return f"SharedKey {account}:{base64.b64encode(digest).decode()}"


def entra_token():
    scope = "https://storage.azure.com/.default"
    token_file = os.environ.get("AZURE_FEDERATED_TOKEN_FILE")
    client_id = os.environ.get("AZURE_CLIENT_ID")
    tenant = os.environ.get("AZURE_TENANT_ID")
    if token_file and client_id and tenant and os.access(token_file, os.R_OK):
        authority = (os.environ.get("AZURE_AUTHORITY_HOST") or "https://login.microsoftonline.com/").rstrip("/")
        with open(token_file, encoding="utf-8") as fh:
            assertion = fh.read().strip()
        data = urllib.parse.urlencode({
            "client_id": client_id, "scope": scope, "grant_type": "client_credentials",
            "client_assertion_type": "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            "client_assertion": assertion,
        }).encode()
        try:
            with urllib.request.urlopen(f"{authority}/{tenant}/oauth2/v2.0/token", data=data, timeout=15) as resp:
                tok = json.load(resp).get("access_token")
                if tok:
                    return tok
        except Exception:
            pass
    params = {"api-version": "2018-02-01", "resource": "https://storage.azure.com/"}
    if client_id:
        params["client_id"] = client_id
    req = urllib.request.Request(
        "http://169.254.169.254/metadata/identity/oauth2/token?" + urllib.parse.urlencode(params),
        headers={"Metadata": "true"},
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return json.load(resp).get("access_token")
    except Exception:
        return None


# Reachability: any HTTP answer from the blob endpoint (an anonymous request is answered with 4xx).
if request("GET", f"/{container}", {"restype": "container"}) is None:
    finish()
result["reachable"] = True

if mode == "credential":
    if not account or not key:
        finish()
    auth = shared_key
elif mode == "platform-identity":
    token = entra_token()
    if not token:
        finish()
    auth = lambda *_: f"Bearer {token}"
else:
    finish()

blob = f"/{container}/aidh-probe-{uuid.uuid4().hex}.txt"
payload = b"aidh glossary-store probe"
put = request("PUT", blob, body=payload, headers={"x-ms-blob-type": "BlockBlob", "Content-Type": "text/plain"}, auth=auth)
if put == 201:
    got = request("GET", blob, auth=auth)
    deleted = request("DELETE", blob, auth=auth)
    result["authenticated"] = got == 200 and deleted in (200, 202)
finish()
PY
