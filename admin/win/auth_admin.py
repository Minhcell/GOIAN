# -*- coding: utf-8 -*-
"""
Tài khoản admin — KHÔNG có mật khẩu mặc định.

  Lần đầu       : người dùng tự đặt tên đăng nhập và mật khẩu admin (một lần).
  Đổi mật khẩu  : phải nhập đúng mật khẩu cũ.
  Quên mật khẩu : dán MÃ MỞ KHÓA đã nhập khi chạy exe lần đầu, rồi đặt mật
                  khẩu mới. Mã đó chỉ người quản lý có nên người ngoài không
                  đặt lại được.

Mật khẩu lưu dạng băm PBKDF2-HMAC-SHA256 (200.000 vòng, muối ngẫu nhiên),
không lưu mật khẩu gốc ở bất cứ đâu.
"""
import hashlib
import hmac
import json
import os
import re
import secrets
import time

ITERS = 200000
MIN_LEN = 6


def _path(data_dir):
    return os.path.join(data_dir, "auth.json")


def _load(data_dir):
    try:
        with open(_path(data_dir), "r", encoding="utf-8") as f:
            d = json.load(f)
            return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _save(data_dir, d):
    os.makedirs(data_dir, exist_ok=True)
    tmp = _path(data_dir) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
    os.replace(tmp, _path(data_dir))


def _hash(password, salt_hex, iters=ITERS):
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"),
                               bytes.fromhex(salt_hex), iters, dklen=32).hex()


def _check_new(user, password, again):
    if not (user or "").strip():
        return "Chưa nhập tên đăng nhập."
    if len(password or "") < MIN_LEN:
        return "Mật khẩu phải từ %d ký tự trở lên." % MIN_LEN
    if password != again:
        return "Hai ô mật khẩu không giống nhau."
    if password.strip().lower() == (user or "").strip().lower():
        return "Mật khẩu không được trùng tên đăng nhập."
    return None


# ──────────────────────────────────────────────────────────
def needs_setup(data_dir):
    """Chưa có tài khoản admin nào → phải đặt lần đầu."""
    d = _load(data_dir)
    return not (d.get("user") and d.get("hash") and d.get("salt"))


def admin_name(data_dir):
    return _load(data_dir).get("user", "")


def create_admin(data_dir, user, password, again):
    """Đặt tài khoản admin lần đầu. Đã có rồi thì từ chối."""
    if not needs_setup(data_dir):
        return False, "Đã có tài khoản admin. Dùng chức năng đổi mật khẩu."
    err = _check_new(user, password, again)
    if err:
        return False, err
    salt = secrets.token_bytes(16).hex()
    _save(data_dir, {
        "user": user.strip(),
        "salt": salt,
        "hash": _hash(password, salt),
        "iters": ITERS,
        "created": int(time.time()),
    })
    return True, ""


def check_login(data_dir, user, password):
    d = _load(data_dir)
    if not d.get("hash"):
        return False
    if (user or "").strip().lower() != d.get("user", "").lower():
        return False
    got = _hash(password or "", d["salt"], int(d.get("iters", ITERS)))
    return hmac.compare_digest(got, d["hash"])


def change_password(data_dir, old, new, again):
    """Đổi mật khẩu — bắt buộc đúng mật khẩu cũ."""
    d = _load(data_dir)
    if not d.get("hash"):
        return False, "Chưa có tài khoản admin."
    if not check_login(data_dir, d["user"], old):
        return False, "Mật khẩu cũ không đúng."
    err = _check_new(d["user"], new, again)
    if err:
        return False, err
    if new == old:
        return False, "Mật khẩu mới trùng mật khẩu cũ."
    salt = secrets.token_bytes(16).hex()
    d.update({"salt": salt, "hash": _hash(new, salt), "iters": ITERS,
              "changed": int(time.time())})
    _save(data_dir, d)
    return True, ""


# ──────────────────────────────────────────────────────────
def _clean(code):
    return "".join(c for c in (code or "").upper() if c in "0123456789ABCDEF")


def reset_with_code(data_dir, cfg_dir, code, new, again):
    """
    Quên mật khẩu: dán mã mở khóa đã nhập khi chạy exe lần đầu trên máy này.
    So với mã đang lưu trong máy, không gọi ra mạng.
    """
    import activation
    saved = activation.saved_codes(cfg_dir)
    if not saved:
        return False, "Máy này chưa kích hoạt nên không có mã để đối chiếu."
    got = _clean(code)
    if len(got) < 100:
        return False, "Chưa dán đủ mã mở khóa."
    if not any(hmac.compare_digest(got, s) for s in saved):
        return False, "Mã mở khóa không đúng với máy này."

    d = _load(data_dir)
    user = d.get("user") or "admin"
    err = _check_new(user, new, again)
    if err:
        return False, err
    salt = secrets.token_bytes(16).hex()
    d.update({"user": user, "salt": salt, "hash": _hash(new, salt),
              "iters": ITERS, "changed": int(time.time()),
              "reset_by_code": int(time.time())})
    _save(data_dir, d)
    return True, ""
