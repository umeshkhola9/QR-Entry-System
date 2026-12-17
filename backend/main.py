import json
import os
import re
import threading
from datetime import datetime
from pathlib import Path
from typing import List, Dict, Any

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.auth import (
    client_ip,
    create_access_token,
    login_limiter,
    register_limiter,
    require_admin,
    scan_cooldown,
    validate_auth_config,
    verify_admin_password,
)
from backend.database import Base, engine, get_db
from backend.models import Guest, AppSettings
from backend.schemas import (
    EntryActionResponse,
    LoginRequest,
    LoginResponse,
    RegisterGuestRequest,
    RegisterGuestResponse,
    ResetEntryResponse,
    GuestResponse,
    VerifyQRRequest,
    VerifyQRResponse,
)
from backend.utils import (
    BACKUP_MAGIC, MIN_BACKUP_PASSWORD, decrypt_backup, encrypt_backup,
    generate_qr_image, generate_token, is_valid_token,
)

validate_auth_config()

BASE_DIR = Path(__file__).resolve().parent.parent

# Serialises every operation that reads or changes guest ids.
_guest_lock = threading.Lock()

# Display formats offered for Date custom fields (stored values are always ISO YYYY-MM-DD).
# "Month Name" is shown as a 3-letter month (e.g. Dec).
DATE_FORMATS = ("YYYY-MM-DD", "DD-MM-YYYY", "DD/MM/YYYY", "YYYY/MM/DD", "DD.MM.YYYY", "YYYY.MM.DD", "DD-Month Name-YYYY", "YYYY-Month Name-DD")
DATE_DEFAULT_PLACEHOLDER = "Enter date"
# Default placeholder per input type (dropdown and checkbox have none). Used when a field has no placeholder.
DEFAULT_PLACEHOLDERS = {
    "text": "Enter your text",
    "textarea": "Enter your text",
    "number": "Enter your number",
    "tel": "Enter your phone number",
    "date": DATE_DEFAULT_PLACEHOLDER,
    "email": "Enter your email",
    "url": "Enter URL",
}
CHECKBOX_DEFAULT_TRUE_TEXT = "Yes"
CHECKBOX_DEFAULT_FALSE_TEXT = "No"
DATE_DEFAULT_FORMAT = "DD-Month Name-YYYY"
MONTH_ABBREVIATIONS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def date_format_length(date_format: str) -> int:
    """Length of a date written in the given format (an unknown format means DD-Month Name-YYYY, length 11)."""
    if date_format not in DATE_FORMATS:
        date_format = DATE_DEFAULT_FORMAT
    return len(date_format.replace("YYYY", "2026").replace("Month Name", "Dec").replace("MM", "12").replace("DD", "31"))


def date_field_format(field: dict) -> str:
    """The display format of a Date custom field (DD-Month Name-YYYY when none is stored)."""
    value = field.get("pattern") if isinstance(field, dict) else None
    return value if value in DATE_FORMATS else DATE_DEFAULT_FORMAT


def date_fields_by_key(config: Any) -> dict:
    """Map each Date custom field key in a settings config to its display format."""
    fields = config.get("custom_fields") if isinstance(config, dict) else None
    result = {}
    if isinstance(fields, list):
        for field in fields:
            if isinstance(field, dict) and field.get("type") == "date" and isinstance(field.get("key"), str):
                result[field["key"]] = date_field_format(field)
    return result


def format_date_text(value: Any, date_format: str) -> Any:
    """Convert a stored ISO date (YYYY-MM-DD) to the display format; other values are returned unchanged."""
    text = str(value).strip() if value is not None else ""
    match = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", text)
    if not match:
        return value
    year, month, day = match.groups()
    try:
        datetime(int(year), int(month), int(day))
    except ValueError:
        return value
    if date_format not in DATE_FORMATS:
        date_format = DATE_DEFAULT_FORMAT
    return date_format.replace("YYYY", year).replace("Month Name", MONTH_ABBREVIATIONS[int(month) - 1]).replace("MM", month).replace("DD", day)


def _parse_date_with_format(text: str, date_format: str):
    pattern = ""
    for part in re.split(r"(YYYY|Month Name|MM|DD)", date_format):
        if part == "YYYY": pattern += r"(?P<y>\d{4})"
        elif part == "MM": pattern += r"(?P<m>\d{2})"
        elif part == "DD": pattern += r"(?P<d>\d{2})"
        elif part == "Month Name": pattern += r"(?P<mon>[A-Za-z]{3,9})"
        else: pattern += re.escape(part)
    match = re.fullmatch(pattern, text)
    if not match:
        return None
    groups = match.groupdict()
    try:
        if "mon" in groups:
            names = [name.lower() for name in MONTH_ABBREVIATIONS]
            if groups["mon"][:3].lower() not in names:
                return None
            month = names.index(groups["mon"][:3].lower()) + 1
        else:
            month = int(groups["m"])
        return datetime(int(groups["y"]), month, int(groups["d"])).strftime("%Y-%m-%d")
    except ValueError:
        return None


def parse_date_text(value: Any, preferred_format: str):
    """Convert imported date text to ISO (YYYY-MM-DD). Accepts the field's own format first, then
    DD-Month Name-YYYY, then every other offered format and plain ISO. Returns None when it is not a date."""
    text = str(value).strip() if value is not None else ""
    if not text:
        return ""
    candidates = [preferred_format, DATE_DEFAULT_FORMAT, *DATE_FORMATS]
    for date_format in dict.fromkeys(candidates):
        if date_format in DATE_FORMATS:
            iso = _parse_date_with_format(text, date_format)
            if iso:
                return iso
    return None


def sanitize_input(value: str, field_name: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_name} cannot be empty.",
        )
    return cleaned


