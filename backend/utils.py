from typing import Any
from datetime import datetime
import re
import secrets
import string
import io

import qrcode


TOKEN_ALPHABET = string.ascii_uppercase + string.digits
_TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{1,20}")


def is_valid_token(token: str) -> bool:
    return bool(token) and _TOKEN_RE.fullmatch(token) is not None


def generate_token(min_length: int = 10, max_length: int = 15) -> str:
    token_length = secrets.randbelow(max_length - min_length + 1) + min_length
    return "".join(secrets.choice(TOKEN_ALPHABET) for _ in range(token_length))


def generate_qr_image(token: str) -> io.BytesIO:
    qr = qrcode.QRCode(
        version=1,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=10,
        border=4,
    )
    qr.add_data(token)
    qr.make(fit=True)

    image = qr.make_image(fill_color="black", back_color="white")
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    buffer.seek(0)
    return buffer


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
