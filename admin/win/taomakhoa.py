# -*- coding: utf-8 -*-
"""
Tạo Mã Khóa — bản Windows (.exe)

Giống hệt TaoMaKhoa.apk: cùng câu mật khẩu ra cùng khóa, cùng mã mở khóa.
CHỈ NGƯỜI QUẢN LÝ GIỮ. Không gửi file này cho người dùng.
"""
import csv
import json
import os
import sys
import time
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import keycore as K

APP = "Tạo Mã Khóa"
BG, CARD, LINE, TX, MUT, AC = "#0b1220", "#131c2e", "#24324f", "#e6edf7", "#8a9bb8", "#22c55e"

DURS = [
    ("Vĩnh viễn", 0), ("15 phút", 15), ("30 phút", 30), ("1 giờ", 60),
    ("2 giờ", 120), ("6 giờ", 360), ("12 giờ", 720), ("1 ngày", 1440),
    ("2 ngày", 2880), ("3 ngày", 4320), ("7 ngày", 10080), ("15 ngày", 21600),
    ("30 ngày", 43200), ("90 ngày", 129600), ("6 tháng", 262800),
    ("1 năm", 525600), ("Tự nhập…", -1),
]
UNITS = [("phút", 1), ("giờ", 60), ("ngày", 1440)]


def cfg_dir():
    base = os.environ.get("APPDATA") or os.path.expanduser("~")
    d = os.path.join(base, "TaoMaKhoa")
    os.makedirs(d, exist_ok=True)
    return d


BOOK = os.path.join(cfg_dir(), "so_thiet_bi.json")


def load_book():
    try:
        with open(BOOK, "r", encoding="utf-8") as f:
            r = json.load(f)
            return r if isinstance(r, list) else []
    except Exception:
        return []


def save_book(rows):
    try:
        with open(BOOK, "w", encoding="utf-8") as f:
            json.dump(rows, f, ensure_ascii=False, indent=1)
        return True
    except Exception as e:
        messagebox.showerror(APP, "Không lưu được sổ:\n%s" % e)
        return False


