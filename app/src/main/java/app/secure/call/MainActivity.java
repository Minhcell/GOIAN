package app.secure.call;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.KeyguardManager;
import android.app.Person;
import android.content.ComponentName;
import org.json.JSONObject;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.content.res.AssetFileDescriptor;
import org.json.JSONArray;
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
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.ViewGroup;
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
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * WebView chứa toàn bộ app được giữ sống ở mức tiến trình (static).
 * Đóng giao diện (Back / vuốt khỏi đa nhiệm) → WebView vẫn chạy nền nhờ OnlineService,
 * vẫn nhận tin nhắn và cuộc gọi. Chỉ nút ⏻ "Thoát & xóa" mới tắt hẳn.
 */
public class MainActivity extends Activity {

    static final String CH_MSG = "c1";
    static final String CH_CALL = "c2";
    static final String CH_RING = "c5";
    static MediaPlayer ringPlayer;
    static final String ACT_ANSWER = "app.ANSWER";
    static final int REQ_PERM = 11;
    static final int REQ_FILE = 12;
    static final String URL = "https://appassets.androidplatform.net/assets/index.html";

    static WebView sWeb;
    static MutableContextWrapper sCtx;
    static MainActivity sAct;
    static volatile boolean sFg = false;
    static PermissionRequest pendingWebPerm;
    static ValueCallback<Uri[]> fileCb;
    static PowerManager.WakeLock callLock;
    static WifiManager.MulticastLock mcLock;
    static final Handler ui = new Handler(Looper.getMainLooper());
    boolean exiting = false;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        sAct = this;
        createChannels(this);
        askBasicPermissions();
        askBatteryWhitelist();
        if (mcLock == null) {
            try {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                mcLock = wm.createMulticastLock("m");
                mcLock.setReferenceCounted(false);
                mcLock.acquire();
            } catch (Exception ignored) { }
        }
        if (sWeb == null) {
            sCtx = new MutableContextWrapper(this);
            sWeb = buildWeb(sCtx, getApplicationContext());
            sWeb.loadUrl(URL);
        } else {
            sCtx.setBaseContext(this);
            ViewGroup p = (ViewGroup) sWeb.getParent();
            if (p != null) p.removeView(sWeb);
        }
        setContentView(sWeb);
        startOnlineService(this);
        askFullScreenPermission();
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    void handleIntent(Intent i) {
        if (i != null && ACT_ANSWER.equals(i.getAction())) {
            i.setAction(null);
            cancelNotifications(this);
            ui.postDelayed(() -> js("window.acceptIncoming&&acceptIncoming()"), 400);
        }
    }

