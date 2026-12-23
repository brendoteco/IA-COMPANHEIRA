// Luna — servidor próprio (Cloudflare Worker, plano grátis)
// Chaves ficam SÓ nos Secrets do Worker. Nunca coloque chave neste arquivo,
// no GitHub, no chat ou na Luna. Veja README.md nesta pasta.
const VERSAO_SERVIDOR = "2026-12-23-luna-servidor-3";
const executadasMemoria = new Map(); // idempotência quando não há KV
const limiteMemoria = new Map();

function limpar(texto) {
  return String(texto || "")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, "[chave removida]")
    .replace(/github_pat_[A-Za-z0-9_]+/g, "[chave removida]")
    .replace(/gh[pousr]_[A-Za-z0-9]{20,}/g, "[chave removida]")
    .replace(/sk-(?:or-v1-|ant-|proj-)?[A-Za-z0-9_-]{16,}/g, "[chave removida]")
    .replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, "[chave removida]")
    .replace(/\bgsk_[A-Za-z0-9_-]{20,}\b/g, "[chave removida]")
    .replace(/\bhf_[A-Za-z0-9_-]{20,}\b/g, "[chave removida]")
    .replace(/\bEAA[A-Za-z0-9_-]{30,}\b/g, "[chave removida]")
    .replace(/\bAPP_USR-[A-Za-z0-9_-]{20,}\b/g, "[chave removida]")
    .replace(/\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g, "[token removido]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[token removido]")
    .replace(/https:\/\/hooks\.slack\.com\/services\/\S+/gi, "[webhook removido]")
    .replace(/https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\S+/gi, "[webhook removido]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{12,}/gi, "Bearer [removido]")
    .replace(/([?&](?:access_token|api_key|key|token|secret)=)[^&\s]+/gi, "$1[removido]")
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, "[documento removido]")
    .slice(0, 8000);
}
function origemPermitida(req, env) {
  const origem = req.headers.get("Origin") || "";
  const permitidas = String(env.LUNA_ORIGEM || "https://brendoteco.github.io").split(",").map(s => s.trim()).filter(Boolean);
  if (!origem) return "";
  if (permitidas.includes(origem) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origem)) return origem;
  return null;
}
function cabecalhos(req, env) {
  const origem = origemPermitida(req, env);
  const h = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Vary": "Origin"
  };
  if (origem) {
    h["Access-Control-Allow-Origin"] = origem;
    h["Access-Control-Allow-Methods"] = "GET,POST,DELETE,OPTIONS";
    h["Access-Control-Allow-Headers"] = "Authorization,Content-Type,X-Luna-Secret,X-Luna-Webhook-Secret";
    h["Access-Control-Max-Age"] = "600";
  }
  return h;
}
function json(req, env, dados, status = 200) {
  return new Response(JSON.stringify(dados), { status, headers: cabecalhos(req, env) });
}
function igualSeguro(a, b) {
  a = String(a || ""); b = String(b || "");
  let dif = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) dif |= (a.charCodeAt(i % Math.max(1, a.length)) || 0) ^ (b.charCodeAt(i % Math.max(1, b.length)) || 0);
  return dif === 0 && a.length > 0;
}
function autorizado(req, env) {
  if (!env.LUNA_PAIRING_SECRET) return false;
  const auth = req.headers.get("Authorization") || "";
  const bearer = auth.replace(/^Bearer\s+/i, "");
  return igualSeguro(bearer, env.LUNA_PAIRING_SECRET) || igualSeguro(req.headers.get("X-Luna-Secret"), env.LUNA_PAIRING_SECRET);
}
async function corpoJson(req) {
  const txt = await req.text();
  if (txt.length > 65536) throw Object.assign(new Error("pedido grande demais"), { status: 413 });
  try { return txt ? JSON.parse(txt) : {}; } catch { throw Object.assign(new Error("JSON inválido"), { status: 400 }); }
}
async function fetchTempo(url, opcoes = {}, ms = 25000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opcoes, signal: ctl.signal }); }
  finally { clearTimeout(t); }
}
async function fetchJson(url, opcoes = {}, ms = 25000) {
  const r = await fetchTempo(url, opcoes, ms);
  const txt = await r.text();
  let dados = null; try { dados = txt ? JSON.parse(txt) : null; } catch {}
  if (!r.ok) {
    const msg = (dados && dados.error && (dados.error.message || dados.error.error_user_msg)) ||
      (dados && (dados.message || dados.error_description || (typeof dados.error === "string" ? dados.error : ""))) || txt || ("serviço respondeu " + r.status);
    const e = new Error(limpar(typeof msg === "string" ? msg : JSON.stringify(msg)).slice(0, 300));
    e.status = r.status; e.ambiguo = false;
    if (r.status === 402 || r.status === 429) { e.limite = true; e.retrySegundos = Number(r.headers.get("Retry-After")) || 45; }
    throw e;
  }
  return { dados, headers: r.headers, status: r.status };
}
function provedores(env) {
  return {
    claude: !!env.ANTHROPIC_API_KEY,
    gemini: !!env.GEMINI_API_KEY,
    openrouter: !!env.OPENROUTER_API_KEY,
    groq: !!env.GROQ_API_KEY,
    huggingface: !!env.HUGGINGFACE_API_KEY,
    personalizado: !!(env.CUSTOM_AI_URL && env.CUSTOM_AI_MODEL),
    llm7: true,
    pollinations: true
  };
}
function canais(env) {
  return {
    facebook: !!(env.FACEBOOK_PAGE_ID && env.FACEBOOK_PAGE_TOKEN),
    instagram: !!(env.INSTAGRAM_USER_ID && env.INSTAGRAM_ACCESS_TOKEN),
    threads: !!(env.THREADS_USER_ID && env.THREADS_ACCESS_TOKEN),
    whatsapp: !!(env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_ACCESS_TOKEN),
    google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REFRESH_TOKEN),
    slack: !!env.SLACK_WEBHOOK_URL,
    mastodon: !!(env.MASTODON_INSTANCE && env.MASTODON_ACCESS_TOKEN),
    bluesky: !!(env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD),
    x: !!env.X_ACCESS_TOKEN,
    linkedin: !!(env.LINKEDIN_PERSON_URN && env.LINKEDIN_ACCESS_TOKEN),
    pinterest: !!(env.PINTEREST_BOARD_ID && env.PINTEREST_ACCESS_TOKEN),
    mercadopago: !!env.MERCADOPAGO_ACCESS_TOKEN,
    telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
    discord: !!env.DISCORD_WEBHOOK_URL,
    webhook: !!env.LUNA_WEBHOOK_URL
  };
}
function status(env) {
  return {
    ok: true, servidor: "Luna", versao: VERSAO_SERVIDOR,
    pareado: !!env.LUNA_PAIRING_SECRET,
    provedores: provedores(env), canais: canais(env),
    kv: !!env.LUNA_KV, tarefasAgendadas: !!env.LUNA_KV,
    webhookEntrada: !!env.LUNA_WEBHOOK_SECRET,
    limite: "cada provedor/plataforma mantém a cota e as regras dele; o servidor guarda chaves e trabalha com o celular fechado, mas não cria cota infinita"
  };
}
async function pensarOpenAI(url, chave, modelos, msgs) {
  let ultimo;
  for (const modelo of modelos) {
    try {
      const { dados } = await fetchJson(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(chave ? { Authorization: "Bearer " + chave } : {}) },
        body: JSON.stringify({ model: modelo, messages: msgs, max_tokens: 1500, temperature: 0.7 })
      }, 25000);
      const txt = dados && dados.choices && dados.choices[0] && dados.choices[0].message && dados.choices[0].message.content;
      if (txt) return String(txt).trim();
      throw new Error("resposta vazia");
    } catch (e) { ultimo = e; if (e.limite) throw e; }
  }
  throw ultimo || new Error("provedor não respondeu");
}

