// ICC Correction Sweep Entry (GPSBOT-ICS): a private copy of E1–E6 on its own 1M / 5M feed,
// trading only inside the cycle's sweep window, in the cycle's direction, off a completed and
// not-yet-swept session level inside the NTZ.
const { buildSandbox, defaultCfg } = require("./harness");

const results = [];
const check = (n, ok, extra) => results.push([n + (extra ? "  (" + extra + ")" : ""), ok]);

const asiaOpen = Date.UTC(2025, 0, 16, 1, 0, 0);          // 20:00 EST — the Asia session opens

// Asia low 2000 (inside the NTZ) -> Asia closes -> sweep to 1999 -> FVG -> retest -> E1 BUY at 2004.
// `tf` is the entry timeframe in ms; the session part is padded to the same wall-clock length.
function series(tf) {
  const bars = [], flat = (ts, p) => ({ ts, o: p, h: p + 0.5, l: p - 0.5, c: p, v: 100 });
  const per = Math.round(4 * 3600e3 / tf);                   // candles in the 4h Asia session
  for (let i = 30; i > 0; i--) bars.push(flat(asiaOpen - i * tf, 2004));
  for (let i = 0; i < per; i++) {
    const ts = asiaOpen + i * tf;
    if (i === per - 8) bars.push({ ts, o: 2001, h: 2001.5, l: 2000.0, c: 2000.5, v: 100 });
    else bars.push({ ts, o: 2002, h: 2003, l: 2001, c: 2002.5, v: 100 });
  }
  const t0 = asiaOpen + per * tf;
  bars.push({ ts: t0 + 0 * tf, o: 2001, h: 2002.0, l: 1999.0, c: 2000.0, v: 100 });   // sweep of 2000
  bars.push({ ts: t0 + 1 * tf, o: 2000, h: 2003.0, l: 1999.5, c: 2002.0, v: 100 });
  bars.push({ ts: t0 + 2 * tf, o: 2002, h: 2006.0, l: 2001.8, c: 2005.5, v: 100 });
  bars.push({ ts: t0 + 3 * tf, o: 2005, h: 2006.5, l: 2003.5, c: 2006.0, v: 100 });   // FVG
  bars.push({ ts: t0 + 4 * tf, o: 2004, h: 2005.0, l: 2003.0, c: 2003.2, v: 100 });   // retest
  bars.push({ ts: t0 + 5 * tf, o: 2003, h: 2004.2, l: 2002.9, c: 2004.0, v: 100 });   // BUY
  bars.push(flat(t0 + 6 * tf, 2004));
  return { bars, t0 };
}

function cycle(over) {
  return Object.assign({ dir: "buy", phase: "CORRECTION", status: "ACTIVE", lockHigh: 2050, lockLow: 1990,
    lockHiTs: 1, lockLoTs: 2, indBarTs: 3, icsArmTs: asiaOpen, target: 2100, latest: {}, m: { icc: {}, gps: {} } }, over || {});
}
function sandbox(cfgOver) {
  const sb = buildSandbox();
  sb.cfg = defaultCfg(Object.assign({ icsOn: true, icsEntryTf: 300, icsMaxEntries: 2, icsSlMode: "pips", icsSlPips: 100,
    icsTp1Action: "be", icsTp1Pct: 50, icsMinRr: 0, iccStructTf: "4h" }, cfgOver || {}));
  sb.priceDecimals = 2;
  sb.isRunning = true;
  sb.managedOrders = {};
  sb.pendingManagement = [];
  sb.entriesDayKey = sb.nyParts(Date.now()).dayKey;
  sb.buildIcsEngines();
  return sb;
}
// Feeds the bars one by one, each as "the candle that just closed".
function run(sb, cyc, tf) {
  tf = tf || 300e3;
  const { bars } = series(tf);
  sb.iccCycle = cycle(cyc);
  let visible = 1;
  sb.icsStore = { get length() { return visible + 1; },
    GetCandle(i) { const k = visible - i; return k >= 0 && k < visible ? bars[k] : (i === 0 ? bars[visible] || bars[bars.length - 1] : null); } };
  for (; visible <= bars.length - 1; visible++) {
    const b = bars[visible - 1];
    sb.icsClock = () => b.ts + tf + 1000;
    sb.processIcsBars();
  }
  return sb;
}
const ics = (sb) => sb.__logLines.filter((l) => /\[ICC SWEEP\]/.test(l));

