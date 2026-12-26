#!/bin/sh
set -eu

PATH="/usr/sbin:/sbin:$PATH"
export PATH

# The old package's postrm can run during upgrade: leave the new registration
# intact. Only explicit removal/purge owns cleanup; never touch user data.
case "${1:-remove}" in
    remove|purge) ;;
    *) exit 0 ;;
esac
if update-alternatives --query dsmatrix >/dev/null 2>&1; then
    update-alternatives --remove dsmatrix '/opt/DSMatrix/dsmatrix'
fi
for profile_target in '/etc/apparmor.d/dsmatrix-deb' '/etc/apparmor.d/dsmatrix'; do
    if [ -f "$profile_target" ]; then
        if command -v apparmor_parser >/dev/null 2>&1 && apparmor_status --enabled >/dev/null 2>&1 && command -v ischroot >/dev/null 2>&1 && ! ischroot; then
            apparmor_parser --remove "$profile_target" || true
        fi
        rm -f "$profile_target"
    fi
done
if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
