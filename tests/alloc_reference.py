"""Independent check of alloc.js (TM-001) against a separate Python implementation of the written spec.

The Python engine below is written from the work order, not from alloc.js: weeks are found with ISO calendar weeks,
the trade value X is solved by bisection (not the fixed-point loop), and dividends are applied per ex-date.
Random synthetic data (seeded): price paths, holidays common to all ETFs, dividends, missing and mid-band breadth.
Run: python3 tests/alloc_reference.py   (needs node on PATH)
"""
import datetime as dt, json, math, os, random, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CARD = next(c for c in json.load(open(os.path.join(ROOT, "data", "strategies.json")))["cards"] if c["id"] == "tm-001")
SYMS = CARD["symbols"]


def make_data(seed, n=420, cost_bps=5):
    rnd = random.Random(seed)
    day, dates = dt.date(2024, 1, 2), []
    while len(dates) < n:
        if day.weekday() < 5 and rnd.random() > 0.04:  # random common holidays, some on Fridays/Mondays
            dates.append(day.isoformat())
        day += dt.timedelta(days=1)
    series, divs = {}, {}
    for k, s in enumerate(SYMS + ["QQQ"]):
        px, o, c = 50.0 + 30 * k, [], []
        vol = [0.03, 0.01, 0.0005, 0.015][k]
        for _ in dates:
            op = px * math.exp(rnd.gauss(0, vol / 3))
            px = op * math.exp(rnd.gauss(0.0003, vol))
            o.append(round(op, 4)); c.append(round(px, 4))
        series[s] = {"date": dates, "open": o, "close": c}
        divs[s] = [[d, round(rnd.uniform(0.05, 0.6), 4)] for i, d in enumerate(dates) if i % 21 == 7 + k]
    breadth, lvl = {}, 50.0
    for d in dates:
        lvl = min(95, max(5, lvl + rnd.gauss(0, 4)))
        v = round(lvl, 2)
        r = rnd.random()
        breadth[d] = None if r < 0.05 else (float("nan") if r < 0.06 else v)
    return {"dates": dates, "series": series, "divs": divs, "breadth": breadth, "cap": 100000, "costBps": cost_bps,
            "from": dates[30]}


def solve_x(V, H, w, c):
    if c == 0:
        return V
    f = lambda X: X - (V - c * sum(abs(wi * X - hi) for wi, hi in zip(w, H)))
    lo, hi = 0.0, V  # f(0) < 0, f(V) >= 0
    for _ in range(200):
        mid = (lo + hi) / 2
        if f(mid) < 0: lo = mid
        else: hi = mid
    return (lo + hi) / 2


def reference(data):
    a, c, cap = CARD["allocation"], data["costBps"] / 10000, data["cap"]
    dates = data["dates"]
    iso = lambda d: dt.date.fromisoformat(d).isocalendar()[:2]
    week_end = {dates[i] for i in range(len(dates) - 1) if iso(dates[i]) != iso(dates[i + 1])}
    state, st_at = None, {}
    for d in dates:
        if d not in week_end:
            continue
        v = data["breadth"].get(d)
        valid = isinstance(v, (int, float)) and math.isfinite(v) and 0 <= v <= 100
        if valid:
            if v >= a["risk_on_min"]: state = "risk_on"
            elif v <= a["risk_off_max"]: state = "risk_off"
            elif state is None: state = "risk_off"
        st_at[d] = (valid, state)
    t0 = next(i for i in range(1, len(dates)) if dates[i] >= data["from"] and dates[i - 1] in week_end
              and st_at[dates[i - 1]][0] and st_at[dates[i - 1]][1])
    D = dates[t0:]
    P = data["series"]
    out = {}
    for kind in ("model", "control"):
        sh, cash, cost_sum, eq = [0.0] * 3, cap, 0.0, []
        for i, d in enumerate(D):
            j = t0 + i
            op = [P[s]["open"][j] for s in SYMS]; cl = [P[s]["close"][j] for s in SYMS]
            prev_sh = sh[:]
            if i == 0 or dates[j - 1] in week_end:
                if kind == "control":
                    w = [CARD["control"]["weights"][s] for s in SYMS]
                else:
                    valid, st = st_at[dates[j - 1]]
                    w = [a["states"][st][s] for s in SYMS] if valid else None
                if w is not None:
                    H = [n * p for n, p in zip(sh, op)]
                    V = cash + sum(H)
                    X = V / (1 + c) if i == 0 else solve_x(V, H, w, c)
                    sh = [wi * X / p for wi, p in zip(w, op)]
                    cash = 0.0
                    cost_sum += V - X
            for k, s in enumerate(SYMS):
                ps = sum(v for (x, v) in data["divs"][s] if x == d)  # synthetic ex-dates are trading days
                if i > 0 and ps and prev_sh[k] > 0:
                    amt = prev_sh[k] * ps
                    if sh[k] > 0: sh[k] += amt / cl[k]
                    else: cash += amt
            eq.append(cash + sum(n * p for n, p in zip(sh, cl)))
        out[kind] = {"eq": eq, "cost": cost_sum, "shares": sh}
    out["start"] = D[0]
    return out


