#!/usr/bin/env bash
# VoterTerminal Free: guided installer for Ubuntu 22.04+ and Debian 12+.
#
#   curl -fsSL https://raw.githubusercontent.com/dadeacon/voterterminal_free/main/install.sh | sudo bash
#
# Creates a new local database, new keys and a new admin account on this server.
# Run the same command again to update; your elections, settings and keys are kept.
# Everything is inside functions, so a download that is cut short runs nothing.
set -euo pipefail

APP=voterterminal-free; DB=voterterminal_free; RUNAS=voterterminal; DIR=/opt/$APP; ENV_FILE=$DIR/backend/.env
UNIT=/etc/systemd/system/$APP.service; LOG=/var/log/$APP-install.log
VERSION=1.1.0 # the numbered release this installs; the tag has to exist on GitHub
SOURCE=${VT_SOURCE:-https://codeload.github.com/dadeacon/voterterminal_free/tar.gz/refs/tags/v$VERSION}
WORK=''; NEW=yes; HAVE_ENV=no; SWAPPED=no; STEP=0; STEPS=5; JOB=''; JOBS=0; JOBS_DONE=0; BAR=''; WIDE=no
ORG=''; EMAIL=''; PASS=''; DOMAIN=''; PORT=3100; OPEN_FIREWALL=no; HTTPS=no; NODE=''

# ---- What the person sees ----

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  B=$'\e[1m'; DIM=$'\e[2m'; BLUE=$'\e[1;34m'; GREEN=$'\e[32m'; YELLOW=$'\e[33m'; RED=$'\e[31m'; X=$'\e[0m'
else B=''; DIM=''; BLUE=''; GREEN=''; YELLOW=''; RED=''; X=''; fi

step() { STEP=$((STEP + 1)); printf '\n%s[%s/%s] %s%s\n\n' "$BLUE" "$STEP" "$STEPS" "$*" "$X"; }
ok()   { printf '  %s✓%s %s\n' "$GREEN" "$X" "$*"; }
warn() { printf '  %s!%s %s\n' "$YELLOW" "$X" "$*"; }
note() { printf '  %s%s%s\n' "$DIM" "$*" "$X"; }
fail() { printf '\n  %s✗ %s%s\n' "$RED" "$*" "$X" >&2; exit 1; }

banner() {
  printf '\n%s' "$BLUE"
  cat <<'ART'
  __   __   _          _____              _           _
  \ \ / /__| |_ ___ _ |_   _|__ _ _ _ __ (_)_ _  __ _| |
   \ V / _ \  _/ -_) '_|| |/ -_) '_| '  \| | ' \/ _` | |
    \_/\___/\__\___|_|  |_|\___|_| |_|_|_|_|_||_\__,_|_|
ART
  printf '%s' "$X"
  cat <<'ART'

              .---------.
              | [x] --- |
              | [ ] --- |          F R E E   E D I T I O N
       .------|         |------.
       |      '========='      |   Small, private elections
       |                       |   on your own server
       |        V O T E        |
       '-----------------------'
ART
}

# With "curl | sudo bash" the script itself arrives on standard input, so answers are read from the terminal (fd 3).
ask() { # ask VARIABLE "Question" ["default"]
  local reply=''
  printf '  %s%s%s%s ' "$B" "$2" "$X" "${3:+ [$3]}"
  IFS= read -r -u 3 reply || fail "no answer could be read, so the install stopped."
  reply="${reply#"${reply%%[![:space:]]*}"}"; reply="${reply%"${reply##*[![:space:]]}"}"
  printf -v "$1" '%s' "${reply:-${3:-}}"
}
ask_secret() {
  local reply=''
  printf '  %s%s%s ' "$B" "$2" "$X"
  IFS= read -rs -u 3 reply || fail "no answer could be read, so the install stopped."
  echo; printf -v "$1" '%s' "$reply"
}
yes_no() { # yes_no "Question" Y|N
  local yn=''
  while :; do
    ask yn "$1 (y/n)" "$2"
    case "$yn" in [Yy]|[Yy][Ee][Ss]) return 0 ;; [Nn]|[Nn][Oo]) return 1 ;; esac
    warn "Please type y or n."
  done
}

bar() { # sets BAR to the share of steps finished, such as "█████░░░░░  50%"
  local width=20 full i; full=$((JOBS ? JOBS_DONE * width / JOBS : 0)); BAR=''
  for ((i = 0; i < width; i++)); do if [ $i -lt $full ]; then BAR+='█'; else BAR+='░'; fi; done
  printf -v BAR '%s%s%s %3d%%' "$GREEN" "$BAR" "$X" $((JOBS ? JOBS_DONE * 100 / JOBS : 0))
}

# Runs a function or command quietly, with a progress bar. Its output goes to the log, and is shown if it fails.
# Sets RC. Always call run and must on their own line: inside "if" or "||", bash would ignore errors in the step.
run() { # run "What is happening" command...
  local label=$1 pid i=0 t frames='|/-\' start=$SECONDS; shift; RC=0
  ( set -e; "$@" ) >>"$LOG" 2>&1 </dev/null &
  pid=$!; JOB=$pid
  if [ -t 1 ]; then
    if [ $WIDE = yes ]; then bar; BAR+='  '; else BAR=''; fi
    while kill -0 "$pid" 2>/dev/null; do
      t=$((SECONDS - start))
      printf '\r  %s%s%s%s %s %s%d:%02d%s' "$BAR" "$BLUE" "${frames:i++%4:1}" "$X" "$label" "$DIM" $((t / 60)) $((t % 60)) "$X"
      sleep 0.15
    done
    printf '\r\e[K'
  fi
  wait "$pid" || RC=$?
  JOB=''; JOBS_DONE=$((JOBS_DONE + 1))
  if [ $RC -eq 0 ]; then ok "$label $DIM($((SECONDS - start))s)$X"; return; fi
  printf '  %s✗ %s%s\n\n  The last lines of the log:\n' "$RED" "$label" "$X"
  tail -n 12 "$LOG" | sed 's/^/    /'
}
must() { run "$@"; [ $RC -eq 0 ] || exit 1; }

# ---- Checks ----

port_busy() { [ -n "$(ss -ltnH "sport = :$1")" ]; }
web_server_is_other() { port_busy 80 && [[ "$(ss -ltnpH 'sport = :80')" != *nginx* ]]; }
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

check_system() {
  # shellcheck disable=SC1091
  . /etc/os-release
  case "$ID" in
    ubuntu) [ "${VERSION_ID%%.*}" -ge 22 ] || fail "Ubuntu $VERSION_ID is too old. Version 22.04 or newer is needed." ;;
    debian) [ "${VERSION_ID:-99}" -ge 12 ] || fail "Debian $VERSION_ID is too old. Version 12 or newer is needed." ;;
    *) case " ${ID_LIKE:-} " in *" debian "*|*" ubuntu "*) ;; *) fail "only Ubuntu and Debian are supported. INSTALL.md has a manual setup." ;; esac ;;
  esac
  ok "${PRETTY_NAME:-$ID}"
  [ -d /run/systemd/system ] || fail "this system does not run systemd, which keeps the app running."

  local major; major=$(node_major)
  if [ "$major" -gt 0 ] && [ "$major" -lt 20 ]; then
    fail "Node.js $major is installed, but version 20 or newer is needed. Upgrade it first, because other programs may depend on it."
  fi
  local free_mb mem_mb
  free_mb=$(df -Pm /opt | awk 'NR==2 {print $4}')
  [ "$free_mb" -ge 2000 ] || fail "only $free_mb MB of disk space is free. At least 2000 MB is needed."
  ok "Enough disk space"
  mem_mb=$(awk '/^(MemTotal|SwapTotal):/ {t += $2} END {print int(t / 1024)}' /proc/meminfo)
  if [ "$mem_mb" -ge 900 ]; then ok "Enough memory"; else warn "This server has only $mem_mb MB of memory. The install may fail; 1 GB is recommended."; fi
}

# An update restarts the app, so voting stops for a moment. Ask first if an election is open.
OPEN_NOW="SELECT COUNT(*) FROM elections WHERE closed_at IS NULL AND start_time <= NOW() AND end_time > NOW()"
check_open_election() {
  local open; open=$(as_pg -d "$DB" -c "$OPEN_NOW" 2>/dev/null) || open=unknown
  if [ "$open" = 0 ]; then ok "No election is open"; return; fi
  if [ "$open" = unknown ]; then warn "It was not possible to check whether an election is open."
  else warn "An election is open for voting right now."; fi
  note "Updating stops voting for a minute or so. Votes already cast are kept."
  { exec 3</dev/tty; } 2>/dev/null || fail "run this in a terminal window to confirm, or wait until voting closes."
  if ! yes_no "Update anyway?" N; then echo "  Nothing was changed."; exit 0; fi
}

# ---- Questions ----

ask_domain() {
  echo
  note "A web address, such as vote.example.org, gives voters a secure (HTTPS) link."
  note "At your domain company, point it to this server first: $(hostname -I | tr ' ' '\n' | grep -v : | head -1)"
  note "Leave it empty only for a private network you trust. Traffic will not be encrypted."
  while :; do
    ask DOMAIN "Web address (or press Enter to skip):"
    DOMAIN=${DOMAIN#http://}; DOMAIN=${DOMAIN#https://}; DOMAIN=${DOMAIN%%/*}; DOMAIN=${DOMAIN,,}
    if [ -z "$DOMAIN" ]; then
      if yes_no "Continue without a web address or encryption?" N; then return; fi
      continue
    fi
    if [[ ! "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]*[a-z][a-z0-9-]*$ ]]; then
      warn "That is not a web address. It should look like vote.example.org."; continue
    fi
    local points_to; points_to=$( (getent ahosts "$DOMAIN" || true) | awk '{print $1}' | sort -u | paste -sd ' ')
    if [ -z "$points_to" ]; then
      warn "$DOMAIN does not point anywhere yet. HTTPS cannot be turned on until it does."
      if yes_no "Use it anyway?" N; then return; fi
      continue
    fi
    local ip; for ip in $points_to; do
      if [[ " $(hostname -I) " == *" $ip "* ]]; then ok "$DOMAIN points to this server"; return; fi
    done
    warn "$DOMAIN points to $points_to, which is not an address this server knows as its own."
    note "That is normal with some cloud hosts. Otherwise, check the domain's settings."
    if yes_no "Use it?" Y; then return; fi
  done
}

ask_questions() {
  while :; do
    while :; do ask ORG "Organization name:" "$ORG"; [ -n "$ORG" ] && break; warn "Voters see this name, so it is needed."; done
    while :; do
      ask EMAIL "Your email, for signing in as the admin:" "$EMAIL"
      [[ "$EMAIL" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] && break
      warn "That is not an email address."; EMAIL=''
    done
    note "Nothing appears while you type a password."
    local again
    while :; do
      ask_secret PASS "Choose a password (8 characters or more):"
      if [ ${#PASS} -lt 8 ]; then warn "That is too short."; continue; fi
      if [ "$(printf %s "$PASS" | wc -c)" -gt 72 ]; then warn "That is too long. The most is 72 characters."; continue; fi
      ask_secret again "Same password again:"
      [ "$PASS" = "$again" ] && break; warn "Those do not match. Try again."
    done
    ask_domain
    OPEN_FIREWALL=no
    if command -v ufw >/dev/null && [[ "$(LC_ALL=C ufw status)" == *"Status: active"* ]]; then
      echo; if yes_no "This server's firewall is on. Let voters through it?" Y; then OPEN_FIREWALL=yes; fi
    fi
    printf '\n  %sPlease check%s\n' "$B" "$X"
    printf '    Organization  %s\n    Admin         %s\n    Web address   %s\n' "$ORG" "$EMAIL" "${DOMAIN:-none (private network, not encrypted)}"
    printf '    Firewall      %s\n\n' "$([ $OPEN_FIREWALL = yes ] && echo 'will be opened for voters' || echo 'will not be changed')"
    if yes_no "Install now?" Y; then return; fi
    if ! yes_no "Change your answers?" Y; then echo "  Nothing was installed."; exit 0; fi
    echo
  done
}

# ---- Work (each runs under "run") ----

export DEBIAN_FRONTEND=noninteractive
apt_install() { apt-get install -y -q -o DPkg::Lock::Timeout=300 "$@"; }
install_packages() { apt-get update -q; apt_install curl ca-certificates openssl iproute2 postgresql qrencode; systemctl enable --now postgresql; }
install_node() { curl -fsSL https://deb.nodesource.com/setup_24.x -o "$WORK/node-setup"; bash "$WORK/node-setup"; apt_install nodejs; }
download() {
  curl -fsSL --retry 3 "$SOURCE" -o "$WORK/app.tar.gz"
  mkdir "$WORK/src"; tar -xzf "$WORK/app.tar.gz" -C "$WORK/src" --strip-components=1 --no-same-owner
  [ -f "$WORK/src/backend/server.js" ]
}
build() {
  mkdir "$WORK/app"; cp -R "$SRC/backend" "$SRC/frontend" "$SRC/LICENSE" "$WORK/app/"
  rm -rf "$WORK/app"/{backend,frontend}/node_modules "$WORK/app/frontend/dist" "$WORK/app/backend/.env"
  cd "$WORK/app/frontend"; npm ci --no-audit --no-fund; npm run build
  cd "$WORK/app/backend"; npm ci --omit=dev --no-audit --no-fund
  rm -rf "$WORK/app/frontend/node_modules"; chmod -R u=rwX,go=rX "$WORK/app"
}
as_pg()  { (cd / && runuser -u postgres -- psql -v ON_ERROR_STOP=1 -qtA "$@"); }
as_app() { (cd "$DIR/backend" && runuser -u "$RUNAS" -- "$NODE" "$@"); }

create_database() {
  local pgport dbpass verb=CREATE
  if [ -n "$(as_pg -c "SELECT 1 FROM pg_database WHERE datname='$DB'")" ]; then
    echo "A database named $DB already exists, but $ENV_FILE does not. Restore that file, or rename the database."; return 1
  fi
  pgport=$(as_pg -c 'SHOW port'); dbpass=$(openssl rand -hex 24)
  [ -z "$(as_pg -c "SELECT 1 FROM pg_roles WHERE rolname='$DB'")" ] || verb=ALTER
  as_pg <<<"$verb ROLE $DB LOGIN PASSWORD '$dbpass';"
  mkdir -p "$DIR/backend"
  (umask 077; cat > "$ENV_FILE.new" <<EOF
DATABASE_URL=postgresql://$DB:$dbpass@127.0.0.1:$pgport/$DB
DATABASE_SSL=false
JWT_SECRET=$(openssl rand -hex 32)
BALLOT_SEAL_KEY=$(openssl rand -hex 32)
HOST=127.0.0.1
PORT=$PORT
EOF
  )
  as_pg -c "CREATE DATABASE $DB OWNER $DB"
  mv "$ENV_FILE.new" "$ENV_FILE"
}
put_in_place() {
  id "$RUNAS" >/dev/null 2>&1 || useradd --system --home-dir "$DIR" --shell /usr/sbin/nologin "$RUNAS"
  if [ $NEW = yes ]; then sed -i "s/^HOST=.*/HOST=$([ -n "$DOMAIN" ] && echo 127.0.0.1 || echo 0.0.0.0)/" "$ENV_FILE"; fi
  cp "$ENV_FILE" "$WORK/app/backend/.env"
  chown "$RUNAS": "$WORK/app/backend/.env"; chmod 400 "$WORK/app/backend/.env"
  [ $NEW = yes ] || systemctl stop $APP
  rm -rf "$DIR.old"; mv "$DIR" "$DIR.old"; mv "$WORK/app" "$DIR"; chmod 755 "$DIR"
}
create_admin() { printf '%s\n' "$PASS" | as_app admin.js "$EMAIL" "$ORG"; }
start_service() {
  cat > "$UNIT" <<EOF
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
  systemctl daemon-reload; systemctl enable $APP; systemctl restart $APP
  local _; for _ in $(seq 30); do if curl -fs "http://127.0.0.1:$PORT/api/health"; then return 0; fi; sleep 1; done
  journalctl -u $APP -n 10 --no-pager; return 1
}
open_firewall() { if [ -n "$DOMAIN" ]; then ufw allow 80/tcp; ufw allow 443/tcp; else ufw allow "$PORT/tcp"; fi; }
setup_nginx() {
  apt_install nginx certbot python3-certbot-nginx
  cat > /etc/nginx/sites-available/$APP <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
  [ -f /proc/net/if_inet6 ] || sed -i '/\[::\]/d' /etc/nginx/sites-available/$APP
  ln -sf /etc/nginx/sites-available/$APP /etc/nginx/sites-enabled/$APP
  nginx -t; systemctl enable --now nginx; systemctl reload nginx
}
setup_https() { certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect; }

# If an update fails after the new files are in place, the old version goes back.
finish() {
  local rc=$?
  set +e # keep going even if the terminal is gone
  trap - EXIT; trap '' INT HUP TERM
  if [ -n "$JOB" ]; then printf '\n  Stopping...\n'; kill "$JOB" 2>/dev/null || true; wait "$JOB" 2>/dev/null || true; fi
  stty echo <&3 2>/dev/null || true
  if [ $rc -ne 0 ]; then
    if [ $SWAPPED = yes ]; then
      if [ -d "$DIR.old" ]; then rm -rf "$DIR"; mv "$DIR.old" "$DIR"; fi
      # The app may be stopped by now, whether or not its files were replaced.
      if [ $NEW = no ]; then
        if systemctl restart $APP; then warn "The update did not finish, so the version you had is running again."
        else warn "The update did not finish and the app is not running. Try: sudo systemctl restart $APP"; fi
      fi
    fi
    [ $STEP -lt 3 ] || printf '\n  Full log: %s\n  After fixing the problem, run the same command again.\n' "$LOG"
  fi
  [ -z "$WORK" ] || rm -rf "$WORK"
  exit $rc
}

# ---- The install ----

# How many steps this install will run, for the progress bar. Keep it in line with main.
count_jobs() {
  JOBS=5 # packages, build, put in place, prepare database, start
  if [ "$(node_major)" -eq 0 ] || ! command -v npm >/dev/null; then JOBS=$((JOBS + 1)); fi
  if [ "$SRC" = download ]; then JOBS=$((JOBS + 1)); fi
  if [ $HAVE_ENV = no ]; then JOBS=$((JOBS + 1)); fi
  if [ $NEW = yes ]; then JOBS=$((JOBS + 1)); fi
  if [ $OPEN_FIREWALL = yes ]; then JOBS=$((JOBS + 1)); fi
  if [ $NEW = yes ] && [ -n "$DOMAIN" ] && ! web_server_is_other; then JOBS=$((JOBS + 2)); fi
}

main() {
  [ "$EUID" -eq 0 ] || fail "this needs administrator rights. Put sudo before bash."
  exec 3</dev/null
  banner
  [ -f "$ENV_FILE" ] && HAVE_ENV=yes
  # The service is written last, so settings without a service mean an earlier install did not finish.
  if [ $HAVE_ENV = yes ] && [ -f "$UNIT" ]; then NEW=no; STEPS=4; fi
  trap finish EXIT; trap 'exit 130' INT; trap 'exit 143' TERM; trap 'exit 129' HUP

  step "Checking this server"
  check_system

  if [ $NEW = yes ]; then
    { exec 3</dev/tty; } 2>/dev/null || fail "this installer asks questions, so run it in a terminal window."
    [ $HAVE_ENV = no ] || note "An earlier install did not finish. This one picks up from there."
    step "A few questions"
    ask_questions
  else
    note "VoterTerminal Free is already here, so this updates it. Your elections, settings and keys are kept."
    check_open_election
    STEP=1
  fi

  (umask 077; : > "$LOG"); chmod 600 "$LOG"
  WORK=$(mktemp -d)
  # Run from a downloaded folder, it installs that folder. Run through curl, it fetches the app.
  SRC=download; local self=${BASH_SOURCE[0]:-} cols
  if [ -n "$self" ] && [ -f "$self" ]; then
    self="$(cd "$(dirname "$self")" && pwd)"
    if [ -f "$self/backend/server.js" ] && [ "$self" != "$DIR" ]; then SRC=$self; fi
  fi
  count_jobs
  cols=$( (stty size </dev/tty) 2>/dev/null | cut -d' ' -f2) || true
  if [ "${cols:-0}" -ge 78 ]; then WIDE=yes; fi
  if [ $NEW = yes ]; then step "Getting everything ready"; else step "Getting the new version"; fi
  note "This can take a few minutes."
  must "Installing the database and tools" install_packages
  if [ "$(node_major)" -eq 0 ]; then must "Installing Node.js" install_node
  elif ! command -v npm >/dev/null; then must "Installing npm" apt_install npm; fi
  NODE=$(readlink -f "$(command -v node)")

  if [ "$SRC" = download ]; then
    must "Downloading VoterTerminal Free $VERSION" download; SRC="$WORK/src"
  fi
  must "Building the app" build

  step "Setting it up"
  if [ $HAVE_ENV = no ]; then
    while port_busy $PORT; do PORT=$((PORT + 1)); done
    must "Creating the database and private keys" create_database
  fi
  PORT=$(sed -n 's/^PORT=//p' "$ENV_FILE")
  SWAPPED=yes
  must "Putting the app in place" put_in_place
  must "Preparing the database" as_app migrate.js
  if [ $NEW = yes ]; then must "Creating your admin sign-in" create_admin; fi
  must "Starting VoterTerminal" start_service
  SWAPPED=no; rm -rf "$DIR.old"

  if [ $NEW = no ]; then
    bar; printf '\n  %s\n' "$BAR"
    printf '\n  %s✓ Updated.%s Your elections and settings were kept.\n\n' "$GREEN" "$X"; return
  fi

  if [ $OPEN_FIREWALL = yes ]; then run "Opening the firewall for voters" open_firewall; fi
  local url; url="http://$(hostname -I | awk '{print $1}'):$PORT"
  local own_web_server=no
  if [ -n "$DOMAIN" ]; then
    url="http://$DOMAIN"
    if web_server_is_other; then own_web_server=yes; url="https://$DOMAIN"
    else
      run "Setting up the web server" setup_nginx
      if [ $RC -ne 0 ]; then own_web_server=failed
      else
        run "Turning on HTTPS" setup_https
        if [ $RC -eq 0 ]; then HTTPS=yes; url="https://$DOMAIN"; fi
      fi
    fi
  fi

  step "Done"
  JOBS_DONE=$JOBS; bar; printf '  %s\n\n' "$BAR"
  printf '  %s✓ VoterTerminal Free is installed.%s\n\n' "$GREEN" "$X"
  printf '    Admin page    %s%s/admin%s\n    Sign in as    %s\n    Voter page    %s\n\n' "$B" "$url" "$X" "$EMAIL" "$url"
  if [ $own_web_server = yes ]; then
    warn "One step left: another web server is already using this machine, so it was not changed."
    note "In its settings, send $DOMAIN to http://127.0.0.1:$PORT and turn on HTTPS. INSTALL.md has an example."
  elif [ $own_web_server = failed ]; then
    warn "The app is running, but nginx could not be set up, so voters cannot reach it yet."
    note "Fix nginx, then send $DOMAIN to http://127.0.0.1:$PORT and turn on HTTPS. Log: $LOG"
  elif [ -n "$DOMAIN" ] && [ $HTTPS = no ]; then
    warn "HTTPS is not on yet, so do not run a real election. Once $DOMAIN points here, run:"
    echo "      sudo certbot --nginx -d $DOMAIN --redirect"
  elif [ -z "$DOMAIN" ]; then
    warn "Traffic is not encrypted. Use this only on a private network you trust."
  fi
  if [ $own_web_server = no ]; then echo "  Scan to open the admin page on your phone:"; qrencode -t ANSIUTF8 -m 2 "$url/admin" || true; fi
  warn "Keep a private copy of $ENV_FILE"
  note "Without it, anonymous ballots that are not counted yet cannot be opened."
  echo
}

main "$@"
