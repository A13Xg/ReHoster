# ReHoster: repository audit (7 Dec 2026)

Scope: the whole `A13Xg/ReHoster` repository at `main` (`33ae0f7`), plus the 4 open Dependabot PRs.
The fixes are delivered in the PR from branch `audit/7DEC`.

## 1. Summary

**Stack:** Node.js (>= 20) and Express 4, server-rendered EJS views, SQLite via `better-sqlite3`, sessions via `express-session`, bcrypt passwords, `simple-git` for Git, and the Docker CLI (through `execFile`) to build and run the managed apps. It ships bash, PowerShell and batch launch/install scripts, a Dockerfile and docker-compose. There is a web GUI, but no build step, no tests, no linter and no CI.

**Overall health:** The code is readable and has been hardened in several places: `execFile` with argument arrays, `safeJoin` path checks, session regeneration on login, and a CSRF synchronizer token. However, several headline features do not work as shipped:
the deploy webhook always returns 403, login is impossible when you run the Docker image over plain HTTP, the metrics charts are always empty, and the forced change of the default password can be skipped. The dependency tree has 13 known vulnerabilities, 4 of them critical. There is no automated safety net: no tests and no CI.

**Top 5 issues**
1. **BUG-01** (High): The deploy webhook (`POST /api/webhooks/deploy/:id/:token`) is unreachable. CSRF rejects it and a router-level auth gate redirects it to /login.
2. **BUG-02** (High): With `NODE_ENV=production` (the docker-compose default), the session cookie is `Secure`-only. Logging in over `http://host:3000` silently fails.
3. **SEC-01** (High): The forced password change after first login with the public default credentials is not enforced. Every other admin page is reachable.
4. **DEP-01** (High): `npm audit` reports 13 vulnerabilities (4 critical: `tar` via bcrypt 5, `proxy-addr`, `simple-git`/`@simple-git/argv-parser`).
5. **CI-01 / TEST-01** (High): There is no CI and not a single test, so none of the above was caught.

## 2. Baseline (before any change)

Run on macOS with Node v24.13.0 and npm 11.6.2.

| Step | Command | Result |
|---|---|---|
| Install | `npm ci` | OK (prints the audit warning) |
| Audit | `npm audit` | **13 vulnerabilities (6 moderate, 3 high, 4 critical)** |
| Lint | n/a | No linter configured |
| Type-check | n/a | Plain JavaScript |
| Build | n/a | No build step |
| Test | n/a | No test script and no tests |
| Smoke | `PORT=3917 DATABASE_PATH=<tmp> MANAGED_APPS_DIR=<tmp> node src/server.js` | Starts. `GET /login` returns 200. Docker is unreachable on the audit host (a warning only). |
| Webhook | `curl -X POST .../api/webhooks/deploy/1/abc` | **403 "Invalid CSRF token"**, with a full stack trace in the HTML |
| Forced password change | log in as Admin/ReHostPassword, then `GET /admin/apps` | **200** (the forced change is bypassed) |
| Production login | `NODE_ENV=production`, POST /login over HTTP | No `Set-Cookie`. The redirect target bounces back to /login. |
| Metrics | `GET /metrics.json` | Timeseries always empty (see BUG-03) |

`npm outdated` (majors available): bcrypt 6, better-sqlite3 13, dotenv 18, ejs 7, express 5, express-rate-limit 8, pino 10, pino-pretty 13, simple-git 4.

## 3. Existing PRs

| # | Title | Decision | Reason |
|---|---|---|---|
| #6 | Bump body-parser from 1.20.4 to 1.20.6 | Fold in | Lockfile-only security patch (qs DoS). Valid on top of `main`. |
| #7 | Bump brace-expansion | Fold in | Lockfile-only ReDoS fixes in transitive deps. |
| #8 | Bump proxy-addr from 2.0.7 to 2.0.8 | Fold in | Lockfile-only fix for a critical advisory. |
| #9 | Bump tar and bcrypt | Fold in | bcrypt 5 to 6 drops `@mapbox/node-pre-gyp` and so the vulnerable `tar`. Hashes are format-compatible (`$2b$`). Needs a build and test check. |

All four touch `package-lock.json`, so conflicts will be resolved by regenerating the lockfile with `npm install` after each merge.

