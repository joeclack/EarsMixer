#!/bin/sh
# Installs or updates the EarsMixer server as a systemd service.
#
#   sudo ./install.sh              install, or update an existing install
#   sudo ./install.sh --uninstall  remove the server and keep its settings
#
# Settings and saved data live in /var/lib/earsmixer and are never changed here.
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
program=/usr/local/bin/earsmixer
service=/etc/systemd/system/earsmixer.service
home=/var/lib/earsmixer

fail() { echo "EarsMixer: $1" >&2; exit 1; }

action=install
case "${1:-}" in
    '') ;;
    --uninstall) action=uninstall ;;
    *) fail "unknown option $1. Use no option to install, or --uninstall." ;;
esac

[ "$(id -u)" -eq 0 ] || fail "run this with sudo."
command -v systemctl >/dev/null 2>&1 || fail "this installer needs systemd. Without it, run ./earsmixer from your own service manager."

if [ "$action" = uninstall ]; then
    systemctl disable --now earsmixer.service 2>/dev/null || true
    rm -f "$service" "$program"
    systemctl daemon-reload
    echo "EarsMixer is removed. Its settings are still in $home."
    exit 0
fi

# Check the download runs here before touching an existing install.
version=$("$here/earsmixer" --version 2>/dev/null) ||
    fail "this download doesn't run on this computer ($(uname -m)). Use the x64 download for Intel and AMD, or arm64 for 64-bit ARM such as a Raspberry Pi."

if ! id earsmixer >/dev/null 2>&1; then
    nologin=$(command -v nologin || echo /bin/false)
    useradd --system --user-group --home-dir "$home" --no-create-home --shell "$nologin" earsmixer
fi

# Copy beside the old program, then rename over it: a running program can't be overwritten.
install -m 755 "$here/earsmixer" "$program.new"
mv -f "$program.new" "$program"
install -m 644 "$here/earsmixer.service" "$service"
systemctl daemon-reload
systemctl enable --quiet earsmixer.service
systemctl restart earsmixer.service

# The service restarts itself after a failure, so look for one that stays up.
sleep 3
if ! systemctl is-active --quiet earsmixer.service || [ "$(systemctl show -p NRestarts --value earsmixer.service)" != 0 ]; then
    log=$(journalctl -u earsmixer.service -n 15 --no-pager 2>/dev/null || true)
    echo "$log" >&2
    case "$log" in *"already in use"*)
        echo "To use another port, run: sudo systemctl edit earsmixer" >&2
        echo "Add these lines, save, then run: sudo systemctl restart earsmixer" >&2
        printf '[Service]\nEnvironment=OSC_WEBMIXER_WEB_PORT=8080\n' >&2 ;;
    esac
    fail "$version is installed but isn't staying up. The log above says why."
fi

echo "EarsMixer $version is running and starts with this computer."
journalctl -u earsmixer.service -n 50 --no-pager -o cat 2>/dev/null | grep -o 'http://[^ ]*/admin' | tail -n 1 | sed 's/^/Admin dashboard: /' || true
echo "Settings: $home"
echo "Log: journalctl -u earsmixer"
