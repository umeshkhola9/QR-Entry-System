"""Check an import file and describe each problem, with ways to fix it.

Nothing here changes data. Every issue carries "options"; each option holds edit
operations on the parsed JSON ("set", "remove", "rename") that the browser applies
before asking for a new check.

severity "error"   - must be fixed before the import is allowed.
severity "warning" - the user may fix it or keep it.
"""
import hashlib
import json
import re
from datetime import datetime
from typing import Any

from backend.utils import (
    DATE_DEFAULT_FORMAT,
    DATE_FORMATS,
    date_field_format,
    date_format_length,
    email_error,
    is_valid_token,
    parse_date_text,
)

MAX_ISSUES = 500
FIELD_TYPES = ("text", "email", "tel", "number", "select", "textarea", "date", "url", "checkbox")
TYPE_NAMES = {"text": "Text", "email": "Email", "tel": "Phone", "number": "Number", "select": "Dropdown",
              "textarea": "Multiple lines", "date": "Date", "url": "Website URL", "checkbox": "Checkbox"}
BOOL_SETTINGS = ("registration_open", "scanner_sound", "scanner_vibration", "scanner_guest_popup")
TRUE_WORDS = {"true", "1", "yes", "used"}
FALSE_WORDS = {"false", "0", "no", "unused", ""}


def parse_json_text(text: str):
    """Return (data, None) or (None, {"message", "line", "column"})."""
    def reject(value):
        raise ValueError(f"{value} is not allowed in JSON.")
    try:
        return json.loads(text, parse_constant=reject), None
    except json.JSONDecodeError as exc:
        return None, {"message": exc.msg, "line": exc.lineno, "column": exc.colno}
    except (ValueError, RecursionError) as exc:
        return None, {"message": str(exc) or "The file is too deeply nested.", "line": 1, "column": 1}


# ---------------------------------------------------------------- small helpers

def _show(value: Any) -> str:
    if value is None:
        return "(empty)"
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    if text == "":
        return "(empty)"
    return text if len(text) <= 120 else text[:117] + "..."


def _set(path, value):
    return {"op": "set", "path": path, "value": value}


def _drop(path):
    return {"op": "remove", "path": path}


def _fix(label, *ops):
    return {"label": label, "ops": list(ops)}


def _ask(label, *inputs):
    return {"label": label, "ops": [], "inputs": list(inputs)}


def _box(label, path, value="", kind="text", choices=None):
    box = {"label": label, "path": path, "kind": kind, "value": "" if value is None else value}
    if choices is not None:
        box["choices"] = choices
    return box


def _whole(value: Any):
    """An integer for 5, "5" or 5.0; otherwise None."""
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
        return int(number) if number == int(number) else None
    except (TypeError, ValueError, OverflowError):
        return None


class _Report:
    def __init__(self):
        self.issues = []

    def add(self, severity, code, where, title, message, options, current=None, ident=""):
        seed = f"{code}|{where}|{ident}|{current!r}"
        self.issues.append({
            "id": hashlib.sha1(seed.encode("utf-8", "replace")).hexdigest()[:16],
            "severity": severity, "code": code, "where": where, "title": title,
            "message": message, "current": None if current is None else _show(current),
            "options": options,
        })

    def error(self, *args, **kwargs):
        self.add("error", *args, **kwargs)

    def warn(self, *args, **kwargs):
        self.add("warning", *args, **kwargs)


# ---------------------------------------------------------------- settings

def _value_lengths(records, key):
    lengths = []
    for record in records:
        if not isinstance(record, dict):
            continue
        extra = record.get("extra_data")
        value = extra.get(key, record.get(key)) if isinstance(extra, dict) else record.get(key)
        if value not in (None, "") and not isinstance(value, (bool, dict, list)):
            lengths.append(len(str(value).strip()))
    return (min(lengths), max(lengths)) if lengths else None