## 4. Findings

Severity scale: Critical / High / Medium / Low / Info.

### Security

**SEC-01: Forced password change is not enforced**
- Severity: High
- Location: `src/middleware/requireAuth.js:3-9`, `src/routes/authRoutes.js:38-41`, `src/config/env.js:20-21`
- Description: The seeded admin is flagged `force_password_change=1`, and login redirects to `/admin/change-password`. But nothing stops the user from going straight to any other admin route. The default credentials (`Admin` / `ReHostPassword`) are published in the README. Admin access is root-equivalent on the host.
- Evidence: Logged in with the defaults, then `GET /admin/apps` returned 200.
- Recommended action: In `requireAuth`, redirect every authenticated request except the change-password page while `session.forcePasswordChange` is set. Return 403 JSON for non-HTML clients.
- Plan: Auto-fix in PR (small, testable).
- **Status:** Fixed in `afa1d22` (tested in `test/http.test.js`).

**SEC-02: Silent fallback to a hard-coded session secret**
- Severity: Medium
- Location: `src/config/env.js:19`
- Description: When `SESSION_SECRET` is unset, sessions are signed with the public string `dev-secret-change-in-production`, even in production. The `.env.example` placeholder is accepted the same way.
- Evidence: Code inspection.
- Recommended action: In production, if the secret is missing or a known placeholder, generate a random one-off secret at startup and log a loud warning. Sessions then reset on restart, but they cannot be forged. Outside production, keep the fallback but warn.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22` (tested in `test/production.test.js`).

**SEC-03: Stack traces with absolute paths shown to unauthenticated users**
- Severity: Medium
- Location: `src/middleware/errorHandler.js:21`
- Description: The stack is rendered whenever `NODE_ENV !== 'production'`, and `NODE_ENV` defaults to `development` (`src/config/env.js:15`). Any anonymous request that errors (for example a bad CSRF token) gets the stack, including absolute install paths.
- Evidence: The baseline webhook curl returned the full stack.
- Recommended action: Show stacks only when `NODE_ENV === 'development'` and the session is authenticated.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22`.

**SEC-04: File browser follows symlinks out of the app directory**
- Severity: Medium
- Location: `src/utils/paths.js:17-24`, used by `src/routes/appRoutes.js:254-531`
- Description: `safeJoin` checks the lexical path only. A deployed (untrusted) repository can contain a symlink such as `leak -> /etc/passwd` or `-> ../../.env`. View, download, save and paste would then read or write files outside the app directory: the panel's own `.env`, or host files when it runs as root.
- Evidence: Code inspection. `fs.readFileSync`, `res.download` and `fs.writeFileSync` all follow symlinks.
- Recommended action: Resolve `realpath` of the target (or of its nearest existing parent) and require it to stay inside `realpath(base)`.
- Plan: Auto-fix in PR (with tests).
- **Status:** Fixed in `afa1d22` (unit and HTTP tests).

**SEC-05: Tokens compared with `===` (not constant-time)**
- Severity: Low
- Location: `src/app.js:95`, `src/services/appService.js:122`
- Description: The CSRF token and the webhook token are compared with plain string equality, which is a theoretical timing side channel.
- Evidence: Code inspection.
- Recommended action: Use `crypto.timingSafeEqual` on equal-length buffers.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22`.

**SEC-06: Branch names starting with `-` accepted**
- Severity: Low
- Location: `src/utils/validation.js:62`, `src/services/appService.js:286`
- Description: The branch regex allows a leading `-`. The branch is later passed as a positional argument to `git fetch origin <branch>` and `git pull origin <branch>` (`src/services/gitService.js:124,242`), so it could be parsed as an option.
- Evidence: Code inspection.
- Recommended action: Reject names that start with `-` or contain `..`.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22`, plus a guard in `gitService`.

**SEC-07: Locale/timezone settings are not validated**
- Severity: Low
- Location: `src/routes/settingsRoutes.js:40-90`, `src/views/metrics.ejs:104-105`, `src/middleware/settingsMiddleware.js:14-20`
- Description: Two problems:
  - The values are written raw into a `<script>` block with `<%- JSON.stringify(...) %>`, so `</script>` breaks out. This is stored self-XSS by an admin, or via settings import.
  - An invalid locale or timezone makes `toLocaleString` throw a RangeError in every view that formats a date.
