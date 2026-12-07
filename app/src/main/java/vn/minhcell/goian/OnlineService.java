package vn.minhcell.goian;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/** Giữ tiến trình app sống khi chạy nền để vẫn nhận được cuộc gọi / tin nhắn. Không lưu dữ liệu gì. */
public class OnlineService extends Service {
    static final String CH = "goian_online";

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder nb = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        Notification n = nb.setSmallIcon(android.R.drawable.presence_online)
                .setContentTitle("Gọi Mã Hóa đang trực tuyến")
                .setContentText("Mở app → Thoát & xóa để tắt hẳn")
                .setContentIntent(pi)
                .setOngoing(true)
                .build();
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(1, n);
            }
        } catch (Exception e) {
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Vuốt bỏ app khỏi danh sách gần đây → tắt hẳn, dữ liệu trong RAM mất
        stopSelf();
        android.os.Process.killProcess(android.os.Process.myPid());
    }

    @Override public IBinder onBind(Intent i) { return null; }
}