(BASE_DIR / "frontend").mkdir(parents=True, exist_ok=True)
Base.metadata.create_all(bind=engine)


def renumber_guests(db: Session) -> None:
    """Make guest ids exactly 1..N, keeping their current order. Does not commit."""
    ids = db.execute(select(Guest.id).order_by(Guest.id.asc())).scalars().all()
    changes = [(old, new) for new, old in enumerate(ids, start=1) if old != new]
    if not changes:
        return
    # Two passes through unused negative ids, so the primary key never collides.
    base = min(0, ids[0])
    to_temp = [(old, base - new) for old, new in changes]
    to_final = [(base - new, new) for _old, new in changes]
    for current, target in to_temp + to_final:
        db.execute(
            update(Guest).where(Guest.id == current).values(id=target)
            .execution_options(synchronize_session=False)
        )
    db.expire_all()


def next_guest_id(db: Session) -> int:
    return (db.execute(select(func.max(Guest.id))).scalar() or 0) + 1


def get_guest_checked(db: Session, guest_id: int, token: str) -> Guest:
    """Ids shift after a delete or import, so confirm the id still means the same guest."""
    guest = db.get(Guest, guest_id)
    if guest is None or guest.token != token:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The guest list has changed. Tap Refresh and try again.",
        )
    return guest


with Session(engine) as startup_db:
    renumber_guests(startup_db)
    startup_db.commit()

DEFAULT_SETTINGS = {
    "event_name": "Entry Desk",
    "organization_name": "Your Organization",
    "event_date": "",
    "event_location": "",
    "event_description": "Fill in the details to issue a single-use QR pass for the gate.",
    "logo_url": "/static/logo.png",
    "brand_color": "#0b6fb8",
    "theme": "system",
    "registration_open": True,
    "scan_entry_open": True,
    "scanner_sound": True,
    "scanner_vibration": True,
    "scanner_guest_popup": False,
    "protect_register": False,
    "protect_scanner": True,
    "protect_dashboard": True,
    "custom_fields": [],
    "search_field": "",
}

PROTECT_KEYS = ("protect_register", "protect_scanner", "protect_dashboard")
_optional_bearer = HTTPBearer(auto_error=False)


def page_access(setting_key: str):
    """Require the admin JWT only while the page using this API is protected.

    Returns "admin" for a valid token, or "public" when the page is unprotected and there is none.
    """
    def dependency(
        credentials: HTTPAuthorizationCredentials = Depends(_optional_bearer),
        db: Session = Depends(get_db),
    ) -> str:
        try:
            return require_admin(credentials)
        except HTTPException:
            if get_settings(db)[setting_key]:
                raise
            return "public"

    return dependency


def get_settings(db: Session) -> dict:
    row = db.get(AppSettings, 1)
    if row is None:
        row = AppSettings(id=1, config=DEFAULT_SETTINGS.copy())
        db.add(row)
        db.commit()
        db.refresh(row)
    result = DEFAULT_SETTINGS.copy()
    result.update({key: value for key, value in (row.config or {}).items() if key in DEFAULT_SETTINGS})
    return result