- Evidence: Code inspection.
- Recommended action: Validate both with `Intl.DateTimeFormat` on save and import, and escape `<` in the inline JSON.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22` and `01a3434`.

**SEC-08: Login form is exempt from CSRF**
- Severity: Info
- Location: `src/app.js:78`
- Description: Login CSRF is possible. The impact is low for a single-admin panel.
- Evidence: Code inspection.
- Recommended action: Add the token to the login form.
- Plan: Recommend only (low value; touches the login UX).
- **Status:** Deferred: recommend only.

**SEC-09: Default in-memory session store**
- Severity: Info
- Location: `src/app.js:46-57`
- Description: express-session's `MemoryStore` leaks memory and drops sessions on restart. express-session warns about this in production.
- Evidence: Code inspection.
- Recommended action: Use a SQLite-backed store.
- Plan: Recommend only (new dependency; behaviour change to verify by hand).
- **Status:** Fixed in follow-up PR: SQLite-backed session store (`src/config/sessionStore.js`), no new dependency.

**SEC-10: Webhook has no signature verification**
- Severity: Info
- Location: `src/routes/apiRoutes.js:10-39`
- Description: Auth is a secret token in the URL only. GitHub's `X-Hub-Signature-256` is not verified.
- Evidence: Code inspection.
- Recommended action: Optionally verify the HMAC with a per-app secret.
- Plan: Recommend only (product decision).
- **Status:** Fixed in follow-up PR: optional `X-Hub-Signature-256` check, keyed with the URL token.

**SEC-11: Panel container runs as root with the Docker socket mounted**
- Severity: Info
- Location: `Dockerfile:1-17`, `docker-compose.yml:18`
- Description: This is documented in the README and inherent to the design.
- Evidence: Code inspection.
- Recommended action: Consider a docker-socket-proxy.
- Plan: Recommend only.
- **Status:** Deferred: by design (documented).

**SEC-12: SQLite WAL/SHM files in early history**
- Severity: Info
- Location: Commit `da615d4`, removed in `3e31888`
- Description: Both files were committed in history. The WAL file is 0 bytes and the SHM is an index. No credentials were exposed.
- Evidence: `git cat-file -s da615d4:data/hosting-panel.sqlite-wal` returns `0`.
- Recommended action: None.
- Plan: No action.
- **Status:** No action needed.

### Correctness bugs

**BUG-01: Deploy webhook is unreachable**
- Severity: High
- Location: `src/app.js:78-105`, `src/routes/adminRoutes.js:9`, `src/routes/apiRoutes.js:10`
- Description: Two separate blockers:
  1. The CSRF middleware rejects the webhook POST, because the path is not exempt.
  2. `adminRoutes` calls `router.use(requireAuth)` while mounted at `/`. That gate runs for every request that reaches it, so routers mounted later (`apiRoutes`) can never be reached anonymously.

  As a result, "Webhook deploys" (a README feature) never work.
- Evidence: The baseline curl returned 403.
- Recommended action: Exempt `/api/webhooks/` from CSRF, mount the webhook route before the auth-gated routers, and scope the router-level gate to `/admin`.
- Plan: Auto-fix in PR (with tests).
- **Status:** Fixed in `afa1d22` (tested in `test/webhook.test.js`).

**BUG-02: Login impossible in production over plain HTTP**
- Severity: High
- Location: `src/app.js:53`, `docker-compose.yml:23`
- Description: `cookie.secure` is `true` when `NODE_ENV=production`. docker-compose sets production and serves on `http://…:3000`, so the browser never receives the session cookie. There is also no `trust proxy` setting for TLS-terminating proxies.
- Evidence: Baseline production login: no `Set-Cookie`, then redirected back to /login.
- Recommended action: Add a `COOKIE_SECURE` env var (`auto` by default, which sets `Secure` only on HTTPS requests; `true`/`false` to force) and a `TRUST_PROXY` env var.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22` (tested in `test/production.test.js`).

**BUG-03: Metrics charts always empty**
- Severity: Medium
- Location: `src/services/metricsService.js:92`
- Description: The SQLite modifier is built as `'-3600seconds'`, with no space. SQLite returns NULL for it, so the `WHERE` clause never matches.
- Evidence: `datetime('now','-3600seconds')` returns null. `'-3600 seconds'` works.
- Recommended action: Use a bound parameter with a space.
- Plan: Auto-fix in PR (with tests).
- **Status:** Fixed in `afa1d22` (tested in `test/metrics.test.js`).

**BUG-04: The file editor cannot save files over 100 KB**
- Severity: Medium
- Location: `src/app.js:30`, `src/routes/appRoutes.js:323`
- Description: The global `express.json()` uses the default 100 KB limit, so saves of larger files fail with 413. The UI and README promise editing up to 50 MB.
- Evidence: Code inspection: the global parser runs first.
- Recommended action: Give the save route its own parser with a 50 MB limit, and skip the global parser for it.
- Plan: Auto-fix in PR (with tests).
- **Status:** Fixed in `afa1d22`; 300 KB save tested.

**BUG-05: No per-app lock on deploy/rebuild/pull**
- Severity: Medium
- Location: `src/services/appService.js:569-776`
- Description: Two triggers at once (double-click, webhook plus auto-update, rebuild during a deploy) run concurrently. One `rm -rf`s the clone while the other is building.
- Evidence: Code inspection.
- Recommended action: Keep an in-process per-app lock. A concurrent trigger is rejected with 409, or skipped by the webhook.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22`; delete is locked too (tested).

