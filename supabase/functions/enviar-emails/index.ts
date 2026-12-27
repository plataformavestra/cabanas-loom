// @ts-nocheck
// Envia os e-mails automáticos das reservas (via Resend) e os avisos para você no Discord. Roda a cada minuto, chamada pelo agendador do banco.
//  1) Reserva confirmada (depois do pagamento): e-mail ao hóspede + aviso para você.
//  2) Orientações de check-in: alguns dias antes da chegada (você escolhe quantos, por cabana, no painel).
//  3) Avisos para você (iPhone e Discord): pedido novo, pagamento, cancelamento e datas ocupadas, no site.
//  4) Avisos de reserva nova, alterada ou que saiu do calendário: Airbnb, Booking, Vrbo e Antonio.
// Em Edge Functions: desligar "Verify JWT" (a segurança é a senha interna "x-cron-token").
// Segredos: RESEND_API_KEY (e-mails) e DISCORD_WEBHOOK_URL (avisos no Discord; se faltar, só os avisos ficam desligados).
import { createClient } from 'npm:@supabase/supabase-js@2';

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
const FROM = 'Cabanas Loom <reservas@cabanasloom.com.br>';
const REPLY_TO = 'loomurubici@gmail.com';

const br = (d) => String(d).split('-').reverse().join('/');
const money = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const hhmm = (v, pad) => (v ? String(v).slice(0, 5) : pad);
const fone = (d) => {
  d = String(d || '').replace(/\D/g, '');
  if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
  if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
  return d;
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const preencher = (t, v) => String(t).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));

// data e hora de hoje em Brasília
function agoraBR() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).reduce((a, x) => { a[x.type] = x.value; return a; }, {});
  return { hoje: p.year + '-' + p.month + '-' + p.day, hora: parseInt(p.hour, 10) };
}
function somaDias(iso, n) {
  const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
function noites(a, b) { return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000); }

function variaveis(r, cab, whats) {
  const nome = String(r.guest_name || '').trim();
  return {
    nome: nome.split(/\s+/)[0] || 'hóspede',
    nome_completo: nome,
    cabana: cab ? cab.name : '',
    entrada: br(r.start_date),
    saida: br(r.end_date),
    noites: String(noites(r.start_date, r.end_date)),
    hospedes: String(r.guests),
    valor: r.total_price != null ? money(r.total_price) : '',
    checkin_hora: hhmm(cab && cab.checkin_time, '15:00'),
    checkout_hora: hhmm(cab && cab.checkout_time, '11:00'),
    whatsapp: whats ? fone(whats) : '',
  };
}

function html(corpo) {
  return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#2b2b2b;max-width:560px;margin:0 auto;padding:8px">'
    + esc(corpo).replace(/\r?\n/g, '<br>') + '</div>';
}

async function enviar(para, assunto, texto, chave) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + (Deno.env.get('RESEND_API_KEY') || ''),
      'Content-Type': 'application/json',
      'User-Agent': 'CabanasLoom',
      'Idempotency-Key': chave,
    },
    body: JSON.stringify({ from: FROM, to: [para], reply_to: REPLY_TO, subject: assunto, text: texto, html: html(texto) }),
  });
  if (!r.ok) {
    let m = ''; try { m = JSON.stringify(await r.json()); } catch (_) { /* sem corpo */ }
    throw new Error('Resend HTTP ' + r.status + ' ' + m);
  }
}

async function discord(texto) {
  const url = Deno.env.get('DISCORD_WEBHOOK_URL');
  if (!url) throw new Error('DISCORD_WEBHOOK_URL ausente');
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'CabanasLoom' },
    body: JSON.stringify({ content: String(texto).slice(0, 1900), allowed_mentions: { parse: [] } }),
  });
  if (!r.ok) throw new Error('Discord HTTP ' + r.status);
}

