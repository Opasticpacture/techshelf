# TechShelf

IT asset management web app for IT 340 (Intro to Sys Admin). Employees search for company devices
(laptops, phones, tablets, monitors, accessories), check them out and return them. Admins manage
every device and can remotely lock one.

## Architecture (4 VMs, VMware Workstation, Ubuntu 26.04.1 LTS)

| VM  | Internal IP (VMnet2) | Runs | Port | Internet |
|-----|----------------------|------|------|----------|
| FE  | 10.0.0.10 (+ NAT 192.168.253.137) | Node.js + Express: pages, forwards /api to BE | 3000 | Yes (only this one) |
| BE  | 10.0.0.20 | Node.js + Express API | 4000 | No |
| DB  | 10.0.0.30 | MySQL 8.4 | 3306 | No |
| LOG | 10.0.0.40 | Central log receiver (netcat) | 5140 | No |

VMnet2 is a host-only network (10.0.0.0/24, no DHCP), with static IPs set with nmcli.
Request path: Browser → FE:3000 → BE:4000 → DB:3306. FE and BE also send censored logs to LOG:5140.

## Firewall (UFW, default deny incoming on every VM)
- FE: allow 3000/tcp
- BE: allow 4000/tcp from 10.0.0.10 only
- DB: allow 3306/tcp from 10.0.0.20 only
- LOG: allow 5140/tcp from 10.0.0.10 and 10.0.0.20 only

## Services (systemd, start at boot, restart on failure)
- FE: techshelf-web, techshelf-monitor
- BE: techshelf-api, techshelf-monitor
- DB: mysql
- LOG: techshelf-logreceiver

## Features
- Register and log in (username or email + password)
- MFA with an authenticator app (TOTP, RFC 6238), set up from the Profile page
- Two account types: users manage their own devices; admins manage all devices
- Device search through the API (name/serial number, filter by type)
- Checkout and return; a device checked out to someone can't be taken by another user; status shows Available / Checked out / Locked
- Profile page listing the user's devices
- Remote Lock (admin only): a locked device can't be checked out or returned by anyone, including its holder
- Logging: every request and its return (status code) with a timestamp, PII censored, collected on the LOG VM

## Security
- Passwords hashed with scrypt and a random salt (Node's built-in crypto)
- Parameterized SQL queries (no SQL injection); textContent instead of innerHTML (no XSS)
- Sessions: random 64-character ID stored in MySQL, HttpOnly + SameSite=Strict cookie, 8-hour expiry
- Roles checked on the server (requireLogin → 401, requireAdmin → 403)
- Checkout is one atomic UPDATE, so two users can't take the same device at once
- DB user techshelf_app has only SELECT/INSERT/UPDATE/DELETE and can only connect from 10.0.0.20
- Secrets are in .env (not in GitHub); MySQL listens only on 10.0.0.30
- monitor.sh censors search text, login values, emails and IP addresses before logs leave the VM

## Repository layout
- server.js, public/: front end (FE VM)
- backend/server.js: API (BE VM), needs backend/.env (DB_HOST, DB_USER, DB_PASSWORD, DB_NAME)
- db/schema.sql, db/devices.sql, db/mfa.sql: database tables and sample devices
- monitor/monitor.sh: log shipper (FE and BE)

## Deploy
Edit and commit on the laptop, push to GitHub, then:
- BE: `git pull && sudo systemctl restart techshelf-api`
- FE: `git pull` (restart techshelf-web only if server.js changed)

## Known limits
- The MFA secret is stored as plain text in the DB; no limit on wrong MFA codes
- Remote Lock blocks the device inside TechShelf; a real company would also lock the physical device with MDM software
- If the LOG VM is down, log lines sent during that time are lost

## AI usage
I used Claude (Anthropic) as a guide throughout the project:
- Generated: front-end HTML/CSS/JS, back-end API code (sessions, devices, checkout, admin, MFA),
  SQL schemas, monitor.sh, the systemd service files and this README.
- Explained each command and piece of code so I could understand it, plus study notes and practice questions.
- I set up the VMs, networking, firewall, MySQL and services myself, typed and deployed the code,
  tested every feature and documented the results with screenshots on Trello.