**BUG-06: Dead theme-toggle code posts to a route that does not exist**
- Severity: Low
- Location: `src/public/js/admin.js:61-82`
- Description: `initTheme` POSTs to `/admin/settings/set`, which does not exist, and sends no CSRF token. No view renders a `#themeToggle` button, so the handler is dead code. The theme is set from the Settings page instead.
- Evidence: Grep: no such route and no `themeToggle` element.
- Recommended action: Remove the dead fetch and button wiring. Keep applying the stored theme.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22`.

**BUG-07: Some settings are saved but never used**
- Severity: Low
- Location: `src/views/settings.ejs:81-94`, `src/services/portService.js:15`, `src/services/appService.js:643`
- Description: `docker_restart_policy`, `port_range_start` and `port_range_end` are saved from the Settings page but never read. The env values are used instead.
- Evidence: Grep.
- Recommended action: Decide the precedence between env and the DB setting, then wire them up or remove the fields.
- Plan: Recommend only (product decision: changing precedence could alter existing installs).
- **Status:** Fixed in follow-up PR: the Settings page wins and is validated; env values seed it and are copied in once on upgrade.

**BUG-08: Retention pruning runs only at startup**
- Severity: Low
- Location: `src/server.js:41-52`
- Description: The log and analytics retention settings are applied only at startup, so a long-running panel grows `traffic_logs` without bound.
- Evidence: Code inspection.
- Recommended action: Also prune daily.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22`.

**BUG-09: System log feed is broken in two ways**
- Severity: Low
- Location: `src/services/systemLogService.js:18-23`, `src/public/js/admin.js:138`
- Description:
  - The client sends `since=<numeric id>`, but the server compares it against `created_at`.
  - Nothing in the codebase ever writes to `system_logs`, so the terminal feed is always empty.
- Evidence: Grep: no callers of `systemLogService.info/warn/error`.
- Recommended action: Treat a numeric `since` as an id. Decide what should be logged.
- Plan: Auto-fix in PR for the `since` handling. Recommend only for what to log.
- **Status:** Partially fixed in `afa1d22`: numeric `since` handled. What to log is deferred.

**BUG-10: Update-check request is never destroyed on timeout**
- Severity: Low
- Location: `src/services/updateService.js:80`
- Description: On timeout the promise rejects but the socket is left open.
- Evidence: Code inspection.
- Recommended action: Call `req.destroy()`.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22`; a 404 (no releases) is treated as "no release".

**BUG-11: `createApp` skips validation that `updateAppDetails` does**
- Severity: Low
- Location: `src/services/appService.js:535-537`
- Description: `createApp` does not validate `service_type` or `group_id`.
- Evidence: Code inspection.
- Recommended action: Share the validation.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22`.

