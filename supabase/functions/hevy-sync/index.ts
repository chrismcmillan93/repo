// hevy-sync — mirrors Chris's Hevy workouts into the `fitness` schema.
//
// Called from the Fitness app's Lifting tab (button, or automatically when
// the tab opens and the last sync is older than a few hours). Requires a
// signed-in caller whose email matches HEVY_OWNER_EMAIL, so nobody else
// with an account on this project can pull Chris's data into theirs.
//
// Secrets (Dashboard -> Edge Functions -> Secrets):
//   HEVY_API_KEY      Hevy Pro API key (Hevy app -> Settings -> Developer)
//   HEVY_OWNER_EMAIL  the one account allowed to sync
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
//
// First run: full history via /v1/workouts. Later runs: incremental via
// /v1/workouts/events since the stored high-water mark (handles edits and
// deletes). Exercise templates refresh weekly. Body weight (Hevy body
// measurements) is copied into fitness.daily_logs (weight_source = 'hevy') unless you typed a weight
// for that day in the app (weight_source = 'manual', which always wins), so you never re-enter it.
//
// A Hevy workout whose title matches the day's planned (or picked) lift session ticks `session:lift`
// once (fitness.hevy_autoticks remembers the day, so unticking by hand sticks). Only from 30 Nov 2026,
// looking back a week. A workout that doesn't match is left alone; the app flags it on the day.
//
// Also runs on a schedule: pg_cron posts every half hour with the x-cron-key
// header (the same key garmin-sync uses, fitness.garmin_config.cron_key), and
// the sync then runs for the one user that has synced before.

import { createClient } from "jsr:@supabase/supabase-js@2";