def email_error(value: str) -> str:
    """Simple message for a wrong email, or "" if fine. Keep in step with emailError() in script.js."""
    example = "Example: abc@gmail.com"
    if re.search(r"\s", value):
        return f"Remove the spaces from your email. {example}"
    parts = value.split("@")
    if len(parts) == 1:
        return f"Your email needs an “@” sign. {example}"
    if len(parts) > 2:
        return f"Use only one “@” sign. {example}"
    name, domain = parts
    if not name:
        return f"Type your email name before “@”. {example}"
    if not domain:
        return "Type the part after “@”, like gmail.com."
    if "." not in domain:
        return "Add a dot after “@”, like gmail.com."
    if ".." in value or name.startswith(".") or name.endswith(".") or domain.startswith(".") or domain.endswith("."):
        return f"Check the dots in your email. {example}"
    if not re.fullmatch(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+", name) or not re.fullmatch(r"([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}", domain):
        return f"This email doesn't look right. {example}"
    return ""


def clean_settings(payload: dict) -> dict:
    result = DEFAULT_SETTINGS.copy()
    # Only accept known settings keys; ignore anything else in the request body.
    result.update({key: value for key, value in payload.items() if key in DEFAULT_SETTINGS})
    for key in ("event_name", "organization_name", "event_description"):
        result[key] = str(result.get(key, "")).strip()[:500]
    result["event_date"] = str(result.get("event_date") or "").strip()[:40]
    result["event_location"] = str(result.get("event_location") or "").strip()[:200]
    # The app logo is fixed on every page, so any logo value in the request or a backup is ignored.
    result["logo_url"] = DEFAULT_SETTINGS["logo_url"]
    if not result["event_name"]:
        raise HTTPException(status_code=400, detail="Event name is required.")
    color = str(result.get("brand_color", "#0b6fb8"))
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        raise HTTPException(status_code=400, detail="Brand color must be a valid hex color.")
    result["brand_color"] = color
    result["theme"] = result.get("theme") if result.get("theme") in ("system", "light", "dark") else "system"
    result["registration_open"] = bool(result.get("registration_open", True))
    result["scan_entry_open"] = bool(result.get("scan_entry_open", True))
    result["scanner_sound"] = bool(result.get("scanner_sound", True))
    result["scanner_vibration"] = bool(result.get("scanner_vibration", True))
    result["scanner_guest_popup"] = bool(result.get("scanner_guest_popup", False))
    for key in PROTECT_KEYS:
        result[key] = bool(result.get(key, DEFAULT_SETTINGS[key]))
    fields = result.get("custom_fields", [])
    if not isinstance(fields, list) or len(fields) > 30:
        raise HTTPException(status_code=400, detail="Add up to 30 custom fields.")
    safe_fields = []
    seen_keys = set()
    reserved_keys = {"name", "extra_data"}
    allowed_types = ("text", "email", "tel", "number", "select", "textarea", "date", "url", "checkbox")
    for item in fields:
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail="Each custom field must be a valid object.")
        key = str(item.get("key", "")).strip()
        key = key[:1].upper() + key[1:]  # first letter uppercase, rest kept as typed
        label = str(item.get("label", "")).strip()[:80]
        if not re.fullmatch(r"[A-Z][A-Za-z0-9_]{0,39}", key) or key.lower() in reserved_keys or not label:
            raise HTTPException(status_code=400, detail="Each custom field needs a label and a valid, non-reserved key.")
        if key.lower() in seen_keys:
            raise HTTPException(status_code=400, detail=f"Custom field key '{key}' is duplicated.")
        seen_keys.add(key.lower())
        field_type = item.get("type") if item.get("type") in allowed_types else "text"
        raw_options = item.get("options", [])
        if not isinstance(raw_options, list): raw_options = []
        options = list(dict.fromkeys(str(option).strip()[:100] for option in raw_options if str(option).strip()))[:30]
        if field_type == "select" and not options:
            raise HTTPException(status_code=400, detail=f"Add at least one dropdown option for '{label}'.")
        min_length = max(0, min(int(item.get("min_length", 0) or 0), 500))
        max_length = max(1, min(int(item.get("max_length", 250) or 250), 5000))
        if field_type == "tel":
            # Phone fields are always exactly 10 digits (the dashboard shows them with +91).
            min_length, max_length = 10, 10
        elif field_type == "select":
            # Dropdown length limits are the shortest and longest option.
            min_length, max_length = min(map(len, options)), max(map(len, options))
        # Checkbox: one text for "true" (ticked) and one for "false" (unticked). The length
        # limits are decided by the shorter and longer of those two texts.
        true_text = str(item.get("true_text", "")).strip()[:100] or CHECKBOX_DEFAULT_TRUE_TEXT
        false_text = str(item.get("false_text", "")).strip()[:100] or CHECKBOX_DEFAULT_FALSE_TEXT
        if field_type == "checkbox":
            if true_text.casefold() == false_text.casefold():
                raise HTTPException(status_code=400, detail=f"The true and false texts must be different for '{label}'.")
            min_length, max_length = min(len(true_text), len(false_text)), max(len(true_text), len(false_text))
        else:
            true_text = false_text = ""
        if min_length > max_length: raise HTTPException(status_code=400, detail=f"Minimum length cannot exceed maximum length for '{label}'.")
        minimum = item.get("min")
        maximum = item.get("max")
        try:
            minimum = float(minimum) if minimum not in (None, "") else None
            maximum = float(maximum) if maximum not in (None, "") else None
        except (ValueError, TypeError):
            raise HTTPException(status_code=400, detail=f"Minimum and maximum must be numbers for '{label}'.")
        if minimum is not None and maximum is not None and minimum > maximum:
            raise HTTPException(status_code=400, detail=f"Minimum cannot exceed maximum for '{label}'.")
        pattern = str(item.get("pattern", ""))[:200]
        if field_type == "tel":
            pattern = "[0-9]+"
        elif field_type == "select":
            pattern = ""  # the option list is the only rule
        elif field_type == "email":
            pattern = ""  # the built-in email check is the only rule
        elif field_type == "checkbox":
            pattern = ""  # a checkbox has no pattern
        if field_type == "date":
            # For dates the "pattern" holds a display format, not a regular expression, and the
            # length limits always equal that format's length. No help text; default placeholder.
            if pattern not in DATE_FORMATS:
                pattern = DATE_DEFAULT_FORMAT
            min_length = max_length = date_format_length(pattern)
        elif pattern:
            try:
                re.compile(pattern)
            except Exception:
                raise HTTPException(status_code=400, detail=f"Invalid validation pattern for '{label}'.")
        safe_fields.append({"key":key,"label":label,"type":field_type,"required":False if field_type == "checkbox" else bool(item.get("required",False)),"unique":bool(item.get("unique",False)),"search":bool(item.get("search",False)),"placeholder":"" if field_type == "checkbox" else (str(item.get("placeholder", ""))[:160].strip() or DEFAULT_PLACEHOLDERS.get(field_type, "")),"help_text":"" if field_type in ("date", "select", "checkbox") else str(item.get("help_text", ""))[:250],"true_text":true_text,"false_text":false_text,"options":options,"min_length":min_length,"max_length":max_length,"min":minimum,"max":maximum,"pattern":pattern,"width":item.get("width") if item.get("width") in ("full","half","third") else "full"})
    result["custom_fields"] = safe_fields
    # Name is the only built-in registration field. All other fields are user-defined.
    unique_fields = [f for f in safe_fields if f.get("unique")]
    selected_search = [f for f in unique_fields if f.get("search")]
    if len(selected_search) > 1:
        raise HTTPException(status_code=400, detail="Choose only one unique field for guest search.")
    # With no unique field the dashboard searches by the built-in Name.
    result["search_field"] = (selected_search or unique_fields)[0]["key"] if unique_fields else "name"
    for field in safe_fields:
        field["search"] = field["key"] == result["search_field"]
    return result

app = FastAPI(
    title="Entry Desk",
    description="FastAPI application for QR-based guest registration and entry verification.",
    version="1.0.0",
)

# The frontend is served by this app (same origin), so cross-origin access is off
# unless explicitly enabled with a comma-separated CORS_ALLOWED_ORIGINS list.
_cors_origins = [o.strip() for o in os.getenv("CORS_ALLOWED_ORIGINS", "").split(",") if o.strip() and o.strip() != "*"]
if _cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

MAX_BODY_BYTES = 1_000_000  # default cap for every POST/PUT/PATCH request body
IMPORT_JSON_PATH = "/import-json"
MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024  # JSON import file limit (enforced in import_json_backup)
# Multipart envelope (boundaries, headers, the "mode" field) adds a little on top of the file.
MAX_IMPORT_BODY_BYTES = MAX_IMPORT_FILE_BYTES + MAX_BODY_BYTES


@app.middleware("http")
async def security_middleware(request: Request, call_next):
    if request.method in ("POST", "PUT", "PATCH"):
        # Only the JSON import route gets the larger cap; all other routes keep 1 MB.
        limit = MAX_IMPORT_BODY_BYTES if request.url.path == IMPORT_JSON_PATH else MAX_BODY_BYTES
        length = request.headers.get("content-length", "")
        if length.isdigit() and int(length) > limit:
            return JSONResponse({"detail": "Request body too large."}, status_code=413)
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'")
    return response


app.mount("/static", StaticFiles(directory=str(BASE_DIR / "frontend")), name="static")


# Custom 404 Exception Handler
@app.exception_handler(404)
async def custom_404_handler(request: Request, exc):
    return FileResponse(BASE_DIR / "frontend" / "404.html", status_code=404, headers={"Cache-Control": "no-store, max-age=0"})


PUBLIC_CONFIG_KEYS = ("event_name", "organization_name", "event_date", "event_location", "event_description", "logo_url", "brand_color", "theme", "registration_open", "scan_entry_open", "scanner_sound", "scanner_vibration", "scanner_guest_popup", "protect_register", "protect_scanner", "protect_dashboard", "custom_fields", "search_field")
NO_STORE_HEADERS = {"Cache-Control": "no-store, max-age=0"}


def render_page(filename: str, db: Session):
    """Serve a frontend page with the current public settings built into it.

    The settings are written into ``localStorage.entryDeskPublicConfig`` by a tiny script placed
    first in <head>, before the page's own bootstrap script and script.js read that cache, and the
    app logo and name stay fixed. A first visit (or one after the browser's site
    data was cleared) therefore paints with the saved theme, colour and fields instead of
    flashing the built-in defaults. If anything fails, the plain file is served.
    """
    path = BASE_DIR / "frontend" / filename
    try:
        settings = get_settings(db)
        config = {key: settings[key] for key in PUBLIC_CONFIG_KEYS}
        text = path.read_text(encoding="utf-8")
        # JSON is valid JavaScript; escape the characters that could end the <script> block early.
        literal = (
            json.dumps(config, ensure_ascii=False)
            .replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
            .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
        )
        # `app-loading` hides the body until script.js has applied the settings (revealApp); the timer
        # removes it after 3 s in any case, so a failed script can never leave the page blank.
        snippet = (
            "<script>try{localStorage.setItem(\"entryDeskPublicConfig\",JSON.stringify(" + literal + "));}"
            "catch(e){/* storage unavailable: script.js still loads /public-config */}"
            "document.documentElement.classList.add(\"app-loading\");"
            "setTimeout(function(){document.documentElement.classList.remove(\"app-loading\");},3000);</script>"
        )
        if "<head>" not in text:
            return FileResponse(path, headers=NO_STORE_HEADERS)
        text = text.replace("<head>", "<head>\n    " + snippet, 1)
        return HTMLResponse(text, headers=NO_STORE_HEADERS)
    except Exception:
        return FileResponse(path, headers=NO_STORE_HEADERS)


@app.get("/", include_in_schema=False)
def serve_home(db: Session = Depends(get_db)):
    return render_page("index.html", db)


@app.get("/register", include_in_schema=False)
def serve_registration(db: Session = Depends(get_db)):
    return render_page("register.html", db)


@app.get("/scanner", include_in_schema=False)
def serve_scanner(db: Session = Depends(get_db)):
    return render_page("scanner.html", db)


@app.get("/dashboard", include_in_schema=False)
def serve_dashboard(db: Session = Depends(get_db)):
    return render_page("dashboard.html", db)


@app.get("/settings", include_in_schema=False)
def serve_settings(db: Session = Depends(get_db)):
    return render_page("settings.html", db)


@app.get("/health")
@app.head("/health")
def health_check():
    return {"status": "ok"}


@app.get("/public-config")
def public_config(db: Session = Depends(get_db)) -> dict:
    settings = get_settings(db)
    return {key: settings[key] for key in PUBLIC_CONFIG_KEYS}

@app.get("/api/settings")
def read_settings(db: Session = Depends(get_db), _admin: str = Depends(require_admin)) -> dict:
    return get_settings(db)

@app.put("/api/settings")
def update_settings(payload: Dict[str, Any], db: Session = Depends(get_db), _admin: str = Depends(require_admin)) -> dict:
    config = clean_settings(payload)
    row = db.get(AppSettings, 1)
    if row is None:
        row = AppSettings(id=1, config=config)
        db.add(row)
    else:
        row.config = config
    db.commit()
    return config

@app.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, request: Request) -> LoginResponse:
    key = client_ip(request)
    retry_after = login_limiter.blocked_for(key)
    if retry_after:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed attempts. Try again later.",
            headers={"Retry-After": str(retry_after)},
        )
    if not verify_admin_password(payload.password):
        login_limiter.record(key)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect password.",
        )
    login_limiter.clear(key)
    return LoginResponse(access_token=create_access_token())


