package app.secure.call;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Nút "Từ chối" trên giao diện cuộc gọi đến của Android */
public class CallActionReceiver extends BroadcastReceiver {
    static final String DECLINE = "app.DECLINE";

    @Override
    public void onReceive(Context ctx, Intent i) {
        if (DECLINE.equals(i.getAction())) {
            MainActivity.cancelNotifications(ctx);
            MainActivity.js("window.rejectIncoming&&rejectIncoming()");
        }
    }
}
