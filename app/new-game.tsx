// app/new-game.tsx
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { getDeviceId } from '../src/lib/device';
import { ensureProfile } from '../src/lib/profile';
import { supabase } from '../src/lib/supabase';

const PRESETS = [
  { label: '5:30', value: '17:30' },
  { label: '6:00',  value: '18:00' },
  { label: '6:30',  value: '18:30' },
  { label: '7:00',  value: '19:00' },
];

function fmtDate(d: Date) {
  const now = new Date();
  const same =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const md = d.toLocaleDateString([], { month: 'numeric', day: 'numeric' });
  return same ? `Today (${md})` : md;
}

// parse things like "7:15", "07:15", "7:15pm", "7:15 pm", "19:05"
function parseLooseTimeToHM(input: string): { h: number; m: number } | null {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;

  // grab am/pm if present
  const am = /\bam\b/.test(raw);
  const pm = /\bpm\b/.test(raw);

  // get the HH:MM numbers
  const match = raw.match(/(\d{1,2})\s*:\s*(\d{2})/);
  if (!match) return null;

  let h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (Number.isNaN(h) || Number.isNaN(m) || m < 0 || m > 59) return null;

  if (am && pm) return null; // invalid

  if (am) {
    if (h === 12) h = 0;
  } else if (pm) {
    if (h < 12) h += 12;
  }

  if (h < 0 || h > 23) return null;
  return { h, m };
}

function combineDateTimeISO(dateOnly: Date, hm: { h: number; m: number }) {
  const d = new Date(dateOnly.getFullYear(), dateOnly.getMonth(), dateOnly.getDate(), hm.h, hm.m, 0, 0);
  return d.toISOString();
}

export default function NewGame() {
  const router = useRouter();

  // date defaults to today; we provide simple -1/+1 day nudges
  const [date, setDate] = useState<Date>(new Date());

  // time: either a preset "HH:MM" or "other"
  const [selected, setSelected] = useState<string | null>(PRESETS[0].value); // default 5:30
  const [otherOn, setOtherOn] = useState(false);
  const [otherTime, setOtherTime] = useState('');

  const isoPreview = useMemo(() => {
    let hm: { h: number; m: number } | null = null;
    if (otherOn) {
      hm = parseLooseTimeToHM(otherTime);
    } else if (selected) {
      const [hh, mm] = selected.split(':').map((x) => parseInt(x, 10));
      hm = Number.isNaN(hh) || Number.isNaN(mm) ? null : { h: hh, m: mm };
    }
    if (!hm) return null;
    return combineDateTimeISO(date, hm);
  }, [date, selected, otherOn, otherTime]);

  function bumpDays(delta: number) {
    const d = new Date(date);
    d.setDate(d.getDate() + delta);
    setDate(d);
  }

  async function createGame() {
    try {
      // validate a time selection
      let hm: { h: number; m: number } | null = null;

      if (otherOn) {
        hm = parseLooseTimeToHM(otherTime);
        if (!hm) {
          Alert.alert('Invalid time', 'Please enter a time like "7:15" or "7:15 pm".');
          return;
        }
      } else if (selected) {
        const [hh, mm] = selected.split(':').map((x) => parseInt(x, 10));
        if (Number.isNaN(hh) || Number.isNaN(mm)) {
          Alert.alert('Invalid preset', 'Please pick a preset time.');
          return;
        }
        hm = { h: hh, m: mm };
      } else {
        Alert.alert('Pick a time', 'Choose a preset or enter an “Other” time.');
        return;
      }

      const isoStart = combineDateTimeISO(date, hm);

      // create the game
      const { data, error } = await supabase
        .from('games')
        .insert({ title: 'Volleyball Game', start_time_ts: isoStart, status: 'open' })
        .select('id')
        .single();
      if (error) throw error;

      // auto-join the creator
      try {
        const devId = await getDeviceId();
        const prof = await ensureProfile();
        await supabase.from('participants').insert({
          game_id: data.id,
          name: (prof?.display_name ?? 'Player').trim() || 'Player',
          guests: 0,
          device_id: devId,
        });
      } catch (e) {
        console.warn('auto-join failed', e);
      }

      router.replace('/');
    } catch (e: any) {
      Alert.alert('Create failed', e?.message ?? 'Unknown error');
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>New Volleyball Game</Text>

      {/* Date row with - / Today / + */}
      <Text style={styles.label}>Date</Text>
      <View style={styles.dateRow}>
        <Pressable onPress={() => bumpDays(-1)} style={styles.dateBtn}>
          <Text style={styles.dateBtnText}>◀</Text>
        </Pressable>
        <Text style={styles.dateText}>{fmtDate(date)}</Text>
        <Pressable onPress={() => bumpDays(1)} style={styles.dateBtn}>
          <Text style={styles.dateBtnText}>▶</Text>
        </Pressable>
      </View>

      {/* Preset times */}
      <Text style={[styles.label, { marginTop: 14 }]}>Start time</Text>
      <View style={styles.presetGrid}>
        {PRESETS.map((p) => {
          const active = !otherOn && selected === p.value;
          return (
            <Pressable
              key={p.value}
              onPress={() => { setSelected(p.value); setOtherOn(false); }}
              style={[styles.pill, active && styles.pillActive]}
            >
              <Text style={[styles.pillText, active && styles.pillTextActive]}>{p.label}</Text>
            </Pressable>
          );
        })}
        <Pressable
          onPress={() => { setOtherOn(true); setSelected(null); }}
          style={[styles.pill, otherOn && styles.pillActiveAlt]}
        >
          <Text style={[styles.pillText, otherOn && styles.pillTextActive]}>Other</Text>
        </Pressable>
      </View>

      {/* Other time input */}
      {otherOn && (
        <>
          <Text style={styles.sub}>Enter a time like <Text style={{ fontWeight: '700' }}>7:15</Text> or <Text style={{ fontWeight: '700' }}>7:15 pm</Text>.</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g., 7:15 or 7:15 pm"
            value={otherTime}
            onChangeText={setOtherTime}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </>
      )}

      {/* Preview */}
      {isoPreview && (
        <Text style={[styles.preview, { marginTop: 8 }]}>
          Will post: {new Date(isoPreview).toLocaleString()}
        </Text>
      )}

      {/* Submit */}
      <Pressable onPress={createGame} style={[styles.submitBtn]}>
        <Text style={styles.submitText}>Post Game</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 8 },
  title: { fontSize: 22, fontWeight: '800', marginBottom: 8 },

  label: { fontWeight: '700', marginTop: 4 },
  sub: { color: '#555' },

  dateRow: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  dateBtn: {
    width: 40, height: 36, borderRadius: 8,
    backgroundColor: '#eee', alignItems: 'center', justifyContent: 'center',
  },
  dateBtnText: { fontSize: 16, fontWeight: '700' },
  dateText: { fontSize: 16, fontWeight: '700' },

  presetGrid: {
    marginTop: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    paddingVertical: 10, paddingHorizontal: 14,
    borderRadius: 999, backgroundColor: '#f1f5f9',
  },
  pillActive: { backgroundColor: '#007AFF' },
  pillActiveAlt: { backgroundColor: '#111827' },
  pillText: { fontWeight: '700', color: '#111827' },
  pillTextActive: { color: '#fff' },

  input: {
    borderWidth: 1, borderColor: '#ccc', borderRadius: 10,
    padding: 10, marginTop: 6,
  },

  preview: { color: '#555' },

  submitBtn: {
    marginTop: 16,
    backgroundColor: '#22c55e',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  submitText: { color: '#fff', fontWeight: '800', fontSize: 16 },
});
