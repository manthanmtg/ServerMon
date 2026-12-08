#!/bin/sh
# ServerMon CLI installer.
#
# One-line install (replace the server with your ServerMon origin):
#   curl -fsSL https://servermon.example.com/cli/install.sh | sh -s -- https://servermon.example.com
#
# The server URL defaults to SERVERMON_SERVER when not passed as an argument.
# Installs a self-contained bundle (Node 20+ is the only requirement) into
# ~/.local/share/servermon and a launcher in ~/.local/bin/servermon.
# Override locations with SERVERMON_CLI_HOME and SERVERMON_CLI_BIN.
set -eu

server="${1:-${SERVERMON_SERVER:-}}"
if [ -z "$server" ]; then
  echo "ServerMon CLI installer" >&2
  echo "Usage: curl -fsSL https://<server>/cli/install.sh | sh -s -- <server-url>" >&2
  echo "   or: SERVERMON_SERVER=https://<server> sh install.sh" >&2
  exit 2
fi
# Trim a trailing slash so joins below are unambiguous.
server="${server%/}"

if ! command -v node >/dev/null 2>&1; then
  echo "The ServerMon CLI requires Node.js 20 or newer. Install Node and retry." >&2
  exit 3
fi

fetch() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO- "$1"
  else
    echo "curl or wget is required to download the ServerMon CLI." >&2
    exit 3
  fi
}

download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$2" "$1"
  fi
}

if ! info=$(fetch "$server/api/cli/install-info"); then
  echo "Could not reach $server/api/cli/install-info." >&2
  exit 9
fi

# The CLI bundle runs on Node, so Node is safe to use for JSON and checksums.
parsed=$(printf '%s' "$info" | node -e '
let data = "";
process.stdin.on("data", (chunk) => (data += chunk));
process.stdin.on("end", () => {
  try {
    const body = JSON.parse(data);
    const info = body.data ?? body;
    if (!info.bundleUrl || !info.version) process.exit(2);
    process.stdout.write(
      [info.bundleUrl, info.bundleSha256 ?? "", info.version].join("\n")
    );
  } catch {
    process.exit(2);
  }
});
') || {
  echo "$server did not return CLI install metadata." >&2
  exit 8
}
bundle_url=$(printf '%s\n' "$parsed" | sed -n 1p)
checksum=$(printf '%s\n' "$parsed" | sed -n 2p)
version=$(printf '%s\n' "$parsed" | sed -n 3p)

home_dir="${SERVERMON_CLI_HOME:-$HOME/.local/share/servermon}"
bin_dir="${SERVERMON_CLI_BIN:-$HOME/.local/bin}"
mkdir -p "$home_dir" "$bin_dir"

tmp_bundle="$home_dir/.servermon-$version.mjs.tmp"
if ! download "$bundle_url" "$tmp_bundle"; then
  echo "Could not download the CLI bundle from $bundle_url." >&2
  rm -f "$tmp_bundle"
  exit 9
fi

if [ -n "$checksum" ]; then
  computed=$(
    node -e '
      const crypto = require("node:crypto");
      const fs = require("node:fs");
      process.stdout.write(
        crypto.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex")
      );
    ' "$tmp_bundle"
  )
  if [ "$computed" != "$checksum" ]; then
    echo "Checksum mismatch for the downloaded bundle; aborting." >&2
    rm -f "$tmp_bundle"
    exit 8
  fi
fi

bundle="$home_dir/servermon-$version.mjs"
mv "$tmp_bundle" "$bundle"
chmod 755 "$bundle"

launcher="$bin_dir/servermon"
cat >"$launcher" <<LAUNCHER
#!/bin/sh
exec node "$bundle" "\$@"
LAUNCHER
chmod 755 "$launcher"

# Keep only the current bundle so updates do not accumulate artifacts.
find "$home_dir" -maxdepth 1 -name 'servermon-*.mjs' ! -name "servermon-$version.mjs" -delete 2>/dev/null || true

case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *)
    echo "Add $bin_dir to your PATH to run 'servermon' from any directory:" >&2
    echo "  export PATH=\"$bin_dir:\$PATH\"" >&2
    ;;
esac

echo "Installed ServerMon CLI $version to $bundle"
echo "Run 'servermon auth login --server $server --token-stdin' to sign in."