@app.get("/qr/{token}")
def get_qr(token: str) -> StreamingResponse:
    if not is_valid_token(token):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")
    qr_buffer = generate_qr_image(token)
    return StreamingResponse(qr_buffer, media_type="image/png", headers={"Cache-Control": "private, no-store"})


@app.post("/register", response_model=RegisterGuestResponse, status_code=status.HTTP_201_CREATED)
def register_guest(payload: RegisterGuestRequest, request: Request, db: Session = Depends(get_db),
    _access: str = Depends(page_access("protect_register")),
) -> RegisterGuestResponse:
    retry_after = register_limiter.hit(client_ip(request))
    if retry_after:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many registrations from this address. Please wait a moment and try again.",
            headers={"Retry-After": str(retry_after)},
        )
    # Serialise the duplicate check and insert so concurrent requests cannot both
    # claim the same unique value.
    with _guest_lock:
        return _register_guest(payload, db)


def _register_guest(payload: RegisterGuestRequest, db: Session) -> RegisterGuestResponse:
    settings = get_settings(db)
    if not settings.get("registration_open", True):
        raise HTTPException(status_code=403, detail="Registration is currently closed.")
    name = sanitize_input(payload.name, "Name")
    # Name is the only built-in field; every other value is stored in extra_data.
    extra_data = dict(payload.extra_data or {})
    definitions = settings.get("custom_fields", [])
    allowed_keys = {field["key"] for field in definitions}
    extra_data = {key: value for key, value in extra_data.items() if key in allowed_keys}
    existing_guests = db.execute(select(Guest)).scalars().all()
    for field in definitions:
        key, label = field["key"], field.get("label", field["key"])
        value = extra_data.get(key, False if field.get("type") == "checkbox" else "")
        text_value = str(value).strip() if value is not None else ""
        if field.get("type") == "checkbox":
            # A checkbox is never required: unticked / missing is stored as False, ticked as True.
            if field.get("unique") and value is True and any((guest.extra_data or {}).get(key) is True for guest in existing_guests):
                raise HTTPException(status_code=400, detail=f'{label} must be unique; this value is already registered.')
            extra_data[key] = value is True
            continue
        if field.get("required") and not text_value:
            raise HTTPException(status_code=400, detail=f'{label} is required.')
        if not text_value:
            if key in extra_data:
                extra_data[key] = ""
            continue
        if field.get("type") == "tel" and not re.fullmatch(r"[0-9]{10}", text_value):
            raise HTTPException(status_code=400, detail=f'{label} must be exactly 10 digits.')
        if field.get("type") == "date":
            try: datetime.strptime(text_value, "%Y-%m-%d")
            except ValueError: raise HTTPException(status_code=400, detail=f'Enter a valid date for {label}.')
        elif field.get("type") != "select":  # dropdowns are checked against their options
            if len(text_value) < int(field.get("min_length", 0) or 0) or len(text_value) > int(field.get("max_length", 5000) or 5000):
                raise HTTPException(status_code=400, detail=f'{label} must be between {field.get("min_length",0)} and {field.get("max_length",5000)} characters.')
            if field.get("type") != "email" and field.get("pattern") and not re.fullmatch(field["pattern"], text_value):
                raise HTTPException(status_code=400, detail=f'{label} has an invalid format.')
        if field.get("type") == "email" and email_error(text_value):
            raise HTTPException(status_code=400, detail=email_error(text_value))
        if field.get("type") == "select" and text_value not in field.get("options", []):
            raise HTTPException(status_code=400, detail=f'Invalid value for {label}.')
        if field.get("type") == "number":
            try: number_value = float(text_value)
            except ValueError: raise HTTPException(status_code=400, detail=f'{label} must be a number.')
            if field.get("min") is not None and number_value < field["min"]: raise HTTPException(status_code=400, detail=f'{label} must be at least {field["min"]}.')
            if field.get("max") is not None and number_value > field["max"]: raise HTTPException(status_code=400, detail=f'{label} must be at most {field["max"]}.')
        if field.get("unique"):
            if any(str((guest.extra_data or {}).get(key, getattr(guest, key, ""))).strip().casefold() == text_value.casefold() for guest in existing_guests):
                raise HTTPException(status_code=400, detail=f'{label} must be unique; this value is already registered.')
        # Store a plain string, never a nested object or list supplied by the client.
        extra_data[key] = text_value

    token = generate_token()
    while db.execute(select(Guest).where(Guest.token == token)).scalar_one_or_none():
        token = generate_token()

    try:
        renumber_guests(db)
        guest = Guest(id=next_guest_id(db), name=name, token=token, extra_data=extra_data)
        db.add(guest)
        db.flush()
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to register because the generated token already exists. Please try again.",
        )
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to register the guest.",
        ) from exc

    return RegisterGuestResponse(
        message="Guest registered successfully.",
        token=token,
        qr_code_url=f"/qr/{token}",
    )


