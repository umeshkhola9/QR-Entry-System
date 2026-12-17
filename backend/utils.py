import os
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt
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


# ---------- Encrypted backups: magic + salt + nonce + AES-256-GCM ciphertext ----------
BACKUP_MAGIC = b"EDBK1"
MIN_BACKUP_PASSWORD = 8


def _backup_key(password: str, salt: bytes) -> bytes:
    return Scrypt(salt=salt, length=32, n=2**15, r=8, p=1).derive(password.encode("utf-8"))


def encrypt_backup(data: bytes, password: str) -> bytes:
    salt, nonce = os.urandom(16), os.urandom(12)
    return BACKUP_MAGIC + salt + nonce + AESGCM(_backup_key(password, salt)).encrypt(nonce, data, BACKUP_MAGIC)


def decrypt_backup(blob: bytes, password: str) -> bytes:
    """Raise ValueError for a wrong password or a damaged or altered file."""
    salt, nonce, sealed = blob[5:21], blob[21:33], blob[33:]
    try:
        return AESGCM(_backup_key(password, salt)).decrypt(nonce, sealed, BACKUP_MAGIC)
    except (InvalidTag, ValueError) as exc:
        raise ValueError("Wrong password or damaged backup file.") from exc
