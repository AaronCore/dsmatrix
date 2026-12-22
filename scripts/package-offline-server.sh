#!/usr/bin/env bash
set -euo pipefail

version=$1
output=$2
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
server="ghcr.io/${GITHUB_REPOSITORY_OWNER,,}/dsmatrix-server:$version"
postgres=postgres:16-alpine
server_tag="dsmatrix-offline/server:$version-amd64"
postgres_tag=dsmatrix-offline/postgres:16-amd64
work=$(mktemp -d)
mkdir -p "$output"
docker pull --platform linux/amd64 "$server"
docker pull --platform linux/amd64 "$postgres"
server_digest=$(docker image inspect --format '{{index .RepoDigests 0}}' "$server")
postgres_digest=$(docker image inspect --format '{{index .RepoDigests 0}}' "$postgres")
cleanup() {
  docker compose --project-name dsmatrix-release-check --env-file "$work/.env" -f "$work/compose.yaml" down -v >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
docker tag "$server" "$server_tag"
docker tag "$postgres" "$postgres_tag"
docker save --platform linux/amd64 -o "$work/images.tar" "$server_tag" "$postgres_tag"
sed "s/__VERSION__/$version/g" deploy/offline/compose.yaml > "$work/compose.yaml"
sed -e "s/__VERSION__/$version/g" -e "s/__SERVER_DIGEST__/${server_digest##*sha256:}/g" \
  -e "s/__POSTGRES_DIGEST__/${postgres_digest##*sha256:}/g" deploy/offline/README.zh.md > "$work/README.zh.md"
cp deploy/offline/.env.example "$work/"
tar -C "$work" -czf "$output/DSMatrix-Server-$version-linux-amd64-offline.tar.gz" images.tar compose.yaml .env.example README.zh.md
docker load -i "$work/images.tar"
cp "$work/.env.example" "$work/.env"
printf 'DSMATRIX_SERVER_SECRET=%s\nDSMATRIX_BOOTSTRAP_TOKEN=%s\nPOSTGRES_PASSWORD=%s\n' \
  "$(openssl rand -hex 48)" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" >> "$work/.env"
compose=(docker compose --project-name dsmatrix-release-check --env-file "$work/.env" -f "$work/compose.yaml")
"${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 120
"${compose[@]}" exec -T server wget -qO- http://127.0.0.1:8080/healthz \
  | python3 -c 'import json, sys; assert json.load(sys.stdin) == {"ok": True, "version": sys.argv[1]}' "$version"
