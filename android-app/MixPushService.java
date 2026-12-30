package __PACKAGE__;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/** Shows notifications for push messages, also when the app is closed. */
public class MixPushService extends FirebaseMessagingService {

    private static final String CALLS = "mix_calls";
    private static final String MESSAGES = "mix_messages";

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String chatId = data.get("chatId");
        String user = getSharedPreferences("mix_push", Context.MODE_PRIVATE).getString("uid", "");
        // Visible app shows messages and calls itself; a push for another account is ignored
        if (chatId == null || MixNativePlugin.visible || !user.equals(data.get("to"))) return;
        boolean call = "call".equals(data.get("type"));
        String locked = getSharedPreferences("mix_push", Context.MODE_PRIVATE).getString("locked", "");
        boolean hide = !call && java.util.Arrays.asList(locked.split(",")).contains(chatId);
        String body = hide ? "Новое сообщение" : data.get("body");

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel channel = new NotificationChannel(
                    call ? CALLS : MESSAGES, call ? "Звонки" : "Сообщения", NotificationManager.IMPORTANCE_HIGH);
            if (call) {
                Uri ringtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
                channel.setSound(ringtone, new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build());
                channel.setVibrationPattern(new long[] { 0, 800, 600, 800, 600, 800 });
                channel.enableVibration(true);
            }
            manager.createNotificationChannel(channel);
        }

        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(MixNativePlugin.CHAT_EXTRA, chatId);
        PendingIntent open = PendingIntent.getActivity(
                this, chatId.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, call ? CALLS : MESSAGES)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle(data.get("title"))
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setContentIntent(open)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(call ? NotificationCompat.CATEGORY_CALL : NotificationCompat.CATEGORY_MESSAGE);
        if (call) builder.setTimeoutAfter(45000);
        else builder.setDefaults(NotificationCompat.DEFAULT_ALL);
        try {
            NotificationManagerCompat.from(this).notify(chatId, MixNativePlugin.MESSAGE_ID, builder.build());
        } catch (SecurityException e) {
            // notifications are not allowed
        }
    }
}
