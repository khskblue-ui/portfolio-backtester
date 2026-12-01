// QQQ 하나로 갈 것인가: 나스닥100과 S&P 500의 40년, 그때와 지금, 지금 규칙 안에서의 차이 (HTML → PDF)
// 사용: node scripts/research/qqq-single/build-report.mjs   → docs/research/qqq-single/qqq-single.html · .pdf
// 자료: data-src/qqq-single/*.csv (fetch-data.mjs로 받은 야후 일봉 스냅숏), data-src/reserve/{GLD,BTC-USD,IRX}.csv,
//       data-src/fred-macro-monthly.csv (3개월 국채, 10년 국채, 소비자물가). 달러 기준, 환율 제외.
// 지수(^NDX, ^GSPC, ^IXIC)는 배당을 뺀 값이라 배당이 많은 S&P 500 쪽이 실제보다 불리하게 나온다. 배당을 넣은 비교는 QQQ와 SPY(1999년~).
// 본문 수치는 전부 이 스크립트의 계산 결과를 넣고, 서술은 check()로 계산과 맞춘다. 외부 자료(밸류에이션, 집중도, 설비 투자)는 출처를 적는다.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { RULE, createSim } from '../../reserve/lib.mjs'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const OUT = path.join(ROOT, 'docs/research/qqq-single')
const read = (dir, name) => new Map(fs.readFileSync(path.join(ROOT, dir, `${name}.csv`), 'utf8').trim().split('\n').slice(1).map((l) => { const [d, v] = l.split(','); return [d, +v] }))
const Q = (n) => read('data-src/qqq-single', n)
const NDX = Q('NDX'), GSPC = Q('GSPC'), IXIC = Q('IXIC'), QQQ = Q('QQQ'), SPY = Q('SPY'), SCHD = Q('SCHD'), NVDA = Q('NVDA'), QQQE = Q('QQQE'), SOX = Q('SOX')
const GLD = read('data-src/reserve', 'GLD'), BTC = read('data-src/reserve', 'BTC-USD'), IRX = read('data-src/reserve', 'IRX')
const MACRO = new Map(fs.readFileSync(path.join(ROOT, 'data-src/fred-macro-monthly.csv'), 'utf8').trim().split('\n').slice(1).map((l) => { const [d, , tb, gs, cpi] = l.split(','); return [d.slice(0, 7), { tb: +tb || null, gs: +gs || null, cpi: +cpi || null }] }))
const check = (cond, msg) => { if (cond) return; if (process.env.SOFT) console.log(`[어긋남] ${msg}`); else throw new Error(`본문 서술과 계산이 어긋남: ${msg}`) }

// ── 기본 도구 ───────────────────────────────────────────────────────────────
const keys = (M) => [...M.keys()].sort()
const near = (M, d) => { let r = null; for (const k of keys(M)) { if (k <= d) r = M.get(k); else break } return r }
const nearKey = (M, d) => { let r = null; for (const k of keys(M)) { if (k <= d) r = k; else break } return r }
const yrs = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5 / 365.25
const ann = (m, y) => m ** (1 / y) - 1
/** 월말 값만 남긴다: 'YYYY-MM' → 그 달 마지막 거래일 값 */
const monthly = (M) => { const out = new Map(); for (const d of keys(M)) out.set(d.slice(0, 7), M.get(d)); return out }
const mAdd = (m, k) => { const t = +m.slice(0, 4) * 12 + +m.slice(5) - 1 + k; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
const END = keys(QQQ).at(-1)

// ── 1. 상대 강도: 기술주가 시장보다 약했던 구간 (월말 기준) ────────────────
/** A/B 비율이 직전 최고치보다 cut 넘게 내려간 구간: 시작(상대 고점), 가장 약했을 때, 회복 */
function relEpisodes(A, B, cut = 0.15) {
  const ms = keys(A).filter((m) => B.has(m)), rel = ms.map((m) => [m, A.get(m) / B.get(m)])
  const out = []; let pk = rel[0], cur = null
  for (const [m, r] of rel) {
    if (r >= pk[1]) { if (cur && cur.depth < -cut) { cur.end = m; out.push(cur) } pk = [m, r]; cur = null } else {
      if (!cur) cur = { start: pk[0], depth: 0, low: m }
      if (r / pk[1] - 1 < cur.depth) { cur.depth = r / pk[1] - 1; cur.low = m }
    }
  }
  if (cur && cur.depth < -cut) out.push(cur)
  for (const e of out) { const e2 = e.end ?? ms.at(-1); e.years = ((+e2.slice(0, 4) * 12 + +e2.slice(5)) - (+e.start.slice(0, 4) * 12 + +e.start.slice(5))) / 12 }
  return { rel, eps: out }
}
const mNDX = monthly(NDX), mGSPC = monthly(GSPC), mIXIC = monthly(IXIC), mQQQ = monthly(QQQ), mSPY = monthly(SPY)
const REL_NDX = relEpisodes(mNDX, mGSPC), REL_IXIC = relEpisodes(mIXIC, mGSPC), REL_TR = relEpisodes(mQQQ, mSPY)

/** 약세가 시작되기 전 5년 동안 기술주가 연 몇 %p 앞섰나 */
const prior5 = (A, B, m) => { const a = mAdd(m, -60); return A.has(a) && B.has(a) ? ann(A.get(m) / A.get(a), 5) - ann(B.get(m) / B.get(a), 5) : null }
const LAGS = [
  ...REL_IXIC.eps.filter((e) => e.start < '1985-01').map((e) => ({ ...e, idx: '나스닥 종합', A: mIXIC })),
  ...REL_NDX.eps.map((e) => ({ ...e, idx: '나스닥100', A: mNDX })),
].map((e) => ({ ...e, prior: prior5(e.A, mGSPC, e.start) }))
const REL_NOW = (() => { const ms = keys(mNDX).filter((m) => mGSPC.has(m)); const rel = ms.map((m) => [m, mNDX.get(m) / mGSPC.get(m)]); const pk = rel.reduce((x, y) => (y[1] > x[1] ? y : x)); return { peak: pk[0], dd: rel.at(-1)[1] / pk[1] - 1, prior: prior5(mNDX, mGSPC, '2026-10') } })()

// ── 2. 시작 달마다 5년, 10년 뒤 연수익률 차이 ─────────────────────────────
function rolling(A, B, k) {
  const ms = keys(A).filter((m) => B.has(m)), set = new Set(ms), out = []
  for (const m of ms) { const e = mAdd(m, k * 12); if (!set.has(e)) continue; out.push([m, ann(A.get(e) / A.get(m), k) - ann(B.get(e) / B.get(m), k)]) }
  return out
}
const ROLL = { p5: rolling(mNDX, mGSPC, 5), p10: rolling(mNDX, mGSPC, 10), c10: rolling(mIXIC, mGSPC, 10), t5: rolling(mQQQ, mSPY, 5), t10: rolling(mQQQ, mSPY, 10) }
const share = (arr, f) => arr.filter(f).length / arr.length
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }
const RS = Object.fromEntries(Object.entries(ROLL).map(([k, a]) => [k, { n: a.length, lose: share(a, ([, x]) => x < 0), med: med(a.map(([, x]) => x)), from: a[0][0], to: a.at(-1)[0], loseMonths: a.filter(([, x]) => x < 0).map(([m]) => m) }]))

// ── 3. 언제 샀느냐: 시작 달마다 지금까지 QQQ 배수 / SPY 배수 (배당 포함) ────
const START_MAP = keys(mQQQ).filter((m) => mSPY.has(m) && m < END.slice(0, 7)).map((m) => [m, (QQQ.get(END) / mQQQ.get(m)) / (SPY.get(END) / mSPY.get(m))])
const startCase = (d) => { const q = QQQ.get(END) / near(QQQ, d), s = SPY.get(END) / near(SPY, d); return { d: nearKey(QQQ, d), q, s } }
const CASES = ['1999-12-31', '2000-02-29', '2000-03-10', '2000-12-29', '2002-10-09', '2009-03-09', '2016-01-04', '2021-11-19'].map(startCase)
/** 2000년 2월 29일에 같이 샀을 때 QQQ가 SPY보다 앞선 마지막 날과 그 뒤 가장 가까이 간 때 */
const PEAKBUY = (() => {
  const d0 = '2000-02-29', q0 = QQQ.get(d0), s0 = SPY.get(d0); let lastAhead = null, best = 0, bestD = ''
  for (const d of keys(QQQ)) { if (d <= d0 || !SPY.has(d)) continue; const r = (QQQ.get(d) / q0) / (SPY.get(d) / s0); if (r >= 1) lastAhead = d; if (d >= '2001-01-01' && r > best) { best = r; bestD = d } }
  return { lastAhead, best, bestD, now: (QQQ.get(END) / q0) / (SPY.get(END) / s0) }
})()

// ── 4. 하락의 깊이와 회복 (일별, 지수) ────────────────────────────────────
const ddSeries = (M) => { let pk = 0; return keys(M).map((d) => { pk = Math.max(pk, M.get(d)); return [d, M.get(d) / pk - 1] }) }
const DD_NDX = ddSeries(NDX), DD_GSPC = new Map(ddSeries(GSPC))
function ddEpisodes(M, cut = -0.2) {
  const out = []; let pk = 0, pkD = '', cur = null
  for (const d of keys(M)) {
    const v = M.get(d)
    if (v >= pk) { if (cur) { cur.rec = d; out.push(cur); cur = null } pk = v; pkD = d; continue }
    const dd = v / pk - 1
    if (!cur && dd <= -0.1) cur = { peak: pkD, low: d, dd }
    if (cur && dd < cur.dd) { cur.dd = dd; cur.low = d }
  }
  if (cur) out.push(cur)
  return out.filter((e) => e.dd <= cut)
}
const BEARS = ddEpisodes(NDX).map((e) => {
  const win = keys(GSPC).filter((d) => d >= e.peak && d <= e.low), sLow = win.reduce((m, d) => (DD_GSPC.get(d) < DD_GSPC.get(m) ? d : m))
  return { ...e, spx: DD_GSPC.get(sLow), days: Math.round(yrs(e.peak, e.rec ?? END) * 365.25), recYears: e.rec ? yrs(e.peak, e.rec) : null }
})
const NOW_DD = { ndx: NDX.get(END) / Math.max(...keys(NDX).filter((d) => d >= '2026-01-01').map((d) => NDX.get(d))) - 1, spx: DD_GSPC.get(END) }