**BUG-12: Misleading or missing system metrics**
- Severity: Low
- Location: `src/services/metricsService.js:9-48`
- Description:
  - "CPU %" is the 1-minute load average × 100, not normalised by core count.
  - Memory reads only `/proc`, so it shows 0 on macOS.
  - Disk usage uses GNU-only `df -BG`.
- Evidence: Code inspection.
- Recommended action: Use `os.loadavg()/os.cpus().length`, with `os.totalmem/freemem` as the fallback.
- Plan: Auto-fix in PR (the disk part stays Linux-only).
- **Status:** Fixed in `afa1d22` and `f61b2c2` (POSIX `df`, works on macOS).

### Dependencies

**DEP-01: 13 known vulnerabilities**
- Severity: High
- Location: `package.json`, `package-lock.json`
- Description: `npm audit` reports 4 critical, 3 high and 6 moderate. The critical ones are `tar` (via bcrypt 5 / node-pre-gyp), `proxy-addr`, `simple-git` and `@simple-git/argv-parser`.
- Evidence: Baseline audit.
- Recommended action: Fold in #6–#9, run `npm audit fix`, and upgrade `simple-git` to 4.x.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `e91a61a`..`8c427c4`. `npm audit`: 0 vulnerabilities.

**DEP-02: Unused dependency**
- Severity: Low
- Location: `package.json:23`
- Description: `pino-pretty` is never required.
- Evidence: Grep.
- Recommended action: Remove it.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `8c427c4`.

**DEP-03: Outdated majors**
- Severity: Info
- Location: `package.json`
- Description: Majors are available for express 5, dotenv 18, ejs 7, express-rate-limit 8, pino 10 and better-sqlite3 13.
- Evidence: `npm outdated`.
- Recommended action: Bump only where tests stay green. Express 5 changes route syntax and error semantics, so it needs a dedicated migration.
- Plan: Partially auto-fix (low-risk bumps that pass the new tests). Recommend only for express 5.
- **Status:** Partially fixed: bcrypt 6 and simple-git 4. Deferred: express 5, ejs 7, dotenv 18 (noisy log output), pino 10, express-rate-limit 8, better-sqlite3 13 (each needs a dedicated check).

### Tests and CI

**TEST-01: No tests at all**
- Severity: High
- Location: repo
- Description: There is no `test` script.
- Evidence: Baseline.
- Recommended action: Add a `node:test` suite (no new framework) covering validation, path safety, auth gate, CSRF, webhook, metrics query, file save.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `01a3434`: 27 tests.

**CI-01: No CI, Dependabot config or code scanning**
- Severity: High
- Location: `.github/` (missing)
- Description: There are no workflows, no Dependabot config and no code scanning.
- Evidence: `ls .github` fails.
- Recommended action: Add a CI workflow (Node 20/22: `npm ci`, lint, tests, smoke start), `dependabot.yml` (npm and github-actions), and CodeQL (public repo).
- Plan: Auto-fix in PR.
- **Status:** Fixed in `f5f348e`.

**QUAL-01: No linter**
- Severity: Low
- Location: repo
- Description: No linter is configured.
- Evidence: Baseline.
- Recommended action: Add an ESLint flat config plus `npm run lint`.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `574cc72`.

### Code quality

**QUAL-02: Dead code**
- Severity: Low
- Location: `src/services/schedulerService.js`, `src/services/reverseProxyService.js`, `src/services/portService.js:33`, `src/services/logService.js:27`, `src/services/authService.js:8,27`, `src/services/metricsService.js:53`, `src/services/gitService.js:302,330`
- Description: Two stub services are never imported, and several exported functions are never called. `collectAppMetrics` also bypasses the resolved `DOCKER_CMD`.
- Evidence: Grep.
- Recommended action: Remove them and note the roadmap in the README instead.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `afa1d22`.

**QUAL-03: Deprecated security header and no CSP**
- Severity: Info
- Location: `src/app.js:41`
- Description: `X-XSS-Protection: 1; mode=block` is deprecated and can introduce issues. There is no CSP.
- Evidence: Code inspection.
- Recommended action: Set it to `0`. Adding a CSP needs the inline scripts refactored first.
- Plan: Auto-fix in PR for the header. Recommend only for the CSP.
- **Status:** Header fixed in `afa1d22`. CSP deferred (inline scripts).

