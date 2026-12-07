package vn.minhcell.goian;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/**
 * Giữ app chạy nền để vẫn nhận được cuộc gọi / tin nhắn khi đã đóng giao diện.
 * Không lưu dữ liệu gì. Chỉ nút ⏻ "Thoát & xóa" trong app mới tắt hẳn.
 */
public class OnlineService extends Service {
    static final String CH = "goian_online";
    final Handler h = new Handler(Looper.getMainLooper());
    final Runnable tick = new Runnable() {
        @Override public void run() {
            // Đánh thức JS để giữ kết nối tổng đài (Android hãm hẹn giờ của trang chạy nền)
            MainActivity.js("window.keepAlive&&keepAlive()");
            h.postDelayed(this, 20000);
        }
    };

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        MainActivity.createChannels(this);
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder nb = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        Notification n = nb.setSmallIcon(android.R.drawable.presence_online)
                .setContentTitle("Gọi Mã Hóa đang trực tuyến")
                .setContentText("Mở app → ⏻ để tắt hẳn")
                .setContentIntent(pi)
                .setOngoing(true)
                .build();
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(1, n);
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        // Hệ thống khởi động lại dịch vụ sau khi dọn bộ nhớ → dựng lại app chạy nền
        if (MainActivity.sWeb == null) {
            try {
                MainActivity.sCtx = new MutableContextWrapper(getApplicationContext());
                MainActivity.sWeb = MainActivity.buildWeb(MainActivity.sCtx, getApplicationContext());
                MainActivity.sWeb.loadUrl(MainActivity.URL);
            } catch (Exception ignored) { }
        }
        h.removeCallbacks(tick);
        h.postDelayed(tick, 20000);
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Vuốt app khỏi đa nhiệm: KHÔNG tắt, tiếp tục chạy nền để nhận cuộc gọi/tin nhắn
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() { h.removeCallbacks(tick); super.onDestroy(); }

    @Override public IBinder onBind(Intent i) { return null; }
}
