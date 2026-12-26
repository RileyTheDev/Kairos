#!/bin/sh
# Runs before the package is removed (.deb: "remove"; .rpm: 0 copies left), not
# on an update. Uninstalling Kairos Locker leaves Kairos locked in, so it can't
# quietly take the protection away; this says how to undo it.
case "$1" in
  remove|0)
    if [ -e /var/lib/kairos-locker/state.json ]; then
      echo "Kairos is still locked into this computer's browsers. To undo that, install Kairos Locker again and choose Undo (or run: kairos-locker remove)." >&2
    fi
    ;;
esac
exit 0
