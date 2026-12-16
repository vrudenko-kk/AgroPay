#!/bin/zsh
set -eu
cd "${0:A:h}/AgroPay"
for py in /opt/homebrew/bin/python3 /usr/local/bin/python3 python3; do
  if "$py" -c 'import sys,sqlite3;sys.exit(sys.version_info < (3,11))' 2>/dev/null; then
    if [[ "${1:-}" = "--check" ]]; then
      exec "$py" -m unittest discover -s tests
    fi
    print "Для остановки нажмите Ctrl+C в этом окне."
    exec "$py" -m agropay serve --host 127.0.0.1 --port 0 --open
  fi
done
print "Для приложения нужен Python 3.11 или новее. Открываю автономный показ."
open artifacts/defense.html
