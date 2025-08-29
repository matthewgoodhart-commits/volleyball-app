import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { getDeviceId } from '../../src/lib/device';
import { ensureProfile } from '../../src/lib/profile';
import { supabase } from '../../src/lib/supabase';

type Tournament = { id: string; slug: string; name: string; year: number | null; is_active: boolean };
type Team = { id: string; name: string; size: number; captain_device_id: string };
type Match = {
  id: string;
  tournament_id: string;
  round: number;
  index_in_round: number;
  team_a_id: string | null;
  team_b_id: string | null;
  team_a_score: number | null;
  team_b_score: number | null;
  winner_id: string | null;
  created_at: string;
};

const SLUG = 'rico-2';



export default function BracketScreen() {
  const [loading, setLoading] = useState(true);
  const [tourney, setTourney] = useState<Tournament | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [meId, setMeId] = useState<string | null>(null);
  const [scoreEdits, setScoreEdits] = useState<Record<string, { a: string; b: string }>>({});

const load = useCallback(async () => {
  setLoading(true);
  try {
    await ensureProfile();
    const did = await getDeviceId();
    setMeId(did);

    // tournament
    const { data: trows, error: terr } = await supabase
      .from('tournaments')
      .select('*')
      .eq('slug', SLUG)
      .limit(1);

    if (terr) { 
      console.log('[bracket] tourney error', terr); 
      throw terr; 
    }
    console.log('[bracket] tourney rows', trows);

    const t = (trows?.[0] as Tournament) ?? null;
    setTourney(t);

    if (!t) {
      setTeams([]);
      setMatches([]);
      return;
    }

    // teams
    const { data: teamRows, error: teamErr } = await supabase
      .from('tournament_teams')
      .select('id,name,size,captain_device_id')
      .eq('tournament_id', t.id)
      .order('name', { ascending: true }); // safer than created_at for now

    if (teamErr) { 
      console.log('[bracket] team error', teamErr); 
      throw teamErr; 
    }
    setTeams((teamRows ?? []) as Team[]);
    console.log('[bracket] teams count', teamRows?.length ?? 0);

    // matches
    const { data: matchRows, error: matchErr } = await supabase
      .from('tournament_matches')
      .select('id,tournament_id,round,index_in_round,team_a_id,team_b_id,team_a_score,team_b_score,winner_id,created_at')
      .eq('tournament_id', t.id)
      .order('round', { ascending: true })
      .order('index_in_round', { ascending: true });

    if (matchErr) { 
      console.log('[bracket] match error', matchErr); 
      throw matchErr; 
    }
    setMatches((matchRows ?? []) as Match[]);
    console.log('[bracket] matches count', matchRows?.length ?? 0);

  } catch (e: any) {
    console.error('[bracket] load failed', e?.message ?? e);
    Toast.show({ type: 'error', text1: 'Load failed' });
  } finally {
    setLoading(false);
  }
}, []);


  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!tourney) return;
    const ch = supabase.channel(`bracket-${tourney.id}`);
    ch.on('postgres_changes',
      { event: '*', schema: 'public', table: 'tournament_matches', filter: `tournament_id=eq.${tourney.id}` },
      () => load()
    );
    ch.subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [tourney, load]);

  const teamById = useMemo(() => {
    const m: Record<string, Team> = {};
    for (const t of teams) m[t.id] = t;
    return m;
  }, [teams]);

  const rounds = useMemo(() => {
    const by: Record<number, Match[]> = {};
    for (const m of matches) (by[m.round] ||= []).push(m);
    return Object.keys(by)
      .map(Number)
      .sort((a, b) => a - b)
      .map(r => ({ round: r, matches: by[r].sort((a, b) => a.index_in_round - b.index_in_round) }));
  }, [matches]);

  const maxRound = rounds.length ? Math.max(...rounds.map(r => r.round)) : 0;


  
