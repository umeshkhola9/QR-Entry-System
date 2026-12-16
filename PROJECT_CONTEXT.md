# PROJECT_CONTEXT — Entry Desk

Technical reference for developers and AI coding agents. It describes the **current** code only: no history, no dates, no change log.
Locate code by **function name** (`grep -n "name" file`), not by line number.

---

## 0. Rules for AI coding agents

1. **Read this file first.** Use §9 (feature map), §6 (API) and §7/§8 (function indexes) to find the code. Do not scan the whole repo; `frontend/script.js` and `backend/main.py` are large, so read by function.
2. **Check §13 (Known limitations)** before changing related behaviour. Do not "fix" an item unless asked.
3. **Plan before editing:** list files and functions affected, and whether API, DB or settings schema change. Frontend and backend often change together (§9.2).
4. **Keep changes minimal.** Preserve behaviour that is not part of the request. Add no dependency without need.
5. **Validate:** `python -m py_compile backend/*.py` and `node --check frontend/script.js`; run the app when possible. No automated tests exist.
6. **Keep this file current, in place, and only where affected.**
   - Edit only the entries for the functions, endpoints, settings, env vars, tables or files you changed.
   - Rewrite those entries to describe the new behaviour. Delete entries for removed code.
   - Never add dates, "changed/fixed/removed" notes, change-log rows or bug-fix records. This file states what the code *is*, not what it *was*.
   - If a limitation in §13 is resolved, delete its row. If you find something that contradicts this file, correct it.
7. **Cache-busting:** after changing `style.css`, `script.js` or `import-check.js`, bump the `?v=` value of that file in `index.html`, `register.html`, `scanner.html`, `dashboard.html` and `settings.html`. (`404.html` uses unversioned URLs.)
8. **Secrets:** never commit `.env`, passwords or `JWT_SECRET_KEY`.

---

## 1. Overview

- **Purpose:** event entry management. Attendees self-register (public by default) and receive a unique single-use QR pass. Staff (one shared admin password) scan passes at the gate, manage the guest list (manual check-in, undo, edit, delete, WhatsApp share, JSON backup/restore) and configure event details, branding, registration fields and scanner feedback.
- **Architecture:** one FastAPI process serves the JSON API, the HTML pages and the static frontend (same origin). No frontend build step.
- **Users:** public (Home, Register); staff (Scanner, Dashboard, Settings).
- **Built-in defaults:** event name "Entry Desk", organization "Your Organization", The app name "Entry Desk" and the logo `/static/logo.png` are **fixed branding** (`APP_NAME`, `APP_LOGO` in `script.js`) and are never changed by settings; event name, organization and the other settings are overridden by saved settings.

---

## 2. Technology stack

| Layer | Technology |
|---|---|
| Backend | Python, FastAPI, Uvicorn, SQLAlchemy 2.0.x ORM, PostgreSQL via `psycopg2`, Pydantic (from FastAPI), `python-jose` (JWT HS256), `qrcode[pil]` + Pillow, `python-dotenv`, `python-multipart` |
| Frontend | Plain HTML, CSS and vanilla JS. One shared `script.js`; page logic is selected by `<body data-page="…">` |
| CDN resources | `html5-qrcode@2.3.8` from unpkg (scanner page only, no SRI); Google Fonts `@import` in `style.css` (system-font fallbacks exist) |

`requirements.txt` (no lockfile; Python version not declared):

| Package | Constraint | Used for |
|---|---|---|
| fastapi | >=0.115.6,<1.0.0 | app and routing |
| uvicorn[standard] | >=0.30.0,<1.0.0 | ASGI server (start command only) |
| SQLAlchemy | >=2.0.0,<2.1.0 | ORM / engine |
| qrcode[pil] | >=7.4.2,<8.0.0 | QR generation (`utils.py`) |
| Pillow | >=10.3.0 | image backend for qrcode |
| psycopg2-binary | >=2.9.9,<3.0.0 | PostgreSQL driver (`database.py` forces `postgresql+psycopg2`) |
| python-dotenv | >=1.0.0,<2.0.0 | `load_dotenv()` in `backend/__init__.py` |
| python-multipart | >=0.0.20,<1.0.0 | `File`/`Form` in `/import-json` |
| python-jose[cryptography] | >=3.4.0,<4.0.0 | JWT (`auth.py`) |

---

## 3. Folder structure

```
├── PROJECT_CONTEXT.md
├── README.md
├── requirements.txt
├── .gitignore
├── backend/
│   ├── __init__.py     # load_dotenv(); runs before any backend submodule import
│   ├── main.py         # app, routes, settings logic, validation, import/export, schema patching
│   ├── auth.py         # admin password check, JWT, bearer dependency, rate limiter, client IP
│   ├── database.py     # engine, SessionLocal, Base, get_db
│   ├── models.py       # Guest, AppSettings
│   ├── schemas.py      # Pydantic request/response models
│   ├── import_check.py # import file validation and suggested fixes
│   └── utils.py        # tokens, QR PNG, date and email helpers, date constants
└── frontend/           # served at /static/* and through explicit page routes
    ├── index.html      # Home (data-page="home")
    ├── register.html   # Public registration (data-page="registration")
    ├── scanner.html    # Staff scanner (data-page="scanner", protected)
    ├── dashboard.html  # Staff dashboard (data-page="dashboard", protected)
    ├── settings.html   # Staff settings (data-page="settings", protected)
    ├── 404.html        # Not-found page (data-page="notfound")
    ├── script.js       # Main frontend logic
    ├── import-check.js # Import checking / fixing screens (dashboard only, loaded before script.js)
    ├── style.css       # All styling (light/dark via html[data-theme])
    └── logo.png        # Default logo (/static/logo.png)
```

Not in the repo: `.env`/`.env.example`, tests, Dockerfile, deployment config, CI, migrations folder.

---

## 4. Database

Engine is set by `DATABASE_URL`; the code targets **PostgreSQL** (SQLite is unverified).

### Table `guests` (model `Guest`)
| Column | Type | Notes |
|---|---|---|
| id | Integer PK, indexed | always 1..N with no gaps; assigned by the app (`next_guest_id`), renumbered by `renumber_guests` on startup, delete, registration and ADD import. Not a permanent identifier: use `token` |
| name | String(120), NOT NULL | the only built-in registration field |
| token | String(20), unique, indexed, NOT NULL | QR payload; 10–15 chars `A-Z0-9` when generated here |
| is_used | Boolean, NOT NULL, default False | true after check-in |
| created_at | DateTime (naive), NOT NULL | server local time |
| entry_at | DateTime (naive), nullable | set at check-in |
| extra_data | JSON, NOT NULL, default `{}` | all custom-field values keyed by field `key` |

### Table `app_settings` (model `AppSettings`)
Singleton row `id=1`; `config` (JSON, NOT NULL) holds the settings object.

### Schema management
`Base.metadata.create_all` creates missing tables at import of `main.py`. There is no migration tool or in-place schema patching: a schema change must be applied manually (or the table recreated).

### Settings object (`app_settings.config`)
Keys (all defined in `DEFAULT_SETTINGS`): `event_name`, `organization_name`, `event_date`, `event_location`, `event_description`, `logo_url` (always forced to `/static/logo.png` by `clean_settings`), `brand_color`, `theme` (`system|light|dark`), `registration_open`, `scanner_sound`, `scanner_vibration`, `scanner_guest_popup` (bool, default false), `protect_register` (bool, default false), `protect_scanner`, `protect_dashboard` (bool, default true), `custom_fields` (list), `search_field` (computed). `get_settings` returns only these keys (unknown keys stored in old rows are dropped on read).

