# 🎟️ Entry Desk

A **FastAPI + PostgreSQL/SQLite** web application for managing guest registration, QR-based entry passes, and live gate verification at any event. It provides a password-protected admin dashboard for tracking attendance in real time, plus a mobile-friendly scanner for volunteers at the gate.

## ✨ Features

- **Guest Registration** — Simple form with a name plus any custom fields you configure; instantly generates a unique single-use QR pass.
- **Secure Token-Based QR Codes** — Each pass is tied to a randomly generated token (not personal data), created with the `qrcode` library.
- **Live Gate Scanner** — Camera-based QR scanner (`html5-qrcode`) with camera switching, sound, and vibration feedback for VALID / USED / INVALID scans, plus an optional guest details popup for valid scans.
- **One-Time Entry Verification** — Each QR code can only be used once; duplicate scans are automatically rejected.
- **Gap Between Scans** — The server refuses another scan from the same login for 3 seconds (configurable with `SCAN_COOLDOWN_SECONDS`) and the scanner shows a countdown.
- **Admin Dashboard** — View live stats (total, used, remaining), search by your chosen unique field (or Name if no field is unique), filter by status, manually mark/reset entries, and delete records.
- **Gap-free Guest IDs** — IDs are always 1, 2, 3 … N and are renumbered automatically after a delete or import. The QR token never changes, so issued passes keep working.
- **JSON Backup & Restore** — Export all guest records and app settings to a JSON backup, then import it in ADD or REPLACE mode.
- **Page Protection** — Home is always open and Settings is always locked. In **Settings → Page Protection**, tick which of Register, Scanner and Dashboard require the staff password (default: Scanner and Dashboard), then click **Save settings**. The ticked pages lock immediately: the server starts asking for the password at once, and a page that is already open (unprotected) locks within about 10 seconds. The choice survives a refresh or a closed window.
- **Lockable Name Column** — On desktop-size screens the dashboard’s Name column stays in place while the table scrolls sideways. The Lock / Unlock button in the Name header turns this on or off, and the browser remembers the choice.
- **Skeleton Loading** — Animated placeholders while a page starts, the dashboard loads or refreshes, settings load, the camera starts and a QR image downloads. Follows the light/dark theme and stays still when reduced motion is turned on.
- **Theme Support** — Light, dark, and system-based themes, adjustable from the Settings page.
- **Toast Notifications** — Colour- and icon-coded success / error / warning / info toasts for every action (scan results, registration, login, settings, dashboard, import/export, offline/online). Responsive: top-right on desktop and tablet, full width under the header on phones, swipe or tap to dismiss.
- **Custom 404 Page** — Styled fallback page for unmatched routes.
- **Health Check Endpoint** — `/health` endpoint for uptime monitoring services.

## 🛠️ Technologies Used

**Backend**
- FastAPI — REST API framework
- SQLAlchemy — ORM for database access
- PostgreSQL (production) / SQLite (local, via `DATABASE_URL`)
- qrcode — QR code image generation
- Uvicorn — ASGI server
- Pydantic — request/response validation

**Frontend**
- HTML5, CSS3 (custom glassmorphism-style UI, no framework)
- Vanilla JavaScript (fetch API, no build step)
- html5-qrcode — in-browser QR scanning

## 📁 Project Structure

```text
QR-ENTRY-SYSTEM/
├── README.md
├── PROJECT_CONTEXT.md
├── requirements.txt
├── .gitignore                # .env, __pycache__, venvs, *.db, *.sqlite3, build artefacts, OS files
├── backend/
│   ├── __init__.py           # docstring + load_dotenv() (runs before any backend submodule is imported)
│   ├── main.py               # app, routes, settings logic, validation, import/export, schema patching
│   ├── auth.py               # admin password check, JWT, bearer dependency, rate limiter, client IP
│   ├── database.py           # engine, SessionLocal, Base, get_db
│   ├── models.py             # Guest, AppSettings
│   ├── schemas.py            # Pydantic request/response models
│   ├── import_check.py       # validation of import files and suggested fixes
│   └── utils.py              # tokens, QR images, date and email helpers
└── frontend/                 # served at /static/* and via explicit page routes
    ├── index.html            # Home (marketing/landing, data-page="home")
    ├── register.html         # Public registration (data-page="registration")
    ├── scanner.html          # Staff QR scanner (data-page="scanner", protected)
    ├── dashboard.html        # Staff dashboard (data-page="dashboard", protected)
    ├── settings.html         # Staff settings (data-page="settings", protected)
    ├── 404.html              # Custom not-found page (data-page="notfound")
    ├── script.js             # main frontend logic (including the toast system)
    ├── import-check.js       # step-by-step import fixing screens (dashboard)
    ├── style.css             # ALL styling (light/dark via html[data-theme]; toast styles at the end)
    └── logo.png              # 500×500 RGBA default logo (/static/logo.png)
```