def _check_lengths(report, field, path, where, ftype, label, records, key):
    low_path, high_path = path + ["min_length"], path + ["max_length"]
    auto = None
    if ftype == "tel":
        auto = (10, 10, "Phone numbers are always 10 digits")
    elif ftype == "date":
        size = date_format_length(date_field_format(field))
        auto = (size, size, "The date format decides the length")
    elif ftype == "select":
        options = [str(o).strip() for o in field.get("options") or [] if str(o).strip()] \
            if isinstance(field.get("options"), list) else []
        if options:
            auto = (min(map(len, options)), max(map(len, options)), "The shortest and longest option decide the length")
    elif ftype == "checkbox":
        texts = [str(field.get("true_text") or "Yes").strip(), str(field.get("false_text") or "No").strip()]
        auto = (min(map(len, texts)), max(map(len, texts)), "The two checkbox texts decide the length")

    raw_low, raw_high = field.get("min_length"), field.get("max_length")
    low = 0 if raw_low in (None, "") else _whole(raw_low)
    high = 250 if raw_high in (None, "") else _whole(raw_high)
    if auto:
        if low != auto[0] or high != auto[1]:
            wrong_order = low is None or high is None or low > high
            report.add("error" if wrong_order else "warning", "auto_length", where,
                       "Wrong length limits",
                       f"{auto[2]}, so '{label}' must use minimum {auto[0]} and maximum {auto[1]}."
                       + (" The file has a minimum that is larger than the maximum." if wrong_order and low is not None and high is not None else ""),
                       [_fix(f"Use minimum {auto[0]} and maximum {auto[1]}", _set(low_path, auto[0]), _set(high_path, auto[1]))],
                       current=f"minimum {_show(raw_low)}, maximum {_show(raw_high)}")
        return

    problem = None
    if low is None or high is None:
        problem = "Both lengths must be whole numbers."
    elif not 0 <= low <= 500:
        problem = "The minimum length must be from 0 to 500."
    elif not 1 <= high <= 5000:
        problem = "The maximum length must be from 1 to 5000."
    elif low > high:
        problem = f"The minimum length ({low}) is larger than the maximum length ({high}), so no answer could ever be accepted."
    if not problem:
        return
    options = []
    fits = _value_lengths(records, key)
    if fits and fits[1] <= 5000 and fits[0] <= 500:
        options.append(_fix(f"Match the guest records: minimum {fits[0]}, maximum {max(1, fits[1])}",
                            _set(low_path, fits[0]), _set(high_path, max(1, fits[1]))))
    if low is not None and high is not None and low > high and 0 <= high <= 500 and 1 <= low <= 5000:
        options.append(_fix(f"Swap them: minimum {high}, maximum {low}", _set(low_path, high), _set(high_path, low)))
    options.append(_fix("Remove the limit: minimum 0, maximum 250", _set(low_path, 0), _set(high_path, 250)))
    options.append(_ask("Type my own values",
                        _box("Minimum length", low_path, low, "number"),
                        _box("Maximum length", high_path, high, "number")))
    report.error("length", where, "Length limits are wrong", f"'{label}': {problem}", options,
                 current=f"minimum {_show(raw_low)}, maximum {_show(raw_high)}")