JS = r"""
const A = require(process.argv[1]);
const data = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const card = require(process.argv[2]).cards.find(c => c.id === 'tm-001');
const breadth = new Map(Object.entries(data.breadth).map(([d, v]) => [d, { b200: v === null ? null : (v === 'NaN' ? NaN : v) }]));
const r = A.run({ card, series: data.series, divs: data.divs, breadth, cap: data.cap, costBps: data.costBps, from: data.from });
if (!r.ok) { console.log(JSON.stringify({ err: r.errors })); process.exit(0); }
const pick = m => ({ eq: m.daily.map(x => x.equity), cost: m.costs, shares: m.daily[m.daily.length - 1].shares });
console.log(JSON.stringify({ start: r.start, model: pick(r.model), control: pick(r.control), incomplete: r.incomplete }));
"""


def run_js(data):
    payload = json.dumps(
        {**data, "breadth": {d: ("NaN" if isinstance(v, float) and math.isnan(v) else v) for d, v in data["breadth"].items()}})
    p = subprocess.run(["node", "-e", JS, os.path.join(ROOT, "alloc.js"), os.path.join(ROOT, "data", "strategies.json")],
                       input=payload, capture_output=True, text=True, check=True)
    return json.loads(p.stdout)


def main():
    fails = 0
    for seed in range(1, 9):
        for bps in (0, 5, 100):
            data = make_data(seed, cost_bps=bps)
            ref, js = reference(data), run_js(data)
            if "err" in js:
                print("FAIL seed", seed, bps, js["err"]); fails += 1; continue
            bad = []
            if js["start"] != ref["start"]: bad.append(f"start {js['start']} vs {ref['start']}")
            for kind in ("model", "control"):
                a, b = js[kind], ref[kind]
                if len(a["eq"]) != len(b["eq"]): bad.append(f"{kind} days"); continue
                de = max(abs(x - y) for x, y in zip(a["eq"], b["eq"]))
                if de > 1e-6: bad.append(f"{kind} equity max diff {de:.3g}")
                if abs(a["cost"] - b["cost"]) > 1e-6: bad.append(f"{kind} cost {a['cost']} vs {b['cost']}")
                if max(abs(x - y) for x, y in zip(a["shares"], b["shares"])) > 1e-7: bad.append(f"{kind} shares")
            tag = f"seed {seed} {bps:>3} bps: {len(ref['model']['eq'])} days, final model {ref['model']['eq'][-1]:.2f} / control {ref['control']['eq'][-1]:.2f}, incomplete={js['incomplete']}"
            if bad: fails += 1; print("FAIL", tag, "|", "; ".join(bad))
            else: print("PASS", tag)
    print(f"\n{24 - fails} passed, {fails} failed")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