## 📄 Pages

| Page | Route | Description |
|---|---|---|
| Home | `/` | Landing page (always open) |
| Registration | `/register` | Register a guest and generate their QR pass |
| Scanner | `/scanner` | Scan QR codes at the gate for entry verification |
| Admin Dashboard | `/dashboard` | View, search, filter, import/export, and manage all guests |
| Settings | `/settings` | Event setup and page protection (always locked) |
| 404 | any unmatched route | Custom "page not found" screen |

Home and 404 are always open. Settings always requires the admin password. Register, Scanner and Dashboard require it only while ticked under **Settings → Page protection**, and the same rule applies to their APIs.

> **Warning:** an unprotected Dashboard lets anyone with the link view, edit, delete, export and import guest records.

## 🔌 API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/config` | Returns the admin password used for frontend login |
| `POST` | `/register` | Register a new guest and generate a QR token |
| `GET` | `/qr/{token}` | Returns the QR code image for a given token |
| `POST` | `/verify` | Verify a scanned token and mark entry as used |
| `POST` | `/manual-entry/{guest_id}?token=` | Manually mark a guest as present |
| `POST` | `/reset-entry/{guest_id}?token=` | Reset a guest's entry status |
| `POST` | `/login` | Authenticate with the admin password and receive a JWT |
| `GET` | `/guests` | List all registered guests (admin, JWT required while Dashboard is protected) |
| `PUT` | `/guest/{guest_id}?token=` | Edit a guest record (admin, JWT required while Dashboard is protected) |
| `DELETE` | `/guest/{guest_id}?token=` | Delete a guest record (admin, JWT required while Dashboard is protected) |
| `GET` | `/export-json` | Export all guest records and app settings as a JSON backup (admin, JWT required while Dashboard is protected) |
| `POST` | `/import-json` | Import a validated JSON backup in ADD or REPLACE mode (admin, JWT required while Dashboard is protected) |
| `POST` | `/check-import` | Check a backup and list its problems without saving anything (same access as import) |
| `GET` | `/health` | Health check endpoint used for uptime monitoring |

## 🔔 Toast Notifications

Toasts give instant feedback for every action. Each type has its own colour, icon, title and display time, and follows the light/dark theme.

| Type | Colour / icon | Shown for | Auto-hide |
|---|---|---|---|
| `success` | Green, check | Entry allowed, pass issued, settings saved, signed in, guest deleted, import/export done | 3.8 s |
| `error` | Red, cross | Invalid QR, failed requests, wrong password, camera unavailable, session expired | 6.5 s |
| `warning` | Amber, triangle | Already-used pass, registration closed, offline | 5.5 s |
| `info` | Brand colour, "i" | Scanner ready, pages locked, logged out, import cancelled, check-in undone | 4.2 s |

**Behaviour:** desktop/tablet shows toasts top-right; phones (≤720px) show them full width below the header, safe-area aware. Hover, touch or focus pauses the timer; tap ✕ or swipe sideways to dismiss. A maximum of 4 show at once and identical messages are not duplicated. `prefers-reduced-motion` is respected.

**Using them in new code** (`frontend/script.js`):

```js
showToast("success", "Saved.");                       // type, message
showToast("error", err.message, { title: "Upload failed", duration: 8000 });
notify(messageElement, "Saved.", "success");          // inline message + toast
queueToast("info", "Pages locked.");                   // shown after the next page reload
```

