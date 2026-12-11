from datetime import datetime
from typing import Literal, Optional, Any, Dict

from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    password: str = Field(..., min_length=1)


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class RegisterGuestRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    extra_data: Dict[str, Any] = Field(default_factory=dict)


class RegisterGuestResponse(BaseModel):
    message: str
    token: str
    qr_code_url: str


class VerifyQRRequest(BaseModel):
    token: str = Field(..., min_length=1, max_length=20)


class VerifyQRResponse(BaseModel):
    status: Literal["VALID", "INVALID", "USED"]
    message: str
    cooldown_seconds: int = 0
    guest: Optional[Dict[str, Any]] = None


class EntryActionResponse(BaseModel):
    status: Literal["VALID", "USED"]
    message: str
    entry_at: Optional[datetime] = None


class ResetEntryResponse(BaseModel):
    message: str
    entry_at: Optional[datetime] = None


class GuestResponse(BaseModel):
    id: int
    name: str
    token: str
    is_used: bool
    created_at: datetime
    entry_at: Optional[datetime] = None
    extra_data: Dict[str, Any] = Field(default_factory=dict)

    class Config:
        orm_mode = True
