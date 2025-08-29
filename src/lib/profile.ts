// src/lib/profile.ts
import { getDeviceId } from './device';
import { supabase } from './supabase';

export type Profile = {
  device_id: string;
  display_name: string | null;
  avatar_url: string | null;
  notify_new_game: boolean;
  notify_chat: boolean;
  mute_days: string[];           // e.g., ['sun','mon']
  snooze_until: string | null;   // ISO or null
  created_at?: string;
  updated_at?: string;
};

const SELECT =
  'device_id, display_name, avatar_url, notify_new_game, notify_chat, mute_days, snooze_until, created_at, updated_at';

export async function ensureProfile(): Promise<Profile> {
  const device_id = await getDeviceId();

  const { data, error } = await supabase
    .from('profiles')
    .upsert({ device_id }, { onConflict: 'device_id' })
    .select(SELECT)
    .single();

  if (error) throw error;
  return data as Profile;
}

export async function getMyProfile(): Promise<Profile | null> {
  const device_id = await getDeviceId();
  const { data, error } = await supabase
    .from('profiles')
    .select(SELECT)
    .eq('device_id', device_id)
    .maybeSingle();

  if (error) throw error;
  return (data as Profile) ?? null;
}

export async function updateProfile(
  patch: Partial<Profile> & { name?: string }
): Promise<Profile> {
  const device_id = await getDeviceId();

  const toSave: any = { device_id };
  if (patch.name !== undefined) toSave.display_name = patch.name;
  if (patch.display_name !== undefined) toSave.display_name = patch.display_name;
  if (patch.avatar_url !== undefined) toSave.avatar_url = patch.avatar_url ?? null;
  if (patch.notify_new_game !== undefined) toSave.notify_new_game = !!patch.notify_new_game;
  if (patch.notify_chat !== undefined) toSave.notify_chat = !!patch.notify_chat;
  if (patch.mute_days !== undefined) toSave.mute_days = patch.mute_days ?? [];
  if (patch.snooze_until !== undefined) toSave.snooze_until = patch.snooze_until;

  const { data, error } = await supabase
    .from('profiles')
    .upsert(toSave, { onConflict: 'device_id' })
    .select(SELECT)
    .single();

  if (error) throw error;
  return data as Profile;
}