def _check_settings(report, settings, base, records, record_paths):
    """Check app_settings. Returns the field definitions that are safe to check guests against."""
    def at(*keys):
        return base + list(keys)

    if not str(settings.get("event_name", "Entry Desk") or "").strip():
        report.error("event_name", "Settings", "Event name is missing", "Every event needs a name.",
                     [_fix("Use 'Entry Desk'", _set(at("event_name"), "Entry Desk")),
                      _ask("Type the event name", _box("Event name", at("event_name")))])
    color = settings.get("brand_color", "#0b6fb8")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(color)):
        report.error("brand_color", "Settings", "Brand colour is not valid", "Use a colour like #0b6fb8.",
                     [_fix("Use the default colour #0b6fb8", _set(at("brand_color"), "#0b6fb8")),
                      _ask("Pick a colour", _box("Colour", at("brand_color"), "#0b6fb8", "color"))], current=color)
    theme = settings.get("theme", "system")
    if theme not in ("system", "light", "dark"):
        report.warn("theme", "Settings", "Unknown theme", "The theme must be system, light or dark.",
                    [_fix(f"Use {name}", _set(at("theme"), name)) for name in ("system", "light", "dark")], current=theme)
    event_date = str(settings.get("event_date") or "").strip()
    if event_date and parse_date_text(event_date, "YYYY-MM-DD") != event_date:
        iso = parse_date_text(event_date, "DD-MM-YYYY")
        options = [_fix(f"Change it to {iso}", _set(at("event_date"), iso))] if iso else []
        options += [_ask("Pick a date", _box("Event date", at("event_date"), "", "date")),
                    _fix("Leave the event date empty", _set(at("event_date"), ""))]
        report.error("event_date", "Settings", "Event date is not valid", "The event date could not be read.", options, current=event_date)
    for key in BOOL_SETTINGS:
        if key in settings and not isinstance(settings[key], bool):
            name = key.replace("_", " ").capitalize()
            report.error("setting_bool", "Settings", f"{name} must be on or off", f"'{name}' has a value that is not true or false.",
                         [_fix("Turn it on", _set(at(key), True)), _fix("Turn it off", _set(at(key), False))],
                         current=settings[key], ident=key)

    fields = settings.get("custom_fields", [])
    if not isinstance(fields, list):
        report.error("fields_list", "Settings", "Registration fields are damaged", "'custom_fields' must be a list.",
                     [_fix("Remove all custom fields from the file", _set(at("custom_fields"), []))], current=fields)
        return []
    if len(fields) > 30:
        report.error("too_many", "Settings", "Too many registration fields", f"The file has {len(fields)} fields. The limit is 30.",
                     [_fix("Keep the first 30 fields", _set(at("custom_fields"), fields[:30]))])
        return []

    safe, seen, unique_search = [], {}, []
    for index, field in enumerate(fields):
        path = at("custom_fields", index)
        if not isinstance(field, dict):
            report.error("field_object", f"Field {index + 1}", "Damaged field", "This field is not a valid object.",
                         [_fix("Remove this field", _drop(path))], current=field)
            continue
        label = str(field.get("label") or "").strip()
        key = str(field.get("key") or "").strip()
        where = f"Field '{label or key or index + 1}'"
        if not label:
            report.error("label", where, "Field has no label", "Every field needs a label that guests can read.",
                         [_ask("Type a label", _box("Label", path + ["label"], key)), _fix("Remove this field", _drop(path))], ident=index)
            continue
        valid_key = re.fullmatch(r"[A-Z][A-Za-z0-9_]{0,39}", key) and key.lower() not in ("name", "extra_data")
        if not valid_key or key.lower() in seen:
            base_key = re.sub(r"[^A-Za-z0-9_]", "", (label if not valid_key else key).title()) or "Field"
            if not base_key[0].isalpha():
                base_key = "Field" + base_key
            base_key = base_key[0].upper() + base_key[1:36]
            taken = {str(f.get("key", "")).lower() for f in fields if isinstance(f, dict)} | {"name", "extra_data"}
            new_key, number = base_key, 2
            while new_key.lower() in taken:
                new_key, number = f"{base_key}{number}", number + 1
            ops = [_set(path + ["key"], new_key)]
            if not valid_key and key:
                # Move the guests' answers to the new key so nothing is lost.
                for record, record_path in zip(records, record_paths):
                    if not isinstance(record, dict):
                        continue
                    extra = record.get("extra_data")
                    if isinstance(extra, dict) and key in extra:
                        ops.append({"op": "rename", "path": record_path + ["extra_data", key], "to": new_key})
            message = (f"Two fields use the key '{key}'." if valid_key else
                       f"The key '{key}' is not allowed. It must start with a capital letter and use only letters, numbers and _.")
            report.error("key", where, "Field key problem", message,
                         [_fix(f"Change the key to '{new_key}'", *ops), _fix("Remove this field", _drop(path))],
                         current=key, ident=index)
            continue
        seen[key.lower()] = index

        ftype = field.get("type")
        if ftype not in FIELD_TYPES:
            report.error("type", where, "Unknown field type", f"'{label}' has a type this app does not have.",
                         [_fix(f"Make it {TYPE_NAMES[name]}", _set(path + ["type"], name)) for name in FIELD_TYPES] +
                         [_fix("Remove this field", _drop(path))], current=ftype)
            continue

        broken = False
        if ftype == "select":
            options = field.get("options")
            clean = list(dict.fromkeys(str(o).strip() for o in options if str(o).strip())) if isinstance(options, list) else []
            if not clean:
                broken = True
                report.error("no_options", where, "Dropdown has no choices", f"'{label}' needs at least one choice.",
                             [_ask("Type the choices, separated by commas", _box("Choices", path + ["options"], "", "list")),
                              _fix("Change it to a Text field", _set(path + ["type"], "text")),
                              _fix("Remove this field", _drop(path))])
            elif len(clean) != len(options) or len(clean) > 30 or any(len(o) > 100 for o in clean):
                fixed = list(dict.fromkeys(o[:100] for o in clean))[:30]
                report.warn("options", where, "Dropdown choices need tidying",
                            f"'{label}' has empty, repeated, too long or more than 30 choices.",
                            [_fix("Tidy the choices", _set(path + ["options"], fixed))], current=options)
        if ftype == "checkbox":
            true_text = str(field.get("true_text") or "Yes").strip()
            false_text = str(field.get("false_text") or "No").strip()
            if true_text.casefold() == false_text.casefold():
                broken = True
                report.error("checkbox_text", where, "Checkbox texts are the same",
                             f"'{label}' must show different text when ticked and not ticked.",
                             [_fix("Use 'Yes' and 'No'", _set(path + ["true_text"], "Yes"), _set(path + ["false_text"], "No")),
                              _ask("Type both texts", _box("Ticked", path + ["true_text"], true_text),
                                   _box("Not ticked", path + ["false_text"], false_text))], current=true_text)
        for flag in ("required", "unique", "search"):
            if flag in field and not isinstance(field[flag], bool):
                broken = True
                report.error("field_bool", where, f"'{flag}' must be true or false", f"'{label}' has a wrong '{flag}' value.",
                             [_fix("Yes (true)", _set(path + [flag], True)), _fix("No (false)", _set(path + [flag], False))],
                             current=field[flag], ident=flag)
        if ftype == "checkbox" and field.get("required") is True:
            report.warn("checkbox_required", where, "A checkbox cannot be required", f"'{label}' is saved as not required.",
                        [_fix("Set it to not required", _set(path + ["required"], False))])
        if ftype == "date" and field.get("pattern") not in DATE_FORMATS:
            report.warn("date_format", where, "Unknown date format", f"'{label}' needs one of the listed date formats.",
                        [_fix(f"Use {DATE_DEFAULT_FORMAT}", _set(path + ["pattern"], DATE_DEFAULT_FORMAT))] +
                        [_fix(f"Use {name}", _set(path + ["pattern"], name)) for name in DATE_FORMATS if name != DATE_DEFAULT_FORMAT],
                        current=field.get("pattern"))
        elif ftype in ("text", "textarea", "number", "url") and field.get("pattern"):
            try:
                if len(str(field["pattern"])) > 200:
                    raise re.error("too long")
                re.compile(str(field["pattern"]))
            except (re.error, RecursionError, OverflowError):
                broken = True
                report.error("pattern", where, "Validation pattern is broken", f"The pattern for '{label}' cannot be used.",
                             [_fix("Remove the pattern", _set(path + ["pattern"], "")),
                              _ask("Type a new pattern", _box("Pattern", path + ["pattern"], field["pattern"]))],
                             current=field["pattern"])

        _check_lengths(report, field, path, where, ftype, label, records, key)

        limits = {}
        for name in ("min", "max"):
            raw = field.get(name)
            if raw in (None, ""):
                continue
            try:
                limits[name] = float(raw)
            except (TypeError, ValueError):
                broken = True
                report.error("limit_number", where, f"'{name}' is not a number", f"'{label}' has a wrong {name} value.",
                             [_fix("Remove this limit", _set(path + [name], None)),
                              _ask("Type a number", _box(name, path + [name], "", "number"))], current=raw, ident=name)
        if len(limits) == 2 and limits["min"] > limits["max"]:
            broken = True
            report.error("min_max", where, "Smallest value is larger than largest",
                         f"'{label}': the minimum value is larger than the maximum value.",
                         [_fix("Swap them", _set(path + ["min"], field["max"]), _set(path + ["max"], field["min"])),
                          _fix("Remove both limits", _set(path + ["min"], None), _set(path + ["max"], None)),
                          _ask("Type my own values", _box("Minimum", path + ["min"], field["min"], "number"),
                               _box("Maximum", path + ["max"], field["max"], "number"))],
                         current=f"minimum {field['min']}, maximum {field['max']}")
        if field.get("width", "full") not in ("full", "half", "third"):
            report.warn("width", where, "Unknown layout width", "Width must be full, half or third.",
                        [_fix("Use full width", _set(path + ["width"], "full"))], current=field.get("width"))
        if field.get("search") is True:
            if field.get("unique") is not True:
                report.warn("search_unique", where, "Search field is not unique", "Only a unique field can be used for guest search.",
                            [_fix("Make this field unique", _set(path + ["unique"], True)),
                             _fix("Do not use it for search", _set(path + ["search"], False))])
            else:
                unique_search.append((path, label))
        if not broken:
            safe.append(field)

    if len(unique_search) > 1:
        report.error("many_search", "Settings", "More than one search field", "Choose one field for guest search.",
                     [_fix(f"Search by '{label}'", *[_set(p + ["search"], False) for p, _ in unique_search if p != path])
                      for path, label in unique_search])
    return safe