### Build and config

**BUILD-01: Compose and Dockerfile nits**
- Severity: Low
- Location: `docker-compose.yml:1,27`, `Dockerfile:17`
- Description:
  - The obsolete `version:` key triggers a compose warning.
  - Both CMDs run `db/init.js` first, but `server.js` already runs it, so init runs twice.
  - The README does not mention that `./.env` must exist before `docker compose up`.
- Evidence: Code inspection.
- Recommended action: Drop the `version` key, simplify the CMD and document it.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `23c1fea`.

### Documentation and licensing

**DOC-01: README is inaccurate**
- Severity: Medium
- Location: `README.md:6,94,110,272-282,461`
- Description:
  - The logo path is broken (`src/public/media/...`; the file is in `media/`).
  - Quick Start says `bash launcher.sh`; the script is `launch.sh`.
  - It lists Node 18 as the minimum, but `engines` requires >= 20.
  - The Node auto-Dockerfile example is stale (it is now a multi-stage build).
  - It has no section on testing, CI, `COOKIE_SECURE` or `TRUST_PROXY`.
- Evidence: Compared against the code.
- Recommended action: Rewrite those sections and add badges.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `0ff0db8`, which also corrects `docs/WIKI.md`.

**DOC-02: No LICENSE file**
- Severity: Low
- Location: repo root
- Description: The README says "MIT", but there is no LICENSE file, so legally the code is "all rights reserved".
- Evidence: `ls`.
- Recommended action: The owner should add a LICENSE file with the copyright holder.
- Plan: Recommend only (legal decision).
- **Status:** Fixed in follow-up PR: MIT `LICENSE` added (owner decision delegated to the follow-up).

**DOC-03: No screenshots**
- Severity: Low
- Location: `README.md`
- Description: This is a GUI app, but the README has no screenshots.
- Evidence: Inspection.
- Recommended action: Capture the login, apps, settings and metrics pages headlessly.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `1859af4`.

### Accessibility

No significant issues found. The login and forms use `<label for>`, images have `alt`, and `<html lang>` is set. The A11Y review was a sampling of the views, not a full audit.

### Found during the work

**SEC-13: Panel ran a package installer from inside a web request**
- Severity: Medium
- Location: `src/services/appService.js` (`ensureDockerAvailable`), `src/services/dockerService.js` (`attemptDockerAutoRepair`)
- Description: The first time Docker was unreachable during any request, the panel ran `install-prereqs.sh`. That script uses `sudo`, pipes the NodeSource setup script into bash, and installs packages. Running it unattended from an HTTP request is a surprising side effect.
- Evidence: Code inspection (`install-prereqs.sh:7-55`).
- Recommended action: Make it opt-in.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `01a3434`. It is now opt-in via `DOCKER_AUTO_REPAIR=true`, so the default behaviour has changed.

**BUILD-02: Panel Docker image had no Docker CLI**
- Severity: High
- Location: `Dockerfile:1`
- Description: The panel image is built `FROM node:20` and never installs the Docker CLI. The containerised panel therefore could not build or run apps through the mounted socket. Node 20 is also end-of-life.
- Evidence: The `node:20` image ships no `docker` binary.
- Recommended action: Copy the CLI and the buildx plugin from `docker:27-cli`, and move to Node 24.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `23c1fea` and `536edf1`. CI builds the image and runs `docker --version` inside it. Not verified against a live daemon.

**DOC-04: README described a file-browser "Delete" that does not exist**
- Severity: Low
- Location: `README.md` (File Browser table)
- Description: The UI has no delete operation.
- Evidence: Grep of `files.ejs`.
- Recommended action: Remove the row, or implement delete.
- Plan: Auto-fix in PR (doc).
- **Status:** Fixed in `0ff0db8`.

**SEC-14: File save/upload routes rely on the global /admin limiter only**
- Severity: Low
- Location: `src/routes/appRoutes.js` (save/upload)
- Description: Flagged by CodeQL `js/missing-rate-limiting` on the PR.
- Evidence: CodeQL alert #1.
- Recommended action: Add a dedicated limiter.
- Plan: Auto-fix in PR.
- **Status:** Fixed in `71d39af`.