async function pensarClaude(env, msgs) {
  const sistema = msgs.filter(m => m.role === "system").map(m => m.content).join("\n");
  const mensagens = msgs.filter(m => m.role !== "system").map(m => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content: String(m.content || "")
  }));
  if (!mensagens.length || mensagens[0].role !== "user") mensagens.unshift({ role: "user", content: "Oi" });
  const modelo = env.ANTHROPIC_MODEL || "claude-sonnet-4-5";
  const { dados } = await fetchJson("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: modelo, max_tokens: 1500, system: sistema || undefined, messages: mensagens })
  }, 40000);
  const txt = dados && Array.isArray(dados.content) ? dados.content.filter(b => b.type === "text").map(b => b.text).join("") : "";
  if (!txt) throw new Error("Claude respondeu vazio");
  return txt.trim();
}

async function pensarGemini(env, msgs) {
  const sistema = msgs.filter(m => m.role === "system").map(m => m.content).join("\n");
  const contents = msgs.filter(m => m.role !== "system").map(m => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: String(m.content || "") }]
  }));
  const modelo = env.GEMINI_MODEL || "gemini-2.0-flash";
  const { dados } = await fetchJson("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(modelo) + ":generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({ systemInstruction: sistema ? { parts: [{ text: sistema }] } : undefined, contents, generationConfig: { maxOutputTokens: 1500, temperature: 0.7 } })
  }, 25000);
  const txt = dados && dados.candidates && dados.candidates[0] && dados.candidates[0].content &&
    (dados.candidates[0].content.parts || []).map(p => p.text || "").join("");
  if (!txt) throw new Error("Gemini respondeu vazio");
  return txt.trim();
}
async function chat(env, corpo) {
  const msgsBrutas = Array.isArray(corpo.messages) ? corpo.messages : [];
  const msgs = msgsBrutas.slice(-14).map(m => ({
    role: ["system", "user", "assistant"].includes(m && m.role) ? m.role : "user",
    content: limpar(m && m.content).slice(0, 6000)
  })).filter(m => m.content);
  if (!msgs.length) throw Object.assign(new Error("sem mensagens"), { status: 400 });
  const ordemPadrao = ["claude", "gemini", "openrouter", "groq", "huggingface", "personalizado", "llm7", "pollinations"];
  const ordem = String(env.AI_PROVIDER_ORDER || ordemPadrao.join(",")).split(",").map(s => s.trim()).filter(id => ordemPadrao.includes(id));
  const erros = [];
  for (const id of ordem) {
    try {
      let texto = "";
      if (id === "claude" && env.ANTHROPIC_API_KEY) texto = await pensarClaude(env, msgs);
      else if (id === "gemini" && env.GEMINI_API_KEY) texto = await pensarGemini(env, msgs);
      else if (id === "openrouter" && env.OPENROUTER_API_KEY)
        texto = await pensarOpenAI("https://openrouter.ai/api/v1/chat/completions", env.OPENROUTER_API_KEY,
          String(env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free,google/gemini-2.0-flash-exp:free").split(","), msgs);
      else if (id === "groq" && env.GROQ_API_KEY)
        texto = await pensarOpenAI("https://api.groq.com/openai/v1/chat/completions", env.GROQ_API_KEY,
          String(env.GROQ_MODEL || "llama-3.3-70b-versatile").split(","), msgs);
      else if (id === "huggingface" && env.HUGGINGFACE_API_KEY)
        texto = await pensarOpenAI("https://router.huggingface.co/v1/chat/completions", env.HUGGINGFACE_API_KEY,
          String(env.HUGGINGFACE_MODEL || "meta-llama/Llama-3.3-70B-Instruct").split(","), msgs);
      else if (id === "personalizado" && env.CUSTOM_AI_URL && env.CUSTOM_AI_MODEL) {
        const base = String(env.CUSTOM_AI_URL).replace(/\/+$/, "");
        texto = await pensarOpenAI(base.endsWith("/chat/completions") ? base : base + "/chat/completions",
          env.CUSTOM_AI_KEY || "", [env.CUSTOM_AI_MODEL], msgs);
      }
      else if (id === "llm7")
        texto = await pensarOpenAI("https://api.llm7.io/v1/chat/completions", env.LLM7_TOKEN || "unused",
          ["gpt-oss:20b", "codestral-latest", "mistral-Nemo-Instruct-2407"], msgs);
      else if (id === "pollinations")
        texto = await pensarOpenAI("https://text.pollinations.ai/openai", "", ["openai-fast"], msgs);
      if (texto) return { ok: true, texto: limpar(texto).slice(0, 8000), provedor: "servidor Luna · " + id };
    } catch (e) { erros.push(id + ": " + limpar(e.message).slice(0, 160)); }
  }
  const e = new Error("nenhuma rota do servidor respondeu agora (" + erros.join(" · ") + ")");
  e.status = 502; e.limite = true; e.retrySegundos = 45;
  throw e;
}
function form(obj) {
  const p = new URLSearchParams();
  Object.entries(obj).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") p.set(k, String(v)); });
  return p;
}
async function aguardarContainer(url, token, campo) {
  for (let i = 0; i < 12; i++) {
    const { dados } = await fetchJson(url + "?fields=" + campo, { headers: { Authorization: "Bearer " + token } }, 20000);
    const st = String((dados && dados[campo]) || "").toUpperCase();
    if (st === "FINISHED" || st === "PUBLISHED") return;
    if (st === "ERROR" || st === "EXPIRED") throw new Error("a plataforma recusou preparar a mídia (" + st + ")");
    await new Promise(r => setTimeout(r, 5000));
  }
  throw Object.assign(new Error("mídia ainda preparando; não repeti para não duplicar"), { ambiguo: true });
}
async function tokenGoogle(env) {
  const { dados } = await fetchJson("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: env.GOOGLE_REFRESH_TOKEN, grant_type: "refresh_token" })
  });
  if (!dados || !dados.access_token) throw new Error("Google não devolveu acesso; reconecte a conta");
  return dados.access_token;
}
function base64Url(texto) {
  const bytes = new TextEncoder().encode(String(texto || ""));
  let bin = ""; bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function executarAcao(env, acaoBruta) {
  const acao = { ...(acaoBruta || {}) };
  acao.canal = String(acao.canal || "").toLowerCase();
  acao.texto = limpar(acao.texto).trim();
  if (acao.canal === "x") acao.texto = acao.texto.slice(0, 280);
  else if (acao.canal === "bluesky") acao.texto = acao.texto.slice(0, 300);
  else if (["telegram", "discord", "webhook"].includes(acao.canal)) acao.texto = acao.texto.slice(0, 3500);
  else acao.texto = acao.texto.slice(0, 5000);
  const texto = acao.texto;
  const chaveCanal = (acao.canal === "gmail" || acao.canal === "agenda") ? "google" : acao.canal;
  if (!canais(env)[chaveCanal]) throw Object.assign(new Error("canal " + acao.canal + " não configurado no servidor"), { status: 409 });
  if (!texto && acao.canal !== "mercadopago") throw Object.assign(new Error("texto vazio"), { status: 400 });

  if (acao.canal === "facebook") {
    const { dados } = await fetchJson("https://graph.facebook.com/v23.0/" + encodeURIComponent(env.FACEBOOK_PAGE_ID) + "/feed", {
      method: "POST", headers: { Authorization: "Bearer " + env.FACEBOOK_PAGE_TOKEN, "Content-Type": "application/x-www-form-urlencoded" },
      body: form({ message: texto, link: acao.link || "" })
    });
    return { mensagem: "✅ Postei de verdade na Página do Facebook pelo servidor" + (dados.id ? "\nhttps://www.facebook.com/" + dados.id : "") + "\n“" + texto + "”", id: dados.id || "" };
  }
  if (acao.canal === "instagram") {
    const host = env.INSTAGRAM_HOST === "graph.facebook.com" ? "graph.facebook.com" : "graph.instagram.com";
    const base = "https://" + host + "/v23.0/" + encodeURIComponent(env.INSTAGRAM_USER_ID);
    const corpo = { caption: texto };
    if (/\.mp4($|\?)/i.test(acao.mediaUrl || "")) { corpo.media_type = "REELS"; corpo.video_url = acao.mediaUrl; }
    else corpo.image_url = acao.mediaUrl;
    const { dados } = await fetchJson(base + "/media", {
      method: "POST", headers: { Authorization: "Bearer " + env.INSTAGRAM_ACCESS_TOKEN, "Content-Type": "application/x-www-form-urlencoded" }, body: form(corpo)
    });
    if (!dados.id) throw Object.assign(new Error("Instagram não devolveu o container"), { ambiguo: true });
    await aguardarContainer("https://" + host + "/v23.0/" + encodeURIComponent(dados.id), env.INSTAGRAM_ACCESS_TOKEN, "status_code");
    const pub = await fetchJson(base + "/media_publish", {
      method: "POST", headers: { Authorization: "Bearer " + env.INSTAGRAM_ACCESS_TOKEN, "Content-Type": "application/x-www-form-urlencoded" },
      body: form({ creation_id: dados.id })
    });
    return { mensagem: "✅ Postei de verdade no Instagram pelo servidor" + (pub.dados.id ? " (ID " + pub.dados.id + ")" : "") + "\n“" + texto + "”", id: pub.dados.id || "" };
  }
  if (acao.canal === "threads") {
    const base = "https://graph.threads.net/v1.0/" + encodeURIComponent(env.THREADS_USER_ID);
    const corpo = { media_type: acao.mediaUrl ? (/\.mp4($|\?)/i.test(acao.mediaUrl) ? "VIDEO" : "IMAGE") : "TEXT", text: texto };
    if (corpo.media_type === "IMAGE") corpo.image_url = acao.mediaUrl;
    if (corpo.media_type === "VIDEO") corpo.video_url = acao.mediaUrl;
    const { dados } = await fetchJson(base + "/threads", {
      method: "POST", headers: { Authorization: "Bearer " + env.THREADS_ACCESS_TOKEN, "Content-Type": "application/x-www-form-urlencoded" }, body: form(corpo)
    });
    if (!dados.id) throw Object.assign(new Error("Threads não devolveu o container"), { ambiguo: true });
    await aguardarContainer("https://graph.threads.net/v1.0/" + encodeURIComponent(dados.id), env.THREADS_ACCESS_TOKEN, "status");
    const pub = await fetchJson(base + "/threads_publish", {
      method: "POST", headers: { Authorization: "Bearer " + env.THREADS_ACCESS_TOKEN, "Content-Type": "application/x-www-form-urlencoded" },
      body: form({ creation_id: dados.id })
    });
    return { mensagem: "✅ Postei de verdade no Threads pelo servidor\n“" + texto + "”", id: pub.dados.id || "" };
  }
  if (acao.canal === "whatsapp") {
    const destino = String(acao.destino || "").replace(/\D/g, "");
    if (!destino) throw Object.assign(new Error("WhatsApp sem número de destino"), { status: 400 });
    const { dados } = await fetchJson("https://graph.facebook.com/v23.0/" + encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID) + "/messages", {
      method: "POST", headers: { Authorization: "Bearer " + env.WHATSAPP_ACCESS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: destino, type: "text", text: { preview_url: false, body: texto } })
    });
    const id = dados.messages && dados.messages[0] && dados.messages[0].id;
    return { mensagem: "✅ Enviei de verdade pelo WhatsApp Cloud (servidor) para " + destino + (id ? "\nID: " + id : ""), id: id || "" };
  }
  if (acao.canal === "gmail") {
    const token = await tokenGoogle(env);
    const assunto = "=?UTF-8?B?" + base64Url(acao.assunto || "Mensagem do Brendo").replace(/-/g, "+").replace(/_/g, "/") + "?=";
    const corpoB64 = base64Url(texto).replace(/-/g, "+").replace(/_/g, "/");
    const mime = "To: " + String(acao.destino || "") + "\r\nSubject: " + assunto + "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + corpoB64;
    const { dados } = await fetchJson("https://gmail.googleapis.com/gmail/v1/users/me/messages", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: base64Url(mime) })
    });
    return { mensagem: "✅ Enviei de verdade pelo Gmail (servidor) para " + acao.destino, id: dados.id || "" };
  }
  if (acao.canal === "agenda") {
    const token = await tokenGoogle(env);
    const { dados } = await fetchJson("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ summary: texto, description: limpar(acao.descricao || ""), start: { dateTime: acao.inicio, timeZone: "America/Sao_Paulo" }, end: { dateTime: acao.fim, timeZone: "America/Sao_Paulo" } })
    });
    return { mensagem: "✅ Criei de verdade no Google Agenda (servidor): " + texto + (dados.htmlLink ? "\n" + dados.htmlLink : ""), id: dados.id || "" };
  }
  if (acao.canal === "telegram") {
    const { dados } = await fetchJson("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: texto })
    });
    if (!dados.ok) throw new Error("Telegram recusou; confira token e chat no servidor");
    return { mensagem: "🔌 Enviei de verdade no Telegram pelo servidor ✅\n“" + texto + "”", id: String(dados.result && dados.result.message_id || "") };
  }
  if (acao.canal === "discord") {
    const r = await fetchTempo(env.DISCORD_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: texto }) });
    if (!r.ok) throw new Error("Discord respondeu " + r.status);
    return { mensagem: "🔌 Enviei de verdade no Discord pelo servidor ✅\n“" + texto + "”", id: "" };
  }
  if (acao.canal === "webhook") {
    const r = await fetchTempo(env.LUNA_WEBHOOK_URL, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texto, origem: "Luna servidor", quando: new Date().toISOString() })
    });
    if (!r.ok) throw new Error("webhook respondeu " + r.status);
    return { mensagem: "🔌 Enviei de verdade pelo webhook do servidor ✅\n“" + texto + "”", id: "" };
  }
  if (acao.canal === "slack") {
    if (!/^https:\/\/hooks\.slack\.com\/services\//.test(env.SLACK_WEBHOOK_URL)) throw new Error("webhook do Slack inválido no servidor");
    const r = await fetchTempo(env.SLACK_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ payload: JSON.stringify({ text: texto }) }) });
    if (!r.ok) throw new Error("Slack respondeu " + r.status);
    return { mensagem: "✅ Postei de verdade no Slack pelo servidor\n“" + texto + "”", id: "" };
  }
  if (acao.canal === "mastodon") {
    const instancia = String(env.MASTODON_INSTANCE).replace(/\/+$/, "");
    const { dados } = await fetchJson(instancia + "/api/v1/statuses", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.MASTODON_ACCESS_TOKEN, "Content-Type": "application/json", "Idempotency-Key": acao.id || ("luna-" + Date.now()) },
      body: JSON.stringify({ status: texto, visibility: "public", language: "pt" })
    });
    return { mensagem: "✅ Postei de verdade no Mastodon pelo servidor" + (dados.url ? "\n" + dados.url : ""), id: dados.id || "" };
  }
  if (acao.canal === "bluesky") {
    const sessao = await fetchJson("https://bsky.social/xrpc/com.atproto.server.createSession", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: String(env.BLUESKY_HANDLE).replace(/^@/, ""), password: env.BLUESKY_APP_PASSWORD })
    });
    if (!sessao.dados.did || !sessao.dados.accessJwt) throw new Error("Bluesky não abriu a sessão");
    const pub = await fetchJson("https://bsky.social/xrpc/com.atproto.repo.createRecord", {
      method: "POST", headers: { Authorization: "Bearer " + sessao.dados.accessJwt, "Content-Type": "application/json" },
      body: JSON.stringify({ repo: sessao.dados.did, collection: "app.bsky.feed.post", record: { $type: "app.bsky.feed.post", text: texto, createdAt: new Date().toISOString(), langs: ["pt-BR"] } })
    });
    return { mensagem: "✅ Postei de verdade no Bluesky pelo servidor\n“" + texto + "”", id: pub.dados.uri || "" };
  }
  if (acao.canal === "x") {
    const { dados } = await fetchJson("https://api.x.com/2/tweets", {
      method: "POST", headers: { Authorization: "Bearer " + env.X_ACCESS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ text: texto })
    });
    const id = dados.data && dados.data.id;
    return { mensagem: "✅ Postei de verdade no X pelo servidor" + (id ? "\nhttps://x.com/i/web/status/" + id : ""), id: id || "" };
  }
  if (acao.canal === "linkedin") {
    const { headers } = await fetchJson("https://api.linkedin.com/rest/posts", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.LINKEDIN_ACCESS_TOKEN, "Content-Type": "application/json", "LinkedIn-Version": "202501", "X-Restli-Protocol-Version": "2.0.0" },
      body: JSON.stringify({ author: env.LINKEDIN_PERSON_URN, commentary: texto, visibility: "PUBLIC", distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false })
    });
    return { mensagem: "✅ Postei de verdade no LinkedIn pelo servidor\n“" + texto + "”", id: headers.get("x-restli-id") || "" };
  }
  if (acao.canal === "pinterest") {
    const { dados } = await fetchJson("https://api.pinterest.com/v5/pins", {
      method: "POST", headers: { Authorization: "Bearer " + env.PINTEREST_ACCESS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ board_id: env.PINTEREST_BOARD_ID, title: texto.slice(0, 100), description: texto.slice(0, 500), media_source: { source_type: "image_url", url: acao.mediaUrl } })
    });
    return { mensagem: "✅ Postei de verdade no Pinterest pelo servidor" + (dados.id ? "\nhttps://www.pinterest.com/pin/" + dados.id + "/" : ""), id: dados.id || "" };
  }
  if (acao.canal === "mercadopago") {
    const valor = Number(acao.valor);
    if (!(valor > 0)) throw Object.assign(new Error("Mercado Pago sem valor válido"), { status: 400 });
    const { dados } = await fetchJson("https://api.mercadopago.com/checkout/preferences", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.MERCADOPAGO_ACCESS_TOKEN, "Content-Type": "application/json", "X-Idempotency-Key": acao.id || ("luna-" + Date.now()) },
      body: JSON.stringify({ items: [{ title: (texto || "Cobrança Luna").slice(0, 120), quantity: 1, currency_id: "BRL", unit_price: valor }], external_reference: acao.id || "" })
    });
    const link = dados.init_point || dados.sandbox_init_point;
    if (!link) throw Object.assign(new Error("Mercado Pago não devolveu o link"), { ambiguo: true });
    return { mensagem: "✅ Criei de verdade o link oficial do Mercado Pago pelo servidor: " + texto + "\n" + link + "\nQuem paga confere e confirma no checkout oficial.", id: dados.id || "", link };
  }
  throw Object.assign(new Error("canal oficial desconhecido"), { status: 400 });
}
async function jaExecutou(env, chave) {
  if (!chave) return null;
  if (env.LUNA_KV) {
    const v = await env.LUNA_KV.get("acao:" + chave);
    return v ? JSON.parse(v) : null;
  }
  return executadasMemoria.get(chave) || null;
}
async function guardarExecucao(env, chave, resultado) {
  if (!chave) return;
  if (env.LUNA_KV) await env.LUNA_KV.put("acao:" + chave, JSON.stringify(resultado), { expirationTtl: 7 * 24 * 3600 });
  else {
    executadasMemoria.set(chave, resultado);
    if (executadasMemoria.size > 500) executadasMemoria.delete(executadasMemoria.keys().next().value);
  }
}
async function acaoAprovada(env, corpo) {
  if (corpo.aprovado !== true) throw Object.assign(new Error("ação sem aprovação exata do Brendo; nada executado"), { status: 403 });
  const expira = Number(corpo.expiraEm || 0);
  if (!expira || expira < Date.now() || expira > Date.now() + 11 * 60 * 1000)
    throw Object.assign(new Error("aprovação vencida ou inválida; peça de novo"), { status: 403 });
  const chave = String(corpo.idempotencyKey || (corpo.acao && corpo.acao.id) || "").slice(0, 120);
  const anterior = await jaExecutou(env, chave);
  if (anterior) return { ...anterior, duplicadaEvitada: true };
  const resultado = await executarAcao(env, corpo.acao || {});
  const saida = { ok: true, ...resultado };
  await guardarExecucao(env, chave, saida);
  return saida;
}
async function listarTarefas(env) {
  if (!env.LUNA_KV) return [];
  const v = await env.LUNA_KV.get("tarefas");
  return v ? JSON.parse(v) : [];
}
async function salvarTarefas(env, tarefas) {
  await env.LUNA_KV.put("tarefas", JSON.stringify(tarefas.slice(-100)));
}
async function criarTarefa(env, corpo) {
  if (!env.LUNA_KV) throw Object.assign(new Error("servidor sem KV: ligue o KV LUNA_KV para tarefas com celular fechado"), { status: 409 });
  if (corpo.aprovado !== true) throw Object.assign(new Error("tarefa sem aprovação; nada agendado"), { status: 403 });
  const quando = Number(corpo.quando) || Date.parse(corpo.quando || "");
  if (!quando || quando < Date.now() - 60000 || quando > Date.now() + 366 * 24 * 3600 * 1000)
    throw Object.assign(new Error("data/hora da tarefa inválida"), { status: 400 });
  const acao = corpo.acao || {};
  if (!canais(env)[acao.canal]) throw Object.assign(new Error("canal da tarefa não configurado no servidor"), { status: 409 });
  const tarefas = await listarTarefas(env);
  const tarefa = {
    id: "tarefa-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
    quando, acao: { canal: acao.canal, texto: limpar(acao.texto).slice(0, 3500), destino: limpar(acao.destino || "").slice(0, 200) },
    criadaEm: Date.now(), estado: "aguardando"
  };
  tarefas.push(tarefa);
  await salvarTarefas(env, tarefas);
  return { ok: true, tarefa: { id: tarefa.id, quando: tarefa.quando, canal: tarefa.acao.canal } };
}
async function rodarTarefas(env) {
  if (!env.LUNA_KV) return;
  const tarefas = await listarTarefas(env);
  let mudou = false;
  for (const t of tarefas) {
    if (t.estado !== "aguardando" || t.quando > Date.now()) continue;
    t.estado = "executando"; mudou = true;
    await salvarTarefas(env, tarefas); // trava antes: incerto não repete
    try {
      const r = await executarAcao(env, { ...t.acao, id: t.id });
      t.estado = "feita"; t.resultado = limpar(r.mensagem).slice(0, 500); t.feitaEm = Date.now();
    } catch (e) {
      t.estado = e.ambiguo ? "incerta-nao-repetir" : "falhou";
      t.erro = limpar(e.message).slice(0, 300); t.feitaEm = Date.now();
    }
    await salvarTarefas(env, tarefas);
  }
  if (mudou) await salvarTarefas(env, tarefas.filter(t => Date.now() - (t.feitaEm || t.criadaEm) < 30 * 24 * 3600 * 1000));
}
function limiteOk(req) {
  const ip = req.headers.get("CF-Connecting-IP") || "local";
  const janela = Math.floor(Date.now() / 60000);
  const chave = ip + ":" + janela;
  const n = (limiteMemoria.get(chave) || 0) + 1;
  limiteMemoria.set(chave, n);
  if (limiteMemoria.size > 2000) limiteMemoria.clear();
  return n <= 120;
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (origemPermitida(req, env) === null) return json(req, env, { ok: false, erro: "origem não permitida" }, 403);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cabecalhos(req, env) });
    if (!limiteOk(req)) return json(req, env, { ok: false, erro: "muitos pedidos neste minuto; espera um pouco" }, 429);
    try {
      if (url.pathname === "/" && req.method === "GET") {
        return new Response("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Luna servidor</title><body style='font-family:system-ui;background:#17102b;color:#fff;padding:24px'><h1>🌙 Servidor da Luna no ar</h1><p>Versão " + VERSAO_SERVIDOR + ".</p><p>Volte para a Luna → Poderes → 🖥️ Servidor e contas conectadas, cole esta URL e o segredo de pareamento.</p><p>Nunca compartilhe o segredo nem as chaves.</p>",
          { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
      }
      if (url.pathname === "/health" && req.method === "GET")
        return json(req, env, { ok: true, servidor: "Luna", versao: VERSAO_SERVIDOR, pareado: !!env.LUNA_PAIRING_SECRET });
      if (url.pathname === "/webhook/entrada" && req.method === "POST") {
        if (!env.LUNA_WEBHOOK_SECRET || !igualSeguro(req.headers.get("X-Luna-Webhook-Secret"), env.LUNA_WEBHOOK_SECRET))
          return json(req, env, { ok: false, erro: "webhook sem segredo válido" }, 401);
        const corpo = await corpoJson(req);
        if (env.LUNA_KV) {
          const v = await env.LUNA_KV.get("eventos");
          const eventos = v ? JSON.parse(v) : [];
          eventos.push({ quando: Date.now(), texto: limpar(corpo.texto || corpo.mensagem || JSON.stringify(corpo)).slice(0, 1000) });
          await env.LUNA_KV.put("eventos", JSON.stringify(eventos.slice(-50)));
        }
        return json(req, env, { ok: true, recebido: true, guardado: !!env.LUNA_KV });
      }
      if (!env.LUNA_PAIRING_SECRET)
        return json(req, env, { ok: false, erro: "falta criar o Secret LUNA_PAIRING_SECRET no Worker" }, 503);
      if (!autorizado(req, env)) return json(req, env, { ok: false, erro: "segredo de pareamento inválido" }, 401);

      if (url.pathname === "/status" && req.method === "GET") return json(req, env, status(env));
      if (url.pathname === "/memorias" && req.method === "GET") {
        const v = env.LUNA_KV ? await env.LUNA_KV.get("memorias-claude") : null;
        if (!v) return json(req, env, { ok: false, erro: "nenhum pacote de memórias guardado no servidor ainda" }, 404);
        return json(req, env, { ok: true, pacote: JSON.parse(v) });
      }
      if (url.pathname === "/chat" && req.method === "POST") return json(req, env, await chat(env, await corpoJson(req)));
      if (url.pathname === "/acao" && req.method === "POST") return json(req, env, await acaoAprovada(env, await corpoJson(req)));
      if (url.pathname === "/tarefa" && req.method === "POST") return json(req, env, await criarTarefa(env, await corpoJson(req)));
      if (url.pathname === "/tarefas" && req.method === "GET") {
        const tarefas = await listarTarefas(env);
        return json(req, env, { ok: true, tarefas: tarefas.map(t => ({ id: t.id, quando: t.quando, canal: t.acao.canal, estado: t.estado })) });
      }
      if (url.pathname === "/tarefa" && req.method === "DELETE") {
        if (!env.LUNA_KV) return json(req, env, { ok: false, erro: "sem KV" }, 409);
        const id = url.searchParams.get("id") || "";
        const tarefas = (await listarTarefas(env)).filter(t => t.id !== id);
        await salvarTarefas(env, tarefas);
        return json(req, env, { ok: true, removida: id });
      }
      if (url.pathname === "/eventos" && req.method === "GET") {
        const v = env.LUNA_KV ? await env.LUNA_KV.get("eventos") : null;
        return json(req, env, { ok: true, eventos: v ? JSON.parse(v) : [] });
      }
      return json(req, env, { ok: false, erro: "rota não encontrada" }, 404);
    } catch (e) {
      return json(req, env, { ok: false, erro: limpar(e.message || "erro no servidor"), ambiguo: !!e.ambiguo, limite: !!e.limite, retrySegundos: e.retrySegundos || 0 }, e.status || 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(rodarTarefas(env));
  }
};
