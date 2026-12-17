<div align="center">

# ⇄ CampusSwap

**A marketplace only for students on your campus.**
Pick up last year's textbooks, notes, calculators and lab gear from seniors, and pass yours on when you're done.

<p>
  <img alt="Node.js 22+" src="https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white">
  <img alt="Express 4" src="https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white">
  <img alt="Vanilla JS" src="https://img.shields.io/badge/frontend-plain%20HTML%2FCSS%2FJS-F7DF1E?logo=javascript&logoColor=black">
  <img alt="Tests" src="https://img.shields.io/badge/tests-26%20passing-2ea44f">
  <img alt="Dependencies" src="https://img.shields.io/badge/runtime%20deps-2-blue">
</p>

[Screenshots](#screenshots) ·
[Features](#features) ·
[How it works](#how-it-works) ·
[Security](#security-model) ·
[Run it locally](#run-it-locally) ·
[Deploy](#deploying)

<br>

<img src="docs/screenshots/home.png" alt="CampusSwap homepage" width="100%">

</div>

---

## Why this exists

Every semester the same thing happens. Seniors have a shelf of Grewal, Thareja and Rosen they'll never open again. First years are about to pay full price for the exact same books, plus a lab coat and an fx-991 they'll use for one year.

General marketplaces don't fix this. You're dealing with strangers, people ask for UPI payments up front, and nobody wants to meet someone they found online at a random location.

CampusSwap keeps it inside the college:

- **Only verified students get in.** Sign-in needs a code sent to a `@jainuniversity.ac.in` inbox.
- **Every handover happens on campus**, at a pickup spot like the main library or Block A lobby.
- **There are no fees and no in-app payments.** You chat, meet, and swap.
- **Students moderate it themselves.** Reports, auto-hiding and an admin dashboard handle the occasional bad actor.

---

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/browse.png" alt="Browse page with filters"></td>
    <td width="50%"><img src="docs/screenshots/listing-detail.png" alt="Listing detail"></td>
  </tr>
  <tr>
    <td align="center"><b>Browse</b>: search by title or course code, filter by category, deal type, condition, price and pickup spot</td>
    <td align="center"><b>Listing detail</b>: price vs. buying new, condition, course code, pickup spot and similar items</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/messages.png" alt="Private chat"></td>
    <td width="50%"><img src="docs/screenshots/sign-in.png" alt="College email sign-in"></td>
  </tr>
  <tr>
    <td align="center"><b>Messages</b>: private buyer and seller chat, tied to the listing</td>
    <td align="center"><b>Sign in</b>: 6-digit code to a college inbox, no passwords</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/wishlist.png" alt="Wishlist"></td>
    <td width="50%"><img src="docs/screenshots/profile.png" alt="Public student profile"></td>
  </tr>
  <tr>
    <td align="center"><b>Wishlist</b>: hearted items, private to your account</td>
    <td align="center"><b>Profiles</b>: verified badge, course, listings. Other students only see a masked email</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/notifications.png" alt="Notifications"></td>
    <td width="50%"><img src="docs/screenshots/admin.png" alt="Admin and safety dashboard"></td>
  </tr>
  <tr>
    <td align="center"><b>Notifications</b>: new messages, listing activity and (for admins) new reports</td>
    <td align="center"><b>Admin &amp; Safety</b>: report queue, listing removal, account suspension</td>
  </tr>
</table>

<details>
<summary><b>📱 On a phone</b></summary>
<br>
<p align="center">
  <img src="docs/screenshots/mobile-browse.png" alt="Browse on mobile" width="300">
  &nbsp;&nbsp;&nbsp;
  <img src="docs/screenshots/mobile-messages.png" alt="Chat on mobile" width="300">
</p>
</details>

> The screenshots use demo accounts and the sample listings CampusSwap seeds on first run. No real student data is shown.

---

## Features

| | |
|---|---|
| 🔐 **College-email sign-in** | 6-digit one-time codes, valid for 10 minutes, locked after 5 wrong guesses. Only domains in `ALLOWED_DOMAINS` can join. |
| 🔎 **Browse & search** | Search title, course code (e.g. `24MAT101`) or description. Filter by 6 categories, Sell / Swap / Free, condition, max price and pickup spot. Sort by newest, oldest or price. |
| 📸 **Listings with photos** | Photos are resized in the browser before upload, then checked by file signature on the server (JPEG, PNG, WebP, max 3 MB). Live card preview while you type. |
| 💬 **Private chat** | One thread per buyer per listing, unread counts, quick replies ("Is this still available?"). Only the two people in a thread can read it. |
| ♥ **Wishlist** | Heart any listing from Browse, the homepage or a profile. Saved per account and kept across logins. |
| 🏷️ **Sold Out status** | Sellers mark items sold or available again. Sold items get a **SOLD OUT** stamp and messaging is turned off. |
| 👤 **Student profiles** | Bio, course, profile picture, verified badge and active listings. Other students see `a***o@…`, never your full email. |
| 🔔 **Notifications** | A bell badge and feed for new messages, listing activity and moderation events. |
| 🛡️ **Reports & moderation** | Report a listing or a user. A listing reported by 3 different students hides itself until an admin reviews it. Admins can resolve reports, remove or restore listings, and suspend accounts. |
| 🌗 **Light & dark** | Follows the system theme, with a toggle in the header. |

---

## How it works

### A swap, end to end

```mermaid
flowchart LR
    A["🎓 Senior lists<br/>Grewal, ₹350"] --> B["🔎 First year finds it<br/>search: 24MAT101"]
    B --> C["💬 Messages seller<br/>Is this still available?"]
    C --> D["📍 Agree on a<br/>campus pickup spot"]
    D --> E["🤝 Meet and swap"]
    E --> F["🏷️ Seller marks it<br/>Sold Out"]
```

### Architecture

The whole app is one Node.js process. Express serves both the static frontend and a JSON API. Data lives in a single SQLite file plus an `uploads/` folder, both under `DATA_DIR`.

```mermaid
flowchart TB
    subgraph Client["Browser: plain HTML, CSS and JS"]
        UI["Pages<br/>index · browse · messages · profile<br/>wishlist · notifications · admin"]
    end

    subgraph Server["Node.js 22 + Express"]
        MW["Security middleware<br/>CSP · nosniff · frame DENY<br/>CORS allow-list · CSRF checks"]
        AUTH["/api/auth<br/>OTP and sessions"]
        LIST["/api/listings<br/>browse · CRUD · wishlist"]
        THR["/api/threads<br/>private chat"]
        PROF["/api/profiles"]
        NOTIF["/api/notifications"]
        REP["/api/reports and /api/admin<br/>moderation"]
        UP["/api/uploads and /uploads<br/>photo upload and serving"]
    end

    subgraph Storage["DATA_DIR (persistent volume)"]
        DB[("campusswap.db<br/>SQLite, WAL mode")]
        FILES[["uploads/<br/>random-named images"]]
    end

    MAIL["📧 Email delivery<br/>Brevo HTTPS API or SMTP<br/>(dev: code printed in terminal)"]

    UI -- "fetch + session cookie" --> MW
    MW --> AUTH & LIST & THR & PROF & NOTIF & REP & UP
    AUTH & LIST & THR & PROF & NOTIF & REP --> DB
    UP --> FILES
    UP --> DB
    AUTH --> MAIL
```

### Signing in

There are no passwords. A student proves they own a college inbox, and the server gives them a session cookie.

```mermaid
sequenceDiagram
    autonumber
    actor S as Student
    participant B as Browser
    participant API as Express /api/auth
    participant DB as SQLite
    participant M as Email (Brevo / SMTP)

    S->>B: Name + college email
    B->>API: POST /request
    API->>API: Domain in ALLOWED_DOMAINS? Rate limit OK?
    API->>DB: Store SHA-256(code), expires in 10 min
    API->>M: Send 6-digit code
    M-->>S: Your CampusSwap sign-in OTP is 482913
    S->>B: Enters code
    B->>API: POST /verify
    API->>DB: Compare hash, count attempts (max 5)
    API->>DB: Create session, store SHA-256(token)
    API-->>B: Set-Cookie (HttpOnly, SameSite, Secure on HTTPS)
    B-->>S: Signed in ✓
```

### Listing lifecycle

```mermaid
stateDiagram-v2
    [*] --> Available: Student posts listing
    Available --> SoldOut: Seller marks sold
    SoldOut --> Available: Seller marks available
    Available --> Hidden: 3 students report it
    Available --> Hidden: Seller's account suspended
    Hidden --> Available: Admin restores
    Available --> Removed: Admin removes
    Hidden --> Removed: Admin removes
    Removed --> Available: Admin restores
    Available --> [*]: Seller deletes
    SoldOut --> [*]: Seller deletes
```

### Moderation

```mermaid
flowchart TD
    R["🚩 Student reports a listing or user<br/>scam · pirated PDF · unsafe item · harassment · fake"] --> N["🔔 Every admin is notified"]
    R --> C{"3+ different students<br/>reported this listing?"}
    C -- yes --> H["Listing auto-hidden<br/>and seller notified"]
    C -- no --> Q
    H --> Q["📋 Admin report queue<br/>Pending · Reviewed · Resolved"]
    N --> Q
    Q --> A1["Remove or restore listing"]
    Q --> A2["Suspend account<br/>(sessions stop working and<br/>their active listings are hidden)"]
    Q --> A3["Mark reviewed or resolved<br/>with an admin note"]
```

### Data model

```mermaid
erDiagram
    users ||--o{ sessions : "signs in with"
    users ||--o{ listings : sells
    users ||--o{ uploads : owns
    users ||--o{ saved : hearts
    users ||--o{ notifications : receives
    users ||--o{ reports : files
    listings ||--o{ threads : "discussed in"
    listings ||--o{ saved : "saved as"
    threads ||--o{ messages : contains
    threads ||--o{ thread_reads : "read state"

    users {
        int id PK
        text email UK
        text name
        int is_admin
        int is_banned
        text course
        text bio
        text avatar_url
    }
    login_codes {
        int id PK
        text email
        text code_hash "SHA-256, never plaintext"
        int expires_at
        int attempts
        int used
    }
    sessions {
        int id PK
        int user_id FK
        text token_hash UK "SHA-256 of cookie value"
        int expires_at
    }
    listings {
        int id PK
        int user_id FK
        text title
        text category
        text deal_type "Sell, Swap, Free"
        int price
        int original_price
        text condition
        text course_code
        text pickup_spot
        text status "active, sold, hidden, removed"
    }
    threads {
        int id PK
        int listing_id FK
        int buyer_id FK
        int seller_id FK
    }
    messages {
        int id PK
        int thread_id FK
        int sender_id FK
        text body
    }
    reports {
        int id PK
        int reporter_id FK
        text target_type "listing or user"
        text reason
        text status "Pending, Reviewed, Resolved"
    }
```

---

## Security model

CampusSwap handles real students' emails, chats and photos, so security was designed in from the start. Here's what each control protects against and where to find it:

| Threat | What CampusSwap does | Where |
|---|---|---|
| Outsiders signing up | Only email domains in `ALLOWED_DOMAINS` can request a code | [`auth.js`](auth.js) |
| Guessing the 6-digit code | Codes expire in 10 min, lock after 5 wrong tries, and requests are rate limited (5 per email and 60 per IP every 15 min) | [`auth.js`](auth.js) |
| Database leak exposing codes or sessions | Login codes and session tokens are stored only as SHA-256 hashes | [`auth.js`](auth.js), [`db.js`](db.js) |
| Session theft through XSS | Session cookie is `HttpOnly` and `SameSite`, `Secure` with the `__Host-` prefix on HTTPS. Strict CSP with `script-src 'self'` | [`auth.js`](auth.js), [`server.js`](server.js) |
| Cross-site request forgery | Every write needs an `X-Requested-With: CampusSwap` header and a matching `Origin` | [`auth.js`](auth.js) |
| Malicious file uploads | Signed-in users only. File type comes from the file's own signature (JPEG, PNG or WebP), not its name. Max 3 MB, random 128-bit filenames, served with `nosniff` and `default-src 'none'` | [`uploads.js`](uploads.js) |
| Path traversal through `/uploads/` | Filenames must match `^[a-f0-9]{32}\.(jpg\|png\|webp)$` before touching the disk | [`uploads.js`](uploads.js) |
| Using someone else's photo as your avatar | The server checks that the upload belongs to you before saving it | [`profiles.js`](profiles.js) |
| Reading other people's chats (IDOR) | Every thread request checks that you are the buyer or the seller | [`threads.js`](threads.js) |
| Editing someone else's listing | Only the owner can edit or delete a listing. Status changes are allowed for the owner or an admin | [`listings.js`](listings.js) |
| Scraping student emails | Public profiles show masked emails (`a***o@domain`) | [`profiles.js`](profiles.js) |
| SQL injection | Every query uses prepared statements, and search escapes `LIKE` wildcards | all routers |
| Spam and flooding | Per-user rate limits on listings, uploads, messages and reports, plus a cap of 50 active listings per student | each router |
| Clickjacking | `X-Frame-Options: DENY` and `frame-ancestors 'none'` | [`server.js`](server.js) |
| Admin backdoors | There are none. Admins are listed in `ADMIN_EMAILS` and sign in the same way as everyone else | [`auth.js`](auth.js) |

Found something? Please open an issue. I'd genuinely like to know.

---

## API reference

All endpoints are under `/api`. Writes need the session cookie, `Content-Type: application/json` and `X-Requested-With: CampusSwap`.

<details>
<summary><b>Show all endpoints</b></summary>

| Method | Endpoint | Auth | What it does |
|---|---|---|---|
| `POST` | `/auth/request` | – | Send a 6-digit code to a college email |
| `POST` | `/auth/verify` | – | Exchange the code for a session cookie |
| `GET` | `/auth/me` | – | Current user (or `null`) |
| `POST` | `/auth/logout` | ✓ | End the session |
| `GET` | `/listings` | – | Browse with `q`, `category`, `deal`, `condition`, `maxPrice`, `spot`, `sort` |
| `GET` | `/listings/:id` | – | Listing detail and similar items |
| `POST` | `/listings` | ✓ | Create a listing |
| `PATCH` | `/listings/:id` | owner | Edit a listing |
| `PATCH` | `/listings/:id/status` | owner | Mark `available` or `sold` |
| `DELETE` | `/listings/:id` | owner | Delete a listing |
| `GET` | `/listings/wishlist` | ✓ | Your saved listings |
| `POST` / `DELETE` | `/listings/:id/save` | ✓ | Add to or remove from wishlist |
| `POST` | `/uploads` | ✓ | Upload a photo (raw image body) |
| `GET` | `/threads` | ✓ | Your conversations and unread counts |
| `POST` | `/threads` | ✓ | Start (or reopen) a chat about a listing |
| `GET` | `/threads/:id/messages` | participant | Read a conversation |
| `POST` | `/threads/:id/messages` | participant | Send a message |
| `GET` | `/profiles/me` | ✓ | Your full profile |
| `GET` | `/profiles/:id` | – | Public profile (masked email) |
| `PATCH` | `/profiles/me` | ✓ | Update name, course, bio, avatar |
| `GET` | `/notifications` | ✓ | Your notifications |
| `PATCH` | `/notifications/:id/read` | ✓ | Mark one as read |
| `POST` | `/notifications/read-all` | ✓ | Mark all as read |
| `POST` | `/reports` | ✓ | Report a listing or user |
| `GET` | `/admin/stats` · `/admin/reports` · `/admin/listings` · `/admin/users` | admin | Moderation data |
| `PATCH` | `/admin/reports/:id` | admin | Set status and admin note |
| `POST` | `/admin/listings/:id/remove` · `/restore` | admin | Remove or restore a listing |
| `POST` | `/admin/users/:id/suspend` · `/unsuspend` | admin | Suspend or restore an account |
| `GET` | `/health` | – | `{"ok":true,"app":"CampusSwap","emailConfigured":true}` |

</details>

---

## Project structure

```text
campusswap/
├── server.js            Express app: security headers, CORS, routing, static pages
├── auth.js              OTP sign-in, sessions, CSRF checks, rate limiter
├── db.js                SQLite schema, safe migrations, demo seed data
├── listings.js          Browse, search, CRUD, Sold Out status, wishlist
├── threads.js           Private buyer and seller chat
├── profiles.js          Student profiles and avatar ownership checks
├── notifications.js     Notification feed
├── reports.js           Student reports and the admin moderation API
├── uploads.js           Signature-checked photo uploads and locked-down serving
├── email.js             Brevo HTTPS API, SMTP (Nodemailer), or dev-mode terminal output
├── public/              Frontend: plain HTML, CSS and JS (no framework, no build step)
├── test/                26 tests using Node's built-in test runner
├── docs/screenshots/    Images used in this README
├── Dockerfile           Production image (node:22-slim)
├── railway.json         Railway config with /api/health health check
├── render.yaml          Render blueprint with a persistent disk
├── campusswap.html      Early standalone prototype (browser-only, no backend)
└── CampusSwap_Project_Guide.pdf
```

**Two runtime dependencies:** `express` and `nodemailer`. The database is Node's built-in `node:sqlite`, so there's nothing native to compile.

---

## Run it locally

You need **Node.js 22 or newer**.

```bash
git clone https://github.com/kournaina76-eng/campusswap.git
cd campusswap
npm install
npm start
```

Open **http://localhost:3000**. The database is created and filled with sample listings on first run.

**Signing in locally:** with no email settings configured, CampusSwap runs in dev mode and prints each 6-digit code in your terminal instead of emailing it:

```text
==================================================
[DEV MODE] Email NOT sent (SMTP credentials missing)
Student: Ishita Rao <ishita@jainuniversity.ac.in>
6-digit OTP: 482913  (valid for 10 minutes)
==================================================
```

**Run the tests:**

```bash
npm test
```

```text
ℹ tests 26
ℹ pass 26
ℹ fail 0
```

---

## Configuration

Copy `.env.example` to `.env`. Never commit `.env`.

| Variable | Example | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on. Hosts like Railway set this for you |
| `APP_ORIGIN` | `https://campusswap.up.railway.app` | Public URL of the site, used for the CSRF `Origin` check |
| `ALLOWED_DOMAINS` | `jainuniversity.ac.in` | Comma-separated email domains allowed to sign in |
| `ADMIN_EMAILS` | `you@jainuniversity.ac.in` | Comma-separated emails that get the admin dashboard |
| `DATA_DIR` | `./data` or `/data` | Where `campusswap.db` and `uploads/` are stored |
| `BREVO_API_KEY` | `xkeysib-…` | Send codes through Brevo's HTTPS API. **Use this on Railway Free/Hobby, which block SMTP** |
| `EMAIL_FROM` | `CampusSwap <you@gmail.com>` | Sender address for Brevo. Must be a verified sender in Brevo |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | `smtp-relay.brevo.com` / `587` / … | Plain SMTP. Used only when `BREVO_API_KEY` is not set |
| `CORS_ORIGINS` | `https://campusswap.pages.dev` | Only needed if the frontend is hosted on a different domain from the API |

### Becoming an admin

There's no admin password and no hidden backdoor. Add your college email to `ADMIN_EMAILS`, restart, and sign in normally. The **Admin** link appears in the header, and `/admin` opens. Everyone else gets `403 Admin access required`.

---

## Deploying

### Railway (recommended)

The repo already includes `railway.json` and a `Dockerfile`.

1. **New Project → Deploy from GitHub repo** and pick this repository.
2. **Add a volume** mounted at **`/data`**. Without it, accounts, listings and photos disappear on every redeploy.
3. **Settings → Networking → Generate Domain.**
4. **Variables:**
   ```text
   NODE_ENV=production
   DATA_DIR=/data
   APP_ORIGIN=https://<your-domain>.up.railway.app
   ALLOWED_DOMAINS=jainuniversity.ac.in
   ADMIN_EMAILS=<you>@jainuniversity.ac.in
   BREVO_API_KEY=<your Brevo API key>
   EMAIL_FROM=CampusSwap <your-verified-sender@example.com>
   ```
5. Check `https://<your-domain>/api/health` returns `"emailConfigured":true`.

> **Why Brevo and not SMTP?** Railway blocks outgoing SMTP on its Free, Trial and Hobby plans. Brevo's HTTPS API works on every plan, and its free tier covers 300 emails a day.

> **Why not split the frontend onto Cloudflare Pages?** With the frontend and API on different sites, the session cookie becomes a third-party cookie. Safari and every iPhone browser block those, so iPhone users couldn't stay signed in. Serving both from Railway avoids that. A split setup only works if both sit under one domain you own, such as `app.example.com` and `api.example.com`.

### Docker (any VPS)

```bash
docker build -t campusswap .
docker run -d -p 3000:3000 -v campusswap_data:/data --env-file .env campusswap
```

### Render

**New → Blueprint** and select this repo. `render.yaml` sets up `npm start`, the health check and a 1 GB disk at `/data`.

---

## Backups

Everything lives in `DATA_DIR`. To take a consistent backup while the app is running:

```bash
mkdir -p backups/uploads
sqlite3 ./data/campusswap.db ".backup './backups/campusswap-backup.db'"
cp -R ./data/uploads/. ./backups/uploads/
```

Schema changes run as safe, additive migrations on startup (`CREATE TABLE IF NOT EXISTS` plus column checks), so updating never wipes existing data.

---

## Known limitations

Every project has some. These are CampusSwap's:

- **Single instance.** SQLite and the in-memory rate limiter assume one server process. Running several replicas would need a shared database and a shared rate-limit store such as Redis.
- **Rate limits reset on restart**, because they're held in memory.
- **Chat uses polling** (every 3.5 s), not WebSockets. That's simple and reliable at campus scale, but not instant.
- **One college per deployment.** `ALLOWED_DOMAINS` accepts several domains, but every student shares the same listings, so it isn't separated per campus.

---

<div align="center">

Built by **[Ovneet Kaur](https://github.com/kournaina76-eng)**

Node.js · Express · SQLite · plain HTML, CSS and JavaScript

</div>
