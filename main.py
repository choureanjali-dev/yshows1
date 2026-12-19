import os, uuid, hmac, hashlib
from datetime import datetime, timedelta
from fastapi import FastAPI, Depends, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select, update, or_
from sqlalchemy.orm import Session, selectinload
from .database import Base, engine, get_db
from .models import User, Event, TicketTier, Booking, Favourite
from .schemas import Register, Login, EventIn, BookIn, VerifyIn
from .security import hash_password, verify_password, make_token, current_user, require

Base.metadata.create_all(engine)  # replace with Alembic migrations before production
app = FastAPI(title="Y$hows API")

@app.on_event("startup")
def promote_admin():  # set ADMIN_EMAIL in env, register that account, restart -> admin
    email = os.getenv("ADMIN_EMAIL", "").lower()
    if not email: return
    from .database import SessionLocal
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.email == email))
        if u and u.role != "admin": u.role = "admin"; db.commit()

@app.get("/api/health")
def health(): return {"ok": True}

app.add_middleware(CORSMiddleware, allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
                   allow_methods=["*"], allow_headers=["*"])
HOLD = int(os.getenv("HOLD_MINUTES", "10"))
KEY_ID, KEY_SECRET = os.getenv("RAZORPAY_KEY_ID", ""), os.getenv("RAZORPAY_KEY_SECRET", "")

def user_out(u): return {"id": u.id, "name": u.name, "email": u.email, "role": u.role}
def tier_out(t): return {"id": t.id, "name": t.name, "price": t.price, "available": t.total - t.sold - t.held}
def event_out(e, full=False):
    d = {"id": e.id, "title": e.title, "category": e.category, "city": e.city, "venue": e.venue,
         "starts_at": e.starts_at.isoformat(), "poster_url": e.poster_url, "status": e.status,
         "from_price": min((t.price for t in e.tiers), default=0),
         "sold_out": all(t.total - t.sold - t.held <= 0 for t in e.tiers)}
    if full: d.update(description=e.description, terms=e.terms, tiers=[tier_out(t) for t in e.tiers])
    return d

@app.post("/api/auth/register")
def register(b: Register, db: Session = Depends(get_db)):
    email = b.email.lower()
    if db.scalar(select(User).where(User.email == email)): raise HTTPException(409, "An account with this email already exists. Sign in instead")
    u = User(name=b.name, email=email, password_hash=hash_password(b.password), role="organizer" if b.as_organizer else "customer")
    db.add(u); db.commit()
    return {"token": make_token(u.id), "user": user_out(u)}

@app.post("/api/auth/login")
def login(b: Login, db: Session = Depends(get_db)):
    u = db.scalar(select(User).where(User.email == b.email.lower()))
    if not u or not verify_password(b.password, u.password_hash): raise HTTPException(401, "Email or password is incorrect")
    return {"token": make_token(u.id), "user": user_out(u)}

@app.get("/api/me")
def me(u: User = Depends(current_user)): return user_out(u)

@app.get("/api/events")
def list_events(q: str = "", city: str = "", category: str = "", free: bool | None = None,
                sort: str = "upcoming", db: Session = Depends(get_db)):
    stmt = select(Event).options(selectinload(Event.tiers)).where(Event.status == "published", Event.starts_at >= datetime.utcnow())
    if q: stmt = stmt.where(or_(Event.title.ilike(f"%{q}%"), Event.venue.ilike(f"%{q}%"), Event.city.ilike(f"%{q}%")))
    if city: stmt = stmt.where(Event.city.ilike(city))
    if category: stmt = stmt.where(Event.category == category)
    stmt = stmt.order_by(Event.id.desc() if sort == "newest" else Event.starts_at)
    items = [event_out(e) for e in db.scalars(stmt)]
    if free is not None: items = [e for e in items if (e["from_price"] == 0) == free]
    if sort == "price_asc": items.sort(key=lambda e: e["from_price"])
    if sort == "price_desc": items.sort(key=lambda e: -e["from_price"])
    return items

@app.get("/api/events/{eid}")
def get_event(eid: int, db: Session = Depends(get_db)):
    e = db.scalar(select(Event).options(selectinload(Event.tiers)).where(Event.id == eid, Event.status == "published"))
    if not e: raise HTTPException(404, "Event not found")
    return event_out(e, True)

