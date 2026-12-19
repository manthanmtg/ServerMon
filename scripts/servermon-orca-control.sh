#!/bin/bash
# Installed root-owned. The service may prepare fixed dependencies and run
# specific Orca operations as a dedicated or explicitly delegated user.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
umask 077
cd /
[[ $EUID == 0 && $# -ge 2 && $# -le 3 ]] || exit 64
user=$1
action=$2
[[ $user =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || exit 64
IFS=: read -r name _ uid gid _ home shell < <(getent passwd "$user")
[[ $name == "$user" && $home =~ ^/[a-zA-Z0-9_./-]+$ ]] || exit 65
approved() {
  local file=/etc/servermon/orca-users
  [[ -d /etc/servermon && ! -L /etc/servermon && $(stat -c '%u:%a' /etc/servermon) =~ ^0:7[0145][0145]$ ]] || exit 65
  [[ -f $file && ! -L $file && $(stat -c '%u:%a' "$file") =~ ^0:(600|640|644)$ ]] || exit 65
  grep -Fxq -- "$1" "$file" || exit 65
}
if [[ $user == root || $uid == 0 ]]; then
  # Never accept a UID-zero alias or an ordinary account delegation for root.
  [[ $user == root && $uid == 0 && $gid == 0 && $home == /root ]] || exit 65
  if [[ ${SUDO_UID:-1} != 0 ]]; then approved 'root:full-access'; fi
elif [[ $user == servermon-orca ]]; then
  [[ $home == /var/lib/servermon-orca && $shell == /bin/bash ]] || exit 65
else
  [[ $uid -ge 1000 && $uid -lt 60000 && $home == /home/* && $shell != */nologin && $shell != */false ]] || exit 65
  if [[ ${SUDO_UID:-1} != 0 ]]; then approved "$user"; fi
fi
[[ -d $home && ! -L $home && $(stat -c %u "$home") == "$uid" ]] || exit 65
if [[ $user == root && ! $(stat -c %a "$home") =~ ^7[0145][0145]$ ]]; then exit 65; fi
base=$home/.local/share/servermon-orca
cli=$base/current/opt/Orca/resources/bin/orca-ide
unit=servermon-orca.service
as_user() {
  exec runuser -u "$user" -- /usr/bin/env -i HOME="$home" USER="$user" LOGNAME="$user" \
    PATH="$home/.local/bin:/usr/local/bin:/usr/bin:/bin" LC_ALL=C \
    ORCA_USER_DATA_PATH="$base/profile" ORCA_SERVE_RUNTIME=orcad \
    XDG_RUNTIME_DIR="/run/user/$uid" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" "$@"
}
case "$action" in
  prepare)
    [[ $# == 3 && ( $3 == boot || $3 == session ) && -f /sys/fs/cgroup/cgroup.controllers ]] || exit 64
    [[ -x /usr/bin/apt-get && -d /run/systemd/system ]] || exit 65
    umask 022
    export DEBIAN_FRONTEND=noninteractive
    # Minimal images may have no package indexes for the t64 lookup.
    refreshed=false
    if ! compgen -G '/var/lib/apt/lists/*_Packages*' >/dev/null; then
      apt-get -q update >/dev/null
      refreshed=true
    fi
    # Use the distribution's native dependency names on either side of t64.
    packages=(ca-certificates curl dpkg git lsof procps util-linux dbus-user-session libnss3 libgbm1)
    for lib in libgtk-3-0 libasound2; do
      if dpkg-query -W -f='${db:Status-Status}' "${lib}t64" 2>/dev/null | grep -qx installed ||
        apt-cache show "${lib}t64" 2>/dev/null | grep '^Package:' >/dev/null; then
        lib+=t64
      fi
      packages+=("$lib")
    done
    missing=()
    for pkg in "${packages[@]}"; do
      if ! dpkg-query -W -f='${db:Status-Status}' "$pkg" 2>/dev/null | grep -qx installed; then missing+=("$pkg"); fi
    done
    if (( ${#missing[@]} )); then
      if [[ $refreshed == false ]]; then apt-get -q update >/dev/null; fi
      apt-get -q -y --no-remove --no-install-recommends install "${missing[@]}" >/dev/null
    fi
    if [[ $3 == boot ]]; then loginctl enable-linger "$user"; fi
    systemctl start "user@$uid.service"
    ;;
  check) [[ -d /run/systemd/system && -f /sys/fs/cgroup/cgroup.controllers && -x /usr/bin/apt-get ]] ;;
  start-manager) systemctl start "user@$uid.service" ;;
  linger) loginctl enable-linger "$user"; systemctl start "user@$uid.service" ;;
  listener) as_user /usr/bin/lsof -w -nP -iTCP:6768 -sTCP:LISTEN -Fpun ;;
  stage|install|update|start|restart|stop|enable|disable|uninstall)
    as_user /bin/bash /usr/local/libexec/servermon-orca-service "$action" 6768 "$base/profile" "$user" ;;
  version) as_user "$cli" --version ;;
  status) as_user "$cli" status --environment local --json ;;
  devices) as_user "$cli" pair devices --environment local --json ;;
  revoke)
    [[ ${3:-} =~ ^[a-f0-9-]{36}$ ]] || exit 64
    as_user "$cli" pair revoke "$3" --environment local --json ;;
  pair)
    [[ ${3:-} =~ ^wss://[a-z0-9.-]+/orca/client$ ]] || exit 64
    as_user "$cli" pair --environment local --address "$3" --rotate --json ;;
  ActiveState|UnitFileState|ControlGroup|Environment)
    as_user /usr/bin/systemctl --user show "$unit" -p "$action" --value ;;
  logs) as_user /usr/bin/journalctl --user --unit "$unit" --no-pager --lines=60 --output=json --output-fields=MESSAGE ;;
  *) exit 64 ;;
esac