# ---------------------------------------------------------------- guests

def _check_value(report, field, value, path, where, ident):
    """Check one guest answer against its field definition."""
    key, label, ftype = field["key"], field.get("label") or field["key"], field["type"]
    keep = {"label": "Keep it as it is", "ops": [], "keep": True}

    def flag(code, title, message, options, severity="warning"):
        report.add(severity, f"{code}:{key}", where, title, message, options, current=value, ident=ident)

    if ftype == "checkbox":
        if value is not None and not isinstance(value, bool):
            flag("checkbox", f"{label}: not ticked or unticked", f"'{label}' should be true or false.",
                 [_fix("Ticked (true)", _set(path, True)), _fix("Not ticked (false)", _set(path, False))], "error")
        return
    if isinstance(value, (dict, list)):
        flag("nested", f"{label}: wrong kind of value", f"'{label}' should be simple text.",
             [_fix("Clear the value", _set(path, "")), _ask("Type a value", _box(label, path))], "error")
        return
    text = "" if value is None else str(value).strip()
    input_kind, choices = "text", None
    if ftype == "select":
        input_kind, choices = "select", [str(o) for o in field.get("options", [])]
    elif ftype == "date":
        input_kind = "date"
    edit = _ask("Type the correct value" if ftype != "select" else "Choose from the list",
                _box(label, path, "" if ftype in ("select", "date") else text, input_kind, choices))
    clear = _fix("Clear the value", _set(path, ""))

    if not text:
        if field.get("required"):
            flag("required", f"{label} is empty", f"'{label}' is required, but this guest has no value.", [edit, keep])
        return
    if ftype == "date":
        if parse_date_text(text, date_field_format(field)) is None:
            flag("date", f"{label} is not a date", f"Use the format {date_field_format(field)}.", [edit, clear], "error")
        return
    message, options = None, [edit]
    if ftype == "tel":
        if not re.fullmatch(r"[0-9]{10}", text):
            message = f"'{label}' must be exactly 10 digits."
            digits = re.sub(r"\D", "", text)
            if len(digits) == 12 and digits.startswith("91"):
                digits = digits[2:]
            elif len(digits) == 11 and digits.startswith("0"):
                digits = digits[1:]
            if len(digits) == 10:
                options.insert(0, _fix(f"Use {digits}", _set(path, digits)))
    elif ftype == "select":
        if text not in choices:
            message = f"This is not one of the choices for '{label}'."
            match = next((o for o in choices if o.casefold() == text.casefold()), None)
            if match:
                options.insert(0, _fix(f"Use '{match}'", _set(path, match)))
    else:
        low, high = _whole(field.get("min_length")) or 0, _whole(field.get("max_length")) or 5000
        if low > high:
            return  # the field itself is reported first
        if not low <= len(text) <= high:
            message = f"'{label}' must be {low} to {high} characters. This one has {len(text)}."
        elif ftype == "email":
            message = email_error(text) or None
        elif field.get("pattern"):
            try:
                if not re.fullmatch(str(field["pattern"]), text):
                    message = f"'{label}' does not match the required format."
            except re.error:
                return
        if not message and ftype == "url" and not re.match(r"https?://[^\s]+$", text, re.I):
            message = f"'{label}' is not a full web address."
            if "." in text and " " not in text and "://" not in text:
                options.insert(0, _fix(f"Use https://{text}", _set(path, f"https://{text}")))
        if not message and ftype == "number":
            try:
                number = float(text)
                if field.get("min") not in (None, "") and number < float(field["min"]):
                    message = f"'{label}' must be at least {field['min']}."
                elif field.get("max") not in (None, "") and number > float(field["max"]):
                    message = f"'{label}' must be at most {field['max']}."
            except (TypeError, ValueError):
                message = f"'{label}' must be a number."
    if message:
        flag("value", f"{label} is not valid", message, options + [clear, keep])