// ── 5. −20%에서 S&P 500으로 갈아탔다면 ────────────────────────────────────
/** 2년 최고치보다 20% 내린 첫날(다시 −10% 위로 회복해야 다음 신호). 그날 나스닥100을 팔고 S&P 500으로 옮긴 경우 */
const SWITCH = (() => {
  const ds = keys(NDX).filter((d) => GSPC.has(d)), out = []; let armed = true
  for (let i = 0; i < ds.length; i++) {
    const d = ds[i], from = `${+d.slice(0, 4) - 2}${d.slice(4)}`
    let hi = 0; for (let j = i; j >= 0 && ds[j] >= from; j--) hi = Math.max(hi, NDX.get(ds[j]))
    const dd = NDX.get(d) / hi - 1
    if (armed && dd <= -0.2) { out.push({ d, dd }); armed = false } else if (!armed && dd > -0.1) armed = true
  }
  // 1년 안에 다시 걸린 신호는 같은 하락으로 보고 뺀다
  return out.filter((e, i) => i === 0 || yrs(out[i - 1].d, e.d) > 1).map((e) => {
    const tr = e.d >= '1999-03-10', A = tr ? QQQ : NDX, B = tr ? SPY : GSPC
    const after = (y) => { const t = `${+e.d.slice(0, 4) + y}${e.d.slice(4)}`; if (t > END) return null; return (near(B, t) / near(B, e.d)) / (near(A, t) / near(A, e.d)) - 1 }
    return { ...e, tr, y1: after(1), y3: after(3), y5: after(5), toNow: tr ? (B.get(END) / near(B, e.d)) / (A.get(END) / near(A, e.d)) - 1 : null }
  })
})()

// ── 6. 그때와 지금 ─────────────────────────────────────────────────────────
const PEAK00 = keys(NDX).filter((d) => d < '2001-01-01').reduce((m, d) => (NDX.get(d) > NDX.get(m) ? d : m))
const PEAK26 = keys(NDX).filter((d) => d >= '2026-01-01').reduce((m, d) => (NDX.get(d) > NDX.get(m) ? d : m))
const runup = (peak) => [10, 5, 3, 1].map((y) => { const t = `${+peak.slice(0, 4) - y}${peak.slice(4)}`, n = NDX.get(peak) / near(NDX, t), s = near(GSPC, peak) / near(GSPC, t); return { y, n, s, gap: n / s } })
const RUN00 = runup(PEAK00), RUN26 = runup(PEAK26)
const AFTER00 = (() => { const lowD = keys(NDX).filter((d) => d > PEAK00 && d < '2003-01-01').reduce((m, d) => (NDX.get(d) < NDX.get(m) ? d : m)); return { lowD, ndx: NDX.get(lowD) / NDX.get(PEAK00) - 1, back: keys(NDX).find((d) => NDX.get(d) >= NDX.get(lowD)) } })()
const hi26 = (M) => { const ds = keys(M).filter((d) => d >= '2026-01-01'); const h = ds.reduce((m, d) => (M.get(d) > M.get(m) ? d : m)); return { hiD: h, dd: M.get(END) / M.get(h) - 1 } }
const FALL26 = [['반도체 지수(SOX)', SOX], ['엔비디아', NVDA], ['나스닥100', NDX], ['나스닥100 동일가중(QQQE)', QQQE], ['S&P 500', GSPC], ['SCHD', SCHD]].map(([n, M]) => ({ n, ...hi26(M) }))
const macro = (m) => { const a = MACRO.get(m), b = MACRO.get(mAdd(m, -12)); return { m, tb: a.tb, gs: a.gs, cpi: a.cpi / b.cpi - 1 } }
const MAC00 = macro('2000-03'), MAC26 = macro([...MACRO.keys()].filter((k) => MACRO.get(k).gs).at(-1))

// ── 7. 지금 규칙 안에서: 주식 몫을 나누면 ─────────────────────────────────
const { sim } = createSim({ QQQ, IRX })
/** 주식 몫 안의 비율을 매일 맞춘 값(근사) */
const blend = (A, B, w) => { const ds = keys(A).filter((d) => B.has(d)); const m = new Map([[ds[0], 100]]); for (let i = 1; i < ds.length; i++) m.set(ds[i], m.get(ds[i - 1]) * ((w * A.get(ds[i])) / A.get(ds[i - 1]) + ((1 - w) * B.get(ds[i])) / B.get(ds[i - 1]))); return m }
const VARIANTS = [['QQQ만 (지금)', QQQ, 'q'], ['QQQ 7 : SCHD 3', blend(QQQ, SCHD, 0.7), 's3'], ['QQQ 5 : SCHD 5', blend(QQQ, SCHD, 0.5), 's5'], ['QQQ 7 : S&P 500 3', blend(QQQ, SPY, 0.7), 'p3']]
const A_GOLD = { key: 'gold', name: '금', px: GLD }, A_BTC = { key: 'btc', name: '비트코인', px: BTC }
const PERIODS = [
  { id: 'p11', label: '2011년 10월~', sub: '주식 60, 금 10, 현금 30', short: '암호화폐 없음', start: '2011-10-21', btc: false },
  { id: 'p14', label: '2014년 9월~', sub: '주식 50, 금 10, 비트코인 10, 현금 30', short: '비트코인 포함', start: '2014-09-17', btc: true },
  { id: 'p21', label: '최근 5년', sub: '2021년 11월~', short: '2021년 11월~', start: '2021-11-19', btc: true },
  { id: 'y22', label: '2022년', sub: '한 해', start: '2021-12-31', stop: '2022-12-30', btc: true },
  { id: 'n26', label: '이번 하락', sub: '2026년 10월 고점~', start: '2026-10-06', btc: true },
]
const RULE_END = [IRX, GLD, BTC].map((M) => keys(M).at(-1)).sort()[0]
for (const p of PERIODS) {
  p.res = VARIANTS.map(([label, px, key]) => {
    const eq = { key: 'qqq', name: '주식', px }, assets = p.btc ? [eq, A_GOLD, A_BTC] : [eq, A_GOLD], base = p.btc ? { qqq: 0.5, gold: 0.1, btc: 0.1, cash: 0.3 } : { qqq: 0.6, gold: 0.1, cash: 0.3 }
    const dates = keys(QQQ).filter((d) => d >= p.start && d <= (p.stop ?? RULE_END) && assets.every((a) => a.px.has(d)))
    const r = sim(dates, assets, base, { startStepped: true })
    return { label, key, cagr: r.cagr, total: r.series.at(-1).V / 100 - 1, mdd: r.mdd, vol: r.vol, buys: r.buys, sells: r.sells.length, series: r.series, dates }
  })
}
const P14 = PERIODS.find((p) => p.id === 'p14'), P11 = PERIODS.find((p) => p.id === 'p11'), P21 = PERIODS.find((p) => p.id === 'p21')
const gapOf = (p, k) => p.res[0].cagr - p.res.find((r) => r.key === k).cagr

// ── 8. 국면별: 주식 70, 현금 30에 규칙을 적용했을 때 QQQ만과 QQQ 7 : S&P 500 3의 차이 ────
// 1999년 3월 전은 지수(배당 제외), 뒤는 QQQ와 SPY(배당 포함). 1999년 전 현금 금리는 3개월 국채 월평균(TB3MS).
const IRX_LONG = (() => { const m = new Map(); for (const d of keys(NDX)) { if (d >= keys(IRX)[0]) break; const v = MACRO.get(d.slice(0, 7))?.tb; if (v != null) m.set(d, v) } for (const [d, v] of IRX) m.set(d, v); return m })()
const simLong = createSim({ QQQ: NDX, IRX: IRX_LONG }).sim
const REGIMES = [
  { label: '1990년대 기술주 강세', a: '1990-12-31', b: '2000-03-10', tr: false },
  { label: '닷컴 붕괴와 그 뒤 10년', a: '2000-03-10', b: '2009-12-31', tr: true },
  { label: '2010년대', a: '2009-12-31', b: '2019-12-31', tr: true },
  { label: '2020년 이후', a: '2019-12-31', b: END, tr: true },
  { label: '1985~1990년 (나스닥100 초기)', a: '1985-10-01', b: '1990-12-31', tr: false },
].map((g) => {
  const A = g.tr ? QQQ : NDX, B = g.tr ? SPY : GSPC, run = (px) => { const dates = keys(A).filter((d) => d >= g.a && d <= g.b && px.has(d)); return simLong(dates, [{ key: 'qqq', name: '주식', px }], { qqq: 0.7, cash: 0.3 }, { startStepped: true }) }
  const only = run(A), mix = run(blend(A, B, 0.7))
  return { ...g, only: only.cagr, mix: mix.cagr, diff: only.cagr - mix.cagr, ndx: ann(near(A, g.b) / near(A, g.a), yrs(g.a, g.b)), spx: ann(near(B, g.b) / near(B, g.a), yrs(g.a, g.b)) }
})

// ── 9. 걱정의 비용: 연수익률 차이가 쌓이면 ─────────────────────────────────
const BASE_R = 0.09 // 합의된 기대 연수익률 8~11%의 가운데쯤
const GAPS = [0.005, gapOf(P14, 's3'), 0.02]
const compound = (gap, n) => ((1 + BASE_R - gap) / (1 + BASE_R)) ** n - 1

if (process.env.DUMP) {
  const P = (x) => (x == null ? '-' : (x * 100).toFixed(1) + '%')
  console.log('END', END, 'RULE_END', RULE_END)
  for (const [n, R] of [['NDX/SPX', REL_NDX], ['IXIC/SPX', REL_IXIC], ['QQQ/SPY TR', REL_TR]]) { console.log(n); for (const e of R.eps) console.log('  ', e.start, e.low, P(e.depth), e.end ?? '아직', e.years.toFixed(1)) }
  for (const [k, v] of Object.entries(RS)) console.log(k, v.n, '진 비율', P(v.lose), '중앙값', P(v.med), v.from, v.to, '진 시작달 범위', v.loseMonths[0], v.loseMonths.at(-1), v.loseMonths.length)
  console.log('CASES', CASES.map((c) => `${c.d} Q${c.q.toFixed(2)} S${c.s.toFixed(2)}`).join(' | '))
  console.log('PEAKBUY', PEAKBUY)
  console.log('START_MAP <1', START_MAP.filter(([, r]) => r < 1).map(([m]) => m).join(' '))
  for (const b of BEARS) console.log('BEAR', b.peak, b.low, P(b.dd), 'SPX', P(b.spx), b.rec ?? '아직', b.recYears?.toFixed(1))
  console.log('NOW_DD', P(NOW_DD.ndx), P(NOW_DD.spx))
  for (const s of SWITCH) console.log('SWITCH', s.d, s.tr ? 'TR' : '지수', P(s.dd), '1y', P(s.y1), '3y', P(s.y3), '5y', P(s.y5), 'now', P(s.toNow))
  console.log('PEAK00', PEAK00, RUN00.map((r) => `${r.y}y N${r.n.toFixed(2)} S${r.s.toFixed(2)} gap${r.gap.toFixed(2)}`).join(' | '))
  console.log('PEAK26', PEAK26, RUN26.map((r) => `${r.y}y N${r.n.toFixed(2)} S${r.s.toFixed(2)} gap${r.gap.toFixed(2)}`).join(' | '))
  console.log('AFTER00', AFTER00)
  console.log('FALL26', FALL26.map((f) => `${f.n} ${f.hiD} ${P(f.dd)}`).join(' | '))
  console.log('MAC', MAC00, MAC26)
  for (const p of PERIODS) console.log(p.label, p.res.map((r) => `${r.label} ${P(r.cagr)}/${P(r.mdd)} 누적${P(r.total)} 산${r.buys.length} 판${r.sells}`).join(' | '))
  for (const g of REGIMES) console.log('REGIME', g.label, 'QQQ만', P(g.only), '7:3', P(g.mix), '차이', P(g.diff), '지수 연', P(g.ndx), P(g.spx))
  for (const l of LAGS) console.log('LAG', l.idx, l.start, l.low, P(l.depth), l.end ?? '아직', l.years.toFixed(1), '직전 5년 초과', P(l.prior))
  console.log('REL_NOW', REL_NOW.peak, P(REL_NOW.dd), '직전 5년', P(REL_NOW.prior))
  console.log('GAPS', GAPS.map((g) => [10, 20, 30].map((n) => `${(g * 100).toFixed(1)}%p ${n}년 ${P(compound(g, n))}`).join(' ')).join(' || '))
}

