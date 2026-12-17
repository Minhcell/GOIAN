/*
 * PBKDF2-HMAC-SHA256 thuần JavaScript.
 *
 * Trình duyệt chỉ cho dùng crypto.subtle ở localhost hoặc HTTPS. Máy khác
 * trong LAN mở bằng http://<IP> thì crypto.subtle không có, nên cần bản này
 * để vẫn sinh đúng khóa. Kết quả giống hệt crypto.subtle (đã đối chiếu).
 *
 * Dùng kỹ thuật "midstate": khối đệm ipad/opad của HMAC chỉ nén một lần,
 * nên mỗi vòng lặp chỉ tốn 2 lần nén thay vì 4.
 */
(function () {
  "use strict";

  var K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  var INIT = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);

  var W = new Uint32Array(64);

  function compress(H, b, off) {
    var i, t1, t2, s0, s1, ch, maj, x, y;
    for (i = 0; i < 16; i++) {
      W[i] = (b[off + 4 * i] << 24) | (b[off + 4 * i + 1] << 16) |
             (b[off + 4 * i + 2] << 8) | b[off + 4 * i + 3];
    }
    for (i = 16; i < 64; i++) {
      x = W[i - 15]; y = W[i - 2];
      s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    var a = H[0], bb = H[1], c = H[2], d = H[3],
        e = H[4], f = H[5], g = H[6], h = H[7];
    for (i = 0; i < 64; i++) {
      s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      ch = (e & f) ^ (~e & g);
      t1 = (h + s1 + ch + K[i] + W[i]) | 0;
      s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      maj = (a & bb) ^ (a & c) ^ (bb & c);
      t2 = (s0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0;  H[1] = (H[1] + bb) | 0;
    H[2] = (H[2] + c) | 0;  H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0;  H[5] = (H[5] + f) | 0;
    H[6] = (H[6] + g) | 0;  H[7] = (H[7] + h) | 0;
  }

  function words(H) {
    var o = new Uint8Array(32), i;
    for (i = 0; i < 8; i++) {
      o[4 * i]     = (H[i] >>> 24) & 255;
      o[4 * i + 1] = (H[i] >>> 16) & 255;
      o[4 * i + 2] = (H[i] >>> 8) & 255;
      o[4 * i + 3] = H[i] & 255;
    }
    return o;
  }

  /* Nén nốt msg vào trạng thái H, biết trước đã có prefix byte phía trước. */
  function finish(H, msg, prefix) {
    var total = prefix + msg.length, i, off = 0;
    while (msg.length - off >= 64) { compress(H, msg, off); off += 64; }
    var rest = msg.length - off;                 // còn 0..63 byte
    var p = (rest + 9 <= 64) ? 64 : 128;         // chỗ cho 0x80 và 8 byte độ dài
    var pad = new Uint8Array(p);
    for (i = 0; i < rest; i++) pad[i] = msg[off + i];
    pad[rest] = 0x80;
    var bits = total * 8;
    var hi = Math.floor(bits / 4294967296), lo = bits >>> 0;
    pad[p - 8] = (hi >>> 24) & 255; pad[p - 7] = (hi >>> 16) & 255;
    pad[p - 6] = (hi >>> 8) & 255;  pad[p - 5] = hi & 255;
    pad[p - 4] = (lo >>> 24) & 255; pad[p - 3] = (lo >>> 16) & 255;
    pad[p - 2] = (lo >>> 8) & 255;  pad[p - 1] = lo & 255;
    for (off = 0; off < p; off += 64) compress(H, pad, off);
    return words(H);
  }

  function sha256(bytes) {
    return finish(INIT.slice(), bytes, 0);
  }

  function hmacKey(key) {
    if (key.length > 64) key = sha256(key);
    var ip = new Uint8Array(64), op = new Uint8Array(64), i;
    ip.set(key); op.set(key);
    for (i = 0; i < 64; i++) { ip[i] ^= 0x36; op[i] ^= 0x5c; }
    var hi = INIT.slice(), ho = INIT.slice();
    compress(hi, ip, 0);
    compress(ho, op, 0);
    return { hi: hi, ho: ho };
  }

  function hmac(ctx, msg) {
    var inner = finish(ctx.hi.slice(), msg, 64);
    return finish(ctx.ho.slice(), inner, 64);
  }

  function pbkdf2(pass, salt, iters, dkLen) {
    var ctx = hmacKey(pass);
    var out = new Uint8Array(dkLen);
    var blocks = Math.ceil(dkLen / 32);
    for (var b = 1; b <= blocks; b++) {
      var si = new Uint8Array(salt.length + 4);
      si.set(salt);
      si[salt.length]     = (b >>> 24) & 255;
      si[salt.length + 1] = (b >>> 16) & 255;
      si[salt.length + 2] = (b >>> 8) & 255;
      si[salt.length + 3] = b & 255;
      var u = hmac(ctx, si);
      var t = u.slice();
      for (var i = 1; i < iters; i++) {
        u = hmac(ctx, u);
        for (var j = 0; j < 32; j++) t[j] ^= u[j];
      }
      out.set(t.subarray(0, Math.min(32, dkLen - (b - 1) * 32)), (b - 1) * 32);
    }
    return out;
  }

  var SALT = "goian-unlock-key-v1";
  var ITERS = 200000;
  var DKLEN = 48;

  /* Trả về 48 byte y như crypto.subtle. Có crypto.subtle thì dùng nó cho nhanh. */
  globalThis.PBKDF2_48 = async function (passphrase) {
    var enc = new TextEncoder();
    var pass = enc.encode(passphrase);
    var salt = enc.encode(SALT);
    if (globalThis.crypto && globalThis.crypto.subtle) {
      try {
        var k = await crypto.subtle.importKey("raw", pass, "PBKDF2", false,
                                              ["deriveBits"]);
        var r = await crypto.subtle.deriveBits(
          { name: "PBKDF2", salt: salt, iterations: ITERS, hash: "SHA-256" },
          k, DKLEN * 8);
        return new Uint8Array(r);
      } catch (e) { /* rơi xuống bản thuần JS */ }
    }
    return pbkdf2(pass, salt, ITERS, DKLEN);
  };

  globalThis.PBKDF2_PURE = pbkdf2;
  globalThis.SHA256_PURE = sha256;
})();