Styles live at the end of `frontend/style.css` (`.toast-region`, `.toast`, `.toast--success|error|warning|info`).

## 📝 Notes

- QR code images are generated on the fly at `/qr/{token}` and are not stored on disk.
- The scanner page loads `html5-qrcode` from a CDN, so internet access is required unless the library is vendored locally.
- The database schema (PostgreSQL or SQLite) is created automatically on first run.
- The `ADMIN_PASSWORD` environment variable controls access to Settings and any protected page. The admin authenticates via `POST /login`, which returns a JWT (8 hour expiry) that must be sent as `Authorization: Bearer <token>` on protected API requests.
- The `JWT_SECRET_KEY` environment variable signs and verifies admin JWTs. Use a long, random value and keep it secret.

## Setup

1. Build Command:
```powershell
pip install -r requirements.txt
```

2. Start Command::

```powershell
uvicorn backend.main:app --host 0.0.0.0 --port $PORT
```
3. Service → Environment → Add Variable:
```powershell
 Key: DATABASE_URL
Value: (paste your postgres URL)
```
```powershell
 Key: ADMIN_PASSWORD
Value: (your_strong_password_here)
```
```powershell
 Key: JWT_SECRET_KEY
Value: (a_long_random_secret_string)
```
Optional (whole seconds between scans, default 3):
```powershell
 Key: SCAN_COOLDOWN_SECONDS
Value: 3
```

## 👉 Prevent Render Free Service From Sleeping

If you are using the free tier of Render, you can use UptimeRobot to ping your app automatically every 5 minutes.

⭐ Create an UptimeRobot Monitor👇👇👇

1. Go to https://uptimerobot.com
2. Create a free account
3. Click **Add New Monitor**
4. Select:

```text
Monitor Type: HTTP(s)
```

5. Enter your Render health URL:

```text
https://your-app-name.onrender.com/health
```

6. Set monitoring interval to:

```text
5 minutes
```

7. Save the monitor

UptimeRobot will now automatically ping your Render app to help keep it awake.

# Working URL of Project:-
https://sochit.dpdns.org/

## Dynamic event settings (Option A)

The Settings page now stores event configuration in the database and applies it to the registration page and QR scanner.

Settings include:
- Event name, organization, date, location and description. The app name (**Entry Desk**) and logo are fixed and cannot be changed from Settings.
- Theme and primary brand color.
- Registration open/closed switch.
- Additional custom registration fields (text, email, phone, number, dropdown, date, or checkbox), including required fields. A checkbox field has two text boxes: the text shown when the box is ticked (true) and when it is not (false). Its minimum and maximum length are set automatically from the shorter and longer of those two texts, and Placeholder, Help text, length limits and Custom validation pattern are hidden for it. The **Required** option is hidden too: a checkbox is never required and is always saved as `false` (unticked) unless the guest ticks it, which saves `true`. Guests that have no stored value for a checkbox are shown with the false text.
- QR scanner sound and vibration feedback toggles.
- Guest details popup toggle: when ON, a valid scan opens a popup with the guest's details and a cross close button at the bottom middle; when OFF the scanner works normally.

### How to use
1. Start the application as usual and sign in with the staff/admin password.
2. Open **Settings**.
3. Change the event information and registration/scanner options.
4. Use **Add custom field** to collect extra participant information. Field keys should start with a lowercase letter and use only lowercase letters, numbers, and underscores (for example, `department`). Dropdown options are comma-separated.
5. To change the order of the fields, drag the dots (grip handle) on the left of a field in **Registration fields** up or down, then release. On a keyboard, focus the grip handle and press the Up / Down arrow keys.
6. Click **Save Settings**. New registrations will use the updated form and settings; the saved field order is used by the registration form, the dashboard Edit form and table columns, and the scanner guest details.

