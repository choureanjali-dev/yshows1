from datetime import datetime
from pydantic import BaseModel, EmailStr, Field
class Register(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=72)
    as_organizer: bool = False
class Login(BaseModel):
    email: EmailStr
    password: str
class TierIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    price: int = Field(ge=0, le=1000000)
    total: int = Field(ge=1, le=100000)
class EventIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    category: str
    city: str
    venue: str
    starts_at: datetime
    description: str = ""
    poster_url: str = ""
    terms: str = ""
    tiers: list[TierIn] = Field(min_length=1)
class BookIn(BaseModel):
    tier_id: int
    quantity: int = Field(ge=1, le=10)
class VerifyIn(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str
