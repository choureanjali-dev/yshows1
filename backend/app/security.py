import os
from datetime import datetime, timedelta
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import jwt, JWTError
from passlib.context import CryptContext
from sqlalchemy.orm import Session
from .database import get_db
from .models import User
SECRET = os.getenv("JWT_SECRET", "dev-only-secret")
pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")
bearer = HTTPBearer(auto_error=False)
def hash_password(p): return pwd.hash(p)
def verify_password(p, h): return pwd.verify(p, h)
def make_token(user_id: int):
    return jwt.encode({"sub": str(user_id), "exp": datetime.utcnow() + timedelta(days=7)}, SECRET, "HS256")
def current_user(cred: HTTPAuthorizationCredentials = Depends(bearer), db: Session = Depends(get_db)) -> User:
    if not cred: raise HTTPException(401, "Sign in to continue")
    try: uid = int(jwt.decode(cred.credentials, SECRET, ["HS256"])["sub"])
    except (JWTError, ValueError): raise HTTPException(401, "Session expired. Sign in again")
    u = db.get(User, uid)
    if not u: raise HTTPException(401, "Account not found")
    return u
def require(*roles):
    def dep(u: User = Depends(current_user)):
        if u.role not in roles: raise HTTPException(403, "You don't have access to this")
        return u
    return dep
