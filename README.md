<p align="center">
  <img src="docs/images/banner.png" alt="VoterTerminal Free: small, private elections on your own server" width="100%">
</p>

<p align="center">
  <b>Run your club, board or association election without handing your data to anybody else.</b>
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#good-to-know">Good to know</a> ·
  <a href="INSTALL.md">Install guide</a> ·
  <a href="USER-GUIDE.md">User guide</a> ·
  <a href="LICENSE">License</a>
</p>

---

## Why use it

| | |
|---|---|
| 🗳️ **Simple for voters** | Open a link or scan a QR code, choose, check, cast. Works on any phone. |
| 🔒 **Secret when it should be** | Anonymous ballots stay sealed until you count them, then they are separated from names. |
| 📋 **Open when it should be** | Recorded votes show how each person voted, and voters are told first. |
| 🧭 **Five short setup steps** | Officer elections, yes or no questions, or choosing from a list. |
| ✋ **Fix problems before the count** | Reject a ballot, or let someone vote again, without seeing what they chose. |
| 📊 **Clear results** | Most votes, more than half, or two-thirds, with an optional quorum and a CSV download. |

## How it works

### 1. Set up the election

The walkthrough asks one thing at a time.

<img src="docs/images/privacy.png" alt="Setup step asking whether votes should be anonymous or recorded" width="100%">

### 2. Share the link, and people vote

<img src="docs/images/voting.png" alt="Three phone screens: the welcome page, the ballot, and the confirmation" width="100%">

### 3. Check who voted

You see names, never choices. Reject any ballot that should not be there.

<img src="docs/images/review.png" alt="List of sealed ballots with buttons to reject or allow voting again" width="100%">

### 4. Count, and get your results

<img src="docs/images/results.png" alt="Results with vote totals and the winner of each position" width="100%">

<sub>The people and the organization in these pictures are made up.</sub>

## Get started

You need a server with **Ubuntu 22.04 or newer**, or **Debian 12 or newer**. Sign in to it and paste this one line:

```bash
curl -fsSL https://raw.githubusercontent.com/dadeacon/voterterminal_free/main/install.sh | sudo bash
```

The installer checks your server, asks for your organization, admin sign-in and web address, and shows its progress. It creates a new database, keys and admin account on your server, then gives you the link to your admin page. The app does not connect to any VoterTerminal service.

Then follow the **[user guide](USER-GUIDE.md)** to run your first election. Updates, backups, password resets and manual setup are in the **[install guide](INSTALL.md)**.

## What the free edition includes

| | Free edition |
|---|---|
| Voters | Up to 50 per election |
| Elections | One open at a time, as many as you like over time |
| Organizations | One |
| Positions on a ballot | Up to 20, with one winner each |
| Vote types | Anonymous or recorded |
| Results | On screen and CSV |
| Email | None. You share the voting link yourself |

## Good to know

> [!IMPORTANT]
> **Voters are not verified.** Anybody with the link can type any name and email. Each email address can vote only once, but the app does not check who owns it. Look over the voter list, and reject ballots that should not be there before you count. The [user guide](USER-GUIDE.md) shows how.

- **Anonymous has a limit.** Admins cannot see choices in the app, and after the count the database holds nothing that links a person to a ballot. But the server holds the key until the count, so somebody with full control of the server, or a backup made before the count along with the key, could open ballots.
- **Small votes can give people away.** If everybody votes the same way, everybody knows how everybody voted.
- **Not for government elections.** It is not certified for them.

<details>
<summary><b>For developers</b></summary>

<br>

Node.js and Express, PostgreSQL, and React.

| Folder | What is in it |
|---|---|
| `backend/` | The server, database setup, ballot sealing and counting rules |
| `backend/test/` | End-to-end tests that start their own temporary database |
| `frontend/` | The voter and admin pages |

```bash
cd backend && npm ci && npm test
```

</details>

## License

[Elastic License 2.0](LICENSE). Copyright 2026 Black Terminal Software.

You may use, change and share it. You may not offer it to others as a hosted or managed service, or remove its notices.