**INFO-01: Health checks from a containerised panel**
- Severity: Info
- Location: `src/services/healthService.js:36`
- Description: Health checks probe `http://localhost:<port>`. When the panel itself runs in Docker, that is the panel container, not the host, so app health will read "unhealthy".
- Evidence: Code inspection.
- Recommended action: Make the probe host configurable (e.g. `host.docker.internal`).
- Plan: Recommend only.
- **Status:** Fixed in follow-up PR: `HEALTH_CHECK_HOST`; compose sets `host.docker.internal` with a `host-gateway` mapping.

**INFO-02: Generated app Dockerfiles use `node:20-alpine` (EOL)**
- Severity: Info
- Location: `src/services/dockerService.js` (`buildNodeDockerfile` / `buildStaticDockerfile`)
- Description: Changing this alters every user's app runtime on its next rebuild.
- Evidence: Code inspection.
- Recommended action: Move to a supported Node LTS.
- Plan: Recommend only (behaviour change for deployed apps).
- **Status:** Fixed in follow-up PR: default `node:24-alpine`, overridable with `APP_NODE_IMAGE`.

## 5. Action plan (this PR)

1. Fold in Dependabot PRs #6, #7, #8 and #9. Regenerate the lockfile, run `npm audit fix`, upgrade simple-git to 4 and drop `pino-pretty` (DEP-01, DEP-02).
2. Add a `node:test` harness and an ESLint config (TEST-01, QUAL-01).
3. Fix the auth and session issues: BUG-01, BUG-02, SEC-01, SEC-02, SEC-03, SEC-05.
4. Fix path, validation and settings issues: SEC-04, SEC-06, SEC-07, BUG-11.
5. Fix the remaining bugs: BUG-03, BUG-04, BUG-05, BUG-06, BUG-08, BUG-09 (`since`), BUG-10, BUG-12.
6. Clean up: QUAL-02, QUAL-03, BUILD-01.
7. Add CI, CodeQL and Dependabot config (CI-01).
8. Update the README and docs, then add screenshots and badges (DOC-01, DOC-03).
9. Verify: clean install, lint, tests, smoke start, then CI. Update this doc with a Status for each finding and an Outcome section.

## 6. Outcome

| Check | Before (`33ae0f7`) | After (`audit/7DEC`) |
|---|---|---|
| `npm ci` | OK | OK |
| `npm audit` | 13 vulnerabilities (4 critical, 3 high, 6 moderate) | **0** |
| Lint | None configured | `npm run lint` (ESLint 10): clean |
| Tests | None | `npm test`: **27/27 pass** (unit, HTTP, webhook, metrics, production mode) |
| Build | n/a | Docker image builds in CI; Docker CLI present |
| Smoke (dev) | `/login` 200 | `/login` 200 |
| Smoke (production over HTTP) | Login impossible (no cookie) | Login works; forced password change enforced |
| Webhook | 403 CSRF + stack trace | JSON 403 for a bad token; ping and push handled |
| CI | None | Node 20/22/24 lint + test + smoke, npm audit, Docker build, CodeQL: all green |

**Tally:** 42 findings in total. 30 fixed, 3 partially fixed (BUG-09, DEP-03, QUAL-03), 8 deferred (recommend only or by design), 1 needing no action.

**Follow-up PR (audit/7DEC follow-ups):** DOC-02, BUG-07, SEC-09, SEC-10, INFO-01 and INFO-02 are now fixed. The tally becomes 36 fixed, 3 partially fixed, 2 deferred, 1 needing no action.

**Still open (deliberately):**
- Login-form CSRF (deferred, Info): a token on `/login` would create a stored session for every anonymous visitor, for little gain on a single-admin panel.
- Docker socket mount (deferred, by design): documented; use a socket proxy in hardened setups.
- CSP (QUAL-03): needs the inline scripts in the views moved to static files first.
- express 5 and the other major bumps (DEP-03): each needs its own migration and check.
- Behaviour changes to note: Docker auto-repair is opt-in (SEC-13); generated app images move to Node 24 on their next rebuild (INFO-02).