// ── 본문 서술을 계산이 뒷받침하는지 확인 ───────────────────────────────────
const SW_TR = SWITCH.filter((s) => s.tr), SW3 = SWITCH.filter((s) => s.y3 != null), SW1 = SWITCH.filter((s) => s.y1 != null)
const DOTCOM = REGIMES.find((g) => g.a === '2000-03-10'), R90 = REGIMES.find((g) => g.a === '1990-12-31'), R10 = REGIMES.find((g) => g.a === '2009-12-31'), R20 = REGIMES.find((g) => g.a === '2019-12-31'), R85 = REGIMES.find((g) => g.a === '1985-10-01')
const tenYear = (g) => ((1 + g.only) / (1 + g.mix)) ** 10 - 1
check(RS.p10.lose < 0.1 && RS.p10.loseMonths.every((m) => m >= '1998-01' && m <= '2001-12'), '나스닥100이 10년 동안 진 시작 달은 10% 아래이고 모두 1998~2001년 시작')
check(RS.t10.loseMonths.every((m) => m <= '2001-12') && RS.t10.lose < 0.15, 'QQQ가 10년 동안 SPY에 진 시작 달은 모두 2001년까지')
check(RS.c10.lose > RS.p10.lose && RS.c10.loseMonths[0] >= '1979-01' && RS.c10.loseMonths.at(-1) <= '2000-12', '나스닥 종합은 나스닥100보다 진 비율이 높고, 진 시작 달은 1979~2000년')
check(REL_NDX.eps.filter((e) => e.start !== '2000-02').every((e) => e.years < 3), '나스닥100의 나머지 약세는 3년 안에 끝남')
check(PEAKBUY.lastAhead < '2000-04-01' && PEAKBUY.best < 1 && PEAKBUY.now < 1, '2000년 2월 말에 샀다면 2000년 3월 뒤로 한 번도 앞서지 못함')
check(CASES[0].q > CASES[0].s && CASES[1].q < CASES[1].s && CASES[2].q < CASES[2].s && CASES[3].q > CASES[3].s && CASES.slice(4).every((c) => c.q >= c.s * 0.99), '1999년 말과 2000년 말 시작은 QQQ가 앞서고 2000년 2~3월 시작만 SPY가 앞섬')
check(RUN00[0].gap > 4.5 && RUN26[0].gap < 2 && RUN00[3].gap > 1.8 && RUN26[3].gap < 1.15, '고점 전 10년 격차 2000년 4.5배 넘음, 지금 2배 아래. 1년 격차도 1.8배 대 1.15배 아래')
check(SW3.filter((s) => s.y3 > 0).length === 2 && SW3.length >= 7 && SW_TR.every((s) => s.toNow < 0), '−20%에서 갈아탔을 때 3년 뒤 나았던 것은 두 번, 배당 포함 구간은 지금까지 모두 손해')
check(DOTCOM.diff < -0.01 && [R90, R10, R20].every((g) => g.diff > 0.005) && Math.abs(R85.diff) < 0.005, '닷컴 붕괴 10년만 나눈 쪽이 1%p 넘게 낫고 나머지는 QQQ만이 0.5%p 넘게 나음(1985~1990년은 비슷)')
check(gapOf(P14, 's3') > 0.005 && gapOf(P14, 's3') < 0.012 && gapOf(P11, 's3') > 0.005 && gapOf(P11, 's3') < 0.012, '규칙 안에서 7 : 3으로 나눈 비용은 연 0.5~1.2%p')
check(P14.res[1].mdd > P14.res[0].mdd + 0.03 && P14.res[3].mdd <= P14.res[0].mdd + 0.005, '2014년부터: SCHD를 섞으면 낙폭이 3%p 넘게 얕고, S&P 500을 섞으면 거의 그대로')
check(P21.res[0].buys.length === 1 && P21.res[1].buys.length === 0, '최근 5년: QQQ만일 때만 현금 40%가 되어 한 번 삼')
check(BEARS.filter((b) => b.spx < b.dd).length === 1 && BEARS.find((b) => b.spx < b.dd).peak.startsWith('2020'), '나스닥100이 20% 넘게 내린 때 S&P 500이 더 깊었던 것은 2020년뿐')
check(FALL26[0].dd < -0.3 && FALL26[1].dd < -0.3 && FALL26.at(-1).dd > -0.05 && FALL26[2].dd < FALL26[3].dd && FALL26[3].dd < FALL26[4].dd * 0.5 + FALL26[3].dd * 0.5 + 0.1, '이번 하락은 반도체와 엔비디아가 30% 넘게, SCHD는 5% 안')
check(REL_NOW.prior < 0.05 && LAGS.filter((l) => l.prior != null).every((l) => l.prior > 0.09), '지금 직전 5년 초과 수익은 연 5%p 아래, 과거 약세 직전은 모두 9%p 넘음')
check(MAC00.gs > MAC26.gs && MAC00.tb > MAC26.tb, '2000년 3월 금리가 지금보다 높음')

