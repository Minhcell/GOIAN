# -*- coding: utf-8 -*-
"""
Tạo Mã Khóa — máy chủ nội bộ chạy bằng file exe.

  Máy chủ : chạy exe, nhập mã mở khóa lần đầu, chọn thư mục dữ liệu, bấm Khởi động.
  Máy khác: mở trình duyệt vào http://<IP máy chủ>:8090

Copy exe sang máy khác thì máy đó sinh MÃ MÁY riêng và phải nhập mã mở khóa mới.
Muốn chuyển dữ liệu sang máy mới: chép cả thư mục dữ liệu sang rồi chạy exe,
chọn lại đúng thư mục đó.

CHỈ NGƯỜI QUẢN LÝ GIỮ. Không gửi cho người dùng.
"""
import json
import os
import socket
import sys
import threading
import webbrowser

APP_NAME = "Tạo Mã Khóa"
DEFAULT_PORT = 8090

CFG_DIR = os.path.join(os.environ.get("APPDATA", os.path.expanduser("~")), "TaoMaKhoa")
CFG_FILE = os.path.join(CFG_DIR, "config.json")


def load_cfg():
    try:
        with open(CFG_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_cfg(cfg):
    os.makedirs(CFG_DIR, exist_ok=True)
    with open(CFG_FILE, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        try:
            return socket.gethostbyname(socket.gethostname())
        except Exception:
            return "127.0.0.1"


def start_server(data_dir, port, on_ready=None):
    from waitress import serve
    import webapp

    os.makedirs(data_dir, exist_ok=True)
    app = webapp.create_app(data_dir, CFG_DIR)
    if on_ready:
        on_ready()
    serve(app, host="0.0.0.0", port=port, threads=12,
          connection_limit=100, channel_timeout=120, ident=None)


# ──────────────────────────────────────────────────────────
def run_gui():
    import tkinter as tk
    from tkinter import filedialog, messagebox
    import activation
    import auth_admin

    cfg = load_cfg()
    root = tk.Tk()
    root.title(APP_NAME + " — máy chủ nội bộ")
    root.geometry("640x470")
    root.resizable(False, False)

    tk.Label(root, text="🔑  " + APP_NAME, font=("Segoe UI", 15, "bold"),
             fg="#1558b0").pack(pady=(13, 2))
    tk.Label(root, text="CHỈ NGƯỜI QUẢN LÝ GIỮ — không gửi file này cho người dùng",
             font=("Segoe UI", 9), fg="#b45309").pack()

    body = tk.Frame(root)
    body.pack(fill="both", expand=True, padx=18, pady=10)

    # ── Kích hoạt ─────────────────────────────────────────
    mid = activation.device_code_show(CFG_DIR)
    activated, exp_ts, was_expired = activation.status(CFG_DIR)

    lic = tk.LabelFrame(body, text=" Kích hoạt máy này ", font=("Segoe UI", 9, "bold"))
    lic.pack(fill="x", pady=(0, 9))

    r1 = tk.Frame(lic); r1.pack(fill="x", padx=10, pady=(8, 4))
    tk.Label(r1, text="Mã máy:", width=11, anchor="w").pack(side="left")
    e_mid = tk.Entry(r1, font=("Consolas", 11)); e_mid.pack(side="left", fill="x", expand=True)
    e_mid.insert(0, mid); e_mid.config(state="readonly")
    tk.Button(r1, text="Chép",
              command=lambda: (root.clipboard_clear(), root.clipboard_append(mid))
              ).pack(side="left", padx=(6, 0))

    r2 = tk.Frame(lic); r2.pack(fill="x", padx=10, pady=(0, 6))
    tk.Label(r2, text="Mã mở khóa:", width=11, anchor="w").pack(side="left")
    e_code = tk.Entry(r2, font=("Consolas", 9)); e_code.pack(side="left", fill="x", expand=True)

    lbl_lic = tk.Label(lic, text="", font=("Segoe UI", 9), anchor="w", justify="left")
    lbl_lic.pack(fill="x", padx=10, pady=(0, 4))
    tk.Label(lic, text="Mã mở khóa cho chính công cụ này lấy từ TaoMaKhoa.apk trên điện thoại. "
                       "GIỮ LẠI mã đó — khi quên mật khẩu admin sẽ cần dán lại.",
             font=("Segoe UI", 8), fg="#607089", anchor="w", justify="left",
             wraplength=580).pack(fill="x", padx=10, pady=(0, 8))

    def show_lic_state():
        if not activation.gate_on():
            lbl_lic.config(text="Bản này không yêu cầu kích hoạt.", fg="#607089")
            e_code.config(state="disabled")
            return
        if activated:
            han = "vĩnh viễn" if not exp_ts else \
                __import__("time").strftime("%H:%M %d/%m/%Y",
                                            __import__("time").localtime(exp_ts))
            lbl_lic.config(text="✅ Đã kích hoạt — hạn dùng: " + han, fg="#1b7f3b")
            e_code.config(state="disabled")
        elif was_expired:
            lbl_lic.config(text="⏰ Mã đã hết hạn. Gửi MÃ MÁY MỚI ở trên để xin gia hạn.",
                           fg="#b45309")
        else:
            lbl_lic.config(text="⚠️ Máy này chưa kích hoạt. Gửi mã máy ở trên để lấy mã mở khóa.",
                           fg="#b45309")
    show_lic_state()

    def do_activate():
        nonlocal activated, exp_ts, was_expired
        ok, msg, mins = activation.check_code(CFG_DIR, e_code.get())
        if not ok:
            messagebox.showerror(APP_NAME, msg or "Mã không hợp lệ")
            return
        activation.save_code(CFG_DIR, e_code.get())
        activated, exp_ts, was_expired = activation.status(CFG_DIR)
        show_lic_state()
        messagebox.showinfo(APP_NAME, "Kích hoạt thành công.\nThời hạn: "
                            + activation.duration_text(mins)
                            + "\n\nHãy lưu lại mã mở khóa này — dùng để đặt lại "
                              "mật khẩu admin nếu quên.")

    tk.Button(r2, text="Kích hoạt", command=do_activate).pack(side="left", padx=(6, 0))

    # ── Thư mục dữ liệu ───────────────────────────────────
    dd = tk.LabelFrame(body, text=" Thư mục lưu dữ liệu ", font=("Segoe UI", 9, "bold"))
    dd.pack(fill="x", pady=(0, 9))
    r3 = tk.Frame(dd); r3.pack(fill="x", padx=10, pady=8)
    e_dir = tk.Entry(r3); e_dir.pack(side="left", fill="x", expand=True)
    e_dir.insert(0, cfg.get("data_dir", ""))

    def pick_dir():
        p = filedialog.askdirectory(title="Chọn thư mục lưu sổ thiết bị")
        if p:
            e_dir.delete(0, "end"); e_dir.insert(0, p)
    tk.Button(r3, text="Chọn…", command=pick_dir).pack(side="left", padx=(6, 0))
    tk.Label(dd, text="Sổ thiết bị và tài khoản admin nằm trong thư mục này. "
                      "Chuyển sang máy mới chỉ cần chép cả thư mục rồi chọn lại.",
             font=("Segoe UI", 8), fg="#607089", anchor="w", justify="left",
             wraplength=580).pack(fill="x", padx=10, pady=(0, 8))

    # ── Cổng + nút chạy ───────────────────────────────────
    r4 = tk.Frame(body); r4.pack(fill="x")
    tk.Label(r4, text="Cổng:").pack(side="left")
    e_port = tk.Entry(r4, width=7); e_port.pack(side="left", padx=(6, 14))
    e_port.insert(0, str(cfg.get("port", DEFAULT_PORT)))

    btn = tk.Button(r4, text="▶  Khởi động máy chủ", font=("Segoe UI", 10, "bold"),
                    bg="#1558b0", fg="white", padx=14, pady=4)
    btn.pack(side="left")

    lbl_info = tk.Label(body, text="", font=("Segoe UI", 10), justify="left",
                        anchor="w", fg="#1558b0")
    lbl_info.pack(fill="x", pady=(11, 0))

    def do_start():
        if not activated:
            messagebox.showerror(APP_NAME, "Máy này chưa kích hoạt. Nhập mã mở khóa trước.")
            return
        d = e_dir.get().strip()
        if not d:
            messagebox.showerror(APP_NAME, "Chưa chọn thư mục lưu dữ liệu.")
            return
        try:
            os.makedirs(d, exist_ok=True)
        except Exception as ex_:
            messagebox.showerror(APP_NAME, "Không tạo được thư mục:\n%s" % ex_)
            return
        try:
            port = int(e_port.get().strip() or DEFAULT_PORT)
        except ValueError:
            messagebox.showerror(APP_NAME, "Cổng không hợp lệ.")
            return

        save_cfg({"data_dir": d, "port": port})
        btn.config(state="disabled", text="Đang chạy…")
        e_dir.config(state="disabled"); e_port.config(state="disabled")

        ip = lan_ip()
        url_local = "http://localhost:%d" % port
        url_lan = "http://%s:%d" % (ip, port)
        buoc = ("Lần đầu vào sẽ hỏi đặt mật khẩu admin."
                if auth_admin.needs_setup(d) else
                "Đăng nhập bằng tài khoản admin đã đặt.")
        lbl_info.config(text=(
            "✅ Máy chủ đang chạy.\n\n"
            "• Trên máy này:             %s\n"
            "• Các máy khác trong LAN:   %s\n\n"
            "%s\nGiữ cửa sổ này mở trong lúc đang dùng."
        ) % (url_local, url_lan, buoc))

        def worker():
            try:
                start_server(d, port, on_ready=lambda: webbrowser.open(url_local))
            except Exception as e2:
                messagebox.showerror(APP_NAME, "Lỗi khởi động máy chủ:\n%s" % e2)
        threading.Thread(target=worker, daemon=True).start()

    btn.config(command=do_start)

    if activated and cfg.get("data_dir"):
        root.after(400, do_start)

    root.mainloop()


def main():
    if "--nogui" in sys.argv:
        cfg = load_cfg()
        d = cfg.get("data_dir")
        port = cfg.get("port", DEFAULT_PORT)
        if "--dir" in sys.argv:
            d = sys.argv[sys.argv.index("--dir") + 1]
        if "--port" in sys.argv:
            port = int(sys.argv[sys.argv.index("--port") + 1])
        if not d:
            print("Chưa có thư mục dữ liệu. Dùng --dir để chỉ định.")
            return
        print("Máy chủ: http://%s:%d" % (lan_ip(), port))
        start_server(d, port)
    else:
        run_gui()


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    main()
