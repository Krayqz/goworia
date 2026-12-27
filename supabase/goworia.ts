// Goworia: Supabase Edge Function mit dem Namen "goworia".
// Sie hält den Groq-Schlüssel geheim und leitet Sprache und Text weiter.
// Secrets (Edge Functions → Secrets):
//   GROQ_API_KEY     dein Schlüssel von console.groq.com (Gratis-Tarif)
//   GOWORIA_EMAIL    freiwillig: nur diese E-Mails dürfen mit Vera sprechen, mehrere mit Komma trennen.
//                    Ohne diesen Eintrag darf es jedes angemeldete Konto.

const API = "https://api.groq.com/openai/v1";
// Das Gratis-Kontingent gilt je Modell. Ist das erste aufgebraucht, übernimmt das zweite.
const CHAT_MODELS = [
  { model: "openai/gpt-oss-120b", reasoning_effort: "low", include_reasoning: false },
  { model: "qwen/qwen3.8-27b", reasoning_effort: "none", reasoning_format: "hidden" },
];
const EAR_MODELS = ["whisper-large-v3", "whisper-large-v3-turbo"];
const PER_DAY = 400; // Anfragen pro Konto und Tag, ein gesprochener Satz braucht zwei
const MAX_AUDIO = 6_000_000;
const MAX_TEXT = 60_000;

