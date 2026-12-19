#!/bin/bash
# Invoked with positional arguments as the approved development account.
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin
[[ $HOME =~ ^/[a-zA-Z0-9_./-]+$ ]]
if [[ $EUID == 0 ]]; then
  # Only the guided helper supplies this fixed identity and profile.
  [[ ${4:-} == root && $HOME == /root && $2 == 6768 && $3 == /root/.local/share/servermon-orca/profile ]] || exit 65
fi
action=$1 port=$2 profile=$3
[[ $port =~ ^[0-9]+$ && $profile =~ ^/[a-zA-Z0-9_./-]+$ ]]
base=$HOME/.local/share/servermon-orca
service=servermon-orca.service
unit=$HOME/.config/systemd/user/$service
mkdir -p "$base/releases" "$(dirname "$unit")"
exec 9>"$base/lock"
flock -n 9
version=1.4.314
target=$base/releases/$version
cli=opt/Orca/resources/bin/orca-ide

verify() {
  test -x "$1/$cli"
  test "$("$1/$cli" --version)" = "$version"
  echo "2ddaa336a027ca304ebe67fd4ee915281b0257a5aed6eb1baee8ab2935a53954  $1/opt/Orca/resources/app.asar.unpacked/out/renderer/web-index.html" | sha256sum -c - >/dev/null
}

stage() {
  if [[ -d $target ]]; then verify "$target"; return; fi
  arch=$(dpkg --print-architecture)
  case "$arch" in
    amd64) digest=6c0e41ce0da1df644b36fe18aa942cfec2dd4a52d94d1834b20c93400f540f32 ;;
    arm64) digest=f67cb12b3f6f5138837abf50371aa31da4859481249e57ec0efea8bfffd85d92 ;;
    *) exit 2 ;;
  esac
  work=$(mktemp -d "$base/.stage.XXXXXXXX")
  trap 'rm -rf -- "$work"' EXIT
  deb=$work/orca.deb
  package=orca-ide_${version}_$arch.deb
  cached=$HOME/.cache/servermon-orca/$package
  if [[ -f $cached && ! -L $cached ]]; then
    # Take a bounded private copy. Both paths verify the same immutable bytes.
    head -c 250000001 -- "$cached" > "$deb"
  else
    curl -q -fsSL --proto '=https' --proto-redir '=https' --max-time 480 --max-filesize 250000000 \
      "https://github.com/stablyai/orca/releases/download/v$version/$package" -o "$deb"
  fi
  echo "$digest  $deb" | sha256sum -c -
  [[ $(dpkg-deb -f "$deb" Package) == orca-ide && $(dpkg-deb -f "$deb" Version) == "$version" && $(dpkg-deb -f "$deb" Architecture) == "$arch" ]]
  # Only a byte-for-byte pinned archive reaches extraction. No maintainer scripts.
  dpkg-deb -x "$deb" "$work/program"
  verify "$work/program"
  mv -T "$work/program" "$target"
}

provider_env=
for key in CODEX_HOME CLAUDE_CONFIG_DIR XDG_DATA_HOME; do
  value=${!key:-}
  [[ -n $value ]] || continue
  [[ $value =~ ^/[a-zA-Z0-9_./-]+$ && /$value/ != */../* ]] || exit 2
  provider_env+="Environment=$key=$value"$'\n'
done
cat > "$base/expected.service" <<UNIT
# Owned by ServerMon Orca
[Unit]
Description=ServerMon Orca
After=network.target
[Service]
Type=simple
WorkingDirectory=$HOME
Environment=HOME=$HOME ORCA_USER_DATA_PATH=$profile ORCA_SERVE_RUNTIME=orcad
${provider_env}Environment=PATH=$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=$base/current/$cli serve --bind 127.0.0.1 --port $port --refuse-public --no-pairing --supervise
Restart=no
TimeoutStopSec=45
UMask=0077
NoNewPrivileges=yes
[Install]
WantedBy=default.target
UNIT
if [[ $action == stage ]]; then stage; exit; fi
verify_unit() {
  [[ ! -L $unit ]] && cmp -s "$unit" "$base/expected.service" || exit 3
  [[ $(systemctl --user show "$service" -p FragmentPath --value) == "$unit" ]] || exit 3
  local overrides
  overrides=$(systemctl --user show "$service" -p DropInPaths --value)
  [[ -z $overrides ]] || exit 3
}
if [[ -e $unit || -L $unit ]]; then
  verify_unit
elif [[ $action != install ]] || systemctl --user cat "$service" >/dev/null 2>&1; then exit 3
fi

case "$action" in
 install|update)
   verify "$target"
   # Do not swap any pointer unless the user manager is reachable.
   systemctl --user show-environment >/dev/null
   previous=
   if [[ -L $base/current && $(readlink "$base/current") != "$target" ]]; then
     [[ $action == update ]]
     previous=$(readlink "$base/current")
     [[ $previous == "$base"/releases/* && -x $previous/$cli ]]
     # An older binary must never be started against a newer profile.
     installed=$("$previous/$cli" --version)
     [[ $installed =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
     dpkg --compare-versions "$version" gt "$installed"
     printf '%s\n' "$previous" > "$base/previous"
     systemctl --user stop "$service"
   fi
   # Before ExecStart, no migration can have run. After that boundary
   # an operator must restore a compatible binary and matching profile.
   restore_before_start() {
     if [[ -n $previous ]]; then
       ln -sfn "$previous" "$base/next"
       mv -Tf "$base/next" "$base/current"
       verify_unit
       systemctl --user start "$service"
     fi
   }
   trap restore_before_start EXIT
   ln -sfn "$target" "$base/next"
   mv -Tf "$base/next" "$base/current"
   if [[ ! -e $unit ]]; then
     install -m 600 "$base/expected.service" "$unit"
   fi
   systemctl --user daemon-reload
   verify_unit
   trap - EXIT
   systemctl --user start "$service"
   ;;
 uninstall)
   systemctl --user disable --now "$service"
   rm -- "$unit" "$base/current"
   systemctl --user daemon-reload
   ;;
 start|stop|restart|enable|disable) systemctl --user "$action" "$service" ;;
 *) exit 4 ;;
esac
