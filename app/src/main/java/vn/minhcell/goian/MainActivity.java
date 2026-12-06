package vn.minhcell.goian;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {

    static final String CH_MSG = "goian_msg";
    static final String CH_CALL = "goian_call";
    static final int REQ_PERM = 11;
    static final int REQ_FILE = 12;

    WebView web;
    PermissionRequest pendingWebPerm;
    ValueCallback<Uri[]> fileCb;
    volatile boolean foreground = true;
    PowerManager.WakeLock callLock;
    WifiManager.MulticastLock mcLock;
    final Handler ui = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        // Chặn chụp/quay màn hình và ẩn nội dung trong danh sách app gần đây
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }

        createChannels();
        askBasicPermissions();
        // Android mặc định lọc gói multicast → WebView không phân giải được tên mDNS (.local) của máy cùng Wi-Fi
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            mcLock = wm.createMulticastLock("goian");
            mcLock.setReferenceCounted(false);
            mcLock.acquire();
        } catch (Exception ignored) { }

        web = new WebView(this);
        setContentView(web);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSaveFormData(false);
        if (Build.VERSION.SDK_INT >= 26) {
            s.setSafeBrowsingEnabled(false);
            web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !r.getUrl().getHost().equals("appassets.androidplatform.net");
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                ui.post(() -> {
                    List<String> need = new ArrayList<>();
                    for (String r : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && !has(Manifest.permission.RECORD_AUDIO))
                            need.add(Manifest.permission.RECORD_AUDIO);
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && !has(Manifest.permission.CAMERA))
                            need.add(Manifest.permission.CAMERA);
                    }
                    if (need.isEmpty() || Build.VERSION.SDK_INT < 23) {
                        request.grant(request.getResources());
                    } else {
                        pendingWebPerm = request;
                        requestPermissions(need.toArray(new String[0]), REQ_PERM);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(i, "Chọn ảnh / file"), REQ_FILE);
                } catch (Exception e) {
                    fileCb = null;
                    return false;
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "Android");
        web.loadUrl("https://appassets.androidplatform.net/assets/index.html");

        startOnlineService();
    }

    boolean has(String p) {
        return Build.VERSION.SDK_INT < 23 || checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED;
    }

    void askBasicPermissions() {
        if (Build.VERSION.SDK_INT < 23) return;
        List<String> need = new ArrayList<>();
        if (!has(Manifest.permission.RECORD_AUDIO)) need.add(Manifest.permission.RECORD_AUDIO);
        if (!has(Manifest.permission.CAMERA)) need.add(Manifest.permission.CAMERA);
        if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS))
            need.add(Manifest.permission.POST_NOTIFICATIONS);
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), 10);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == REQ_PERM && pendingWebPerm != null) {
            List<String> ok = new ArrayList<>();
            for (String r : pendingWebPerm.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && has(Manifest.permission.RECORD_AUDIO)) ok.add(r);
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && has(Manifest.permission.CAMERA)) ok.add(r);
            }
            if (ok.isEmpty()) pendingWebPerm.deny();
            else pendingWebPerm.grant(ok.toArray(new String[0]));
            pendingWebPerm = null;
        }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        if (req == REQ_FILE && fileCb != null) {
            Uri[] r = null;
            if (result == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    r = new Uri[n];
                    for (int i = 0; i < n; i++) r[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    r = new Uri[]{data.getData()};
                }
            }
            fileCb.onReceiveValue(r);
            fileCb = null;
            return;
        }
        super.onActivityResult(req, result, data);
    }

    void createChannels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel m = new NotificationChannel(CH_MSG, "Tin nhắn", NotificationManager.IMPORTANCE_HIGH);
        m.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(m);
        NotificationChannel c = new NotificationChannel(CH_CALL, "Cuộc gọi đến", NotificationManager.IMPORTANCE_HIGH);
        c.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        c.enableVibration(true);
        c.setVibrationPattern(new long[]{0, 800, 600, 800, 600, 800});
        nm.createNotificationChannel(c);
        NotificationChannel o = new NotificationChannel(OnlineService.CH, "Trạng thái trực tuyến", NotificationManager.IMPORTANCE_MIN);
        o.setShowBadge(false);
        nm.createNotificationChannel(o);
    }

    void startOnlineService() {
        try {
            Intent i = new Intent(this, OnlineService.class);
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(i); else startService(i);
        } catch (Exception ignored) { }
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        cancelNotifications();
        if (web != null) web.evaluateJavascript("window.onAppForeground&&onAppForeground()", null);
    }

    @Override protected void onPause() { super.onPause(); foreground = false; }

    @Override protected void onStop() {
        super.onStop();
        if (web != null) web.evaluateJavascript("window.onAppBackground&&onAppBackground()", null);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.handleBack?handleBack():false", v -> {
            if (!"true".equals(v)) moveTaskToBack(true);
        });
    }

    void cancelNotifications() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        nm.cancel(100);
        nm.cancel(101);
    }

    void wipeAndExit() {
        try { stopService(new Intent(this, OnlineService.class)); } catch (Exception ignored) { }
        cancelNotifications();
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        am.setMode(AudioManager.MODE_NORMAL);
        am.setSpeakerphoneOn(false);
        if (web != null) {
            web.clearCache(true);
            web.clearHistory();
            web.clearFormData();
            web.stopLoading();
            web.loadUrl("about:blank");
        }
        try { CookieManager.getInstance().removeAllCookies(null); } catch (Exception ignored) { }
        deleteDir(getCacheDir());
        deleteDir(getCodeCacheDir());
        File wv = new File(getApplicationInfo().dataDir, "app_webview");
        deleteDir(new File(wv, "Default/Service Worker"));
        deleteDir(new File(wv, "Default/GPUCache"));
        deleteDir(new File(wv, "Default/blob_storage"));
        if (Build.VERSION.SDK_INT >= 21) finishAndRemoveTask(); else finish();
        ui.postDelayed(() -> android.os.Process.killProcess(android.os.Process.myPid()), 300);
    }

    static void deleteDir(File f) {
        if (f == null || !f.exists()) return;
        File[] list = f.listFiles();
        if (list != null) for (File c : list) {
            if (c.isDirectory()) deleteDir(c);
            c.delete();
        }
    }

    @Override
    protected void onDestroy() {
        try { if (mcLock != null && mcLock.isHeld()) mcLock.release(); } catch (Exception ignored) { }
        if (web != null) { web.clearCache(true); web.destroy(); }
        deleteDir(getCacheDir());
        super.onDestroy();
    }

    /* Kho bí mật: AES-256-GCM, khóa nằm trong Android Keystore (không xuất ra được, gỡ app là mất) */
    SecretKey secretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias("goian_store")) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder("goian_store", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build());
            kg.generateKey();
        }
        return (SecretKey) ks.getKey("goian_store", null);
    }
    SharedPreferences store() { return getSharedPreferences("gs", MODE_PRIVATE); }

    class Bridge {
        @JavascriptInterface public String secureGet(String k) {
            try {
                String v = store().getString(k, null);
                if (v == null || v.isEmpty()) return "";
                byte[] all = Base64.decode(v, Base64.NO_WRAP);
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, all, 0, 12));
                return new String(c.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8);
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface public boolean secureSet(String k, String val) {
            try {
                if (val == null || val.isEmpty()) { store().edit().remove(k).commit(); return true; }
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.ENCRYPT_MODE, secretKey());
                byte[] iv = c.getIV();
                byte[] ct = c.doFinal(val.getBytes(StandardCharsets.UTF_8));
                byte[] all = new byte[iv.length + ct.length];
                System.arraycopy(iv, 0, all, 0, iv.length);
                System.arraycopy(ct, 0, all, iv.length, ct.length);
                store().edit().putString(k, Base64.encodeToString(all, Base64.NO_WRAP)).commit();
                return true;
            } catch (Exception e) { return false; }
        }

        @JavascriptInterface public boolean isForeground() { return foreground; }

        @JavascriptInterface public String getLanIps() {
            StringBuilder sb = new StringBuilder();
            try {
                for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!ni.isUp() || ni.isLoopback()) continue;
                    for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                        if (a instanceof Inet4Address && !a.isLoopbackAddress()) {
                            if (sb.length() > 0) sb.append(',');
                            sb.append(a.getHostAddress());
                        }
                    }
                }
            } catch (Exception ignored) { }
            return sb.toString();
        }

        @JavascriptInterface public void copy(String t) {
            ui.post(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                cm.setPrimaryClip(ClipData.newPlainText("so", t));
            });
        }

        @JavascriptInterface public void notify(String title, String text, boolean isCall) {
            if (foreground && !isCall) return;
            Intent i = new Intent(MainActivity.this, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            PendingIntent pi = PendingIntent.getActivity(MainActivity.this, isCall ? 2 : 1, i,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder nb = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(MainActivity.this, isCall ? CH_CALL : CH_MSG)
                    : new Notification.Builder(MainActivity.this);
            nb.setSmallIcon(android.R.drawable.sym_action_chat)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .setVisibility(Notification.VISIBILITY_PRIVATE);
            if (Build.VERSION.SDK_INT < 26) nb.setPriority(Notification.PRIORITY_MAX).setDefaults(Notification.DEFAULT_ALL);
            if (isCall) {
                nb.setCategory(Notification.CATEGORY_CALL).setFullScreenIntent(pi, true).setOngoing(true);
            }
            try {
                ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(isCall ? 101 : 100, nb.build());
            } catch (Exception ignored) { }
            if (isCall && !foreground) {
                // Đánh thức màn hình và đưa app lên khi có cuộc gọi đến
                ui.post(() -> {
                    try { startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) { }
                });
            }
        }

        @JavascriptInterface public void cancelNotify() { ui.post(MainActivity.this::cancelNotifications); }

        @JavascriptInterface public void vibrate(int ms) {
            Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v == null) return;
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            else v.vibrate(ms);
        }

        @JavascriptInterface public void setCallMode(boolean on) {
            ui.post(() -> {
                AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                am.setMode(on ? AudioManager.MODE_IN_COMMUNICATION : AudioManager.MODE_NORMAL);
                if (!on) am.setSpeakerphoneOn(false);
                if (on) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    if (callLock == null) {
                        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                        callLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "goian:call");
                    }
                    if (!callLock.isHeld()) callLock.acquire(4 * 60 * 60 * 1000L);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    if (callLock != null && callLock.isHeld()) callLock.release();
                }
            });
        }

        @JavascriptInterface public void setSpeaker(boolean on) {
            ui.post(() -> {
                AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                am.setSpeakerphoneOn(on);
            });
        }

        @JavascriptInterface public String saveFile(String name, String mime, String b64) {
            try {
                byte[] data = Base64.decode(b64, Base64.DEFAULT);
                String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.MediaColumns.DISPLAY_NAME, safe);
                    cv.put(MediaStore.MediaColumns.MIME_TYPE, mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                    cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/GoiAn");
                    Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (u == null) return "Lỗi: không tạo được file";
                    try (OutputStream os = getContentResolver().openOutputStream(u)) { os.write(data); }
                    return "Đã lưu vào Download/GoiAn/" + safe;
                } else {
                    File dir = new File(getExternalFilesDir(null), "GoiAn");
                    dir.mkdirs();
                    File f = new File(dir, safe);
                    try (FileOutputStream fo = new FileOutputStream(f)) { fo.write(data); }
                    return "Đã lưu vào " + f.getAbsolutePath();
                }
            } catch (Exception e) {
                return "Lỗi: " + e.getMessage();
            }
        }

        @JavascriptInterface public void clearWebStorage() {
            ui.post(() -> WebStorage.getInstance().deleteAllData());
        }

        @JavascriptInterface public void exitApp() { ui.post(MainActivity.this::wipeAndExit); }
    }
}
