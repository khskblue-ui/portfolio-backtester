// 현금 비중 규칙 시뮬레이터 (보고서 여러 개가 같은 계산을 쓰도록 분리)
// createSim({ QQQ, IRX })에 QQQ 수정주가(Map: 날짜 → 값)와 3개월 국채 금리(^IRX, %)를 넘기면 sim, simFixed, summarize를 돌려준다.

// ── 규칙 (문서와 계산이 같은 값을 쓴다) ──────────────────────────────────────
export const RULE = {
  startCash: 0.4, // 지금의 현금 비중
  firstDd: -0.2, // 1번: QQQ가 최고가에서 이만큼 내리면
  target: 0.3, // 기준 현금 비중
  upper: 0.4, // 현금 상한: 이상이면 기준까지 써서 산다
  lower: 0.2, lowerTo: 0.3, // 현금 하한: 이하면 팔아서 lowerTo(기준)까지 채운다
  sellFirstAt: 0.15, // 3번으로 팔 때 금이나 암호화폐가 이 비중 이상이면 그 자산부터 판다
  fillTo: 0.1, // 살 때(2번)와 팔 때(3번) 금과 암호화폐를 채우는 비중
  trimAt: 0.2, trimTo: 0.1, // 금, 암호화폐 상한과 줄인 뒤 비중
  minTrade: 0.005, // 전체의 이 비중보다 작은 매매는 하지 않는다
  taxRate: 0.22, // 세금 반영 계산에 쓰는 매도 차익 세율
}