Settings are persisted in the `app_settings` database table. The default event name is **Entry Desk**. The app name and logo shown in the header, entry pass and unlock screens are always **Entry Desk** and `/static/logo.png`, whatever the settings say. Extra registration values are stored as JSON in each guest's `extra_data` field and included in JSON backups. Existing guest fields and records are retained. The backend enforces the registration-open switch and required custom fields; the UI alone is not relied on for these checks.

The settings API is `GET /api/settings` and `PUT /api/settings` (admin-authenticated). `GET /public-config` exposes only the event settings needed by public-facing pages.

### UI/UX improvements in the refined Option A build
- Settings are grouped into clearer sections with a live event summary and branding preview.
- The save area shows unsaved/saved state; navigation prompts before losing unsaved changes.
- Discard Changes reloads the last saved configuration from the server.
- Custom fields have clearer labels, unique-key validation, dropdown-option validation, a field count, and a mobile-friendly layout.
- Theme and brand color preview update while editing; the brand button text adjusts for contrast.
- Save errors remain visible, and settings cannot be saved while a required value is invalid.
- The backend rejects duplicate custom-field keys and dropdown fields without options instead of silently ignoring malformed fields.

After replacing the project files, restart the FastAPI app and hard-refresh the browser (Ctrl+F5 on Windows/Linux) so the updated CSS and JavaScript are loaded. Existing database records and the current event settings are retained.


## Configurable registration fields (Option A update)

The Settings page now supports editing the built-in fields other than **Name** and configuring custom fields. Field options include input type, label, placeholder, help text, layout width, required status, uniqueness, minimum/maximum length, numeric minimum/maximum, and a custom regular-expression pattern. For **Date** fields the length options and help text are hidden (length is set automatically from the date format), the placeholder defaults to "Enter Date", and the pattern box is replaced by a choice of date formats (YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY, YYYY/MM/DD, DD.MM.YYYY, YYYY.MM.DD, DD-Month Name-YYYY such as 31-Dec-2026, and YYYY-Month Name-DD such as 2026-Dec-31). Dates are always stored as YYYY-MM-DD. Every date input (registration form, entry editing, Settings event date) is picked from the calendar and then shows the date in the chosen format (DD-Month Name-YYYY by default, e.g. 31-Dec-2026; the public event date and Settings preview use it too); the dashboard shows it in the same format. For **Dropdown** fields the help text, length and pattern options are hidden; minimum and maximum length are set automatically from the shortest and longest option.

Mark a field **Unique / no duplicates** to reject values already used by another registration. Choose **Use for guest search** on one unique field to make it the dashboard's automatic search key. If no search field is explicitly chosen, the first unique field is used. If no field is unique, the dashboard searches by Name. Removing the only unique field asks you to confirm with **OK Delete**, or choose **Make Other Field Unique** to close the popup and set another field first. The Name field is intentionally fixed.

Nothing on the Settings page (including adding, editing or removing fields, theme and colour) is applied until you click **Save settings**. If you try to leave with unsaved changes you are asked to save or discard them; when closing or reloading the tab, the browser shows its own warning.

