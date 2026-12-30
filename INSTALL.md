# Installing VoterTerminal Free

## With the installer

Ubuntu 22.04+ or Debian 12+:

    curl -fsSL https://raw.githubusercontent.com/dadeacon/voterterminal_free/main/install.sh | sudo bash

Point your domain at the server first. The installer checks the server, then asks for your organization's name, an admin email and password, and the domain. After you confirm, it:

- downloads the app from GitHub
- installs PostgreSQL, and Node.js if it is missing
- creates the database `voterterminal_free` and new random keys
- puts the app in `/opt/voterterminal-free` and runs it as the service `voterterminal-free`
- sets up nginx and a free HTTPS certificate, if you gave a domain and no other web server is using port 80
- opens the `ufw` firewall for voters, if it is on and you say yes

If something goes wrong, it shows the reason and keeps a log in `/var/log/voterterminal-free-install.log`. Fix the problem and run the same command again.

To read the installer before you run it, download it first:

    curl -fsSLO https://raw.githubusercontent.com/dadeacon/voterterminal_free/main/install.sh
    less install.sh
    sudo bash install.sh

Without a domain, traffic is not encrypted. Do that only on a private network you trust.

## Behind a web server you already have

Send your domain to `http://127.0.0.1:3100`, or the `PORT` in `/opt/voterterminal-free/backend/.env`, and turn on HTTPS. The web server must be on the same machine and set `X-Forwarded-For` to the visitor's address. Apache example:

    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:3100/
    ProxyPassReverse / http://127.0.0.1:3100/

## Everyday tasks

**Reset a password, or add an admin**

    cd /opt/voterterminal-free/backend
    sudo -u voterterminal node admin.js you@example.org

**Update:** run the same install command again. It installs the newest numbered release, and your elections, settings and keys are kept. Voting stops for a moment while the app restarts, so it asks first if an election is open.

**See problems:** `sudo journalctl -u voterterminal-free`

**Back up:** keep both of these somewhere private, and apart from each other.

    sudo -u postgres pg_dump voterterminal_free > backup.sql
    /opt/voterterminal-free/backend/.env

If `BALLOT_SEAL_KEY` in that file is lost, anonymous ballots that are not counted yet cannot be opened. A backup made during an anonymous election, together with that key, can reveal how people voted. Delete such backups after the count.

## Manual setup

You need Node.js 20+ and PostgreSQL 14+ with an empty database.

    cp .env.example backend/.env      # then fill it in
    cd frontend && npm ci && npm run build
    cd ../backend && npm ci --omit=dev
    node migrate.js
    node admin.js you@example.org "Your organization"
    node server.js

## Tests

    cd backend && npm ci && npm test

The tests start their own temporary database.
