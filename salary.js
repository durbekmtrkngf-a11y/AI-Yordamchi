import { useState } from 'preact/hooks'
import { exportPDF, tbl, kv, h2 } from './pdf.js'
import { html, useT, Row, Sheet, Icon, fmtDate } from './ui.js'
import * as C from './calc.js'

const numSort = (a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })

/** Maosh to'lash + hisobni yopish: davr jadvali saqlanadi, yangi davr noldan boshlanadi. */
export function closeAndPay(S, D, w, pay) {
  const l = C.workerLedger(D, w.id)
  const ents = l.open.filter((e) => e.status !== 'returned')
  const advs = C.live(D.advances).filter((a) => a.worker_id === w.id && a.status === 'paid' && !a.closing_id)
  const debts = C.live(D.debts).filter((a) => a.worker_id === w.id && !a.closing_id)
  const pays = C.live(D.salary_payments).filter((a) => a.worker_id === w.id && !a.closing_id)
  const lab = (id) => C.mLabel((D.models || []).find((m) => m.id === id))
  const models = [...new Set(ents.map((e) => e.model_id))].map((id) => ({ id, label: lab(id) })).sort(numSort)
  const byDate = {}
  const colPairs = {}; const colMoney = {}
  ents.forEach((e) => {
    byDate[e.work_date] = byDate[e.work_date] || {}
    byDate[e.work_date][e.model_id] = (byDate[e.work_date][e.model_id] || 0) + e.pairs
    colPairs[e.model_id] = (colPairs[e.model_id] || 0) + e.pairs
    colMoney[e.model_id] = (colMoney[e.model_id] || 0) + (e.amount || 0)
  })
  const days = Object.keys(byDate).sort().reverse().map((d) => ({ d, c: byDate[d] }))
  const dates = ents.map((e) => e.work_date).sort()
  const typeRow = (D.worker_types || []).find((x) => x.id === w.worker_type_id)
  const paidTotal = l.paid + pay.amount
  const after = l.balance - pay.amount
  const snapshot = {
    worker: w.full_name, kasb: (typeRow && typeRow.name) || '', models, days, colPairs, colMoney,
    pairs: l.openPairs || C.sum(ents, (e) => e.pairs), earned: l.earned, carry: l.carry,
    advances: advs.map((a) => ({ d: a.advance_date, a: a.amount, n: a.note || '' })),
    debts: debts.map((a) => ({ d: a.debt_date, a: a.amount, n: a.note || '' })),
    payments: pays.map((a) => ({ d: a.paid_date, a: a.amount, n: a.note || '' })).concat([{ d: pay.date, a: pay.amount, n: pay.note || '' }]),
    adv: l.advances, debt: l.debts, paid: paidTotal, after,
  }
  const cid = S.save('salary_closings', {
    worker_id: w.id, closed_date: pay.date, period_from: dates[0] || pay.date, period_to: dates[dates.length - 1] || pay.date,
    pairs: snapshot.pairs, earned: l.earned, advances: l.advances, debts: l.debts, paid: paidTotal,
    carry_in: l.carry, pay_amount: pay.amount, balance_after: after, note: pay.note || '', snapshot,
  })
  S.save('salary_payments', { worker_id: w.id, amount: pay.amount, paid_date: pay.date, note: pay.note || '', closing_id: cid })
  const mark = (table, rows) => rows.forEach((r) => S.patch(table, r.id, { closing_id: cid }))
  mark('work_entries', ents); mark('advances', advs); mark('debts', debts); mark('salary_payments', pays)
  return cid
}

