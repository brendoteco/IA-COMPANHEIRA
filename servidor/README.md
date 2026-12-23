# 🖥️ Servidor da Luna — instalar uma vez (grátis)

É este servidor que faltava para a Luna ficar mais perto do Muse: ele guarda as
chaves fora do celular, pensa pelas suas contas de IA, executa o botão final
pelas APIs oficiais e roda tarefas agendadas mesmo com o celular fechado.

**Verdade sem enrolação:** servidor não cria cota infinita nem libera conta
sozinho. Cada provedor (Gemini, Meta, Google, X…) mantém cota, permissão,
revisão de app e cobrança dele. O que muda: a chave fica protegida no servidor,
a Luna trabalha fechada e você conecta cada conta uma vez só.

## Passo a passo pelo celular (Cloudflare, plano grátis)

1. Crie/entre na conta grátis em https://dash.cloudflare.com (login só lá).
2. **Workers & Pages → Create → Create Worker**. Nome sugerido: `luna-servidor`.
3. Toque **Deploy** para criar, depois **Edit code**, apague o exemplo, cole
   todo o conteúdo de `worker.js` desta pasta e toque **Deploy** de novo.
4. No Worker: **Settings → Variables and Secrets → Add → Secret**
   - Nome: `LUNA_PAIRING_SECRET`
   - Valor: invente um segredo forte só seu (32+ caracteres, letras e números).
     É o mesmo que você cola depois na Luna. **Nunca mande no chat/GitHub.**
5. (Recomendado) **Storage & Databases → KV → Create namespace** chamado
   `luna`. Volte no Worker: **Settings → Bindings → Add → KV namespace**,
   nome da variável exatamente `LUNA_KV`, escolha o namespace criado.
   Sem KV ela pensa e executa, mas não agenda tarefa com celular fechado.
6. (Para tarefa agendada) Worker → **Settings → Triggers → Cron Triggers →
   Add**, expressão: `*/5 * * * *`
7. Copie a URL do Worker (algo como `https://luna-servidor.SEU-USUARIO.workers.dev`).
8. Abra a Luna → **Poderes → 🖥️ Servidor e contas conectadas**, cole a URL e
   o mesmo `LUNA_PAIRING_SECRET`, toque **Conectar e testar servidor**.
   Tem que aparecer ✅ com provedores/canais configurados.

## Conectar as contas (Secrets no Worker, um por vez)

Adicione só o que você usa, sempre como **Secret** (nunca variável comum,
nunca no código). Depois volte na Luna e toque em testar de novo.

### Cérebros de IA (pelo menos um já ajuda muito)
- `GEMINI_API_KEY` — chave grátis do Google AI Studio (opcional `GEMINI_MODEL`)
- `OPENROUTER_API_KEY` — uso só modelo `:free` (opcional `OPENROUTER_MODEL`)
- `GROQ_API_KEY` — chave grátis do Groq (opcional `GROQ_MODEL`)
- `HUGGINGFACE_API_KEY` — token grátis (opcional `HUGGINGFACE_MODEL`)
- `LLM7_TOKEN` — opcional; sem ele tenta anônimo
- `CUSTOM_AI_URL` + `CUSTOM_AI_MODEL` (+ `CUSTOM_AI_KEY`) — outro provedor
  compatível com OpenAI
- Sem nenhuma chave: LLM7 e Pollinations sem conta continuam como reserva.

### Canais oficiais (botão final pelo servidor)
- Facebook Página: `FACEBOOK_PAGE_ID` + `FACEBOOK_PAGE_TOKEN`
  (app Meta com `pages_manage_posts`)
- Instagram profissional: `INSTAGRAM_USER_ID` + `INSTAGRAM_ACCESS_TOKEN`
  (opcional `INSTAGRAM_HOST=graph.facebook.com`)
- Threads: `THREADS_USER_ID` + `THREADS_ACCESS_TOKEN`
- WhatsApp Cloud: `WHATSAPP_PHONE_NUMBER_ID` + `WHATSAPP_ACCESS_TOKEN`
  (texto livre só na janela de 24h; fora dela, template aprovado; pode cobrar)
- Google Gmail/Agenda: `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` +
  `GOOGLE_REFRESH_TOKEN` (OAuth oficial da sua conta; nunca a senha)
- Telegram: `TELEGRAM_BOT_TOKEN` (@BotFather) + `TELEGRAM_CHAT_ID`
- Discord: `DISCORD_WEBHOOK_URL` · Slack: `SLACK_WEBHOOK_URL`
- Webhook Make/n8n/Zapier: `LUNA_WEBHOOK_URL`
- Mastodon: `MASTODON_INSTANCE` + `MASTODON_ACCESS_TOKEN`
- Bluesky: `BLUESKY_HANDLE` + `BLUESKY_APP_PASSWORD` (senha de aplicativo)
- X: `X_ACCESS_TOKEN` (pode cobrar crédito por post)
- LinkedIn: `LINKEDIN_PERSON_URN` + `LINKEDIN_ACCESS_TOKEN`
- Pinterest: `PINTEREST_BOARD_ID` + `PINTEREST_ACCESS_TOKEN`
- Mercado Pago: `MERCADOPAGO_ACCESS_TOKEN` (cria link; quem paga confirma)

### Extras
- `LUNA_WEBHOOK_SECRET` — para Make/n8n/Zapier chamarem
  `POST /webhook/entrada` com o cabeçalho `X-Luna-Webhook-Secret`.
- `LUNA_ORIGEM` — só se a Luna mudar de endereço (padrão já é o GitHub Pages).

## Segurança (como foi feito)
- Sem o segredo de pareamento, ninguém usa seu servidor (401).
- Ação externa só com `aprovado: true` e aprovação válida por até 10 minutos,
  do jeito que a Luna mostra a ação exata antes.
- Chave de idempotência: a mesma ação aprovada não executa duas vezes.
- Tarefa agendada trava antes de executar; resultado incerto não repete.
- Segredos são limpos de mensagens/erros; nada de chave em log/resposta.
- CORS só para a Luna no GitHub Pages (e localhost para teste).

## Se algo der errado
- **503 falta LUNA_PAIRING_SECRET** → crie o Secret no passo 4 e faça Deploy.
- **401 segredo inválido** → o segredo da Luna tem que ser igual ao do Worker.
- **Canal não configurado** → falta o par de Secrets daquele canal (tabela acima).
- **Tarefa sem KV** → faça os passos 5 e 6.