const cors = {
  "Access-Control-Allow-Origin": "https://krayqz.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (code: string, status: number) => json({ code }, status);

// Der Reihe nach versuchen: weiter, wenn das Kontingent eines Modells leer oder es gestört ist
async function groq<T>(models: T[], send: (m: T) => Promise<Response>): Promise<Response> {
  let res!: Response;
  for (const m of models) {
    res = await send(m);
    if (res.ok || (res.status !== 429 && res.status !== 404 && res.status < 500)) return res;
    if (m !== models.at(-1)) console.warn("Groq", res.status, (await res.text()).slice(0, 300));
  }
  return res;
}

// Wie sicher war die Erkennung? sure ist 0 bei voller Sicherheit und wird negativ, je unsicherer.
const DOUBT = -0.45;
type Part = { avg_logprob?: number; no_speech_prob?: number; compression_ratio?: number; start?: number; end?: number };
function rate(r: { text?: string; duration?: number; segments?: Part[] }) {
  const parts = r.segments ?? [];
  let time = 0, sum = 0;
  for (const p of parts) {
    const d = Math.max(0.1, (p.end ?? 0) - (p.start ?? 0));
    time += d;
    sum += d * (p.avg_logprob ?? 0);
  }
  const sure = time ? sum / time : 0;
  const silent = parts.length ? Math.min(...parts.map((p) => p.no_speech_prob ?? 0)) : 0;
  const loop = Math.max(0, ...parts.map((p) => p.compression_ratio ?? 0));
  return {
    text: String(r.text ?? "").trim(),
    sure,
    bad: sure < -1 || loop > 2.4 || (silent > 0.6 && sure < DOUBT),
    // Nur Messwerte fürs Protokoll, nie den Text
    note: `Dauer ${r.duration ?? "?"} sicher ${sure.toFixed(2)} still ${silent.toFixed(2)} Schleife ${loop.toFixed(2)}`,
  };
}

// Fehler auf kurze Codes abbilden, die die Seite auf Deutsch erklärt
async function groqError(res: Response) {
  const text = await res.text();
  console.error("Groq", res.status, text.slice(0, 500));
  if (res.status === 401) return fail("bad_key", 502);
  if (res.status === 429) return fail(/per day/i.test(text) ? "day_limit" : "rate_limited", 429);
  return fail("upstream_error", 502);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return fail("bad_request", 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    // Beim Einfügen rutschen leicht Anführungszeichen oder der Name mit hinein: nur den Schlüssel selbst nehmen
    const stored = Deno.env.get("GROQ_API_KEY")?.trim() ?? "";
    const key = stored.match(/gsk_[A-Za-z0-9]+/)?.[0] ?? stored;
    const allowed = (Deno.env.get("GOWORIA_EMAIL") ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
    if (!key) return fail("no_secrets", 503);
    // Nur Länge und Anfang prüfen, nie den Schlüssel selbst ins Protokoll schreiben
    if (!/^gsk_[A-Za-z0-9]{40,}$/.test(key)) {
      console.error("GROQ_API_KEY sieht falsch aus. Länge:", key.length, "beginnt mit gsk_:", key.startsWith("gsk_"));
      return fail("bad_key", 502);
    }

    // Wer fragt? Supabase prüft das Token.
    const auth = {
      Authorization: req.headers.get("authorization") ?? "",
      apikey: req.headers.get("apikey") ?? "",
    };
    const who = await fetch(`${url}/auth/v1/user`, { headers: auth });
    if (!who.ok) return fail("session_expired", 401);
    const user = await who.json();
    if (!user.email_confirmed_at || (allowed.length && !allowed.includes(String(user.email).toLowerCase()))) return fail("no_access", 403);

    const count = await fetch(`${url}/rest/v1/rpc/goworia_zaehlen`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: "{}",
    });
    if (!count.ok) return fail("no_table", 503);
    if (Number(await count.json()) > PER_DAY) return fail("day_limit", 429);

    // Aufnahme in Text
    if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File) || !file.size || file.size > MAX_AUDIO) return fail("bad_request", 400);
      const listen = (ru: boolean) => groq(EAR_MODELS, (model) => {
        const out = new FormData();
        out.append("model", model);
        out.append("file", file, file.name);
        out.append("language", ru ? "ru" : "de");
        out.append("temperature", "0");
        out.append("response_format", "verbose_json");
        out.append("prompt", ru ? "Ученик говорит по-русски с учительницей." : "Ein Gespräch mit der Russischlehrerin.");
        return fetch(`${API}/audio/transcriptions`, {
          method: "POST", headers: { Authorization: `Bearer ${key}` }, body: out,
        });
      });
      let ru = form.get("lang") !== "de";
      const res = await listen(ru);
      if (!res.ok) return await groqError(res);
      let best = rate(await res.json());
      console.log("Gehört", ru ? "ru" : "de", best.note);
      // Klingt es nicht nach Russisch, war es vielleicht Deutsch: noch einmal auf Deutsch hören
      if (ru && form.get("only") !== "1" && best.text && best.sure < DOUBT) {
        const again = await listen(false);
        if (again.ok) {
          const de = rate(await again.json());
          console.log("Gehört de", de.note);
          if (de.text && !de.bad && (best.bad || de.sure > best.sure + 0.15)) { best = de; ru = false; }
        } else console.warn("Groq", again.status, (await again.text()).slice(0, 300));
      }
      if (best.text && best.bad) return json({ code: "unsure" }, 422);
      return json({ text: best.text, lang: ru ? "ru" : "de" });
    }

    // Gespräch (Antwort fließt Stück für Stück) oder Wörterbuch (JSON)
    const raw = await req.text();
    if (raw.length > MAX_TEXT) return fail("bad_request", 413);
    const body = JSON.parse(raw);
    const messages = body.messages;
    if (!Array.isArray(messages) || !messages.length || messages.length > 40 ||
      messages.some((m) => !["system", "user", "assistant"].includes(m?.role) || typeof m.content !== "string")) {
      return fail("bad_request", 400);
    }
    const res = await groq(CHAT_MODELS, (settings) =>
      fetch(`${API}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          ...settings,
          max_completion_tokens: 1500,
          messages: messages.map(({ role, content }) => ({ role, content })),
          ...(body.json ? { response_format: { type: "json_object" } } : { stream: true }),
        }),
      }));
    if (!res.ok) return await groqError(res);
    if (body.json) return json({ text: (await res.json()).choices?.[0]?.message?.content ?? "" });

    let rest = "";
    const text = res.body!.pipeThrough(new TextDecoderStream()).pipeThrough(
      new TransformStream<string, string>({
        transform(chunk, out) {
          rest += chunk;
          const lines = rest.split("\n");
          rest = lines.pop()!;
          for (const l of lines) {
            if (!l.startsWith("data: ") || l.startsWith("data: [DONE]")) continue;
            const piece = JSON.parse(l.slice(6)).choices?.[0]?.delta?.content;
            if (piece) out.enqueue(piece);
          }
        },
      }),
    ).pipeThrough(new TextEncoderStream());
    return new Response(text, { headers: { ...cors, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (e) {
    console.error(e);
    return fail("upstream_error", 500);
  }
});
