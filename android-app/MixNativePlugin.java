package __PACKAGE__;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSArray;

import java.io.File;
import java.io.InputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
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

    @PluginMethod
    public void authenticate(PluginCall call) {
        FragmentActivity activity = (FragmentActivity) getActivity();
        activity.runOnUiThread(() -> {
            BiometricPrompt prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            call.resolve();
                        }

                        @Override
                        public void onAuthenticationError(int code, CharSequence message) {
                            call.reject(message.toString());
                        }
                    });
            try {
                // The screen lock PIN works when the finger is not recognised
                prompt.authenticate(new BiometricPrompt.PromptInfo.Builder()
                        .setTitle("Mix")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK
                                | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                        .build());
            } catch (IllegalArgumentException e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void setLocked(PluginCall call) {
        getContext().getSharedPreferences("mix_push", Context.MODE_PRIVATE)
                .edit().putString("locked", call.getString("ids", "")).apply();
        call.resolve();
    }

    // Copies shared files to the cache: the source app gives access only for a short time
    private void shareFromIntent(Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        intent.setAction(Intent.ACTION_MAIN);
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri one = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (one != null) uris.add(one);
        } else {
            ArrayList<Uri> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (many != null) uris.addAll(many);
        }
        new Thread(() -> {
            JSArray files = new JSArray();
            int index = 0;
            for (Uri uri : uris) {
                // Only content from other apps: a file:// address could point to our own private data
                if (!"content".equals(uri.getScheme())) continue;
                String name = "file";
                try (Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
                    if (c != null && c.moveToFirst()) {
                        int column = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                        if (column >= 0 && c.getString(column) != null) name = new File(c.getString(column)).getName();
                    }
                }
                File dir = new File(getContext().getCacheDir(), "shared/" + System.currentTimeMillis() + "-" + index++);
                File target = new File(dir, name);
                try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                    if (!dir.mkdirs() && !dir.isDirectory()) continue;
                    try (OutputStream out = new FileOutputStream(target)) {
                        byte[] buffer = new byte[65536];
                        for (int n = in.read(buffer); n > 0; n = in.read(buffer)) out.write(buffer, 0, n);
                    }
                } catch (Exception e) {
                    continue;
                }
                JSObject file = new JSObject();
                file.put("path", Uri.fromFile(target).toString());
                file.put("name", name);
                String type = getContext().getContentResolver().getType(uri);
                file.put("type", type == null ? "application/octet-stream" : type);
                files.put(file);
            }
            JSObject data = new JSObject();
            data.put("text", text == null ? "" : text);
            data.put("files", files);
            notifyListeners("share", data, true);
        }).start();
    }

    @Override
    public void load() {
        shareFromIntent(getActivity().getIntent());
        visible = true;
        openFromIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        shareFromIntent(intent);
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
