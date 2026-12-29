#!/usr/bin/env bash
# VoterTerminal Free installer for Ubuntu 22.04+ and Debian 12+.
#   sudo ./install.sh
# Creates a new local database, new keys and a new admin account on this server.
# Run it again from a newer download to update; your data and keys are kept.
set -euo pipefail

APP=voterterminal-free; DB=voterterminal_free; RUNAS=voterterminal; DIR=/opt/$APP; ENV_FILE=$DIR/backend/.env
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
say()  { printf '\n== %s\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
port_busy() { [ -n "$(ss -ltnH "sport = :$1")" ]; }

[ "$EUID" -eq 0 ] || fail "run this with sudo: sudo ./install.sh"
. /etc/os-release
case " $ID ${ID_LIKE:-} " in *" debian "*|*" ubuntu "*) ;; *) fail "only Ubuntu and Debian are supported. See INSTALL.md for a manual setup." ;; esac
[ "$SRC" != "$DIR" ] || fail "run this from the folder you downloaded, not from $DIR."
UPDATE=no; [ -f "$ENV_FILE" ] && UPDATE=yes

if [ $UPDATE = no ]; then
  echo "This sets up VoterTerminal Free on this server."
  read -rp "Organization name: " ORG;  [ -n "$ORG" ] || fail "an organization name is needed."
  read -rp "Admin email: " EMAIL
  [[ "$EMAIL" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] || fail "that is not an email address."
  while :; do
    read -rsp "Admin password (8 characters or more): " PASS; echo
    read -rsp "Same password again: " PASS2; echo
    [ "$PASS" = "$PASS2" ] || { echo "Those do not match."; continue; }
    [ ${#PASS} -ge 8 ] && break; echo "That is too short."
  done
  echo "A domain, such as vote.example.org, must already point to this server."
  read -rp "Domain (leave empty to use this server's address on a private network): " DOMAIN
  [[ -z "$DOMAIN" || "$DOMAIN" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || fail "that is not a domain name."
  PORT=3100; while port_busy $PORT; do PORT=$((PORT + 1)); done
fi

say "Installing packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates openssl iproute2 postgresql >/dev/null
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$NODE_MAJOR" -lt 20 ]; then
  [ "$NODE_MAJOR" -eq 0 ] || fail "Node.js $NODE_MAJOR is installed, but version 20 or newer is needed. Upgrade it first, because other programs may depend on it."
  SETUP=$(mktemp); curl -fsSL https://deb.nodesource.com/setup_24.x -o "$SETUP"; bash "$SETUP" >/dev/null; rm -f "$SETUP"
  apt-get install -y -qq nodejs >/dev/null
fi
NODE=$(readlink -f "$(command -v node)")
systemctl enable --now postgresql >/dev/null 2>&1

say "Copying files"
id "$RUNAS" >/dev/null 2>&1 || useradd --system --home-dir "$DIR" --shell /usr/sbin/nologin "$RUNAS"
BUILD=$(mktemp -d); trap 'rm -rf "$BUILD"' EXIT
cp -R "$SRC/backend" "$SRC/frontend" "$SRC/LICENSE" "$BUILD/"
rm -rf "$BUILD"/{backend,frontend}/node_modules "$BUILD/frontend/dist" "$BUILD/backend/.env"
(cd "$BUILD/frontend" && npm ci --silent --no-audit --no-fund && npm run build --silent)
(cd "$BUILD/backend" && npm ci --omit=dev --silent --no-audit --no-fund)
rm -rf "$BUILD/frontend/node_modules"
chmod -R u=rwX,go=rX "$BUILD"

if [ $UPDATE = no ]; then
  say "Creating the database and keys"
  as_pg() { (cd / && runuser -u postgres -- psql -v ON_ERROR_STOP=1 -qtA "$@"); }
  [ -z "$(as_pg -c "SELECT 1 FROM pg_database WHERE datname='$DB'")" ] || fail "a database named $DB already exists, but $ENV_FILE does not. Restore that file, or rename the database."
  PGPORT_LOCAL=$(as_pg -c 'SHOW port')
  DBPASS=$(openssl rand -hex 24)
  if [ -z "$(as_pg -c "SELECT 1 FROM pg_roles WHERE rolname='$DB'")" ]; then as_pg <<<"CREATE ROLE $DB LOGIN PASSWORD '$DBPASS';"; else as_pg <<<"ALTER ROLE $DB LOGIN PASSWORD '$DBPASS';"; fi
  as_pg -c "CREATE DATABASE $DB OWNER $DB"
  HOST=127.0.0.1; [ -n "$DOMAIN" ] || HOST=0.0.0.0
  mkdir -p "$DIR/backend"
  (umask 077; cat > "$ENV_FILE" <<EOF
DATABASE_URL=postgresql://$DB:$DBPASS@127.0.0.1:$PGPORT_LOCAL/$DB
DATABASE_SSL=false
JWT_SECRET=$(openssl rand -hex 32)
BALLOT_SEAL_KEY=$(openssl rand -hex 32)
HOST=$HOST
PORT=$PORT
EOF
  )
  chown "$RUNAS": "$ENV_FILE"; chmod 400 "$ENV_FILE"
fi

cp -p "$ENV_FILE" "$BUILD/backend/.env"
[ $UPDATE = no ] || systemctl stop $APP
rm -rf "$DIR.old"; mv "$DIR" "$DIR.old"; mv "$BUILD" "$DIR"; trap - EXIT; chmod 755 "$DIR"
as_app() { (cd "$DIR/backend" && runuser -u "$RUNAS" -- "$NODE" "$@"); }
as_app migrate.js
if [ $UPDATE = no ]; then printf '%s\n' "$PASS" | as_app admin.js "$EMAIL" "$ORG"; fi

say "Starting the service"
cat > /etc/systemd/system/$APP.service <<EOF
[Unit]
Description=VoterTerminal Free
After=network.target postgresql.service

[Service]
User=$RUNAS
WorkingDirectory=$DIR/backend
ExecStart=$NODE server.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable $APP >/dev/null 2>&1
systemctl restart $APP
PORT=$(sed -n 's/^PORT=//p' "$ENV_FILE")
for _ in $(seq 20); do curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep 1; done
curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null || fail "the app did not start. Look at: journalctl -u $APP"
rm -rf "$DIR.old"
if [ $UPDATE = yes ]; then say "Updated. Your elections and settings were kept."; exit 0; fi

URL="http://$(hostname -I | awk '{print $1}'):$PORT"
if [ -n "$DOMAIN" ]; then
  if port_busy 80 && [[ "$(ss -ltnpH 'sport = :80')" != *nginx* ]]; then
    say "Another web server is using port 80"
    echo "It was left alone. Point $DOMAIN to http://127.0.0.1:$PORT in its settings, and turn on HTTPS. See INSTALL.md."
  else
    say "Setting up nginx and HTTPS"
    apt-get install -y -qq nginx certbot python3-certbot-nginx >/dev/null
    cat > /etc/nginx/sites-available/$APP <<EOF
server {
    listen 80;
    server_name $DOMAIN;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
    ln -sf /etc/nginx/sites-available/$APP /etc/nginx/sites-enabled/$APP
    nginx -t -q && systemctl reload nginx
    certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect \
      || echo "HTTPS is not on yet. When the domain points here, run: sudo certbot --nginx -d $DOMAIN --redirect"
  fi
  URL="https://$DOMAIN"
else
  echo "No domain was given, so traffic is not encrypted. Use this only on a private network you trust."
fi

say "Done"
echo "Voters: $URL"
echo "Admin:  $URL/admin   (sign in as $EMAIL)"
echo "Keep a private backup of $ENV_FILE. Without it, uncounted anonymous ballots cannot be opened."
