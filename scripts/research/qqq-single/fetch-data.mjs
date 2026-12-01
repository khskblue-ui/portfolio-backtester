// QQQ 단일 포지션 보고서의 시세 스냅숏을 받는다 (사이트의 /yf 프록시, 야후 v8 일봉)
// 사용: node scripts/research/qqq-single/fetch-data.mjs [끝 날짜 YYYY-MM-DD]
// 결과: data-src/qqq-single/<이름>.csv (date,value). ETF와 종목은 배당 재투자 수정주가, 지수는 종가(배당 제외).
// 끝 날짜를 주면 그날까지만 저장한다(장이 끝나지 않은 날을 빼기 위해).
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const OUT = path.join(ROOT, 'data-src/qqq-single')
const END = process.argv[2] ?? '9999-12-31'
// [저장 이름, 야후 기호, 수정주가 여부, 시작일]
const LIST = [
  ['QQQ', 'QQQ', true, '1999-03-10'],
  ['SPY', 'SPY', true, '1993-01-29'],
  ['SCHD', 'SCHD', true, '2011-10-20'],
  ['NVDA', 'NVDA', true, '2015-01-01'],
  ['QQQE', 'QQQE', true, '2012-03-22'],
  ['NDX', '%5ENDX', false, '1985-10-01'],
  ['GSPC', '%5EGSPC', false, '1971-01-01'],
  ['IXIC', '%5EIXIC', false, '1971-02-05'],
  ['SOX', '%5ESOX', false, '1994-05-04'],
]

const { chromium } = createRequire(path.join(ROOT, 'package.json'))('playwright')
const browser = await chromium.launch()
const page = await browser.newPage()
await page.goto('https://tujajungseok.com/', { waitUntil: 'domcontentloaded' })
fs.mkdirSync(OUT, { recursive: true })
for (const [name, sym, adj, from] of LIST) {
  const url = `/yf/v8/finance/chart/${sym}?period1=0&period2=1900000000&interval=1d&events=div%7Csplit`
  const j = (await page.evaluate((u) => fetch(u).then((r) => r.json()), url)).chart.result[0]
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: j.meta.exchangeTimezoneName, year: 'numeric', month: '2-digit', day: '2-digit' })
  const vals = adj ? j.indicators.adjclose[0].adjclose : j.indicators.quote[0].close
  const rows = j.timestamp.map((t, i) => [fmt.format(new Date(t * 1000)), vals[i]]).filter(([d, v]) => v != null && d >= from && d <= END)
  fs.writeFileSync(path.join(OUT, `${name}.csv`), `date,${adj ? 'adjclose' : 'close'}\n${rows.map(([d, v]) => `${d},${+v.toFixed(6)}`).join('\n')}\n`)
  console.log(name, rows.length, rows[0][0], rows.at(-1))
}
await browser.close()
