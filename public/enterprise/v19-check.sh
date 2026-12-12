#!/bin/bash
# V19 computer check for macOS and Linux. Read-only: it changes nothing.
# Says which V19 version is installed, which organization settings V19 will find, and whether those
# settings will lock the app (two sources, an unknown setting, a wrong value). Run as root or as the person.
#   bash v19-check.sh           plain report; exit 0 = fine, 1 = V19 will lock, 2 = V19 is not installed
#   bash v19-check.sh --jamf    one line wrapped in <result></result> for a Jamf Pro extension attribute
# The check mirrors the app's rules but the app has the last word: Settings → General shows what it loaded.
# V19_POLICY_FILE, V19_MANAGED_PREFS, V19_APP_PLIST and V19_CHECK_VERSION override what it reads (testing only).
set -u
MODE="${1-}"
case "$(uname -s)" in
  Darwin) OS=macos; FILE="/Library/Application Support/VisionXIXLabs/V19/policy.json"; PREFS="/Library/Managed Preferences/com.visionxixlabs.axiom.plist";;
  *) OS=linux; FILE="/etc/v19/policy.json"; PREFS="";;
esac
FILE="${V19_POLICY_FILE:-$FILE}"; PREFS="${V19_MANAGED_PREFS-$PREFS}"
lines=(); problem=""
say() { lines+=("$1"); }
bad() { [ -z "$problem" ] && problem="$1"; say "PROBLEM: $1"; }

# Installed version
version=""
if [ "$OS" = macos ]; then
  plist="${V19_APP_PLIST:-/Applications/V19.app/Contents/Info.plist}"
  [ -f "$plist" ] && version="$(defaults read "$plist" CFBundleShortVersionString 2>/dev/null || true)"
else
  version="$(dpkg-query -W -f='${Version}' v19 2>/dev/null || true)"
  [ -z "$version" ] && version="$(rpm -qa --qf '%{NAME} %{VERSION}\n' 2>/dev/null | awk 'tolower($1)=="v19"{print $2; exit}' || true)"
fi
[ -n "${V19_CHECK_VERSION-}" ] && version="$V19_CHECK_VERSION"
if [ -n "$version" ]; then say "V19 version: $version"; else say "V19 version: not installed"; fi

# One settings source, already as JSON text in $1, named $2.
check_json() {
  local flat keys key
  flat="$(printf '%s' "$1" | tr '\n\r\t' '   ')"
  if ! printf '%s' "$flat" | grep -Eq '^ *\{.*\} *$'; then bad "$2 is not a JSON object"; return; fi
  if printf '%s' "$flat" | grep -Eq '^ *\{ *\} *$'; then say "$2: present, no settings in it"; return; fi
  keys="$(printf '%s' "$flat" | grep -Eo '"[^"]*" *:' | sed -E 's/^"//; s/" *:$//')"
  for key in $keys; do
    case "$key" in
      managedBy) printf '%s' "$flat" | grep -Eq '"managedBy" *: *"[^"\\]{1,80}" *[,}]' || bad "$2: managedBy must be text of 1 to 80 characters";;
      allowedWorkspaceIds) printf '%s' "$flat" | grep -Eq '"allowedWorkspaceIds" *: *\[ *"[A-Za-z0-9_-]{1,64}"( *, *"[A-Za-z0-9_-]{1,64}")* *\] *[,}]' || bad "$2: allowedWorkspaceIds must be a list of 1 to 50 workspace IDs";;
      updateNotices|companySignIn) printf '%s' "$flat" | grep -Eq "\"$key\" *: *(true|false) *[,}]" || bad "$2: $key must be true or false";;
      serverUrl) printf '%s' "$flat" | grep -Eq '"serverUrl" *: *"https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?" *[,}]' || bad "$2: serverUrl must be https://host or https://host:port";;
      Payload*) ;;
      *) bad "$2: V19 does not know the setting '$key'";;
    esac
  done
  say "$2: settings found ($(printf '%s' "$keys" | grep -vc '^Payload' | tr -d ' '))"
}

sources=0
if [ -e "$FILE" ]; then
  sources=$((sources + 1))
  if [ ! -f "$FILE" ] || [ ! -r "$FILE" ]; then bad "settings file $FILE cannot be read"
  elif [ "$(wc -c < "$FILE" | tr -d ' ')" -gt 65536 ]; then bad "settings file $FILE is larger than 64 KB"
  else check_json "$(cat "$FILE")" "settings file $FILE"; fi
else say "settings file: none at $FILE"; fi
if [ -n "$PREFS" ]; then
  if [ -e "$PREFS" ]; then
    if json="$(plutil -convert json -o - "$PREFS" 2>/dev/null)"; then
      if printf '%s' "$json" | tr -d ' \n\t' | grep -Eq '^\{("Payload[A-Za-z]*":[^,}]*,?)*\}$'; then say "configuration profile: present, no V19 settings in it"
      else sources=$((sources + 1)); check_json "$json" "configuration profile"; fi
    else sources=$((sources + 1)); bad "configuration profile settings at $PREFS cannot be read"; fi
  else say "configuration profile: none"; fi
fi
[ "$sources" -gt 1 ] && bad "two settings sources on this computer (file and configuration profile). Remove one; V19 locks when it finds two"

if [ -n "$problem" ]; then verdict="V19 will lock: $problem"; code=1
elif [ -z "$version" ]; then verdict="V19 is not installed"; code=2
elif [ "$sources" -eq 0 ]; then verdict="OK: V19 $version, no organization settings"; code=0
else verdict="OK: V19 $version, organization settings look valid"; code=0; fi
if [ "$MODE" = "--jamf" ]; then echo "<result>$verdict</result>"; exit 0; fi
printf '%s\n' "${lines[@]}"
echo "RESULT: $verdict"
exit "$code"