    /** Android 14+: cần quyền hiện cuộc gọi toàn màn hình trên màn hình khóa */
    void askFullScreenPermission() {
        if (Build.VERSION.SDK_INT < 34) return;
        try {
            NotificationManager nm = getSystemService(NotificationManager.class);
            SharedPreferences sp = getSharedPreferences("app", MODE_PRIVATE);
            if (!nm.canUseFullScreenIntent() && sp.getInt("fsAsk", 0) < 2) {
                sp.edit().putInt("fsAsk", sp.getInt("fsAsk", 0) + 1).apply();
                startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName())));
            }
        } catch (Exception ignored) { }
    }

    @SuppressLint("SetJavaScriptEnabled")
    static WebView buildWeb(Context ctx, Context app) {
        WebView web = new WebView(ctx);
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(app))
                .addPathHandler("/rt/", new WebViewAssetLoader.InternalStoragePathHandler(app, new File(app.getFilesDir(), "rt")))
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
                return !"appassets.androidplatform.net".equals(r.getUrl().getHost());
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                ui.post(() -> {
                    List<String> need = new ArrayList<>();
                    for (String r : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && !has(app, Manifest.permission.RECORD_AUDIO))
                            need.add(Manifest.permission.RECORD_AUDIO);
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && !has(app, Manifest.permission.CAMERA))
                            need.add(Manifest.permission.CAMERA);
                    }
                    if (need.isEmpty() || Build.VERSION.SDK_INT < 23) {
                        request.grant(request.getResources());
                    } else if (sAct != null) {
                        pendingWebPerm = request;
                        sAct.requestPermissions(need.toArray(new String[0]), REQ_PERM);
                    } else {
                        request.deny();
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (sAct == null) return false;
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    sAct.startActivityForResult(Intent.createChooser(i, "Chọn ảnh / file"), REQ_FILE);
                } catch (Exception e) {
                    fileCb = null;
                    return false;
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(app), "Android");
        return web;
    }

    static boolean has(Context c, String p) {
        return Build.VERSION.SDK_INT < 23 || c.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED;
    }

    void askBasicPermissions() {
        if (Build.VERSION.SDK_INT < 23) return;
        List<String> need = new ArrayList<>();
        if (!has(this, Manifest.permission.RECORD_AUDIO)) need.add(Manifest.permission.RECORD_AUDIO);
        if (!has(this, Manifest.permission.CAMERA)) need.add(Manifest.permission.CAMERA);
        if (Build.VERSION.SDK_INT >= 33 && !has(this, Manifest.permission.POST_NOTIFICATIONS))
            need.add(Manifest.permission.POST_NOTIFICATIONS);
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), 10);
    }

    /** Xin bỏ tối ưu pin để Android không cắt mạng của app khi màn hình tắt */
    void askBatteryWhitelist() {
        if (Build.VERSION.SDK_INT < 23) return;
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            SharedPreferences sp = getSharedPreferences("app", MODE_PRIVATE);
            if (!pm.isIgnoringBatteryOptimizations(getPackageName()) && sp.getInt("batAsk", 0) < 2) {
                sp.edit().putInt("batAsk", sp.getInt("batAsk", 0) + 1).apply();
                @SuppressLint("BatteryLife")
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()));
                startActivity(i);
            }
        } catch (Exception ignored) { }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == REQ_PERM && pendingWebPerm != null) {
            List<String> ok = new ArrayList<>();
            for (String r : pendingWebPerm.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && has(this, Manifest.permission.RECORD_AUDIO)) ok.add(r);
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && has(this, Manifest.permission.CAMERA)) ok.add(r);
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

    static void createChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        NotificationChannel m = new NotificationChannel(CH_MSG, "Tin nhắn", NotificationManager.IMPORTANCE_HIGH);
        m.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(m);
        NotificationChannel c = new NotificationChannel(CH_CALL, "Cuộc gọi đến", NotificationManager.IMPORTANCE_HIGH);
        c.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        c.enableVibration(true);
        c.setVibrationPattern(new long[]{0, 800, 600, 800, 600, 800});
        nm.createNotificationChannel(c);
        try { nm.deleteNotificationChannel("c4"); } catch (Exception ignored) { }
        NotificationChannel r = new NotificationChannel(CH_RING, "Cuộc gọi đến", NotificationManager.IMPORTANCE_HIGH);
        r.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        r.enableVibration(false);
        r.setSound(null, null); // chuông do app tự phát theo nhạc chuông đã chọn
        nm.createNotificationChannel(r);
        NotificationChannel o = new NotificationChannel(OnlineService.CH, "Trạng thái trực tuyến", NotificationManager.IMPORTANCE_MIN);
        o.setShowBadge(false);
        nm.createNotificationChannel(o);
    }

    static void startOnlineService(Context ctx) {
        try {
            Intent i = new Intent(ctx, OnlineService.class);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
        } catch (Exception ignored) { }
    }

    static void js(String code) { if (sWeb != null) ui.post(() -> { if (sWeb != null) sWeb.evaluateJavascript(code, null); }); }

    @Override protected void onResume() {
        super.onResume();
        sAct = this; sFg = true;
        cancelNotifications(this);
        js("window.onAppForeground&&onAppForeground()");
    }

    @Override protected void onPause() { super.onPause(); sFg = false; }

    @Override protected void onStop() {
        super.onStop();
        js("window.onAppBackground&&onAppBackground()");
    }

    @Override
    public void onBackPressed() {
        if (sWeb == null) { super.onBackPressed(); return; }
        sWeb.evaluateJavascript("window.handleBack?handleBack():false", v -> {
            if (!"true".equals(v)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onDestroy() {
        // Giao diện đóng nhưng WebView vẫn sống trong tiến trình (chạy nền)
        if (sWeb != null && !exiting) {
            ViewGroup p = (ViewGroup) sWeb.getParent();
            if (p != null) p.removeView(sWeb);
            if (sCtx != null) sCtx.setBaseContext(getApplicationContext());
        }
        if (sAct == this) sAct = null;
        super.onDestroy();
    }

    static void cancelNotifications(Context c) {
        NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE);
        nm.cancel(100);
        nm.cancel(101);
        stopRingStatic(c);
    }

    static String sRingId = "sys";

    static void stopRingStatic(Context c) {
        try { if (ringPlayer != null) { ringPlayer.stop(); ringPlayer.release(); } } catch (Exception ignored) { }
        ringPlayer = null;
        try { ((Vibrator) c.getSystemService(VIBRATOR_SERVICE)).cancel(); } catch (Exception ignored) { }
    }

    /** Phát âm thanh: kind 0 = nhạc chuông cuộc gọi đến, 1 = tiếng chờ của người gọi */
    static void startPlayer(Context app, String id, int kind) {
        stopRingStatic(app);
        AudioManager am = (AudioManager) app.getSystemService(AUDIO_SERVICE);
        if (kind == 0) {
            int mode = am.getRingerMode();
            if (mode != AudioManager.RINGER_MODE_SILENT) {
                Vibrator v = (Vibrator) app.getSystemService(VIBRATOR_SERVICE);
                long[] pat = {0, 900, 700};
                if (v != null) {
                    if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pat, 0)); else v.vibrate(pat, 0);
                }
            }
            if (mode != AudioManager.RINGER_MODE_NORMAL) return; // máy đang im lặng / rung: không phát chuông
        }
        try {
            MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(kind == 1 ? AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING : AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(kind == 1 ? AudioAttributes.CONTENT_TYPE_SONIFICATION : AudioAttributes.CONTENT_TYPE_MUSIC).build());
            if (id == null || id.isEmpty() || "sys".equals(id)) {
                mp.setDataSource(app, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
            } else if (id.startsWith("t:")) {
                AssetFileDescriptor fd = app.getAssets().openFd("tones/" + id.substring(2).replaceAll("[^a-z0-9]", "") + ".wav");
                mp.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
                fd.close();
            } else if (id.startsWith("f:")) {
                File f = new File(new File(app.getFilesDir(), "rt"), id.substring(2).replaceAll("[/\\]", ""));
                if (!f.exists()) { startPlayer(app, "sys", kind); return; }
                mp.setDataSource(f.getAbsolutePath());
            } else {
                mp.setDataSource(app, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
            }
            mp.setLooping(kind != 2);
            mp.prepare();
            mp.start();
            ringPlayer = mp;
        } catch (Exception e) {
            if (!"sys".equals(id) && kind != 1) startPlayer(app, "sys", kind);
        }
    }

    static void wipeAndExit(Context app) {
        try { app.stopService(new Intent(app, OnlineService.class)); } catch (Exception ignored) { }
        cancelNotifications(app);
        AudioManager am = (AudioManager) app.getSystemService(AUDIO_SERVICE);
        am.setMode(AudioManager.MODE_NORMAL);
        am.setSpeakerphoneOn(false);
        if (sWeb != null) {
            sWeb.clearCache(true);
            sWeb.clearHistory();
            sWeb.clearFormData();
            sWeb.stopLoading();
            sWeb.loadUrl("about:blank");
            ViewGroup p = (ViewGroup) sWeb.getParent();
            if (p != null) p.removeView(sWeb);
            sWeb.destroy();
            sWeb = null;
        }
        try { CookieManager.getInstance().removeAllCookies(null); } catch (Exception ignored) { }
        deleteDir(app.getCacheDir());
        deleteDir(app.getCodeCacheDir());
        File wv = new File(app.getApplicationInfo().dataDir, "app_webview");
        deleteDir(new File(wv, "Default/Service Worker"));
        deleteDir(new File(wv, "Default/GPUCache"));
        deleteDir(new File(wv, "Default/blob_storage"));
        if (sAct != null) { sAct.exiting = true; sAct.finishAndRemoveTask(); }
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

    /* Kho bí mật: AES-256-GCM, khóa nằm trong Android Keystore (không xuất ra được, gỡ app là mất) */
    static SecretKey secretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias("k1")) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder("k1", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build());
            kg.generateKey();
        }
        return (SecretKey) ks.getKey("k1", null);
    }

    static class Bridge {
        final Context app;
        Bridge(Context app) { this.app = app; }
        SharedPreferences store() { return app.getSharedPreferences("gs", MODE_PRIVATE); }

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

        @JavascriptInterface public String getDeviceId() {
            try {
                String a = Settings.Secure.getString(app.getContentResolver(), Settings.Secure.ANDROID_ID);
                if (a == null) return "";
                a = a.replaceAll("[^0-9a-fA-F]", "");
                if (a.length() > 16) a = a.substring(0, 16);
                while (a.length() < 16) a = "0" + a;
                return a.toUpperCase();
            } catch (Exception e) { return ""; }
        }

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

        @JavascriptInterface public boolean isForeground() { return sFg && sAct != null; }

        @JavascriptInterface public void copy(String t) {
            ui.post(() -> {
                ClipboardManager cm = (ClipboardManager) app.getSystemService(Context.CLIPBOARD_SERVICE);
                cm.setPrimaryClip(ClipData.newPlainText("so", t));
            });
        }

        @JavascriptInterface public void notify(String title, String text, boolean isCall) {
            boolean fg = sFg && sAct != null;
            if (fg && !isCall) return;
            Intent i = new Intent(app, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            PendingIntent pi = PendingIntent.getActivity(app, isCall ? 2 : 1, i,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder nb = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(app, isCall ? CH_CALL : CH_MSG)
                    : new Notification.Builder(app);
            nb.setSmallIcon(android.R.drawable.sym_action_chat)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .setVisibility(Notification.VISIBILITY_PRIVATE);
            if (Build.VERSION.SDK_INT < 26) nb.setPriority(Notification.PRIORITY_MAX).setDefaults(Notification.DEFAULT_ALL);
            if (isCall) nb.setCategory(Notification.CATEGORY_CALL).setFullScreenIntent(pi, true).setOngoing(true);
            try {
                ((NotificationManager) app.getSystemService(NOTIFICATION_SERVICE)).notify(isCall ? 101 : 100, nb.build());
            } catch (Exception ignored) { }
        }

        /** Cuộc gọi đến khi app chạy nền / máy khóa: giao diện cuộc gọi của Android (Nghe / Từ chối), chuông lặp */
        @JavascriptInterface public void notifyCall(String name, boolean video, String ringId) {
            if (ringId != null && !ringId.isEmpty()) sRingId = ringId;
            Intent open = new Intent(app, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            PendingIntent full = PendingIntent.getActivity(app, 2, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Intent ans = new Intent(app, MainActivity.class).setAction(ACT_ANSWER);
            ans.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            PendingIntent answer = PendingIntent.getActivity(app, 3, ans, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            PendingIntent decline = PendingIntent.getBroadcast(app, 4, new Intent(app, CallActionReceiver.class).setAction(CallActionReceiver.DECLINE),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            String title = (video ? "Cuộc gọi video mã hóa" : "Cuộc gọi mã hóa");
            Notification.Builder nb = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(app, CH_RING) : new Notification.Builder(app);
            nb.setSmallIcon(android.R.drawable.sym_call_incoming)
                    .setContentTitle(name)
                    .setContentText(title)
                    .setCategory(Notification.CATEGORY_CALL)
                    .setVisibility(Notification.VISIBILITY_PUBLIC)
                    .setOngoing(true)
                    .setAutoCancel(false)
                    .setContentIntent(full)
                    .setFullScreenIntent(full, true);
            if (Build.VERSION.SDK_INT < 26) nb.setPriority(Notification.PRIORITY_MAX).setDefaults(Notification.DEFAULT_VIBRATE)
                    .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
            if (Build.VERSION.SDK_INT >= 31) {
                Person caller = new Person.Builder().setName(name).setImportant(true).build();
                nb.setStyle(Notification.CallStyle.forIncomingCall(caller, decline, answer));
            } else {
                nb.addAction(new Notification.Action.Builder(null, "Từ chối", decline).build());
                nb.addAction(new Notification.Action.Builder(null, "Nghe", answer).build());
            }
            Notification n = nb.build();
            try { ((NotificationManager) app.getSystemService(NOTIFICATION_SERVICE)).notify(101, n); } catch (Exception ignored) { }
            playRing(sRingId);
            // Đánh thức màn hình
            try {
                PowerManager pm = (PowerManager) app.getSystemService(POWER_SERVICE);
                @SuppressWarnings("deprecation")
                PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE, "a:ring");
                wl.acquire(15000);
            } catch (Exception ignored) { }
            // Tự bật giao diện cuộc gọi (Vivo/Xiaomi/Oppo hay chặn thông báo nổi & toàn màn hình).
            // Android 10+ chỉ cho phép khi app có quyền "Hiển thị trên ứng dụng khác".
            ui.postDelayed(() -> {
                try {
                    if (!(sFg && sAct != null)) app.startActivity(open);
                } catch (Exception ignored) { }
            }, 300);
        }

        /** Trạng thái các quyền cần cho cuộc gọi đến */
        @JavascriptInterface public String permStatus() {
            JSONObject o = new JSONObject();
            try {
                NotificationManager nm = (NotificationManager) app.getSystemService(NOTIFICATION_SERVICE);
                o.put("overlay", Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(app));
                o.put("notif", Build.VERSION.SDK_INT < 24 || nm.areNotificationsEnabled());
                o.put("fullscreen", Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent());
                PowerManager pm = (PowerManager) app.getSystemService(POWER_SERVICE);
                o.put("battery", Build.VERSION.SDK_INT < 23 || pm.isIgnoringBatteryOptimizations(app.getPackageName()));
                boolean ring = true;
                if (Build.VERSION.SDK_INT >= 26) {
                    NotificationChannel ch = nm.getNotificationChannel(CH_RING);
                    ring = ch != null && ch.getImportance() >= NotificationManager.IMPORTANCE_HIGH;
                }
                o.put("ring", ring);
                o.put("brand", (Build.MANUFACTURER + "").toLowerCase());
            } catch (Exception ignored) { }
            return o.toString();
        }

        /** Mở đúng trang cài đặt cho từng quyền (kèm trang riêng của Vivo, Xiaomi, Oppo/Realme, Huawei, Samsung) */
        @JavascriptInterface public void openPerm(String kind) {
            ui.post(() -> {
                Context c = sAct != null ? sAct : app;
                String pkg = app.getPackageName();
                List<Intent> tries = new ArrayList<>();
                switch (kind) {
                    case "overlay":
                        tries.add(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + pkg)));
                        break;
                    case "fullscreen":
                        if (Build.VERSION.SDK_INT >= 34) tries.add(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + pkg)));
                        break;
                    case "battery":
                        tries.add(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + pkg)));
                        tries.add(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                        break;
                    case "ring":
                        if (Build.VERSION.SDK_INT >= 26) tries.add(new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, pkg).putExtra(Settings.EXTRA_CHANNEL_ID, CH_RING));
                        // fallthrough sang trang thông báo của app
                    case "notif":
                        if (Build.VERSION.SDK_INT >= 26) tries.add(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg));
                        break;
                    case "vendor":
                        // Vivo: quyền riêng (hiện trên màn hình khóa, bật cửa sổ khi chạy nền, tự khởi chạy)
                        tries.add(new Intent().setComponent(new ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.SoftPermissionDetailActivity")).putExtra("packagename", pkg));
                        tries.add(new Intent().setComponent(new ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")));
                        tries.add(new Intent().setComponent(new ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.SoftwareManagerActivity")));
                        // Xiaomi / Redmi / POCO
                        tries.add(new Intent("miui.intent.action.APP_PERM_EDITOR").setClassName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity").putExtra("extra_pkgname", pkg));
                        tries.add(new Intent().setComponent(new ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")));
                        // Oppo / Realme / OnePlus
                        tries.add(new Intent().setComponent(new ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.PermissionManagerActivity")));
                        tries.add(new Intent().setComponent(new ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity")));
                        tries.add(new Intent().setComponent(new ComponentName("com.oplus.safecenter", "com.oplus.safecenter.startupapp.StartupAppListActivity")));
                        // Huawei / Honor
                        tries.add(new Intent().setComponent(new ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")));
                        break;
                }
                tries.add(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg)));
                for (Intent i : tries) {
                    try {
                        if (!(c instanceof Activity)) i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        c.startActivity(i);
                        return;
                    } catch (Exception ignored) { }
                }
            });
        }

        /** Hết cuộc gọi: nếu máy đang khóa thì trả về màn hình khóa */
        @JavascriptInterface public void callEnded() {
            ui.post(() -> {
                cancelNotifications(app);
                try {
                    KeyguardManager km = (KeyguardManager) app.getSystemService(KEYGUARD_SERVICE);
                    if (km != null && km.isKeyguardLocked() && sAct != null) sAct.moveTaskToBack(true);
                } catch (Exception ignored) { }
            });
        }

        @JavascriptInterface public void cancelNotify() { ui.post(() -> cancelNotifications(app)); }

        /* ---- nhạc chuông ---- */
        @JavascriptInterface public void setRing(String id) { sRingId = id == null ? "sys" : id; }
        @JavascriptInterface public void playRing(String id) { ui.post(() -> startPlayer(app, id, 0)); }
        @JavascriptInterface public void previewRing(String id) {
            ui.post(() -> {
                startPlayer(app, id, 2);
                ui.postDelayed(() -> stopRingStatic(app), 8000);
            });
        }
        @JavascriptInterface public void playRingback() { ui.post(() -> startPlayer(app, "t:ringback", 1)); }
        @JavascriptInterface public void stopRing() { ui.post(() -> stopRingStatic(app)); }

        /** Lưu nhạc chuông người dùng chọn vào vùng riêng của app (gỡ app là mất) */
        @JavascriptInterface public String addRingtone(String name, String b64) {
            try {
                byte[] data = Base64.decode(b64, Base64.DEFAULT);
                if (data.length > 20 * 1024 * 1024) return "";
                File dir = new File(app.getFilesDir(), "rt"); dir.mkdirs();
                String ext = name.contains(".") ? name.substring(name.lastIndexOf('.')).toLowerCase().replaceAll("[^.a-z0-9]", "") : ".mp3";
                String id = Long.toString(System.currentTimeMillis(), 36) + ext;
                try (FileOutputStream fo = new FileOutputStream(new File(dir, id))) { fo.write(data); }
                return id;
            } catch (Exception e) { return ""; }
        }
        @JavascriptInterface public void delRingtone(String id) {
            try { new File(new File(app.getFilesDir(), "rt"), id.replaceAll("[/\\]", "")).delete(); } catch (Exception ignored) { }
        }

        @JavascriptInterface public void vibrate(int ms) {
            Vibrator v = (Vibrator) app.getSystemService(VIBRATOR_SERVICE);
            if (v == null) return;
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            else v.vibrate(ms);
        }

        @JavascriptInterface public void setCallMode(boolean on) {
            ui.post(() -> {
                AudioManager am = (AudioManager) app.getSystemService(AUDIO_SERVICE);
                am.setMode(on ? AudioManager.MODE_IN_COMMUNICATION : AudioManager.MODE_NORMAL);
                if (!on) am.setSpeakerphoneOn(false);
                if (sAct != null) {
                    if (on) sAct.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else sAct.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
                if (on) {
                    if (callLock == null) {
                        PowerManager pm = (PowerManager) app.getSystemService(POWER_SERVICE);
                        callLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "a:call");
                    }
                    if (!callLock.isHeld()) callLock.acquire(4 * 60 * 60 * 1000L);
                } else if (callLock != null && callLock.isHeld()) callLock.release();
            });
        }

        @JavascriptInterface public void setSpeaker(boolean on) {
            ui.post(() -> ((AudioManager) app.getSystemService(AUDIO_SERVICE)).setSpeakerphoneOn(on));
        }

        @JavascriptInterface public String saveFile(String name, String mime, String b64) {
            try {
                byte[] data = Base64.decode(b64, Base64.DEFAULT);
                String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.MediaColumns.DISPLAY_NAME, safe);
                    cv.put(MediaStore.MediaColumns.MIME_TYPE, mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                    cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/GoiMaHoa");
                    Uri u = app.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (u == null) return "Lỗi: không tạo được file";
                    try (OutputStream os = app.getContentResolver().openOutputStream(u)) { os.write(data); }
                    return "Đã lưu vào Download/GoiMaHoa/" + safe;
                } else {
                    File dir = new File(app.getExternalFilesDir(null), "GoiMaHoa");
                    dir.mkdirs();
                    File f = new File(dir, safe);
                    try (FileOutputStream fo = new FileOutputStream(f)) { fo.write(data); }
                    return "Đã lưu vào " + f.getAbsolutePath();
                }
            } catch (Exception e) {
                return "Lỗi: " + e.getMessage();
            }
        }

        @JavascriptInterface public void clearWebStorage() { ui.post(() -> WebStorage.getInstance().deleteAllData()); }

        @JavascriptInterface public void exitApp() { ui.post(() -> wipeAndExit(app)); }
    }
}
