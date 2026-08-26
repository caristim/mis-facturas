// scripts/send-reminders.mjs
//
// Corre una vez al día vía GitHub Actions (.github/workflows/avisos-vencimiento.yml).
// Revisa todas las facturas guardadas en Supabase, y para cada "hogar" que tenga
// una factura pendiente que vence HOY (hora de Uruguay), le manda una notificación
// push a todos los dispositivos suscritos de ese hogar.
//
// No modifica nada de la app: solo lee la tabla "hogares" (misma que usa la app)
// y la tabla nueva "push_subscriptions".
//
// Variables de entorno requeridas (se configuran como Secrets en GitHub):
//   SUPABASE_URL               - Project URL de Supabase
//   SUPABASE_SERVICE_ROLE_KEY  - Service Role key (NO la anon/publishable), para
//                                 poder leer todos los hogares sin depender de RLS.
//   VAPID_PUBLIC_KEY           - Misma clave pública que está en index.html
//   VAPID_PRIVATE_KEY          - Clave privada VAPID (nunca va en el navegador)
//   VAPID_SUBJECT              - "mailto:tu-email@ejemplo.com" (lo pide el estándar Web Push)

import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';

const {
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY,
  VAPID_SUBJECT,
} = process.env;

const TABLE = 'hogares';
const PUSH_TABLE = 'push_subscriptions';

function assertEnv() {
  const missing = Object.entries({
    SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT,
  }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    throw new Error(`Faltan variables de entorno: ${missing.join(', ')}`);
  }
}

function todayInMontevideo() {
  // Devuelve "YYYY-MM-DD" en huso horario de Uruguay, para que coincida
  // con el formato de bill.vencimiento (que viene de un <input type="date">).
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Montevideo' });
}

function formatMoney(n) {
  return new Intl.NumberFormat('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

function billLine(bill) {
  const partes = [];
  if (bill.importeUYU) partes.push(`$${formatMoney(bill.importeUYU)}`);
  if (bill.importeUSD) partes.push(`US$${formatMoney(bill.importeUSD)}`);
  return `${bill.nombre}${partes.length ? ' — ' + partes.join(' + ') : ''}`;
}

async function main() {
  assertEnv();

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

  const hoy = todayInMontevideo();
  console.log(`Revisando facturas que vencen hoy (${hoy})...`);

  const { data: hogares, error: hogaresErr } = await supabase.from(TABLE).select('codigo, bills');
  if (hogaresErr) throw hogaresErr;

  let avisosEnviados = 0;

  for (const hogar of hogares || []) {
    const bills = Array.isArray(hogar.bills) ? hogar.bills : [];
    const vencenHoy = bills.filter(b => !b.pagada && b.vencimiento === hoy);
    if (vencenHoy.length === 0) continue;

    const { data: subs, error: subsErr } = await supabase
      .from(PUSH_TABLE)
      .select('id, endpoint, p256dh, auth')
      .eq('codigo', hogar.codigo);
    if (subsErr) { console.error(`Error leyendo suscripciones de ${hogar.codigo}:`, subsErr); continue; }
    if (!subs || subs.length === 0) continue;

    const title = vencenHoy.length === 1
      ? `Vence hoy: ${vencenHoy[0].nombre}`
      : `Vencen hoy ${vencenHoy.length} facturas`;
    const body = vencenHoy.map(billLine).join('\n');
    const payload = JSON.stringify({ title, body, url: './' });

    for (const sub of subs) {
      const pushSubscription = {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      };
      try {
        await webpush.sendNotification(pushSubscription, payload);
        avisosEnviados++;
      } catch (err) {
        console.error(`Error enviando push a ${sub.endpoint.slice(0, 60)}...:`, err.statusCode || err.message);
        // 404/410 = la suscripción ya no existe (el usuario desinstaló, borró datos, etc.)
        if (err.statusCode === 404 || err.statusCode === 410) {
          await supabase.from(PUSH_TABLE).delete().eq('id', sub.id);
          console.log(`Suscripción vencida eliminada: ${sub.id}`);
        }
      }
    }
  }

  console.log(`Listo. Avisos enviados: ${avisosEnviados}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
