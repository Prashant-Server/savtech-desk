// Reads photos and text for the app. The Anthropic key lives here, never in the browser.
// Deploy as an Edge Function named "ai" with "Verify JWT" switched OFF (this function checks the login itself).
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (code: string, message: string, s: number) => json({ error: { code, message } }, s);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("bad_request", "POST only", 405);
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const auth = req.headers.get("Authorization") || "";
  // who is calling, and is the login active?
  const me = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } });
  if (!me.ok) return fail("unauthorized", "Sign in again.", 401);
  const uid = (await me.json()).id;
  const pr = await fetch(`${url}/rest/v1/profiles?id=eq.${uid}&select=active`, { headers: { apikey: anon, Authorization: auth } });
  const rows = pr.ok ? await pr.json() : [];
  if (!rows.length || rows[0].active === false) return fail("forbidden", "This login is not active.", 403);

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return fail("no_key", "No AI key is saved on the server.", 400);
  let b: { prompt?: string; images?: string[]; maxTokens?: number };
  try { b = await req.json(); } catch { return fail("bad_request", "bad request", 400); }
  const content: unknown[] = [];
  for (const im of (b.images || []).slice(0, 8)) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: im } });
  content.push({ type: "text", text: String(b.prompt || "") });
  const maxTokens = b.maxTokens && b.maxTokens > 0 && b.maxTokens <= 16000 ? b.maxTokens : 8000;
  let r: Response;
  try {
    r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("AI_MODEL") || "claude-sonnet-5-5", max_tokens: maxTokens, messages: [{ role: "user", content }] }),
    });
  } catch { return fail("offline", "The AI service could not be reached.", 502); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const st = r.status;
    if (st === 401 || st === 403) return fail("bad_key", "The AI key was not accepted.", 502);
    if (st === 429) return fail("rate_limited", "The AI service is busy.", 429);
    if (st === 413) return fail("prompt_too_large", "Too much to read at once.", 413);
    return fail("upstream_error", (j && j.error && j.error.message) || "The AI service failed.", 502);
  }
  const text = (j.content || []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
  return json({ text });
});
