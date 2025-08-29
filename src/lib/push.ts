import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { getDeviceId } from './device';
import { supabase } from './supabase';

export async function registerAndSavePushToken() {
  // Ask permission
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') return null;

  // Get projectId robustly (works in Expo Go & builds)
  const projectId =
    Constants?.expoConfig?.extra?.eas?.projectId ??
    Constants?.easConfig?.projectId;

  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  const deviceId = await getDeviceId();

  // store it on your profile row; adjust filter to match how you link profile↔device
  await supabase
    .from('profiles')
    .update({ expo_push_token: token })
    .eq('device_id', deviceId); // or .eq('id', profile.id) if that’s what you use

  return token;
}
