# VoterTerminal Free

Small, private elections on your own server. Made for clubs, boards and associations of up to 50 voters.

## What it does

- Officer elections, yes or no questions, and choosing from a list, with several positions on one ballot
- **Anonymous** votes, sealed until you count them, or **recorded** votes, where admins see how each person voted
- A short setup walkthrough, a voting link and a QR code
- Winner by most votes, more than half, or two-thirds, with an optional quorum
- Rejecting a problem ballot before the count without seeing what it says
- Results as a CSV file for any spreadsheet

## Limits of the free edition

- 50 voters per election
- One organization, and one open election at a time
- One winner per position
- No email sending: you share the voting link yourself

## Install

You need a server with Ubuntu 22.04 or newer, or Debian 12 or newer. From this folder:

    sudo ./install.sh

It creates a new database, keys and admin account on your server, and connects to no outside VoterTerminal service. See [INSTALL.md](INSTALL.md) for updates, backups and manual setup.

## What to know before you rely on it

- **Voters are not verified.** Anybody with the link can type any name and email. Look over the voter list, and reject ballots that should not be there before you count.
- **Anonymous has a limit.** Admins cannot see choices in the app, and after the count the database holds nothing that links a person to a ballot. But the server holds the key until the count, so somebody with full control of the server, or a backup made before the count along with the key, could open ballots.
- **Small votes can give people away.** If everybody votes the same way, everybody knows how everybody voted.
- It is not certified for government elections.

## License

[Elastic License 2.0](LICENSE). Copyright 2026 Black Terminal Software. You may use, change and share it. You may not offer it to others as a hosted or managed service, or remove its notices.
