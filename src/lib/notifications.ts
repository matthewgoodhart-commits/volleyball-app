// src/lib/notifications.ts
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { getDeviceId } from './device';
import { supabase } from './supabase';

console.log('[push] ownership:', Constants.executionEnvironment);
console.log('[push] projectId (config):', Constants.expoConfig?.extra?.eas?.projectId);
console.log('[push] projectId (env):', process.env.EXPO_PUBLIC_EAS_PROJECT_ID);

Notifications.setNotificationHandler({
  handleNotification: async (): Promise<Notifications.NotificationBehavior> => ({
    shouldShowAlert: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
    // iOS-only fields must be booleans, not “maybe undefined”
    shouldShowBanner: Platform.OS === 'ios',
    shouldShowList: Platform.OS === 'ios',
  }),
});

// Detect when we’re inside Expo Go
const isExpoGo = Constants.executionEnvironment === 'StoreClient';

async function getExpoPushTokenSafe(): Promise<string | null> {
  try {
    // Read project id from env or app config
    const fromEnv = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
    const fromConfig = Constants?.expoConfig?.extra?.eas?.projectId as string | undefined;
    const projectId = fromEnv || fromConfig;

    // ⚠️ Guard: iOS + Expo Go needs a projectId. Without it, some versions crash.
    if (Platform.OS === 'ios' && isExpoGo && !projectId) {
      console.warn('[push] Skipping token fetch on iOS Expo Go (no EAS projectId)');
      return null;
    }

    if (projectId) {
      const res = await Notifications.getExpoPushTokenAsync({ projectId });
      return res.data ?? null;
    } else {
      const res = await Notifications.getExpoPushTokenAsync();
      return res.data ?? null;
    }
  } catch (e) {
    console.warn('[push] getExpoPushTokenAsync failed:', (e as Error)?.message ?? e);
    return null;
  }
}

export async function registerAndSavePushToken(): Promise<string | null> {
  // 🔒 Guard: iOS + Expo Go tends to crash if anything is odd.
  const isExpoGo = Constants.executionEnvironment === 'StoreClient';
  if (Platform.OS === 'ios' && isExpoGo) {
    console.log('[push] Skipping push registration on iOS Expo Go');
    return null;
  }

  if (Platform.OS === 'web' || !Device.isDevice) return null;

  // 1) permissions
  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;
  if (status !== 'granted') {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }
  if (status !== 'granted') return null;

  // 2) token (will work in Android & iOS production builds/dev clients)
  let token: string | null = null;
  try {
    // pull projectId from env or app.json extra.eas.projectId
    const fromEnv = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
    const fromConfig = Constants?.expoConfig?.extra?.eas?.projectId as string | undefined;
    const projectId = fromEnv || fromConfig;

    token = projectId
      ? (await Notifications.getExpoPushTokenAsync({ projectId })).data
      : (await Notifications.getExpoPushTokenAsync()).data;
  } catch (e) {
    console.warn('[push] getExpoPushTokenAsync failed:', (e as Error)?.message ?? e);
    return null; // bail gracefully instead of crashing
  }
  if (!token) return null;

  // 3) save to DB (choose your table/column)
  const deviceId = await getDeviceId();
  await supabase.from('notification_tokens')
    .upsert({ device_id: deviceId, expo_push_token: token }, { onConflict: 'device_id' });

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  return token;
}