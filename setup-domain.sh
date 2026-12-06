
cat > setup-domain.sh <<'SCRIPT'
#!/bin/bash
set -euo pipefail

DOMAIN="api.brokul.chessform.pl"
PORT=3000

echo "🚀 Konfiguracja $DOMAIN"

systemctl enable --now docker

mkdir -p /opt/caddy

cat > /opt/caddy/Caddyfile <<EOF
$DOMAIN {
    encode gzip zstd
    reverse_proxy 127.0.0.1:$PORT
}
EOF

echo "🔥 Konfiguracja firewalla..."

if systemctl is-active --quiet firewalld; then
    firewall-cmd --permanent --add-service=http
    firewall-cmd --permanent --add-service=https
    firewall-cmd --reload
fi

echo "📦 Pobieranie Caddy..."
docker pull caddy:2

if docker container inspect caddy >/dev/null 2>&1; then
    docker rm -f caddy
fi

echo "🚀 Uruchamianie Caddy..."

docker run -d \
    --name caddy \
    --restart unless-stopped \
    --network host \
    -v /opt/caddy/Caddyfile:/etc/caddy/Caddyfile:ro,Z \
    -v caddy_data:/data \
    -v caddy_config:/config \
    caddy:2

echo "🔍 Sprawdzanie API..."

curl -sS -o /dev/null \
    -w "HTTP %{http_code}\n" \
    "http://127.0.0.1:$PORT" || true

echo "📜 Logi Caddy:"
docker logs --tail 20 caddy

echo ""
echo "========================================"
echo "🚀 CADDY URUCHOMIONY"
echo "🌍 https://$DOMAIN"
echo "🔒 SSL automatyczny i darmowy"
echo "========================================"
SCRIPT

chmod +x setup-domain.sh
./setup-domain.sh
