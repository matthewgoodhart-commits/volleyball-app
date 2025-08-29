// supabase/functions/dispatch_notifications/index.ts
// Deno runtime, no Node imports.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers":
        "authorization, x-client-info, apikey, content-type",
    },
  });
}

Deno.serve(async (req) => {
  // CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers":
          "authorization, x-client-info, apikey, content-type",
      },
    });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_ROLE_KEY = Deno.env.get("SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return json({ error: "Missing env (SUPABASE_URL or SERVICE_ROLE_KEY)" }, 500);
  }

  const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SERVICE_ROLE_KEY")!, // ✅
  { global: { fetch } }
);

  // you can pass tournament_id in request body, but it's optional here
  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const tournament_id = (body as any)?.tournament_id ?? null;

  const q = supabase
    .from("match_notify_queue")
    .select("id, tournament_id, match_id, created_at")
    .is("sent_at", null)
    .order("created_at", { ascending: true });

  if (tournament_id) q.eq("tournament_id", tournament_id);

  const { data: queue, error } = await q;
  if (error) return json({ error: error.message }, 500);

  // (we’ll add the Expo push call in a later step)
  return json({ ok: true, pending: queue?.length ?? 0 });
});