@app.post("/verify", response_model=VerifyQRResponse)
def verify_qr(
    payload: VerifyQRRequest,
    request: Request,
    db: Session = Depends(get_db),
    _access: str = Depends(page_access("protect_scanner")),
) -> VerifyQRResponse:
    # Scan Entry is switched Off in Settings: nothing is checked and no pass is marked as used.
    if not get_settings(db).get("scan_entry_open", True):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Scanning is not allowed right now.")
    # One gap per login, so other gate devices are not blocked.
    # Devices without a login are told apart by address and browser.
    scanner_key = request.headers.get("authorization") or f"{client_ip(request)}|{request.headers.get('user-agent', '')}"
    wait = scan_cooldown.acquire(scanner_key)
    if wait:
        # Refused before touching the database: the pass is not marked as used.
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Please wait {wait}s before the next scan.",
            headers={"Retry-After": str(wait)},
        )

    try:
        result = _verify_token(payload, db)
    except Exception:
        scan_cooldown.clear(scanner_key)  # a failed check can be retried at once
        raise
    result.cooldown_seconds = scan_cooldown.seconds
    return result


def _verify_token(payload: VerifyQRRequest, db: Session) -> VerifyQRResponse:
    token = sanitize_input(payload.token, "Token")
    if not is_valid_token(token):
        return VerifyQRResponse(status="INVALID", message="Invalid QR code.")

    try:
        result = db.execute(
            update(Guest)
            .where(Guest.token == token, Guest.is_used.is_(False))
            .values(is_used=True, entry_at=datetime.now())
        )

        if result.rowcount == 1:
            db.commit()
            response = VerifyQRResponse(status="VALID", message="Entry allowed.")
            # Guest details are only sent when the "guest details popup" setting is ON.
            if get_settings(db).get("scanner_guest_popup"):
                guest = db.execute(select(Guest).where(Guest.token == token)).scalar_one_or_none()
                if guest is not None:
                    response.guest = {"name": guest.name, "extra_data": guest.extra_data or {}}
            return response

        guest = db.execute(select(Guest).where(Guest.token == token)).scalar_one_or_none()
        if guest is None:
            return VerifyQRResponse(status="INVALID", message="Invalid QR code.")

        return VerifyQRResponse(status="USED", message="This QR code has already been used.")
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to verify the QR code.",
        ) from exc