// ---------------------------------------------------------------- 1: the entry
{
  const sb = run(sandbox(), {});
  const o = sb.__orders[0];
  console.log("===== 1: SWEEP ENTRY =====");
  ics(sb).forEach((l) => console.log("  " + l));
  check("1: a session low inside the NTZ swept + engine conditions -> BUY sent", !!o && o.tradingAction === "BUY");
  check("1: tagged GPSBOT-ICS", o && o.comment === "GPSBOT-ICS");
  check("1: ONE entry for the move, even though more than one engine copy fired", sb.__orders.length === 1, sb.__orders.length);
  check("1: TP on the order = TP2 (2100: 96 points = 960 pips from 2004)", o && o.tp && o.tp.pips === 960, o && JSON.stringify(o.tp));
  check("1: fixed SL 100 pips", o && o.sl && o.sl.pips === 100);
  check("1: the log names the engine, the swept level and the levels",
    ics(sb).some((l) => /ENTRY — E1 BUY at 2004\.00 after ASIA session low 2000\.00 swept\. SL 1994\.00 \(fixed 100 pips\), TP1 2050\.00, TP2 2100\.00\. Entries 1\/2/.test(l)));
  check("1: the queued trade carries TP1 for the breakeven watch", sb.pendingManagement[0] && sb.pendingManagement[0].ics &&
    sb.pendingManagement[0].ics.tp1 === 2050 && sb.pendingManagement[0].ics.action === "be");
  check("1: the normal engines never logged anything (private copies are quiet)",
    !sb.__logLines.some((l) => /\[E1 Priority FVG\]|SESSION CLOSE/.test(l)));
}
{
  const sb = run(sandbox({ icsSlMode: "wick" }), {});
  check("1: SL type Sweep wick = the sweep's low (1999: 50 pips)", sb.__orders[0] && sb.__orders[0].sl.pips === 50,
    sb.__orders[0] && JSON.stringify(sb.__orders[0].sl));
}
{
  // Same cycle on 1M candles: the signal and the sweep wick are read on 1M.
  const sb = run(sandbox({ icsEntryTf: 60, icsSlMode: "wick" }), {}, 60e3);
  check("1: Entry TF 1M: same entry read from 1M candles", sb.__orders.length === 1 && sb.__orders[0].sl.pips === 50 &&
    sb.icsEntryTf() === 60);
}

