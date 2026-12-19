#!/bin/bash
# Destructive only to the test unit. Run as a fresh disposable Ubuntu account.
set -euo pipefail
umask 077
[[ ${ORCA_SMOKE_FIXTURE:-} == 1 && $EUID -gt 0 && $(uname -s) == Linux ]]
base=$HOME/.local/share/servermon-orca
unit=$HOME/.config/systemd/user/servermon-orca.service
[[ ! -e $base && ! -L $base && ! -e $unit && ! -L $unit ]] || {
  echo "Use a fresh test account." >&2
  exit 1
}
systemctl --user show-environment >/dev/null
script=$(dirname "$0")/orca-service.sh
port=16768
profile=$base/profile
run_service() { bash "$script" "$1" "$port" "$profile"; }
check_web() {
  local digest=${1:-2ddaa336a027ca304ebe67fd4ee915281b0257a5aed6eb1baee8ab2935a53954}
  for ((i=0;i<90;i++)); do
    if curl -qfs --max-time 3 "http://127.0.0.1:$port/web-index.html" | sha256sum | grep -q "^$digest "; then
      lsof -nP -a -u "$(id -u)" -iTCP:$port -sTCP:LISTEN -Fn | grep -Fx "n127.0.0.1:$port"
      return
    fi
    sleep 2
  done
  return 1
}
if lsof -t -iTCP:$port -sTCP:LISTEN >/dev/null; then exit 1; fi
run_service stage
if [[ ${ORCA_SMOKE_UPGRADE:-} == 1 ]]; then
  [[ $(dpkg --print-architecture) == amd64 ]]
  # Exercise a real previous distribution in a new profile, never a downgrade.
  old_web=ea307b4b8350113c36a8351da8ce1034345d447b6a8b0d2a67b767790886e18d
  sed -e 's/^version=1.4.314$/version=1.4.313/' \
      -e 's/6c0e41ce0da1df644b36fe18aa942cfec2dd4a52d94d1834b20c93400f540f32/aaf512e7be31901540eeb128756987076f6f167817a298be9fcf277f66a447bb/' \
      -e "s/2ddaa336a027ca304ebe67fd4ee915281b0257a5aed6eb1baee8ab2935a53954/$old_web/" \
      "$script" > "$base/prior.sh"
  prior() { bash "$base/prior.sh" "$1" "$port" "$profile"; }
  prior stage
  prior install
  check_web "$old_web"
  touch "$profile/.fixture"
  # Fail after the atomic switch but before starting code against the profile.
  sed 's/^   systemctl --user daemon-reload$/   exit 42/' "$script" > "$base/fault.sh"
  result=0
  bash "$base/fault.sh" update "$port" "$profile" || result=$?
  [[ $result == 42 && $(readlink "$base/current") == "$base/releases/1.4.313" ]]
  check_web "$old_web"
  run_service update
  [[ $(cat "$base/previous") == "$base/releases/1.4.313" && -f $profile/.fixture ]]
  if prior update; then echo "Unexpected downgrade" >&2; exit 1; fi
else
  run_service install
fi
check_web
run_service enable
systemctl --user is-enabled servermon-orca.service
run_service restart
check_web
run_service disable
run_service stop
run_service start
check_web
run_service uninstall
[[ -d $profile && ! -e $unit && ! -L $base/current ]]
echo "Service lifecycle passed. The fixture profile and staged binaries remain in $base."