@app.post("/manual-entry/{guest_id}", response_model=EntryActionResponse)
def manual_entry(
    guest_id: int,
    token: str,
    db: Session = Depends(get_db),
    _access: str = Depends(page_access("protect_dashboard")),
) -> EntryActionResponse:
    with _guest_lock:
        guest = get_guest_checked(db, guest_id, token)

        if guest.is_used:
            return EntryActionResponse(
                status="USED",
                message="Guest is already marked present.",
                entry_at=guest.entry_at,
            )

        try:
            guest.is_used = True
            guest.entry_at = guest.entry_at or datetime.now()
            db.commit()
            db.refresh(guest)
        except Exception as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to mark the guest present.",
            ) from exc

        return EntryActionResponse(
            status="VALID",
            message="Guest marked present successfully.",
            entry_at=guest.entry_at,
        )


@app.post("/reset-entry/{guest_id}", response_model=ResetEntryResponse)
def reset_entry(
    guest_id: int,
    token: str,
    db: Session = Depends(get_db),
    _access: str = Depends(page_access("protect_dashboard")),
) -> ResetEntryResponse:
    with _guest_lock:
        guest = get_guest_checked(db, guest_id, token)

        try:
            guest.is_used = False
            guest.entry_at = None
            db.commit()
        except Exception as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to reset the guest entry.",
            ) from exc

        return ResetEntryResponse(message="Entry reset successfully.", entry_at=None)


@app.get("/guests", response_model=List[GuestResponse])
def get_guests(
    db: Session = Depends(get_db),
    _access: str = Depends(page_access("protect_dashboard")),
) -> List[GuestResponse]:
    return db.execute(select(Guest).order_by(Guest.created_at.desc())).scalars().all()


@app.post("/export-json")
def export_json_backup(
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    _admin: str = Depends(require_admin),
) -> StreamingResponse:
    """Export all application data as a password-encrypted JSON backup."""
    password = payload.get("password")
    if not isinstance(password, str) or len(password) < MIN_BACKUP_PASSWORD:
        raise HTTPException(status_code=400, detail=f"Use a password of at least {MIN_BACKUP_PASSWORD} characters.")
    guests = db.execute(select(Guest).order_by(Guest.id.asc())).scalars().all()
    settings_row = db.get(AppSettings, 1)
    app_settings = settings_row.config if settings_row else get_settings(db)
    # Date custom fields are written in their display format (DD-Month Name-YYYY by default), not ISO.
    date_formats = date_fields_by_key(app_settings)

    def export_extra(extra: Any) -> dict:
        data = dict(extra or {})
        for key, date_format in date_formats.items():
            if key in data:
                data[key] = format_date_text(data[key], date_format)
        return data

    backup = {
        "format": "Entry_Desk_Backup",
        "version": 1,
        "exported_at": datetime.now().isoformat(),
        "data": {
            "guests": [
                {
                    "id": guest.id,
                    "name": guest.name,
                    "token": guest.token,
                    "is_used": guest.is_used,
                    "created_at": guest.created_at.isoformat() if guest.created_at else None,
                    "entry_at": guest.entry_at.isoformat() if guest.entry_at else None,
                    "extra_data": export_extra(guest.extra_data),
                }
                for guest in guests
            ],
            "app_settings": app_settings,
        },
    }
    content = json.dumps(backup, ensure_ascii=False, indent=2, default=str)
    return StreamingResponse(
        iter([encrypt_backup(content.encode("utf-8"), password)]),
        media_type="application/octet-stream",
        headers={"Content-Disposition": 'attachment; filename="Entry_Desk_Backup.enc"', "Cache-Control": "no-store"},
    )