Form and confirmation windows (login, confirm, import, custom field, Edit entry) open as normal full-screen pages on every device, so scrolling, zooming and the on-screen keyboard are handled by the browser. On screens narrower than 761px the button bar sticks to the bottom; at 761px and wider (including a phone's desktop view) the buttons sit just below the content. In the password window, the field, **Unlock** button and page links stay together. The scan result popup stays an overlay.

Taps outside a window are ignored. Closing the **Edit entry** or custom field window with unsaved changes asks you to **Save changes**, **Discard** or **Keep editing**; refreshing or leaving the page shows the browser's own warning (support varies on iOS).

The backend validates field values during registration as well as the browser, so bypassing the form does not bypass the configured validation rules. Back up your database before updating the project, then test registration, duplicate handling, and dashboard search with sample records before using it at a live event.

## Dynamic registration fields (updated Option A)

- **Name is the only built-in registration field.** Add all other fields from Settings → Registration fields.
- **Layout width** is picked with **Full**, **Half** or **One-third** radio buttons. It applies on wider screens; phones show every field full width.
- The **Input type** list is ordered: Text, Number, Phone, Dropdown, Date, Email, Website URL, Checkbox.
- Each input type has a default placeholder, filled into the **Placeholder** box when you pick the type (hinted there as "e.g. …"): Text "Enter Your Text", Number "Enter Your Number", Phone "Enter Your Phone No", Date "Enter Date", Email "Enter Your Email", Website URL "Enter URL". Dropdown and Checkbox have none. You can overwrite it with your own text.
- The **Text** input type has two choices: **Single line** for short answers and **Multiple lines** for longer ones such as an address.
- Each configured field can define its label/key, input type, options, required status, unique-value rule, search-field role, placeholder/help text, length/value limits, pattern, and layout width.
- Optionally mark one field as unique and searchable. The dashboard uses that field (otherwise Name) for search and creates table columns from the configured fields automatically. A field that has no entry in any record is hidden from the dashboard table (it still appears when you edit an entry), and if that is the search field, search uses Name.
- Registration values for user-defined fields are stored in `guests.extra_data`.
- Back up the database before updating. Test the new field configuration and duplicate rules against a copy of existing registration data before using it at a live event.
- The Settings categories use a single-open accordion: opening one category closes the others. All categories are closed by default when the page loads.

## JSON Backups

Use **Export JSON** on the admin dashboard to download (as `Entry_Desk_Backup.json`) all guest records, attendance history, custom/dynamic field values, and application settings. Use **Import JSON** to restore a backup, then tap **A – Add**, **R – Replace** or **C – Cancel** (no typing needed). ADD mode preserves current settings and skips existing QR tokens; REPLACE mode replaces entry records and restores settings when they are present in the file. Values of **Date** custom fields are exported and imported in the field's date format (DD-Month Name-YYYY by default, for example `31-Dec-2026`) and are stored internally as YYYY-MM-DD; on import DD-MM-YYYY and the other offered date formats are accepted, and a value that is not a valid date rejects the import with a clear message. Dynamic values are preserved in `extra_data`, including nested JSON values and fields unknown to the current form. Only `name` is required for an imported record, and a missing QR token is generated automatically. The importer accepts this app's versioned backup (`"format": "Entry_Desk_Backup"`, or `"qr-entry-system-backup"` in older files), a `{ "guests": [...] }` JSON object, or a bare JSON array of records. Back up current data before using REPLACE.


### Import check and step-by-step fixing

Every import is checked before anything is saved. A file with no problems imports as before. Otherwise a summary appears with **Fix the Problems** or **Cancel Import**, and you handle one problem at a time:

- **Must fix:** the import is blocked until solved (for example a minimum length larger than the maximum, a missing name, two guests with one QR code, an unreadable date).
- **Please review:** you may fix it or keep it (for example an entry time earlier than registration, or a repeated unique value).

Each problem offers ready-made fixes or your own value, with **Undo Last Fix** and "do the same for all problems like this". A file with a typing mistake (bad JSON) can be corrected on screen. At the end you can **Import** or **Download Fixed File**. Your original file is never modified.

## Render deployment note (PostgreSQL driver fix)

The backend uses the `psycopg2` driver (`psycopg2-binary` in `requirements.txt`). Standard `postgres://` and `postgresql://` URLs, including those from Render, are switched to it automatically. For deployment, commit and push the updated project files to the connected GitHub repository, then use Render **Manual Deploy → Deploy latest commit**. Verify the deploy log checks out the new commit and installs `psycopg2-binary`.

## Fixed branding and text style

- **Fixed branding:** the app name (**Entry Desk**) and the logo (`/static/logo.png`) are the same on every page — header, entry pass, unlock screen, 404 page and browser tab title. They are constants (`APP_NAME` and `APP_LOGO` in `script.js`), and the server ignores any `logo_url` sent by Settings or found in an imported backup.
- **Lock the Pages:** the Settings page has a **Lock the Pages** card with a **Lock Pages Now** button. It signs staff out on this device, so Settings and every page you protected ask for the staff password again.
- **Text style:** buttons, headings, titles and field labels use Title Case. Descriptions, hints, placeholders and messages use sentence case. This is written directly in the HTML, JS and Python files, not applied with CSS.