function canEditMatch(m: Match) {
  const aCap = m.team_a_id ? teamById[m.team_a_id]?.captain_device_id : '';
  const bCap = m.team_b_id ? teamById[m.team_b_id]?.captain_device_id : '';
  return !!meId && (meId === aCap || meId === bCap);
}


  async function saveScore(m: Match) {
    const edit = scoreEdits[m.id] || { a: '', b: '' };
    const a = edit.a.trim() === '' ? null : Number(edit.a);
    const b = edit.b.trim() === '' ? null : Number(edit.b);
    if (a === null || b === null || Number.isNaN(a) || Number.isNaN(b)) {
      Toast.show({ type: 'info', text1: 'Enter both scores' });
      return;
    }
    const winner = a > b ? m.team_a_id : b > a ? m.team_b_id : null;

    try {
      const { error } = await supabase
        .from('tournament_matches')
        .update({ team_a_score: a, team_b_score: b, winner_id: winner, status: 'final' })
        .eq('id', m.id);
      if (error) throw error;
      Toast.show({ type: 'success', text1: 'Saved' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Save failed', text2: e.message ?? 'Unknown error' });
    }
  }

  function makePairs(input: Team[]): Team[][] {
    const fours = input.filter(t => t.size === 4);
    const threes = input.filter(t => t.size === 3);
    const mixed: Team[] = [];
    const shuffle = <T,>(a: T[]) => [...a].sort(() => Math.random() - 0.5);
    const out: Team[][] = [];
    function drain(arr: Team[]) {
      const s = shuffle(arr);
      while (s.length >= 2) out.push([s.shift()!, s.shift()!]);
      if (s.length === 1) mixed.push(s.shift()!);
    }
    drain(fours);
    drain(threes);
    const s = shuffle(mixed);
    while (s.length >= 2) out.push([s.shift()!, s.shift()!]);
    return out;
  }

  async function seedFirstRound() {
    if (!tourney) return;
    if (matches.some(m => m.round === 1)) {
      Toast.show({ type: 'info', text1: 'Round 1 already exists' });
      return;
    }
    if (teams.length < 2) {
      Toast.show({ type: 'info', text1: 'Need at least two teams' });
      return;
    }
    try {
      const pairs = makePairs(teams);
      if (pairs.length === 0) {
        Toast.show({ type: 'info', text1: 'Not enough teams to seed' });
        return;
      }
      const rows = pairs.map((p, i) => ({
        tournament_id: tourney.id,
        round: 1,
        index_in_round: i,
        team_a_id: p[0]?.id ?? null,
        team_b_id: p[1]?.id ?? null,
      }));
      const { error } = await supabase.from('tournament_matches').insert(rows);
      if (error) throw error;
      Toast.show({ type: 'success', text1: 'Bracket seeded' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Seeding failed', text2: e.message ?? 'Unknown error' });
    }
  }

  async function buildNextRound() {
    if (!tourney || maxRound === 0) return;
    const roundMatches = matches.filter(m => m.round === maxRound);
    if (roundMatches.some(m => !m.winner_id)) {
      Toast.show({ type: 'info', text1: 'Finish current round first' });
      return;
    }
    const winners = roundMatches.map(m => m.winner_id!).filter(Boolean);
    if (winners.length < 2) {
      Toast.show({ type: 'info', text1: 'Bracket complete' });
      return;
    }
    const rows = [];
    for (let i = 0; i + 1 < winners.length; i += 2) {
      rows.push({
        tournament_id: tourney.id,
        round: maxRound + 1,
        index_in_round: rows.length,
        team_a_id: winners[i],
        team_b_id: winners[i + 1],
      });
    }
    try {
      const { error } = await supabase.from('tournament_matches').insert(rows as any);
      if (error) throw error;
      Toast.show({ type: 'success', text1: 'Next round created' });
      await load();
    } catch (e: any) {
      Toast.show({ type: 'error', text1: 'Could not create round', text2: e.message ?? 'Unknown error' });
    }
  }

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '800' },
  sub: { color: '#555', marginBottom: 8 },
  card: {
    backgroundColor: '#fff', borderRadius: 16, padding: 12, marginTop: 10, elevation: 2,
    shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }
  },
  cardTitle: { fontWeight: '700', marginBottom: 8 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fafafa', padding: 10, borderRadius: 10, marginTop: 6 },
  rowText: { fontWeight: '600' },
  bigBtn: { paddingVertical: 12, borderRadius: 12, alignItems: 'center', marginTop: 6, backgroundColor: '#007AFF' },
  bigBtnText: { color: '#fff', fontWeight: '800' },
  pill: { paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: '#ddd', borderRadius: 10, backgroundColor: '#fafafa' },
  pillText: { fontWeight: '700', color: '#111' },
  smallBtn: { backgroundColor: '#007AFF', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  smallBtnText: { color: '#fff', fontWeight: '700' },
  score: { width: 48, borderWidth: 1, borderColor: '#ddd', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, backgroundColor: '#fff', textAlign: 'center', fontWeight: '700' },
});

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={{ marginTop: 6 }}>Loading bracket…</Text>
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
    <View style={{ flex: 1, padding: 12 }}>
      <Text style={styles.title}>
        {tourney.name} {tourney.year ? `• ${tourney.year}` : ''}
      </Text>
      <Text style={styles.sub}>Bracket</Text>

      {!rounds.length && (
        <Pressable onPress={seedFirstRound} style={[styles.bigBtn, { backgroundColor: '#007AFF' }]}>
          <Text style={styles.bigBtnText}>Seed First Round</Text>
        </Pressable>
      )}

      {rounds.map(({ round, matches }) => (
        <View key={round} style={styles.card}>
          <Text style={styles.cardTitle}>Round {round}</Text>
          {matches.length === 0 ? (
            <Text style={{ color: '#666' }}>No matches.</Text>
          ) : (
            matches.map((m) => {
              const A = m.team_a_id ? teamById[m.team_a_id] : undefined;
              const B = m.team_b_id ? teamById[m.team_b_id] : undefined;
              const editable = canEditMatch(m);
              const edit = scoreEdits[m.id] ?? {
                a: m.team_a_score != null ? String(m.team_a_score) : '',
                b: m.team_b_score != null ? String(m.team_b_score) : '',
              };
              return (
                <View key={m.id} style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowText}>
                      {A ? `${A.name} (${A.size})` : 'TBD'} vs {B ? `${B.name} (${B.size})` : 'TBD'}

                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 6, alignItems: 'center' }}>
                      <TextInput
                        style={styles.score}
                        keyboardType="number-pad"
                        value={edit.a}
                        editable={editable}
                        onChangeText={(t) => setScoreEdits((prev) => ({ ...prev, [m.id]: { ...edit, a: t } }))}
                        placeholder="-"
                      />
                      <Text style={{ fontWeight: '700' }}>:</Text>
                      <TextInput
                        style={styles.score}
                        keyboardType="number-pad"
                        value={edit.b}
                        editable={editable}
                        onChangeText={(t) => setScoreEdits((prev) => ({ ...prev, [m.id]: { ...edit, b: t } }))}
                        placeholder="-"
                      />
                      <Pressable onPress={() => saveScore(m)} disabled={!editable} style={[styles.smallBtn, !editable && { opacity: 0.5 }]}>
                        <Text style={styles.smallBtnText}>Save</Text>
                      </Pressable>
                    </View>
                    {m.winner_id && (
                      <Text style={{ marginTop: 4, color: '#22c55e', fontWeight: '700' }}>
                        Winner: {teamById[m.winner_id]?.name ?? 'TBD'}
                      </Text>
                    )}
                  </View>
                </View>
              );
            })
          )}
          {round === maxRound && matches.length > 0 && matches.every(m => m.winner_id) && (
            <Pressable onPress={buildNextRound} style={[styles.pill, { alignSelf: 'flex-start', marginTop: 8 }]}>
              <Text style={styles.pillText}>Create Next Round</Text>
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}