# ---- organizer ----
def save_event(e: Event, b: EventIn, status: str):
    e.title, e.category, e.city, e.venue = b.title, b.category, b.city, b.venue
    e.starts_at, e.description, e.poster_url, e.terms, e.status = b.starts_at, b.description, b.poster_url, b.terms, status

@app.post("/api/organizer/events")
def create_event(b: EventIn, publish: bool = False, u: User = Depends(require("organizer", "admin")), db: Session = Depends(get_db)):
    e = Event(organizer_id=u.id); save_event(e, b, "pending" if publish else "draft")
    e.tiers = [TicketTier(name=t.name, price=t.price, total=t.total) for t in b.tiers]
    db.add(e); db.commit()
    return event_out(e, True)

@app.get("/api/organizer/events")
def my_events(u: User = Depends(require("organizer", "admin")), db: Session = Depends(get_db)):
    es = db.scalars(select(Event).options(selectinload(Event.tiers)).where(Event.organizer_id == u.id).order_by(Event.id.desc()))
    return [{**event_out(e), "tickets_sold": sum(t.sold for t in e.tiers), "revenue": sum(t.sold * t.price for t in e.tiers)} for e in es]

@app.post("/api/organizer/events/{eid}/submit")
def submit_event(eid: int, u: User = Depends(require("organizer", "admin")), db: Session = Depends(get_db)):
    e = db.get(Event, eid)
    if not e or e.organizer_id != u.id: raise HTTPException(404, "Event not found")
    if e.status not in ("draft", "rejected"): raise HTTPException(400, "Only drafts can be submitted")
    e.status = "pending"; db.commit(); return {"status": e.status}

# ---- admin ----
@app.get("/api/admin/events")
def admin_events(status: str = "pending", u: User = Depends(require("admin")), db: Session = Depends(get_db)):
    return [event_out(e) for e in db.scalars(select(Event).options(selectinload(Event.tiers)).where(Event.status == status))]

@app.post("/api/admin/events/{eid}/{action}")
def moderate(eid: int, action: str, u: User = Depends(require("admin")), db: Session = Depends(get_db)):
    if action not in ("approve", "reject"): raise HTTPException(400, "Unknown action")
    e = db.get(Event, eid)
    if not e: raise HTTPException(404, "Event not found")
    e.status = "published" if action == "approve" else "rejected"; db.commit(); return {"status": e.status}

# ---- booking + payment ----
def release_expired(db: Session):
    now = datetime.utcnow()
    for b in db.scalars(select(Booking).where(Booking.status == "pending", Booking.hold_expires_at < now)):
        db.execute(update(TicketTier).where(TicketTier.id == b.tier_id).values(held=TicketTier.held - b.quantity))
        b.status = "expired"
    db.commit()

@app.post("/api/bookings")
def create_booking(b: BookIn, u: User = Depends(current_user), db: Session = Depends(get_db)):
    if not (KEY_ID and KEY_SECRET): raise HTTPException(503, "Payments aren't configured yet. Add Razorpay keys to the backend .env")
    release_expired(db)
    t = db.get(TicketTier, b.tier_id)
    if not t or t.event.status != "published": raise HTTPException(404, "Ticket type not found")
    # atomic reservation: only succeeds if enough seats remain
    r = db.execute(update(TicketTier).where(TicketTier.id == t.id, TicketTier.sold + TicketTier.held + b.quantity <= TicketTier.total)
                   .values(held=TicketTier.held + b.quantity))
    if r.rowcount == 0: db.rollback(); raise HTTPException(409, "Not enough tickets left in this category")
    amount = t.price * b.quantity
    bk = Booking(code="YS" + uuid.uuid4().hex[:8].upper(), user_id=u.id, tier_id=t.id, quantity=b.quantity, amount=amount,
                 hold_expires_at=datetime.utcnow() + timedelta(minutes=HOLD))
    if amount > 0:
        import razorpay
        order = razorpay.Client(auth=(KEY_ID, KEY_SECRET)).order.create({"amount": amount * 100, "currency": "INR", "receipt": bk.code})
        bk.razorpay_order_id = order["id"]
    else:  # free event: confirm immediately, no payment involved
        bk.status = "confirmed"
        db.execute(update(TicketTier).where(TicketTier.id == t.id).values(held=TicketTier.held - b.quantity, sold=TicketTier.sold + b.quantity))
    db.add(bk); db.commit()
    return {"booking_code": bk.code, "status": bk.status, "amount": amount, "order_id": bk.razorpay_order_id, "key_id": KEY_ID}