class App:
    def __init__(self, root):
        self.root = root
        self.rows = load_book()
        self.last = None
        self.keycache = (None, None, None)     # (câu mật khẩu, priv, pub)

        root.title(APP + " — chỉ người quản lý")
        root.configure(bg=BG)
        root.geometry("660x820")
        root.minsize(560, 560)

        wrap = tk.Frame(root, bg=BG)
        wrap.pack(fill="both", expand=True)
        cv = tk.Canvas(wrap, bg=BG, highlightthickness=0)
        sb = tk.Scrollbar(wrap, orient="vertical", command=cv.yview)
        self.body = tk.Frame(cv, bg=BG)
        win = cv.create_window((0, 0), window=self.body, anchor="nw")

        # Hai hàm dưới phải tự chặn: đặt lại bề rộng sẽ sinh sự kiện mới,
        # không so trước khi đặt thì hai sự kiện gọi lẫn nhau mãi và app treo.
        def fit_body(_e=None):
            box = cv.bbox("all")
            if box and cv.cget("scrollregion") != "%d %d %d %d" % box:
                cv.configure(scrollregion=box)

        def fit_width(e):
            if cv.itemcget(win, "width") != str(e.width):
                cv.itemconfig(win, width=e.width)

        self.body.bind("<Configure>", fit_body)
        cv.bind("<Configure>", fit_width)
        cv.configure(yscrollcommand=sb.set)
        cv.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")
        cv.bind_all("<MouseWheel>",
                    lambda e: cv.yview_scroll(int(-e.delta / 120), "units"))

        self._head()
        self._card_pw()
        self._card_pub()
        self._card_code()
        self._card_book()

    # ── khung dựng sẵn ────────────────────────────────────────
    def _head(self):
        tk.Label(self.body, text="🔑  Tạo mã khóa — chỉ người quản lý", bg=BG,
                 fg=TX, font=("Segoe UI", 15, "bold")).pack(anchor="w", padx=16, pady=(14, 4))
        tk.Label(self.body, justify="left", wraplength=600, bg=BG, fg="#fbbf24",
                 font=("Segoe UI", 9),
                 text="⚠️  Giữ kín CÂU MẬT KHẨU. Ai biết câu này thì tạo được mã mở khóa "
                      "cho mọi máy. KHÔNG gửi file này cho người dùng."
                 ).pack(anchor="w", padx=16, pady=(0, 8))

    def _card(self, title=None):
        c = tk.Frame(self.body, bg=CARD, highlightbackground=LINE,
                     highlightthickness=1)
        c.pack(fill="x", padx=16, pady=7)
        if title:
            tk.Label(c, text=title, bg=CARD, fg=TX,
                     font=("Segoe UI", 11, "bold")).pack(anchor="w", padx=14, pady=(12, 2))
        return c

    def _lbl(self, parent, text):
        tk.Label(parent, text=text, bg=CARD, fg=MUT, font=("Segoe UI", 9),
                 justify="left", wraplength=580).pack(anchor="w", padx=14, pady=(8, 3))

    def _note(self, parent, text):
        tk.Label(parent, text=text, bg=CARD, fg=MUT, font=("Segoe UI", 9),
                 justify="left", wraplength=580).pack(anchor="w", padx=14, pady=(4, 10))

    def _entry(self, parent, **kw):
        e = tk.Entry(parent, bg="#1b2740", fg=TX, insertbackground=TX,
                     relief="flat", font=("Consolas", 11), **kw)
        return e

    def _btn(self, parent, text, cmd, green=False):
        b = tk.Button(parent, text=text, command=cmd, relief="flat",
                      font=("Segoe UI", 10, "bold" if green else "normal"),
                      bg=AC if green else "#1b2740", fg="#ffffff" if green else TX,
                      activebackground="#16a34a" if green else "#223150",
                      activeforeground="#ffffff", cursor="hand2", bd=0, pady=7)
        return b

    def _out(self, parent):
        t = tk.Text(parent, height=2, bg="#0f1a2e", fg=TX, relief="flat",
                    font=("Consolas", 10), wrap="char", insertbackground=TX,
                    highlightbackground=AC, highlightthickness=1)
        t.configure(state="disabled")
        return t

    @staticmethod
    def _set_out(t, s):
        t.configure(state="normal")
        t.delete("1.0", "end")
        t.insert("1.0", s)
        t.configure(state="disabled")

    # ── thẻ: câu mật khẩu ─────────────────────────────────────
    def _card_pw(self):
        c = self._card()
        self._lbl(c, "Câu mật khẩu của bạn (tự nhớ, không cần lưu file)")
        row = tk.Frame(c, bg=CARD)
        row.pack(fill="x", padx=14)
        self.e_pw = self._entry(row, show="•")
        self.e_pw.pack(side="left", fill="x", expand=True, ipady=5)
        self.e_pw.bind("<KeyRelease>", lambda e: self._pw_changed())
        self.b_eye = self._btn(row, "👁", self._toggle_pw)
        self.b_eye.pack(side="left", padx=(8, 0), ipadx=10)
        self._note(c, "Dùng câu dài, dễ nhớ với bạn nhưng khó đoán (5–7 từ). Mỗi lần mở lại, "
                      "gõ ĐÚNG câu này là ra đúng khóa cũ. Gõ sai một chữ sẽ ra khóa khác "
                      "và mã không mở được.")

    def _toggle_pw(self):
        self.e_pw.configure(show="" if self.e_pw.cget("show") else "•")

    def _pw_changed(self):
        self.keycache = (None, None, None)

    # ── thẻ: khóa công khai ───────────────────────────────────
    def _card_pub(self):
        c = self._card("Thiết lập một lần: lấy khóa công khai")
        self._note(c, "Bấm nút dưới, chép khóa công khai, dán vào GitHub Secret tên "
                      "UNLOCK_PUBKEY (hoặc file pubkey.txt của app).")
        self._btn(c, "Hiện khóa công khai", self.show_pub, True).pack(fill="x", padx=14)
        self.t_pub = self._out(c)
        self.b_pub_copy = self._btn(c, "📋  Sao chép khóa công khai",
                                    lambda: self.copy(self.t_pub, "khóa công khai"), True)

    def show_pub(self):
        priv, pub = self.keys()
        if not priv:
            return
        self._set_out(self.t_pub, K.pub_b64url(pub))
        self.t_pub.pack(fill="x", padx=14, pady=(8, 0))
        self.b_pub_copy.pack(fill="x", padx=14, pady=(8, 12))

    # ── thẻ: tạo mã mở khóa ───────────────────────────────────
    def _card_code(self):
        c = self._card("Tạo mã mở khóa cho người dùng")
        self._lbl(c, "Mã máy người dùng gửi tới")
        row = tk.Frame(c, bg=CARD)
        row.pack(fill="x", padx=14)
        self.e_dev = self._entry(row)
        self.e_dev.pack(side="left", fill="x", expand=True, ipady=5)
        self.e_dev.bind("<Return>", lambda e: self.make_code())
        self._btn(row, "Dán", self.paste_dev).pack(side="left", padx=(8, 0), ipadx=6)
        self._btn(row, "Xóa", lambda: self.e_dev.delete(0, "end")).pack(side="left", padx=(6, 0), ipadx=6)

        self._lbl(c, "Thời hạn sử dụng (tính từ lúc người dùng nhập mã mở khóa)")
        self.v_dur = tk.StringVar(value=DURS[0][0])
        cb = ttk.Combobox(c, textvariable=self.v_dur, state="readonly",
                          values=[d[0] for d in DURS], font=("Segoe UI", 10))
        cb.pack(fill="x", padx=14)
        cb.bind("<<ComboboxSelected>>", lambda e: self._dur_changed())

        self.f_custom = tk.Frame(c, bg=CARD)
        self.e_num = self._entry(self.f_custom, width=10)
        self.e_num.pack(side="left", ipady=4)
        self.v_unit = tk.StringVar(value=UNITS[2][0])
        ttk.Combobox(self.f_custom, textvariable=self.v_unit, state="readonly",
                     width=8, values=[u[0] for u in UNITS],
                     font=("Segoe UI", 10)).pack(side="left", padx=(8, 0))

        self._note(c, "Mọi app (Gọi Mã Hóa, Đo Sóng CGI, Quản lý Giám sát và các app khác) "
                      "đều nhận cả mã có thời hạn và mã Vĩnh viễn.")
        self._btn(c, "Tạo mã mở khóa", self.make_code, True).pack(fill="x", padx=14)

        self.f_res = tk.Frame(c, bg=CARD)
        self.l_dur = tk.Label(self.f_res, bg=CARD, fg=MUT, font=("Segoe UI", 9),
                              justify="left", wraplength=580)
        self.l_dur.pack(anchor="w", padx=14, pady=(10, 2))
        tk.Label(self.f_res, text="Mã mở khóa — gửi cho người dùng:", bg=CARD,
                 fg=MUT, font=("Segoe UI", 9)).pack(anchor="w", padx=14)
        self.t_code = self._out(self.f_res)
        self.t_code.configure(height=4)
        self.t_code.pack(fill="x", padx=14, pady=(3, 0))
        self._btn(self.f_res, "📋  Sao chép mã mở khóa để gửi",
                  lambda: self.copy(self.t_code, "mã mở khóa"), True
                  ).pack(fill="x", padx=14, pady=(8, 0))
        tk.Label(self.f_res, text="Mã thiết bị (số thập phân) để ghi sổ:", bg=CARD,
                 fg=MUT, font=("Segoe UI", 9)).pack(anchor="w", padx=14, pady=(10, 0))
        self.t_imei = self._out(self.f_res)
        self.t_imei.configure(height=1)
        self.t_imei.pack(fill="x", padx=14, pady=(3, 0))
        self._btn(self.f_res, "➕  Lưu dòng này vào sổ", self.add_row
                  ).pack(fill="x", padx=14, pady=(8, 12))

    def _dur_changed(self):
        if self.v_dur.get() == "Tự nhập…":
            self.f_custom.pack(fill="x", padx=14, pady=(8, 0))
        else:
            self.f_custom.pack_forget()

    def paste_dev(self):
        try:
            self.e_dev.delete(0, "end")
            self.e_dev.insert(0, self.root.clipboard_get())
        except Exception:
            messagebox.showinfo(APP, "Bộ nhớ tạm đang trống.")

    def minutes(self):
        name = self.v_dur.get()
        for n, m in DURS:
            if n == name and m >= 0:
                return m
        try:
            num = int(self.e_num.get().strip())
        except ValueError:
            return -1
        if num <= 0:
            return -1
        mult = dict(UNITS)[self.v_unit.get()]
        return num * mult

    def keys(self):
        pw = self.e_pw.get().strip()
        if len(pw) < 8:
            messagebox.showwarning(APP, "Câu mật khẩu nên dài ít nhất 8 ký tự.")
            return None, None
        if self.keycache[0] == pw:
            return self.keycache[1], self.keycache[2]
        self.root.configure(cursor="watch")
        self.root.update()
        try:
            priv, pub = K.derive(pw)
        finally:
            self.root.configure(cursor="")
        self.keycache = (pw, priv, pub)
        return priv, pub

    def make_code(self):
        priv, _pub = self.keys()
        if not priv:
            return
        dev = K.clean_dev(self.e_dev.get())
        if len(dev) < 16:
            messagebox.showwarning(APP, "Mã máy chưa đủ. Dán đúng mã máy người dùng gửi.")
            return
        mins = self.minutes()
        if mins < 0 or mins > 4294967295:
            messagebox.showwarning(APP, "Nhập số thời hạn hợp lệ.")
            return

        code = K.group(K.make_code(priv, dev, mins))
        imei = K.dev_decimal(dev)
        self.l_dur.configure(text="Thời hạn: " + K.dur_text(mins) +
                             (" (bắt đầu tính khi người dùng nhập mã)" if mins else ""))
        self._set_out(self.t_code, code)
        self._set_out(self.t_imei, imei or "(không đọc được)")
        self.f_res.pack(fill="x")
        self.last = {"imei": imei, "dev": K.group(dev, 4), "unlock": code,
                     "han": K.dur_text(mins),
                     "ngay": time.strftime("%H:%M:%S %d/%m/%Y")}
        self.e_dev.delete(0, "end")

    def copy(self, widget, what):
        s = widget.get("1.0", "end").strip()
        if not s:
            return
        self.root.clipboard_clear()
        self.root.clipboard_append(s)
        self.root.update()
        messagebox.showinfo(APP, "Đã sao chép %s.\nDán vào tin nhắn gửi cho người dùng." % what)

    # ── thẻ: sổ lưu thiết bị ──────────────────────────────────
    def _card_book(self):
        c = self._card("Sổ lưu thiết bị (xuất Excel)")
        self._note(c, 'Mỗi lần tạo mã, bấm "Lưu dòng này vào sổ". Bấm nút dưới để tải file '
                      "Excel (CSV) gồm: STT, IMEI, Mã máy, Mã nhập vô app, Thời hạn, Ngày tạo.")
        self.l_count = tk.Label(c, bg=CARD, fg=MUT, font=("Segoe UI", 9))
        self.l_count.pack(anchor="w", padx=14)
        self._btn(c, "⬇  Tải Excel (CSV)", self.export_csv, True).pack(fill="x", padx=14, pady=(8, 0))
        self._btn(c, "Xóa sổ", self.clear_rows).pack(fill="x", padx=14, pady=(6, 14))
        self._refresh_count()

    def _refresh_count(self):
        self.l_count.configure(text="Sổ đang có: %d dòng" % len(self.rows))

    def add_row(self):
        if not self.last:
            messagebox.showwarning(APP, "Chưa tạo mã.")
            return
        if any(r.get("dev") == self.last["dev"] for r in self.rows):
            if not messagebox.askyesno(APP, "Máy này đã có trong sổ, lưu thêm lần nữa?"):
                return
        self.rows.append(self.last)
        if save_book(self.rows):
            self._refresh_count()
            messagebox.showinfo(APP, "Đã lưu vào sổ (%d dòng)." % len(self.rows))

    def clear_rows(self):
        if not self.rows:
            return
        if messagebox.askyesno(APP, "Xóa toàn bộ sổ?"):
            self.rows = []
            save_book(self.rows)
            self._refresh_count()

    def export_csv(self):
        if not self.rows:
            messagebox.showinfo(APP, "Sổ trống, chưa có dòng nào để xuất.")
            return
        path = filedialog.asksaveasfilename(
            title="Lưu sổ thiết bị", defaultextension=".csv",
            initialfile="so_thiet_bi_%s.csv" % time.strftime("%Y%m%d_%H%M"),
            filetypes=[("File Excel (CSV)", "*.csv")])
        if not path:
            return
        try:
            with open(path, "w", encoding="utf-8-sig", newline="") as f:
                w = csv.writer(f)
                w.writerow(["STT", "IMEI", "Mã máy", "Mã nhập vô app",
                            "Thời hạn", "Ngày tạo"])
                for i, r in enumerate(self.rows, 1):
                    w.writerow([i, '="%s"' % r.get("imei", ""),
                                '="%s"' % r.get("dev", ""),
                                '="%s"' % r.get("unlock", ""),
                                r.get("han") or "Vĩnh viễn", r.get("ngay", "")])
            messagebox.showinfo(APP, "Đã lưu:\n%s" % path)
        except Exception as e:
            messagebox.showerror(APP, "Không lưu được file:\n%s" % e)


def main():
    root = tk.Tk()
    try:
        s = ttk.Style()
        s.theme_use("clam")
        s.configure("TCombobox", fieldbackground="#1b2740", background="#1b2740",
                    foreground=TX, arrowcolor=TX, bordercolor=LINE, lightcolor=LINE,
                    darkcolor=LINE, selectbackground="#1b2740", selectforeground=TX)
        root.option_add("*TCombobox*Listbox.background", "#1b2740")
        root.option_add("*TCombobox*Listbox.foreground", TX)
        root.option_add("*TCombobox*Listbox.selectBackground", AC)
    except Exception:
        pass
    App(root)
    root.mainloop()


if __name__ == "__main__":
    main()
