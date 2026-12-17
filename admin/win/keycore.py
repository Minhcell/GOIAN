# -*- coding: utf-8 -*-
"""
Lõi tạo mã khóa — GIỐNG HỆT TaoMaKhoa.html / TaoMaKhoa.apk.

  Câu mật khẩu  --PBKDF2-->  khóa riêng P-256  -->  khóa công khai (dán vào app)
  Mã máy + thời hạn  --ký-->  mã mở khóa

Cùng một câu mật khẩu luôn ra cùng một khóa, nên bản Windows này tạo ra mã
mà mọi app cũ (Gọi Mã Hóa, Đo Sóng CGI, Quản lý Giám sát...) đều nhận.
"""
import hashlib
import hmac as _hmac

# ── Đường cong P-256 (secp256r1) ───────────────────────────────
P  = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff
A  = P - 3
B  = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b
N  = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296
GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5

SALT = b"goian-unlock-key-v1"
ITERS = 200000


# ── Phép toán trên đường cong (tọa độ Jacobi) ──────────────────
def _dbl(Pt):
    x, y, z = Pt
    if y == 0:
        return (0, 1, 0)
    yy = y * y % P
    s = 4 * x * yy % P
    m = (3 * x * x + A * pow(z, 4, P)) % P
    nx = (m * m - 2 * s) % P
    ny = (m * (s - nx) - 8 * yy * yy) % P
    nz = 2 * y * z % P
    return (nx, ny, nz)


def _add(Pt, Q):
    if Pt[2] == 0:
        return Q
    if Q[2] == 0:
        return Pt
    x1, y1, z1 = Pt
    x2, y2, z2 = Q
    z1z1 = z1 * z1 % P
    z2z2 = z2 * z2 % P
    u1 = x1 * z2z2 % P
    u2 = x2 * z1z1 % P
    s1 = y1 * z2 % P * z2z2 % P
    s2 = y2 * z1 % P * z1z1 % P
    if u1 == u2:
        return _dbl(Pt) if s1 == s2 else (0, 1, 0)
    h = (u2 - u1) % P
    r = (s2 - s1) % P
    hh = h * h % P
    hhh = h * hh % P
    u1hh = u1 * hh % P
    x3 = (r * r - hhh - 2 * u1hh) % P
    y3 = (r * (u1hh - x3) - s1 * hhh) % P
    z3 = h * z1 % P * z2 % P
    return (x3, y3, z3)


def _mul(k, Pt=(GX, GY, 1)):
    r = (0, 1, 0)
    while k:
        if k & 1:
            r = _add(r, Pt)
        Pt = _dbl(Pt)
        k >>= 1
    return r


def _affine(Pt):
    x, y, z = Pt
    if z == 0:
        raise ValueError("điểm vô cực")
    zi = pow(z, P - 2, P)
    zi2 = zi * zi % P
    return (x * zi2 % P, y * zi2 % P * zi % P)


# ── Sinh khóa từ câu mật khẩu ──────────────────────────────────
def derive(passphrase):
    """Trả về (khóa_riêng_32_byte, khóa_công_khai_65_byte)."""
    dk = hashlib.pbkdf2_hmac("sha256", passphrase.encode("utf-8"),
                             SALT, ITERS, dklen=48)
    i = int.from_bytes(dk, "big")
    d = i % (N - 1) + 1
    priv = d.to_bytes(32, "big")
    x, y = _affine(_mul(d))
    pub = b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big")
    return priv, pub


def pub_b64url(pub):
    import base64
    return base64.urlsafe_b64encode(pub).decode().rstrip("=")


# ── Ký (ECDSA xác định theo RFC 6979, giống thư viện của bản cũ) ─
def _drbg_sign(priv, h1):
    x = int.from_bytes(priv, "big")
    z = int.from_bytes(h1, "big")
    seed = priv + (z % N).to_bytes(32, "big")
    v = b"\x01" * 32
    k = b"\x00" * 32

    def H(key, *parts):
        return _hmac.new(key, b"".join(parts), hashlib.sha256).digest()

    def reseed(s=b""):
        nonlocal k, v
        k = H(k, v, b"\x00", s)
        v = H(k, v)
        if s:
            k = H(k, v, b"\x01", s)
            v = H(k, v)

    reseed(seed)
    for _ in range(1000):
        v = H(k, v)
        kk = int.from_bytes(v, "big")
        if 1 <= kk < N:
            px, _py = _affine(_mul(kk))
            r = px % N
            if r:
                s = pow(kk, N - 2, N) * (z + r * x) % N
                if s:
                    if s > N >> 1:          # chuẩn hóa low-S
                        s = N - s
                    return r, s
        reseed()
    raise RuntimeError("không ký được")


def sign_msg(priv, msg):
    """Chữ ký r||s dạng 128 ký tự hex HOA."""
    h1 = hashlib.sha256(msg.encode("utf-8")).digest()
    r, s = _drbg_sign(priv, h1)
    return (r.to_bytes(32, "big") + s.to_bytes(32, "big")).hex().upper()


# ── Tạo mã mở khóa ─────────────────────────────────────────────
def make_code(priv, dev, mins):
    """
    dev  : mã máy đã lọc chỉ còn 0-9A-F
    mins : 0 = vĩnh viễn, >0 = số phút
    """
    if mins == 0:
        return sign_msg(priv, "unlock2|" + dev)
    return sign_msg(priv, "unlock3|%s|%d" % (dev, mins)) + "%08X" % mins


def group(code, n=8):
    return "-".join(code[i:i + n] for i in range(0, len(code), n))


def clean_dev(s):
    return "".join(c for c in (s or "").upper() if c in "0123456789ABCDEF")


def dev_decimal(dev):
    """16 hex cuối của mã máy đổi ra số thập phân (để ghi sổ)."""
    if len(dev) < 16:
        return ""
    try:
        return str(int(dev[-16:], 16))
    except ValueError:
        return ""


def dur_text(m):
    if m == 0:
        return "Vĩnh viễn"
    if m % 1440 == 0:
        return "%d ngày" % (m // 1440)
    if m % 60 == 0:
        return "%d giờ" % (m // 60)
    return "%d phút" % m