// ===== avisos: início (JS puro, testado fora do Deno) =====
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64u = (t) => Uint8Array.from(atob(String(t).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const junta = (...ps) => { const o = new Uint8Array(ps.reduce((a, p) => a + p.length, 0)); let i = 0; for (const p of ps) { o.set(p, i); i += p.length; } return o; };
const txt = (t) => new TextEncoder().encode(t);

async function gerarVapid() {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), priv: await crypto.subtle.exportKey('jwk', k.privateKey) };
}
async function hkdf(sal, ikm, info, n) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sal, info }, k, n * 8));
}
// Cifra a mensagem para o aparelho (RFC 8291, aes128gcm)
async function cifrarPush(sub, corpo) {
  const ua = deB64u(sub.p256dh), segredo = deB64u(sub.auth), sal = crypto.getRandomValues(new Uint8Array(16));
  const par = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, par.privateKey, 256));
  const ikm = await hkdf(segredo, ecdh, junta(txt('WebPush: info\0'), ua, as), 32);
  const cek = await hkdf(sal, ikm, txt('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(sal, ikm, txt('Content-Encoding: nonce\0'), 12);
  const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, k, junta(txt(corpo), new Uint8Array([2]))));
  return junta(sal, new Uint8Array([0, 0, 16, 0]), new Uint8Array([as.length]), as, c);
}
async function vapidAuth(endpoint, vapid) {
  const k = await crypto.subtle.importKey('jwk', vapid.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const t = b64u(txt(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.'
    + b64u(txt(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:' + REPLY_TO })));
  const a = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, txt(t));
  return 'vapid t=' + t + '.' + b64u(a) + ', k=' + vapid.pub;
}
async function push(sub, msg, vapid) {
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidAuth(sub.endpoint, vapid), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
    body: await cifrarPush(sub, JSON.stringify(msg)),
    signal: AbortSignal.timeout(10000),
  });
  const corpo = r.ok ? '' : (await r.text().catch(() => '')).slice(0, 150);
  return { status: r.status, corpo };
}

const CANAL = { airbnb: 'Airbnb', booking: 'Booking', vrbo: 'Vrbo', reserva: 'Antonio' };
const ESPERA_ENTROU = 45e3, ESPERA_SAIU = 10 * 60e3; // a saída espera 10 min: se a mesma reserva voltar, foi só falha da plataforma
const reservaReal = (x) => !!CANAL[x.source] && !/^Fechado pelo /.test(x.note || '');
const cruza = (a, b) => a.start_date < b.end_date && a.end_date > b.start_date;
const mesmas = (a, b) => a.start_date === b.start_date && a.end_date === b.end_date;
// todas as noites de x já estão cobertas pelos períodos da lista?
function coberto(x, lista) {
  let d = x.start_date; const l = lista.filter((o) => cruza(o, x)).sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
  for (const o of l) { if (o.start_date > d) return false; if (o.end_date > d) d = o.end_date; }
  return d >= x.end_date;
}
// pendentes: eventos ainda não avisados. historico: todos os eventos recentes. blocos: calendário de agora. jaAvisados: chaves "cab|canal|ini|fim".
function montarAvisos({ pendentes, historico, blocos, jaAvisados, nomeCab, hoje, agora }) {
  const feitos = [], avisos = [];
  const idade = (e) => agora - new Date(e.criado_em).getTime();
  const ch = (e) => [e.cabin_id, e.source, e.start_date, e.end_date].join('|');
  const quando = (e) => br(e.start_date) + ' a ' + br(e.end_date) + ' (' + noites(e.start_date, e.end_date) + (noites(e.start_date, e.end_date) === 1 ? ' noite)' : ' noites)');
  const link = (e) => '/painel/?aba=cal&cab=' + encodeURIComponent(e.cabin_id);
  const grupos = new Map();
  for (const e of pendentes) {
    if (!reservaReal(e) || e.end_date <= hoje) { feitos.push(e.id); continue; }
    const g = e.cabin_id + '|' + e.source; if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(e);
  }
  for (const l of grupos.values()) {
    const canal = CANAL[l[0].source], cabana = nomeCab(l[0].cabin_id), espelha = l[0].source === 'booking' || l[0].source === 'vrbo';
    const outros = blocos.filter((b) => b.cabin_id === l[0].cabin_id && b.source !== l[0].source);
    let entrou = l.filter((e) => e.op === 'entrou'), saiu = l.filter((e) => e.op === 'saiu');
    // entrou e saiu com as mesmas datas: nada mudou
    for (const e of [...entrou]) {
      const s = saiu.find((x) => mesmas(x, e));
      if (s) { feitos.push(e.id, s.id); entrou = entrou.filter((x) => x !== e); saiu = saiu.filter((x) => x !== s); }
    }
    const novas = [];
    for (const e of entrou) {
      if (idade(e) < ESPERA_ENTROU) { const s = saiu.find((x) => cruza(x, e)); if (s) saiu = saiu.filter((x) => x !== s); continue; }
      const s = saiu.find((x) => cruza(x, e));
      if (s) saiu = saiu.filter((x) => x !== s);
      feitos.push(e.id); if (s) feitos.push(s.id);
      // Booking e Vrbo repetem no calendário deles as datas que o nosso painel mandou fechar: isso não é reserva
      if (espelha && coberto(e, outros)) continue;
      if (s && !(espelha && !jaAvisados.has(ch(s)) && coberto(s, outros))) {
        avisos.push({ chave: 'ev-' + e.id, titulo: 'Reserva do ' + canal + ' mudou de data', corpo: cabana + '\nAntes: ' + quando(s) + '\nAgora: ' + quando(e), url: link(e), ref: ch(e) });
      } else novas.push(e);
    }
    if (novas.length > 3) {
      novas.sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
      avisos.push({ chave: 'ev-' + novas[0].id, titulo: novas.length + ' reservas novas do ' + canal, corpo: cabana + '\n' + novas.slice(0, 6).map(quando).join('\n') + (novas.length > 6 ? '\ne mais ' + (novas.length - 6) : ''), url: link(novas[0]), ref: novas.map(ch).join(',') });
    } else for (const e of novas) {
      const c = outros.find((o) => cruza(o, e) && (o.source === 'site' || reservaReal(o)));
      const nome = e.source === 'reserva' && e.note ? '\n' + e.note : '';
      avisos.push({ chave: 'ev-' + e.id, titulo: (c ? 'ATENÇÃO, datas repetidas: ' : 'Nova reserva: ') + canal,
        corpo: cabana + ' · ' + quando(e) + nome + (c ? '\nEssas datas já tinham reserva (' + (CANAL[c.source] || 'site') + '). Confira agora.' : '\nToque para colocar ' + (e.source === 'reserva' ? 'o valor.' : 'nome e valor.')), url: link(e), ref: ch(e) });
    }
    for (const s of saiu) {
      if (idade(s) < ESPERA_SAIU) continue;
      feitos.push(s.id);
      const antes = outros.concat(historico.filter((h) => h.cabin_id === s.cabin_id && h.source !== s.source));
      if (espelha && !jaAvisados.has(ch(s)) && coberto(s, antes)) continue;
      avisos.push({ chave: 'ev-' + s.id, titulo: 'Reserva do ' + canal + ' saiu do calendário', corpo: cabana + ' · ' + quando(s) + (s.source === 'reserva' && s.note ? '\n' + s.note : '') + '\n' + (s.source === 'reserva' ? 'Ela foi removida no painel.' : 'Pode ter sido cancelada. Confira na plataforma.'), url: link(s), ref: '' });
    }
  }
  return { feitos, avisos };
}
// ===== avisos: fim =====

function igual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: true });
  const admin = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));

  const { data: cfgRows } = await admin.from('app_settings').select('key,value');
  const cfg = {}; (cfgRows || []).forEach((x) => { cfg[x.key] = x.value; });
  if (!igual(req.headers.get('x-cron-token') || '', cfg.cron_token || '')) return json({ error: 'não autorizado' }, 401);
  if (!Deno.env.get('RESEND_API_KEY')) return json({ error: 'RESEND_API_KEY ausente' }, 500);

  const resumo = { confirmacao: 0, aviso: 0, checkin: 0, discord: 0, push: 0, pulados: [], erros: [] };
  const { data: cabs } = await admin.from('cabins').select('id,name,checkin_time,checkout_time');
  const cab = (id) => (cabs || []).find((c) => c.id === id);
  const { data: tpls } = await admin.from('message_templates').select('*');
  const tpl = (cabinId, kind) => (tpls || []).find((t) => t.cabin_id === cabinId && t.kind === kind);

  // ---------- 1) Confirmação + aviso para você ----------
  const { data: pend } = await admin.from('booking_requests').select('*')
    .eq('status', 'confirmada').not('paid_at', 'is', null)
    .or('email_confirmacao_at.is.null,aviso_host_at.is.null').limit(20);

  for (const r of pend || []) {
    const c = cab(r.cabin_id);
    const v = variaveis(r, c, cfg.whatsapp_host);

    if (!r.email_confirmacao_at) {
      const t = tpl(r.cabin_id, 'confirmacao');
      if (!r.guest_email) { resumo.pulados.push(r.id + ': sem e-mail do hóspede'); }
      else if (!t || !String(t.body || '').trim()) { resumo.pulados.push(r.id + ': sem texto de confirmação'); }
      else {
        // "reserva" o envio antes de enviar, para duas execuções ao mesmo tempo não duplicarem
        const { data: claim } = await admin.from('booking_requests')
          .update({ email_confirmacao_at: new Date().toISOString() }).eq('id', r.id).is('email_confirmacao_at', null).select('id');
        if (claim && claim.length) {
          try {
            await enviar(r.guest_email, preencher(t.subject, v), preencher(t.body, v), 'conf-' + r.id);
            resumo.confirmacao++;
          } catch (e) {
            await admin.from('booking_requests').update({ email_confirmacao_at: null }).eq('id', r.id);
            resumo.erros.push('confirmacao ' + r.id + ': ' + String(e.message || e));
          }
        }
      }
    }

    if (!r.aviso_host_at && cfg.notify_email) {
      const { data: claim } = await admin.from('booking_requests')
        .update({ aviso_host_at: new Date().toISOString() }).eq('id', r.id).is('aviso_host_at', null).select('id');
      if (claim && claim.length) {
        const txt = 'Nova reserva confirmada e paga.\n\n'
          + 'Cabana: ' + v.cabana + '\nHóspede: ' + v.nome_completo + '\nEntrada: ' + v.entrada + '\nSaída: ' + v.saida
          + ' (' + v.noites + ' noites)\nHóspedes: ' + v.hospedes + (v.valor ? '\nValor: ' + v.valor : '')
          + '\nTelefone: ' + (r.guest_phone ? fone(r.guest_phone) : '-') + '\nE-mail: ' + (r.guest_email || '-')
          + (r.message ? '\nMensagem do hóspede: ' + r.message : '');
        try {
          await enviar(cfg.notify_email, 'Nova reserva: ' + v.cabana + ', ' + v.entrada + ' a ' + v.saida, txt, 'host-' + r.id);
          resumo.aviso++;
        } catch (e) {
          await admin.from('booking_requests').update({ aviso_host_at: null }).eq('id', r.id);
          resumo.erros.push('aviso ' + r.id + ': ' + String(e.message || e));
        }
      }
    }
  }

  // ---------- 2) Orientações de check-in (só entre 8h e 20h, horário de Brasília) ----------
  const { hoje, hora } = agoraBR();
  if (hora >= 8 && hora < 20) {
    const { data: prox } = await admin.from('booking_requests').select('*')
      .eq('status', 'confirmada').is('email_checkin_at', null).gte('start_date', hoje).lte('start_date', somaDias(hoje, 14)).limit(30);
    for (const r of prox || []) {
      const t = tpl(r.cabin_id, 'checkin');
      const dias = t ? (t.days_before || 2) : 2;
      if (r.start_date > somaDias(hoje, dias)) continue; // ainda não chegou a hora
      // não manda junto com a confirmação (espera pelo menos 2 horas)
      if (!r.email_confirmacao_at || Date.now() - new Date(r.email_confirmacao_at).getTime() < 2 * 3600 * 1000) continue;
      if (!r.guest_email) { resumo.pulados.push(r.id + ': sem e-mail do hóspede'); continue; }
      if (!t || !String(t.body || '').trim()) { resumo.pulados.push(r.id + ': sem texto de check-in'); continue; }
      if (/\[SUBSTITUA/i.test(t.body) || /\[SUBSTITUA/i.test(t.subject)) { resumo.pulados.push(r.id + ': texto de check-in ainda é o modelo'); continue; }
      const v = variaveis(r, cab(r.cabin_id), cfg.whatsapp_host);
      const { data: claim } = await admin.from('booking_requests')
        .update({ email_checkin_at: new Date().toISOString() }).eq('id', r.id).is('email_checkin_at', null).select('id');
      if (!claim || !claim.length) continue;
      try {
        await enviar(r.guest_email, preencher(t.subject, v), preencher(t.body, v), 'chk-' + r.id);
        resumo.checkin++;
      } catch (e) {
        await admin.from('booking_requests').update({ email_checkin_at: null }).eq('id', r.id);
        resumo.erros.push('checkin ' + r.id + ': ' + String(e.message || e));
      }
    }
  }

  // ---------- 3) Avisos das reservas do site (só nome, cabana, datas e valor; sem CPF, telefone ou e-mail) ----------
  const PAINEL = 'https://cabanasloom.com.br/painel/';
  // põe na fila; se a fila ainda não existir no banco, manda direto no Discord como antes
  const enfileirar = async (a) => {
    const { error } = await admin.from('avisos').insert({ chave: a.chave, titulo: a.titulo, corpo: a.corpo, url: a.url });
    if (!error || error.code === '23505') return;
    if (/avisos/.test(error.message || '') && (error.code === '42P01' || error.code === 'PGRST205')) { await discord('**' + a.titulo + '**\n' + a.corpo + '\n' + PAINEL); return; }
    throw new Error(error.message);
  };
  const resumoRes = (r) => {
    const v = variaveis(r, cab(r.cabin_id), cfg.whatsapp_host);
    return v.cabana + ' · ' + v.entrada + ' a ' + v.saida + ' (' + v.noites + (v.noites === '1' ? ' noite' : ' noites') + ')\n'
      + v.nome_completo + ' · ' + v.hospedes + (v.hospedes === '1' ? ' hóspede' : ' hóspedes') + (v.valor ? ' · ' + v.valor : '');
  };
  const avisar = async (status, col, rotulo, titulo, extra) => {
    const { data } = await admin.from('booking_requests').select('*').eq('status', status).is(col, null).limit(20);
    for (const r of data || []) {
      const { data: claim } = await admin.from('booking_requests').update({ [col]: new Date().toISOString() }).eq('id', r.id).is(col, null).select('id');
      if (!claim || !claim.length) continue;
      try { await enfileirar({ chave: rotulo + '-' + r.id, titulo, corpo: resumoRes(r) + (extra ? '\n' + extra : ''), url: '/painel/?aba=res' }); }
      catch (e) { await admin.from('booking_requests').update({ [col]: null }).eq('id', r.id); resumo.erros.push('aviso ' + rotulo + ' ' + r.id + ': ' + String(e.message || e)); }
    }
  };
  await avisar('pendente', 'discord_novo_at', 'novo', 'Novo pedido de reserva no site', 'Toque para analisar.');
  await avisar('confirmada', 'discord_pago_at', 'pago', 'Reserva do site paga e confirmada');
  await avisar('cancelada', 'discord_cancel_at', 'cancelada', 'Reserva do site cancelada');
  await avisar('pago_conflito', 'discord_conflito_at', 'conflito', 'ATENÇÃO: pagamento recebido, mas as datas já estavam ocupadas', 'Devolva o valor no Asaas e avise o hóspede.');

  // ---------- 4) Reservas que entraram, mudaram ou saíram do calendário ----------
  try {
    const { data: pendentes, error } = await admin.from('calendario_eventos').select('*').is('processado_em', null).order('id').limit(500);
    if (error) throw new Error(error.message);
    if (pendentes && pendentes.length) {
      const [h, b, j] = await Promise.all([
        admin.from('calendario_eventos').select('cabin_id,source,start_date,end_date').order('id', { ascending: false }).limit(1000),
        admin.from('calendar_blocks').select('cabin_id,source,start_date,end_date,note').gte('end_date', agoraBR().hoje).limit(1000),
        admin.from('app_settings').select('value').eq('key', 'avisos_enviados').maybeSingle()]);
      if (h.error || b.error || j.error) throw new Error((h.error || b.error || j.error).message);
      let ja = []; try { ja = JSON.parse((j.data && j.data.value) || '[]'); } catch (_) { /* começa vazio */ }
      const M = montarAvisos({ pendentes, historico: h.data || [], blocos: b.data || [], jaAvisados: new Set(ja), nomeCab: (id) => (cab(id) || {}).name || id, hoje: agoraBR().hoje, agora: Date.now() });
      for (const a of M.avisos) await enfileirar(a);
      const refs = M.avisos.flatMap((a) => (a.ref ? a.ref.split(',') : []));
      if (refs.length) {
        const { error: e2 } = await admin.from('app_settings').upsert({ key: 'avisos_enviados', value: JSON.stringify(ja.concat(refs).slice(-500)), updated_at: new Date().toISOString() }, { onConflict: 'key' });
        if (e2) resumo.erros.push('avisos_enviados: ' + e2.message);
      }
      if (M.feitos.length) {
        const { error: e3 } = await admin.from('calendario_eventos').update({ processado_em: new Date().toISOString() }).in('id', M.feitos);
        if (e3) throw new Error(e3.message);
      }
    }
  } catch (e) { resumo.erros.push('calendario: ' + String(e.message || e)); }

  // ---------- 5) Entrega da fila: Discord e celulares, cada um por si ----------
  try {
    // chave dos avisos no celular: criada uma vez só, na primeira execução
    if (!cfg.vapid) {
      const k = await gerarVapid();
      await admin.from('app_settings').upsert({ key: 'vapid', value: JSON.stringify(k), updated_at: new Date().toISOString() }, { onConflict: 'key', ignoreDuplicates: true });
      const { data } = await admin.from('app_settings').select('value').eq('key', 'vapid').maybeSingle();
      cfg.vapid = data && data.value;
    }
    const vapid = JSON.parse(cfg.vapid);
    if (cfg.vapid_publica !== vapid.pub) await admin.from('app_settings').upsert({ key: 'vapid_publica', value: vapid.pub, updated_at: new Date().toISOString() }, { onConflict: 'key' });

    const { data: fila, error } = await admin.from('avisos').select('*').or('discord_at.is.null,push_at.is.null')
      .gte('criado_em', new Date(Date.now() - 86400000).toISOString()).order('id').limit(20);
    if (error) throw new Error(error.message);
    const reservar = async (id, col) => {
      const { data } = await admin.from('avisos').update({ [col]: new Date().toISOString() }).eq('id', id).is(col, null).select('id');
      return !!(data && data.length);
    };
    const soltar = (id, col) => admin.from('avisos').update({ [col]: null }).eq('id', id);
    if (fila && fila.length) {
      const { data: aparelhos } = await admin.from('push_aparelhos').select('*');
      let vivos = aparelhos || [];
      for (const a of fila) {
        const url = 'https://cabanasloom.com.br' + a.url;
        if (!a.discord_at && Deno.env.get('DISCORD_WEBHOOK_URL') && await reservar(a.id, 'discord_at')) {
          try { await discord('**' + a.titulo + '**\n' + a.corpo + '\n' + url); resumo.discord++; }
          catch (e) { await soltar(a.id, 'discord_at'); resumo.erros.push('discord ' + a.id + ': ' + String(e.message || e)); }
        }
        if (!a.push_at && await reservar(a.id, 'push_at')) {
          let foi = 0, falhou = 0;
          for (const d of [...vivos]) {
            let res; try { res = await push(d, { titulo: a.titulo, corpo: a.corpo, url: a.url, tag: a.chave }, vapid); } catch (e) { res = { status: 0, corpo: String(e.message || e) }; }
            if (res.status >= 200 && res.status < 300) { foi++; resumo.push++; await admin.from('push_aparelhos').update({ ultimo_envio: new Date().toISOString(), ultimo_erro: null }).eq('id', d.id); }
            else if (res.status === 404 || res.status === 410) { vivos = vivos.filter((x) => x.id !== d.id); await admin.from('push_aparelhos').delete().eq('id', d.id); }
            else { falhou++; resumo.erros.push('push ' + d.id + ': ' + res.status + ' ' + res.corpo); await admin.from('push_aparelhos').update({ ultimo_erro: res.status + ' ' + res.corpo }).eq('id', d.id); }
          }
          if (!foi && falhou) await soltar(a.id, 'push_at'); // tenta de novo no próximo minuto
        }
      }
    }
  } catch (e) { resumo.erros.push('avisos: ' + String(e.message || e)); }

  if (resumo.erros.length || resumo.pulados.length || resumo.confirmacao || resumo.aviso || resumo.checkin || resumo.discord || resumo.push) console.log('[enviar-emails] ' + JSON.stringify(resumo));
  return json({ ok: true, ...resumo }, 200);
});