export function closingPdf(t, c) {
  const s = c.snapshot || {}
  const cols = s.models || []
  const rowsHtml = (s.days || []).map((d) => [fmtDate(d.d).slice(0, 5), ...cols.map((m) => (d.c || {})[m.id] || ''), C.sum(cols, (m) => (d.c || {})[m.id]) || ''])
  const list = (arr, name) => (arr || []).map((x) => [fmtDate(x.d), name, C.fmt(x.a) + (x.n ? ' · ' + x.n : '')])
  const money = [...list(s.advances, t('Avans')), ...list(s.debts, t('Qarz')), ...list(s.payments, t('To‘langan maosh'))]
  return exportPDF({
    t, title: `${t('Ishchi hisob varag‘i')}: ${s.worker}`,
    sub: `${t(s.kasb || '')} · ${fmtDate(c.period_from)} — ${fmtDate(c.period_to)} · ${t('Yopilgan')}: ${fmtDate(c.closed_date)}`,
    filename: `maosh-${(s.worker || '').replace(/\s+/g, '-')}-${c.closed_date}.pdf`,
    body: h2(t('Ishlar jadvali')) + tbl([t('Sana'), ...cols.map((m) => m.label), t('Jami')], rowsHtml,
      [[t('Juft'), ...cols.map((m) => (s.colPairs || {})[m.id] || 0), s.pairs], [t('So‘m'), ...cols.map((m) => C.fmt((s.colMoney || {})[m.id])), C.fmt(s.earned)]]) +
      (money.length ? h2(t('Avans, qarz va to‘lovlar')) + tbl([t('Sana'), t('Turi'), t('Summa')], money) : '') +
      h2(t('Hisob-kitob')) + kv([
        ...(s.carry ? [[t('Oldingi hisobdan qoldiq'), C.fmt(s.carry)]] : []),
        [t('Hisoblangan ish haqi'), C.fmt(s.earned)], ['− ' + t('Avans'), C.fmt(s.adv)], ['− ' + t('Qarz'), C.fmt(s.debt)],
        ['− ' + t('To‘langan maosh'), C.fmt(s.paid)], [t('Qoldiq'), C.fmt(s.after) + ' ' + t('so‘m'), true]]),
  })
}

/** To'langan maoshlar (yopilgan hisoblar) ro'yxati: bosilsa jadval va PDF */
export function ClosingsList({ items }) {
  const { t } = useT()
  const [sel, setSel] = useState(null)
  if (!items.length) return null
  const s = sel && sel.snapshot ? sel.snapshot : {}
  const cols = s.models || []
  return html`<h2>${t('To‘langan maoshlar')}</h2>
    <div class="list">${items.map((c) => html`<${Row} icon="cash" tone="ok" title=${`${C.fmt(c.pay_amount)} ${t('so‘m')}`}
      sub=${`${fmtDate(c.period_from)} — ${fmtDate(c.period_to)} · ${c.pairs} ${t('juft')}`} onClick=${() => setSel(c)} />`)}</div>
    ${sel && html`<${Sheet} title=${t('Yopilgan hisob')} onClose=${() => setSel(null)}>
      <div class="muted small">${fmtDate(sel.period_from)} — ${fmtDate(sel.period_to)} · ${t('Yopilgan')}: ${fmtDate(sel.closed_date)}</div>
      <div class="table-wrap"><table class="grid-t"><thead><tr><th>${t('Sana')}</th>${cols.map((m) => html`<th>${m.label}</th>`)}<th>${t('Jami')}</th></tr></thead>
        <tbody>${(s.days || []).map((d) => html`<tr><td>${fmtDate(d.d).slice(0, 5)}</td>${cols.map((m) => html`<td>${(d.c || {})[m.id] || '·'}</td>`)}<td>${C.sum(cols, (m) => (d.c || {})[m.id]) || '·'}</td></tr>`)}</tbody>
        <tfoot><tr><td>${t('Juft')}</td>${cols.map((m) => html`<td>${(s.colPairs || {})[m.id] || 0}</td>`)}<td>${s.pairs}</td></tr>
          <tr><td>${t('So‘m')}</td>${cols.map((m) => html`<td>${C.fmt((s.colMoney || {})[m.id])}</td>`)}<td>${C.fmt(s.earned)}</td></tr></tfoot></table></div>
      <div class="card">
        ${s.carry ? html`<div class="kv"><span>${t('Oldingi hisobdan qoldiq')}</span><b>${C.fmt(s.carry)}</b></div>` : null}
        <div class="kv"><span>${t('Hisoblangan ish haqi')}</span><b>${C.fmt(s.earned)}</b></div>
        <div class="kv"><span>− ${t('Avans')}</span><b>${C.fmt(s.adv)}</b></div>
        <div class="kv"><span>− ${t('Qarz')}</span><b>${C.fmt(s.debt)}</b></div>
        <div class="kv"><span>− ${t('To‘langan maosh')}</span><b>${C.fmt(s.paid)}</b></div>
        <div class="kv big"><span>${t('Qoldiq')}</span><b>${C.fmt(s.after)} ${t('so‘m')}</b></div></div>
      <button class="btn primary block" onClick=${() => closingPdf(t, sel)}><${Icon} name="download" size=${18} />${t('PDF')}</button>
    <//>`}`
}
