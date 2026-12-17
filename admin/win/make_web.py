# -*- coding: utf-8 -*-
"""
Dựng web/index.html từ admin/TaoMaKhoa.html.

Giữ NGUYÊN phần tạo khóa (thư viện mã hóa và các hàm showPub, makeCode,
durMinutes, copyEl...) để mã sinh ra giống hệt bản APK. Chỉ sửa hai chỗ:

  1. PBKDF2: bản gốc gọi crypto.subtle — trình duyệt chỉ cho dùng ở localhost
     hoặc HTTPS. Máy khác trong LAN vào bằng http://<IP> sẽ không có hàm đó,
     nên thay bằng PBKDF2_48() (tự chọn crypto.subtle khi có, không thì dùng
     bản thuần JS cho ra kết quả y hệt).

  2. Sổ thiết bị: bản gốc lưu trong localStorage của từng máy. Bản này lưu
     trên máy chủ để mọi máy trong LAN dùng chung một sổ.

Chạy:  python make_web.py
"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "..", "TaoMaKhoa.html")
OUT = os.path.join(HERE, "web", "index.html")

# ── chỗ cần thay trong thư viện mã hóa ────────────────────────
PBKDF2_OLD = (
    't=await crypto.subtle.importKey("raw",n.encode(e),"PBKDF2",!1,["deriveBits"]),'
    'r=await crypto.subtle.deriveBits({name:"PBKDF2",salt:n.encode("goian-unlock-key-v1"),'
    'iterations:2e5,hash:"SHA-256"},t,384),o=new Uint8Array(r)'
)
PBKDF2_NEW = "o=await globalThis.PBKDF2_48(e)"

TOPBAR = '''<div class="bar">
  <span id="who">…</span>
  <span class="grow"></span>
  <button class="mini" onclick="openPw()">Đổi mật khẩu</button>
  <button class="mini" onclick="logout()">Thoát</button>
</div>
<div id="busy" class="busy hide"><div>Đang tính khóa, chờ một chút…</div></div>
<div id="pwBox" class="modal hide"><div class="mcard">
  <h2 style="margin-top:0">Đổi mật khẩu admin</h2>
  <label>Mật khẩu cũ</label><input id="p_old" type="password" autocomplete="off">
  <label style="margin-top:8px">Mật khẩu mới</label><input id="p_new" type="password" autocomplete="off">
  <label style="margin-top:8px">Gõ lại mật khẩu mới</label><input id="p_new2" type="password" autocomplete="off">
  <div id="p_msg" class="warn" style="min-height:18px"></div>
  <button class="g" onclick="doPw()">Đổi mật khẩu</button>
  <button onclick="closePw()">Đóng</button>
</div></div>
'''

EXTRA_CSS = '''
.bar{display:flex;align-items:center;gap:8px;background:var(--card);border:1px solid var(--line);
     border-radius:12px;padding:8px 12px;margin-bottom:12px;font-size:13px;color:var(--mut)}
.bar .grow{flex:1}
.mini{width:auto!important;margin:0!important;padding:6px 12px!important;font-size:12px!important}
.busy{position:fixed;inset:0;background:rgba(5,10,20,.72);display:flex;align-items:center;
      justify-content:center;z-index:50;color:var(--tx);font-size:15px}
.busy div{background:var(--card);border:1px solid var(--ac);border-radius:12px;padding:18px 26px}
.modal{position:fixed;inset:0;background:rgba(5,10,20,.72);display:flex;align-items:center;
       justify-content:center;z-index:60;padding:16px}
.mcard{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px;
       width:100%;max-width:420px}
/* .hide khai báo trước .row/.modal nên bị đè. Nhắc lại cho chắc, không thì
   lớp phủ đã ẩn vẫn chặn bấm và ô "Tự nhập…" lúc nào cũng hiện. */
.busy.hide,.modal.hide,.row.hide{display:none}
'''

# ── phần sổ thiết bị: chuyển từ localStorage sang máy chủ ──────
BOOK_JS = '''
/* ===== Sổ thiết bị dùng chung trên máy chủ ===== */
let ROWS = [];
function setCount(){
  const el=document.getElementById('count');
  if(el) el.textContent='Sổ đang có: '+ROWS.length+' dòng';
}
async function loadRows(){
  try{
    const r=await fetch('api/rows',{cache:'no-store'});
    if(r.status===401){location.href='login';return;}
    ROWS=await r.json();
  }catch(e){ ROWS=[]; }
  setCount();
}
async function addRow(){
  if(!LAST){alert('Chưa tạo mã');return;}
  if(ROWS.some(x=>x.dev===LAST.dev)){
    if(!confirm('Máy này đã có trong sổ, lưu thêm lần nữa?')) return;
  }
  try{
    const r=await fetch('api/rows',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(LAST)});
    if(r.status===401){location.href='login';return;}
    if(!r.ok) throw 0;
  }catch(e){ alert('Không lưu được vào sổ trên máy chủ.'); return; }
  await loadRows();
  alert('Đã lưu vào sổ ('+ROWS.length+' dòng)');
}
async function clearRows(){
  if(!confirm('Xóa toàn bộ sổ?')) return;
  await fetch('api/rows/clear',{method:'POST'});
  await loadRows();
}
function exportCsv(){
  if(!ROWS.length){alert('Sổ trống, chưa có dòng nào để xuất.');return;}
  location.href='api/csv';
}

/* ===== Thanh trên cùng: người đăng nhập, đổi mật khẩu, thoát ===== */
async function who(){
  try{
    const s=await (await fetch('api/state',{cache:'no-store'})).json();
    if(!s.logged){location.href='login';return;}
    document.getElementById('who').textContent='Đăng nhập: '+s.user
      + (s.secure ? '' : '  ·  khóa tính ngay trên máy bạn');
  }catch(e){}
}
async function logout(){
  await fetch('api/logout',{method:'POST'});
  location.href='login';
}
function openPw(){ document.getElementById('pwBox').classList.remove('hide');
                   document.getElementById('p_msg').textContent=''; }
function closePw(){ document.getElementById('pwBox').classList.add('hide');
                    ['p_old','p_new','p_new2'].forEach(i=>document.getElementById(i).value=''); }
async function doPw(){
  const b={old:p_old.value,pw:p_new.value,pw2:p_new2.value};
  const r=await fetch('api/passwd',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
  const j=await r.json();
  if(j.ok){ alert('Đã đổi mật khẩu admin.'); closePw(); }
  else document.getElementById('p_msg').textContent=j.msg||'Không đổi được';
}

/* ===== Báo "đang tính" và nhớ khóa đã tính (không đụng vào GKEY) ===== */
(function(){
  const orig=GKEY.derive.bind(GKEY);
  let cache={pw:null,k:null};
  GKEY.derive=async function(pw){
    if(cache.pw===pw) return cache.k;
    const b=document.getElementById('busy');
    b.classList.remove('hide');
    await new Promise(r=>setTimeout(r,20));
    try{ const k=await orig(pw); cache={pw,k}; return k; }
    finally{ b.classList.add('hide'); }
  };
})();

document.addEventListener('DOMContentLoaded',()=>{ who(); loadRows(); });
'''


def main():
    with open(SRC, encoding="utf-8") as f:
        html = f.read()

    # 1) thư viện mã hóa: thay PBKDF2
    if PBKDF2_OLD not in html:
        sys.exit("LỖI: không tìm thấy đoạn PBKDF2 trong TaoMaKhoa.html")
    if html.count(PBKDF2_OLD) != 1:
        sys.exit("LỖI: đoạn PBKDF2 xuất hiện nhiều lần")
    html = html.replace(PBKDF2_OLD, PBKDF2_NEW)

    # 2) thêm CSS và nạp pbkdf2.js
    html = html.replace("</style></head><body>",
                        EXTRA_CSS + "</style></head><body>\n" + TOPBAR, 1)
    html = html.replace("<script>\n(()=>{var Le=",
                        '<script src="pbkdf2.js"></script>\n<script>\n(()=>{var Le=', 1)

    # 3) bỏ phần sổ dùng localStorage, thay bằng phần dùng máy chủ
    i = html.index("function rows(){")
    j = html.index("</script>", i)
    html = html[:i] + BOOK_JS.strip() + "\n" + html[j:]

    # 4) bỏ nhánh lưu file kiểu Android (WebView) — bản web không có
    html = html.replace(
        "if(window.Saver&&window.Saver.saveFile){ alert(window.Saver.saveFile("
        "'so_thiet_bi_'+Date.now()+'.csv',csv)); return; }", "")

    # 5) đổi tiêu đề cho rõ là bản chạy LAN
    html = html.replace("<title>Tạo mã khóa — chỉ người quản lý</title>",
                        "<title>Tạo Mã Khóa — máy chủ nội bộ</title>", 1)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)

    # kiểm tra lại
    assert "crypto.subtle" not in html.split("globalThis.GKEY")[1][:400], \
        "vẫn còn crypto.subtle trong derive"
    assert "localStorage." not in html, "vẫn còn dùng localStorage"
    assert "function rows()" not in html, "còn sót phần sổ kiểu cũ"
    assert "kt.getPublicKey(u,!1)" in html, "mất phần sinh khóa công khai"
    assert 'kt.sign(r,e,{lowS:!0})' in html, "mất phần ký"
    print("Đã dựng %s (%d byte)" % (OUT, len(html.encode("utf-8"))))


if __name__ == "__main__":
    main()