def _check_guests(report, records, record_paths, fields, existing_tokens, existing_values, mode):
    seen_tokens, seen_ids, seen_values, skipped = {}, set(), {}, 0
    for index, (record, path) in enumerate(zip(records, record_paths)):
        number = index + 1
        remove = _fix("Remove this record", _drop(path))
        keep = {"label": "Keep it as it is", "ops": [], "keep": True}
        if not isinstance(record, dict):
            report.error("record", f"Record {number}", "Damaged record", "This entry is not a guest record.", [remove], current=record)
            continue
        raw_name, raw_token = record.get("name"), record.get("token")
        name = "" if raw_name is None else str(raw_name).strip()
        token = "" if raw_token is None else str(raw_token).strip()
        where = f"Guest {number}" + (f" ({name[:40]})" if name else "")
        ident = token or f"#{index}"
        if token and mode == "add" and token in existing_tokens:
            skipped += 1
            continue

        if not name:
            report.error("name", where, "Name is missing", "Every guest needs a name.",
                         [_ask("Type the name", _box("Name", path + ["name"])), remove], ident=ident)
        elif len(name) > 120:
            report.error("name_long", where, "Name is too long", "A name can have up to 120 characters.",
                         [_fix("Shorten to 120 characters", _set(path + ["name"], name[:120])),
                          _ask("Type the name", _box("Name", path + ["name"], name[:120])), remove], current=name, ident=ident)

        new_qr = _fix("Give this guest a new QR code (the old pass stops working)", _set(path + ["token"], ""))
        if token and not is_valid_token(token):
            report.error("token", where, "QR code token is not valid",
                         "A token is up to 20 letters, numbers, - or _.", [new_qr, remove], current=token, ident=ident)
        elif token and token in seen_tokens:
            report.error("token_dup", where, "Two guests share one QR code",
                         f"Guest {seen_tokens[token]} already uses this token.", [new_qr, remove], current=token, ident=str(index))
        elif token:
            seen_tokens[token] = number

        guest_id = record.get("id")
        if type(guest_id) is int:
            if guest_id in seen_ids:
                report.warn("id_dup", where, "Repeated ID number", "IDs are renumbered during import, so this is safe.",
                            [keep, remove], current=guest_id, ident=ident)
            seen_ids.add(guest_id)

        times = {}
        for key, title in (("created_at", "Registration time"), ("entry_at", "Entry time")):
            raw = record.get(key)
            if raw in (None, ""):
                continue
            try:
                times[key] = datetime.fromisoformat(str(raw).strip()).replace(tzinfo=None)
            except ValueError:
                now = datetime.now().isoformat(timespec="seconds")
                report.error("time", where, f"{title} is not valid", "Use a time like 2026-12-13T08:30:00.",
                             [_fix("Use the current time", _set(path + [key], now)),
                              _fix("Leave it empty", _set(path + [key], None)),
                              _ask("Type the time", _box(title, path + [key], now))], current=raw, ident=f"{ident}{key}")

        used_raw = record.get("is_used", "entry_at" in times)
        used = None
        if isinstance(used_raw, bool):
            used = used_raw
        elif isinstance(used_raw, str) and used_raw.strip().lower() in TRUE_WORDS | FALSE_WORDS:
            used = used_raw.strip().lower() in TRUE_WORDS
        elif used_raw in (0, 1):
            used = bool(used_raw)
        if used is None:
            report.error("is_used", where, "Entry status is not clear", "Has this guest already entered?",
                         [_fix("Yes, entered", _set(path + ["is_used"], True)),
                          _fix("No, not entered", _set(path + ["is_used"], False))], current=used_raw, ident=ident)

        if record.get("created_at") in (None, ""):
            options = []
            if "entry_at" in times:
                options.append(_fix("Use the entry time", _set(path + ["created_at"], record["entry_at"])))
            options.append(_fix("Use the current time", _set(path + ["created_at"], datetime.now().isoformat(timespec="seconds"))))
            report.warn("no_created", where, "Registration time is missing", "When was this guest registered?", options, ident=ident)

        if used is False and "entry_at" in times:
            report.warn("unused_with_time", where, "Not entered, but has an entry time",
                        "The record says the guest has not entered, yet there is an entry time.",
                        [_fix("Mark as entered", _set(path + ["is_used"], True)),
                         _fix("Keep as not entered and remove the time", _set(path + ["entry_at"], None))],
                        current=record.get("entry_at"), ident=ident)
        elif used is True and record.get("entry_at") in (None, ""):
            options = []
            if "created_at" in times:
                options.append(_fix("Use the registration time", _set(path + ["entry_at"], record["created_at"])))
            options.append(_fix("Mark as not entered", _set(path + ["is_used"], False)))
            report.warn("used_no_time", where, "Entered, but no entry time",
                        "The record says the guest entered, but the time is missing.", options, ident=ident)
        elif used is True and "entry_at" in times and "created_at" in times and times["entry_at"] < times["created_at"]:
            report.warn("entry_before", where, "Entry is earlier than registration",
                        f"Registered {record.get('created_at')}, but entered {record.get('entry_at')}.",
                        [_fix("Set entry time to the registration time", _set(path + ["entry_at"], record["created_at"])),
                         _fix("Set registration time to the entry time", _set(path + ["created_at"], record["entry_at"])),
                         keep], current=record.get("entry_at"), ident=ident)

        extra = record.get("extra_data")
        if extra is not None and not isinstance(extra, dict):
            report.error("extra", where, "Guest details are damaged", "'extra_data' must be an object.",
                         [_fix("Clear the guest's extra details", _set(path + ["extra_data"], {})), remove],
                         current=extra, ident=ident)
            continue
        extra = extra or {}

        for field in fields:
            key = field["key"]
            if key in extra:
                value, value_path = extra[key], path + ["extra_data", key]
            elif key in record:
                value, value_path = record[key], path + [key]
            else:
                value, value_path = None, path + ["extra_data", key]
            _check_value(report, field, value, value_path, where, ident)
            if field.get("unique") is True and value not in (None, "") and not isinstance(value, (dict, list)):
                marker = (key, str(value).strip().casefold())
                if marker in seen_values or marker in existing_values:
                    other = f"Guest {seen_values[marker]} in this file" if marker in seen_values else "A guest already in the app"
                    label = field.get("label") or key
                    report.warn(f"duplicate:{key}", where, f"{label} is repeated",
                                f"'{label}' must be unique. {other} has the same value.",
                                [_ask("Type a different value", _box(label, value_path, str(value))), remove, keep],
                                current=value, ident=ident)
                else:
                    seen_values[marker] = number

    if skipped:
        report.warn("exists", "Whole file", "Some guests are already in the app",
                    f"{skipped} record(s) have a QR code that already exists. Add mode skips them.",
                    [{"label": "OK, skip them", "ops": [], "keep": True}])


