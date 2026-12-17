# -*- coding: utf-8 -*-
"""
Máy chủ web của Tạo Mã Khóa — chia sẻ cho các máy trong LAN.

Việc sinh khóa và ký mã làm NGAY TRONG TRÌNH DUYỆT của máy đang dùng, câu mật
khẩu không bao giờ gửi qua mạng. Máy chủ chỉ lo đăng nhập và giữ sổ thiết bị
dùng chung.
"""
import csv
import io
import json
import os
import re
import secrets
import threading
import time

from flask import (Flask, jsonify, redirect, request, send_file,
                   send_from_directory, session)

import auth_admin

_lock = threading.Lock()


def _web_dir():
    import sys
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, "web")


def _secret(data_dir):
    p = os.path.join(data_dir, ".seckey")
    try:
        with open(p, "rb") as f:
            k = f.read()
            if len(k) >= 32:
                return k
    except Exception:
        pass
    k = secrets.token_bytes(32)
    try:
        with open(p, "wb") as f:
            f.write(k)
    except Exception:
        pass
    return k


# ── Sổ thiết bị ───────────────────────────────────────────────
def _book_path(data_dir):
    return os.path.join(data_dir, "so_thiet_bi.json")


def _read_book(data_dir):
    try:
        with open(_book_path(data_dir), "r", encoding="utf-8") as f:
            r = json.load(f)
            return r if isinstance(r, list) else []
    except Exception:
        return []


def _write_book(data_dir, rows):
    tmp = _book_path(data_dir) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=1)
    os.replace(tmp, _book_path(data_dir))


def _clean(s, n=200):
    return re.sub(r"[\x00-\x1f]", "", str(s or ""))[:n]


# ──────────────────────────────────────────────────────────────
def create_app(data_dir, cfg_dir):
    app = Flask(__name__, static_folder=None)
    app.secret_key = _secret(data_dir)
    app.config.update(SESSION_COOKIE_HTTPONLY=True,
                      SESSION_COOKIE_SAMESITE="Lax",
                      PERMANENT_SESSION_LIFETIME=8 * 3600)

    def logged():
        u = session.get("user")
        return bool(u) and u.lower() == auth_admin.admin_name(data_dir).lower()

    def need_login():
        return jsonify(ok=False, msg="Chưa đăng nhập"), 401

    # ── trang ─────────────────────────────────────────────
    @app.route("/")
    def home():
        if auth_admin.needs_setup(data_dir) or not logged():
            return redirect("login")
        return send_from_directory(_web_dir(), "index.html")

    @app.route("/login")
    def login_page():
        return send_from_directory(_web_dir(), "login.html")

    @app.route("/pbkdf2.js")
    def pbkdf2_js():
        return send_from_directory(_web_dir(), "pbkdf2.js",
                                   mimetype="application/javascript")

    # ── tài khoản ─────────────────────────────────────────
    @app.route("/api/state")
    def state():
        return jsonify(setup=auth_admin.needs_setup(data_dir),
                       user=session.get("user") or auth_admin.admin_name(data_dir),
                       logged=logged(),
                       secure=request.host.split(":")[0] in ("localhost", "127.0.0.1"))

    @app.route("/api/setup", methods=["POST"])
    def setup():
        d = request.get_json(silent=True) or {}
        ok, msg = auth_admin.create_admin(data_dir, _clean(d.get("user"), 40),
                                          d.get("pw") or "", d.get("pw2") or "")
        if ok:
            session.permanent = True
            session["user"] = auth_admin.admin_name(data_dir)
        return jsonify(ok=ok, msg=msg)

    @app.route("/api/login", methods=["POST"])
    def login():
        d = request.get_json(silent=True) or {}
        time.sleep(0.4)                       # làm chậm việc dò mật khẩu
        if auth_admin.check_login(data_dir, d.get("user"), d.get("pw")):
            session.permanent = True
            session["user"] = auth_admin.admin_name(data_dir)
            return jsonify(ok=True)
        return jsonify(ok=False, msg="Sai tên đăng nhập hoặc mật khẩu")

    @app.route("/api/logout", methods=["POST"])
    def logout():
        session.clear()
        return jsonify(ok=True)

    @app.route("/api/passwd", methods=["POST"])
    def passwd():
        if not logged():
            return need_login()
        d = request.get_json(silent=True) or {}
        ok, msg = auth_admin.change_password(data_dir, d.get("old") or "",
                                             d.get("pw") or "", d.get("pw2") or "")
        return jsonify(ok=ok, msg=msg)

    @app.route("/api/reset", methods=["POST"])
    def reset():
        d = request.get_json(silent=True) or {}
        time.sleep(0.6)
        ok, msg = auth_admin.reset_with_code(data_dir, cfg_dir, d.get("code") or "",
                                             d.get("pw") or "", d.get("pw2") or "")
        if ok:
            session.permanent = True
            session["user"] = auth_admin.admin_name(data_dir)
        return jsonify(ok=ok, msg=msg)

    # ── sổ thiết bị ───────────────────────────────────────
    @app.route("/api/rows", methods=["GET", "POST"])
    def rows():
        if not logged():
            return need_login()
        if request.method == "GET":
            return jsonify(_read_book(data_dir))
        d = request.get_json(silent=True) or {}
        row = {k: _clean(d.get(k), 400) for k in ("imei", "dev", "unlock", "han", "ngay")}
        if not row["dev"] or not row["unlock"]:
            return jsonify(ok=False, msg="Thiếu dữ liệu"), 400
        row["boi"] = session.get("user", "")
        with _lock:
            b = _read_book(data_dir)
            b.append(row)
            _write_book(data_dir, b)
        return jsonify(ok=True, n=len(b))

    @app.route("/api/rows/clear", methods=["POST"])
    def rows_clear():
        if not logged():
            return need_login()
        with _lock:
            _write_book(data_dir, [])
        return jsonify(ok=True)

    @app.route("/api/csv")
    def csv_out():
        if not logged():
            return redirect("login")
        rows_ = _read_book(data_dir)
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["STT", "IMEI", "Ma may", "Ma nhap vo app", "Thoi han", "Ngay tao"])
        for i, r in enumerate(rows_, 1):
            w.writerow([i, '="%s"' % r.get("imei", ""), '="%s"' % r.get("dev", ""),
                        '="%s"' % r.get("unlock", ""),
                        r.get("han") or "Vĩnh viễn", r.get("ngay", "")])
        data = ("\ufeff" + buf.getvalue()).encode("utf-8")
        return send_file(io.BytesIO(data), mimetype="text/csv", as_attachment=True,
                         download_name="so_thiet_bi_%s.csv" % time.strftime("%Y%m%d_%H%M"))

    @app.after_request
    def no_cache(resp):
        resp.headers["Cache-Control"] = "no-store"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        return resp

    return app
