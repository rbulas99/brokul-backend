#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"

APP_NAME="moje-api"
PORT=3000

if [ ! -f .env ] || ! grep -Eq '^DATABASE_URL=.+' .env; then
    echo "Ustaw DATABASE_URL w pliku .env. Adres bazy musi być dostępny z kontenera API." >&2
    exit 1
fi

systemctl enable --now docker

docker build -t "$APP_NAME" .

docker_args=(--env-file .env --add-host host.docker.internal:host-gateway)
if [ -n "${DOCKER_NETWORK:-}" ]; then
    docker_args+=(--network "$DOCKER_NETWORK")
fi

echo "Sprawdzanie połączenia z bazą i wykonywanie migracji..."
docker run --rm "${docker_args[@]}" "$APP_NAME" node scripts/migrate.js

if docker container inspect "$APP_NAME" >/dev/null 2>&1; then
    docker rm -f "$APP_NAME"
fi

docker run -d \
    --name "$APP_NAME" \
    --restart unless-stopped \
    "${docker_args[@]}" \
    -e "PORT=$PORT" \
    -p "127.0.0.1:$PORT:$PORT" \
    "$APP_NAME"

for attempt in {1..15}; do
    if health=$(curl -fsS --max-time 2 "http://127.0.0.1:$PORT/health" 2>/dev/null) &&
        [ "$health" = '{"status":"ok"}' ]; then
        echo "API działa i łączy się z PostgreSQL."
        if [ "$(docker inspect -f '{{.State.Running}}' caddy 2>/dev/null)" != true ]; then
            bash setup-domain.sh
        fi
        exit 0
    fi
    sleep 1
done

docker logs --tail 30 "$APP_NAME"
echo "Test /health nie potwierdził działania API i PostgreSQL." >&2
exit 1