@app.post("/import-json")
async def import_json_backup(
    file: UploadFile = File(...),
    mode: str = Form(...),
    password: str = Form(""),
    db: Session = Depends(get_db),
    _admin: str = Depends(require_admin),
) -> dict:
    """Import JSON backups while preserving arbitrary dynamic fields."""
    if not file.filename or Path(file.filename).suffix.lower() not in {".enc", ".json"}:
        raise HTTPException(status_code=400, detail="Only .enc or .json backup files are supported.")
    mode = (mode or "").strip().lower()
    if mode not in {"add", "replace"}:
        raise HTTPException(status_code=400, detail="Choose Add or Replace for the import.")
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="The JSON file is empty.")
    if len(raw) > MAX_IMPORT_FILE_BYTES:
        raise HTTPException(status_code=413, detail="JSON files must be smaller than 25 MB.")
    if raw.startswith(BACKUP_MAGIC):
        try:
            raw = decrypt_backup(raw, password)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        backup = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="The file is not valid UTF-8 JSON.") from exc

    # Accept this application's versioned export, a simple {"guests": [...]} file,
    # or a bare array of records.
    settings_config = None
    if isinstance(backup, dict) and backup.get("format") in ("Entry_Desk_Backup", "qr-entry-system-backup"):
        if backup.get("version") != 1:
            raise HTTPException(status_code=400, detail="Unsupported backup version.")
        data = backup.get("data")
        if not isinstance(data, dict):
            raise HTTPException(status_code=400, detail="Backup data must be a JSON object.")
        imported_guests = data.get("guests")
        settings_config = data.get("app_settings")
    elif isinstance(backup, dict):
        imported_guests = backup.get("guests", backup.get("data"))
        if isinstance(backup.get("app_settings"), dict):
            settings_config = backup["app_settings"]
    elif isinstance(backup, list):
        imported_guests = backup
    else:
        imported_guests = None

    if not isinstance(imported_guests, list):
        raise HTTPException(status_code=400, detail="JSON must contain a guests array or be an array of guest records.")
    if settings_config is not None and not isinstance(settings_config, dict):
        raise HTTPException(status_code=400, detail="app_settings must be a JSON object.")

    # Page protection is only ever changed from the Settings page, so an import keeps the current choices.
    if settings_config is not None:
        current = get_settings(db)
        settings_config = {**settings_config, **{key: current[key] for key in PROTECT_KEYS}}

    parsed = []
    seen_tokens = set()
    reserved = {"id", "name", "token", "is_used", "created_at", "entry_at", "extra_data"}
    # Date fields come from the imported settings in REPLACE mode, otherwise from the current ones.
    if mode == "replace" and isinstance(settings_config, dict) and isinstance(settings_config.get("custom_fields"), list):
        date_formats = date_fields_by_key(settings_config)
    else:
        date_formats = date_fields_by_key(get_settings(db))

    def as_text(value: Any, default: str = "") -> str:
        if value is None:
            return default
        if isinstance(value, (dict, list)):
            return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        if isinstance(value, bool):
            return "true" if value else "false"
        return str(value).strip()

    for index, item in enumerate(imported_guests, start=1):
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail=f"Guest record {index} must be an object.")

        # Name is the only required built-in field. Any additional keys are preserved in extra_data.
        name = as_text(item.get("name"))
        if not name:
            raise HTTPException(status_code=400, detail=f"Guest record {index}: name must be a non-empty string.")
        if len(name) > 120:
            raise HTTPException(status_code=400, detail=f"Guest record {index}: name must be 120 characters or fewer.")

        token = as_text(item.get("token"))
        if not token:
            # Allows importing ordinary dynamic-field records that don't have a QR
            # token yet. Existing exported tokens are preserved exactly.
            token = generate_token()
            while token in seen_tokens or db.execute(select(Guest).where(Guest.token == token)).scalar_one_or_none():
                token = generate_token()
        if not is_valid_token(token):
            raise HTTPException(status_code=400, detail=f"Guest record {index}: invalid token.")
        if token in seen_tokens:
            raise HTTPException(status_code=400, detail=f"Guest record {index}: duplicate token in JSON file.")
        seen_tokens.add(token)

        extra = item.get("extra_data", {})
        if extra is None:
            extra = {}
        if not isinstance(extra, dict):
            raise HTTPException(status_code=400, detail=f"Guest record {index}: extra_data must be an object.")
        extra = dict(extra)
        # Also accept dynamic fields stored directly on the record, without losing
        # unknown keys or nested JSON values. Explicit extra_data takes precedence.
        for key, value in item.items():
            if key not in reserved and isinstance(key, str):
                extra.setdefault(key, value)

        # Date fields are imported in DD-Month Name-YYYY (or the field's own format) and stored as ISO.
        for key, date_format in date_formats.items():
            if key in extra and extra[key] not in (None, ""):
                iso = parse_date_text(extra[key], date_format)
                if iso is None:
                    raise HTTPException(status_code=400, detail=f"Guest record {index}: '{key}' must be a date in {date_format} format.")
                extra[key] = iso

        try:
            created_at = datetime.fromisoformat(as_text(item.get("created_at"))) if item.get("created_at") else datetime.now()
            entry_at = datetime.fromisoformat(as_text(item.get("entry_at"))) if item.get("entry_at") else None
        except (TypeError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=f"Guest record {index}: invalid date/time.") from exc
        is_used_value = item.get("is_used", entry_at is not None)
        if isinstance(is_used_value, str):
            is_used = is_used_value.strip().lower() in {"true", "1", "yes", "used"}
        elif isinstance(is_used_value, (int, bool)):
            is_used = bool(is_used_value)
        else:
            raise HTTPException(status_code=400, detail=f"Guest record {index}: is_used must be a boolean.")
        if is_used and entry_at is None:
            entry_at = created_at
        if not is_used:
            entry_at = None

        parsed.append({
            "id": item.get("id"), "name": name, "token": token,
            "is_used": is_used, "created_at": created_at,
            "entry_at": entry_at, "extra_data": extra,
        })

    with _guest_lock:
        try:
            if mode == "replace":
                db.execute(delete(Guest))
                # Keep the file's order, but number the records 1..N.
                ordered = sorted(
                    parsed,
                    key=lambda item: (0, item["id"]) if type(item["id"]) is int else (1, 0),
                )
                for new_id, item in enumerate(ordered, start=1):
                    db.add(Guest(**{**item, "id": new_id}))
                if settings_config is not None:
                    row = db.get(AppSettings, 1)
                    if row is None:
                        db.add(AppSettings(id=1, config=settings_config))
                    else:
                        row.config = settings_config
                db.commit()
                return {"message": "JSON backup restored successfully.", "imported": len(parsed), "skipped": 0, "settings_imported": settings_config is not None}

            existing_tokens = set(db.execute(select(Guest.token)).scalars().all())
            imported = skipped = 0
            renumber_guests(db)
            new_id = next_guest_id(db)
            for item in parsed:
                if item["token"] in existing_tokens:
                    skipped += 1
                    continue
                # Database IDs are local; ADD mode continues the current numbering.
                db.add(Guest(**{**item, "id": new_id}))
                new_id += 1
                existing_tokens.add(item["token"])
                imported += 1
            db.commit()
            return {"message": "JSON data imported successfully. Dynamic fields were preserved; current app settings were kept in Add mode.", "imported": imported, "skipped": skipped, "settings_imported": False}
        except IntegrityError as exc:
            db.rollback()
            raise HTTPException(status_code=400, detail="Import conflicts with existing database records. No changes were saved.") from exc
        except Exception:
            db.rollback()
            raise