def confirm(db: Session, bk: Booking, payment_id: str):
    if bk.status == "confirmed": return
    if bk.status != "pending": raise HTTPException(409, "This booking has expired. Please book again")
    db.execute(update(TicketTier).where(TicketTier.id == bk.tier_id).values(held=TicketTier.held - bk.quantity, sold=TicketTier.sold + bk.quantity))
    bk.status, bk.razorpay_payment_id = "confirmed", payment_id; db.commit()

@app.post("/api/payments/verify")
def verify(b: VerifyIn, u: User = Depends(current_user), db: Session = Depends(get_db)):
    bk = db.scalar(select(Booking).where(Booking.razorpay_order_id == b.razorpay_order_id, Booking.user_id == u.id))
    if not bk: raise HTTPException(404, "Booking not found")
    expected = hmac.new(KEY_SECRET.encode(), f"{b.razorpay_order_id}|{b.razorpay_payment_id}".encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, b.razorpay_signature): raise HTTPException(400, "Payment could not be verified")
    confirm(db, bk, b.razorpay_payment_id)
    return {"status": bk.status, "booking_code": bk.code}

@app.post("/api/payments/webhook")
async def webhook(req: Request, db: Session = Depends(get_db)):
    secret = os.getenv("RAZORPAY_WEBHOOK_SECRET", "")
    body = await req.body()
    sig = req.headers.get("x-razorpay-signature", "")
    if not secret or not hmac.compare_digest(hmac.new(secret.encode(), body, hashlib.sha256).hexdigest(), sig):
        raise HTTPException(400, "Invalid signature")
    import json
    p = json.loads(body)
    if p.get("event") == "payment.captured":
        ent = p["payload"]["payment"]["entity"]
        bk = db.scalar(select(Booking).where(Booking.razorpay_order_id == ent["order_id"]))
        if bk: confirm(db, bk, ent["id"])
    return {"ok": True}

def qr_data_uri(code: str):
    import qrcode, io, base64
    buf = io.BytesIO(); qrcode.make(code, box_size=6, border=2).save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()

@app.get("/api/favourites")
def favs(u: User = Depends(current_user), db: Session = Depends(get_db)):
    ids = db.scalars(select(Favourite.event_id).where(Favourite.user_id == u.id)).all()
    es = db.scalars(select(Event).options(selectinload(Event.tiers)).where(Event.id.in_(ids), Event.status == "published")) if ids else []
    return [event_out(e) for e in es]

@app.post("/api/favourites/{eid}")
def toggle_fav(eid: int, u: User = Depends(current_user), db: Session = Depends(get_db)):
    f = db.get(Favourite, (u.id, eid))
    if f: db.delete(f); saved = False
    else:
        if not db.get(Event, eid): raise HTTPException(404, "Event not found")
        db.add(Favourite(user_id=u.id, event_id=eid)); saved = True
    db.commit(); return {"saved": saved}

@app.get("/api/admin/stats")
def stats(u: User = Depends(require("admin")), db: Session = Depends(get_db)):
    from sqlalchemy import func
    return {"users": db.scalar(select(func.count(User.id))),
            "organizers": db.scalar(select(func.count(User.id)).where(User.role == "organizer")),
            "events": db.scalar(select(func.count(Event.id))),
            "published": db.scalar(select(func.count(Event.id)).where(Event.status == "published")),
            "bookings": db.scalar(select(func.count(Booking.id)).where(Booking.status == "confirmed")),
            "revenue": db.scalar(select(func.coalesce(func.sum(Booking.amount), 0)).where(Booking.status == "confirmed"))}

@app.get("/api/bookings")
def my_bookings(u: User = Depends(current_user), db: Session = Depends(get_db)):
    out = []
    for b in db.scalars(select(Booking).where(Booking.user_id == u.id).order_by(Booking.id.desc())):
        e = b.tier.event
        out.append({"qr": qr_data_uri(b.code) if b.status == "confirmed" else None, "code": b.code, "status": b.status, "quantity": b.quantity, "amount": b.amount, "tier": b.tier.name,
                    "event": e.title, "venue": e.venue, "starts_at": e.starts_at.isoformat()})
    return out
