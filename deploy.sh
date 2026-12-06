
#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"

APP_NAME="moje-api"
PORT=3000

echo "🚀 Rozpoczynam deployment..."

test -f package.json
test -f package-lock.json

systemctl enable --now docker

echo "📦 Tworzenie Dockerfile..."

cat > Dockerfile <<'EOF'
FROM node:24-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:24-alpine AS production
WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

USER node

EXPOSE 3000

CMD ["node", "dist/main.js"]
EOF

cat > .dockerignore <<'EOF'
node_modules
dist
.git
.env
.env.*
npm-debug.log
EOF

echo "🔨 Budowanie obrazu..."
docker build -t "$APP_NAME" .

ENV_ARGS=()

if [ -f .env ]; then
    ENV_ARGS+=(--env-file .env)
fi

echo "🛑 Usuwanie starego kontenera..."

if docker container inspect "$APP_NAME" >/dev/null 2>&1; then
    docker rm -f "$APP_NAME"
fi

echo "🚀 Uruchamianie API..."

docker run -d \
    --name "$APP_NAME" \
    --restart unless-stopped \
    "${ENV_ARGS[@]}" \
    -p "127.0.0.1:$PORT:3000" \
    "$APP_NAME"

sleep 3

echo "📋 Status kontenera:"
docker ps -a --filter "name=$APP_NAME"

echo "📜 Logi:"
docker logs --tail 30 "$APP_NAME"

echo "🔍 Test API:"
if curl -sS -o /dev/null -w "HTTP %{http_code}\n" \
    "http://127.0.0.1:$PORT"; then
    echo "✅ API odpowiada!"
else
    echo "❌ API nie odpowiada. Sprawdź logi."
    exit 1
fi