@app.put("/guest/{guest_id}")
def edit_guest(
    guest_id: int,
    token: str,
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    _access: str = Depends(page_access("protect_dashboard")),
) -> GuestResponse:
    """Edit an existing dynamic entry without changing its QR or attendance history."""
    with _guest_lock:
        guest = get_guest_checked(db, guest_id, token)

        if "name" not in payload or not isinstance(payload.get("extra_data", {}), dict):
            raise HTTPException(status_code=400, detail="Entry data must include a name and an extra_data object.")
        name = str(payload.get("name", "")).strip()
        if not name:
            raise HTTPException(status_code=400, detail="Name cannot be empty.")
        if len(name) > 120:
            raise HTTPException(status_code=400, detail="Name must be 120 characters or fewer.")

        old_extra = dict(guest.extra_data or {})
        new_extra = dict(payload.get("extra_data") or {})
        # Merge submitted editable values into existing dynamic data so an edit can
        # never accidentally discard fields unknown to the current UI.
        old_extra.update(new_extra)
        new_extra = old_extra

        settings = get_settings(db)
        definitions = settings.get("custom_fields", [])
        existing_guests = db.execute(select(Guest).where(Guest.id != guest_id)).scalars().all()
        for field in definitions:
            key = field.get("key")
            if not key:
                continue
            label = field.get("label", key)
            value = new_extra.get(key, False if field.get("type") == "checkbox" else "")
            text_value = str(value).strip() if value is not None else ""
            if field.get("type") == "checkbox":
                # A checkbox is never required: unticked / missing is stored as False.
                if field.get("unique") and value is True and any((other.extra_data or {}).get(key) is True for other in existing_guests):
                    raise HTTPException(status_code=400, detail=f"{label} must be unique; this value is already in use.")
                new_extra[key] = value is True
                continue
            if field.get("required") and not text_value:
                raise HTTPException(status_code=400, detail=f"{label} is required.")
            if not text_value:
                continue
            if field.get("type") == "tel" and not re.fullmatch(r"[0-9]{10}", text_value):
                raise HTTPException(status_code=400, detail=f"{label} must be exactly 10 digits.")
            if field.get("type") == "date":
                try: datetime.strptime(text_value, "%Y-%m-%d")
                except ValueError: raise HTTPException(status_code=400, detail=f"Enter a valid date for {label}.")
            elif field.get("type") != "select":  # dropdowns are checked against their options
                if len(text_value) < int(field.get("min_length", 0) or 0) or len(text_value) > int(field.get("max_length", 5000) or 5000):
                    raise HTTPException(status_code=400, detail=f"{label} must be between {field.get('min_length', 0)} and {field.get('max_length', 5000)} characters.")
                if field.get("type") != "email" and field.get("pattern") and not re.fullmatch(field["pattern"], text_value):
                    raise HTTPException(status_code=400, detail=f"{label} has an invalid format.")
            if field.get("type") == "email" and email_error(text_value):
                raise HTTPException(status_code=400, detail=email_error(text_value))
            if field.get("type") == "select" and text_value not in field.get("options", []):
                raise HTTPException(status_code=400, detail=f"Invalid value for {label}.")
            if field.get("type") == "number":
                try:
                    number_value = float(text_value)
                except ValueError:
                    raise HTTPException(status_code=400, detail=f"{label} must be a number.")
                if field.get("min") is not None and number_value < field["min"]:
                    raise HTTPException(status_code=400, detail=f"{label} must be at least {field['min']}.")
                if field.get("max") is not None and number_value > field["max"]:
                    raise HTTPException(status_code=400, detail=f"{label} must be at most {field['max']}.")
            if field.get("unique") and any(
                str((other.extra_data or {}).get(key, getattr(other, key, ""))).strip().casefold() == text_value.casefold()
                for other in existing_guests
            ):
                raise HTTPException(status_code=400, detail=f"{label} must be unique; this value is already in use.")

        guest.name = name
        guest.extra_data = new_extra
        try:
            db.commit()
            db.refresh(guest)
        except IntegrityError as exc:
            db.rollback()
            raise HTTPException(status_code=400, detail="This entry conflicts with an existing unique value.") from exc
        except Exception as exc:
            db.rollback()
            raise HTTPException(status_code=500, detail="Failed to update the entry.") from exc
        return guest


@app.delete("/guest/{guest_id}")
def delete_guest(
    guest_id: int,
    token: str,
    db: Session = Depends(get_db),
    _access: str = Depends(page_access("protect_dashboard")),
) -> dict:
    with _guest_lock:
        guest = get_guest_checked(db, guest_id, token)

        try:
            db.delete(guest)
            db.flush()
            renumber_guests(db)
            db.commit()
        except Exception as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to delete the guest record.",
            ) from exc

        return {"message": "Guest deleted successfully."}
