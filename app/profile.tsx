// app/profile.tsx
import { decode as decodeBase64 } from 'base64-arraybuffer';
import * as FileSystem from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { getDeviceId } from '../src/lib/device';
import { ensureProfile, updateProfile, type Profile } from '../src/lib/profile';
import { supabase } from '../src/lib/supabase';


// Append a cache-buster like ?v=TIMESTAMP (or updated_at) without mutating the stored URL
function withCache(url: string | null | undefined, stamp?: string | number) {
  if (!url) return null;
  const s = stamp ?? Date.now();
  return `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(String(s))}`;
}


const DOW = [
  { key: 'sun', label: 'S' },
  { key: 'mon', label: 'M' },
  { key: 'tue', label: 'T' },
  { key: 'wed', label: 'W' },
  { key: 'thu', label: 'T' },
  { key: 'fri', label: 'F' },
  { key: 'sat', label: 'S' },
] as const;

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // current editable state
  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [notifyNewGame, setNotifyNewGame] = useState(true);
  const [notifyChat, setNotifyChat] = useState(true);
  const [muteDays, setMuteDays] = useState<string[]>([]);
  const [snoozeDays, setSnoozeDays] = useState<string>(''); // numeric text input

  // snapshot of what we loaded, so we can tell if anything changed
  const [original, setOriginal] = useState<Profile | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const p = await ensureProfile();
        setOriginal(p);
        setDisplayName(p.display_name ?? 'Player');
        setAvatarUrl(p.avatar_url ? `${p.avatar_url}?v=${p.updated_at ?? Date.now()}` : null);
        setNotifyNewGame(p.notify_new_game);
        setNotifyChat(p.notify_chat);
        setMuteDays(p.mute_days ?? []);
        // if snooze is in the future, show remaining whole days
        if (p.snooze_until) {
          const msLeft = new Date(p.snooze_until).getTime() - Date.now();
          if (msLeft > 0) setSnoozeDays(String(Math.ceil(msLeft / (24 * 60 * 60 * 1000))));
        }
      } catch (e: any) {
        Alert.alert('Load failed', e.message ?? 'Unknown error');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const isDirty = useMemo(() => {
    if (!original) return false;
    const name = displayName.trim() || 'Player';
    const aurl = avatarUrl ?? null;
    const md = [...muteDays].sort().join(',');
    const md0 = [...(original.mute_days ?? [])].sort().join(',');
    const snoozeTarget =
      snoozeDays && Number(snoozeDays) > 0
        ? new Date(Date.now() + Number(snoozeDays) * 24 * 60 * 60 * 1000).toISOString()
        : null;
    const snooze0 = original.snooze_until ?? null;

    return (
      name !== (original.display_name ?? 'Player') ||
      aurl !== (original.avatar_url ?? null) ||
      notifyNewGame !== original.notify_new_game ||
      notifyChat !== original.notify_chat ||
      md !== md0 ||
      // Only treat as dirty if the “days” implies a different snooze target than stored
      ((snoozeTarget && !snooze0) ||
        (!snoozeTarget && !!snooze0) ||
        (snoozeTarget && snooze0 && new Date(snoozeTarget).toDateString() !== new Date(snooze0).toDateString()))
    );
  }, [original, displayName, avatarUrl, notifyNewGame, notifyChat, muteDays, snoozeDays]);

  function toggleDay(key: string) {
    setMuteDays((prev) =>
      prev.includes(key) ? prev.filter((d) => d !== key) : [...prev, key]
    );
  }

  async function pickAvatar() {
  try {
    // Ask for permission
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (perm.status !== 'granted') {
      Alert.alert('Permission needed', 'Please allow photo access to pick an avatar.');
      return;
    }

    // Open gallery (version-agnostic mediaTypes)
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes:
        // new API
        (ImagePicker as any).MediaType?.Images ??
        // fallback to old enum if present
        (ImagePicker as any).MediaTypeOptions?.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });

    if (result.canceled) return;
    const asset = result.assets?.[0];
    if (!asset?.uri) return;

    // Convert to JPEG so browsers (and Chrome) can render it
    const manipulated = await ImageManipulator.manipulateAsync(
      asset.uri,
      [{ resize: { width: 512 } }],
      { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG }
    );

    // Blob for upload
    const jpegBlob = await (await fetch(manipulated.uri)).blob();

    // ----- Upload to Supabase Storage (robust on iOS/Android/Web) -----
const devId = await getDeviceId();

// Determine extension + contentType
const extGuess =
  (asset.fileName?.split('.').pop()?.toLowerCase()) ||
  (asset.uri.split('.').pop()?.toLowerCase()) ||
  'jpg';

const contentType =
  (asset as any).mimeType ||
  (extGuess === 'png' ? 'image/png' :
   extGuess === 'heic' ? 'image/heic' :
   'image/jpeg');

const key = `${devId}/${Date.now()}.${extGuess === 'png' ? 'png' : extGuess === 'heic' ? 'heic' : 'jpg'}`;

let arrayBuffer: ArrayBuffer;

if (Platform.OS === 'web') {
  // Web can fetch() blobs directly
  const blob = await (await fetch(asset.uri)).blob();
  arrayBuffer = await blob.arrayBuffer();
} else {
  // Native (iOS/Android): read the file reliably, even for ph:// and content://
  const info = await FileSystem.getInfoAsync(asset.uri);
  console.log('[avatar] local file info', info);

  const base64 = await FileSystem.readAsStringAsync(asset.uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  console.log('[avatar] base64 length', base64.length);

  arrayBuffer = decodeBase64(base64);
}

console.log('[avatar] uploading to', key, 'contentType=', contentType);

const { error: upErr } = await supabase.storage
  .from('avatars')
  .upload(key, arrayBuffer, {
    contentType,
    upsert: true,
    cacheControl: '3600',
  });

if (upErr) {
  console.log('[avatar] upload error', upErr);
  throw upErr;
}

// Build a public URL, then show it with cache-bust in the UI
const { data: pub } = supabase.storage.from('avatars').getPublicUrl(key);
const publicUrl = pub.publicUrl;
console.log('[avatar] publicUrl', publicUrl);

// Warm the cache and display it immediately
try { Image.prefetch(publicUrl); } catch {}

const bust = (u: string) => `${u}${u.includes('?') ? '&' : '?'}v=${Date.now()}`;
setAvatarUrl(bust(publicUrl));

// Persist clean URL in your profile row
await updateProfile({ avatar_url: publicUrl });

// (optional) Log server sees real bytes
try {
  const ping = await fetch(publicUrl);
  console.log('[avatar] GET', ping.status, ping.headers.get('content-type'), 'len=', ping.headers.get('content-length'));
} catch (e) {
  console.log('[avatar] GET failed', e);
}


    Toast.show({ type: 'success', text1: 'Avatar updated!' });
  } catch (e: any) {
    Alert.alert('Avatar upload failed', e.message ?? 'Unknown error');
  }
}



  async function save() {
    // If nothing changed, just go back (your #4)
    if (!isDirty) {
      router.back();
      return;
    }

    try {
      setSaving(true);

      const payload: Partial<Profile> = {
        display_name: displayName.trim() || 'Player',
        notify_new_game: notifyNewGame,
        notify_chat: notifyChat,
        mute_days: muteDays,
      };

      // translate “Don’t Alert (days)” -> snooze_until timestamp (or clear)
      const days = Number(snoozeDays);
      payload.snooze_until =
        days > 0
          ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
          : null;

      // If avatarUrl has ?v= cache-buster, strip it before save
      if (avatarUrl) payload.avatar_url = avatarUrl.split('?')[0];

      await updateProfile(payload);

      Toast.show({ type: 'success', text1: 'Saved' });
      router.back();
    } catch (e: any) {
      Alert.alert('Save failed', e.message ?? 'Unknown error');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <View style={[styles.center, { paddingTop: insets.top + 12 }]}>
        <Text>Loading…</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: '#fff' }}
      contentContainerStyle={[styles.container, { paddingTop: insets.top + 12 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>Your Profile</Text>

      <View style={styles.avatarRow}>
  {avatarUrl ? (
    <Image
      key={avatarUrl}                         // forces re-render when URL changes
      source={{ uri: avatarUrl }}
      style={styles.avatar}
      onError={(e) => {
        console.log('[avatar] <Image> error', e?.nativeEvent?.error);
        Toast.show({ type: 'error', text1: 'Could not display avatar' });
      }}
    />
  ) : (
    <View style={[styles.avatar, styles.avatarPlaceholder]}>
      <Text style={{ color: '#777' }}>No Avatar</Text>
    </View>
  )}

  <Pressable onPress={pickAvatar} style={styles.outlineBtn} accessibilityRole="button">
    <Text style={styles.outlineBtnText}>{avatarUrl ? 'Change Photo' : 'Add Photo'}</Text>
  </Pressable>
</View>


      <Text style={styles.label}>Display Name</Text>
      <TextInput
        style={styles.input}
        value={displayName}
        onChangeText={setDisplayName}
        placeholder="Your name"
      />

      <Text style={[styles.sectionTitle, { marginTop: 16 }]}>Notifications</Text>

      {/* New Game alerts with schedule */}
      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>New Game alerts</Text>
        <Switch value={notifyNewGame} onValueChange={setNotifyNewGame} />
      </View>

      {/* Day-of-week mutes */}
      <Text style={[styles.smallLabel, { marginTop: 8 }]}>Mute on days</Text>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
        {DOW.map((d) => {
          const on = muteDays.includes(d.key);
          return (
            <Pressable
              key={d.key}
              onPress={() => toggleDay(d.key)}
              style={[
                styles.dayPill,
                on && { backgroundColor: '#007AFF' },
              ]}
            >
              <Text style={[styles.dayPillText, on && { color: '#fff' }]}>{d.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {/* Temporary snooze */}
      <Text style={[styles.smallLabel, { marginTop: 10 }]}>Don’t Alert (days)</Text>
      <TextInput
        style={[styles.input, { width: 120 }]}
        keyboardType="number-pad"
        value={snoozeDays}
        onChangeText={setSnoozeDays}
        placeholder="0"
      />

      {/* Chat */}
      <View style={[styles.switchRow, { marginTop: 12 }]}>
        <Text style={styles.switchLabel}>Chat message alerts</Text>
        <Switch value={notifyChat} onValueChange={setNotifyChat} />
      </View>

      <Pressable
        onPress={save}
        style={[styles.saveBtn, { opacity: saving ? 0.6 : 1 }]}
        disabled={saving}
        accessibilityRole="button"
      >
        <Text style={styles.saveBtnText}>{isDirty ? (saving ? 'Saving…' : 'Save') : 'Back'}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  container: { paddingHorizontal: 16, paddingBottom: 24 },
  title: { fontSize: 22, fontWeight: '800', marginBottom: 12 },
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 },
  avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: '#eee' },
  avatarPlaceholder: { alignItems: 'center', justifyContent: 'center' },

  outlineBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#007AFF',
  },
  outlineBtnText: { color: '#007AFF', fontWeight: '700' },

  label: { marginTop: 12, fontWeight: '700' },
  smallLabel: { color: '#555', fontWeight: '600' },

  input: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 10,
    padding: 10,
    marginTop: 6,
    backgroundColor: '#fff',
  },

  sectionTitle: { fontWeight: '800', marginTop: 10 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  switchLabel: { fontSize: 16 },

  dayPill: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#ddd',
    backgroundColor: '#fafafa',
    minWidth: 36,
    alignItems: 'center',
  },
  dayPillText: { fontWeight: '700', color: '#111' },

  saveBtn: {
    marginTop: 16,
    backgroundColor: '#007AFF',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  saveBtnText: { color: '#fff', fontWeight: '800' },
});