const HEVY = "https://api.hevyapp.com/v1";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function hevyGet(path: string, apiKey: string): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${HEVY}${path}`, { headers: { "api-key": apiKey, accept: "application/json" } });
    if (res.status === 429 || res.status >= 500) {
      const wait = Number(res.headers.get("retry-after")) * 1000 || 1500 * (attempt + 1);
      await sleep(wait);
      continue;
    }
    if (res.status === 404) return null; // Hevy returns 404 for an empty page
    if (!res.ok) throw new Error(`Hevy ${path} -> HTTP ${res.status}`);
    return await res.json();
  }
  throw new Error(`Hevy ${path} kept failing (rate limit or server error)`);
}

// deno-lint-ignore no-explicit-any
function rowsFor(userId: string, w: any) {
  const workout = {
    user_id: userId,
    hevy_id: w.id,
    title: w.title ?? "",
    routine_id: w.routine_id ?? null,
    start_time: w.start_time,
    end_time: w.end_time ?? null,
    hevy_updated_at: w.updated_at ?? null,
    synced_at: new Date().toISOString(),
  };
  // deno-lint-ignore no-explicit-any
  const sets = (w.exercises ?? []).flatMap((ex: any) =>
    // deno-lint-ignore no-explicit-any
    (ex.sets ?? []).map((s: any) => ({
      user_id: userId,
      hevy_workout_id: w.id,
      exercise_index: ex.index,
      set_index: s.index,
      exercise_template_id: ex.exercise_template_id,
      exercise_title: ex.title ?? "",
      set_type: s.type ?? "normal",
      weight_kg: s.weight_kg ?? null,
      reps: s.reps ?? null,
      distance_m: s.distance_meters ?? null,
      duration_s: s.duration_seconds ?? null,
      rpe: s.rpe ?? null,
      performed_at: w.start_time,
    }))
  );
  return { workout, sets };
}

// ---- auto-tick the day's lift session from Hevy ----
const AUTOTICK_FROM = "2026-11-30";
const londonDate = (d: Date | string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(d));
const norm = (t: unknown) => String(t ?? "").trim().toLowerCase();

// deno-lint-ignore no-explicit-any
async function autoTick(admin: any, uid: string): Promise<number> {
  const today = londonDate(new Date());
  let from = londonDate(new Date(Date.now() - 7 * 864e5));
  if (from < AUTOTICK_FROM) from = AUTOTICK_FROM;
  if (from > today) return 0;
  const since = new Date(Date.parse(`${from}T00:00:00Z`) - 864e5).toISOString();
  const q = (table: string, cols: string) => admin.from(table).select(cols).eq("user_id", uid).gte("log_date", from).lte("log_date", today);
  const [wk, ticks, checks, picks, swaps] = await Promise.all([
    admin.from("hevy_workouts").select("hevy_id, title, start_time").eq("user_id", uid).gte("start_time", since),
    q("hevy_autoticks", "log_date"), q("daily_checks", "log_date, item_id, is_checked"), q("pick_sessions", "log_date, kind, session"), q("day_swaps", "log_date, source_date"),
  ]);
  for (const r of [wk, ticks, checks, picks, swaps]) if (r.error) throw new Error(r.error.message);
  // deno-lint-ignore no-explicit-any
  const byDay = new Map<string, any[]>();
  // deno-lint-ignore no-explicit-any
  (wk.data ?? []).forEach((w: any) => { const d = londonDate(w.start_time); if (d >= from && d <= today) byDay.set(d, [...(byDay.get(d) ?? []), w]); });
  if (!byDay.size) return 0;
  // A workout with no logged sets is a started-and-abandoned session, not a workout.
  const ids = [...byDay.values()].flat().map((w) => w.hevy_id);
  const { data: withSets, error: se } = await admin.from("hevy_sets").select("hevy_workout_id").eq("user_id", uid).in("hevy_workout_id", ids);
  if (se) throw new Error(se.message);
  // deno-lint-ignore no-explicit-any
  const real = new Set((withSets ?? []).map((r: any) => r.hevy_workout_id));
  // deno-lint-ignore no-explicit-any
  const source = new Map((swaps.data ?? []).map((x: any) => [x.log_date, x.source_date]));
  const planDates = [...byDay.keys()].map((d) => source.get(d) ?? d);
  const { data: plan, error: pe } = await admin.from("plan_days").select("date, type, session").eq("plan_version", "v2").in("date", planDates);
  if (pe) throw new Error(pe.message);
  // deno-lint-ignore no-explicit-any
  const done = new Set((ticks.data ?? []).map((t: any) => t.log_date));
  let n = 0;
  for (const [day, list] of byDay) {
    if (done.has(day)) continue;
    // deno-lint-ignore no-explicit-any
    const on = (id: string) => (checks.data ?? []).some((c: any) => c.log_date === day && c.item_id === id && c.is_checked);
    let wanted: string[];
    if (on("pick:weights")) {
      // deno-lint-ignore no-explicit-any
      const named = (picks.data ?? []).find((p: any) => p.log_date === day && p.kind === "weights")?.session;
      wanted = named ? [norm(named)] : [];
    } else if (on("pick:cardio")) continue;
    else {
      // deno-lint-ignore no-explicit-any
      wanted = (plan ?? []).filter((p: any) => p.date === (source.get(day) ?? day) && p.type === "lift").map((p: any) => norm(p.session));
    }
    if (!wanted.length) continue;
    // deno-lint-ignore no-explicit-any
    const hit = list.find((w: any) => real.has(w.hevy_id) && wanted.includes(norm(w.title)));
    if (!hit) continue;
    if (!on("session:lift")) {
      const { error: e1 } = await admin.from("daily_checks").upsert(
        { user_id: uid, log_date: day, item_id: "session:lift", is_checked: true, updated_at: new Date().toISOString() },
        { onConflict: "user_id,log_date,item_id" });
      if (e1) throw new Error(`daily_checks: ${e1.message}`);
      n++;
    }
    const { error: e2 } = await admin.from("hevy_autoticks").upsert(
      { user_id: uid, log_date: day, item_id: "session:lift", hevy_workout_id: hit.hevy_id }, { onConflict: "user_id,log_date", ignoreDuplicates: true });
    if (e2) throw new Error(`hevy_autoticks: ${e2.message}`);
  }
  return n;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const apiKey = Deno.env.get("HEVY_API_KEY");
  const ownerEmail = (Deno.env.get("HEVY_OWNER_EMAIL") ?? "").trim().toLowerCase();
  if (!apiKey || !ownerEmail) {
    return json({ error: "not_configured", message: "HEVY_API_KEY and HEVY_OWNER_EMAIL secrets are not set yet." }, 503);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    db: { schema: "fitness" },
    auth: { persistSession: false },
  });

  // Who's calling? Either the scheduler (cron key) or the signed-in owner.
  let user: { id: string };
  const cronKey = req.headers.get("x-cron-key");
  if (cronKey) {
    const { data: cfg } = await admin.from("garmin_config").select("cron_key").eq("id", 1).maybeSingle();
    if (!cfg || cronKey !== cfg.cron_key) return json({ error: "forbidden" }, 403);
    const { data: st } = await admin.from("hevy_sync_state").select("user_id").limit(1).maybeSingle();
    if (!st) return json({ ok: true, note: "no user has synced yet" });
    user = { id: st.user_id };
  } else {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData?.user) return json({ error: "not_signed_in" }, 401);
    if ((userData.user.email ?? "").toLowerCase() !== ownerEmail) return json({ error: "not_allowed" }, 403);
    user = userData.user;
  }

  const runStartedAt = new Date().toISOString();
  let upserted = 0, deleted = 0, templates = 0, weights = 0, ticked = 0;

  const saveWorkout = async (w: any) => {
    const { workout, sets } = rowsFor(user.id, w);
    const { error: e1 } = await admin.from("hevy_workouts").upsert(workout, { onConflict: "user_id,hevy_id" });
    if (e1) throw e1;
    // Replace the workout's sets wholesale, so sets removed in Hevy go too.
    const { error: e2 } = await admin.from("hevy_sets").delete().eq("user_id", user.id).eq("hevy_workout_id", w.id);
    if (e2) throw e2;
    if (sets.length) {
      const { error: e3 } = await admin.from("hevy_sets").insert(sets);
      if (e3) throw e3;
    }
    upserted++;
  };

  try {
    // 1. Exercise templates, at most weekly.
    const { data: newestTpl } = await admin.from("hevy_exercise_templates")
      .select("synced_at").order("synced_at", { ascending: false }).limit(1).maybeSingle();
    const weekAgo = Date.now() - 7 * 864e5;
    if (!newestTpl || new Date(newestTpl.synced_at).getTime() < weekAgo) {
      for (let page = 1; ; page++) {
        const body = await hevyGet(`/exercise_templates?page=${page}&pageSize=100`, apiKey);
        const list = body?.exercise_templates ?? [];
        if (!list.length) break;
        // deno-lint-ignore no-explicit-any
        const rows = list.map((t: any) => ({
          id: t.id,
          title: t.title ?? "",
          type: t.type ?? null,
          primary_muscle_group: t.primary_muscle_group ?? null,
          secondary_muscle_groups: t.secondary_muscle_groups ?? [],
          equipment: t.equipment ?? null,
          is_custom: !!t.is_custom,
          synced_at: runStartedAt,
        }));
        const { error } = await admin.from("hevy_exercise_templates").upsert(rows, { onConflict: "id" });
        if (error) throw error;
        templates += rows.length;
        if (page >= (body.page_count ?? page)) break;
      }
    }

    // 2. Workouts: full on first run, incremental after.
    const { data: syncState } = await admin.from("hevy_sync_state")
      .select("last_event_at").eq("user_id", user.id).maybeSingle();

    if (!syncState?.last_event_at) {
      for (let page = 1; ; page++) {
        const body = await hevyGet(`/workouts?page=${page}&pageSize=10`, apiKey);
        const list = body?.workouts ?? [];
        if (!list.length) break;
        for (const w of list) await saveWorkout(w);
        if (page >= (body.page_count ?? page)) break;
      }
    } else {
      const since = encodeURIComponent(syncState.last_event_at);
      for (let page = 1; ; page++) {
        const body = await hevyGet(`/workouts/events?since=${since}&page=${page}&pageSize=10`, apiKey);
        const events = body?.events ?? [];
        if (!events.length) break;
        for (const ev of events) {
          if (ev.type === "deleted" && ev.id) {
            const { error } = await admin.from("hevy_workouts").delete().eq("user_id", user.id).eq("hevy_id", ev.id);
            if (error) throw error;
            deleted++;
          } else if (ev.workout) {
            await saveWorkout(ev.workout);
          }
        }
        if (page >= (body.page_count ?? page)) break;
      }
    }

    // 3. Body weight: copy into daily_logs where no weigh-in exists for that day.
    // Hevy lists them newest first, 10 a page; a few pages cover years, so read them all (capped at 30 pages).
    const found: { date: string; weight_kg: number }[] = [];
    for (let page = 1; page <= 30; page++) {
      const body = await hevyGet(`/body_measurements?page=${page}&pageSize=10`, apiKey);
      const list = body?.body_measurements ?? [];
      if (!list.length) break;
      // deno-lint-ignore no-explicit-any
      list.forEach((m: any) => { if (m.weight_kg != null && m.date) found.push({ date: String(m.date).slice(0, 10), weight_kg: Number(m.weight_kg) }); });
      if (page >= (body.page_count ?? page)) break;
    }
    if (found.length) {
      const dates = found.map((f) => f.date);
      const { data: have } = await admin.from("daily_logs").select("log_date, weight_kg, weight_source")
        .eq("user_id", user.id).in("log_date", dates);
      const cur = new Map((have ?? []).map((l) => [l.log_date, l]));
      for (const f of found) {
        if (!(f.weight_kg > 20 && f.weight_kg < 400)) continue;
        const row = cur.get(f.date);
        const has = !!row && row.weight_kg != null;
        const w = Math.round(f.weight_kg * 100) / 100; // the column keeps two decimals (Hevy can send 100.697)
        const same = has && Number(row.weight_kg) === w;
        // A weight typed in the app always wins (and so does one typed before the source was recorded, unless it is Hevy's own value).
        // Hevy and the old Garmin-filled values follow Hevy, so a correction made in Hevy comes through.
        if (has && (row.weight_source === "manual" || (row.weight_source == null && !same))) continue;
        if (same && row.weight_source === "hevy") continue;
        const { error } = await admin.from("daily_logs").upsert({ user_id: user.id, log_date: f.date, weight_kg: w, weight_source: "hevy" }, { onConflict: "user_id,log_date" });
        if (error) throw error;
        cur.set(f.date, { log_date: f.date, weight_kg: w, weight_source: "hevy" });
        weights++;
      }
    }

    // 4. Tick today's (and the last week's) lift session when the Hevy title matches the plan.
    ticked = await autoTick(admin, user.id);

    await admin.from("hevy_sync_state").upsert({
      user_id: user.id,
      last_event_at: runStartedAt,
      last_run_at: new Date().toISOString(),
      last_status: "ok",
      last_message: `${upserted} workouts updated, ${deleted} removed${templates ? `, ${templates} exercises refreshed` : ""}${weights ? `, ${weights} weigh-ins filled in` : ""}${ticked ? `, ${ticked} session${ticked === 1 ? "" : "s"} ticked` : ""}`,
    }, { onConflict: "user_id" });

    return json({ ok: true, upserted, deleted, templates, weights, ticked });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await admin.from("hevy_sync_state").upsert({
      user_id: user.id, last_run_at: new Date().toISOString(), last_status: "error", last_message: message,
    }, { onConflict: "user_id" });
    return json({ error: "sync_failed", message }, 502);
  }
});