export function createSim({ QQQ, IRX }) {
  /**
   * opt: { partial(true면 전부 되돌리지 않고 필요한 만큼만 사고파는 이전 규칙), rule(false면 금, 암호화폐 상한만 적용), lower(현금 하한), lowerTo(하한에서 채우는 선), upper(현금 상한), fill(살 때 금과 암호화폐 먼저),
   *        trim(금, 암호화폐 상한), sellOthersFirst(3번에서 비중 큰 금, 암호화폐부터 팔기), fillOnSell(3번에서 금, 암호화폐도 채우기),
   *        contrib(새로 들어오는 돈: 연간, 전체 자산 대비), tax(매도 차익 세율) }
   * 그날 종가로 판단하고, 다음 거래일 종가에 조건을 다시 보지 않고 체결한다. 크기는 체결하는 날 종가의 비중으로 맞춘다.
   * 같은 날 여러 규칙이 걸리면 6번, 3번(또는 1, 2번) 순서로 보고, 뒤 규칙은 앞 규칙을 반영한 현금으로 계산한다.
   * 3번(현금 하한)은 첫날부터, 2번(현금 상한)은 1번 조건이 한 번 된 뒤부터 본다. 낙폭의 기준 최고가는 계산 시작일 뒤의 최고 종가.
   * 수익률은 새로 들어오는 돈의 영향을 뺀 시간가중 수익률(V).
   */
  function sim(dates, assets, base, opt = {}) {
    const o = { rule: true, lower: true, lowerTo: RULE.lowerTo, upper: RULE.upper, fill: true, trim: true, sellOthersFirst: true, fillOnSell: true, partial: false, contrib: 0, tax: 0, ...opt }
    const px = (a, d) => a.px.get(d)
    const hold = {}, cost = {}
    for (const a of assets) { hold[a.key] = (100 * base[a.key]) / px(a, dates[0]); cost[a.key] = 100 * base[a.key] }
    let cash = 100 * base.cash, taxPaid = 0
    const taxLog = [] // [날짜, 세금, 그날 전체 평가액, 판 자산]
    const total = (d) => cash + assets.reduce((s, a) => s + hold[a.key] * px(a, d), 0)
    const byKey = Object.fromEntries(assets.map((a) => [a.key, a]))
    const sell = (key, amt, d) => { // 평균 단가 기준 차익에 과세(공제와 손익 합산 없음)
      const a = byKey[key], val = hold[key] * px(a, d), x = Math.min(amt, val * 0.9999), frac = x / val, tax = Math.max(0, x - cost[key] * frac) * o.tax
      hold[key] -= x / px(a, d); cost[key] *= 1 - frac; cash += x - tax; taxPaid += tax
      if (tax > 0) taxLog.push([d, tax, total(d) + tax, key])
    }
    const buyA = (key, amt, d) => { const x = Math.min(amt, cash); if (x > 0) { hold[key] += x / px(byKey[key], d); cost[key] += x; cash -= x } }
    const others = assets.filter((a) => a.key !== 'qqq')
    const weights = (d, T) => ({ ...Object.fromEntries(assets.map((a) => [a.key, (hold[a.key] * px(a, d)) / T])), cash: cash / T })
    let peakQ = QQQ.get(dates[0]), irx = 0, stepped = !!o.startStepped, stepDay = null, nav = 100, lastPost = 100, pending = { trims: [], act: null }
    const series = [{ d: dates[0], V: 100, qdd: 0, w: { ...Object.fromEntries(assets.map((a) => [a.key, base[a.key]])), cash: base.cash } }]
    const events = [], rets = [], rfs = []
    for (let i = 1; i < dates.length; i++) {
      const d = dates[i], prev = dates[i - 1], newMonth = d.slice(0, 7) !== prev.slice(0, 7)
      if (IRX.has(prev)) irx = IRX.get(prev)
      const rf = (irx / 100) * ((Date.parse(d) - Date.parse(prev)) / 864e5 / 365)
      cash *= 1 + rf
      // 전날 판단한 것을 오늘 종가로 체결한다. 조건을 다시 보지 않고, 크기는 오늘 종가의 비중으로 맞춘다. 순서는 6번, 3번, 1번과 2번.
      for (const key of pending.trims) {
        const T = total(d), cur = hold[key] * px(byKey[key], d), amt = cur - RULE.trimTo * T
        if (amt > 0) { const cashFrom = cash / T; sell(key, amt, d); events.push({ d, type: 'trim', key, from: cur / T, pct: amt / T, cashFrom, cashTo: cash / total(d) }) }
      }
      if (pending.act && !o.partial) {
        // 전부 기준 비중으로 되돌린다. 1번과 현금 상한은 현금이 기준보다 많을 때만, 현금 하한은 언제나.
        const T = total(d), from = cash / T
        if (pending.act === 'sell' || cash > (RULE.target + RULE.minTrade) * T) {
          const tgt = (k) => (k === 'qqq' ? 1 - RULE.target - others.length * RULE.fillTo : RULE.fillTo) * T, val = (k) => hold[k] * px(byKey[k], d)
          const sells = {}, parts = {}
          for (const a of assets) { const x = val(a.key) - tgt(a.key); if (x > 0) { sells[a.key] = x; sell(a.key, x, d) } }
          const want = assets.map((a) => Math.max(0, tgt(a.key) - val(a.key))), sum = want.reduce((x, y) => x + y, 0), k = sum > 0 ? Math.min(1, Math.max(0, cash - RULE.target * total(d)) / sum) : 0
          assets.forEach((a, n) => { if (want[n] * k > 0) { parts[a.key] = want[n] * k; buyA(a.key, want[n] * k, d) } })
          const to = cash / total(d), up = to > from, share = (obj) => Object.fromEntries(Object.entries(obj).map(([key, v]) => [key, v / T]))
          events.push({ d, type: up ? 'sell' : 'buy', first: pending.act === 'first', pct: Object.values(up ? sells : parts).reduce((x, y) => x + y, 0) / T, from, to, qdd: QQQ.get(d) / peakQ - 1, parts: share(parts), sells: share(sells), fills: share(up ? parts : {}) })
        }
      } else {
        if (pending.act === 'sell') {
          const T = total(d), from = cash / T, sells = {}, fills = {}
          const val = (k) => hold[k] * px(byKey[k], d)
          if (o.sellOthersFirst) for (const a of others) if (val(a.key) / T >= RULE.sellFirstAt) { const amt = val(a.key) - RULE.fillTo * T; sells[a.key] = amt; sell(a.key, amt, d) }
          if (o.fillOnSell) for (const a of others) { const need = RULE.fillTo * T - val(a.key); if (need > RULE.minTrade * T) fills[a.key] = need }
          const qSell = Math.max(0, o.lowerTo * T - cash) + Object.values(fills).reduce((x, y) => x + y, 0)
          if (qSell > RULE.minTrade * T && val('qqq') > qSell) { sells.qqq = qSell; sell('qqq', qSell, d); for (const [k, amt] of Object.entries(fills)) buyA(k, amt, d) }
          else for (const k of Object.keys(fills)) delete fills[k]
          const sold = Object.values(sells).reduce((x, y) => x + y, 0)
          if (sold > 0) events.push({ d, type: 'sell', pct: sold / T, from, to: cash / total(d), sells: Object.fromEntries(Object.entries(sells).map(([k, v]) => [k, v / T])), fills: Object.fromEntries(Object.entries(fills).map(([k, v]) => [k, v / T])) })
        } else if (pending.act) {
          const T = total(d), from = cash / T, buy = cash - RULE.target * T
          if (buy > RULE.minTrade * T) {
            const need = others.map((a) => (o.fill ? Math.max(0, RULE.fillTo * T - hold[a.key] * px(a, d)) : 0)), sum = need.reduce((x, y) => x + y, 0), k = sum > buy ? buy / sum : 1
            const parts = { qqq: buy - Math.min(sum, buy) }
            others.forEach((a, j) => { parts[a.key] = need[j] * k })
            for (const [key, amt] of Object.entries(parts)) buyA(key, amt, d)
            events.push({ d, type: 'buy', first: pending.act === 'first', pct: buy / T, from, to: cash / total(d), qdd: QQQ.get(d) / peakQ - 1, parts: Object.fromEntries(Object.entries(parts).map(([key, v]) => [key, v / T])) })
          }
        }
      }
      pending = { trims: [], act: null }
      const pre = total(d)
      nav *= pre / lastPost // 새 돈이 들어오기 전 값으로 하루 수익을 잰다
      rets.push(pre / lastPost - 1); rfs.push(rf)
      if (o.contrib && newMonth) {
        const T = total(d), amt = (o.contrib / 12) * T, tgtCash = stepped ? RULE.target : base.cash
        cash += amt
        if (cash - amt >= tgtCash * T) { // 현금이 기준 이상이면 기준보다 가장 모자란 자산을 산다
          const gap = (a) => (a.key === 'qqq' ? 1 - tgtCash - others.length * RULE.fillTo : RULE.fillTo) - (hold[a.key] * px(a, d)) / T
          buyA(assets.reduce((m, a) => (gap(a) > gap(m) ? a : m)).key, amt, d)
        }
      }
      // 오늘 종가로 판단한다. 뒤 규칙은 앞 규칙(6번)을 반영한 현금으로 본다
      const T = total(d), q = QQQ.get(d)
      lastPost = T
      if (q > peakQ) peakQ = q
      const qdd = q / peakQ - 1
      let pc = cash
      if (o.trim) for (const a of others) { const v = hold[a.key] * px(a, d); if (v / T >= RULE.trimAt) { pending.trims.push(a.key); pc += v - RULE.trimTo * T } }
      if (o.rule) {
        if (!stepped && qdd <= RULE.firstDd) { stepped = true; stepDay = d; pending.act = 'first' } // 살 것이 없어도 1번을 쓴 것으로 친다
        else if (stepped && pc / T >= o.upper) pending.act = 'upper'
        else if (o.lower && pc / T <= RULE.lower) pending.act = 'sell'
      }
      series.push({ d, V: nav, qdd, w: weights(d, T) })
    }
    return summarize(dates, series, events, rets, rfs, { stepDay, taxPaid, taxLog })
  }

  /** 견줄 기준: 기준 비중을 매달 첫 거래일에 되돌린다(세금 없음) */
  function simFixed(dates, assets, w) {
    const px = (a, d) => a.px.get(d)
    const hold = Object.fromEntries(assets.map((a) => [a.key, (100 * w[a.key]) / px(a, dates[0])]))
    let cash = 100 * w.cash, irx = 0, last = 100
    const total = (d) => cash + assets.reduce((s, a) => s + hold[a.key] * px(a, d), 0)
    const series = [{ d: dates[0], V: 100, qdd: 0, w: { ...w } }], rets = [], rfs = []
    for (let i = 1; i < dates.length; i++) {
      const d = dates[i], prev = dates[i - 1]
      if (IRX.has(prev)) irx = IRX.get(prev)
      const rf = (irx / 100) * ((Date.parse(d) - Date.parse(prev)) / 864e5 / 365)
      cash *= 1 + rf
      const T = total(d)
      rets.push(T / last - 1); rfs.push(rf); last = T
      series.push({ d, V: T, qdd: 0, w: { ...Object.fromEntries(assets.map((a) => [a.key, (hold[a.key] * px(a, d)) / T])), cash: cash / T } })
      if (d.slice(0, 7) !== prev.slice(0, 7)) { for (const a of assets) hold[a.key] = (T * w[a.key]) / px(a, d); cash = T * w.cash }
    }
    return summarize(dates, series, [], rets, rfs, { stepDay: null, taxPaid: 0 })
  }

  function summarize(dates, series, events, rets, rfs, extra) {
    const yrs = (Date.parse(dates.at(-1)) - Date.parse(dates[0])) / 864e5 / 365.25
    const last = series.at(-1)
    let mdd = 0, mddDay = dates[0], pk = 100, pkDay = dates[0], mddPeak = dates[0]
    for (const s of series) { if (s.V > pk) { pk = s.V; pkDay = s.d } if (s.V / pk - 1 < mdd) { mdd = s.V / pk - 1; mddDay = s.d; mddPeak = pkDay } }
    const rec = series.find((s) => s.d > mddDay && s.V >= series.find((x) => x.d === mddPeak).V)?.d ?? null
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
    const m = mean(rets), vol = Math.sqrt(mean(rets.map((r) => (r - m) ** 2)) * 252), sharpe = ((m - mean(rfs)) * 252) / vol
    const buys = events.filter((e) => e.type === 'buy'), sells = events.filter((e) => e.type === 'sell')
    const firstDay = buys[0]?.d ?? null, after = firstDay ? series.filter((s) => s.d > firstDay) : []
    const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }
    return { series, events, buys, sells, trims: events.filter((e) => e.type === 'trim'), cagr: (last.V / 100) ** (1 / yrs) - 1, mdd, mddDay, rec, vol, sharpe, final: last, firstBuy: firstDay, yrs, ...extra,
      avgCash: mean(series.map((s) => s.w.cash)), minCash: Math.min(...series.map((s) => s.w.cash)), maxCash: Math.max(...series.map((s) => s.w.cash)), minCashAfter: after.length ? Math.min(...after.map((s) => s.w.cash)) : null,
      medW: (k) => med(series.map((s) => s.w[k] ?? 0)) }
  }

  return { sim, simFixed, summarize }
}
