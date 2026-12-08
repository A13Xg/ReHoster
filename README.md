# ReHoster

> A self-hosted, browser-based deployment panel — a mini-PaaS that runs on a Linux/macOS server and lets you clone, build, run, and manage multiple containerised applications from a single web console.

<p align="center">
  <img src="media/Re-HosterLogo.png" alt="ReHoster Logo" width="120" />
</p>

<p align="center">
  <a href="https://github.com/A13Xg/ReHoster/actions/workflows/ci.yml"><img src="https://github.com/A13Xg/ReHoster/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/A13Xg/ReHoster/actions/workflows/codeql.yml"><img src="https://github.com/A13Xg/ReHoster/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white" alt="Node.js >= 20" />
</p>

---

> ⚠️ **Security Warning:** Admin access to this panel is equivalent to root access on the host. It can execute Docker commands, clone repositories, and run arbitrary workloads. Protect the admin credentials, use a strong `SESSION_SECRET`, and restrict network access to the panel port.

---

## Table of Contents

1. [What It Does](#what-it-does)
   - [Screenshots](#screenshots)
2. [Architecture](#architecture)
3. [Requirements](#requirements)
4. [Quick Start](#quick-start)
5. [Automated Installer](#automated-installer)
6. [Manual Installation](#manual-installation)
7. [Configuration](#configuration)
8. [Deploying Your First App](#deploying-your-first-app)
9. [Supported Languages & Frameworks](#supported-languages--frameworks)
10. [Auto-Generated Dockerfiles](#auto-generated-dockerfiles)
11. [Post-Container-Start Command](#post-container-start-command)
12. [File Browser](#file-browser)
13. [Upgrade & Update Checking](#upgrade--update-checking)
14. [How Ports Work](#how-ports-work)
15. [Running ReHoster in Docker](#running-rehoster-in-docker)
16. [Security Model](#security-model)
17. [Troubleshooting](#troubleshooting)
18. [Future Roadmap](#future-roadmap)
19. [Development, Tests & CI](#development-tests--ci)
20. [Changelog](#changelog)

---

## What It Does

Managing apps on a VPS traditionally requires SSH, manual `git clone`, authoring Dockerfiles, and running `docker run` for each deployment. ReHoster automates all of that:

| Feature | Details |
|---|---|
| **Deploy from GitHub** | Paste a repo URL, choose a branch, hit Deploy. |
| **Auto-Dockerfile** | Generates a sensible Dockerfile if the repo doesn't have one — supports Node.js, Python, and static HTML. |
| **Lifecycle control** | Start / stop / restart / rebuild / pull+redeploy from the dashboard. |
| **Environment variables** | Per-app env vars stored in the database and injected at container start. |
| **Logs** | Deployment logs (SQLite) + live container logs with search, filter, copy, and download. |
| **File browser** | Browse, view, edit, rename, copy/paste, upload, and download files inside managed app directories. |
| **Post-start command** | Run a command inside the container after it fully starts (e.g. database migrations). |
| **Groups & tags** | Organise apps into colour-coded groups with optional tags. |
| **Self-upgrade** | Pull the latest panel version via the Upgrade page with automatic stash/unshallow/retry. |
| **Webhook deploys** | Trigger redeploys via a per-app webhook URL (see [Webhook Deploys](#webhook-deploys)). |
| **Metrics & analytics** | Host CPU / memory / disk history and panel request analytics. |

### Screenshots

| Apps dashboard | App detail |
|---|---|
| ![Apps dashboard](docs/screenshots/apps.png) | ![App detail](docs/screenshots/app-detail.png) |

| System metrics | Login |
|---|---|
| ![System metrics](docs/screenshots/metrics.png) | ![Login](docs/screenshots/login.png) |

---

## Architecture

```
[ Admin Browser UI ]
        ↓
[ Express Admin API  (default: port 3000) ]
        ↓
[ Service Layer ]
   ├── appService            — orchestrates the full deployment lifecycle
   ├── gitService            — clone / pull (via simple-git, with retry + stash)
   ├── dockerService         — build / run / stop / restart / remove / logs
   ├── frameworkDetectService — detect Node.js/Python/Ruby/Go/… language & framework
   ├── portService           — port allocation in a configurable range
   ├── logService            — per-app deployment logs in SQLite
   ├── authService           — bcrypt + sessions
   ├── updateService         — GitHub Releases API version check
   ├── healthService         — container health check polling
   ├── metricsService        — host CPU / memory / disk sampling
   └── settingsService       — panel settings stored in SQLite
        ↓
[ Linux / macOS Host ]
   ├── Git
   ├── Docker Engine
   ├── SQLite  (./data/hosting-panel.sqlite)
   └── managed-apps/
        ├── app-one/
        ├── app-two/
        └── app-three/
```

---

## Requirements

| Dependency | Minimum Version | Purpose |
|---|---|---|
| Node.js | 20+ (22 or 24 LTS recommended; Node 20 is end-of-life) | Runs the panel |
| npm | 8+ | Installs panel dependencies |
| Docker Engine | 24+ | Builds and runs managed apps |
| Git | 2.x | Clones and updates app repos |
| OS | Ubuntu 20.04+ / Debian 11+ / macOS 12+ | Host platform |
| RAM | 512 MB minimum, 1 GB+ recommended | Docker + panel |

> **Windows:** ReHoster is designed for Linux/macOS. On Windows, run it inside WSL 2 or the provided `docker-compose.yml`.

---

## Quick Start

```bash
git clone https://github.com/A13Xg/ReHoster.git
cd ReHoster
bash launch.sh            # checks prereqs, generates .env, starts panel
```

The panel starts at **http://localhost:3000** — log in with the credentials set in `.env`. On first login with the seeded admin account you **must** change the password before any other page is available.

---

## Automated Installer

The `installer.sh` script installs ReHoster to the recommended system location and optionally configures auto-start:

```bash
git clone https://github.com/A13Xg/ReHoster.git
cd ReHoster
bash installer.sh
```

The installer will:

1. Detect your OS (Linux or macOS).
2. Check for and install missing prerequisites (Node.js, npm, Git) via apt-get / dnf / Homebrew.
3. Copy files to `/opt/rehoster` (Linux root) or `~/.rehoster` (non-root / macOS).
4. Generate a `.env` file with a cryptographically random `SESSION_SECRET`.
5. Run `npm install` and `npm run db:init`.
6. Register a **systemd** service on Linux (`sudo systemctl start rehoster`) or a **launchd** agent on macOS.
7. Offer to delete the original cloned directory.

### Installer flags

| Flag | Description |
|---|---|
| `--install-dir /path` | Override the default install location. |
| `--no-service` | Skip service registration (manual start only). |
| `--no-cleanup` | Skip the prompt to delete the original clone. |

---

## Manual Installation

### 1. Install system dependencies

**Ubuntu / Debian**
```bash
sudo apt update
sudo apt install -y docker.io git
sudo usermod -aG docker $USER   # log out and back in (or run: newgrp docker)
# Node.js 20 LTS via NodeSource:
curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
sudo apt install -y nodejs
```

**macOS**
```bash
brew install node git
# Install Docker Desktop from https://www.docker.com/products/docker-desktop
```

### 2. Clone and install

```bash
git clone https://github.com/A13Xg/ReHoster.git
cd ReHoster
npm install
```

### 3. Configure environment

```bash
cp .env.example .env
# Edit .env — set SESSION_SECRET and ADMIN_PASSWORD at minimum
nano .env
```

### 4. Initialise database

```bash
npm run db:init
```

### 5. Start

```bash
bash launch.sh      # bootstrap + launch (recommended)
# or:
npm start           # production
npm run dev         # development (nodemon auto-restart)
```

---

## Configuration

All configuration is read from environment variables (`.env` file):

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | Set to `production` in production |
| `PORT` | `3000` | Port the panel listens on |
| `SESSION_SECRET` | — | **Required** — long random string for signing sessions |
| `ADMIN_USERNAME` | `Admin` | Initial admin username |
| `ADMIN_PASSWORD` | `ReHostPassword` | **Change before first use** |
| `DATABASE_PATH` | `./data/hosting-panel.sqlite` | SQLite file path |
| `MANAGED_APPS_DIR` | `./managed-apps` | Directory where repos are cloned |
| `APP_PORT_START` | `4000` | Start of auto-assignable port range (seeds the Settings page value) |
| `APP_PORT_END` | `4999` | End of auto-assignable port range (seeds the Settings page value) |
| `BASE_HOST` | `http://localhost` | Base URL shown in the dashboard |
| `DEFAULT_CONTAINER_PORT` | `3000` | Default port inside the container |
| `DOCKER_RESTART_POLICY` | `unless-stopped` | Docker restart policy for app containers (seeds the Settings page value) |
| `HEALTH_CHECK_HOST` | `localhost` | Host the health checker uses to reach apps' published ports. `docker-compose.yml` sets `host.docker.internal` |
| `APP_NODE_IMAGE` | `node:24-alpine` | Base image for generated Node/static app Dockerfiles. Pin an older tag if an app needs it |
| `DOCKER_CMD` | auto-detected | Path to the Docker CLI if it is not on `PATH` |
| `DOCKER_AUTO_REPAIR` | `false` | When `true`, the panel runs `install-prereqs.sh` / `.ps1` (which may use `sudo` and install packages) the first time Docker is unreachable |
| `COOKIE_SECURE` | `auto` | `auto` marks the session cookie `Secure` only on HTTPS requests; `true` / `false` force it |
| `TRUST_PROXY` | unset | Express `trust proxy` value (e.g. `1`, `loopback`). Set it when the panel sits behind a TLS-terminating reverse proxy |
| `LOCALE` | `en-US` | Panel locale for date/time formatting |
| `TIMEZONE` | `UTC` | Panel timezone |

> In production (`NODE_ENV=production`), a missing or placeholder `SESSION_SECRET` is replaced by a random per-process secret and a warning is logged — sessions then reset on every restart, so always set your own.
>
> The port range and restart policy can be changed later on the **Settings** page, which takes precedence. The environment values are copied in on first start (and once when upgrading from an older version). Sessions are stored in the SQLite database, so logins survive restarts.

---

## Deploying Your First App

1. Open **http://localhost:3000** and log in.
2. Click **🚀 Deploy New** in the sidebar.
3. Fill in:
   - **App Name** — e.g. `my-api`
   - **Repository URL** — e.g. `https://github.com/username/my-node-app`
   - **Branch** — default `main`
   - **Service Type** — `Auto-detect` (recommended), `Node.js`, or `Static/HTML`
   - **Build Command** / **Start Command** — sensible defaults are pre-filled
   - **Post-Start Command** *(optional)* — shell command to run inside the container after it starts (e.g. `python manage.py migrate`)
   - **Environment Variables** — one `KEY=value` per line
   - **Internal Container Port** — the port your app binds to inside the container
4. Click **🚀 Deploy App**.

The panel will:
- Clone the repository.
- Run framework detection to choose the right Dockerfile strategy.
- Generate a Dockerfile if the repo doesn't have one.
- Build the Docker image.
- Start the container with the port mapped from the host range.
- Run the post-start command (if set) once the container is confirmed running.

---

## Supported Languages & Frameworks

ReHoster auto-detects the primary language and framework at deploy time:

| Language | Detection | Auto-Dockerfile |
|---|---|---|
| Node.js | `package.json` | ✅ (npm / yarn / pnpm) |
| Python | `requirements.txt`, `pyproject.toml`, `Pipfile`, `manage.py`, `setup.py` | ✅ (`python:3.11-slim` + venv + gunicorn) |
| Ruby | `Gemfile` | ⚠️ Detected, BYO Dockerfile |
| PHP | `composer.json` | ⚠️ Detected, BYO Dockerfile |
| Go | `go.mod` | ⚠️ Detected, BYO Dockerfile |
| Rust | `Cargo.toml` | ⚠️ Detected, BYO Dockerfile |
| Java | `pom.xml`, `build.gradle` | ⚠️ Detected, BYO Dockerfile |
| Static/HTML | All other | ✅ (nginx) |

**Detected Node.js frameworks:** Next.js, Nuxt, Gatsby, Remix, React, Vue, Angular, Svelte, SvelteKit, Vite, Astro, Qwik, Fastify, Express, Hapi, NestJS, Koa, Strapi.

**Detected Python frameworks:** Django, Flask, FastAPI, Tornado, aiohttp, Starlette, Pyramid, Sanic, Streamlit, Gradio.

---

## Auto-Generated Dockerfiles

When a repository has no `Dockerfile`, ReHoster generates one automatically.

### Node.js (default)

A two-stage build on `node:24-alpine` (`APP_NODE_IMAGE`):

1. **Builder:** copies the repo and installs dependencies with the package manager matching the lockfile (`npm ci`, `yarn install --frozen-lockfile` or `pnpm install --frozen-lockfile`, via corepack). It then runs your build command if the repo has a `build` script.
2. **Production:** reinstalls production-only dependencies. It also adds a Python venv, so Node apps that shell out to Python work, and runs as the `node` user with `CMD ["sh", "-lc", "<start command>"]`.

Frontend-only frameworks (Vite, React, Vue, Angular, Svelte) are built in the builder stage. The output (`dist/`, `build/` or `public/`) is served by nginx on the container port.

### Python

Built on `python:3.11-slim`. It installs common build tools, creates a venv in `/opt/venv`, and installs dependencies from `requirements.txt`, `pyproject.toml` (Poetry or pip) or `Pipfile`. It adds `gunicorn` and `uvicorn[standard]` and runs as the non-root `appuser`.

The default start command is `gunicorn <module> --bind 0.0.0.0:${PORT}`. The module is `<project>.wsgi:application` for Django (detected from `manage.py`) and `app:app` otherwise. Set **Start Command** to override it.

### Static / HTML (nginx)
```dockerfile
FROM nginx:alpine
COPY . /usr/share/nginx/html
EXPOSE 80
```

ReHoster only writes a Dockerfile if one does not already exist, or if the existing one was previously generated by ReHoster (identified by a marker comment).

---

## Post-Container-Start Command

The **Post-Start Command** field lets you specify a shell command that runs *inside* the container after it is confirmed running:

- ReHoster waits up to **30 seconds** for the container to enter the `running` state.
- The command is executed via `docker exec <container> sh -c "<command>"`.
- Output and errors are written to the app's deployment log.
- Useful for: database migrations (`python manage.py migrate`), seed scripts, cache warming, etc.

Example values:
```
python manage.py migrate
node scripts/seed.js
./bin/wait-for-it db:5432 -- echo "db ready"
```

---

## File Browser

Each app has a built-in file browser at `/admin/apps/:id/files`.

| Operation | How |
|---|---|
| **Browse** | Click directories to navigate; breadcrumb trail for orientation |
| **View / Edit** | Click a text file; edit in-browser; Save |
| **Download** | Download button or context menu → Download |
| **Upload** | ⬆ Upload button → select one or more files from your computer |
| **Rename** | Context menu (right-click) → Rename |
| **Copy / Paste** | Context menu → Copy, then Paste in target directory |
| **New file/folder** | + New File / + New Folder buttons |

> Editable files: all text-based formats up to 50 MB. Binary files (images, archives, etc.) can be downloaded but not edited in-browser.
>
> Symlinks that point outside the app directory (or dangling symlinks) are refused by every file operation, so a deployed repository cannot be used to read or overwrite host files.

---

## Upgrade & Update Checking

Navigate to **🔄 Upgrade** in the sidebar.

**Check for updates** — fetches the latest commit from `origin/<branch>` and compares it to the local HEAD SHA. Handles:
- Shallow clones (automatically runs `--unshallow` if needed).
- Network failures (retries up to 2 times with back-off).
- Dirty working trees (stashes changes, pulls, pops stash).
- Detached HEAD (checks out the named branch first).

**Apply Upgrade** — runs `git pull` followed by `npm install --prefer-offline`. The UI shows a step table with per-step OK/warning/error status. A server restart is required after upgrading.

> If the panel was **not** installed via `git clone` (e.g. downloaded as a zip), upgrade is unavailable. Download the latest release from [GitHub Releases](https://github.com/A13Xg/ReHoster/releases).

---

## Webhook Deploys

Each app has a webhook URL, shown on its detail page:

```
POST <BASE_HOST>:<PORT>/api/webhooks/deploy/<app-id>/<secret-token>
```

- Add it as a GitHub (or GitLab) push webhook. The content type can be JSON or form.
- A `ping` event returns `{"ok": true, "message": "Webhook reachable"}`.
- A push to another branch is skipped (`{"skipped": true, "reason": "branch_mismatch:<branch>"}`).
- A push to the app's branch queues a pull and redeploy. If a deploy is already running for that app, the call is skipped with `reason: "deployment_in_progress"`.
- Requests with an unknown app or a wrong token get `403 {"error": "Invalid webhook token"}`.

- **Optional signature check:** set the GitHub webhook's **Secret** to the same token that ends the URL. GitHub then sends `X-Hub-Signature-256`, and a request whose signature does not match is rejected with `403 {"error": "Invalid webhook signature"}`.

The token in the URL is the credential, so treat the URL as a secret.

## How Ports Work

- Port range defaults to `4000–4999` (set it on the Settings page; `APP_PORT_START` / `APP_PORT_END` provide the initial values).
- Each app gets a unique host port from this range, automatically assigned.
- You can override with a specific port on the deploy form; the panel rejects conflicts.
- Ports are stored in SQLite and shown in the dashboard.
- The app is accessible at `http://YOUR_SERVER_IP:ASSIGNED_PORT`.

---

## Running ReHoster in Docker

A `docker-compose.yml` is provided to run the panel itself in a container:

```bash
docker compose up -d
```

The compose file mounts the Docker socket (`/var/run/docker.sock`) so the panel can manage sibling containers (Docker-outside-Docker pattern).

Create `.env` first (`cp .env.example .env` and edit it). Docker would otherwise create a directory called `.env` for the bind mount. The image bundles the Docker CLI and the buildx plugin, and talks to the host daemon through the socket. The panel is reachable on plain `http://host:3000`. Behind an HTTPS reverse proxy, also set `TRUST_PROXY` (see [Configuration](#configuration)).

> ⚠️ Mounting the Docker socket grants the container root-equivalent access to the host. Only use this in trusted, controlled environments.

---

## Security Model

| Mechanism | Details |
|---|---|
| Authentication | Session-based; bcrypt-hashed passwords (cost 12); the seeded admin must change the default password before using the panel |
| Session signing | `SESSION_SECRET` from environment (placeholders are rejected in production) |
| Session cookie | `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS (`COOKIE_SECURE`) |
| Session storage | SQLite (`sessions` table), so logins survive restarts; expired rows are pruned every 15 minutes |
| CSRF protection | Synchronizer token in session, validated (constant-time) from `req.body._csrf` or `x-csrf-token` header; webhooks are exempt and use a per-app token |
| Rate limiting | 20 requests / 15 min on the login endpoint |
| Path traversal | `safeJoin()` rejects any path outside the app's `local_path`, including via symlinks |
| Error pages | Stack traces only for logged-in admins when `NODE_ENV=development` |
| Docker command injection | `execFile`/`spawn` used — user input is never concatenated into shell strings |
| App name sanitisation | Names reduced to `[a-z0-9-]` before use in paths and container names |
| Git operations | `simple-git` used — no shell string interpolation |
| `.env` protection | `.gitignore`d and never served via HTTP |

---

## Troubleshooting

### Login redirects straight back to the login page
The session cookie is not reaching the browser. If you terminate TLS in a reverse proxy, set `TRUST_PROXY=1` (or your proxy's address). If you forced `COOKIE_SECURE=true`, the panel must be served over HTTPS.

### Docker permission denied
```bash
sudo usermod -aG docker $USER
# Then log out and back in, or run:
newgrp docker
```

### Port already in use
Check which process is using the port:
```bash
ss -tlnp | grep :3000
```
Change `PORT` in `.env` and restart.

### Container stuck in "building"
Check the deployment logs on the app detail page. Common causes:
- `npm install` failing (private registry, missing package).
- Build script error (check `RUN npm run build || true` output).
- Docker build context too large (add a `.dockerignore`).

### Git update check fails
```
Git update check failed: unable to connect to github.com
```
Verify network access from the server. The panel retries twice with back-off before giving up.

### Python app not starting
- Verify your `requirements.txt` is at the repo root.
- Check the container logs for the actual error: deployment logs tab → Container Runtime Logs.
- Try specifying an explicit **Start Command** (e.g. `gunicorn myapp.wsgi:application --bind 0.0.0.0:8000`).

---

## Future Roadmap

- **Reverse proxy** — automatic Nginx/Caddy routing with subdomains and HTTPS.
- **Scheduler** — cron-based health checks and restart schedules.
- **GitHub webhooks** — auto-deploy on `git push`.
- **Multi-user support** — role-based access control.
- **Metrics** — per-container CPU / memory graphs.
- **Go / Rust / Ruby auto-Dockerfiles** — extend beyond Node.js and Python.
- **Windows WSL 2 installer** — native Windows support via WSL.

---

## Development, Tests & CI

```bash
npm ci            # install
npm run lint      # ESLint (flat config in eslint.config.js)
npm test          # node:test suites in test/ (no Docker needed)
npm run dev       # nodemon auto-restart
```

The tests create a throw-away SQLite database and app directory under the OS temp dir, start the Express app on a random port and exercise auth, CSRF, webhooks, the file browser, settings and metrics.

**Project structure**

```
src/
  app.js, server.js     Express app / process entry point (timers, DB init)
  config/               env + SQLite connection
  db/                   schema.sql + idempotent init/migrations
  middleware/           auth, errors, settings, analytics
  routes/               HTTP routes (admin UI, files, webhooks, settings…)
  services/             docker, git, app lifecycle, metrics, health, updates
  utils/                validation, path safety, shell, security helpers
  views/, public/       EJS templates and static assets
test/                   node:test suites
```

**CI** (`.github/workflows/ci.yml`) runs lint, tests and a server smoke test on Node 20, 22 and 24. It also runs `npm audit --audit-level=high` and builds the Docker image (nothing is pushed). CodeQL scans the JavaScript weekly and on every PR. Dependabot keeps npm, GitHub Actions and Docker base images current.

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for a full history of changes.

---

## License

[MIT](LICENSE).
