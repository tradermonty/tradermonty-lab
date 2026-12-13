// TraderMonty Lab: "read this result with Claude". Three readings of one backtest result:
// explain (ELI5), validate (backtest-expert + quant-method-selector) and improve (edge-strategy-designer + reviewer).
// The page computes every number itself; Claude only writes words about the numbers it is given.
(function () {
  const SKILLS = {
    explain: "eli5",
    validate: "backtest-expert · quant-method-selector",
    improve: "edge-strategy-designer · edge-strategy-reviewer",
  };

  const BASE = `You are reading one backtest result from TraderMonty Lab, a browser backtester for daily bars (one symbol, long or cash, signal on the close, fill on a later open, cost per side). Use ONLY the numbers in the JSON below; never invent a number. Percentages in the JSON are already in percent. This is education, not investment advice: do not tell the reader to buy or sell anything.`;

  const TASK = {
    explain: `Task: explain this result to a smart adult who has never backtested (ELI5: no jargon; if a term is unavoidable, explain it in a few words). Use one everyday analogy. Compare with buy-and-hold of the same symbol. Translate the max drawdown into money on the starting capital. Say plainly if the sample is small or the data is synthetic.
Return ONLY JSON:
{"one_line":"the whole result in one sentence","analogy":"one everyday picture of how the strategy behaves","good":"what went well, with numbers","watch":"what to be careful about, with numbers","try_next":"one simple thing to try next in this page"}
Each value at most 2 short sentences.`,
    validate: `Task: judge how far this result can be trusted, using the backtest-expert method ("find strategies that break the least"; punish the strategy; plateaus, not peaks; sample size: under 30 trades is not evaluable, 100+ preferred; out-of-sample: second half under half of the first half is a warning; cost at 2x; a fill one day later; other symbols; most years should be positive) and quant-method-selector (do not call an improvement credible without enough independent samples; name the simplest next test and its rejection rule). The "stress" array holds tests the page already ran. Decide one verdict: "deploy" (survives everything), "refine" (core idea holds, needs work) or "abandon" (breaks under stress or relies on fragile assumptions). With fewer than 30 trades the verdict must be "refine" or "abandon", never "deploy".
Return ONLY JSON:
{"verdict":"deploy|refine|abandon","headline":"one sentence","points":[{"status":"ok|warn|ng","text":"one sentence naming the test and its number"}],"next_test":"the single most useful next test and what result would reject the idea"}
3 to 6 points, plain words.`,
    improve: `Task: propose 3 variations of this strategy that address its weakest point in the numbers (the edge-strategy-designer way: each variation changes ONE thing and keeps a clear hypothesis; the edge-strategy-reviewer way: avoid adding many parameters, prefer ideas that keep enough trades). Each variation must be testable in this page: one symbol, daily bars, long or cash; usable parts are close/open/high/low/volume, SMA, EMA, RSI, highest/lowest over N days, N-day return, market breadth (% of S&P 500 stocks above their 50-day or 200-day average), stop loss %, take profit %, trailing stop %, max holding days. Write each rule as a full sentence a trader could paste into a rule builder (entry and exit both stated, with numbers).
Return ONLY JSON:
{"ideas":[{"title":"short name","why":"which weakness it targets, with the number","rule":"full rule sentence","risk":"what could go wrong (overfitting, fewer trades, ...)"}]}`,
  };

  function prompt(mode, ctx, lang) {
    const lg = lang === "en" ? "Write all text values in English." : "Write all text values in natural, plain Japanese (です・ます). Keep symbols and numbers as they are.";
    return `${BASE}\n\n${TASK[mode]}\n${lg}\n\nResult JSON:\n${JSON.stringify(ctx)}`;
  }

  const str = (v, n) => (typeof v === "string" ? v.trim().slice(0, n || 400) : "");
  function parse(mode, text) {
    const m = String(text || "").match(/\{[\s\S]*\}/);
    if (!m) throw new Error("no JSON");
    const v = JSON.parse(m[0]);
    if (mode === "explain") {
      const o = { one_line: str(v.one_line), analogy: str(v.analogy), good: str(v.good), watch: str(v.watch), try_next: str(v.try_next) };
      if (!o.one_line) throw new Error("empty");
      return o;
    }
    if (mode === "validate") {
      const verdict = ["deploy", "refine", "abandon"].includes(v.verdict) ? v.verdict : "refine";
      const points = (Array.isArray(v.points) ? v.points : []).slice(0, 8).map((x) => ({ status: ["ok", "warn", "ng"].includes(x && x.status) ? x.status : "warn", text: str(x && x.text, 300) })).filter((x) => x.text);
      return { verdict, headline: str(v.headline), points, next_test: str(v.next_test) };
    }
    const ideas = (Array.isArray(v.ideas) ? v.ideas : []).slice(0, 5).map((x) => ({ title: str(x && x.title, 80), why: str(x && x.why, 300), rule: str(x && x.rule, 600), risk: str(x && x.risk, 300) })).filter((x) => x.title && x.rule);
    if (!ideas.length) throw new Error("empty");
    return { ideas };
  }

  window.READER = { SKILLS, prompt, parse };
})();
