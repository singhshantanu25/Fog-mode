#!/usr/bin/env bash
# Copy the three Pexels files from your Downloads folder into the web app
# (apps/web/public/media) under the names the site expects, shrink the photos,
# and check the video. Run from the repo root before scripts/deploy-web.sh:
#
#   bash scripts/add-media.sh            # looks in ~/Downloads
#   bash scripts/add-media.sh /some/dir  # or another folder
#
# It finds each file by its Pexels number, which Pexels puts in the name of
# every download: 33496319 (video), 19419456 (viaduct), 33238166 (clock).
set -euo pipefail
SRC="${1:-$HOME/Downloads}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/apps/web/public/media"
mkdir -p "$DEST"

pick() { # newest file in $SRC whose name has the Pexels number and extension
  ls -t "$SRC"/*"$1"*."$2" 2>/dev/null | head -1 || true
}

ok=0
VID=$(pick 33496319 mp4)
if [ -n "$VID" ]; then
  if command -v ffmpeg >/dev/null 2>&1; then
    echo "Video: making a 1280-wide, silent copy with ffmpeg (smaller and faster to load)"
    ffmpeg -loglevel error -y -i "$VID" -an -vf "scale=1280:-2" -c:v libx264 -preset slow -crf 27 -pix_fmt yuv420p -movflags +faststart "$DEST/hero.mp4"
    ffmpeg -loglevel error -y -ss 2 -i "$DEST/hero.mp4" -frames:v 1 -q:v 3 "$DEST/hero-poster.jpg"
  else
    cp "$VID" "$DEST/hero.mp4"
    # No ffmpeg: make the still that shows while the video loads with macOS's
    # own Quick Look and sips (both built in).
    if command -v qlmanage >/dev/null 2>&1 && command -v sips >/dev/null 2>&1; then
      TMPD=$(mktemp -d)
      qlmanage -t -s 1600 -o "$TMPD" "$DEST/hero.mp4" >/dev/null 2>&1 || true
      if [ -f "$TMPD/hero.mp4.png" ]; then
        sips -s format jpeg -s formatOptions 82 "$TMPD/hero.mp4.png" --out "$DEST/hero-poster.jpg" >/dev/null
        echo "    hero-poster.jpg made (shown while the video loads)"
      fi
      rm -rf "$TMPD"
    fi
  fi
  MB=$(( $(wc -c < "$DEST/hero.mp4") / 1048576 ))
  echo "    hero.mp4 from $(basename "$VID"), ${MB} MB"
  if [ "$MB" -gt 30 ]; then
    echo "    That's large for a web page. On the Pexels page, open the arrow next to Free download and pick the 1280x720 (HD) size, then run this again."
  fi
  ok=$((ok+1))
else
  echo "Video: no file with 33496319 and .mp4 in $SRC (the hero keeps the drawn scene)"
fi

for spec in "19419456:viaduct.jpg" "33238166:station-clock.jpg"; do
  id="${spec%%:*}"; name="${spec#*:}"
  f=$(pick "$id" jpg); [ -n "$f" ] || f=$(pick "$id" jpeg)
  if [ -n "$f" ]; then
    cp "$f" "$DEST/$name"
    # sips ships with macOS: cap the long side at 1800 px so the page stays light.
    if command -v sips >/dev/null 2>&1; then sips -Z 1800 "$DEST/$name" >/dev/null; fi
    echo "Photo: $name from $(basename "$f"), $(( $(wc -c < "$DEST/$name") / 1024 )) KB"
    ok=$((ok+1))
  else
    echo "Photo: no file with $id and .jpg in $SRC (that spot keeps the drawn scenery)"
  fi
done
echo "$ok of 3 files in place in apps/web/public/media. Next: bash scripts/deploy-web.sh"
