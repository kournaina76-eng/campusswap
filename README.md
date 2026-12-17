# CampusSwap

A student-to-student marketplace for academic materials (textbooks, notes, calculators, lab gear, stationery, and electronics). Built with Node.js, Express, built-in SQLite (`node:sqlite`), Nodemailer, and plain HTML, CSS, and JavaScript.

---

## Features

- **College-email sign-in:** 6-digit one-time codes (10-minute expiry, SHA-256 hashed, 5-attempt lock) restricted to `@jainuniversity.ac.in`.
- **Browse, search & filters:** Search by title, course code, or description; filter by 6 categories, Sell / Swap / Free, condition (`New`, `Like New`, `Good`, `Fair`), max price, and campus pickup spot; sort by newest, oldest, or price.
- **Wishlist / Favorites (`/wishlist`):** Heart icon (`♡` / `♥`) on every listing across Browse, Homepage, and Profiles, with a private per-account Wishlist page that persists across logins.
- **Sold Out status:** Owners (and admins) can mark items **Sold Out** or **Available** again; sold listings display a clear red **SOLD OUT** overlay, faded image, disabled buyer messaging, and a **Mark Available** owner button.
- **Add, edit & delete listings:** Upload item photos (shrunk in browser, magic-byte validated on server up to 3 MB), live card preview, and owner-only edit/status/delete controls.
- **Private buyer-seller chat:** Real-time polling inbox (`/messages`) with unread counts and strict participant-only privacy.
- **Student profiles:** Public and editable profiles (`/profile`) with verified campus badge, course info, bio, profile picture upload, and listed items.
- **Notifications:** Bell badge and `/notifications` feed for new messages and listing activity.
- **Admin & safety dashboard:** Student reporting on listings/users, 3-report auto-hide, and an admin-only moderation dashboard (`/admin`) with site stats, report statuses (`Pending`, `Reviewed`, `Resolved`), listing removal/restore, and account suspension.

---

## 1. Prerequisites & Installation