### Custom field object (validated in `clean_settings`)
- `key`: first letter forced uppercase; regex `[A-Z][A-Za-z0-9_]{0,39}`; not `name` / `extra_data` (case-insensitive); unique case-insensitively.
- `label` (required, ≤80), `type` ∈ `text,email,tel,number,select,textarea,date,url,checkbox` (unknown → `text`), `required`, `unique`, `search`, `placeholder` (≤160), `help_text` (≤250), `true_text` / `false_text` (checkbox only, ≤100).
- **Default placeholders:** `DEFAULT_PLACEHOLDERS` (`utils.py`) and the same map in `script.js`: Text / Multiple lines `Enter Your Text`, Number `Enter Your Number`, Phone `Enter Your Phone No`, Date `Enter Date`, Email `Enter Your Email`, Website URL `Enter URL`; Dropdown and Checkbox have none. In the Add / Edit popup, choosing a type fills the Placeholder box with that default (only when the box is empty or still holds another type's default, so custom text is kept) and sets its own placeholder hint to `e.g. <default>`. `clean_settings` and `readForm` fall back to the default when the placeholder is blank, and the registration form uses it too (`renderCustomRegistrationFields`).
- **Input type order (popup list):** Text, Number, Phone, Dropdown, Date, Email, Website URL, Checkbox (the `<select data-prop="type">` in `openCustomFieldModal`; display order only, saved `type` values are unchanged).
- **Text type:** the popup has one *Text* input type with *Single line* / *Multiple lines* radio buttons; they save `type` as `text` / `textarea`.
- **Layout width:** chosen in the popup with *Full* / *Half* / *One-third* radio buttons (`full` / `half` / `third`); small screens show every field full width.
- `options`: select only; ≤30 unique items, ≤100 chars each; select needs ≥1.
- **Dropdown type (`select`):** `clean_settings` sets `min_length` / `max_length` to the shortest / longest option length and forces `help_text=""` and `pattern=""`, whatever the payload contains. `_register_guest` and `edit_guest` skip the length and pattern checks and validate membership in `options`. The registration form shows no help text for it.
- **Checkbox type (`checkbox`):** the popup shows two text boxes, *Text when value is true* (`true_text`) and *Text when value is false* (`false_text`), and hides Placeholder, Help text, Minimum length, Maximum length, Custom validation pattern, the *Required* toggle and the whole *More options* section (`data-checkbox-hidden`). A checkbox is never required: `clean_settings` forces `required=False` (and the popup `readForm` sends `false`), `_register_guest` / `edit_guest` skip the required check and always store a boolean (`value is True`, so a missing or unticked checkbox is saved as `False`), the registration form input is never `required` and starts unticked, and the dashboard table / Edit popup / guest popup show the false text when a guest has no stored value. `clean_settings` trims each text to ≤100 chars (blank → `Yes` / `No`), rejects two texts that are equal ignoring case, sets `min_length` / `max_length` to the shorter / longer of the two texts, and forces `placeholder=""`, `help_text=""` and `pattern=""`. For every other type `true_text` / `false_text` are saved as `""`. The popup updates the length limits live and shows them in a note. The stored guest value stays a boolean in `extra_data` (unique checks and old data are unaffected); the texts are display-only: the registration form and Edit popup show the false text while unticked and the true text while ticked, and the dashboard table and guest popup show the matching text (`checkboxText(field, value)` in `script.js`). `_register_guest` / `edit_guest` do not run length or pattern checks for checkboxes.
- `min_length` (0–500), `max_length` (1–5000, default 250; min ≤ max), `min` / `max` (numbers or null; min ≤ max), `pattern` (≤200 chars, must compile; applied as a full-string match, see *Pattern presets* below; for `date` fields it holds a date-format token instead, see *Date type*), `width` ∈ `full,half,third`.
- **Phone type (`tel`):** always exactly 10 digits. `clean_settings` forces `min_length=10`, `max_length=10` and `pattern="[0-9]+"` for every `tel` field whatever the payload contains, so registration and edit validation (which already use these properties) enforce it. Numbers are stored as the plain 10 digits; `+91` is only added for display (see Dashboard). Entry is digits-only: the registration input and the dashboard Edit input (`limitToPhoneDigits`) strip non-digits, cap at 10 and drop a pasted `+91` / leading `0`; `_register_guest` and `edit_guest` additionally reject any `tel` value that is not exactly 10 digits (`<label> must be exactly 10 digits.`), including for fields saved before the rule. Fields saved before this rule keep their stored limits until they are saved again in Settings.
- Max 30 fields.
- **Order:** the position of a field in `custom_fields` is the order shown everywhere (registration form, dashboard Edit popup and table columns, scanner guest popup). `clean_settings` keeps the submitted order; the staff reorder it in Settings (see `initCustomFieldReorder`). If no field is flagged `search`, `search_field` is the first unique field in this order.
- **Date type (`date`):** regex patterns do not apply and `pattern` holds a display format instead. `clean_settings` keeps `pattern` only if it is one of `DATE_FORMATS` (`YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`, `YYYY/MM/DD`, `DD.MM.YYYY`, `YYYY.MM.DD`, `DD-Month Name-YYYY`, `YYYY-Month Name-DD`), otherwise `DD-MM-YYYY` (the default, so a saved `date` field always has a format); "Month Name" is shown as a 3-letter month (`31-Dec-2026`). It also forces `min_length = max_length = date_format_length(pattern)` (10, or 11 for the month-name formats), forces `help_text=""` and replaces an empty `placeholder` with `Enter Date`. The format is display only: every date input (registration form, dashboard Edit modal, Settings *Event date*) is a native `type="date"` picker wrapped by `enhanceDateInput(input, format)`, which shows the picked date in the field's format (default / Event date → `DD-Month Name-YYYY`) in a read-only text box while the native input, kept invisible on top, still opens the calendar. The stored value is always ISO `YYYY-MM-DD`. `_register_guest` and `edit_guest` validate a `date` value with `datetime.strptime(value, "%Y-%m-%d")` (`Enter a valid date for <label>.`) and skip the length and pattern checks. The dashboard table and the scanner guest popup show the value through `formatDateValue(value, field.pattern)`; the registration form shows no help text for `date` fields.
- **Pattern presets (frontend only):** the Add / Edit popup offers *Quick Select Patterns* buttons that write a regular expression into the normal `pattern` property. No separate API field or database column exists; the saved value is just the regex string. Presets (`PATTERN_PRESETS` in `script.js`): `0-9` → `[0-9]+`, `A-Z` → `[A-Z]+`, `a-z` → `[a-z]+`, `A-Z & a-z` → `[A-Za-z]+`, `0-9 & A-Z` → `[0-9A-Z]+`, `0-9 & a-z` → `[0-9a-z]+`, `A-Z & a-z & 0-9` → `[A-Za-z0-9]+`, `Numbers + Letters + _` → `[A-Za-z0-9_]+`, `Numbers + Letters + -` → `[A-Za-z0-9\-]+`, `Numbers + Letters + _ -` → `[A-Za-z0-9_\-]+`, `Email Characters` → `[A-Za-z0-9._%+\-@]+`. Hyphens are escaped (`\-`) so the same string is valid in the browser's HTML `pattern` attribute (which compiles with the `v` flag) and in Python `re.fullmatch`.
- **Search rules:** unique fields are optional; at most one may be `search`+`unique`. `search_field` is that key, else the first unique field, else `"name"` (the built-in Name); every other field gets `search=false`.

---

## 5. Configuration

### 5.1 Environment variables
| Variable | Required | Read by | Behaviour |
|---|---|---|---|
| `DATABASE_URL` | Yes | `database.py` at import | Missing → `RuntimeError`. `postgres://`, `postgresql://`, `postgresql+psycopg://`, `postgresql+psycopg2://` are rewritten to `postgresql+psycopg2://`; other `postgresql+<driver>` values are rejected. |
| `ADMIN_PASSWORD` | Yes | `validate_auth_config()` at startup; login | Shared staff password (constant-time compare). |
| `JWT_SECRET_KEY` | Yes | startup and each token operation | Must be ≥32 chars, else `RuntimeError`. |
| `CORS_ALLOWED_ORIGINS` | No | `main.py` at import | Comma list; `*` ignored; empty → no CORS middleware (same-origin only). |
| `TRUST_PROXY` | No | `auth.client_ip()` per request | `1/true/yes` → right-most `X-Forwarded-For` entry is the client IP. Use only behind exactly one trusted proxy. |
| `REGISTER_RATE_LIMIT` | No | `auth.py` at import | Registrations per IP per 60 s; default 60 (also when empty); a non-integer value crashes startup. |
| `SCAN_COOLDOWN_SECONDS` | No | `auth.py` at import | Whole seconds between `/verify` calls per login; default 3 (also when empty); 0 or less turns the server gap off; a non-integer value crashes startup. |

`PORT` / host are not read by app code (passed to uvicorn / the host platform).

**`.env` loading:** `backend/__init__.py` calls `load_dotenv()` (`override=False`), so `.env` is loaded before any `backend.*` module reads the environment. Real environment variables (shell, host platform, `uvicorn --env-file`) win over `.env`, even when set to an empty string. `.env` is searched upward from `backend/` (normally the project root).

### 5.2 `.env` template (create locally, never commit)
```
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DBNAME
ADMIN_PASSWORD=choose-a-strong-password
JWT_SECRET_KEY=<random string of at least 32 chars>
# optional
CORS_ALLOWED_ORIGINS=
TRUST_PROXY=1
REGISTER_RATE_LIMIT=60
SCAN_COOLDOWN_SECONDS=3
```
Generate a secret: `python -c "import secrets; print(secrets.token_urlsafe(48))"`.

### 5.3 Built-in security behaviour
- **JWT:** HS256, `sub="admin"`, 8 h lifetime (`JWT_EXPIRES_MINUTES`), sent as `Authorization: Bearer`.
- **`security_middleware`:** rejects POST/PUT/PATCH whose `Content-Length` exceeds `MAX_BODY_BYTES` (1,000,000) with 413. `/import-json` alone uses `MAX_IMPORT_BODY_BYTES` (25 MiB + 1,000,000 envelope allowance); the handler additionally rejects files over `MAX_IMPORT_FILE_BYTES` (25 MiB) with 413. It also sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'`.
- **Rate limits (in memory, per process):** login allows 10 *failed* attempts / 300 s / IP (then 429 + `Retry-After`); register allows `REGISTER_RATE_LIMIT` / 60 s / IP.
- **Scan gap (in memory, per process):** `/verify` accepts one scan per `Authorization` header (or client IP + User-Agent when there is none) every `SCAN_COOLDOWN_SECONDS`; early calls get 429 + `Retry-After` without touching the database. A failed check releases the gap.

---

## 6. API reference (`backend/main.py`)

**Public** = no auth. **Admin** = `Depends(require_admin)` (Bearer JWT). **Page (x)** = `Depends(page_access("protect_x"))`: admin JWT required only while that setting is true. Home is always open; Settings and `/api/settings` are always locked.

| Method & path | Auth | Handler | Request | Success response | Notes |
|---|---|---|---|---|---|
| GET `/` | Public | `serve_home` | – | `index.html` (through `render_page`) | `Cache-Control: no-store` |
| GET `/register` | Public | `serve_registration` | – | `register.html` (through `render_page`) | |
| GET `/scanner`, `/dashboard`, `/settings` | Public* | `serve_scanner`, `serve_dashboard`, `serve_settings` | – | HTML pages (through `render_page`) | *HTML is public; their data calls need a JWT |
| GET/HEAD `/health` | Public | `health_check` | – | `{"status":"ok"}` | uptime checks |
| GET `/public-config` | Public | `public_config` | – | `event_name, organization_name, event_date, event_location, event_description, logo_url, brand_color, theme, registration_open, scanner_sound, scanner_vibration, scanner_guest_popup, protect_register, protect_scanner, protect_dashboard, custom_fields, search_field` | |
| GET `/api/settings` | Admin | `read_settings` | – | full settings object | |
| PUT `/api/settings` | Admin | `update_settings` | JSON object (unknown keys ignored) | cleaned settings, saved to `app_settings` id=1 | 400 from `clean_settings` |
| POST `/login` | Public | `login` | `{password}` | `{access_token, token_type:"bearer"}` | 401 wrong password; 429 too many failures; 500 if env missing |
| GET `/qr/{token}` | Public | `get_qr` | path token | PNG (`Cache-Control: private, no-store`) | 404 if token fails `is_valid_token`; does **not** check the DB |
| POST `/register` | Page (register) | `register_guest` → `_register_guest` | `{name, extra_data:{}}` | 201 `{message, token, qr_code_url:"/qr/<token>"}` | 403 closed; 400 validation/duplicate; 429 rate limit |
| POST `/verify` | Page (scanner) | `verify_qr` | `{token}` (1–20 chars) | `{status: VALID\|INVALID\|USED, message, cooldown_seconds, guest}` (`guest` = `{name, extra_data}` only on VALID and only when `scanner_guest_popup` is on, otherwise null; HTTP 200 for all; 429 during the scan gap) | atomic `UPDATE … WHERE token=? AND is_used=false`, sets `entry_at` |
| POST `/manual-entry/{guest_id}?token=` | Page (dashboard) | `manual_entry` | – | `{status: VALID\|USED, message, entry_at}` | 404 |
| POST `/reset-entry/{guest_id}?token=` | Page (dashboard) | `reset_entry` | – | `{message, entry_at:null}` | 404 |
| GET `/guests` | Page (dashboard) | `get_guests` | – | list of guests, newest first (includes `token`, `extra_data`) | no pagination |
| GET `/export-json` | Page (dashboard) | `export_json_backup` | – | download `Entry_Desk_Backup.json` (raw stored values, no `+91`; values of `date` custom fields are written in the field's display format, `DD-Month Name-YYYY` by default, instead of ISO; the file re-imports unchanged) | format below |
| POST `/check-import` | Page (dashboard) | `check_import` | multipart `file` + `mode` | `{issues, total, records, fatal}` or `{syntax_error:{message,line,column}, …}` | read-only; max 500 issues returned; same size cap as import |
| POST `/import-json` | Page (dashboard) | `import_json_backup` | multipart `file` (.json) + `mode` = `add`\|`replace` | `{message, imported, skipped, settings_imported}` without an admin JWT the file's `app_settings` are ignored; with one, current `protect_*` values are kept | 400 invalid or any `error` issue from `check_backup`; 413 too large |
| PUT `/guest/{guest_id}?token=` | Page (dashboard) | `edit_guest` | `{name, extra_data}` | updated guest | 400/409/500 |
| DELETE `/guest/{guest_id}?token=` | Page (dashboard) | `delete_guest` | – | `{message}` | 409/500; renumbers remaining ids |
| GET `/static/*` | Public | `StaticFiles` mount | – | everything in `frontend/` | |
| any 404 | – | `custom_404_handler` | – | `404.html` (status 404) | also replaces JSON 404s from API handlers |

`/docs`, `/redoc`, `/openapi.json` are not disabled in code.

**Import check** (`check_backup` in `import_check.py`): each issue is `{id, severity, code, where, title, message, current, options}`; an option is `{label, ops, inputs?, keep?}`, with ops `set` / `remove` / `rename` on JSON paths. `error` blocks `/import-json`; `warning` may be kept. Settings issues are listed first; they are errors only in REPLACE mode by an admin (when the settings are actually imported), otherwise warnings. Guest answers are checked against the file's fields in that case, else the saved fields. In ADD mode records whose token already exists are reported once and not checked further. REPLACE stores the file's settings through `clean_settings`. A setting or field rule added to `clean_settings` or `_register_guest` needs the matching check here.

**Date values in backups:** on export every `date` custom field value in `extra_data` that is stored as ISO `YYYY-MM-DD` is written as `format_date_text(value, field format)`; `app_settings` is exported unchanged. On import (ADD and REPLACE) each non-empty value of a `date` field (fields taken from the imported `app_settings.custom_fields` in REPLACE mode when present, otherwise from the current settings) goes through `parse_date_text`: the field's own format is tried first, then `DD-Month Name-YYYY`, then the other offered formats and ISO, and the result is stored as ISO. A value that is not a valid date is rejected with 400 (`Guest record N: '<key>' must be a date in <format> format.`). Other fields are imported untouched.

**Backup format** (`/export-json`): `{"format":"Entry_Desk_Backup","version":1,"exported_at":ISO,"data":{"guests":[{id,name,token,is_used,created_at,entry_at,extra_data}],"app_settings":{…}}}`.

**Import accepts** that format, also with `"format":"qr-entry-system-backup"` (version must be 1 for either), or `{"guests":[…]}` / `{"data":[…]}` (+ optional `app_settings`), or a bare array. Per record: `name` required (≤120); extra top-level keys are folded into `extra_data`; missing `token` → generated; invalid or duplicate token → 400; `is_used` strings `true/1/yes/used`; used without `entry_at` → `entry_at=created_at`; unused → `entry_at=None`.
- **ADD:** skips tokens already in the DB, ignores file `id`s and continues the current numbering, keeps current settings.
- **REPLACE:** deletes all guests, inserts file records numbered 1..N in the order of their file `id`s (records without an integer `id` last), overwrites settings if present.

**Pydantic models** (`schemas.py`): `LoginRequest{password}`, `LoginResponse{access_token,token_type}`, `RegisterGuestRequest{name(1–120),extra_data}`, `RegisterGuestResponse{message,token,qr_code_url}`, `VerifyQRRequest{token(1–20)}`, `VerifyQRResponse{status,message,cooldown_seconds,guest?}`, `EntryActionResponse{status,message,entry_at}`, `ResetEntryResponse{message,entry_at}`, `GuestResponse{id,name,token,is_used,created_at,entry_at,extra_data}`. Extra request fields are ignored.

---

## 7. Backend function index

| Function / object | File | Purpose | Used by |
|---|---|---|---|
| `sanitize_input(value, field_name)` | main.py | strip; reject empty (400) | `_register_guest`, `verify_qr` |
| `DEFAULT_SETTINGS` | main.py | settings defaults and the set of valid keys | `get_settings`, `clean_settings` |
| `renumber_guests`, `next_guest_id`, `get_guest_checked` | main.py | keep ids 1..N; next free id; load by id and confirm `token` (409 on mismatch) | startup, register, delete, import, manual/reset/edit |
| `get_settings(db)` | main.py | load row id=1 (create if missing), merge known keys over defaults | `public_config`, `read_settings`, `_register_guest`, `edit_guest` |
| `clean_settings(payload)` | main.py | validate/normalise all settings, custom fields, logo forced to the fixed default, hex colour, search-field rules | `update_settings` |
| `security_middleware` | main.py | body-size guard + security headers | every request |
| `custom_404_handler` | main.py | serves `404.html` | all 404s |
| `render_page(filename, db)`, `PUBLIC_CONFIG_KEYS` | main.py | serves one of the five pages with the current public settings built in: inserts, right after `<head>`, a script that writes the `/public-config` object (same keys as `PUBLIC_CONFIG_KEYS`, `<` `>` `&` U+2028/2029 escaped) into `localStorage.entryDeskPublicConfig`, adds the class `app-loading` to `<html>` (removed by `revealApp` in `script.js`, or by a 3 s timer in the same script) and replaces `src="/static/logo.png"` in the HTML with the configured `logo_url` (HTML-escaped). Responds with `Cache-Control: no-store`. Any error (DB, file) falls back to the plain `FileResponse` | `serve_home`, `serve_registration`, `serve_scanner`, `serve_dashboard`, `serve_settings` |
| `register_guest` / `_register_guest` | main.py | rate limit + process-wide `_guest_lock` (shared with manual/reset/edit/delete/import); validate against `custom_fields`; generate unique token; insert | `/register` |
| `verify_qr` | main.py | apply scan gap, then call `_verify_token` | `/verify` |
| `_verify_token` | main.py | atomic check-in by token | `verify_qr` |
| `manual_entry`, `reset_entry` | main.py | set / clear `is_used` and `entry_at` | dashboard |
| `edit_guest` | main.py | merge and validate `extra_data`, update name | dashboard Edit modal |
| `delete_guest` | main.py | delete row | dashboard |
| `export_json_backup`, `import_json_backup` | main.py | backup / restore | dashboard Export / Import |
| `read_import_file`, `run_import_check` | main.py | shared upload checks; call `check_backup` with saved settings and guests | `check_import`, `import_json_backup` |
| `parse_json_text`, `check_backup` | import_check.py | parse with line / column errors; list problems and fixes | main.py |
| `email_error`, `date_*`, `format_date_text`, `parse_date_text` | utils.py | email message and date helpers | main.py, import_check.py |
| `validate_auth_config()` | auth.py | fail fast on missing or weak secrets | main.py startup |
| `verify_admin_password(pw)` | auth.py | constant-time compare (bytes) | `login` |
| `create_access_token()` | auth.py | JWT (8 h) | `login` |
| `require_admin` | auth.py | Bearer dependency; 401 on missing/invalid/expired | all Admin routes, `page_access` |
| `page_access(setting_key)` | main.py | returns `"admin"` for a valid token, `"public"` when that page is unprotected, else 401 | register, scanner, dashboard APIs |
| `client_ip(request)` | auth.py | client IP for limiters (honours `TRUST_PROXY`) | `login`, `register_guest` |
| `AttemptLimiter` (`blocked_for`, `record`, `hit`, `clear`) | auth.py | sliding-window limiter, max 10,000 keys, thread-locked | `login_limiter`, `register_limiter` |
| `ScanCooldown` (`acquire`, `clear`) | auth.py | one scan per login per gap, thread-locked | `scan_cooldown` in `verify_qr` |
| `get_db()` | database.py | request-scoped session dependency | all DB routes |
| `is_valid_token(t)` | utils.py | regex `[A-Za-z0-9_-]{1,20}` | `get_qr`, `verify_qr`, import |
| `generate_token(min=10,max=15)` | utils.py | `secrets`-based `A-Z0-9` token | register, import |
| `generate_qr_image(token)` | utils.py | PNG BytesIO (version 1 fit, ECC-M, box 10, border 4) of the raw token | `get_qr` |

**Validation order in `_register_guest`:** registration open → name → keep only configured keys → per field: checkbox handling (never required; missing/unticked → `False`) → required (other types) → skip if empty → (`date`: ISO date check; `select`: neither; other types: length → pattern) → `email_error` (email fields skip `pattern`) → select membership → number (+ min/max) → unique (case-insensitive, scans all guests) → store as string. `edit_guest` applies the same checks (merging into existing `extra_data`, excluding the edited row from the uniqueness scan).

---

## 8. Frontend function index (`frontend/script.js`)

**Globals:** `customFieldsState` (custom fields currently saved on the server, as shown in Settings), `page` (= `body.dataset.page`), `JWT_STORAGE_KEY="jwt"` (sessionStorage), `appConfig` (public config), `settingsInitialSnapshot` / `settingsIsDirty`, `adminSearchField` / `adminFieldLabels` / `adminFields`, `CAMERA_STATUS_CLASS_MAP`, `THEME_STORAGE_KEY="theme"` (localStorage), `TOAST_ICONS` / `TOAST_TYPES` / `TOAST_MAX_VISIBLE` (4) / `TOAST_PENDING_KEY="pendingToast"` (sessionStorage). localStorage key `entryDeskPublicConfig` caches `/public-config`; `entryDeskNameLocked` (`"true"` / `"false"`) stores the dashboard Name column lock.

| Function | Purpose |
|---|---|
| `getAuthToken`, `clearAuthToken` | sessionStorage JWT access |
| `decodeJwtPayload`, `isTokenExpired` | client-side expiry check (no signature check) |
| `wasPageRefreshed` | detects reload → "Welcome back" modal |
| `authFetch(url, opts)` | adds Bearer; on 401 clears the token, queues an error toast and reloads |
| `setMessage`, `escapeHtml`, `setButtonLoading`, `parseJsonResponse`, `formatDate`, `buildGuestQrUrl` | UI/format helpers (`parseJsonResponse` throws `Error(detail)`) |
| `enhanceDateInput(input, format)` | wraps a `type="date"` input in `.date-input` (native input first, invisible, `showPicker()` on click; read-only `.date-input__display` text box with a calendar icon via `::after`); overrides the instance `value` setter and listens to `input` / `change` / form `reset` so the text box always shows `formatDateValue(input.value, format)`. Used by `renderCustomRegistrationFields`, `openEditEntry` and `initSettingsPage` |
| `formatDateValue(value, format)`, `dateFormatLength(format)`, `DATE_DEFAULT_FORMAT`, `DATE_FORMAT_PRESETS`, `DATE_FORMAT_VALUES`, `DATE_DEFAULT_PLACEHOLDER` | converts a stored ISO date to the field's display format (blank / unknown format → `DD-Month Name-YYYY`; a non-ISO value is returned unchanged); length of a formatted date (10, or 11 for month-name formats) |
| `showToast(type, message, {title,duration})` | shows a toast (`success\|error\|warning\|info`; unknown → `info`) in `#toastRegion`. Per-type colour, icon, title and duration (3.8 / 6.5 / 5.5 / 4.2 s). Text is set with `textContent`. Timer pauses on hover / focus / touch; close button and horizontal swipe dismiss; max 4 visible; an identical type+message already on screen is kept and its timer restarted. `role="alert"` for error/warning, `role="status"` otherwise. Returns the element |
| `getToastRegion`, `dismissToast(toast)` | creates / returns the fixed `#toastRegion` container; animated removal |
| `notify(element, message, type, options)` | `setMessage` plus a toast when `type` is `success`, `error` or `warning` (other types set the inline message only) |
| `queueToast(type, message)`, `flushQueuedToast()` | store one toast in `sessionStorage.pendingToast` before a reload (lock page, expired session); shown on the next `DOMContentLoaded` |
| `showGuestPopup(guest)`, `closeGuestPopup` | scanner guest details modal (name + custom fields, cross close button bottom middle, Esc also closes); opened by `verifyToken` when `/verify` returns `guest` |
| `playToneSequence`, `vibratePattern`, `playScannerFeedback(status)` | scan sound / vibration per VALID / USED / other, honouring `scanner_sound` / `scanner_vibration` |
| `enableSessionLockButtons` | `[data-lock-session]` buttons (the **Lock Pages Now** button in the **Lock the Pages** card on Settings) clear the token, queue an info toast ("Pages locked.") and reload |
| `showSessionContinueModal` | Continue / Log out after a refresh |
| `addPasswordToggle` | Show/Hide on the password field |
| `protectPage(onAuthorized)` | login overlay, token check, POST `/login`, runs page init once authorized |
| `loadPublicConfig` | apply cached config (then `revealApp()`), fetch `/public-config`, cache it, `applyAppConfig`, `revealApp()` |
| `revealApp()` | removes `html.app-loading`, which the server sets on every page it serves so the default markup stays hidden until the settings are applied |
| `setSkeleton(element, isLoading)` | toggles `.is-skeleton` and `aria-busy`; used for the dashboard `.summary`, `.settings-layout`, the ticket `.qr-box` and `#scannerViewport` |
| `nameHeaderCell`, `applyNameColumnLock`, `toggleNameColumnLock` | the Name `<th>` with its Lock / Unlock button (`[data-name-lock]`, used by `renderGuests` and `renderGuestSkeleton`); toggles `table.name-locked`; locked unless `entryDeskNameLocked` is `"false"`; click is delegated on `#guestsTableHead` in `initDashboardPage` |
| `renderGuestSkeleton(fields, rows)` | placeholder table head and `.skeleton-row` rows (default 5) with the same `data-col` cells as `renderGuests`, so the desktop table and phone cards keep their shape |
| `applyBrandColor(color)` | sets `--brand` and `--on-brand` by luminance |
| `applyAppConfig()` | theme, brand colour, fixed app name/logo/titles (`APP_NAME`, `APP_LOGO`); registration heading/meta; closed-registration lock; scanner heading |
| `renderCustomRegistrationFields(fields)` | builds inputs (`name="custom_<Key>"`, `data-custom-key`) before the submit button; a `required` field's label (never a checkbox) is followed directly (no space) by a red `*` (`<span class="required-mark">`, colour `var(--bad)`) |
| `requiredLabel(field)` | escaped label HTML for the dashboard Edit popup; when `field.required` it returns one inline `<span>` holding the label and the red `.required-mark` `*` with no space (`Phone No*`), so the star never wraps onto its own line in the grid-layout `.field` label (the built-in Name label there always has it, built the same way) |
| `customFieldEditorRow(field)` | compact row in Settings: grip handle (`data-drag-handle`) + field label + Edit + Remove (`data-edit-field`, `data-remove-field`, `data-field-key`) |
| `renderCustomFieldList` | renders `customFieldsState` into `#customFieldsEditor` and updates the count |
| `openCustomFieldModal(key\|null, onSaved)` | Add / Edit popup (label, type, width, options, placeholder, help text, length/value limits, pattern, required / unique / search); validates, asks `showConfirmDialog`, then saves via `stageCustomFields`. When the type is Checkbox, Placeholder, Help text, Minimum / Maximum length, Custom validation pattern and *More options* are hidden (`data-checkbox-hidden`), the *Text when value is true / false* boxes are shown (`data-checkbox-only`) and the length limits are derived from them (`syncCheckboxLengths`). When the type is Phone the Minimum length, Maximum length, Custom validation pattern and *Quick Select Patterns* controls are hidden (`data-phone-hidden`) and preset from `PHONE_FIELD_RULES` (10 / 10 / `[0-9]+`), and `readForm` always saves those values for `tel`; switching back to another type restores 0 / 250 / empty. When the type is Email, the pattern input and presets are hidden and `pattern` is saved empty; email boxes get plain-language messages from `emailError` (mirrors `email_error` in `utils.py`). When the type is Date the Minimum length, Maximum length and Help text controls are hidden (`data-date-hidden`; hiding is decided in one loop in `syncType` together with `data-phone-hidden`), the length values are set to `dateFormatLength(format)` (`syncDateLengths`, re-run when a format chip or Clear is used), an empty Placeholder is filled with `Enter Date`, the pattern input is relabelled *Date format* and made read-only, and the chip group becomes *Quick Select Date Formats* (`DATE_FORMAT_PRESETS`, rebuilt by `buildPresetButtons` on every type change); `readForm` accepts only a listed format as `pattern` (empty becomes `DD-Month Name-YYYY`) and saves an empty help text; entering Date presets the pattern to `DD-Month Name-YYYY` unless it already is a listed format, the Clear button resets a Date field to `DD-Month Name-YYYY`, and leaving Date clears the pattern and restores length 0 / 250. When the type is Dropdown the Help text, Minimum length, Maximum length, Custom validation pattern and *Quick Select Patterns* controls are hidden (`data-select-hidden`); `readForm` saves the shortest / longest option length with an empty help text and pattern, and leaving Dropdown restores 0 / 250 / empty. Selecting Dropdown also empties the Placeholder input and its hint text; a placeholder typed afterwards is saved, and a saved one is kept when editing. For types that show the pattern input, under it it renders *Quick Select Patterns* (`PATTERN_PRESETS`, `.pattern-chip` buttons with `aria-pressed`) plus a Clear button: a click copies the preset regex into the pattern input; typing in the input keeps working and the button highlight (`syncPresetState`) shows only while the input equals a preset exactly. Clear empties the input. A saved pattern is loaded into the input when editing and highlights its preset if it matches; `readForm` still reads the input, so presets are saved through the unchanged `pattern` property |
| `removeCustomField(key, onDone, onError)` | confirm dialog, then removes one field via `stageCustomFields`. For the only unique field the dialog offers *OK Delete* (search falls back to Name) or *Make Other Field Unique* (closes the popup, nothing is removed) |
| `moveCustomField(key, newIndex)` | moves one field inside `customFieldsState` through `stageCustomFields` (staged only); returns false when nothing moves | `initCustomFieldReorder` |
| `initCustomFieldReorder(editor, announce)` | drag-to-reorder for the rows in `#customFieldsEditor`. Pointer events: a drag starts only from the grip handle (`[data-drag-handle]`), at once; touching elsewhere on a row scrolls the page as usual. While dragging, the row follows the pointer with `transform`, the other rows slide aside (`.is-shifting`), the page auto-scrolls near the viewport edges, and `touchmove` is blocked (non-passive listener). The dragged row is never moved in the DOM during the drag. On release it settles into its slot, then `moveCustomField` commits the order once and `announce` shows an info toast. Escape or a cancelled pointer restores the list. Arrow Up / Down on a focused handle moves the field one place. Called once from `initSettingsPage` |
| `stageCustomFields(mutate)` | applies a change to `customFieldsState` on the page only, re-renders and marks the form dirty; nothing is sent to the server |
| `showImportChoiceDialog(fileName)` | Add / Replace / Cancel buttons for JSON import; resolves `add` / `replace` / empty string |
| `reviewImportFile(file, mode)` (`import-check.js`) | checks the file via `/check-import`; screens for summary, one issue at a time (suggested / custom fix, apply to all of the same code, Undo), JSON syntax editor (≤300 kB) and final review with Download Fixed File; resolves the File to import or `null`. `applyImportOps(data, ops)` applies the fixes; styles are the `.ic-*` block in `style.css` |
| `showConfirmDialog({title,message,confirmLabel,danger,extraLabel})` | reusable Confirm / Cancel dialog; resolves true / false (`"extra"` for the optional third button). Used by the custom-field popup and remove, and by the dashboard Undo, Delete and Import-REPLACE confirmations (no `window.confirm` remains) |
| `buildCustomFieldKey`, `isDuplicateCustomLabel`, `cloneFields` | key generation from a label, duplicate-label check (also blocks "Name"), deep copy |
| `settingsSnapshot` (custom fields come from `customFieldsState`), `markSettingsDirty`, `updateCustomFieldCount`, `updateSettingsPreview`, `populateSettingsForm` | Settings form state, dirty tracking, live preview |
| `initSettingsAccordion` | single-open section accordion; every section starts collapsed |
| `initSettingsPage` | load `/api/settings`; Add / Edit / Remove custom fields through popups (staged only); discard / save (PUT) for all settings; unsaved-change prompts (`showUnsavedDialog`, `settingsFingerprint`) |
| `initRegistrationPage` | submit → POST `/register`; shows ticket QR and download link |
| `setCameraCardStatus`, `setScanStatus` | scanner status UI |
| `initScannerPage` | html5-qrcode start / switch camera; inner `verifyToken` (POST `/verify`; also shows a toast: VALID → success, USED → warning, INVALID / failure → error), `holdScanner` (countdown), `startScanner` (ready → info toast, camera failure → error toast), `waitForScannerLibrary` |
| `guestFieldValue`, `hasFieldEntry`, `renderGuests`, `updateAdminStats`, `setActiveFilterButton` | dashboard table (dynamic columns) and stats |
| `initDashboardPage` | builds the Edit modal (inner `openEditEntry`, `closeEditEntry`, `requestCloseEditEntry`, `hasUnsavedEdits`; `.edit-page` window shown as a normal page by `syncWindows`; backdrop taps are ignored, unsaved edits prompt Save / Discard / Keep editing and trigger `beforeunload`); `loadGuests`, `updateGuestState`; table click handler (WhatsApp share / Edit / Enter / Undo / Delete; while Enter / Undo shows *Updating…* the button is wrapped in a fixed-size `.row-action-slot` and positioned `right:0`, so it grows to the left and Edit / Share / Delete do not move; the wrapper is removed again if the request fails); import (`showImportChoiceDialog`) and export handlers |
| `getSystemTheme`, `applyTheme`, `loadTheme`, `listenForSystemTheme` | theme resolution via `html[data-theme]` |
| `watchPageProtection(settingKey)` | used on register / scanner / dashboard while the page is unprotected: every 10 s and on tab show / focus it fetches `/public-config`, refreshes the `entryDeskPublicConfig` cache and, when that page has become protected and there is no valid JWT, queues an info toast and reloads (the reload shows the login overlay) |
| `DOMContentLoaded` listener | `enableSessionLockButtons()`, `flushQueuedToast()`, `await loadPublicConfig()`, then dispatch by `page` (an unprotected page also starts `watchPageProtection`): settings always uses `protectPage`; registration / scanner / dashboard use it only when their `protect_*` setting is on, otherwise they show content and init directly; home/notfound → nothing more |

---

## 9. Architecture, data flow and feature map

### 9.1 Flows
- **Page bootstrap (all pages except 404):** the server (`render_page`) first refreshes `localStorage.entryDeskPublicConfig` with the current settings through a script it inserts at the top of `<head>`, and marks `<html>` with `app-loading` (`style.css`: `html.app-loading body{visibility:hidden}` plus a pulsing page skeleton drawn by `body::before`) so the static default markup is never painted while `script.js` is still downloading; `loadPublicConfig` calls `revealApp()` right after applying the settings (cache first, then again after the fetch), so even a first visit or a visit after clearing site data first shows the page with the saved theme, colour, name, logo and registration fields (no flash of the built-in defaults). Then an inline `<script>` in `<head>` (duplicated in each page) reads `localStorage.entryDeskPublicConfig`, sets `data-theme` and `--brand`, and on `DOMContentLoaded` writes the cached event name / organization / logo into `.brand-name`, `.ticket-head` and `<title>` to avoid flicker. Tab titles use `<Page> - <Event name>` (Home, Register, Scanner, Dashboard, Settings, Page not found); the prefix is set both in each page's inline script and in `applyAppConfig()`, so keep the two in step. `404.html` has a smaller inline script (theme only). `script.js` then runs `loadTheme()` + `listenForSystemTheme()` immediately and `loadPublicConfig()` + page init on `DOMContentLoaded`.
- **Authentication:** on a locked page `protectPage` → if a valid unexpired `sessionStorage.jwt` exists, show the page (after the "Welcome back" modal if the navigation was a reload); otherwise show the login overlay → `POST /login` → store `access_token` → page init. Staff calls use `authFetch`; a 401 clears the token and reloads. Any failed login response (including 429/500) shows the same "password isn't right" message.
- **Registration:** `register.html` form (`name` + dynamic custom inputs) → `initRegistrationPage` builds `{name, extra_data}` (checkbox → boolean, others → string) → `POST /register` → `{token, qr_code_url}` → ticket shows `<img src="/qr/<token>">`, the token text and a download link → `GET /qr/{token}`. Typing again after issue resets the ticket.
- **Scan:** `protectPage(initScannerPage)` → wait for `Html5Qrcode` (CDN) → camera (`environment`, fallback `user`) → decoded text → `verifyToken` (ignored while a request or countdown is running) → `POST /verify` → `VALID|INVALID|USED` → `playScannerFeedback` + `setScanStatus` → `holdScanner` counts down `cooldown_seconds` (2 s if 0 or the request fails; a 429 waits `Retry-After` silently).
- **Dashboard:** `loadGuests` fetches `GET /guests` (auth) and `GET /public-config` in parallel → `adminFields`, `adminSearchField` → `renderGuests` builds columns: Name + configured fields (columns of type `tel` display a stored 10-digit number as `+91 <number>` through `formatPhoneWithCountryCode`; stored data, search and the Edit form stay the raw digits) + any extra keys found in the data + Status / QR / Registered / Entered / Actions. On screens ≥721 px the Actions column is sticky on the right and, while `table.name-locked`, the Name column is sticky on the left. On screens ≤720 px (no header row, so no lock button) the table becomes one card per guest (`style.css` mobile block): Name with the status badge, then the custom fields two per row, then *Registered* (left) and *Entered* (right-aligned, cell class `when--entered`) on their own row, then a bottom row with the QR on the left and Enter / Undo, Edit, WhatsApp share and Delete right aligned. A field or extra column (never Name) is omitted when no record has an entry for it (`hasFieldEntry`: blank or unticked = empty; all records are checked, not just the filtered ones); the Edit form still lists it, and if the search field has no entries `loadGuests` searches by Name. Actions (each result shows a toast; Undo and Delete first ask `showConfirmDialog`): Enter (`/manual-entry/{id}?token=`), Undo (`/reset-entry/{id}?token=`), Edit (`PUT /guest/{id}?token=`), WhatsApp (`https://wa.me/<phone>?text=…` with an absolute `/qr/<token>` link), Delete (`DELETE /guest/{id}?token=`), Export (`GET /export-json`), Import (`showImportChoiceDialog` Add / Replace / Cancel → `reviewImportFile` → `showConfirmDialog` for REPLACE → `POST /import-json`).
- **Settings:** `initSettingsPage` → `GET /api/settings` → `populateSettingsForm` → edits, including custom field Add / Edit / Remove (each still confirmed, then held by `stageCustomFields`) and drag-to-reorder (`initCustomFieldReorder`, committed on drop through `moveCustomField`, also staged). Nothing is saved or applied (no live theme/colour preview; only the side summary reflects the form) until **Save settings** → `PUT /api/settings` → `clean_settings` → response replaces `appConfig` and the localStorage cache → `applyAppConfig`. With unsaved changes: clicking a link or *Lock now* shows Save / Discard / Stay; returning to the browser tab shows Save / Discard / Keep editing; closing, reloading or Back uses the browser's own `beforeunload` warning (custom popups are not allowed there). Saving changed `protect_*` values shows a toast per page (*<Page> page is now locked / open to everyone*); the server enforces them at once through `page_access`. Other devices pick changes up on their next `/public-config` fetch; an open unprotected page does so through `watchPageProtection`.

- **Skeleton loading:** styles are in the *Skeleton loading* block of `style.css` (tokens `--sk`, `--sk-hi`; `.skeleton*`, `.is-skeleton`; animations stop under `prefers-reduced-motion`).
  - *Page boot:* `html.app-loading` (all server-rendered pages).
  - *Dashboard:* stats and table on the first load and on Refresh; reloads after edit / delete / import keep the current table. Search and filter do not re-render while the skeleton is up. Each `.qr-thumb` has `is-pending` until its image loads or fails.
  - *Settings:* until `/api/settings` answers, the side summary, field count and section controls are placeholders, the section contents are `inert` and Save / Discard are disabled.
  - *Registration:* the QR box, from submit until the QR image loads (or the request fails).
  - *Scanner:* the camera view while the library and camera start or switch.

### 9.2 Coupling rules (change both sides together)
- **Setting key:** `DEFAULT_SETTINGS` + `clean_settings` (+ the `public_config` key tuple if public) in `main.py`; `settingsSnapshot` / `populateSettingsForm` / the `settings.html` control (`name=` equals the key) in the frontend.
- **Custom-field order:** only the list order in `custom_fields`; no per-field order property exists. Every consumer iterates the list as saved.
- **Custom-field property:** `clean_settings`, `_register_guest`, `edit_guest`; `customFieldEditorRow`, `settingsSnapshot`, `renderCustomRegistrationFields`, `openEditEntry`. Checkbox texts (`true_text` / `false_text`) additionally touch `checkboxText`, `renderGuests` and `showGuestPopup`.
- **Guest output field:** `GuestResponse`, `models.Guest`, export/import, `renderGuests`.
- **Token format:** `utils.generate_token`, `utils.is_valid_token`, `VerifyQRRequest.max_length`, `Guest.token` length (20).

### 9.3 Feature → code map
| Feature | Backend | Frontend |
|---|---|---|
| Staff login / session | `auth.py`, `login` | `protectPage`, `authFetch`, `showSessionContinueModal`, `enableSessionLockButtons`, login overlay in scanner/dashboard/settings HTML |
| Page protection | `DEFAULT_SETTINGS`, `PROTECT_KEYS`, `page_access` | `#protectionSection`, `DOMContentLoaded` listener, login overlay in `register.html` |
| Rate limiting | `AttemptLimiter`, `login_limiter`, `register_limiter`, `client_ip` | – |
| Public registration | `register_guest`, `_register_guest`, `RegisterGuestRequest/Response` | `register.html`, `initRegistrationPage`, `renderCustomRegistrationFields` |
| Custom registration fields | `clean_settings` | `settings.html`, `customFieldEditorRow`, `renderCustomFieldList`, `openCustomFieldModal`, `removeCustomField`, `stageCustomFields`, `showConfirmDialog`, `initSettingsPage` |
| Field order (drag to reorder) | `clean_settings` (keeps list order) | `initCustomFieldReorder`, `moveCustomField`, `customFieldEditorRow`; `style.css` `.custom-field-handle`, `.is-dragging`, `.is-shifting` |
| Unique / searchable field | `clean_settings`, `_register_guest`, `edit_guest` | `renderGuests`, `guestFieldValue`, `loadGuests` |
| QR generation / download | `generate_qr_image`, `get_qr` | `initRegistrationPage`, `buildGuestQrUrl` |
| Scanning and verification | `verify_qr` | `scanner.html`, `initScannerPage`, `setScanStatus`, `playScannerFeedback` |
| Manual check-in / undo | `manual_entry`, `reset_entry` | `initDashboardPage` table handler |
| Edit / delete entry | `edit_guest`, `delete_guest` | `openEditEntry`, edit form submit, delete handler |
| Dashboard table, stats, search, filters | `get_guests` | `renderGuests`, `updateAdminStats`, `setActiveFilterButton`, `loadGuests` |
| WhatsApp share | – | share branch in the `initDashboardPage` click handler |
| JSON backup / restore | `export_json_backup`, `import_json_backup` | `initDashboardPage` import/export handlers; buttons in `dashboard.html` |
| Event settings (name, date, location, description; logo is fixed) | `get_settings`, `clean_settings`, `/api/settings`, `/public-config` | `settings.html`, `initSettingsPage`, `applyAppConfig`, `loadPublicConfig` |
| Brand colour | `clean_settings` (hex) | `applyBrandColor`, `style.css` `--brand*`, head bootstrap scripts |
| Theme light / dark / system | `clean_settings` (`theme`) | `applyTheme`, `loadTheme`, `listenForSystemTheme`, `style.css` `html[data-theme="dark"]` |
| Open / close registration | `registration_open`, `_register_guest` (403) | `applyAppConfig` (disables the form) |
| Scanner sound / vibration | `scanner_sound`, `scanner_vibration` settings | `playScannerFeedback` |
| Guest details popup | `scanner_guest_popup` setting (server adds `guest` to the VALID `/verify` response) | `showGuestPopup` |
| Security headers / body limit / CORS | `security_middleware`, CORS block in `main.py` | – |
| Static pages and 404 | page routes, `custom_404_handler`, `/static` mount | `404.html`, `index.html` |
| Schema evolution | `models.py` | – |
| Toast notifications | – | `showToast`, `notify`, `queueToast`, `flushQueuedToast`, `dismissToast`; `style.css` `.toast-region` / `.toast*` block at the end; calls in `protectPage`, `initRegistrationPage`, `initScannerPage`, `initDashboardPage`, `initSettingsPage`, `applyAppConfig`, `authFetch`, online/offline listeners |
| Look and feel / responsive | – | `style.css` (tokens, base, app bar, buttons/fields, pattern preset chips in the field editor, field-list drag handle and drag states, `.date-input` formatted date inputs, toast notifications, skeleton loading, lock screen, registration/ticket, scanner, dashboard, settings, home, not-found, responsive `@media`; mobile bottom tab bar ≤720px) |
| Popup windows (login, confirm, import, custom field, Edit entry, scan result) | `syncWindows` (`script.js`) | final blocks of `style.css`. An open `.auth-overlay` is a normal page: the MutationObserver-driven `syncWindows` hides every other body child, keeps only the topmost window and restores scroll on close. Buttons are sticky below 761px and follow the content from 761px. `#loginOverlay` keeps field, button and links together. `.guest-popup-overlay` stays a fixed overlay. App pages use `interactive-widget=resizes-content`. |
| Navigation bar | – | `<nav class="app-nav">` duplicated in the five non-404 pages (edit all five) |

### 9.4 DOM IDs that `script.js` looks up
- **Created by JS on every page:** `#toastRegion` (fixed container for toasts, `z-index:2000`, above all modals).
- **Lockable pages (register, scanner, dashboard, settings):** `#loginOverlay`, `#authForm`, `#authPassword`, `#authError`, `nav.auth-links` (static links to Home, Register, Scanner, Dashboard, Settings under the password form; the current page has `aria-current="page"`; styled by `.auth-links` in `style.css`), `#mainContent`, `[data-lock-session]`.
- **register.html:** `#registrationForm` (input `name="name"`, placeholder "Enter Your Name"), `#registrationSubmit`, `#registrationMessage`, `#registrationResult` (`data-state` empty/issued), `#qrImage`, `#ticketName`, `#resultToken`, `#downloadQrButton`.
- **scanner.html:** `#cameraPill`, `#switchCameraButton`, `#scannerViewport`, `#scannerHint`, `#scanStatus`, `#scanTitle`, `#scanMessage`, `.scanner-panel`.
- **dashboard.html:** `#importJsonInput`, `#importJsonButton`, `#downloadJsonButton`, `#refreshGuests`, `#statTotal`, `#statUsed`, `#statRemaining`, `#statPercent`, `#statProgress`, `#searchRoll`, `.filter-chip[data-filter]`, `#adminMessage`, `#guestsTableHead`, `#guestsTableBody`. The Edit modal (`#editEntryOverlay` etc.) is created by JS.
- **settings.html:** `#settingsForm` (controls named `event_name, organization_name, event_date, event_location, event_description, theme, brand_color, registration_open, scanner_sound, scanner_vibration, scanner_guest_popup, protect_register, protect_scanner, protect_dashboard`; the last three are checkboxes in `#protectionSection`), `#customFieldsEditor` (list of label + Edit + Remove rows), `#addCustomField`, `#customFieldCount`, `#discardSettingsButton`, `#saveSettingsButton`, `#settingsMessage`, `#settingsDirtyLabel`, `#saveBarTitle`, `#saveBarHint`, `#brandColorValue`, `#summaryEventName`, `#summaryEventMeta`, `#summaryRegistration`, `#summaryFields`, `#summarySound`, `#summaryVibration`, `#summaryGuestPopup`.

---

## 10. Setup, run and deployment

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
# create a PostgreSQL database, then create .env (§5.2)
uvicorn backend.main:app --reload
```
- Run from the project root: imports are `backend.*` and `BASE_DIR` is the parent of `backend/`. Open `http://127.0.0.1:8000/`. `--env-file .env` is optional because `.env` loads automatically.
- Camera access needs `localhost` or HTTPS.
- **Production:** Python runtime, `pip install -r requirements.txt`, PostgreSQL, the env vars from §5.1, and `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`. Health check path: `/health`. The hosting platform is not defined in the repo (the code and README assume a Render-style host with `postgres://` URLs).
- **Single worker recommended:** `_guest_lock` and both rate limiters are per process.
- The database is not backed up by the app; use dashboard Export and/or provider backups.
- **Manual smoke test:** (1) `/health` returns ok; (2) register a guest on `/register` and download the QR; (3) log in on `/scanner`, scan once → "Entry allowed", again → "Already used"; (4) `/dashboard` lists the guest and Undo / Enter / Edit / Delete work; (5) Export, then Import (Add) a small file; (6) save a change in `/settings` and confirm `/register` reflects it.

---

## 11. Troubleshooting

| Symptom | Likely cause / action |
|---|---|
| `DATABASE_URL environment variable is not set.` at startup | Not set in the shell/host **or** the project-root `.env` (empty or misspelled). A variable already set in the environment, even empty, is not overridden by `.env`. |
| `ADMIN_PASSWORD … not set` / `JWT_SECRET_KEY must be set … at least 32 characters` | Set them in `.env` or the host environment (§5). |
| `ValueError` near `REGISTER_RATE_LIMIT` | The value is not an integer (empty falls back to 60). |
| `ValueError` near `SCAN_COOLDOWN_SECONDS` | The value is not a whole number. |
| `ModuleNotFoundError: psycopg2` / DB driver errors | Install `psycopg2-binary`; `database.py` always uses `postgresql+psycopg2`. |
| Login always "isn't right" | Wrong `ADMIN_PASSWORD`; also shown for 429/500. After 10 failures wait up to 5 min (per IP). |
| Constantly returned to login | JWT expired (8 h), `JWT_SECRET_KEY` changed, or sessionStorage cleared; any 401 clears the token. |
| Everyone rate-limited together behind a proxy | The proxy IP is used; set `TRUST_PROXY=1` (single trusted proxy). |
| Import fails with "Request body too large" | Body > ~26 MiB (middleware cap). Files of 25 MiB to ~26 MiB get "JSON files must be smaller than 25 MB." from the handler. A reverse proxy may impose a lower limit. |
| Scanner stuck on "Starting camera" | The `html5-qrcode` CDN is blocked/offline (the poll loop has no timeout), or camera permission is denied, or the page is not HTTPS. |
| "Something went wrong" on a missing record | API 404s are returned as HTML by the custom 404 handler (§13). |
| "no valid phone number to share to" | WhatsApp phone cleanup bug (§13). |
| Times shifted by hours | Naive server-local timestamps are treated as UTC by `formatDate` (§13). |
| CSS/JS changes not appearing | Bump `?v=` in the HTML files (§0 rule 7) and hard-refresh. |
| Dashboard searches by Name | No custom field is marked unique. Mark one as unique in Settings. |
| Registration page shows old fields after saving settings | Public config is cached in `localStorage.entryDeskPublicConfig` and refreshed on each load. |

---

## 11b. Conventions: fixed branding and text style

- **Fixed branding:** `.brand` (logo + name), `.ticket-head img/strong`, `.auth-card > img` and `document.title` always use `APP_NAME` / `APP_LOGO`. `render_page` no longer swaps the logo, and the head bootstrap scripts no longer touch the name or logo. Only `.ticket-head span` (organization) and the registration/scanner headings still follow settings.
- **Text style:** buttons, headings, titles, toast titles, dialog titles, table headers and field labels are Title Case; descriptions, hints, placeholders and messages are sentence case. Keep this when adding text, in `*.html`, `script.js` and `main.py` (no `text-transform` in CSS). Button names mentioned inside descriptions use the button's exact label (for example "Save Settings").

## 12. Known limitations

| ID | Limitation | Where |
|---|---|---|
| L-1 | WhatsApp phone cleanup uses regex `/\\D/g` (a literal backslash + `D`), so non-digits are **not** stripped and only plain digit strings work. It also hard-codes country code `91` for 10-digit numbers. | `initDashboardPage` share branch |
| L-2 | `@app.exception_handler(404)` returns the HTML 404 page for **all** 404s, including API `HTTPException(404)` (`/qr/<bad>`, record not found). | `custom_404_handler` |
| L-3 | ADD mode only warns about repeated unique values (the user may keep them). The import check holds no lock between checking and saving. | `import_check.py`, `import_json_backup` |
| L-4 | `created_at` / `entry_at` are naive server-local times, but `formatDate` appends `Z` (treats them as UTC). Correct only if the server runs in UTC. | `models.py`, `formatDate` |
| L-5 | `_guest_lock`, the rate limiters and the scan gap are in-process; multiple workers/instances lose the guarantees (duplicate unique values possible; limits multiply). | `main.py`, `auth.py` |
| L-6 | `_register_guest` and `edit_guest` load all guests to check uniqueness (O(n) per request); `/guests` has no pagination. | `main.py` |
| L-7 | Nothing writes `localStorage.theme`; `loadTheme()` applies "system" first, then `applyAppConfig` applies the saved theme (possible brief flash). The OS-theme listener re-applies "system" even if light/dark is configured. | `script.js` theme section |
| L-8 | Dashboard buttons read "Import" / "Export" in `dashboard.html` but JS resets them to "Import JSON" / "Export JSON" after first use. | `dashboard.html`, `initDashboardPage` |
| L-9 | Login UI shows the same error for any failure (wrong password, rate limit, server misconfiguration). | `protectPage` |
| L-10 | External dependencies without fallback: unpkg `html5-qrcode` (no SRI; `waitForScannerLibrary` retries forever with no user message) and the Google Fonts `@import`. | `scanner.html`, `script.js`, `style.css` |
| L-11 | Single shared plaintext env password; JWT in `sessionStorage` (readable by any XSS); no server-side logout/revocation; `/guests` and the share button expose raw tokens to staff. | `auth.py`, `script.js` |
| L-12 | `class Config: orm_mode = True` is Pydantic v1 syntax; Pydantic v2 warns and maps it. Pydantic is not pinned. | `GuestResponse` |
| L-13 | Dashboard load-error row uses a fixed `colspan="7"` (the table is dynamic). Closed-registration state disables `input, select, button` but not `textarea`. | `script.js` |
| L-14 | CSP is minimal because pages use inline scripts; a strict script CSP needs refactoring. `/docs` and `/redoc` are public. | `security_middleware` |
| L-15 | `/qr/{token}` is public and does not check DB existence; anyone who knows a token can render its QR. Tokens are random 10–15 chars. | `get_qr` |
| L-16 | The size cap relies on the `Content-Length` header; chunked requests without it are not checked by the middleware. `/import-json` accepts the larger body before `require_admin` runs, and the whole file is held in memory while parsing. | `security_middleware`, `import_json_backup` |
| L-17 | No automated tests, no lockfile, no migration tool, no deployment config. `README.md` is partly out of date compared with this file. | repo |

---

## 13. Unknowns

- Python versions supported; resolved FastAPI / SQLAlchemy / Pydantic versions in use.
- Whether SQLite works (the code has branches; no evidence of use).
- Hosting provider, worker count, domain/HTTPS setup, DB provider and backup policy.
- Visual and responsive correctness of `style.css` (not rendered during analysis).
- Real data volume and expected concurrent users.
