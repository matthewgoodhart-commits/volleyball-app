// app/(tabs)/tourney.tsx
import { Link } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View, } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { getDeviceId } from '../../src/lib/device';
import { ensureProfile } from '../../src/lib/profile';
import { supabase } from '../../src/lib/supabase';

type Tournament = { id: string; slug: string; name: string; year: number | null; is_active: boolean };
type Team = { id: string; name: string; size: number; captain_device_id: string };
type Member = {
  id: string;
  team_id: string;
  device_id: string;
  display_name: string;
  is_captain: boolean;
  status: 'pending' | 'accepted' | 'declined';
};
type FreeAgent = {
  id: string;
  device_id: string;
  display_name: string | null;
  preferred_size: 3 | 4 | null;
  created_at: string;
  auto_pool: boolean;
};


const SLUG = 'rico-2';
const MAX_TEAM = 4;
const MIN_TEAM = 3;

export default function Tourney() {

  const [seeding, setSeeding] = useState(false);
  const [myDeviceId, setMyDeviceId] = useState<string | null>(null);

  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [tourney, setTourney] = useState<Tournament | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [freeAgents, setFreeAgents] = useState<FreeAgent[]>([]);
  const imInPool = useMemo(
  () => !!myDeviceId && freeAgents.some((fa) => fa.device_id === myDeviceId),
  [freeAgents, myDeviceId]
);

// ==== Invite panel state ====
const [inviteOpen, setInviteOpen] = useState(false);
const [inviteQuery, setInviteQuery] = useState('');
const [inviteResults, setInviteResults] =
  useState<Array<{ device_id: string; display_name: string | null }>>([]);
const [inviteLoading, setInviteLoading] = useState(false);


  const [meId, setMeId] = useState<string | null>(null);
  const [meName, setMeName] = useState<string>('Player');

  // create team form
  const [teamName, setTeamName] = useState('');
  const [teamSize, setTeamSize] = useState<number>(4);

  const myTeamId = useMemo(() => {
  if (!meId) return null;
  const mine = members.find((m) => m.device_id === meId && m.status === 'accepted');
  return mine ? mine.team_id : null;
}, [members, meId]);

// === derived helpers (no duplicates elsewhere) ===
const myTeam = useMemo<Team | null>(
  () => (myTeamId ? (teams.find((t) => t.id === myTeamId) ?? null) : null),
  [teams, myTeamId]
);

const isCaptain = useMemo(
  () => !!(myTeam && meId && myTeam.captain_device_id === meId),
  [myTeam, meId]
);

const myAccepted = useMemo(
  () =>
    !myTeamId
      ? 0
      : members.filter((m) => m.team_id === myTeamId && m.status === 'accepted').length,
  [members, myTeamId]
);

const myPending = useMemo(
  () =>
    !myTeamId
      ? []
      : members.filter((m) => m.team_id === myTeamId && m.status === 'pending'),
  [members, myTeamId]
);

const myNeed = useMemo(() => {
  const target = myTeam?.size ?? 4;
  return Math.max(0, target - myAccepted - myPending.length);
}, [myTeam, myAccepted, myPending]);

const teamCounts = useMemo(() => {
  const counts: Record<string, number> = {};
  for (const m of members) {
    if (m.status !== 'accepted') continue;
    counts[m.team_id] = (counts[m.team_id] ?? 0) + 1;
  }
  return counts;
}, [members]);

const myRoster = useMemo(
  () =>
    myTeamId
      ? members.filter((m) => m.team_id === myTeamId && m.status === 'accepted')
      : [],
  [members, myTeamId]
);


  const load = useCallback(async () => {
    setLoading(true);
    try {
      // 0) who am I?  (no hooks here)
      const profile = await ensureProfile();
      setMeName(profile.display_name ?? 'Player');

      const did = await getDeviceId();
      setMyDeviceId(did);
      setMeId(did);


      // 1) tournament
      const { data: trows } = await supabase.from('tournaments').select('*').eq('slug', SLUG).limit(1);
      const t = (trows && trows[0]) as Tournament | undefined;
      if (!t) {
        Toast.show({ type: 'error', text1: 'Tournament not found' });
        setTourney(null);
        setTeams([]);
        setMembers([]);
        setFreeAgents([]);
        return;
      }
      setTourney(t);

      // 2) teams
      const { data: teamRows } = await supabase
        .from('tournament_teams')
        .select('id,name,size,captain_device_id')
        .eq('tournament_id', t.id)
        .order('created_at', { ascending: true });
      setTeams((teamRows ?? []) as Team[]);

      // 3) members
      const { data: memberRows } = await supabase
        .from('tournament_team_members')
        .select('id,team_id,device_id,display_name,is_captain,status')
        .in('team_id', (teamRows ?? []).map((r: any) => r.id).concat('00000000-0000-0000-0000-000000000000'));
      setMembers((memberRows ?? []) as Member[]);

      // 4) free agents (include created_at to satisfy the FreeAgent type)
      const { data: faRows } = await supabase
        .from('tournament_free_agents')
        .select('id,device_id,display_name,preferred_size,auto_pool,created_at')
        .eq('tournament_id', t.id)
        .order('created_at', { ascending: true });
      setFreeAgents((faRows ?? []) as FreeAgent[]);
    } catch (e: any) {
      console.error('tourney load error', e?.message ?? e);
      Toast.show({ type: 'error', text1: 'Load failed' });
    } finally {
      setLoading(false);
    }
  }, []);

  async function enterPlayerPool() {
  if (!tourney || !myDeviceId) return;
  try {
    await supabase.from('tournament_free_agents').upsert(
      {
        tournament_id: tourney.id,
        device_id: myDeviceId,
        display_name: meName,          // you already set meName from profile
        preferred_size: null           // ← simplified, ignore 3/4 choice
      },
      { onConflict: 'tournament_id,device_id' }
    );
    Toast.show({ type: 'success', text1: 'You’re in the pool' });
    load();
  } catch (e: any) {
    Toast.show({ type: 'error', text1: 'Could not enter pool', text2: e.message ?? 'Unknown error' });
  }
}

async function leavePlayerPool() {
  if (!tourney || !myDeviceId) return;
  try {
    await supabase
      .from('tournament_free_agents')
      .delete()
      .eq('tournament_id', tourney.id)
      .eq('device_id', myDeviceId);
    Toast.show({ type: 'info', text1: 'Left player pool' });
    load();
  } catch (e: any) {
    Toast.show({ type: 'error', text1: 'Could not leave pool', text2: e.message ?? 'Unknown error' });
  }
}


  async function seedBracket() {
  if (!tourney) return;
  setSeeding(true);
  const { error } = await supabase.rpc('tourney_build_bracket', { p_tourney_id: tourney.id });
  setSeeding(false);
  if (error) {
    Toast.show({ type: 'error', text1: 'Bracket seed failed', text2: error.message ?? 'Unknown error' });
    return;
  }
  Toast.show({ type: 'success', text1: 'Bracket created' });
  // optional: navigate right to the bracket view
  // router.push('/(tabs)/bracket');
}

async function openInvite() {
  if (!tourney) return;
  setInviteQuery('');
  setInviteResults([]);
  setInviteLoading(true);
  try {
    // Start with the FA pool for this tourney
    const { data, error } = await supabase
      .from('tournament_free_agents')
      .select('device_id, display_name')
      .eq('tournament_id', tourney.id)
      .order('created_at', { ascending: true });

    if (error) throw error;

    // Exclude anyone already on (or pending for) my team
    const currentIds = new Set(
      members
        .filter((m) => m.team_id === myTeamId)
        .map((m) => m.device_id)
    );
    const list = (data ?? []).filter((r) => !currentIds.has(r.device_id));
    setInviteResults(list as any);
  } catch (e: any) {
    Toast.show({ type: 'error', text1: 'Load failed', text2: e.message ?? 'Unknown error' });
  } finally {
    setInviteLoading(false);
  }
}

async function searchPeople(q: string) {
  if (!tourney) return;
  const term = q.trim();
  if (!term) {
    // Empty search -> show FA pool again
    openInvite();
    return;
  }
  setInviteLoading(true);
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('device_id, display_name')
      .ilike('display_name', `%${term}%`)
      .limit(25);

    if (error) throw error;

    const currentIds = new Set(
      members
        .filter((m) => m.team_id === myTeamId)
        .map((m) => m.device_id)
    );
    const list = (data ?? []).filter((r) => r.device_id && !currentIds.has(r.device_id));
    setInviteResults(list as any);
  } catch (e: any) {
    Toast.show({ type: 'error', text1: 'Search failed', text2: e.message ?? 'Unknown error' });
  } finally {
    setInviteLoading(false);
  }
}