# ---------------------------------------------------------------- entry point

def check_backup(backup: Any, mode: str, settings_allowed: bool, current_settings: dict, existing: list) -> dict:
    """Return {"issues": [...], "total": n, "records": n, "fatal": message or None}."""
    report = _Report()

    def result(records=0, fatal=None):
        order = sorted(report.issues, key=lambda issue: 0 if issue["where"].startswith(("Field", "Settings", "Whole")) else 1)
        return {"issues": order[:MAX_ISSUES], "total": len(order), "records": records, "fatal": fatal}

    settings, settings_path, records, base = None, None, None, []
    if isinstance(backup, list):
        records = backup
    elif isinstance(backup, dict) and backup.get("format") in ("Entry_Desk_Backup", "qr-entry-system-backup"):
        if backup.get("version") != 1:
            report.error("version", "Whole file", "Unknown backup version", "This app reads version 1 backups.",
                         [_fix("Read it as version 1", _set(["version"], 1))], current=backup.get("version"))
        data = backup.get("data")
        if not isinstance(data, dict):
            return result(fatal="The backup has no 'data' section, so there is nothing to import.")
        records, base = data.get("guests"), ["data", "guests"]
        settings, settings_path = data.get("app_settings"), ["data", "app_settings"]
    elif isinstance(backup, dict):
        key = "guests" if "guests" in backup else "data"
        records, base = backup.get(key), [key]
        settings, settings_path = backup.get("app_settings"), ["app_settings"]
    if not isinstance(records, list):
        return result(fatal="This file has no list of guests, so it is not an Entry Desk backup.")

    if settings is not None and not isinstance(settings, dict):
        report.error("settings_object", "Settings", "Settings are damaged", "'app_settings' must be an object.",
                     [_fix("Remove the settings from the file (guests are still imported)", _drop(settings_path))])
        settings = None

    record_paths = [base + [index] for index in range(len(records))]
    applies = mode == "replace" and settings_allowed and settings is not None
    fields = current_settings.get("custom_fields", [])
    if settings is not None:
        start = len(report.issues)
        file_fields = _check_settings(report, settings, settings_path, records, record_paths)
        if applies and "custom_fields" in settings:
            fields = file_fields
        if not applies:
            # These settings are not imported, so they never block the import.
            for issue in report.issues[start:]:
                issue["severity"] = "warning"
                issue["message"] += " (These file settings are not imported this time.)"
                issue["options"].append({"label": "Ignore, settings are not imported", "ops": [], "keep": True})

    if mode == "replace" and not records:
        report.warn("no_guests", "Whole file", "The file has no guests", "Replace will delete every guest in the app.",
                    [{"label": "I understand, continue", "ops": [], "keep": True}])

    existing_tokens = {token for token, _ in existing}
    existing_values = set()
    if mode == "add":
        unique_keys = [f["key"] for f in fields if f.get("unique") is True]
        existing_values = {(key, str(extra.get(key)).strip().casefold()) for _, extra in existing
                           for key in unique_keys if extra.get(key) not in (None, "")}
    _check_guests(report, records, record_paths, fields, existing_tokens, existing_values, mode)
    return result(len(records))
