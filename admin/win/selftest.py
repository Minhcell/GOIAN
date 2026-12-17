# -*- coding: utf-8 -*-
"""
Tự kiểm tra lõi tạo khóa.

Các bộ số dưới đây lấy TRỰC TIẾP từ bản cũ TaoMaKhoa.html chạy bằng Node.
Nếu bản Windows ra khác một ký tự là mã mở khóa sẽ không mở được app,
nên bước build sẽ dừng lại ngay thay vì cho ra file exe hỏng.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import keycore as K

# Màn hình lệnh của Windows mặc định không phải UTF-8, in tiếng Việt sẽ lỗi.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

VECTORS = [
    ('cau mat khau thu nghiem 123',
     '40CF9A8CE8755C410DA2970A4812', 0,
     "BKNvuCCJ7flCbfayfwDB6C8B7MBY0tvKzwcAi5-CUEjhDVmmEpTWIy7w3rbnV9WVuXAet-w_DeGH7VRKDIqIvs0",
     "E769ADD577EFDB6D33D079128132EBC585BC2A5DFB11A37C5D25D577C0144B6A6DE47640D5EC3C9753CADDCB18280DFD252FF6695796D285E66EA8869167576C"),
    ('cau mat khau thu nghiem 123',
     '40CF9A8CE8755C410DA2970A4812', 60,
     "BKNvuCCJ7flCbfayfwDB6C8B7MBY0tvKzwcAi5-CUEjhDVmmEpTWIy7w3rbnV9WVuXAet-w_DeGH7VRKDIqIvs0",
     "4EB09CC7AB8507A5E077B4723E634A5B54126E8A9FFABB849E7225206465A2F312E71EC945ECBA95E2171F273C0E188F22C5ECA167D0F9C6B9B2F862188AD9C90000003C"),
    ('con meo den nha so 7 mau xanh',
     '1BFCD96B19A70167F77CEF638744', 43200,
     "BJ9zzipJJri1Nof1OEb9UkLFF96NYnJFoBZIZClFnh8r31TSxINdWJMjn1XpHBL9Qm-qre1iiGXANvQZtEPtfiI",
     "68BCA78CFCC03369872068A0C3025EB45C8C639CAC53839A4D93B9BA122A1A8F46D0C92A52CE61DBC7FF31A775D811C8A51C6F5FD5AA2B4606106F722438932E0000A8C0"),
    ('Tiếng Việt có dấu – câu dài 7 từ',
     'ABCDEF01234567890ABCDEF01234', 525600,
     "BHskEtbn9lRewcC54hU311VbBzP9fPHzjFDT7Xu96SMA55WqcX43SCYmHdEsOvLapuX702RyPcQZECAfNyUrr9Y",
     "F55D1040B3D08D600115D3C34E0CEFC034C2EE8F28EEA16F0F35857CE7DFB35F6CC69191EA8050CF7D53895CAB92272826C12A0A9F3D2F5C1555791CA5E0B27300080520"),
]

def main():
    bad = 0
    for pw, dev, mins, pub_want, code_want in VECTORS:
        priv, pub = K.derive(pw)
        pub_got = K.pub_b64url(pub)
        code_got = K.make_code(priv, dev, mins)
        ok = pub_got == pub_want and code_got == code_want
        print(("  OK  " if ok else " SAI  ") + "%-9s %s" % (K.dur_text(mins), dev))
        if not ok:
            bad += 1
            if pub_got != pub_want:
                print("        khóa công khai:\n          cần : %s\n          được: %s"
                      % (pub_want, pub_got))
            if code_got != code_want:
                print("        mã mở khóa:\n          cần : %s\n          được: %s"
                      % (code_want, code_got))
    if bad:
        print("\n%d bộ SAI — dừng build." % bad)
        return 1
    print("Khớp hết %d bộ với bản cũ." % len(VECTORS))

    # Trang web phải dựng đúng từ TaoMaKhoa.html và đang là bản mới nhất
    here = os.path.dirname(os.path.abspath(__file__))
    page = os.path.join(here, "web", "index.html")
    have = open(page, encoding="utf-8").read()
    import subprocess
    subprocess.check_call([sys.executable, os.path.join(here, "make_web.py")])
    again = open(page, encoding="utf-8").read()
    checks = [
        ("web/index.html dựng lại giống hệt", have == again),
        ("đã thay PBKDF2 cho chạy được qua http", "globalThis.PBKDF2_48(e)" in have),
        ("không còn gọi crypto.subtle trong phần sinh khóa",
         "crypto.subtle" not in have.split("globalThis.GKEY")[1][:400]),
        ("giữ nguyên phần sinh khóa công khai", "kt.getPublicKey(u,!1)" in have),
        ("giữ nguyên phần ký", "kt.sign(r,e,{lowS:!0})" in have),
        ("sổ thiết bị dùng máy chủ, không dùng localStorage",
         "localStorage." not in have and "api/rows" in have),
    ]
    for ten, ok in checks:
        print(("  OK   " if ok else " SAI   ") + ten)
        if not ok:
            bad += 1
    if bad:
        print("\nTrang web không đạt — dừng build.")
        return 1
    print("\nTất cả đều đạt.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