// ---------------------------------------------------------------- 2: the gate
{
  const sb = run(sandbox(), { phase: "CONTINUATION" });
  check("2: window closed (continuation): no entry", sb.__orders.length === 0);
}
{
  const sb = run(sandbox(), { icsArmTs: null });
  check("2: never armed (path A correction only): no entry", sb.__orders.length === 0);
}
{
  const sb = run(sandbox(), { lockLow: 2000.5 });
  check("2: the swept session low (2000) is OUTSIDE the NTZ: no entry", sb.__orders.length === 0 &&
    ics(sb).some((l) => /SKIPPED — E1 BUY: the swept ASIA session low 2000\.00 is outside the NTZ/.test(l)));
}
{
  const { t0 } = series(300e3);
  const sb = run(sandbox(), { icsArmTs: t0 + 300e3 });
  check("2: the level was swept BEFORE the window opened: not a fresh level, no entry", sb.__orders.length === 0 &&
    ics(sb).some((l) => /swept before the window opened/.test(l)));
}
{
  const sb = run(sandbox(), { dir: "sell" });
  check("2: opposite-side engine signal: BLOCKED, no order", sb.__orders.length === 0 &&
    ics(sb).some((l) => /BLOCKED — E1 BUY signal ignored, cycle bias is SELL\./.test(l)));
  check("2: and counted for the panel", sb.icsState && sb.icsState.blocked >= 1);
}
{
  const sb = sandbox({ icsMaxEntries: 1 });
  sb.iccCycle = cycle({});
  sb.icsCycleState(sb.iccCycle).entries = 1;
  run(sb, {});
  check("2: max entries reached: no more entries this cycle", sb.__orders.length === 0 &&
    ics(sb).some((l) => /MAX ENTRIES \(1\) reached/.test(l)));
}
{
  const sb = run(sandbox({ icsMinRr: 5 }), {});
  check("2: min R:R ON and TP1 too close (46 vs 10 × 5): SKIPPED - below min R:R", sb.__orders.length === 0 &&
    ics(sb).some((l) => /SKIPPED — below min R:R/.test(l)));
}
{
  const sb = run(sandbox(), { target: null });
  check("2: no structure swing for TP2: SKIPPED - no TP2 target", sb.__orders.length === 0 &&
    ics(sb).some((l) => /SKIPPED — no TP2 target/.test(l)));
}
{
  // Bias lock is shared with everything on the instrument.
  const sb = sandbox();
  sb.Framework.Orders = { forEach(cb) { cb({ orderId: "9", instrumentId: "XAU/USD", orderType: "SELL" }); }, get: () => null };
  run(sb, {});
  check("2: a SELL open on the symbol (any source): the ICS BUY is not placed (bias lock)", sb.__orders.length === 0 &&
    sb.__logLines.some((l) => /BIAS LOCK: a SELL trade is open/.test(l)));
}
{
  // History never trades: the whole series read in one go at Start.
  const sb = sandbox();
  const { bars } = series(300e3);
  sb.iccCycle = cycle({});
  sb.icsStore = { length: bars.length + 1, GetCandle(i) { return i === 0 ? bars[bars.length - 1] : bars[bars.length - i] || null; } };
  sb.icsClock = () => bars[bars.length - 1].ts + 600e3;
  sb.processIcsBars();
  check("2: the first read is history: no order", sb.__orders.length === 0);
}

// ---------------------------------------------------------------- 3: TP1
function tp1Sandbox(over, orderOver) {
  const sb = sandbox(over);
  const order = Object.assign({ orderId: "77", instrumentId: "XAU/USD", orderType: "BUY", openPrice: 2004, closePrice: 2050.2,
    profit: 462, sl: 1994, volume: { lots: 0.1 } }, orderOver || {});
  sb.Framework.Orders = { forEach(cb) { cb(order); }, get: (id) => (id === "77" ? order : null) };
  sb.managedOrders = { "77": { entryPrice: 2004, dir: "buy", lots: order.volume.lots, tpPrice: 2100,
    ics: { tp1: 2050, action: (over && over.icsTp1Action) || "be", pct: 50, done: false } } };
  return sb;
}
{
  const sb = tp1Sandbox({ breakevenBufferDollars: 1 });
  sb.manageIcsTp1();
  const ch = sb.__orders.find((o) => o.tradingAction === "CHANGE");
  check("3: TP1 touched -> SL to breakeven + buffer ($1 = 0.1 at $10 per point)", !!ch && Math.abs(ch.sl - 2004.1) < 1e-9, ch && ch.sl);
  check("3: logged", sb.__logLines.some((l) => /TP1 hit — SL moved to breakeven \+ \$1 buffer \(2004\.10\)/.test(l)));
  sb.manageIcsTp1();
  check("3: only once", sb.__orders.filter((o) => o.tradingAction === "CHANGE").length === 1);
}
{
  const sb = tp1Sandbox({}, { closePrice: 2049 });
  sb.manageIcsTp1();
  check("3: below TP1: nothing moves", sb.__orders.length === 0 && sb.managedOrders["77"].ics.done === false);
}
{
  const sb = tp1Sandbox({ icsTp1Action: "partial" }, { volume: { lots: 0.01 } });
  sb.manageIcsTp1();
  check("3: partial on 0.01 lot: too small to split -> breakeven only, logged",
    sb.__orders.length === 1 && sb.__orders[0].tradingAction === "CHANGE" &&
    sb.__logLines.some((l) => /Position too small to split — partial close skipped/.test(l)));
}
{
  const sb = tp1Sandbox({ icsTp1Action: "partial" });
  sb.manageIcsTp1();
  check("3: partial on a platform with no partial-close order type -> breakeven only, logged",
    sb.__orders.length === 1 && sb.__logLines.some((l) => /no partial-close order type/.test(l)));
}
{
  const sb = tp1Sandbox({ icsTp1Action: "partial" });
  sb.FXB.OrderTypes.PARTIALCLOSE = "PARTIALCLOSE";
  sb.manageIcsTp1();
  const pc = sb.__orders.find((o) => o.tradingAction === "PARTIALCLOSE");
  check("3: partial supported: closes 50% (0.05 of 0.1) then breakeven", !!pc && pc.volume.lots === 0.05 &&
    sb.__orders.some((o) => o.tradingAction === "CHANGE") && sb.__logLines.some((l) => /Closed 0\.05 lots \(50%\) at TP1/.test(l)));
}

