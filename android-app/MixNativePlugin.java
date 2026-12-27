package __PACKAGE__;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.messaging.FirebaseMessaging;

/** System notifications about messages and the background service. */
@CapacitorPlugin(
        name = "MixNative",
        permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class MixNativePlugin extends Plugin {

    static final String CHAT_EXTRA = "mixChatId";
    private static final String CHANNEL_SOUND = "mix_messages";
    private static final String CHANNEL_SILENT = "mix_messages_silent";
    static final int MESSAGE_ID = 2;

    static volatile boolean visible; // the app is on screen: push notifications are not needed

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        visible = true;
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        visible = false;
    }

    @PluginMethod
    public void pushToken(PluginCall call) {
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            if (task.isSuccessful()) {
                JSObject result = new JSObject();
                result.put("token", task.getResult());
                call.resolve(result);
            } else {
                call.reject("No push token");
            }
        });
    }

    @PluginMethod
    public void setPushUser(PluginCall call) {
        getContext().getSharedPreferences("mix_push", Context.MODE_PRIVATE)
                .edit().putString("uid", call.getString("uid", "")).apply();
        call.resolve();
    }

    @Override
    public void load() {
        visible = true;
        openFromIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        openFromIntent(intent);
    }

    private void openFromIntent(Intent intent) {
        String chatId = intent == null ? null : intent.getStringExtra(CHAT_EXTRA);
        if (chatId == null) return;
        intent.removeExtra(CHAT_EXTRA);
        JSObject data = new JSObject();
        data.put("chatId", chatId);
        notifyListeners("open", data, true);
    }

    private String currentStatus() {
        if (NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) return "granted";
        if (Build.VERSION.SDK_INT >= 33) {
            PermissionState state = getPermissionState("notifications");
            if (state == PermissionState.PROMPT || state == PermissionState.PROMPT_WITH_RATIONALE) return "default";
        }
        return "denied";
    }

    private void resolveStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("status", currentStatus());
        call.resolve(result);
    }

    @PluginMethod
    public void status(PluginCall call) {
        resolveStatus(call);
    }

    @PluginMethod
    public void ask(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && "default".equals(currentStatus())) {
            requestPermissionForAlias("notifications", call, "permissionDone");
        } else {
            resolveStatus(call);
        }
    }

    @PermissionCallback
    private void permissionDone(PluginCall call) {
        resolveStatus(call);
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        manager.createNotificationChannel(
                new NotificationChannel(CHANNEL_SOUND, "Сообщения", NotificationManager.IMPORTANCE_HIGH));
        NotificationChannel silent =
                new NotificationChannel(CHANNEL_SILENT, "Сообщения без звука", NotificationManager.IMPORTANCE_LOW);
        silent.setSound(null, null);
        manager.createNotificationChannel(silent);
    }

    @PluginMethod
    public void show(PluginCall call) {
        String chatId = call.getString("chatId", "");
        String title = call.getString("title", "Mix");
        String body = call.getString("body", "");
        boolean sound = Boolean.TRUE.equals(call.getBoolean("sound", true));
        Context context = getContext();
        createChannels();

        Intent intent = new Intent(context, getActivity().getClass());
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(CHAT_EXTRA, chatId);
        PendingIntent open = PendingIntent.getActivity(
                context, chatId.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder =
                new NotificationCompat.Builder(context, sound ? CHANNEL_SOUND : CHANNEL_SILENT)
                        .setSmallIcon(android.R.drawable.stat_notify_chat)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setContentIntent(open)
                        .setAutoCancel(true)
                        .setPriority(sound ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_LOW);
        if (sound) builder.setDefaults(NotificationCompat.DEFAULT_ALL);
        try {
            NotificationManagerCompat.from(context).notify(chatId, MESSAGE_ID, builder.build());
        } catch (SecurityException e) {
            call.reject("No notification permission");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        String chatId = call.getString("chatId", "");
        NotificationManagerCompat.from(getContext()).cancel(chatId, MESSAGE_ID);
        call.resolve();
    }

    @PluginMethod
    public void startBackground(PluginCall call) {
        try {
            Intent service = new Intent(getContext(), MixService.class);
            service.putExtra("call", Boolean.TRUE.equals(call.getBoolean("call", false)));
            ContextCompat.startForegroundService(getContext(), service);
            call.resolve();
        } catch (Exception e) {
            call.reject("Cannot start background service: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopBackground(PluginCall call) {
        getContext().stopService(new Intent(getContext(), MixService.class));
        call.resolve();
    }
}