// (신호 검사는 계기판 정의 뒤에서)
// ── 표기와 그림 도구 ────────────────────────────────────────────────────────
const pct = (x, d = 1) => (x == null ? '없음' : `${x < 0 ? '−' : ''}${Math.abs(x * 100).toFixed(d)}%`)
const p0 = (x) => pct(x, 0)
const pp = (x, d = 1) => `${x < 0 ? '−' : '+'}${Math.abs(x * 100).toFixed(d)}%p`
const xx = (x, d = 2) => `${x.toFixed(d)}배`
const ymK = (m) => `${m.slice(0, 4)}년 ${+m.slice(5, 7)}월`
const ymdK = (d) => `${ymK(d)} ${+d.slice(8, 10)}일`
const C = { ndx: '#2a78d6', spx: '#e34948', ixic: '#4a3aa7', schd: '#1baf7a', mix: '#eda100', ink: '#0b0b0b', ink2: '#52514e', ink3: '#8a8984', grid: '#e6e5e1', lag: '#fde6da', good: '#e6f6ef', blue: '#dfe9fb' }
const T = (d) => Date.parse(d.length === 7 ? `${d}-15` : d)
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** 시간축 선 그래프. series: [{ pts: [[날짜, 값]], color, w, dash, label }], shades: [[날짜, 날짜, 색, 글]] */
function lineChart({ series, W = 688, H = 220, L = 46, R = 96, Tp = 14, B = 22, log = false, yTicks, yFmt = (v) => v, shades = [], zero = null, x0, x1, yMin, yMax, notes = [], labelGap = 12, lanes = [], xNum = null }) {
  const LH = lanes.length ? lanes.length * 13 + 6 : 0
  H += LH; B += LH
  const all = series.flatMap((s) => s.pts.map((p) => p[1]))
  const lo = yMin ?? Math.min(...all), hi = yMax ?? Math.max(...all)
  const fy = log ? (v) => Math.log(v) : (v) => v
  const TT = xNum ? (v) => v : T, t0 = TT(x0 ?? series[0].pts[0][0]), t1 = TT(x1 ?? series[0].pts.at(-1)[0])
  const x = (d) => L + ((TT(d) - t0) / (t1 - t0)) * (W - L - R), y = (v) => Tp + (1 - (fy(v) - fy(lo)) / (fy(hi) - fy(lo))) * (H - Tp - B)
  const y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear(), span = y1 - y0, step = span > 40 ? 10 : span > 20 ? 5 : span > 8 ? 2 : 1
  const xt = []; if (!xNum) for (let yr = Math.ceil(y0 / step) * step; yr <= y1; yr += step) if (T(`${yr}-01-01`) >= t0) xt.push(yr)
  const pb = H - B, laneY = (i) => pb + 6 + i * 13
  const ends = series.filter((s) => s.label).map((s) => ({ s, y: y(s.pts.at(-1)[1]) })).sort((a, b) => a.y - b.y)
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + labelGap)
  return `<svg viewBox="0 0 ${W} ${H}" role="img">
    ${shades.map(([a, b, fill, t]) => `<rect x="${x(a).toFixed(1)}" y="${Tp}" width="${Math.max(1, x(b) - x(a)).toFixed(1)}" height="${H - Tp - B}" fill="${fill}"/>${t ? `<text x="${((x(a) + x(b)) / 2).toFixed(1)}" y="${Tp + 10}" text-anchor="middle" class="lbl2">${t}</text>` : ''}`).join('')}
    ${(yTicks ?? []).map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${C.grid}"/><text x="${L - 6}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" class="tick">${yFmt(v)}</text>`).join('')}
    ${zero != null ? `<line x1="${L}" x2="${W - R}" y1="${y(zero).toFixed(1)}" y2="${y(zero).toFixed(1)}" stroke="${C.ink2}" stroke-width="1"/>` : ''}
    ${series.map((s) => `<path d="${s.pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('')}" fill="none" stroke="${s.color}" stroke-width="${s.w ?? 1.8}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''} stroke-linejoin="round"/>`).join('')}
    ${ends.map((e) => `<text x="${W - R + 6}" y="${(e.y + 3.5).toFixed(1)}" class="lbl" style="fill:${e.s.color}">${e.s.label}</text>`).join('')}
    ${notes.map(([d, v, t, anchor = 'start', dy = -8]) => `<circle cx="${x(d).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5" fill="${C.ink}"/><text x="${(x(d) + (anchor === 'end' ? -6 : anchor === 'middle' ? 0 : 6)).toFixed(1)}" y="${(y(v) + dy).toFixed(1)}" text-anchor="${anchor}" class="lbl">${t}</text>`).join('')}
    ${lanes.map((ln, i) => `${ln.spans.map(([a, b]) => `<rect x="${x(a).toFixed(1)}" y="${laneY(i)}" width="${Math.max(1.5, x(b) - x(a)).toFixed(1)}" height="9" rx="2" fill="${ln.color}"/>`).join('')}<text x="${W - R + 6}" y="${laneY(i) + 8}" class="lbl2">${ln.label}</text>`).join('')}
    ${xt.map((yr) => `<text x="${x(`${yr}-01-01`).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="tick">${yr}</text>`).join('')}
    ${xNum ? xNum.map((v) => `<text x="${x(v).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="tick">${v}년</text>`).join('') : ''}
  </svg>`
}
/** 가로 막대. rows: [{ label, v, text, color }] */
function hbars(rows, { W = 330, L = 120, R = 70, rh = 20, min, max } = {}) {
  const vals = rows.map((r) => r.v), lo = Math.min(min ?? 0, ...vals), hi = Math.max(max ?? 0, ...vals)
  const x = (v) => L + ((v - lo) / (hi - lo || 1)) * (W - L - R), H = rows.length * rh + 4
  return `<svg viewBox="0 0 ${W} ${H}" role="img">
    ${lo < 0 ? `<line x1="${x(0).toFixed(1)}" x2="${x(0).toFixed(1)}" y1="0" y2="${H}" stroke="${C.ink3}"/>` : ''}
    ${rows.map((r, i) => { const y = i * rh + 3, a = x(Math.min(0, r.v)), b = x(Math.max(0, r.v)); return `<text x="${L - 8}" y="${y + 11}" text-anchor="end" class="lbl2">${r.label}</text><rect x="${a.toFixed(1)}" y="${y}" width="${Math.max(1.5, b - a).toFixed(1)}" height="${rh - 8}" rx="2.5" fill="${r.color ?? C.ndx}"/><text x="${(b + 5).toFixed(1)}" y="${y + 11}" class="lbl">${r.text}</text>` }).join('')}
  </svg>`
}
const legend = (items) => `<div class="legend">${items.map(([c, t, kind = 'ln']) => `<span class="lg"><span class="${kind}" style="--c:${c}"></span>${t}</span>`).join('')}</div>`
const tile = (v, l, b = '') => `<div class="tile"><div class="tv">${v}</div><div class="tl">${l}</div>${b ? `<div class="tb">${b}</div>` : ''}</div>`
const yTicksLog = (lo, hi) => { const out = []; for (const base of [0.01, 0.1, 1, 10, 100, 1000]) for (const m of [1, 2, 5]) { const v = base * m; if (v >= lo && v <= hi) out.push(v) } return out }
const fmtX = (v) => (v >= 1 ? `${+v.toFixed(v < 10 ? 1 : 0)}배` : `${v}배`)

// ── 그림 ───────────────────────────────────────────────────────────────────
/** 1. 상대 강도 (지수, 1971년~): 나스닥 종합 / S&P 500, 나스닥100 / S&P 500 */
const relChart = () => {
  const norm = (rel, m0) => { const b = rel.find(([m]) => m >= m0)[1]; return rel.filter(([m]) => m >= m0).map(([m, r]) => [m, r / b]) }
  const ix = norm(REL_IXIC.rel, '1971-02'), nd = norm(REL_NDX.rel, '1985-10').map(([m, r]) => [m, r * ix.find(([mm]) => mm === '1985-10')[1]])
  const lanes = [{ label: '나스닥 종합 뒤처짐', color: '#c9c1f0', spans: REL_IXIC.eps.map((e) => [e.start, e.end ?? END.slice(0, 7)]) }, { label: '나스닥100 뒤처짐', color: '#a9c8f0', spans: REL_NDX.eps.map((e) => [e.start, e.end ?? END.slice(0, 7)]) }]
  const all = [...ix, ...nd].map((p) => p[1])
  return lineChart({ series: [{ pts: ix, color: C.ixic, label: '나스닥 종합', w: 1.6 }, { pts: nd, color: C.ndx, label: '나스닥100', w: 2 }], log: true, yTicks: yTicksLog(Math.min(...all), Math.max(...all)), yFmt: fmtX, lanes, H: 230, R: 110, x0: '1971-02', x1: END.slice(0, 7), zero: 1,
    notes: [['1983-05', ix.find(([m]) => m === '1983-05')[1], '1983년', 'middle', -9], ['2000-02', nd.find(([m]) => m === '2000-02')[1], '2000년', 'end', 4]] })
}
/** 2. 배당 포함 누적 (1999년 3월 = 1) */
const trChart = () => {
  const q0 = mQQQ.get('1999-03'), s0 = mSPY.get('1999-03'), ms = keys(mQQQ).filter((m) => m >= '1999-03')
  const qs = ms.map((m) => [m, mQQQ.get(m) / q0]), ss = ms.map((m) => [m, mSPY.get(m) / s0]), all = [...qs, ...ss].map((p) => p[1])
  return lineChart({ series: [{ pts: ss, color: C.spx, label: 'SPY (S&P 500)' }, { pts: qs, color: C.ndx, label: 'QQQ', w: 2 }], log: true, yTicks: yTicksLog(Math.min(...all), Math.max(...all)), yFmt: fmtX, H: 180, notes: [['2000-02', qs.find(([m]) => m === '2000-02')[1], '2000년 2월', 'start', -8]] })
}
/** 3. 시작 달마다 지금까지 QQQ 배수 ÷ SPY 배수 */
const startChart = () => {
  const pts = START_MAP.filter(([m]) => m <= '2024-12'), all = pts.map((p) => p[1])
  const lose = pts.filter(([, r]) => r < 1).map(([m]) => m)
  return lineChart({ series: [{ pts, color: C.ndx, w: 2 }], log: true, yTicks: [0.8, 1, 1.5, 2, 3], yFmt: (v) => `${v}배`, zero: 1, H: 150, R: 20, yMin: Math.min(...all) * 0.95, yMax: Math.max(...all) * 1.05, shades: lose.length ? [[lose[0], lose.at(-1), C.lag, '']] : [],
    notes: [['2000-03', pts.find(([m]) => m === '2000-03')[1], `2000년 3월: ${xx(pts.find(([m]) => m === '2000-03')[1])}`, 'start', 14], ['2002-09', pts.find(([m]) => m === '2002-09')[1], `2002년 9월: ${xx(pts.find(([m]) => m === '2002-09')[1])}`, 'start', -6]] })
}
/** 4. 시작 달마다 10년, 5년 연수익률 차이 */
const rollChart = (k) => {
  const S = k === 10 ? [['c10', C.ixic, '나스닥 종합 − S&P 500', 1.3], ['p10', C.ndx, '나스닥100 − S&P 500', 2], ['t10', C.spx, 'QQQ − SPY (배당 포함)', 1.6, '3 2']] : [['p5', C.ndx, '나스닥100 − S&P 500', 1.8], ['t5', C.spx, 'QQQ − SPY (배당 포함)', 1.6, '3 2']]
  const series = S.map(([key, color, label, w, dash]) => ({ pts: ROLL[key], color, label: '', w, dash, name: label }))
  const all = series.flatMap((s) => s.pts.map((p) => p[1])), lo = Math.floor(Math.min(...all) * 10) / 10, hi = Math.ceil(Math.max(...all) * 10) / 10
  const ticks = []; for (let v = lo; v <= hi + 1e-9; v += 0.1) ticks.push(+v.toFixed(1))
  return lineChart({ series, yTicks: ticks, yFmt: (v) => pp(v, 0), zero: 0, H: k === 10 ? 190 : 170, R: 16, x0: k === 10 ? '1971-02' : '1985-10', x1: ROLL[k === 10 ? 'p10' : 'p5'].at(-1)[0] })
}
/** 5. 약세 직전 5년 초과 수익과 그 뒤 약세의 깊이 */
const lagBars = () => {
  const rows = LAGS.filter((l) => l.prior != null).map((l) => ({ label: `${l.idx} ${ymK(l.start)}`, v: l.prior, text: `연 ${pp(l.prior, 0)} → 그 뒤 ${pct(l.depth, 0)}`, color: C.spx }))
  rows.push({ label: '지금 (2026년 10월까지)', v: REL_NOW.prior, text: `연 ${pp(REL_NOW.prior, 0)}`, color: C.ndx })
  return hbars(rows, { W: 688, L: 160, R: 190, rh: 22, max: 0.4 })
}
/** 6. 낙폭 (일별 지수, 1985년~) */
const ddChart = () => {
  const s = (M) => { let pk = 0; return keys(M).filter((d) => d >= '1985-10-01').map((d) => { pk = Math.max(pk, M.get(d)); return [d, M.get(d) / pk - 1] }).filter((_, i, a) => i % 3 === 0 || i === a.length - 1) }
  return lineChart({ series: [{ pts: s(GSPC), color: C.spx, label: 'S&P 500', w: 1.3 }, { pts: s(NDX), color: C.ndx, label: '나스닥100', w: 1.5 }], yTicks: [0, -0.2, -0.4, -0.6, -0.8], yFmt: (v) => p0(v), H: 190, yMin: -0.85, yMax: 0, x0: '1985-10-01' })
}
/** 7. −20%에서 갈아탔을 때: 3년 뒤 (갈아탄 쪽 − 남은 쪽) */
const switchBars = () => hbars(SW3.map((s) => ({ label: `${ymdK(s.d)}${s.tr ? '' : ' *'}`, v: s.y3, text: `${s.y3 > 0 ? '+' : '−'}${p0(Math.abs(s.y3))}`, color: s.y3 > 0 ? C.schd : C.spx })), { W: 330, L: 118, R: 44, rh: 18, min: -0.4 })
/** 8. 고점 전 상승 격차 (나스닥100 배수 ÷ S&P 500 배수) */
const runupBars = () => hbars(RUN00.flatMap((r, i) => [{ label: `고점 전 ${r.y}년, 2000년`, v: r.gap, text: xx(r.gap, 1), color: C.spx }, { label: `고점 전 ${r.y}년, 2026년`, v: RUN26[i].gap, text: xx(RUN26[i].gap, 1), color: C.ndx }]), { W: 330, L: 118, R: 40, rh: 16, max: 5 })
const fallBars = () => hbars(FALL26.map((f) => ({ label: f.n, v: f.dd, text: pct(f.dd, 0), color: f.n === 'SCHD' ? C.schd : f.n === 'S&P 500' ? C.spx : C.ndx })), { W: 330, L: 140, R: 40, rh: 18, min: -0.4 })
/** 9. 규칙 안에서: 연수익률과 낙폭 */
const VCOL = { q: C.ndx, s3: C.schd, s5: '#7fd3b5', p3: C.spx }
const ruleBars = (field) => {
  const groups = PERIODS.filter((p) => ['p11', 'p14', 'p21'].includes(p.id)), W = 330, L = 92, R = 46, rh = 12, gh = 4 * rh + 12
  const vals = groups.flatMap((p) => p.res.map((r) => r[field])), lo = Math.min(0, ...vals), hi = Math.max(0, ...vals) * 1.02
  const x = (v) => L + ((v - lo) / (hi - lo)) * (W - L - R), H = groups.length * gh
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${groups.map((p, g) => { const y0 = g * gh + 4; return `<text x="0" y="${y0 + 12}" class="lbl">${p.label}</text><text x="0" y="${y0 + 24}" class="lbl2">${p.short}</text>${p.res.map((r, i) => { const y = y0 + i * rh, a = x(Math.min(0, r[field])), b = x(Math.max(0, r[field])); return `<rect x="${a.toFixed(1)}" y="${y}" width="${Math.max(1.5, b - a).toFixed(1)}" height="${rh - 3}" rx="2" fill="${VCOL[r.key]}"/><text x="${(b + 4).toFixed(1)}" y="${y + 8}" class="lbl2">${pct(r[field])}</text>` }).join('')}` }).join('')}<line x1="${x(0)}" x2="${x(0)}" y1="0" y2="${H}" stroke="${C.ink3}"/></svg>`
}
const ruleValue = () => {
  const r = P14.res, pick = (x) => x.series.filter((_, i, a) => i % 3 === 0 || i === a.length - 1).map((p) => [p.d, p.V / 100])
  const all = r.flatMap((x) => x.series.map((p) => p.V / 100))
  return lineChart({ series: [{ pts: pick(r[3]), color: C.spx, label: 'QQQ 7 : S&P 500 3', w: 1.3 }, { pts: pick(r[1]), color: C.schd, label: 'QQQ 7 : SCHD 3', w: 1.5 }, { pts: pick(r[0]), color: C.ndx, label: 'QQQ만', w: 2 }], log: true, yTicks: yTicksLog(Math.min(...all), Math.max(...all)), yFmt: fmtX, H: 180, R: 110 })
}
/** 10. 국면별 연수익률 차이 (QQQ만 − QQQ 7 : S&P 500 3) */
const regimeBars = (W = 688) => hbars([R85, R90, DOTCOM, R10, R20].map((g) => ({ label: `${g.label}`, v: g.diff, text: `${pp(g.diff)}  (QQQ만 연 ${pct(g.only)}, 나눔 연 ${pct(g.mix)})`, color: g.diff >= 0 ? C.ndx : C.spx })), { W, L: 170, R: 250, rh: 22, min: -0.03, max: 0.06 })
/** 11. 걱정의 비용: 연수익률 차이가 쌓이면 */
const costChart = () => {
  const ns = Array.from({ length: 31 }, (_, i) => i)
  const series = GAPS.map((g, i) => ({ pts: ns.map((n) => [n, compound(g, n)]), color: [C.ink3, C.schd, C.spx][i], label: `연 ${(g * 100).toFixed(1)}%p`, w: i === 1 ? 2.2 : 1.5 }))
  return lineChart({ series, W: 330, L: 36, R: 56, yTicks: [0, -0.1, -0.2, -0.3, -0.4], yFmt: (v) => p0(v), H: 150, yMin: -0.45, yMax: 0.02, zero: 0, xNum: [0, 10, 20, 30], x0: 0, x1: 30 })
}