// ---------------------------------------------------------------- 4: panel
{
  const sb = run(sandbox(), {});
  sb.engines = [];
  sb.renderModelPanels();
  const t = (id) => sb.document.getElementById(id).textContent;
  check("4: panel — window open (BUY)", t("mIcsPhase") === "CORRECTION — SWEEP WINDOW OPEN (BUY)", t("mIcsPhase"));
  check("4: panel — watching session lows, entries used", t("mIcsEngine") === "Watching session lows inside NTZ on 5M — entries 1/2", t("mIcsEngine"));
  sb.iccCycle.phase = "CONTINUATION";
  sb.renderModelPanels();
  check("4: panel — after continuation: window closed, managing trades", /^WINDOW CLOSED — managing open trades/.test(t("mIcsEngine")), t("mIcsEngine"));
}

// ---------------------------------------------------------------- 6: adjustments (one engine per side, SL, hold)
{
  const sb = sandbox();
  check("6: only E1 (buys) and E4 (sells) run in this mode", sb.icsEngines.map((e) => e.def.id).join(",") === "1,4");
  check("6: E4 is on session levels here too", sb.icsEngines[1].c.refMethod === "session");
}
{
  // The same sweep again (e.g. the engine conditions show up on a later candle): skipped and logged.
  const sb = run(sandbox(), {});
  const { bars } = series(300e3);
  const k = bars.length - 2, b = bars[k];
  sb.icsClock = () => b.ts + 301e3;
  sb.icsSignal(sb.icsEngines[0], b, 1, sb.nyParts(b.ts));
  check("6: a second signal off the same sweep: SKIPPED - sweep already traded, no second order", sb.__orders.length === 1 &&
    ics(sb).some((l) => /SKIPPED — sweep already traded \(E1 BUY off the ASIA session low 2000\.00\)/.test(l)));
}
{
  const sb = run(sandbox({ icsSlMode: "struct", icsSlBuffer: 5 }), { lockLoWick: 1985 });
  const o = sb.__orders[0];
  check("6: SL type Structure swing = below the NTZ low wick (1985) minus the 5-pip buffer = 1984.5 (195 pips)",
    !!o && o.sl.pips === 195 && ics(sb).some((l) => /SL 1984\.50 \(structure swing \(NTZ low wick\) \+ 5 pips buffer\)/.test(l)),
    o && JSON.stringify(o.sl));
}
{
  const sb = run(sandbox({ icsSlMode: "wick", icsSlBuffer: 5 }), {});
  check("6: the buffer also applies to the sweep wick (1999 - 0.5 = 1998.5: 55 pips)", sb.__orders[0] && sb.__orders[0].sl.pips === 55,
    sb.__orders[0] && JSON.stringify(sb.__orders[0].sl));
}
{
  const sb = run(sandbox({ icsSlMode: "struct", sizingMode: "risk", riskPct: 0.01 }), { lockLoWick: 1985 });
  check("6: Risk % with a structure stop too wide for the minimum lot: SKIPPED, never rounded up", sb.__orders.length === 0 &&
    ics(sb).some((l) => /SKIPPED — structure stop too wide for risk setting \(E1 BUY: 0\.01% risk allows 0 lots, minimum 0\.01\)/.test(l)));
  const sb2 = run(sandbox({ icsSlMode: "struct", sizingMode: "risk", riskPct: 1 }), { lockLoWick: 1985 });
  check("6: with enough risk the lot size just shrinks (1% of 10,000 over a 19 point stop = 0.05)",
    sb2.__orders.length === 1 && sb2.__orders[0].volume.lots === 0.05, sb2.__orders[0] && sb2.__orders[0].volume.lots);
}
{
  const sb = run(sandbox({ icsAtTp2: "hold" }), {});
  const o = sb.__orders[0], q = sb.pendingManagement[0];
  check("6: Hold and trail: the order goes out with NO broker TP", !!o && o.tp === undefined && o.sl && o.sl.pips === 100);
  check("6: and is held for TP2 (Auto Trailing waits until then)", q && q.holdForTarget === true && q.ics.hold === true && q.ics.tp2 === 2100);
}
{
  const sb = tp1Sandbox({ autoTrailingOn: true }, { closePrice: 2100.5, sl: 2004.1 });
  Object.assign(sb.managedOrders["77"], { holdForTarget: true, targetHit: false });
  Object.assign(sb.managedOrders["77"].ics, { tp2: 2100, hold: true, done: true, tp2Done: false });
  sb.manageIcsTp1();
  const ch = sb.__orders.find((o) => o.tradingAction === "CHANGE");
  check("6: TP2 touched with Hold: not closed, SL moved to TP1 (2050)", !!ch && ch.sl === 2050 &&
    !sb.__orders.some((o) => o.tradingAction === "CLOSE"));
  check("6: logged, and handed to Auto Trailing", sb.managedOrders["77"].targetHit === true &&
    sb.__logLines.some((l) => /TP2 reached — holding, SL moved to TP1 at 2050\.00, trailing on\./.test(l)));
  sb.engines = []; sb.iccCycle = cycle({ phase: "CONTINUATION" });
  sb.renderModelPanels();
  check("6: panel — HOLDING - TRAILING with the current SL", /^HOLDING — TRAILING  ·  SL 2004\.10$/.test(sb.document.getElementById("mIcsEngine").textContent),
    sb.document.getElementById("mIcsEngine").textContent);
}
{
  // After a refresh: an open GPSBOT-ICS trade counts toward Max entries, and the levels this
  // window already swept are treated as traded.
  const sb = sandbox({ icsMaxEntries: 2 });
  sb.Framework.Orders = { forEach(cb) { cb({ orderId: "5", instrumentId: "XAU/USD", orderType: "BUY", comment: "GPSBOT-ICS" }); }, get: () => null };
  const { bars } = series(300e3);
  sb.iccCycle = cycle({});
  sb.icsStore = { length: bars.length + 1, GetCandle(i) { return i === 0 ? bars[bars.length - 1] : bars[bars.length - i] || null; } };
  sb.icsClock = () => bars[bars.length - 2].ts + 301e3;
  sb.processIcsBars();
  check("6: restart: the open ICS trade counts as an entry", sb.icsState && sb.icsState.entries === 1);
  sb.icsSignal(sb.icsEngines[0], bars[bars.length - 2], 1, sb.nyParts(bars[bars.length - 2].ts));
  check("6: restart: the sweep already in this window is not traded again", sb.__orders.length === 0 &&
    ics(sb).some((l) => /SKIPPED — sweep already traded/.test(l)));
}
{
  const sb = run(sandbox({ icsSlMode: "struct", icsSlBuffer: 5 }), {});
  sb.engines = []; sb.renderModelPanels();
  const t = (id) => sb.document.getElementById(id).textContent;
  check("6: panel — active engine E1 (BUY) and the SL type", t("mIcsActive") === "E1 (BUY)" && t("mIcsSlType") === "Structure swing + 5 pips",
    t("mIcsActive") + " | " + t("mIcsSlType"));
}