async function inviteDevice(device_id: string, display_name: string) {
  if (!myTeam) return;
  try {
    // If a row exists for this team+device, flip to pending; else insert
    const { data: existing, error: selErr } = await supabase
      .from('tournament_team_members')
      .select('id, status')
      .eq('team_id', myTeam.id)
      .eq('device_id', device_id)
      .maybeSingle();
    if (selErr) throw selErr;

    if (existing) {
      const { error: upErr } = await supabase
        .from('tournament_team_members')
        .update({ status: 'pending', display_name, is_captain: false })
        .eq('id', existing.id);
      if (upErr) throw upErr;
    } else {
      const { error: insErr } = await supabase
        .from('tournament_team_members')
        .insert({
          team_id: myTeam.id,
          device_id,
          display_name,
          is_captain: false,
          status: 'pending',
        });
      if (insErr) throw insErr;
    }

    Toast.show({ type: 'success', text1: 'Invite sent' });
    setInviteOpen(false);
    load();
  } catch (e: any) {
    Toast.show({ type: 'error', text1: 'Invite failed', text2: e.message ?? 'Unknown error' });
  }
}


  function shuffle<T>(arr: T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function makeGroups(pool: FreeAgent[]): { size: 3 | 4; members: FreeAgent[] }[] {
    const people = shuffle(pool);
    const prefer3 = people.filter((p) => p.preferred_size === 3);
    const others = people.filter((p) => p.preferred_size !== 3);
    const out: { size: 3 | 4; members: FreeAgent[] }[] = [];

    const takeN = (src: FreeAgent[], n: number) => src.splice(0, n);

    while (prefer3.length >= 3) {
      out.push({ size: 3, members: takeN(prefer3, 3) });
    }
    others.push(...prefer3);

    while (others.length >= 3) {
      if (others.length === 4) out.push({ size: 4, members: takeN(others, 4) });
      else if (others.length === 3) out.push({ size: 3, members: takeN(others, 3) });
      else {
        const wouldLeave = others.length - 4;
        out.push(wouldLeave === 1 ? { size: 3, members: takeN(others, 3) } : { size: 4, members: takeN(others, 4) });
      }
    }
    return out;
  }

  useEffect(() => {
    if (!tourney) return;

    const ch = supabase.channel(`tourney-${tourney.id}`);
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'tournament_team_members' }, () => load());
    ch.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'tournament_free_agents', filter: `tournament_id=eq.${tourney.id}` },
      () => load()
    );
    ch.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'tournament_teams', filter: `tournament_id=eq.${tourney.id}` },
      () => load()
    );

    ch.subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [tourney, load]);

  useEffect(() => {
    load();
  }, [load]);

  // state
  const [assembling, setAssembling] = useState(false);

  // action
  async function autoMakeFaTeams() {
    if (!tourney) return;
    setAssembling(true);
    try {
      const { data: pool, error } = await supabase
        .from('tournament_free_agents')
        .select('id,tournament_id,device_id,display_name,preferred_size,created_at,auto_pool')
        .eq('tournament_id', tourney.id)
        .order('created_at', { ascending: true });

      if (error) throw error;

      const free = (pool ?? []) as FreeAgent[];
      if (free.length < 3) {
        Toast.show({ type: 'info', text1: 'Not enough free agents yet' });
        return;
      }

      const groups = makeGroups(free);
      if (groups.length === 0) {
        Toast.show({ type: 'info', text1: 'No full groups to make' });
        return;
      }

      let made = 0;
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i];
        const teamName = `FA ${g.size === 4 ? '4s' : '3s'} • ${i + 1}`;

        const { data: newTeam, error: teamErr } = await supabase
          .from('tournament_teams')
          .insert({
            tournament_id: tourney.id,
            name: teamName,
            size: g.size,
            captain_device_id: g.members[0].device_id,
          })
          .select('id')
          .single();

        if (teamErr || !newTeam) throw teamErr || new Error('team insert failed');

        const rows = g.members.map((m, idx) => ({
          team_id: newTeam.id,
          device_id: m.device_id,
          display_name: m.display_name ?? 'Player',
          is_captain: idx === 0,
          status: 'accepted',
        }));
        const { error: memErr } = await supabase.from('tournament_team_members').insert(rows);
        if (memErr) throw memErr;

        const devices = g.members.map((m) => m.device_id);
        const { error: delErr } = await supabase
          .from('tournament_free_agents')
          .delete()
          .eq('tournament_id', tourney.id)
          .in('device_id', devices);
        if (delErr) throw delErr;

        made++;
      }

      Toast.show({ type: 'success', text1: `Created ${made} FA team${made === 1 ? '' : 's'}` });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Auto-make failed', text2: e.message ?? 'Unknown error' });
    } finally {
      setAssembling(false);
    }
  }

  async function createTeam() {
    if (!tourney || !meId) return;
    const name = (teamName || `${meName}'s Team`).trim();
    const size = teamSize === 3 ? 3 : 4;
    try {
      const { data: rows, error } = await supabase
        .from('tournament_teams')
        .insert({
          tournament_id: tourney.id,
          name,
          size,
          captain_device_id: meId,
        })
        .select('id')
        .single();
      if (error) throw error;

      const teamId = rows.id as string;

      await supabase.from('tournament_team_members').insert({
        team_id: teamId,
        device_id: meId,
        display_name: meName,
        is_captain: true,
        status: 'accepted',
      });

      Toast.show({ type: 'success', text1: 'Team created' });
      setTeamName('');
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Create failed', text2: e.message ?? 'Unknown error' });
    }
  }

  async function requestJoinTeam(team: Team) {
    if (!meId) return;
    try {
      const { error } = await supabase.from('tournament_team_members').insert({
        team_id: team.id,
        device_id: meId,
        display_name: meName,
        is_captain: false,
        status: 'pending',
      });

      if (error && (error as any).code === '23505') {
        await supabase
          .from('tournament_team_members')
          .update({ status: 'pending' })
          .eq('team_id', team.id)
          .eq('device_id', meId);
      } else if (error) {
        throw error;
      }

      Toast.show({ type: 'success', text1: 'Request sent' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Request failed', text2: e.message ?? 'Unknown error' });
    }
  }

  async function approveMember(m: Member) {
    if (!myTeam || myTeam.captain_device_id !== meId) return;
    try {
      await supabase.from('tournament_team_members').update({ status: 'accepted' }).eq('id', m.id);

      if (tourney) {
        await supabase
          .from('tournament_free_agents')
          .delete()
          .eq('tournament_id', tourney.id)
          .eq('device_id', m.device_id);
      }

      Toast.show({ type: 'success', text1: 'Approved' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Approve failed', text2: e.message ?? 'Unknown error' });
    }
  }

  async function declineMember(m: Member) {
    if (!myTeam || myTeam.captain_device_id !== meId) return;
    try {
      await supabase.from('tournament_team_members').update({ status: 'declined' }).eq('id', m.id);
      Toast.show({ type: 'info', text1: 'Declined' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Decline failed', text2: e.message ?? 'Unknown error' });
    }
  }

  async function joinFreeAgents(sizePref: 3 | 4 | null = null) {
    if (!tourney || !meId) return;
    try {
      await supabase.from('tournament_free_agents').upsert(
        {
          tournament_id: tourney.id,
          device_id: meId,
          display_name: meName.trim() || 'Player',
          preferred_size: sizePref,
          auto_pool: true,
        },
        { onConflict: 'tournament_id,device_id' }
      );
      Toast.show({ type: 'success', text1: 'Added to Free Agents' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Could not add', text2: e.message ?? 'Unknown error' });
    }
  }

  async function leaveFreeAgents() {
    if (!tourney || !meId) return;
    try {
      await supabase.from('tournament_free_agents').delete().eq('tournament_id', tourney.id).eq('device_id', meId);
      Toast.show({ type: 'info', text1: 'Removed from Free Agents' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Remove failed' });
    }
  }

  async function quickJoinTeam(team: Team) {
    if (!meId) return;
    const count = teamCounts[team.id] ?? 0;
    if (count >= team.size) {
      Toast.show({ type: 'info', text1: 'Team is full' });
      return;
    }
    try {
      await supabase.from('tournament_team_members').insert({
        team_id: team.id,
        device_id: meId,
        display_name: meName,
        is_captain: false,
        status: 'accepted',
      });
      if (tourney) {
        await supabase.from('tournament_free_agents').delete().eq('tournament_id', tourney.id).eq('device_id', meId);
      }
      Toast.show({ type: 'success', text1: 'Joined team' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Join failed', text2: e.message ?? 'Unknown error' });
    }
  }

  async function leaveMyTeam() {
    if (!myTeamId || !meId) return;
    if (isCaptain) {
      Toast.show({ type: 'info', text1: 'Captains cannot leave their team' });
      return;
    }
    try {
      await supabase.from('tournament_team_members').delete().eq('team_id', myTeamId).eq('device_id', meId);
      Toast.show({ type: 'success', text1: 'Left team' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Leave failed', text2: e.message ?? 'Unknown error' });
    }
  }



  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={{ marginTop: 8 }}>Loading Tourney…</Text>
      </View>
    );
  }

  if (!tourney) {
    return (
      <View style={styles.center}>
        <Text>Couldn’t find the tournament.</Text>
      </View>
    );
  }

  return (
    <ScrollView
  style={{ flex: 1 }}
  contentContainerStyle={{ padding: 12, paddingBottom: insets.bottom + 24, gap: 12 }}
  keyboardShouldPersistTaps="handled"
>

      <Text style={styles.title}>
        {tourney.name} {tourney.year ? `• ${tourney.year}` : ''}
      </Text>
      <Text style={styles.sub}>Team up for 3v3 or 4v4 • 2nd Annual</Text>

      {/* My team (if any) */}
      {myTeam ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            My Team — {myTeam.name} ({myTeam.size})
          </Text>

          {myRoster.length === 0 ? (
            <Text style={{ color: '#666' }}>No members yet.</Text>
          ) : (
            myRoster.map((m) => (
              <Text key={m.id} style={styles.rowText}>
                • {m.display_name}
                {m.is_captain ? ' (C)' : ''}
              </Text>
            ))
          )}

          {/* Open bracket (hidden from tab bar with href:null in _layout) */}
          <Link href="/bracket" asChild>
  <Pressable style={[styles.pill, { alignSelf: 'flex-start', marginTop: 6 }]} accessibilityRole="button">
    <Text style={styles.pillText}>Open Bracket</Text>
  </Pressable>
</Link>


          <Pressable
            onPress={seedBracket}
            disabled={seeding}
            style={[styles.pill, { alignSelf: 'flex-start', marginTop: 6, opacity: seeding ? 0.6 : 1 }]}
            >
            <Text style={styles.pillText}>{seeding ? 'Seeding…' : 'Seed Bracket'}</Text>
            </Pressable>

            {isCaptain && (
  <>
    <Pressable
      onPress={() => {
        setInviteOpen(true);
        openInvite();         // loads FA pool initially
      }}
      style={[styles.pill, { alignSelf: 'flex-start', backgroundColor: '#0ea5e9', borderColor: '#0ea5e9' }]}
    >
      <Text style={[styles.pillText, { color: '#fff' }]}>Invite Player</Text>
    </Pressable>

    {inviteOpen && (
      <View style={{ marginTop: 10, padding: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: '#ddd', borderRadius: 12, backgroundColor: '#fff' }}>
        <Text style={{ fontWeight: '700', marginBottom: 8 }}>Invite someone</Text>

        <TextInput
          value={inviteQuery}
          onChangeText={(t) => {
            setInviteQuery(t);
            searchPeople(t);   // search all profiles when typing
          }}
          placeholder="Search by name…"
          style={{ borderWidth: 1, borderColor: '#ccc', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 10, backgroundColor: '#fff' }}
        />

        {inviteLoading ? (
          <ActivityIndicator />
        ) : inviteResults.length === 0 ? (
          <Text style={{ color: '#666' }}>No matches.</Text>
        ) : (
          <View style={{ gap: 8 }}>
            {inviteResults.map((p) => (
              <View key={p.device_id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 }}>
                <Text style={{ fontWeight: '600' }}>{p.display_name ?? 'Player'}</Text>
                <Pressable
                  onPress={() => inviteDevice(p.device_id, p.display_name ?? 'Player')}
                  style={{ backgroundColor: '#10b981', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 }}
                >
                  <Text style={{ color: '#fff', fontWeight: '700' }}>Invite</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        <View style={{ marginTop: 10, flexDirection: 'row', justifyContent: 'flex-end' }}>
          <Pressable onPress={() => setInviteOpen(false)} style={{ paddingVertical: 8, paddingHorizontal: 12 }}>
            <Text style={{ color: '#007AFF', fontWeight: '700' }}>Close</Text>
          </Pressable>
        </View>
      </View>
    )}
  </>
)}



          {/* Captain-only: pending requests */}
          {isCaptain ? (
            <>
              <Text style={{ marginTop: 10, fontWeight: '700' }}>Requests</Text>
              {myPending.length === 0 ? (
                <Text style={{ color: '#666' }}>None yet.</Text>
              ) : (
                myPending.map((m) => {
                  const filled = (teamCounts[myTeam!.id] ?? 0) >= myTeam!.size;
                  return (
                    <View key={m.id} style={styles.rowBetween}>
                      <Text style={styles.rowText}>{m.display_name}</Text>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <Pressable
                          onPress={() => approveMember(m)}
                          disabled={filled}
                          style={[styles.smallBtn, styles.smallBtnGreen, filled && { opacity: 0.5 }]}
                        >
                          <Text style={styles.smallBtnText}>Accept</Text>
                        </Pressable>
                        <Pressable onPress={() => declineMember(m)} style={[styles.smallBtn, styles.smallBtnDanger]}>
                          <Text style={styles.smallBtnText}>Decline</Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          ) : (
            // Non-captain can leave team
            <Pressable onPress={leaveMyTeam} style={[styles.smallBtn, styles.smallBtnDanger, { marginTop: 10 }]}>
              <Text style={styles.smallBtnText}>Leave team</Text>
            </Pressable>
          )}
        </View>
      ) : null}

      {/* Create a team */}
      {!myTeam && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Start a Team (Captain)</Text>
          <TextInput
            style={styles.input}
            placeholder="Team name (optional)"
            value={teamName}
            onChangeText={setTeamName}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}>

            <Pressable onPress={() => setTeamSize(3)} style={[styles.pill, teamSize === 3 && styles.pillOn]}>
              <Text style={[styles.pillText, teamSize === 3 && styles.pillTextOn]}>3v3</Text>
            </Pressable>
            <Pressable onPress={() => setTeamSize(4)} style={[styles.pill, teamSize === 4 && styles.pillOn]}>
              <Text style={[styles.pillText, teamSize === 4 && styles.pillTextOn]}>4v4</Text>
            </Pressable>
          </View>
          <Pressable onPress={createTeam} style={[styles.bigBtn, { backgroundColor: '#007AFF' }]}>
            <Text style={styles.bigBtnText}>Create Team</Text>
          </Pressable>
        </View>
      )}

      {/* Free agent pool */}
<View style={styles.card}>
  <Text style={styles.cardTitle}>Player Pool</Text>

  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
    {imInPool ? (
      <Pressable onPress={leavePlayerPool} style={styles.pillDanger}>
        <Text style={[styles.pillText, { color: '#fff' }]}>Leave Pool</Text>
      </Pressable>
    ) : (
      <Pressable onPress={enterPlayerPool} style={styles.pill}>
        <Text style={styles.pillText}>Enter Player Pool</Text>
      </Pressable>
    )}

    {/* keep auto-maker if you want it */}
    <Pressable
      onPress={autoMakeFaTeams}
      disabled={assembling}
      style={[
        styles.pill,
        { backgroundColor: '#6b7280', borderColor: '#6b7280', opacity: assembling ? 0.6 : 1 }
      ]}
    >
      <Text style={styles.pillText}>{assembling ? 'Auto-making…' : 'Auto-make teams'}</Text>
    </Pressable>
  </View>





        {freeAgents.length === 0 ? (
          <Text style={{ color: '#666' }}>No free agents yet.</Text>
        ) : (
          <FlatList
          
  scrollEnabled={false}
  nestedScrollEnabled={false}
  // (keep your existing props below)

          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }} 
            data={freeAgents}
            keyExtractor={(fa) => fa.id}
            renderItem={({ item }) => (
              <View style={styles.row}>
                <Text style={styles.rowText}>
                  {item.display_name}{' '}
                  {item.preferred_size ? `• ${item.preferred_size}v${item.preferred_size}` : '• either'}
                </Text>
              </View>
            )}
          />
        )}
      </View>

      {/* Teams that need players (shows all, marks full) */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Teams Looking for Players</Text>

        {teams.length === 0 ? (
          <Text style={{ color: '#666' }}>No teams yet.</Text>
        ) : (
          teams.map((t) => {
            const c = teamCounts[t.id] ?? 0;
            const isFull = c >= t.size;

            return (
              <View key={t.id} style={styles.rowBetween}>
                <View style={styles.rowLeft}>
                  <Text style={styles.rowText}>
                    {t.name} • {c}/{t.size}
                  </Text>
                  {isFull && <Text style={styles.fullPill}>full</Text>}
                </View>

                <Pressable
                  onPress={() => requestJoinTeam(t)}
                  disabled={!!myTeam}
                  style={[styles.smallBtn, !!myTeam && styles.smallBtnDisabled]}
                >
                  <Text style={styles.smallBtnText}>Request</Text>
                </Pressable>
              </View>
            );
          })
        )}
      </View>
    </ScrollView>

  );
}

const styles = StyleSheet.create({
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fullPill: {
    fontSize: 12,
    fontWeight: '700',
    color: '#fff',
    backgroundColor: '#6b7280',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    textTransform: 'uppercase',
  },
  smallBtnDisabled: { opacity: 0.5 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '800' },
  sub: { color: '#555', marginBottom: 8 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 12,
    marginTop: 10,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  cardTitle: { fontWeight: '700', marginBottom: 8 },
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
    backgroundColor: '#fff',
  },
  pill: { paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: '#ddd', borderRadius: 10, backgroundColor: '#fafafa' },
  pillOn: { backgroundColor: '#ebf3ff', borderColor: '#007AFF' },
  pillText: { fontWeight: '700', color: '#111' },
  pillTextOn: { color: '#007AFF' },
  bigBtn: { paddingVertical: 12, borderRadius: 12, alignItems: 'center', marginTop: 6 },
  bigBtnText: { color: '#fff', fontWeight: '800' },
  row: { backgroundColor: '#fafafa', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, marginTop: 6 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fafafa',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginTop: 6,
    flexWrap: 'wrap',   // <- add
  gap: 8,
  },
  rowText: { fontWeight: '600' },
  smallBtn: { backgroundColor: '#007AFF', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  smallBtnText: { color: '#fff', fontWeight: '700' },
  smallBtnGreen: { backgroundColor: '#22c55e' },
  smallBtnDanger: { backgroundColor: '#cc0000' },
  pillDanger: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: '#cc0000', borderWidth: 1, borderColor: '#cc0000' },
});
