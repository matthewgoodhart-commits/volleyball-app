// app/(tabs)/index.tsx
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { getDeviceId } from '../../src/lib/device';
import { ensureProfile, Profile } from '../../src/lib/profile';
import { supabase } from '../../src/lib/supabase';




// accept Supabase's thenables too
function withTimeout<T>(p: PromiseLike<T>, ms = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => { clearTimeout(id); resolve(v); },
      (e) => { clearTimeout(id); reject(e); }
    );
  });
}


type ChatMessage = {
  id: string;
  game_id: string;
  device_id: string | null;
  sender_name: string | null;
  body: string;
  created_at: string;
};




type Status = 'open' | 'started' | 'closed' | 'canceled';

type GameCard = {
  id: string;
  title: string | null;
  status: Status;
  start_time_ts: string; // ISO string
  participant_count: number;
  guest_sum: number;
  headcount: number;
};

type Participant = {
  id: string;
  name: string | null;
  guests: number;
  created_at: string;
  device_id: string | null;
};

const MIN_PLAYERS = 4; // guests count toward this too


function niceWhen(dt: Date) {
  const now = new Date();
  const same =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  const t = dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const d = dt.toLocaleDateString([], { month: 'numeric', day: 'numeric' });
  return same ? `Tonight @ ${t}` : `${d} @ ${t}`;
}

// Show label based on DB status + time + headcount
function displayStatus(
  dbStatus: Status,
  startISO: string,
  headcount: number,
  now: number
) {
  if (dbStatus === 'canceled' || dbStatus === 'closed') return 'Not Happening';

  const startMs = new Date(startISO).getTime();
  const after15 = startMs + 15 * 60 * 1000;

  if (headcount >= MIN_PLAYERS) return 'Game ON!';
  if (now > after15 && headcount < MIN_PLAYERS) return 'Not Happening';
  return 'Getting Going';
}