// ---------------------------------------------------------------- 5: the window on the shared cycle
const H1 = 3600e3, H4 = 4 * H1, END = Math.floor(Date.now() / H1) * H1;
function ramp(closes4) {
  const start = END - closes4.length * H4, h1 = [], h4 = []; let prev = closes4[0];
  closes4.forEach((c, gi) => {
    const g = [prev + (c - prev) * 0.25, prev + (c - prev) * 0.5, prev + (c - prev) * 0.75, c];
    const bars = g.map((x, k) => { const o = k ? g[k - 1] : prev;
      return { ts: start + (gi * 4 + k) * H1, o, h: Math.max(o, x) + 0.2, l: Math.min(o, x) - 0.2, c: x, v: 1 }; });
    prev = c; h1.push(...bars);
    h4.push({ ts: bars[0].ts, o: bars[0].o, h: Math.max(...bars.map((b) => b.h)), l: Math.min(...bars.map((b) => b.l)), c, v: 4 });
  });
  return { d1: [], h4, h1 };
}
const at4 = (closes, k) => END - closes.length * H4 + (k + 1) * H4;
function cyc(closes) {
  const sb = sandbox({ iccSwingStrength: 1, iccSwingSource: "close", iccMaxWait: 20 });
  return sb.runIccCycle(sb.cycleParams(), ramp(closes), { icc: { on: false }, gps: { on: false }, ics: { on: true } });
}
const evs = (st, type) => st.events.filter((e) => e.type === type);
{
  // NTZ 104 / 101, 4H 109 = bullish indication, 103 back inside = path B, 109.5 back out.
  const C = [100, 104, 101, 102, 102.5, 103.5, 109, 103, 109.5];
  const st = cyc(C);
  const open = evs(st, "ICSOPEN")[0], close = evs(st, "ICSCLOSE")[0];
  check("5: a 4H close back inside the NTZ after the indication opens the window", !!open && open.ts === at4(C, 7) &&
    st.icsArmTs === at4(C, 7) && /SWEEP WINDOW OPEN — 4H closed back inside the NTZ at 103\.00\. Buy engines only, watching session lows inside the NTZ, entries on 5M\./.test(open.text),
    open && open.text);
  check("5: the continuation close shuts it", !!close && close.ts === at4(C, 8) &&
    /SWEEP WINDOW CLOSED — continuation close at 109\.50\. No new entries this cycle/.test(close.text), close && close.text);
  const st2 = cyc(C.concat([103.5]));
  check("5: a close back inside after continuation does not reopen it", st2.phase === "CONTINUATION" &&
    evs(st2, "ICSOPEN").length === 1);
}
{
  // Path A only: a higher high (112) and a higher low (110.5) outside the NTZ, then continuation.
  const st = cyc([100, 104, 101, 102, 102.5, 103.5, 109, 112, 110.5, 111, 113]);
  check("5: a path A correction (higher low outside the NTZ) never opens the window",
    st.phase === "CONTINUATION" && evs(st, "ICSOPEN").length === 0 && st.icsArmTs === null);
}
{
  const C = [100, 104, 101, 102, 102.5, 103.5, 109, 103, 100];
  const st = cyc(C);
  const close = evs(st, "ICSCLOSE")[0];
  check("5: invalidation while the window is open closes it (trades are left on their SL / TP)",
    !!close && /SWEEP WINDOW CLOSED — cycle invalidated\. No new entries; open trades keep their SL \/ TP\./.test(close.text) &&
    st.lastCycle.why === "DISRESPECT", close && close.text);
}

console.log("\n===== ASSERTIONS =====");
let fails = 0;
results.forEach(([n, ok]) => { if (!ok) fails++; console.log((ok ? "PASS  " : "FAIL  ") + n); });
console.log(fails === 0 ? "\nALL PASS" : "\n" + fails + " FAILURE(S)");