/** 다시 판단할 신호 계기판: 지금, 2000년 고점, 다시 볼 선 */
const SIGNALS = [
  { t: '고점 전 10년 동안 더 오른 배수', now: RUN26[0].gap, then: RUN00[0].gap, thr: 3, max: 5.5, f: (v) => xx(v, 1) },
  { t: '고점 전 1년 동안 더 오른 배수', now: RUN26[3].gap, then: RUN00[3].gap, thr: 1.5, max: 2.2, min: 0.8, f: (v) => xx(v, 2) },
  { t: '약세 직전 5년 초과 상승 (연)', now: REL_NOW.prior, then: LAGS.find((l) => l.start === '2000-02').prior, thr: 0.15, max: 0.4, f: (v) => pp(v, 0) },
]
const gauges = () => {
  const W = 688, rowH = 40, L = 196, R = 24, H = SIGNALS.length * rowH + 6
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="다시 판단할 신호">${SIGNALS.map((g, i) => {
    const lo = g.min ?? 0, x = (v) => L + ((Math.min(v, g.max) - lo) / (g.max - lo)) * (W - L - R), y = i * rowH + 18
    return `<text x="0" y="${y + 4}" class="lbl">${g.t}</text>
      <rect x="${L}" y="${y - 4}" width="${x(g.thr) - L}" height="9" rx="4" fill="${C.good}"/><rect x="${x(g.thr)}" y="${y - 4}" width="${W - R - x(g.thr)}" height="9" rx="4" fill="${C.lag}"/>
      <line x1="${x(g.thr)}" x2="${x(g.thr)}" y1="${y - 9}" y2="${y + 9}" stroke="${C.ink2}" stroke-dasharray="2 2"/><text x="${x(g.thr)}" y="${y + 19}" text-anchor="middle" class="tick">다시 볼 선 ${g.f(g.thr)}</text>
      <circle cx="${x(g.then)}" cy="${y}" r="6" fill="${C.spx}" stroke="#fff" stroke-width="1.5"/><text x="${x(g.then)}" y="${y - 10}" text-anchor="${x(g.then) > W - 80 ? 'end' : 'middle'}" class="lbl2">2000년 ${g.f(g.then)}</text>
      <circle cx="${x(g.now)}" cy="${y}" r="6" fill="${C.ndx}" stroke="#fff" stroke-width="1.5"/><text x="${x(g.now)}" y="${y - 10}" text-anchor="middle" class="lbl" style="fill:${C.ndx}">지금 ${g.f(g.now)}</text>`
  }).join('')}</svg>`
}

check(SIGNALS.every((g) => g.now < g.thr && g.then > g.thr), '지금 신호는 모두 다시 볼 선 아래, 2000년은 모두 위')

// ── 쪽 ─────────────────────────────────────────────────────────────────────
const ext = (t, u) => `<a href="${u}">${t}</a>`
const SRC = {
  pe00: ext('Quartz', 'https://qz.com/348954/the-nasdaq-is-back-to-its-dot-com-bubble-peak'), hul: ext('Wealth Professional(Hulbert)', 'https://www.wealthprofessional.ca/news/industry-news/what-20-year-old-memory-of-dot-com-bust-can-tell-todays-investors/327245'),
  pe26a: ext('Dollar Liquidity', 'https://dollarliquidity.com/en/valuation/nasdaq-100-forward-pe'), pe26b: ext('MacroMicro', 'https://en.macromicro.me/charts/148300/NASDAQ-100-Index-Forward-PE-Ratio'), pe26c: ext('Siblis Research', 'https://siblisresearch.com/data/nasdaq-100-pe-ratio/'),
  mg: ext('ETF Trends', 'https://www.etftrends.com/etf-strategist-content-hub/why-were-staying-at-the-tech-partyand-what-would-make-us-leave/'), pacer: ext('Pacer ETFs', 'https://www.paceretfs.com/library/pacer-perspective/the-nasdaq-100-is-this-time-really-different/'),
  rbc: ext('RBC Wealth Management', 'https://www.rbcwealthmanagement.com/en-us/insights/the-great-narrowing-sp-500-concentration'), ecm: ext('ECM Source', 'https://ecmsource.com/sp500-top-10-concentration-37-percent-ai-eight-june-2026/'),
  apollo: ext('Apollo', 'https://www.apollo.com/wealth/insights-news/insights/daily-spark/the-ai-capex-boom-is-building-twice-as-fast-as-the-housing-boom'), gs: ext('Goldman Sachs', 'https://www.goldmansachs.com/insights/articles/why-ai-companies-may-invest-more-than-500-billion-in-2026'), sevgc: ext('7GC', 'https://www.7gc.co/insights/ai-capex-and-the-telecom-bubble-a-comparative-analysis'),
  tftc: ext('TFTC', 'https://www.tftc.io/ai-capex-cash-flow-negative-2027-peak-hyperscalers'), fed: ext('Yahoo Finance', 'https://sg.finance.yahoo.com/news/feds-favored-inflation-gauge-heats-up-solidifying-a-rate-hike-in-december-with-more-likely-next-year-135510084.html'), etfrc: ext('ETF Research Center', 'https://www.etfrc.com/funds/overlap.php?f1=VOO&f2=QQQ'),
}

const page1 = () => `<section class="page">
  <div class="kicker">투자 판단 자료, 2026.12.01, 시세는 ${ymdK(END)}까지</div>
  <h1>QQQ 하나로 갈 것인가</h1>
  <p class="lead">나스닥100과 S&P 500의 지난 40년을 시기별로 나눠 보고, 지금이 과거와 무엇이 같고 다른지, 지금 규칙 안에서 주식 몫을 나누면 무엇이 달라지는지 정리했습니다.</p>
  <div class="tiles">
    ${tile(p0(RS.p10.lose), '나스닥100을 아무 달에나 사서 10년 들고 있었을 때 S&P 500에 진 비율', `진 경우는 모두 ${ymK(RS.p10.loseMonths[0])}~${ymK(RS.p10.loseMonths.at(-1))} 시작`)}
    ${tile(`${SW3.length}번 중 ${SW3.filter((s) => s.y3 > 0).length}번`, '나스닥100이 20% 내린 날 S&P 500으로 갈아탔을 때 3년 뒤 나았던 횟수', '1987년, 2000년')}
    ${tile(`${xx(RUN00[0].gap, 1)} → ${xx(RUN26[0].gap, 1)}`, '고점 전 10년 동안 나스닥100이 S&P 500보다 더 오른 배수', '2000년 고점 → 2026년 고점')}
    ${tile(`연 ${(gapOf(P14, 's3') * 100).toFixed(1)}%p`, '지금 규칙에서 주식 몫을 QQQ 7 : SCHD 3으로 나누면 덜 버는 폭', `2014년부터. 20년 쌓이면 ${p0(-compound(gapOf(P14, 's3'), 20))} 적음`)}
  </div>
  <h3>국면마다 누가 이겼나 <span class="hint">주식 70, 현금 30에 지금 규칙을 적용. 막대는 QQQ만 둔 경우와 S&P 500을 30% 섞은 경우의 연수익률 차이</span></h3>
  ${regimeBars()}
  <p class="foot">1999년 3월 전은 나스닥100과 S&P 500 지수(배당 제외), 뒤는 QQQ와 SPY(배당 포함). 파란 막대는 QQQ만 둔 쪽이 나았던 국면입니다.</p>
  <h3>2000년 같은 상황인지 보는 신호 <span class="hint">초록 구간이면 2010~2020년대 쪽, 붉은 구간이면 2000년 쪽. 선은 제가 제안하는 기준</span></h3>
  ${gauges()}
  <h3>미리 보는 결론</h3>
  <div class="cards3">
    <div class="card"><b>과거</b><p>나스닥100이 10년 동안 S&P 500에 진 것은 1998~2001년에 산 경우뿐이었습니다. 그 한 번이 아주 깊었고(${pct(AFTER00.ndx, 0)}), 나머지 약세는 2~3년 안에 끝났습니다. 중소형 기술주가 많은 나스닥 종합은 더 오래 뒤처진 적이 있습니다.</p></div>
    <div class="card"><b>지금</b><p>2000년과 달리 S&P 500보다 크게 앞서 오르지 않았고, 이익이 받쳐 줍니다. 다만 AI 설비 투자와 소수 대형주 쏠림, 금리 인상은 그때와 닮았습니다.</p></div>
    <div class="card"><b>걱정의 비용</b><p>내린 뒤 갈아탄 경우는 대부분 손해였습니다. 미리 나누는 것은 연 1%p 안팎을 내는 보험이고, 닷컴 같은 10년에만 값을 했습니다.</p></div>
  </div>
</section>`

const page2 = () => `<section class="page">
  <div class="kicker">55년의 흐름</div>
  <h2>기술주는 대부분 앞섰고, 두 번 오래 뒤처졌습니다</h2>
  <p class="sub">선은 S&P 500 대비 상대 강도입니다. 올라가면 기술주가 앞선 것입니다. 아래 띠는 직전 최고치보다 15% 넘게 뒤처졌다가 다시 따라잡기까지의 기간입니다.</p>
  ${legend([[C.ixic, '나스닥 종합 ÷ S&P 500 (1971년~)'], [C.ndx, '나스닥100 ÷ S&P 500 (1985년~)']])}
  ${relChart()}
  <table class="t dense"><thead><tr><th>지표</th><th>앞서다 꺾인 때</th><th>가장 뒤처졌을 때</th><th class="n">S&P 500 대비</th><th>다시 따라잡은 때</th><th class="n">걸린 기간</th></tr></thead><tbody>
    ${[...REL_IXIC.eps.map((e) => ['나스닥 종합', e]), ...REL_NDX.eps.map((e) => ['나스닥100', e])].sort((a, b) => (a[1].start < b[1].start ? -1 : 1)).map(([n, e]) => `<tr><td>${n}</td><td>${ymK(e.start)}</td><td>${ymK(e.low)}</td><td class="n">${pct(e.depth, 0)}</td><td>${e.end ? ymK(e.end) : '아직'}</td><td class="n">${e.years.toFixed(1)}년</td></tr>`).join('')}
  </tbody></table>
  <ul class="take">
    <li><b>오래 뒤처진 두 번</b>: 나스닥 종합은 1983년부터 1999년까지 16년, 나스닥100은 2000년부터 2020년까지 20년 동안 고점 때의 상대 위치를 되찾지 못했습니다.</li>
    <li><b>대형 기술주는 덜 흔들렸습니다</b>: 1983~1990년에 나스닥 종합이 43% 뒤처지는 동안 나스닥100(1985년부터)은 1988~1991년에 18%, 2.8년 뒤처지고 끝났습니다. 중소형 기술주가 약했던 시기입니다.</li>
    <li><b>짧은 약세</b>: 2021~2024년(${pct(REL_NDX.eps.at(-1).depth, 0)}, 2.2년)처럼 2~3년 안에 끝난 경우가 더 흔했습니다.</li>
  </ul>
  <p class="foot">지수는 배당을 뺀 값입니다. S&P 500의 배당이 더 많아서, 실제 차이는 그림보다 S&P 500 쪽으로 연 1%p 안팎 더 기웁니다.</p>
</section>`

const page3 = () => `<section class="page">
  <div class="kicker">배당을 넣으면</div>
  <h2>언제 샀느냐가 결과를 뒤집습니다</h2>
  <p class="sub">QQQ와 SPY를 배당을 다시 넣어 계산했습니다. 1999년 3월에 1이었다면 지금 몇 배인지입니다.</p>
  ${trChart()}
  <div class="cap" style="margin-top:4pt">산 달마다 지금까지 QQQ가 SPY의 몇 배를 벌었나 <span class="hint">1배 아래면 SPY가 나음. 2025년 뒤 시작은 기간이 짧아 뺌</span></div>
  ${startChart()}
  <div class="cols" style="margin-top:4pt">
    <div>
      <div class="cap">같은 날 샀다면 (${ymdK(END)}까지)</div>
      <table class="t dense"><thead><tr><th>산 날</th><th class="n">QQQ</th><th class="n">SPY</th><th>앞선 쪽</th></tr></thead><tbody>
        ${CASES.map((c) => `<tr${c.q < c.s ? ' class="pick"' : ''}><td>${ymdK(c.d)}</td><td class="n">${xx(c.q)}</td><td class="n">${xx(c.s)}</td><td>${c.q >= c.s ? 'QQQ' : 'SPY'}</td></tr>`).join('')}
      </tbody></table>
    </div>
    <div><ul class="take" style="margin-top:14pt">
    <li><b>2000년 2~3월에 산 경우만 지금도 SPY가 앞섭니다.</b> 2000년 2월 29일에 같이 샀다면 QQQ가 앞선 마지막 날은 ${ymdK(PEAKBUY.lastAhead)}이고, 가장 가까이 간 때가 ${ymdK(PEAKBUY.bestD)}(SPY의 ${p0(PEAKBUY.best)})입니다.</li>
    <li><b>두 달 일찍, 아홉 달 늦게 샀어도 QQQ가 앞섭니다.</b> 1999년 말에 샀다면 ${xx(CASES[0].q)} 대 ${xx(CASES[0].s)}, 2000년 말이면 ${xx(CASES[3].q)} 대 ${xx(CASES[3].s)}입니다.</li>
    <li><b>지수만 보면 2000년 고점부터도 나스닥100이 앞섭니다.</b> 뒤집히는 이유는 S&P 500의 배당이 두 배 넘게 많고, 그 차이가 26년 동안 쌓였기 때문입니다.</li>
    </ul></div>
  </div>
</section>`

const page4 = () => `<section class="page">
  <div class="kicker">5년, 10년 단위로 보면</div>
  <h2>10년을 들고 있었을 때 진 경우는 한 시기에 몰려 있습니다</h2>
  <p class="sub">가로축은 산 달, 세로축은 그때부터 10년(아래는 5년) 동안의 연수익률 차이입니다. 0보다 위면 기술주가 앞섰습니다.</p>
  ${legend([[C.ixic, '나스닥 종합 − S&P 500'], [C.ndx, '나스닥100 − S&P 500'], [C.spx, 'QQQ − SPY (배당 포함)']])}
  <div class="cap">10년</div>
  ${rollChart(10)}
  <div class="cap" style="margin-top:6pt">5년</div>
  ${rollChart(5)}
  <div class="tiles">
    ${tile(p0(RS.p10.lose), '나스닥100, 10년', `중앙값 연 ${pp(RS.p10.med)}`)}
    ${tile(p0(RS.t10.lose), 'QQQ, 10년 (배당 포함)', `중앙값 연 ${pp(RS.t10.med)}`)}
    ${tile(p0(RS.p5.lose), '나스닥100, 5년', `중앙값 연 ${pp(RS.p5.med)}`)}
    ${tile(p0(RS.c10.lose), '나스닥 종합, 10년', `중앙값 연 ${pp(RS.c10.med)}`)}
  </div>
  <p class="foot">숫자는 S&P 500에 진 시작 달의 비율입니다. 나스닥100의 10년이 진 경우는 모두 ${ymK(RS.p10.loseMonths[0])}~${ymK(RS.p10.loseMonths.at(-1))}에 산 경우입니다. 나스닥 종합은 중소형 기술주가 많아 1979~2000년 사이에 진 경우가 흩어져 있습니다.</p>
</section>`

const page5 = () => `<section class="page">
  <div class="kicker">약했던 시기 해부</div>
  <h2>긴 약세 앞에는 늘 큰 초과 상승이 있었습니다</h2>
  <p class="sub">막대는 약세가 시작되기 전 5년 동안 기술주가 S&P 500보다 해마다 얼마나 더 올랐는지입니다. 오른쪽은 그 뒤 상대적으로 가장 많이 뒤처진 폭입니다.</p>
  ${lagBars()}
  <p class="foot">1972년과 1988년 약세는 그 전 5년 자료가 없어 뺐습니다. 지금은 S&P 500 대비 상대 강도가 ${ymK(REL_NOW.peak)} 최고치보다 ${pct(REL_NOW.dd, 0)} 낮은 상태입니다.</p>
  <h3>하락의 깊이와 회복 <span class="hint">일별 지수, 고점 대비</span></h3>
  ${legend([[C.ndx, '나스닥100'], [C.spx, 'S&P 500']])}
  ${ddChart()}
  <table class="t dense"><thead><tr><th>나스닥100 고점</th><th>저점</th><th class="n">나스닥100</th><th class="n">S&P 500</th><th class="n">나스닥100 고점 회복</th></tr></thead><tbody>
    ${BEARS.map((b) => `<tr${b.spx < b.dd ? ' class="pick"' : ''}><td>${ymdK(b.peak)}</td><td>${ymdK(b.low)}</td><td class="n">${pct(b.dd, 0)}</td><td class="n">${pct(b.spx, 0)}</td><td class="n">${b.rec ? `${b.recYears.toFixed(1)}년` : '아직'}</td></tr>`).join('')}
    <tr class="sep"><td>${ymdK(PEAK26)}</td><td>지금</td><td class="n">${pct(NOW_DD.ndx, 0)}</td><td class="n">${pct(NOW_DD.spx, 0)}</td><td class="n">아직</td></tr>
  </tbody></table>
  <p class="foot">나스닥100이 20% 넘게 내린 ${BEARS.length}번 가운데 S&P 500이 더 깊었던 것은 2020년(표에 색칠)뿐입니다. 2000년을 빼면 고점 회복은 모두 2.1년 안이었습니다.</p>
</section>`

const page6 = () => `<section class="page">
  <div class="kicker">걱정해서 갈아탔다면</div>
  <h2>20% 내린 날 S&P 500으로 옮긴 결과</h2>
  <p class="sub">나스닥100이 2년 최고치보다 20% 내린 첫날 팔고 S&P 500을 샀다고 놓았습니다. 막대는 3년 뒤 갈아탄 쪽이 그대로 둔 쪽보다 얼마나 많았나입니다.</p>
  <div class="cols">
    <div>${switchBars()}<p class="foot">* 1999년 전은 지수(배당 제외)라 S&P 500 쪽이 3년에 몇 %p 불리하게 나옵니다.</p></div>
    <div>
      <table class="t dense"><thead><tr><th>신호</th><th class="n">1년 뒤</th><th class="n">3년 뒤</th><th class="n">지금까지</th></tr></thead><tbody>
        ${SWITCH.map((s) => `<tr><td>${ymK(s.d)}${s.tr ? '' : ' *'}</td><td class="n">${s.y1 == null ? '아직' : pct(s.y1, 0)}</td><td class="n">${s.y3 == null ? '아직' : pct(s.y3, 0)}</td><td class="n">${s.toNow == null ? '안 봄' : pct(s.toNow, 0)}</td></tr>`).join('')}
      </tbody></table>
    </div>
  </div>
  <ul class="take">
    <li><b>3년 뒤 나았던 것은 ${SW3.length}번 중 ${SW3.filter((s) => s.y3 > 0).length}번</b>(1987년, 2000년)입니다. 1년 뒤로 봐도 ${SW1.length}번 중 ${SW1.filter((s) => s.y1 > 0).length}번입니다.</li>
    <li><b>지금까지로 보면 배당 포함 ${SW_TR.length}번이 모두 손해</b>입니다. 2000년 4월에 갈아탄 경우도 5년 뒤에는 ${p0(SWITCH.find((s) => s.d.startsWith('2000')).y5)} 더 많았지만, 지금까지 두면 ${pct(SWITCH.find((s) => s.d.startsWith('2000')).toNow, 0)}입니다.</li>
    <li><b>장기 수익을 해치는 걱정은 "내린 뒤에 바꾸는 것"</b>입니다. 나눌지는 가격이 아니라 아래에서 보는 신호로 정하는 편이 낫습니다.</li>
  </ul>
  <h3>그때와 지금: 고점 전에 얼마나 더 올랐나 <span class="hint">나스닥100 배수 ÷ S&P 500 배수</span></h3>
  <div class="cols">
    <div>${runupBars()}${legend([[C.spx, '2000년 3월 고점', 'sw'], [C.ndx, '2026년 10월 고점', 'sw']])}</div>
    <div><div class="cap">이번 하락에서 내린 폭 <span class="hint">2026년 최고가 대비, ${ymdK(END)}</span></div>${fallBars()}</div>
  </div>
  <p class="foot">2000년에는 고점 전 1년에만 나스닥100이 S&P 500보다 ${xx(RUN00[3].gap, 1)} 더 올랐고, 이번에는 ${xx(RUN26[3].gap, 2)}였습니다. 이번 하락은 반도체(${pct(FALL26[0].dd, 0)})와 엔비디아(${pct(FALL26[1].dd, 0)})에 몰려 있습니다.</p>
</section>`

const page7 = () => `<section class="page">
  <div class="kicker">그때와 지금</div>
  <h2>닮은 점과 다른 점</h2>
  <table class="t"><thead><tr><th style="width:24%">항목</th><th style="width:26%">2000년 고점 무렵</th><th style="width:26%">2026년</th><th>출처</th></tr></thead><tbody>
    <tr><td>고점 전 10년 격차</td><td>나스닥100이 S&P 500보다 ${xx(RUN00[0].gap, 1)} 더 오름</td><td>${xx(RUN26[0].gap, 1)}</td><td>직접 계산</td></tr>
    <tr><td>주가수익비율</td><td>나스닥 종합 지난 12개월 이익 기준 100배 넘음</td><td>나스닥100 예상 이익 기준 18~23배 (집계처마다 다름)</td><td>${SRC.pe00}, ${SRC.hul}, ${SRC.pe26a}, ${SRC.pe26b}, ${SRC.pe26c}</td></tr>
    <tr><td>기술 기업 이익률</td><td>약 13% (1999년)</td><td>26% 넘음</td><td>${SRC.mg}</td></tr>
    <tr><td>배당 주는 회사</td><td>나스닥100의 10곳 중 1곳 (1999년)</td><td>10곳 중 7곳</td><td>${SRC.pacer}</td></tr>
    <tr><td>S&P 500 상위 10개 비중</td><td>약 23~27%</td><td>약 37~41%</td><td>${SRC.rbc}, ${SRC.ecm}</td></tr>
    <tr><td>대규모 설비 투자</td><td>통신망 투자, 국내총생산의 약 1.2%. 깔린 광섬유 대부분이 몇 년 동안 쓰이지 않음</td><td>AI 투자, 국내총생산의 0.8~1.8% (범위에 따라)이고 늘어나는 중. 대형사 잉여현금흐름이 처음 마이너스</td><td>${SRC.apollo}, ${SRC.gs}, ${SRC.sevgc}, ${SRC.tftc}</td></tr>
    <tr><td>금리</td><td>3개월 국채 ${MAC00.tb.toFixed(2)}%, 10년 국채 ${MAC00.gs.toFixed(2)}%, 물가 ${pct(MAC00.cpi)} (${ymK(MAC00.m)})</td><td>3개월 국채 ${MAC26.tb.toFixed(2)}%, 10년 국채 ${MAC26.gs.toFixed(2)}%, 물가 ${pct(MAC26.cpi)} (${ymK(MAC26.m)})</td><td>FRED</td></tr>
    <tr><td>연준</td><td>금리를 올리는 중</td><td>금리를 올리는 중, 12월 인상이 거의 확실시</td><td>${SRC.fed}</td></tr>
    <tr><td>VOO와 QQQ가 겹치는 비중</td><td>(비교 자료 없음)</td><td>VOO의 약 54%가 QQQ와 같은 종목</td><td>${SRC.etfrc}</td></tr>
  </tbody></table>
  <p class="foot">외부 수치는 2차 자료라 출처마다 조금씩 다릅니다. 흐름을 보는 용도로만 쓰십시오.</p>
  <div class="cols" style="margin-top:8pt">
    <div class="card"><b>다른 점 (지금이 나은 쪽)</b><ul>
      <li>S&P 500보다 앞서 오른 폭이 2000년의 3분의 1 수준</li>
      <li>주가수익비율이 수분의 1. 이익이 실제로 늘었고 배당과 현금흐름이 있음</li>
      <li>약세가 반도체와 일부 대형주에 몰려 있음. 동일가중 나스닥100은 ${pct(FALL26[3].dd, 0)}</li>
    </ul></div>
    <div class="card warn"><b>닮은 점 (조심할 쪽)</b><ul>
      <li>한 가지 기술에 몰린 대규모 설비 투자. 투자가 줄면 이익이 같이 줄 수 있음</li>
      <li>소수 대형주 쏠림. 지금은 S&P 500도 쏠려 있어 VOO로 바꿔도 피하기 어려움</li>
      <li>연준이 금리를 올리는 중이라 바닥을 받쳐 줄 정책이 없음</li>
    </ul></div>
  </div>
</section>`

const page8 = () => `<section class="page">
  <div class="kicker">지금 규칙 안에서</div>
  <h2>주식 몫을 나누면 무엇이 달라지나</h2>
  <p class="sub">기준 비중에서 시작해 지금 규칙(현금 20%와 40%, 금과 암호화폐 상한)을 그대로 적용했습니다. 주식 몫 안의 비율만 바꿨습니다. ${ymdK(RULE_END)}까지.</p>
  ${legend([[VCOL.q, 'QQQ만 (지금)', 'sw'], [VCOL.s3, 'QQQ 7 : SCHD 3', 'sw'], [VCOL.s5, 'QQQ 5 : SCHD 5', 'sw'], [VCOL.p3, 'QQQ 7 : S&P 500 3', 'sw']])}
  <div class="cols">
    <div><div class="cap">연수익률</div>${ruleBars('cagr')}</div>
    <div><div class="cap">최대 낙폭</div>${ruleBars('mdd')}</div>
  </div>
  <table class="t dense"><thead><tr><th>짧은 구간의 누적 수익</th>${VARIANTS.map(([l]) => `<th class="n">${l.replace(' (지금)', '')}</th>`).join('')}</tr></thead><tbody>
    ${PERIODS.filter((p) => ['y22', 'n26'].includes(p.id)).map((p) => `<tr><td>${p.label} (${p.sub})</td>${p.res.map((r) => `<td class="n">${pct(r.total)}</td>`).join('')}</tr>`).join('')}
  </tbody></table>
  <h3>2014년부터 자산 가치 <span class="hint">시작 = 1, 로그 눈금</span></h3>
  ${ruleValue()}
  <ul class="take">
    <li><b>SCHD를 30% 섞으면</b> 연 ${(gapOf(P14, 's3') * 100).toFixed(1)}~${(gapOf(P11, 's3') * 100).toFixed(1)}%p를 덜 벌고, 최대 낙폭은 ${pct(P14.res[1].mdd - P14.res[0].mdd, 0).replace('%', '%p')} 얕았습니다.</li>
    <li><b>S&P 500을 섞는 것은 효과가 약했습니다.</b> 2014년부터는 낙폭이 ${pct(P14.res[3].mdd)}로 QQQ만(${pct(P14.res[0].mdd)})과 거의 같았습니다. S&P 500의 절반이 QQQ와 같은 종목이라서입니다.</li>
    <li><b>최근 5년에 QQQ만 둔 쪽이 크게 앞선 이유</b>: 2022년 10월에 현금이 40%가 되어 바닥 근처에서 샀습니다. 나눈 쪽은 덜 내려서 이 규칙이 걸리지 않았습니다. 변동이 큰 자산일수록 이 규칙이 더 많이 일합니다.</li>
  </ul>
</section>`

const page9 = () => `<section class="page">
  <div class="kicker">걱정의 비용과 판단</div>
  <h2>나누는 것은 보험입니다. 보험료와 보상을 비교하면</h2>
  <div class="cols">
    <div><div class="cap">해마다 덜 버는 폭이 쌓이면 <span class="hint">기대 연수익률 ${p0(BASE_R)} 기준, 덜 쌓이는 자산</span></div>${costChart()}</div>
    <div><div class="cap">국면별 차이가 10년 이어지면 <span class="hint">QQQ만 둔 쪽이 더 많은 자산. 주식 70, 현금 30, 지금 규칙, S&P 500 30% 섞은 쪽과 비교</span></div>
      ${hbars([R90, R10, R20, R85, DOTCOM].map((g) => ({ label: g.label, v: tenYear(g), text: pct(tenYear(g), 0), color: g.diff >= 0 ? C.ndx : C.spx })), { W: 330, L: 130, R: 44, rh: 22, min: -0.25, max: 0.6 })}
    </div>
  </div>
  <p class="foot">보험료: 연 ${(gapOf(P14, 's3') * 100).toFixed(1)}%p면 20년 뒤 자산이 ${p0(-compound(gapOf(P14, 's3'), 20))}, 30년 뒤 ${p0(-compound(gapOf(P14, 's3'), 30))} 적습니다. 보상: 닷컴 붕괴 같은 10년이 오면 나눈 쪽이 ${p0(-tenYear(DOTCOM))} 더 남습니다.</p>
  <h3>QQQ만 유지하는 쪽이 맞는 경우와 나누는 쪽이 맞는 경우</h3>
  <div class="cols">
    <div class="card"><b>QQQ만 유지</b><ul>
      <li>이 돈을 10년 넘게 쓸 일이 없다</li>
      <li>QQQ가 35% 내려도 팔지 않고 현금 40% 규칙대로 살 수 있다</li>
      <li>기술주 쏠림을 금 10%, 암호화폐 10%, 현금 30%가 이미 덜어 준다고 본다</li>
    </ul></div>
    <div class="card warn"><b>QQQ 7 : SCHD 3로 나눔</b><ul>
      <li>QQQ만으로는 다음 큰 하락에서 버티지 못할 것 같다</li>
      <li>AI 설비 투자가 줄 때 이익이 같이 꺾일 위험을 크게 본다</li>
      <li>연 1%p 안팎을 마음 편한 값으로 낼 수 있다</li>
    </ul></div>
  </div>
  <h3>가격 말고 이 신호가 오면 다시 판단 <span class="hint">제가 제안하는 기준입니다</span></h3>
  <table class="t dense"><thead><tr><th style="width:38%">신호</th><th style="width:28%">지금</th><th>2000년 고점 무렵</th></tr></thead><tbody>
    <tr><td>고점 전 10년 격차 (나스닥100 ÷ S&P 500)가 3배를 넘음</td><td>${xx(RUN26[0].gap, 1)}</td><td>${xx(RUN00[0].gap, 1)}</td></tr>
    <tr><td>고점 전 1년 격차가 1.5배를 넘음</td><td>${xx(RUN26[3].gap, 2)}</td><td>${xx(RUN00[3].gap, 2)}</td></tr>
    <tr><td>직전 5년 초과 상승이 연 15%p를 넘음</td><td>연 ${pp(REL_NOW.prior, 0)}</td><td>연 ${pp(LAGS.find((l) => l.start === '2000-02').prior, 0)}</td></tr>
    <tr><td>나스닥100 예상 주가수익비율이 35배를 넘음</td><td>18~23배</td><td>(나스닥 종합 지난 이익 기준 100배 넘음)</td></tr>
    <tr><td>대형 기술 기업들이 설비 투자를 줄이고 이익이 두 분기 연속 줄어듦</td><td>투자 계획을 줄인 곳 없음</td><td>(통신 투자 축소 뒤 이익 급감)</td></tr>
  </tbody></table>
  <div class="verdict"><b>제 판단</b><p>지금 신호는 모두 2000년보다 2010~2020년대 쪽에 가깝습니다. QQQ 단일 포지션을 유지해도 과거 기준으로 무리가 없습니다. 걱정이 장기 수익을 해치는 길은 나누는 결정보다 하락 중에 갈아타는 결정이었습니다. 나누고 싶다면 팔아서 바꾸기보다 앞으로 들어오는 돈을 SCHD로 채우는 방식이 낫고, 위 신호 중 두 가지 이상이 켜지면 그때 다시 보시기를 권합니다.</p></div>
</section>`

const page10 = () => `<section class="page">
  <div class="kicker">부록</div>
  <h2>계산 방법과 출처</h2>
  <ul class="take">
    <li><b>시세</b>: 야후 일봉(사이트 프록시로 받은 스냅숏, ${ymdK(END)}까지). 나스닥 종합(^IXIC, 1971년~), 나스닥100(^NDX, 1985년~), S&P 500(^GSPC)은 배당을 뺀 지수, QQQ(1999년 3월~), SPY, SCHD는 배당을 다시 넣은 수정주가입니다.</li>
    <li><b>상대 강도</b>: 월말 값의 비율. 직전 최고치보다 15% 넘게 내려간 뒤 다시 그 최고치를 넘을 때까지를 뒤처진 기간으로 봤습니다.</li>
    <li><b>5년, 10년 비교</b>: 시작 달마다 정확히 5년, 10년 뒤 월말까지의 연수익률 차이입니다.</li>
    <li><b>갈아타기</b>: 나스닥100이 2년 최고치보다 20% 내린 첫날. 다시 −10% 위로 회복해야 다음 신호로 보고, 1년 안에 다시 걸린 신호는 같은 하락으로 묶었습니다.</li>
    <li><b>지금 규칙 계산</b>: 현금 비중 보고서와 같은 계산(scripts/reserve/lib.mjs)을 씁니다. 판단은 그날 종가, 체결은 다음 거래일 종가. 주식 몫 안의 비율은 매일 맞춘 근사값이고, 수수료와 세금은 넣지 않았습니다. SCHD 배당에서 떼는 15%도 빠져 있어 SCHD 쪽이 연 0.1%p 안팎 유리하게 나옵니다.</li>
    <li><b>국면별 계산</b>: 주식 70, 현금 30에 현금 20%와 40% 규칙. 1999년 3월 전은 지수, 현금 금리는 3개월 국채(1999년 전은 월평균 TB3MS, 뒤는 ^IRX).</li>
    <li><b>걱정의 비용</b>: 기대 연수익률 ${p0(BASE_R)}에서 연 0.5%p, ${(gapOf(P14, 's3') * 100).toFixed(1)}%p, 2%p를 덜 벌 때 쌓이는 차이입니다.</li>
  </ul>
  <h3>외부 출처</h3>
  <ul class="src">
    ${Object.values(SRC).map((a) => `<li>${a.replace('<a href="', '').replace(/">(.*)<\/a>/, ' ($1)')}</li>`).join('')}
  </ul>
  <p class="foot">이 자료는 과거 자료로 만든 판단 참고용입니다. 과거의 순서가 그대로 되풀이된다는 보장은 없습니다.</p>
</section>`

const css = `
@page { size: A4; margin: 13mm 13mm 13mm 13mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: 'IBM Plex Sans KR', sans-serif; color: ${C.ink}; font-size: 10pt; line-height: 1.55; word-break: keep-all; }
.page { break-after: page; }
.page:last-child { break-after: auto; }
h1 { font-size: 24pt; line-height: 1.25; margin: 2pt 0 6pt; letter-spacing: -0.01em; }
h2 { font-size: 15pt; margin: 2pt 0 4pt; }
h3 { font-size: 10.5pt; margin: 10pt 0 3pt; }
.hint { font-weight: 400; color: ${C.ink3}; font-size: 8.3pt; margin-left: 6pt; }
.kicker { font-size: 8.5pt; color: #2962ff; font-weight: 700; letter-spacing: 0.04em; }
.sub { color: ${C.ink2}; margin: 0 0 6pt; font-size: 9.3pt; }
.lead { font-size: 11pt; margin: 0 0 10pt; color: ${C.ink2}; }
svg { width: 100%; height: auto; display: block; }
svg text { font-family: 'IBM Plex Sans KR', sans-serif; }
.tick { font-size: 8px; fill: ${C.ink3}; font-family: 'IBM Plex Mono', 'IBM Plex Sans KR', monospace; }
.lbl { font-size: 9px; fill: ${C.ink}; font-weight: 500; }
.lbl2 { font-size: 8.6px; fill: ${C.ink2}; }
.legend { display: flex; flex-wrap: wrap; gap: 3pt 14pt; font-size: 8.5pt; color: ${C.ink2}; margin: 2pt 0 2pt; }
.lg { display: inline-flex; align-items: center; gap: 5pt; }
.ln { width: 16pt; height: 0; border-top: 2px solid var(--c); }
.sw { width: 10pt; height: 9pt; border-radius: 2px; background: var(--c); }
.tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8pt; margin: 6pt 0 4pt; }
.tile { border: 1px solid #e0e3eb; border-radius: 10px; padding: 8pt 9pt; box-shadow: 0 1px 2px rgba(0,0,0,0.04); }
.tv { font-size: 17pt; font-weight: 700; line-height: 1.25; font-family: 'IBM Plex Mono', 'IBM Plex Sans KR', monospace; color: #2962ff; }
.tl { font-size: 8.5pt; color: ${C.ink}; margin-top: 2pt; line-height: 1.4; }
.tb { font-size: 8pt; color: ${C.ink3}; margin-top: 2pt; line-height: 1.35; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 14pt; }
.cap { font-size: 8.6pt; color: ${C.ink2}; font-weight: 600; margin-bottom: 3pt; }
.cards3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8pt; }
.card { border: 1px solid #e0e3eb; border-radius: 10px; padding: 8pt 10pt; font-size: 9pt; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,0.04); break-inside: avoid; }
.card.warn { background: #fff8f4; border-color: #f3d6c8; }
.card b { display: block; font-size: 10pt; margin-bottom: 3pt; }
.card p { margin: 0; color: ${C.ink2}; line-height: 1.5; }
.card ul { margin: 0; padding-left: 13pt; color: ${C.ink2}; line-height: 1.5; }
.take { margin: 6pt 0 0; padding-left: 14pt; font-size: 9.2pt; }
.take li { margin-bottom: 3pt; }
.src { margin: 4pt 0; padding-left: 14pt; font-size: 8pt; color: ${C.ink2}; word-break: break-all; }
table.t { width: 100%; border-collapse: collapse; font-size: 8.8pt; margin: 5pt 0; }
table.t th { text-align: left; font-weight: 600; color: ${C.ink2}; border-bottom: 1px solid #c9ccd4; padding: 3pt 6pt; vertical-align: bottom; }
table.t td { border-bottom: 1px solid #eceef2; padding: 3.5pt 6pt; vertical-align: top; }
table.t .n { text-align: right; font-family: 'IBM Plex Mono', 'IBM Plex Sans KR', monospace; white-space: nowrap; }
table.t th.n { font-family: inherit; }
table.t.dense td { padding: 2pt 6pt; font-size: 8.5pt; }
table.t tr.pick td { background: #fdf0ea; }
table.t tr.sep td { border-top: 1.5px solid #c9ccd4; }
table.t a { color: #2962ff; text-decoration: none; }
.foot { font-size: 8.3pt; color: ${C.ink3}; margin: 3pt 0 0; }
.verdict { margin-top: 10pt; border-radius: 10px; padding: 10pt 12pt; background: #f4f7ff; border: 1px solid #cdd9ff; }
.verdict b { display: block; font-size: 10.5pt; margin-bottom: 3pt; color: #2962ff; }
.verdict p { margin: 0; font-size: 9.4pt; line-height: 1.6; }
`

const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>QQQ 하나로 갈 것인가</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+KR:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${css}</style></head><body>
${page1()}
${page2()}
${page3()}
${page4()}
${page5()}
${page6()}
${page7()}
${page8()}
${page9()}
${page10()}
</body></html>`

fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(path.join(OUT, 'qqq-single.html'), html)
const { chromium } = createRequire(import.meta.url)('playwright')
const browser = await chromium.launch()
const page = await browser.newPage()
await page.goto(`file://${path.join(OUT, 'qqq-single.html')}`, { waitUntil: 'networkidle' })
await page.evaluate(() => document.fonts.ready)
const fontOk = await page.evaluate(() => document.fonts.check('12px "IBM Plex Sans KR"', '한글'))
await page.pdf({ path: path.join(OUT, 'qqq-single.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true })
await browser.close()
console.log(`PDF 저장: ${path.join(OUT, 'qqq-single.pdf')} (한글 글꼴 ${fontOk ? '적용' : '미적용'})`)
