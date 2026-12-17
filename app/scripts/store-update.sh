#!/usr/bin/env bash
# Puts a release's Windows installer in the Microsoft Store: copies it to a fixed, versioned address in Azure storage
# (the Store needs an https link that doesn't redirect, which GitHub's download links do) and submits the Store
# listing's package with that link. Run by release.yml after a release is published; see docs/building.md.
#   bash app/scripts/store-update.sh 0.3.121 path/to/Yogurt-windows-x64-setup.exe
# Needs MS_STORE_TENANT_ID, MS_STORE_CLIENT_ID, MS_STORE_CLIENT_SECRET and MS_STORE_SELLER_ID; without them it says so and stops,
# successfully, before touching anything.
# API reference for every Store call below: https://learn.microsoft.com/en-us/windows/apps/publish/store-submission-api
set -euo pipefail

version=${1:?version, like 0.3.121}
file=${2:?path to Yogurt-windows-x64-setup.exe}

for v in MS_STORE_TENANT_ID MS_STORE_CLIENT_ID MS_STORE_CLIENT_SECRET MS_STORE_SELLER_ID; do
  if [ -z "${!v:-}" ]; then echo "::notice::Microsoft Store update skipped: secrets not set"; exit 0; fi
done

product=abd8b3ab-d6b8-4283-ae76-47a1b11203ac # Partner Center product id (Store ID XPFMT61QN6ZWRF)
# the three addresses can point at a stand-in server for a dry run
blob_base=${BLOB_BASE:-https://yogurtdownloads.blob.core.windows.net/releases}
store_api=${STORE_API:-https://api.store.microsoft.com}
login=${LOGIN_BASE:-https://login.microsoftonline.com}
url="$blob_base/v$version/Yogurt-windows-x64-setup.exe"
tmp=$(mktemp -d)

# to stderr: it is often called inside $(...)
fail() { echo "::error::$*" >&2; exit 1; }
sha() { sha256sum "$1" | cut -d' ' -f1; }

# client-credentials token from the Entra app, for one resource
# https://learn.microsoft.com/en-us/windows/apps/publish/store-submission-api#step-2-obtain-an-microsoft-entra-id-access-token
token() {
  curl -sS --fail-with-body --retry 3 "$login/$MS_STORE_TENANT_ID/oauth2/v2.0/token" \
    --data-urlencode grant_type=client_credentials --data-urlencode "client_id=$MS_STORE_CLIENT_ID" \
    --data-urlencode "client_secret=$MS_STORE_CLIENT_SECRET" --data-urlencode "scope=$1" | jq -er .access_token \
    || fail "Could not sign in to Microsoft Entra for $1"
}

# 1. the installer at its versioned address, never replacing one that's there
want=$(sha "$file")
storage=$(token https://storage.azure.com/.default)
# Put Blob with If-None-Match: * refuses to overwrite (409): https://learn.microsoft.com/en-us/rest/api/storageservices/put-blob
code=$(curl -sS --retry 3 -o "$tmp/put-blob.txt" -w '%{http_code}' -T "$file" "$url" \
  -H "Authorization: Bearer $storage" -H 'x-ms-version: 2023-11-03' -H 'x-ms-blob-type: BlockBlob' \
  -H 'x-ms-blob-content-type: application/octet-stream' -H 'If-None-Match: *')
case "$code" in
  201) echo "Uploaded $url" ;;
  409) echo "$url is there already: checking it's this release's installer" ;;
  *) cat "$tmp/put-blob.txt" >&2; fail "Uploading the installer to $url failed (HTTP $code)" ;;
esac
got="$tmp/store-check.exe"
# no -L: the Store refuses a link that redirects
check=$(curl -sS --retry 3 -o "$got" -w '%{http_code} %{redirect_url}' "$url")
[ "$check" = "200 " ] || fail "$url must answer 200 without a redirect, got: $check"
[ "$(sha "$got")" = "$want" ] || fail "$url is not this release's installer (sha256 $(sha "$got"), expected $want); it is never overwritten"
echo "$url serves the release's installer (sha256 $want)"

# 2. the Store listing's package, with only the link changed, then a submission
store=$(token https://api.store.microsoft.com/.default)
# every response carries isSuccess and errors[] (warnings come in errors too); anything but success stops here
api() {
  local method=$1 path=$2 body=${3:-} out data=()
  # POST and PATCH always send a body (an empty one for commit and submit), so Content-Length is set
  [ "$method" = GET ] || data=(--data "$body")
  out=$(curl -sS --retry 3 -X "$method" "$store_api$path" -H "Authorization: Bearer $store" \
    -H "X-Seller-Account-Id: $MS_STORE_SELLER_ID" -H 'Content-Type: application/json' "${data[@]}") || true
  if ! echo "$out" | jq -e '.isSuccess == true' > /dev/null 2>&1; then
    echo "$out" >&2; fail "Microsoft Store API: $method $path failed: $(echo "$out" | jq -c '.errors // empty' 2>/dev/null)"
  fi
  echo "$out" | jq -c '.errors[]? | select(.code == "warning")' | sed 's/^/::warning::Microsoft Store: /' >&2
  echo "$out"
}

# Get current draft packages API (GET .../packages)
packages=$(api GET "/submission/v1/product/$product/packages" | jq -c .responseData.packages)
[ "$(echo "$packages" | jq length)" = 1 ] || fail "Expected one package in the Store draft, found: $packages"
package=$(echo "$packages" | jq -c .[0])
id=$(echo "$package" | jq -r .packageId)
echo "Store package $id: $(echo "$package" | jq -r .packageUrl) -> $url"

# Update current draft packages API (PATCH .../packages/{packageId}): the package as it is (architecture, languages,
# installer parameters, return codes), only packageUrl changed
api PATCH "/submission/v1/product/$product/packages/$id" "$(echo "$package" | jq -c --arg url "$url" 'del(.packageId) | .packageUrl = $url')" > /dev/null

# Commit packages API (POST .../packages/commit)
api POST "/submission/v1/product/$product/packages/commit" > /dev/null

# Module status polling API (GET .../status): poll every 2 s until isReady, as the docs' samples do; a
# "packageuploaderror" means the Store couldn't fetch the installer. 20 minutes stays well inside the 60-minute token.
for i in $(seq 600); do
  status=$(api GET "/submission/v1/product/$product/status")
  echo "$status" | jq -e '.errors[]? | select(.code == "packageuploaderror")' > /dev/null && fail "The Store could not fetch the package: $status"
  [ "$(echo "$status" | jq -r .responseData.isReady)" = true ] && break
  [ "$i" = 600 ] && fail "The Store draft was not ready after 20 minutes: $status"
  sleep 2
done

# Create submission API (POST .../submit); it fails if another submission is still in progress
submitted=$(api POST "/submission/v1/product/$product/submit")
submission=$(echo "$submitted" | jq -r .responseData.submissionId)
# Submission status polling API (GET .../submission/{submissionId}/status): certification can take more than a day,
# so this only reports where it is now; Partner Center shows the rest
state=$(api GET "/submission/v1/product/$product/submission/$submission/status" | jq -r .responseData.publishingStatus)
echo "::notice::Submitted Yogurt $version to the Microsoft Store (submission $submission, $state). Certification follows in Partner Center."
