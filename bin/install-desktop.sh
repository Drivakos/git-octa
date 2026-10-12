#!/bin/bash
# Adds Git Octa to the application menu for the current user.
# Remove it again with: bin/install-desktop.sh --uninstall
set -e
APP=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
DATA=${XDG_DATA_HOME:-$HOME/.local/share}
DESKTOP=$DATA/applications/git-octa.desktop
ICONS=$DATA/icons/hicolor

if [ "$1" = "--uninstall" ]; then
  rm -f "$DESKTOP" "$ICONS/scalable/apps/git-octa.svg" "$ICONS"/*/apps/git-octa.png
  update-desktop-database -q "$DATA/applications" 2>/dev/null || true
  echo "Removed Git Octa launcher"
  exit 0
fi

mkdir -p "$DATA/applications" "$ICONS/scalable/apps"
install -m644 "$APP/assets/icon.svg" "$ICONS/scalable/apps/git-octa.svg"
if command -v rsvg-convert >/dev/null; then
  for s in 48 128 256 512; do
    mkdir -p "$ICONS/${s}x${s}/apps"
    rsvg-convert -w $s -h $s "$APP/assets/icon.svg" -o "$ICONS/${s}x${s}/apps/git-octa.png"
  done
fi

cat > "$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=Git Octa
GenericName=Git Client
Comment=Git client with a commit graph, staging, branches, remotes and stashes
Exec="$APP/bin/git-octa" %U
Icon=git-octa
Terminal=false
Categories=Development;RevisionControl;
Keywords=git;version control;graph;
StartupNotify=true
StartupWMClass=git-octa
EOF

update-desktop-database -q "$DATA/applications" 2>/dev/null || true
command -v kbuildsycoca6 >/dev/null && kbuildsycoca6 >/dev/null 2>&1 || true
echo "Installed $DESKTOP"
