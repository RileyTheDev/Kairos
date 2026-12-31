#!/bin/sh
# Runs after the package is removed. The state record is what undo needs, so it
# stays while Kairos is locked in; otherwise the folder goes too.
case "$1" in
  remove|purge|0)
    if [ ! -e /var/lib/kairos-locker/state.json ]; then
      rm -f /var/lib/kairos-locker/last-run.json /var/lib/kairos-locker/changes.log /var/lib/kairos-locker/lock
      rmdir /var/lib/kairos-locker 2>/dev/null
    fi
    ;;
esac
exit 0