function dayLabel(d: Date, now = new Date()) {
  const ds = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ns = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diff = Math.round((ns - ds) / (24 * 60 * 60 * 1000));
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

type ChatItem =
  | { type: 'header'; key: string; label: string }
  | { type: 'msg'; key: string; m: ChatMessage };

function buildChatItems(chat: ChatMessage[]): ChatItem[] {
  const out: ChatItem[] = [];
  let last = '';
  for (const m of chat) {
    const lbl = dayLabel(new Date(m.created_at));
    if (lbl !== last) {
      out.push({ type: 'header', key: `h-${lbl}-${m.id}`, label: lbl });
      last = lbl;
    }
    out.push({ type: 'msg', key: m.id, m });
  }
  return out;
}


// Color helper for the big status banner
function statusColors(label: string) {
  switch (label) {
    case 'Game ON!':       return { bg: '#22c55e', fg: '#ffffff' }; // green
    case 'Getting Going':  return { bg: '#007AFF', fg: '#ffffff' }; // blue
    case 'Not Happening':  return { bg: '#cc0000', fg: '#ffffff' }; // red
    default:               return { bg: '#e5e7eb', fg: '#111827' }; // neutral
  }
}

export default function HomeTab() {
  const insets = useSafeAreaInsets();

  const [profile, setProfile] = useState<Profile | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const router = useRouter();
  const [game, setGame] = useState<GameCard | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
const [chat, setChat] = useState<ChatMessage[]>([]);
const [chatText, setChatText] = useState('');
const [sending, setSending] = useState(false);
// chat typing indicator: device_id -> { name, at }
const [typers, setTypers] = useState<Record<string, { name: string; at: number }>>({});

// realtime broadcast channel for typing
const typingChannelRef = useRef<any>(null);

// scroll to bottom on new messages
const chatScrollRef = useRef<ScrollView | null>(null);

useEffect(() => {
  const id = setInterval(() => {
    setTypers((prev) => {
      const now = Date.now();
      const next: typeof prev = {};
      for (const [k, v] of Object.entries(prev)) {
        if (now - v.at < 3000) next[k] = v; // keep if <3s old
      }
      return next;
    });
  }, 1000);
  return () => clearInterval(id);
}, []);

useEffect(() => {
  if (!game) return;

  // open a lightweight realtime channel for typing
  const ch = supabase.channel(`typing-${game.id}`);

  ch.on('broadcast', { event: 'typing' }, (payload: any) => {
    const { device_id: did, name } = payload?.payload || {};
    if (!did || !name) return;
    // ignore our own typing
    if (deviceId && did === deviceId) return;

    setTypers((prev) => ({ ...prev, [did]: { name, at: Date.now() } }));
  });

  ch.subscribe();
  typingChannelRef.current = ch;

  return () => {
    if (typingChannelRef.current) {
      supabase.removeChannel(typingChannelRef.current);
      typingChannelRef.current = null;
    }
    setTypers({});
  };
}, [game, deviceId]);


useEffect(() => {
  chatScrollRef.current?.scrollToEnd({ animated: true });
}, [chat]);


  // for the “join → stay joined” race
  const [joinedThisSession, setJoinedThisSession] = useState(false);
// quick sanity: show empty vs. loaded state in the console
useEffect(() => {
  console.log('[home] loading:', loading, 'game:', game, 'headcount:', game?.headcount ?? 0);
}, [loading, game]);


  // tick every minute so the status line can flip after start+15m
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60 * 1000);
    return () => clearInterval(id);
  }, []);


  const alreadyJoined = useMemo(() => {
    if (!deviceId) return joinedThisSession;
    const mine = participants.some((p) => p.device_id && p.device_id === deviceId);
    return mine || joinedThisSession;
  }, [participants, deviceId, joinedThisSession]);

  const myParticipant = useMemo(() => {
    if (!deviceId) return null;
    return participants.find((p) => p.device_id === deviceId) ?? null;
  }, [participants, deviceId]);

  // Load profile/device once
  useEffect(() => {
    (async () => {
      const p = await ensureProfile();
      setProfile(p);
      const id = await getDeviceId();
      setDeviceId(id);
    })();
  }, []);

  const load = useCallback(async () => {
  setLoading(true);
  try {
    type RawGame = { id: string; title: string | null; status: Status; start_time_ts: string };
    const cutoffMs = Date.now() - 3 * 60 * 60 * 1000;

    // 1) get upcoming games (no view)
    const { data: games } = await withTimeout(
      supabase.from('games')
        .select('id,title,status,start_time_ts')
        .order('start_time_ts', { ascending: true }),
      8000
    );

    const rows = (games ?? []) as RawGame[];
    const upcoming = rows.filter(g => new Date(g.start_time_ts).getTime() >= cutoffMs);
    const chosen: RawGame | null = upcoming.length > 0 ? upcoming[0] : null;

    if (!chosen) {
      setGame(null);
      setParticipants([]);
      setJoinedThisSession(false);
      return;
    }

    // 2) participants for chosen game
    const { data: list } = await withTimeout(
      supabase.from('participants')
        .select('id,name,guests,created_at,device_id')
        .eq('game_id', chosen.id)
        .order('created_at', { ascending: true }),
      8000
    );
    const parts = (list ?? []) as Participant[];
    setParticipants(parts);


// 2b) last 50 chat messages (oldest → newest)
const { data: msgs } = await withTimeout(
  supabase.from('chat_messages')
    .select('id, game_id, device_id, sender_name, body, created_at')
    .eq('game_id', chosen.id)
    .order('created_at', { ascending: false })
    .limit(50),
  8000
);
setChat(((msgs ?? []) as ChatMessage[]).reverse());



    // 3) compute counts and set full GameCard object
    const participant_count = parts.length;
    const guest_sum = parts.reduce((s, p) => s + (p.guests || 0), 0);
    const headcount = participant_count + guest_sum;

    setGame({
      id: chosen.id,
      title: chosen.title,
      status: chosen.status,
      start_time_ts: chosen.start_time_ts,
      participant_count,
      guest_sum,
      headcount,
    });

    // 4) keep UI "joined" if DB shows our device row
    if (deviceId) {
      const { data: meData } = await withTimeout(
        supabase.from('participants')
          .select('id')
          .eq('game_id', chosen.id)
          .eq('device_id', deviceId)
          .limit(1),
        8000
      );
      if (meData && meData.length > 0) setJoinedThisSession(true);
    }
  } catch (e: any) {
    console.error('home load error', e?.message ?? e);
    // safe fallback so you don’t get stuck on a spinner
    setGame(null);
    setParticipants([]);
  } finally {
    setLoading(false);
  }
}, [deviceId]);


useEffect(() => {
  load();
}, [load]);

