import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import {
  DEFAULT_HYDRATION_PREFERENCES,
  parseHydrationPreferences,
  reminderHours,
  type HydrationPreferences,
} from "./hydration";
import { createSerialTaskQueue } from "./serial-task-queue";

const REMINDER_KEY_PREFIX = "obsidian.hydration.";
export const HYDRATION_REMINDER_MARKER = "obsidian-hydration";
const SOUND_CHANNEL_ID = "hydration-sound-on";
const SILENT_CHANNEL_ID = "hydration-sound-off";
const runNotificationTask = createSerialTaskQueue();

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function loadHydrationPreferences(userId: string): Promise<HydrationPreferences> {
  try {
    const raw = await SecureStore.getItemAsync(`${REMINDER_KEY_PREFIX}${userId}`);
    return raw ? parseHydrationPreferences(JSON.parse(raw)) : { ...DEFAULT_HYDRATION_PREFERENCES };
  } catch {
    return { ...DEFAULT_HYDRATION_PREFERENCES };
  }
}

export async function saveHydrationPreferences(userId: string, value: HydrationPreferences): Promise<HydrationPreferences> {
  const preferences = parseHydrationPreferences(value);
  await SecureStore.setItemAsync(`${REMINDER_KEY_PREFIX}${userId}`, JSON.stringify(preferences));
  return preferences;
}

export async function requestHydrationReminderPermission(notificationSoundEnabled = true): Promise<boolean> {
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(notificationSoundEnabled ? SOUND_CHANNEL_ID : SILENT_CHANNEL_ID, {
        name: "Hydration reminders",
        description: "Scheduled OBSIDIAN water reminders",
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0, 180, 90, 180],
        sound: notificationSoundEnabled ? "obsidian-water-drop.wav" : null,
        enableVibrate: true,
        enableLights: false,
        showBadge: false,
      });
    }
    let permission = await Notifications.getPermissionsAsync();
    if (permission.status !== "granted") permission = await Notifications.requestPermissionsAsync();
    return permission.status === "granted";
  } catch {
    return false;
  }
}

async function cancelHydrationRemindersNow(): Promise<void> {
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(scheduled
      .filter((item) => item.content.data?.feature === HYDRATION_REMINDER_MARKER)
      .map((item) => Notifications.cancelScheduledNotificationAsync(item.identifier)));
  } catch {
    // Notification services can be unavailable in previews; the app remains usable.
  }
}

export function cancelHydrationReminders(): Promise<void> {
  return runNotificationTask(cancelHydrationRemindersNow);
}

export function syncHydrationReminders(preferences: HydrationPreferences, totalMl: number, notificationSoundEnabled = true): Promise<boolean> {
  return runNotificationTask(async () => {
    await cancelHydrationRemindersNow();
    const hours = reminderHours(preferences, totalMl);
    if (!hours.length) return true;
    try {
      const permission = await Notifications.getPermissionsAsync();
      if (permission.status !== "granted") return false;
      const channelId = notificationSoundEnabled ? SOUND_CHANNEL_ID : SILENT_CHANNEL_ID;
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync(channelId, {
          name: "Hydration reminders",
          description: "Scheduled OBSIDIAN water reminders",
          importance: Notifications.AndroidImportance.DEFAULT,
          vibrationPattern: [0, 180, 90, 180],
          sound: notificationSoundEnabled ? "obsidian-water-drop.wav" : null,
          enableVibrate: true,
          enableLights: false,
          showBadge: false,
        });
      }
      await Notifications.setNotificationCategoryAsync("hydration", [{
        identifier: "OPEN_TRACKER",
        buttonTitle: "Open hydration tracker",
        options: { opensAppToForeground: true },
      }]);
      await Promise.all(hours.map((hour) => Notifications.scheduleNotificationAsync({
        content: {
          title: "OBSIDIAN",
          body: "Time to hydrate. Keep your performance on track. Drink a glass of water.",
          sound: notificationSoundEnabled ? "obsidian-water-drop.wav" : false,
          categoryIdentifier: "hydration",
          data: { feature: HYDRATION_REMINDER_MARKER, destination: "hydration" },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour,
          minute: 0,
          ...(Platform.OS === "android" ? { channelId } : {}),
        },
      })));
      return true;
    } catch {
      await cancelHydrationRemindersNow();
      return false;
    }
  });
}
