#!/bin/sh
set -eu

if [ "$(id -u)" -eq 0 ]; then
    # Railway mounts the volume at startup, hiding the image directory.
    if [ "$#" -eq 2 ] && [ "$1" = node ] && [ "$2" = dist/server.js ]; then
        if [ "${MEDIA_ROOT:-}" != /data/media ] || [ ! -d /data/media ] || [ -L /data ] || [ -L /data/media ]; then
            echo 'Media initialization requires /data/media as a directory and MEDIA_ROOT.' >&2
            exit 1
        fi
        chown --no-dereference node:node /data/media
        chmod 0700 /data/media
    fi

    exec setpriv --reuid=node --regid=node --clear-groups --no-new-privs -- "$@"
fi

exec "$@"