// Re-run load() every time this screen regains focus (e.g., after Profile or New Game)
useFocusEffect(
  useCallback(() => {
    load();
  }, [load])
);



  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  useEffect(() => {
  if (!game) return;

  const channel = supabase.channel('realtime-home');

  channel.on(
    'postgres_changes',
    { event: '*', schema: 'public', table: 'participants', filter: `game_id=eq.${game.id}` },
    () => load()
  );

  channel.on(
    'postgres_changes',
    { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${game.id}` },
    () => load()
  );

  // chat inserts for this game
  channel.on(
    'postgres_changes',
    { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `game_id=eq.${game.id}` },
    (payload) => {
      const row = payload.new as ChatMessage;
      setChat((prev) => [...prev, row].slice(-200));
    }
  );

  void channel.subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}, [game, load]);




  async function sendMessage() {
  if (!game) return;
  const body = chatText.trim();
  if (!body) return;

  const name = (profile?.display_name ?? 'Player').trim();

  try {
    setSending(true);
    await supabase.from('chat_messages').insert({
      game_id: game.id,
      device_id: deviceId,
      sender_name: name,
      body,
    });
    setChatText('');
    Keyboard.dismiss();                // 👈 close the keyboard after sending
  } catch (e: any) {
    Toast.show({ type: 'error', text1: 'Message failed', text2: e.message ?? 'Unknown error' });
  } finally {
    setSending(false);
  }
}


  async function joinGame() {
  if (!game) {
    Toast.show({ type: 'info', text1: 'No game to join right now' });
    return;
  }
  if (!deviceId) {
    Toast.show({ type: 'info', text1: 'Still starting up…', text2: 'Try again in a second' });
    return;
  }

  // make sure we have a profile name, fallback to "Player"
  let name = (profile?.display_name ?? '').trim();
  if (!name) {
    try {
      const p = await ensureProfile();
      name = (p.display_name ?? '').trim();
    } catch {}
  }
  name = name || 'Player';

  try {
    // update if already joined from this device; insert otherwise
    const { error } = await supabase
      .from('participants')
      .upsert(
        { game_id: game.id, device_id: deviceId, name, guests: 0 },
        { onConflict: 'game_id,device_id' } // requires a unique index on these cols
      );

    if (error) throw error;

    setJoinedThisSession(true);
    Toast.show({ type: 'success', text1: "You're in!" });
    load();
  } catch (e: any) {
    Toast.show({ type: 'error', text1: 'Join failed', text2: e.message ?? 'Unknown error' });
  }
}

  async function leaveGame() {
    if (!game || !deviceId) return;
    try {
      const { error } = await supabase
        .from('participants')
        .delete({ count: 'exact' })
        .eq('game_id', game.id)
        .eq('device_id', deviceId);
      if (error) throw error;
      setJoinedThisSession(false);
      Toast.show({ type: 'info', text1: 'Gotta bail' });
      load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Leave failed', text2: e.message ?? 'Unknown error' });
    }
  }

  async function changeGuests(delta: number) {
    if (!myParticipant) return;
    const next = Math.max(0, (myParticipant.guests || 0) + delta);
    try {
      // optimistic update
      setParticipants((prev) =>
        prev.map((p) => (p.id === myParticipant.id ? { ...p, guests: next } : p))
      );

      const { error } = await supabase
        .from('participants')
        .update({ guests: next })
        .eq('id', myParticipant.id);
      if (error) throw error;
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Guest update failed', text2: e.message ?? 'Unknown error' });
      load(); // revert to server truth
    }
  }


  


  // 1) Spinner
if (loading) {
  return (
    <View style={styles.center}>
      <ActivityIndicator />
      <Text style={{ marginTop: 10 }}>Loading…</Text>
    </View>
  );
}

// 2) Empty state (single block)
if (!game) {
  return (
    <View style={styles.center}>
      <Text>No upcoming game.</Text>
      <Pressable
        onPress={() => router.push('/new-game')}
        style={{ marginTop: 16 }}
        accessibilityRole="button"
      >
        <Text style={{ color: '#007AFF', fontWeight: '700' }}>
          Start a new game
        </Text>
      </Pressable>
    </View>
  );
}


  const start = new Date(game.start_time_ts);
  const statusLabel = displayStatus(game.status, game.start_time_ts, game.headcount, now);

  const pct = Math.min(1, game.headcount / MIN_PLAYERS);
  const { bg, fg } = statusColors(statusLabel);

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={[game]}
        keyExtractor={(g) => g.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={{ padding: 12 }}
        renderItem={() => (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Volleyball Game</Text>
            <Text style={styles.sub}>Starts: {niceWhen(start)}</Text>
            <View style={[styles.statusBanner, { backgroundColor: bg }]}>
  <Text style={[styles.statusBannerText, { color: fg }]}>
    Status: {statusLabel}
  </Text>
  
</View>


            {/* Progress to 4 */}
            <View style={styles.progressOuter}>
              <View style={[styles.progressInner, { width: `${pct * 100}%` }]} />
            </View>
            <Text style={styles.counts}>
  {Math.min(game.headcount, MIN_PLAYERS)}/{MIN_PLAYERS} needed
</Text>


            {/* Joined list */}
            <Text style={[styles.sectionTitle, { marginTop: 12 }]}>Joined</Text>
            {participants.length === 0 ? (
              <Text style={{ color: '#666' }}>No one yet.</Text>
            ) : (
              <View style={{ gap: 6 }}>
                {participants.map((p) => (
                  <View key={p.id} style={styles.row}>
                    <Text style={styles.rowText}>
                      {p.name ?? 'Anonymous'}
                      {p.guests > 0 ? `  (+${p.guests})` : ''}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            {/* Join / Leave + Guests stepper */}
            <View style={{ marginTop: 16 }}>
              {alreadyJoined ? (
                <>
                  <Pressable onPress={leaveGame} style={[styles.bigBtn, { backgroundColor: '#cc0000' }]}>
                    <Text style={styles.bigBtnText}>Gotta Bail</Text>
                  </Pressable>

                  <View style={styles.guestsRow}>
                    <Text style={{ fontWeight: '700' }}>Guests</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Pressable onPress={() => changeGuests(-1)} style={styles.stepBtn}>
                        <Text style={styles.stepBtnText}>–</Text>
                      </Pressable>
                      <Text style={{ minWidth: 24, textAlign: 'center', fontWeight: '700' }}>
                        {myParticipant?.guests ?? 0}
                      </Text>
                      <Pressable onPress={() => changeGuests(1)} style={styles.stepBtn}>
                        <Text style={styles.stepBtnText}>+</Text>
                      </Pressable>
                    </View>
                  </View>
                </>
              ) : (
                <Pressable
  onPress={joinGame}
  style={[styles.bigBtn, { backgroundColor: '#007AFF', opacity: !deviceId ? 0.5 : 1 }]}
  disabled={!deviceId}
>
  <Text style={styles.bigBtnText}>I’m Down</Text>
</Pressable>


              )}
            </View>
{/* Chat */}
<KeyboardAvoidingView
  behavior={Platform.OS === 'ios' ? 'padding' : undefined}
  keyboardVerticalOffset={insets.top + 48} // tweak if header is taller
  style={{ flex: 1 }}
>
  <Text style={[styles.sectionTitle, { marginTop: 16 }]}>Chat</Text>

  <ScrollView
    ref={chatScrollRef}
    style={styles.chatBox}
    contentContainerStyle={{ paddingBottom: insets.bottom + 96 }} // room for composer + tab bar
    keyboardShouldPersistTaps="handled"
  >
    {buildChatItems(chat).map((item) => {
      if (item.type === 'header') {
        return (
          <View key={item.key} style={styles.chatHeaderRow}>
            <Text style={styles.chatHeaderText}>{item.label}</Text>
          </View>
        );
      }
      const m = item.m;
      const mine = m.device_id && deviceId && m.device_id === deviceId;
      return (
        <View key={item.key} style={[styles.chatRow, mine && styles.chatRowMine]}>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            <Text style={styles.chatName}>{m.sender_name ?? 'Player'}</Text>
            <Text style={styles.chatTime}>
              {new Date(m.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </Text>
          </View>
          <Text style={styles.chatBody}>{m.body}</Text>
        </View>
      );
    })}
  </ScrollView>

  {/* Typing indicator */}
  {Object.keys(typers).length > 0 && (
    <Text style={styles.typingText}>
      {Object.values(typers).map((t) => t.name).slice(0, 3).join(', ')}
      {Object.keys(typers).length > 3 ? ' and others' : ''} typing…
    </Text>
  )}

  {alreadyJoined ? (
    <View style={styles.chatInputRow}>
      <TextInput
  style={styles.chatInput}
  value={chatText}
  onChangeText={(t) => {
    setChatText(t);

    // lightweight typing ping (throttled)
    const name = (profile?.display_name ?? 'Player').trim();
    if (typingChannelRef.current && deviceId) {
      const nowMs = Date.now();
      // @ts-ignore
      if (!typingChannelRef.current._lastSent || nowMs - typingChannelRef.current._lastSent > 1500) {
        typingChannelRef.current.send({
          type: 'broadcast',
          event: 'typing',
          payload: { device_id: deviceId, name },
        });
        // @ts-ignore
        typingChannelRef.current._lastSent = nowMs;
      }
    }
  }}
  placeholder="Message the group"
  multiline={false}            // 👈 show a single-line field with 'Send'
  returnKeyType="send"         // 👈 label the key as Send
  blurOnSubmit={true}          // 👈 pressing Send blurs the field
  onSubmitEditing={sendMessage}
/>


      <Pressable
        onPress={sendMessage}
        style={[styles.sendBtn, { opacity: chatText.trim() && !sending ? 1 : 0.5 }]}
        disabled={!chatText.trim() || sending}
      >
        <Text style={styles.sendBtnText}>Send</Text>
      </Pressable>
    </View>
  ) : (
    <Text style={{ color: '#666', marginTop: 6 }}>Join to chat.</Text>
  )}
</KeyboardAvoidingView>



          </View>
        )}
      />
      <Pressable
  onPress={() => router.push('/new-game')}
  style={styles.fab}
  accessibilityRole="button"
  accessibilityLabel="Start a new game"
>
  <Text style={styles.fabPlus}>＋</Text>
</Pressable>

    </View>
  );
}



const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  title: { fontSize: 20, fontWeight: '600' },
statusBanner: {
  marginTop: 8,
  marginBottom: 12,
  paddingVertical: 14,
  paddingHorizontal: 16,
  borderRadius: 12,
  alignItems: 'center',
  justifyContent: 'center',
  // subtle shadow like your buttons
  elevation: 1,
  shadowColor: '#000',
  shadowOpacity: 0.08,
  shadowRadius: 4,
  shadowOffset: { width: 0, height: 1 },
},
chatHeaderRow: {
  alignItems: 'center',
  marginVertical: 6,
},
chatHeaderText: {
  fontSize: 12,
  fontWeight: '700',
  color: '#666',
  textTransform: 'uppercase',
  letterSpacing: 0.6,
},
typingText: {
  marginTop: 6,
  marginLeft: 2,
  color: '#666',
  fontStyle: 'italic',
},

chatBox: {
  marginTop: 6,
  backgroundColor: '#fafafa',
  borderRadius: 12,
  padding: 10,
  maxHeight: 220,           // keeps it compact under the card
},
chatRow: {
  backgroundColor: '#fff',
  borderRadius: 10,
  paddingVertical: 8,
  paddingHorizontal: 10,
  marginBottom: 6,
  borderWidth: StyleSheet.hairlineWidth,
  borderColor: '#eee',
},
chatRowMine: {
  borderColor: '#cde7ff',
  backgroundColor: '#f4f9ff',
},
chatName: { fontWeight: '700' },
chatTime: { color: '#888' },
chatBody: { marginTop: 2 },
chatInputRow: {
  flexDirection: 'row',
  alignItems: 'flex-end',
  gap: 8,
  marginTop: 8,
},


chatInput: {
  flex: 1,
  minHeight: 36,
  maxHeight: 100,
  borderWidth: 1,
  borderColor: '#ddd',
  borderRadius: 10,
  paddingHorizontal: 10,
  paddingVertical: 8,
  backgroundColor: '#fff',
},

sendBtn: {
  paddingHorizontal: 14,
  paddingVertical: 10,
  borderRadius: 10,
  backgroundColor: '#007AFF',
  alignItems: 'center',
  justifyContent: 'center',
},
sendBtnText: { color: '#fff', fontWeight: '700' },

fab: {
  position: 'absolute',
  right: 24,
  bottom: 24,
  width: 56,
  height: 56,
  borderRadius: 28,
  backgroundColor: '#007AFF',
  alignItems: 'center',
  justifyContent: 'center',
  elevation: 4,
  shadowColor: '#000',
  shadowOpacity: 0.2,
  shadowRadius: 4,
  shadowOffset: { width: 0, height: 2 },
},
fabPlus: {
  color: '#fff',
  fontSize: 30,
  fontWeight: '800',
  marginTop: -2,
},

statusBannerText: {
  fontSize: 20,          // title-sized
  fontWeight: '800',
},

  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 14,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  cardTitle: { fontSize: 18, fontWeight: '700', marginBottom: 4 },
  sub: { color: '#555', marginBottom: 2 },
  counts: { marginTop: 6, fontWeight: '700' },

  progressOuter: { height: 10, backgroundColor: '#eee', borderRadius: 6, overflow: 'hidden', marginTop: 6 },
  progressInner: { height: 10, backgroundColor: '#2ecc71' },

  sectionTitle: { marginTop: 8, marginBottom: 6, fontWeight: '700' },

  row: { backgroundColor: '#fafafa', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 },
  rowText: { fontWeight: '600' },

  bigBtn: { paddingVertical: 12, borderRadius: 12, alignItems: 'center', marginTop: 6 },
  bigBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },

  guestsRow: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#ddd',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  stepBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#eee',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: { fontSize: 20, fontWeight: '700' },
});
