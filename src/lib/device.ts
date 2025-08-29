// src/lib/device.ts
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'vb_device_id';

function randomId() {
  // d-<random>-<timestamp> for uniqueness; good enough for a device key
  return 'd-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
}

export async function getDeviceId(): Promise<string> {
  try {
    const cached = await AsyncStorage.getItem(KEY);
    if (cached) return cached;
  } catch {
    // ignore read errors; we'll generate
  }
  const id = randomId();
  try { await AsyncStorage.setItem(KEY, id); } catch {}
  return id;
}