- **Node.js 22 or newer** (tested on Node 26; uses Node's built-in `node:sqlite` module so no native database compiler is needed).

Install dependencies:

```bash
npm install
```

---

## 2. Running CampusSwap Locally

Start the server:

```bash
npm start
```

Then open **http://localhost:3000** in your browser (or **http://localhost:3000/browse**).

- **Local OTP codes:** When `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS` are not set, CampusSwap runs in **DEV MODE** and prints every 6-digit login OTP directly in your server terminal. It will never pretend an email was sent when credentials are missing.
- **Run all automated tests:**

```bash
npm test
```

---

## 3. Environment Variables

Copy `.env.example` to `.env` for local configuration (never commit `.env` to Git):

| Variable | Example | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port Express listens on (hosts like Railway/Render set this automatically). |
| `APP_ORIGIN` | `https://campusswap.up.railway.app` | Public HTTPS URL of your live site (used for CSRF Origin verification in production). |
| `ALLOWED_DOMAINS` | `jainuniversity.ac.in` | Comma-separated college email domains allowed to sign in. |
| `ADMIN_EMAILS` | `admin@jainuniversity.ac.in` | Comma-separated college emails granted access to `/admin` and `/api/admin/*`. |
| `DATA_DIR` | `./data` (or `/data` on host) | Folder where `campusswap.db` and uploaded `uploads/` photos are stored. |
| `BREVO_API_KEY` | `xkeysib-...` | Brevo HTTPS email API key. When set, it is used instead of SMTP (needed on Railway Free/Hobby, which block SMTP). |
| `EMAIL_FROM` | `CampusSwap <you@gmail.com>` | Sender for the Brevo API; must be a verified sender in Brevo. |
| `SMTP_HOST` | `smtp-relay.brevo.com` | SMTP server hostname for Nodemailer. |
| `SMTP_PORT` | `587` | SMTP port (`587` for STARTTLS, `465` for SSL). |
| `SMTP_USER` | `your-smtp-login` | SMTP username. |
| `SMTP_PASS` | `your-smtp-key` | SMTP password / API key. |
| `SMTP_FROM` | `CampusSwap <noreply@yourcollege.in>` | Sender address shown in verification emails. |

---

## 4. Creating Your First Admin Account Securely

CampusSwap does not hardcode admin passwords or backdoors. To make yourself an admin:

1. Decide which verified `@jainuniversity.ac.in` email belongs to your moderator (for example, `admin@jainuniversity.ac.in` or your own college email).
2. Add that email to `ADMIN_EMAILS` in your `.env` file (locally) or in your hosting provider's **Environment Variables** dashboard (in production).
3. Restart the server and sign in normally with that email's 6-digit OTP.
4. Once signed in, the **Admin** link appears in your navigation bar and **http://localhost:3000/admin** unlocks. All other student accounts receive `403 Admin access required` on admin routes.

---

## 5. Database Persistence & Backups

All data lives in one directory (`DATA_DIR`, defaulting to `./data`):
- `campusswap.db` (plus `-wal` / `-shm` files when running): SQLite database with `users`, `login_codes`, `sessions`, `listings`, `uploads`, `threads`, `messages`, `thread_reads`, `saved`, `notifications`, and `reports`.
- `uploads/`: Uploaded item and profile images.

### Safe backup instructions

1. To create a consistent SQLite backup (including uncommitted WAL changes) without stopping or modifying the running database:
   ```bash
   mkdir -p backups/uploads
   sqlite3 ./data/campusswap.db ".backup './backups/campusswap-backup.db'"
   cp -R ./data/uploads/. ./backups/uploads/ 2>/dev/null || true
   ```
2. On startup, `db.js` runs safe additive migrations (`CREATE TABLE IF NOT EXISTS` and `PRAGMA table_info` checks) so existing records are preserved across updates.

---

## 6. Deploying Online (Railway + Private GitHub)

> **Important:** Set up **persistent storage** on Railway before going live, otherwise uploaded photos and new accounts would disappear when the service restarts.

### Step 1: Upload to a Private GitHub Repository
1. Initialize Git locally and verify `.env`, `data/`, and `backups/` do not show up in tracked/untracked files:
   ```bash
   git init
   git status
   ```
2. Create a **Private** repository on GitHub (without README/gitignore so there are no merge conflicts).
3. Commit and push:
   ```bash
   git add .
   git commit -m "Prepare CampusSwap for Railway deployment"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-private-repo>.git
   git push -u origin main
   ```

### Step 2: Deploy on Railway (`railway.json` + `Dockerfile` included)
1. On [Railway](https://railway.app), click **New Project → Deploy from GitHub repo** and pick your private repository.
2. Railway reads `railway.json` and `Dockerfile` (Node 22-slim) and configures `/api/health` health checks automatically.
3. **Add persistent storage:** In your Railway service, go to **Volumes → Add Volume**, and set the mount path to **`/data`**.
4. **Add environment variables** in Railway **Variables** (never paste secrets in chat or commit `.env` to Git):
   - `NODE_ENV=production`
   - `DATA_DIR=/data`
   - `ALLOWED_DOMAINS=jainuniversity.ac.in`
   - `ADMIN_EMAILS=<your-admin>@jainuniversity.ac.in`
   - `APP_ORIGIN=https://<your-railway-domain>.up.railway.app`
   - `BREVO_API_KEY` and `EMAIL_FROM` (Railway Free/Hobby plans block SMTP, so use Brevo's HTTPS API), or on Pro: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
5. Transfer your verified `backups/campusswap-backup.db` to `/data/campusswap.db` and `backups/uploads/` to `/data/uploads/` inside the Railway `/data` volume, restart the service, and verify `https://<your-railway-domain>/api/health` returns `{"ok":true,"app":"CampusSwap","emailConfigured":true}`.

### Option B: Render (`render.yaml` included)
1. Push your code to GitHub.
2. On [Render](https://render.com), click **New → Blueprint** and select your repository. `render.yaml` configures `npm start`, `/api/health`, and a 1 GB persistent disk at `/data`.
3. Fill in `APP_ORIGIN`, `ADMIN_EMAILS`, and your `SMTP_*` values when prompted.

### Option C: Docker
Build and run locally or on any VPS with a persistent `/data` volume:
```bash
docker build -t campusswap .
docker run -d -p 3000:3000 -v campusswap_data:/data --env-file .env campusswap
```
