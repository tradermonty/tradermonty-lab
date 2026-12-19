// Japanese / English switch. The app renders Japanese; in English mode every Japanese text node and label is
// translated in place (and restored when switching back). Exact strings first, then patterns for strings with numbers.
(function () {
  const J = /[぀-ヿ一-鿿（）「」、。・：]/;
  const E = {
    // shell and navigation
    "メインの内容へ移動": "Skip to main content", "ワークスペース": "Workspace", "言語": "Language",
    "バックテスト": "Backtest", "保存した実験": "Saved experiments", "株価ライブラリ": "Price library", "データと検証": "Data & methods",
    "上昇／下落の色": "Up / down colors", "緑／赤": "Green / red", "青／オレンジ": "Blue / orange",
    "保存先を確認中": "Checking storage", "Ake を起動中": "Starting Ake", "IndexedDB を準備中": "Preparing IndexedDB",
    "保存データを読み込み中": "Loading saved data", "このブラウザに保存中（Ake）": "Saving in this browser (Ake)",
    "このブラウザに保存中（IndexedDB）": "Saving in this browser (IndexedDB)", "保存なしで動作中": "Running without storage",
    "読み込みに失敗しました": "Loading failed",
    // conditions form
    "実験の条件": "Conditions", "初期値に戻す": "Reset", "銘柄": "Symbol", "戦略": "Strategy",
    "移動平均クロス": "SMA crossover", "RSI 逆張り": "RSI mean reversion", "買い持ち": "Buy & hold",
    "Market Breadth 50日": "Market Breadth 50-day", "Market Breadth 200日": "Market Breadth 200-day", "Market Breadth 50+200日": "Market Breadth 50+200-day",
    "Market Breadth 50日（CSV が必要）": "Market Breadth 50-day (needs CSV)", "Market Breadth 200日（CSV が必要）": "Market Breadth 200-day (needs CSV)", "Market Breadth 50+200日（CSV が必要）": "Market Breadth 50+200-day (needs CSV)",
    "短期 SMA が長期 SMA より上の間だけ保有します。": "Holds only while the short SMA is above the long SMA.",
    "RSI が買いの値以下で買い、売りの値以上で売ります。": "Buys when RSI is at or below the buy level and sells at or above the sell level.",
    "期間の最初の約定日に買い、最後まで持ちます。": "Buys on the first fill day of the period and holds to the end.",
    "50日線より上の銘柄の割合が、買いの値以上で買い、売りの値以下で売ります。": "Buys when the share of stocks above their 50-day SMA is at or above the buy level, and sells at or below the sell level.",
    "200日線より上の銘柄の割合が、買いの値以上で買い、売りの値以下で売ります。": "Buys when the share of stocks above their 200-day SMA is at or above the buy level, and sells at or below the sell level.",
    "50日と200日の両方が買いの値以上で買い、どちらかが売りの値以下で売ります。": "Buys when both the 50-day and 200-day shares are at or above the buy level, and sells when either is at or below the sell level.",
    "短期 SMA（日）": "Short SMA (days)", "長期 SMA（日）": "Long SMA (days)", "RSI の期間（日）": "RSI period (days)",
    "買う（この値以下）": "Buy (at or below)", "売る（この値以上）": "Sell (at or above)", "買う（% 以上）": "Buy (% at or above)", "売る（% 以下）": "Sell (% at or below)",
    "55％／45％は最適化していない見本の値です。": "55% / 45% are sample values, not optimized.",
    "約定": "Fill", "翌営業日": "Next day", "2日後": "2 days later", "3日後": "3 days later",
    "終値でシグナルを判定し、指定した日の始値で約定します。": "Signals use the close; orders fill at the open of the chosen day.",
    "期間": "Period", "20年": "20Y", "10年": "10Y", "5年": "5Y", "全期間": "All", "開始日": "Start", "終了日": "End",
    "初期資金（USD）": "Initial capital (USD)", "片道コスト（bps）": "One-way cost (bps)",
    "手数料とスリッページの合計。5 bps は 0.05％です。": "Commission plus slippage. 5 bps is 0.05%.",
    "バックテストを実行": "Run backtest",
    // validation
    "SMA は 2 以上、短期 < 長期 ≤ 400 にしてください。": "SMA must be at least 2, with short < long ≤ 400.",
    "RSI は期間 2 以上、買いの値 < 売りの値にしてください。": "RSI period must be at least 2, with buy level < sell level.",
    "売りの値は買いの値より小さくしてください。": "The sell level must be below the buy level.",
    "開始日は終了日より前にしてください。": "The start date must be before the end date.",
    "初期資金は 100 ドル以上にしてください。": "Initial capital must be at least $100.",
    "片道コストは 0〜500 bps にしてください。": "One-way cost must be 0–500 bps.",
    "この期間にはデータがありません。": "No data in this period.", "銘柄のデータがありません。": "No data for this symbol.",
    "ブレドスの CSV を株価ライブラリで取り込んでください。": "Import the breadth CSV in the price library first.",
    // results
    "結果": "Results", "結果の表示": "Result views", "最終評価額": "Final value", "最大ドローダウン": "Max drawdown", "シャープレシオ": "Sharpe ratio",
    "比べる買い持ちの買い付け": "Buy & hold buys on", "翌営業日に固定": "the next trading day (fixed)", "戦略と同じ遅れ": "the same delay as the strategy",
    "日々の資産を CSV で書き出す": "Export daily equity as CSV", "期間のリターン": "Period return",
    "保有比率：約定できる最初の日から最終日までのうち、株を持って終えた日の割合です。最終日まで持っている場合も数えます。": "Time in market: the share of days, from the first day a fill is possible to the last day, that end with a position. A position still open on the last day counts.",
    "期間のリターン：期間が 1 年未満のときは、CAGR（年率）の代わりに大きく表示します。": "Period return: shown as the main number instead of CAGR when the period is shorter than one year.",
    "この戦略は買い持ちそのものなので、比べる買い持ちと同じ結果です。": "This strategy is buy and hold itself, so it matches the buy-and-hold comparison.",
    "この期間には売買がありませんでした。戦略が役に立つかどうかは、この結果からは判断できません。": "There were no trades in this period, so this result cannot tell whether the strategy works.",
    "成長率も最大の下落も、買い持ちとほぼ同じです。": "Growth and the worst drop are about the same as buy & hold.",
    "買い持ちより成長率は高く、最大の下落はほぼ同じです。": "Growth is higher than buy & hold, with about the same worst drop.",
    "成長率も下落の浅さも、買い持ちを下回りました。": "It trailed buy & hold on both growth and drawdown.",
    "買い持ちより成長率は低く、最大の下落はほぼ同じです。": "Growth is lower than buy & hold, with about the same worst drop.",
    "成長率は買い持ちとほぼ同じで、最大の下落は浅くなっています。": "Growth is about the same as buy & hold, and the worst drop is shallower.",
    "成長率は買い持ちとほぼ同じで、最大の下落は深くなっています。": "Growth is about the same as buy & hold, and the worst drop is deeper.",
    "期間が 1 年未満なので、CAGR（年率）ではなく期間のリターンで比べています。": "The period is shorter than one year, so the comparison uses the period return, not CAGR.",
    "下は前回の計算結果です。いまの条件は反映されていません。": "Below is the previous result. It does not reflect the current settings.",
    "バックテスト：FMP の株価は分割を調整済みで、配当は含みません。配当、現金の金利、税金は計算に入れていません。": "Backtest: FMP prices are split-adjusted and exclude dividends. Dividends, interest on cash and taxes are not modeled.",
    "ポートフォリオ：権利落ち日に 1 株あたりの配当を受け取り、再投資するか受け取るかを選べます。配当の履歴は FMP から取り込みます。取り込めていない銘柄は、確認のうえ配当ゼロとして計算します。税金は計算に入れていません。売買コストは、どちらも売買した金額に対して片道ずつかかります。": "Portfolio: dividends are paid per share on the ex-date and either reinvested or taken as cash. Dividend history comes from FMP; a holding without it is computed with zero dividends only after you confirm. Taxes are not modeled. In both views, trading costs are charged per side on the amount traded.",
    "配当・分配金を含める": "Include dividends and distributions", "配当": "Dividends",
    "FMP の配当の履歴で、受け取った配当をその日の終値で再投資します。履歴がなければ、実行するときに取り込みます。": "Uses FMP dividend history; dividends received are reinvested at that day's close. Missing history is fetched when you run.",
    "バックテスト：FMP の株価は分割を調整済みです。「配当・分配金を含める」をオンにすると、権利落ち日に保有していた株数分の配当を受け取り、その日の終値で再投資します。現金の金利と税金は計算に入れていません。シグナルは配当を含まない株価で判定します。": "Backtest: FMP prices are split-adjusted. With “Include dividends” on, shares held on the ex-date receive the dividend, reinvested at that day's close. Interest on cash and taxes are not modeled. Signals use prices without dividends.",
    "この銘柄はポートフォリオの評価額です。始値・高値・安値も終値と同じ値なので、高値や安値を使うルールは本来の値動きを再現できません。約定もその日の評価額です。": "This symbol is a portfolio's value. Its open, high and low equal the close, so rules that use highs or lows cannot reproduce real price action. Fills are at that day's value.",
    "カードにする": "Make a card", "勝率": "Win rate", "保有比率": "Time in market", "期間のうち保有した日": "Share of days invested",
    "資産推移": "Equity", "ドローダウン": "Drawdown", "年別": "Yearly", "月別": "Monthly", "取引履歴": "Trades", "SMA の比較": "SMA grid",
    "同じ銘柄の買い持ち": "Buy & hold, same symbol", "目盛": "Scale", "線形": "Linear", "対数": "Log",
    "資産推移のグラフ。左右の矢印キーで日付を動かせます。": "Equity chart. Use the left and right arrow keys to move the date.",
    "ドローダウンのグラフ。左右の矢印キーで日付を動かせます。": "Drawdown chart. Use the left and right arrow keys to move the date.",
    "年": "Year", "差": "Diff", "一部": "Partial", "年間": "Year",
    "「一部」は、期間の途中で始まる・終わる年です。その年はその期間だけのリターンです。": "“Partial” marks a year the period starts or ends in. Its return covers only that part of the year.",
    "1月": "Jan", "2月": "Feb", "3月": "Mar", "4月": "Apr", "5月": "May", "6月": "Jun", "7月": "Jul", "8月": "Aug", "9月": "Sep", "10月": "Oct", "11月": "Nov", "12月": "Dec",
    "戦略の月間リターン（％）。色の濃さは 8％で頭打ちにしています。": "Strategy monthly returns (%). Color intensity caps at 8%.",
    "エントリー": "Entry", "エグジット": "Exit", "買値": "Buy price", "売値": "Sell price", "損益": "P&L", "リターン": "Return", "保有日数": "Days held", "未決済": "Open",
    "この条件では取引がありませんでした": "No trades with these conditions", "期間を長くするか、条件をゆるめてください。": "Try a longer period or looser conditions.",
    "結果を読むときの確認": "Before you read the results",
    "成長率は買い持ちより低く、最大の下落は浅くなっています。何を優先するかで評価が分かれます。": "Growth is lower than buy & hold, and the worst drop is shallower. Which is better depends on what you value.",
    "成長率も下落の浅さも買い持ちを上回りました。期間を変えても同じになるか確かめてください。": "It beat buy & hold on both growth and drawdown. Check whether that holds in other periods.",
    "買い持ちより成長率は高く、下落も深くなっています。": "Growth is higher than buy & hold, and so is the worst drop.",
    "期間全体を使った結果なので、検証に使ったデータの中での成績（インサンプル）です。": "These results use the whole period, so they are in-sample.",
    "ブレドスは現在の構成銘柄から計算しているため、生存者バイアスと先読みバイアスがあります。": "Breadth is computed from today's index members, so it has survivorship and look-ahead bias.",
    "実験を保存": "Save experiment", "取引を CSV で書き出す": "Export trades as CSV",
    "比べられません": "Cannot compare", "短期 ＼ 長期": "Short \\ Long", "この期間で最高": "Best in this period",
    "同じ期間で一番よかった組み合わせが、将来も優位を持つとは限りません。別の期間でも確かめてください。": "The best pair in one period may not keep its edge. Check other periods too.",
    "戦略 ": "Strategy ", "買い持ち ": "Buy & hold ",
    // experiments
    "保存した実験はまだありません": "No saved experiments yet",
    "バックテストの結果の下にある「実験を保存」で、条件と成績を残せます。": "Use “Save experiment” below a backtest result to keep its conditions and results.",
    "条件": "Conditions", "買い持ち比": "vs buy & hold", "最大 DD": "Max DD", "シャープ": "Sharpe", "保存日時": "Saved", "開く": "Open", "削除": "Delete", "操作": "Actions",
    "実験を削除しました": "Experiment deleted", "保存先が使えないため、このタブの間だけ残します": "Storage is not available, so this stays only while the tab is open",
    // library
    "FMP から銘柄を取り込む": "Fetch a symbol from FMP", "FMP コネクタ未接続": "FMP connector not connected", "FMP コネクタ使用可": "FMP connector ready",
    "合成データ": "Synthetic data", "合成データ（このページが乱数で作成）": "Synthetic (generated by this page)", "サンプル": "Sample", "合成": "Synthetic",
    "いまは合成のサンプルデータで動いています。実際の値動きで試すには、あなたの FMP コネクタで株価を取り込みます。": "You are looking at synthetic sample data. To test on real prices, fetch them through your own FMP connector.",
    "SPY・QQQ・IWM を取り込む": "Fetch SPY, QQQ and IWM", "SPY・QQQ・IWM を入れる": "Fill in SPY, QQQ, IWM",
    "上場来すべての日足を取ります。3 銘柄で 1 分ほどかかります。": "Fetches full daily history. Three symbols take about a minute.",
    "合成のサンプルデータでの結果です。実際の相場の値動きではありません。": "These results use synthetic sample data, not real market prices.",
    "まだ銘柄がありません": "No symbols yet", "上の欄に銘柄コードを入れるか、「SPY・QQQ・IWM を入れる」を押して FMP から取り込んでください。": "Enter symbols above, or press “Fill in SPY, QQQ, IWM”, and fetch them from FMP.",
    "保存先を確認しています。その間も、合成のサンプルデータでバックテストできます。": "Checking storage. You can backtest the synthetic sample data in the meantime.",
    "SAMPLE はサンプル用の名前なので使えません。": "SAMPLE is reserved for the sample data.",
    "このページには株価データを同梱していません。株価は、見ている人それぞれの FMP コネクタで取り込む日足か、手元の CSV です。最初に出る SAMPLE は、乱数で作った合成データです。": "This page ships no price data. Prices are daily bars each viewer fetches through their own FMP connector, or a CSV of their own. SAMPLE, shown at first, is synthetic data made from random numbers.",
    "FMP の株価は分割を調整済みで、配当は含みません。配当、再投資、現金の金利、税金は計算に入れていません。": "FMP prices are split-adjusted and exclude dividends. Dividends, reinvestment, interest on cash and taxes are not modeled.",
    "売買のルールを言葉で書く": "Describe your trading rule in words", "例：RSI(2) が 10 以下で買い、終値が 5 日移動平均を上回ったら売る。200 日線より上のときだけ買う。": "e.g. Buy when RSI(2) is 10 or lower, sell when the close is above the 5-day moving average. Only buy above the 200-day line.", "ルールを作る": "Build the rule", "編集するルール": "Rule", "進め方": "Steps", "アイデアを選ぶ": "Pick an idea", "任意": "optional", "ルールを文で書く": "Write the rule", "Claude が組み立てる": "Claude builds it", "結果を見て保存": "Check and save", "アイデア帳から選ぶ": "Pick from the idea notebook", "売買のルール": "Trading rule", "いつ買って、いつ売るかを書きます。例：RSI(2) が 10 以下で買い、終値が 5 日移動平均を上回ったら売る。": "Write when to buy and when to sell. e.g. Buy when RSI(2) is 10 or lower, sell when the close is above the 5-day moving average.", "書き方の例：": "Examples:", "Claude にルールを組み立ててもらう": "Have Claude build the rule", "ここに、組み立てたルールとバックテストの結果が出ます。": "The built rule and its backtest result appear here.", "バックテスト画面で詳しく見る": "See details in Backtest", "例を入れました。必要なら書き換えて「Claude にルールを組み立ててもらう」を押してください。": "Example added. Edit it if you like, then press “Have Claude build the rule”.", "レシピのルールを入れました。書き換えてもかまいません。組み立てるときは、注意点と棄却の条件も Claude に渡します。": "The recipe's rule is in the box. You can edit it. Its pitfalls and rejection test are also passed to Claude.", "ルールができました。下で結果を確かめて、よければ保存してください。": "The rule is ready. Check the result below and save it if it looks right.", "考え方と使い方は、": "How it works and how to use it: see the ", "trade-hypothesis-ideator の解説ページ": "trade-hypothesis-ideator guide", "にあります。": ".", "戦略ビルダー": "Strategy builder", "戦略ビルダーで開く": "Open in Strategy builder", "この結果を Claude と読む": "Read this result with Claude", "戦略カード": "Strategy cards", "ポートフォリオ": "Portfolio", "配当再投資（ポートフォリオ）": "Dividends reinvested (portfolio)", "Claude Trading Skills の考え方で読みます": "Uses the methods of Claude Trading Skills", "やさしく解説": "Explain simply", "信頼できるか確かめる": "Can I trust it?", "改善案を出す": "Suggest improvements", "Claude が読んでいます…": "Claude is reading…", "数字はこのページが計算し、Claude はその数字だけを読んで書きます。投資の助言ではありません。": "This page computes the numbers; Claude only reads them and writes. Not investment advice.", "読み方": "Ways to read", "ルールを書く": "Write the rule", "組み立てたルール": "Built rule", "まだルールがありません。左の欄に書くか、アイデア帳から選んで「ルールを作る」を押してください。": "No rule yet. Write one, or pick an idea from the notebook, then press “Build the rule”.", "アイデア帳": "Idea notebook", "アイデア帳（116 件）から選ぶ": "Pick from the idea notebook (116)", "バックテストで確かめる": "Test in Backtest", "アイデア帳から選ぶ（116 件）": "Pick from the idea notebook (116)", "キーワードで探す": "Search by keyword", "この画面で試しやすいものだけ": "Only ideas this page can test", "出典は Claude Trading Skills の": "Source: the “Trading strategy idea notebook” in ", "にある「トレード戦略のアイデア帳」です（MIT License、": " of Claude Trading Skills (MIT License, ", "ライセンス文": "license text", "）。どのレシピも未検証の仮説です。": "). Every recipe is an untested hypothesis.", "レシピのルールを入れました。この画面に合わせて書き換えてもかまいません。「ルールを作る」を押すと、注意点と棄却の条件も合わせて Claude に渡します。": "The recipe's rule is in the box. You can adapt it to this page. “Build the rule” also passes its pitfalls and rejection test to Claude.", "最新のブレドスを取り込む": "Fetch the latest breadth", "CSV ファイルから取り込む": "Import from a CSV file", "データは": "The data is the public CSV of ", "の公開 CSV です。このページに毎日 1 回写しておき、ボタンを押したときに読み込みます。": ". A copy is stored with this page once a day and loaded when you press the button.", "このルールはブレドスを使います。": "This rule uses breadth.", "ブレドスを取り込む": "Fetch breadth", "ブレドスを読み込んでいます…": "Loading breadth…", "この表示では共有のデータ置き場を読めません。claude.ai にサインインして開くか、CSV ファイルから取り込んでください。": "The shared data store cannot be read in this view. Sign in to claude.ai and open the page there, or import a CSV file.", "まだデータが置かれていません。しばらくしてからもう一度押すか、CSV ファイルから取り込んでください。": "No data has been stored yet. Try again later, or import a CSV file.", "読み込みに時間がかかりすぎました。もう一度押してください。": "Loading took too long. Press the button again.", "まだ取り込んでいません。「最新のブレドスを取り込む」を押すと、Market Breadth Analysis の公開データ（毎日更新）が入ります。": "Not imported yet. Press “Fetch the latest breadth” to load the public Market Breadth Analysis data (updated daily).", "このルールはブレドスを使います。ルールの下の「ブレドスを取り込む」を押してください。": "This rule uses breadth. Press “Fetch breadth” below the rule.", "このルールはブレドスを使います。上の「ブレドスを取り込む」を押してください。": "This rule uses breadth. Press “Fetch breadth” above.", "買う条件と売る条件を、ふつうの文で書きます。Claude がこのページで動くルールに組み立てます。": "Write when to buy and when to sell in plain words. Claude turns it into a rule this page can run.", "例：RSI(2) が 10 以下で買い、終値が 5 日移動平均を上回ったら売る。": "e.g. Buy when RSI(2) is 10 or lower, sell when the close is above the 5-day moving average.", "例から始める（5 件）": "Start from an example (5)", "例は Claude Trading Skills の考え方から選んでいます。選ぶと上の欄に入るので、数字や条件を書き換えてから「ルールを作る」を押してください。": "The examples come from Claude Trading Skills. Picking one fills the box above; change the numbers or conditions, then press “Build the rule”.", "例を入れました。必要なら書き換えて「ルールを作る」を押してください。": "Example added. Edit it if you like, then press “Build the rule”.", "Claude に接続しています…": "Connecting to Claude…", "この表示では Claude を呼べないため、新しいルールは作れません。claude.ai のブラウザ版で開くと使えます。保存済みのルールはそのまま使えます。": "Claude is not available in this view, so new rules cannot be built here. Open the page in claude.ai in a web browser to use it. Saved rules still work.", "例から選ぶ": "Pick an example", "FMP の準備": "Setting up FMP", "株価は、あなた自身の FMP（Financial Modeling Prep）のアカウントから、Claude の FMP コネクタ経由で取り込みます。最初に一度だけ、次の準備が必要です。": "Prices come from your own FMP (Financial Modeling Prep) account through Claude's FMP connector. Set it up once:", "FMP のアカウントを作る。": "Create an FMP account. ", "FMP の登録ページ": "Sign up at FMP", "で登録します。プランによって、取れるデータの範囲が違います。": ". What data you can fetch depends on your plan.", "Claude に FMP コネクタを追加する。": "Add the FMP connector to Claude. ", "次のどちらかの方法で追加します。": "Use either way:", "公式コネクタ：Claude の": "Official connector: in Claude's ", "設定 → コネクタ": "Settings → Connectors", "で「Financial Modeling Prep」を探して追加し、FMP のアカウントでサインインします。API キーを貼る必要はありません。": ", find “Financial Modeling Prep”, add it and sign in with your FMP account. No API key to paste.", "カスタムコネクタ：同じ画面の「カスタムコネクタを追加」で、URL に": "Custom connector: on the same screen, choose “Add custom connector” and enter the URL ", "https://financialmodelingprep.com/mcp?apikey=あなたのAPIキー": "https://financialmodelingprep.com/mcp?apikey=YOUR_API_KEY", "を入れます。API キーは FMP のダッシュボードにあります。この URL はキーそのものなので、人に見せないでください。": ". Your API key is on the FMP dashboard. The URL contains your key, so keep it private.", "このページで取り込む。": "Fetch prices here. ", "銘柄の下の「SPY・QQQ・IWM を取り込む」か、株価ライブラリの「FMP から取り込む」を押します。初回だけ、FMP コネクタを使ってよいかの確認が出ます。": "Press “Fetch SPY, QQQ and IWM” under the symbol, or “Fetch from FMP” in the Price library. The first time, you are asked to allow the FMP connector.", "くわしくは FMP の": "For details, see FMP's ", "MCP サーバーの説明": "MCP server guide", "を見てください。取り込んだ株価は、見ている人のブラウザにだけ保存し、ほかの人には送りません。": ". Fetched prices are saved only in the viewer's own browser and are never sent to anyone else.", "FMP の準備のしかた": "How to set up FMP", "このページでは FMP コネクタが使えません。「データと検証」の「FMP の準備」を見て、Claude に FMP コネクタを追加してください。": "The FMP connector is not available here. See “Setting up FMP” in Data & methods and add the FMP connector to Claude.", "株価、ブレドス、保存した実験は、時雨堂のオープンソースのストレージエンジン Ake で、このブラウザの中に保存しています。Parquet ファイル（OPFS）と Iceberg の目録（IndexedDB）を使います。ライセンスは Apache License 2.0 です。": "Prices, breadth and saved experiments are stored in this browser with Ake, the open-source storage engine by Shiguredo. It uses Parquet files (OPFS) and an Iceberg catalog (IndexedDB), under the Apache License 2.0.", "Claude が文を、このページのルール部品に組み立てます。考え方は Claude Trading Skills の backtest-expert と exit-manager に沿っています。初回だけ許可の確認が出ます。": "Claude turns your words into this page's rule parts, following the backtest-expert and exit-manager skills of Claude Trading Skills. You are asked for permission the first time.", "このルールを保存": "Save this rule", "変更を保存": "Save changes", "削除": "Delete", "言葉で作ったルール": "Rules from words", "＋ 言葉で新しいルールを作る": "+ New rule from words", "やりたい売買を言葉で書くと、Claude がこのページのルールに組み立てます。": "Describe the trades you want in words, and Claude builds a rule for this page.", "言葉から作ったルールです。下の数字はその場で直せます。": "A rule built from words. You can change the numbers below.", "戦略ビルダーでルールを作ってください。": "Build a rule in the Strategy builder.", "ルールが見つかりません。": "Rule not found.", "このルールはブレドスを使います。株価ライブラリでブレドスの CSV を取り込んでください。": "This rule uses breadth. Import the breadth CSV in the Price library.", "ルールをもう少し詳しく書いてください。": "Please describe the rule in a little more detail.", "このページでは Claude を呼べません。claude.ai でこのアーティファクトを開いてください。": "This page cannot ask Claude here. Open this artifact on claude.ai.", "Claude がルールを組み立てています…": "Claude is building the rule…", "Claude の利用が許可されませんでした。": "Permission to use Claude was not given.", "Claude が混み合っています。少し待ってからもう一度押してください。": "Claude is busy. Wait a moment and press again.", "ルールができました。下の内容を確かめて、よければ保存してください。": "The rule is ready. Check it below and save it if it looks right.", "ルールを削除しました": "Rule deleted", "ルール": "Rule", "比べる銘柄": "Compare with", "結果のグラフに、この銘柄を買い持ちした場合の線を重ねます。": "Adds a buy-and-hold line for this symbol to the result charts.", "なし": "None",
    "Ake を開けませんでした。理由は株価ライブラリの「このブラウザの保存先」に出ています": "Could not open Ake. The reason is shown under Storage in this browser in the Price library.", "別の画面でこのページが開かれたため、こちらでは保存を止めました。この画面で保存するには開き直してください": "This page was opened in another view, so this one stopped saving. Reload it to save here.", "ほかの画面に保存先を譲ってもらっています": "Asking the other view to hand over storage", "Ake をもう一度開いています": "Opening Ake again", "保存先をもう一度開く": "Open storage again",
    "銘柄コード": "Symbol", "同梱": "Bundled", "銘柄コード（複数可）": "Symbols (one or more)", "上場来すべて": "Full history", "直近20年": "Last 20 years", "直近10年": "Last 10 years", "直近5年": "Last 5 years", "FMP から取り込む": "Fetch from FMP",
    "分割調整済みの日足（配当なし）を、あなたの FMP コネクタで取ります。初回だけ許可の確認が出ます。": "Fetches split-adjusted daily bars (no dividends) through your FMP connector. You are asked for permission the first time.",
    "保存している銘柄": "Saved symbols", "CSV を取り込む": "Import CSV", "バックアップ": "Backup", "復元": "Restore",
    "株価の CSV を取り込む": "Import a price CSV", "見出しは": "Headers:",
    "。日付は YYYY-MM-DD、volume は省けます。20 MB まで、ブラウザの中だけで処理します。": ". Dates are YYYY-MM-DD; volume is optional. Up to 20 MB, processed only in your browser.",
    "価格の基準": "Price basis", "価格のみ（配当なし）": "Price only (no dividends)", "価格のみ": "Price only", "配当調整済み": "Dividend-adjusted", "不明": "Unknown",
    "ファイル": "File", "取り込む": "Import", "閉じる": "Close", "銘柄を絞り込む": "Filter symbols",
    "FMP からの取得は、claude.ai でこのページを開き、FMP コネクタが使えるときだけ動きます。": "Fetching from FMP works only when this page is open on claude.ai with the FMP connector available.",
    "FMP からの取得は、このページで FMP コネクタが使えるときだけ動きます。": "Fetching from FMP works only when the FMP connector is available on this page.",
    "FMP コネクタが使えるときだけ動きます": "Works only when the FMP connector is available",
    "日足": "Days", "入手元": "Source", "このブラウザ": "This browser", "確認中": "Checking", "保存済み": "Saved", "未保存": "Not saved", "保存エラー": "Save error", "最新に更新": "Update",
    "株価を読み込み中です": "Loading prices", "同梱の SPY・QQQ・IWM を読み込んでいます。": "Loading the bundled SPY, QQQ and IWM.",
    "上の欄から FMP で取り込めます。": "You can fetch it from FMP above.", "すでに最新です": "Already up to date", "新しい日足はありませんでした": "No new daily bars",
    "このページでは FMP コネクタが使えません。claude.ai でこのアーティファクトを開いてください。": "The FMP connector is not available on this page. Open this artifact on claude.ai.",
    "銘柄コードは英数字（12 文字まで）で入れてください。": "Enter a symbol of up to 12 letters or digits.", "銘柄コードは英数字（12 文字まで）で入れてください。複数はカンマか空白で区切ります。": "Enter symbols of up to 12 letters or digits. Separate several with commas or spaces.", "一度に取り込めるのは 20 銘柄までです。": "You can fetch up to 20 symbols at once.", "複数の銘柄はカンマか空白で区切って入れます（20 銘柄まで）。分割調整済みの日足（配当なし）を、あなたの FMP コネクタで取ります。初回だけ許可の確認が出ます。": "Separate several symbols with commas or spaces (up to 20). Fetches split-adjusted daily bars (no dividends) through your FMP connector. You are asked for permission the first time.",
    "表示名は英数字（12 文字まで）にしてください。": "Use up to 12 letters or digits for the symbol.",
    "ファイルを選んでください。": "Choose a file.", "20 MB を超えています。": "The file is over 20 MB.",
    "同梱の銘柄と同じ名前は使えません。": "You cannot reuse a bundled symbol name.", "見出しに date,open,high,low,close が必要です。": "Headers must include date,open,high,low,close.",
    "使える行が 30 行未満でした。": "Fewer than 30 usable rows.", "データ行がありません": "No data rows", "このアプリのバックアップではありません": "This is not a backup from this app",
    "バックアップから復元しました": "Restored from backup",
    "FMP が応答しませんでした。少し待ってからもう一度押してください。": "FMP did not respond. Wait a moment and try again.",
    "FMP のこのツールは、このページからは使えません。": "This FMP tool is not available from this page.",
    "FMP のコネクタが複数あります。表示された選択画面でどれを使うか選んでください。": "There is more than one FMP connector. Choose one in the picker that appears.",
    "FMP の接続が切れています。claude.ai の設定 → コネクタで接続し直してください。": "The FMP connection has expired. Reconnect it in claude.ai Settings → Connectors.",
    "FMP を使うには許可が必要です。もう一度押すと確認が出ます。": "FMP needs your permission. Press again to see the prompt.",
    "FMP コネクタがつながっていません。claude.ai の設定 → コネクタを確認してください。": "The FMP connector is not connected. Check claude.ai Settings → Connectors.",
    "このページでは FMP の利用が許可されていません。": "This page is not allowed to use FMP.", "このページではコネクタを使えません。": "Connectors are not available on this page.",
    "想定外の形の応答でした": "Unexpected response format",
    "ファイルを保存できないため、内容をクリップボードにコピーしました": "Could not save a file, so the content was copied to the clipboard",
    "このページではファイルを書き出せませんでした": "This page could not export a file",
    // breadth
    "Market Breadth": "Market Breadth", "未取り込み": "Not imported", "取り込み済み": "Imported",
    "ブレドスを使うルールには、この CSV が必要です。公開 CSV を開いて保存し、ここで取り込んでください。このページは外部のサイトから直接データを取れません。": "Rules that use breadth need this CSV. Open the public CSV, save it, and import it here. This page cannot fetch data from other sites.",
    "market_breadth_data.csv を取り込む": "Import market_breadth_data.csv", "公開 CSV を開く": "Open the public CSV",
    "Date と Breadth_Index_Raw（または Breadth_50_Index_Raw）の列が見つかりません": "Could not find the Date and Breadth_Index_Raw (or Breadth_50_Index_Raw) columns",
    // storage panel
    "このブラウザの保存先": "Storage in this browser", "Ake に保存中": "Saving to Ake", "IndexedDB に保存中": "Saving to IndexedDB",
    "保存先を確認しています。その間も、同梱の株価でバックテストできます。": "Checking storage. You can backtest the bundled prices meanwhile.",
    "株価、ブレドス、保存した実験を、Parquet ファイル（OPFS）と Iceberg の目録（IndexedDB）として、このブラウザに保存しています。": "Prices, breadth and saved experiments are stored in this browser as Parquet files (OPFS) with an Iceberg catalog (IndexedDB).",
    "使用量": "Usage", "永続化": "Persistent", "あり": "Yes", "なし（容量が足りないとブラウザが消すことがあります）": "No (the browser may clear it when space runs low)", "テーブル": "Tables",
    "以前の保存データを移しています": "Moving earlier saved data", "移行待ち": "Pending move", "以前の Ake の読み込み": "Loading the earlier Ake", "以前のストアを開く処理": "Opening the earlier store", "以前のストアを閉じる処理": "Closing the earlier store", "ブラウザ": "Browser", "このページの住所": "Page address", "保存の記録": "Visit record", "確認した機能": "Feature checked", "詳細": "Details", "安全な接続": "Secure context", "保存の永続化の要求": "Persistent storage request",
    "許可": "Granted", "不許可": "Denied", "失敗": "Failed", "不明なブラウザ": "Unknown browser", "iOS / iPadOS の WebKit": "iOS / iPadOS WebKit",
    "ブラウザの機能が足りません": "This browser lacks required features", "Ake は Safari 27 以降が必要です。この WebKit では使えません": "Ake needs Safari 27 or later; it cannot run on this WebKit",
    "ほかのタブが使用中です": "Another tab is using it", "中断されました": "Aborted",
    // docs
    "データ": "Data",
    "株価は FMP の日足です。分割は調整済みで、配当は含みません。配当、再投資、現金の金利、税金は計算に入れていません。": "Prices are FMP daily bars, split-adjusted, without dividends. Dividends, reinvestment, interest on cash and taxes are not included.",
    "Market Breadth は、S&P 500 の構成銘柄のうち 50 日・200 日移動平均より上で引けた銘柄の割合です。現在の構成銘柄から計算しているため、生存者バイアスと先読みバイアスがあります。計算元は": "Market Breadth is the share of S&P 500 members that closed above their 50-day and 200-day moving averages. It is computed from today's members, so it has survivorship and look-ahead bias. Source:",
    "です。": ".", "CSV の見出しは": "CSV headers:", "約定と資金": "Fills and capital",
    "ロングか現金のどちらかです。保有中は資金をすべて使い、端数株も買えます。": "The strategy is either long or in cash. While invested it uses all capital and can buy fractional shares.",
    "終値でシグナルを判定し、1〜3 営業日後の始値で約定します。片道コストは約定額に掛けます。": "Signals use the close; orders fill at the open 1–3 trading days later. The one-way cost applies to each fill.",
    "期間の終わりに残った建玉は最後の終値で評価し、勝率と取引回数には含めません。": "A position still open at the end is valued at the last close and is not counted in win rate or trade count.",
    "SMA と RSI は、開始日より前の履歴も使って計算します。": "SMA and RSI use history from before the start date.",
    "移動平均クロス：短期 SMA が長期 SMA より上の間だけ保有します。": "SMA crossover: holds only while the short SMA is above the long SMA.",
    "RSI 逆張り：RSI が買いの値以下で買い、売りの値以上で売ります（Wilder 方式）。": "RSI mean reversion: buys at or below the buy level and sells at or above the sell level (Wilder's method).",
    "買い持ち：期間の最初の約定日に買い、最後まで持ちます。": "Buy & hold: buys on the first fill day and holds to the end.",
    "Market Breadth 50日・200日：割合が買いの値以上で買い、売りの値以下で売ります。": "Market Breadth 50-day / 200-day: buys when the share is at or above the buy level and sells at or below the sell level.",
    "Market Breadth 50日＋200日：両方が買いの値以上で買い、どちらかが売りの値以下で売ります。": "Market Breadth 50+200-day: buys when both are at or above the buy level and sells when either is at or below the sell level.",
    "指標の定義": "Metric definitions",
    "CAGR：実際の検証日数から年率にした成長率です。": "CAGR: growth rate annualized over the actual number of days tested.",
    "最大ドローダウン：初期資金を含む資産の最高値からの最大の下落率です。": "Max drawdown: the largest fall from a peak in equity, including the initial capital.",
    "シャープレシオ：日次リターンの平均を標本標準偏差で割り、√252 を掛けた値です。無リスク金利は 0％とします。": "Sharpe ratio: mean daily return divided by its sample standard deviation, times √252. The risk-free rate is 0%.",
    "勝率：決済した取引のうち、コスト控除後の損益がプラスだった割合です。": "Win rate: the share of closed trades with a positive P&L after costs.",
    "保有比率：検証期間のうち、株を持っていた日数の割合です。": "Time in market: the share of days in the period with a position.",
    "読み方の注意": "How to read the results",
    "1 銘柄ずつの検証です。期間全体の結果は、すべて検証に使ったデータの中での成績（インサンプル）です。": "Each test covers one symbol. Whole-period results are all in-sample.",
    "SMA の比較は、同じ期間で一番よい組み合わせを探すだけです。将来も同じ優位があることは確かめられません。": "The SMA grid only finds the best pair for the same period. It cannot show that the edge will last.",
    "投資の助言ではありません。過去の成績は将来を保証しません。": "This is not investment advice. Past results do not guarantee future results.",
    "参考：": "See also:", "保存の仕組み": "How storage works", "株価、ブレドス、保存した実験は": "Prices, breadth and saved experiments are stored in this browser with",
    "（時雨堂、Apache License 2.0）で、このブラウザの中に保存します。Parquet ファイルは OPFS に、Iceberg の目録は IndexedDB に入ります。": " (Shiguredo, Apache License 2.0). Parquet files go to OPFS and the Iceberg catalog to IndexedDB.",
    "保存先は見ている人のブラウザだけです。ブラウザのサイトデータを消すと消えます。": "Data is stored only in the viewer's own browser. Clearing the browser's site data deletes it.",
    "Ake は開発中のライブラリです（同梱版 2026.1.0-canary.6）。ライセンス文は": "Ake is still in development (bundled version 2026.1.0-canary.6). License text:",
    "Ake を起動できない端末では、ブラウザ標準の IndexedDB に保存します。": "Where Ake cannot start, data is stored in the browser's standard IndexedDB.",
    "ほかの銘柄を FMP から追加": "Add another symbol from FMP", "このブラウザに保存。ほかの端末とは同期しません": "Stored in this browser. Not synced to other devices", "TraderMonty Lab について": "About TraderMonty Lab", "この画面は TraderMonty Lab です。考え方は、オープンソースの": "This is TraderMonty Lab. Its methods come from the open-source", "に基づいています。": "project.", "表示": "Display", "上昇と下落の色": "Up and down colors", "緑と赤": "Green and red", "青とオレンジ（色の見分けにくさに配慮）": "Blue and orange (color-blind friendly)", "ブラウザの機能の確認結果": "Browser feature checks", "このブラウザは以前から IndexedDB に保存しています": "this browser already stores its data in IndexedDB", "このブラウザでは、以前から IndexedDB に株価、ブレドス、保存した実験を保存しています。データが見えなくならないよう、同じ保存先を使い続けます。": "This browser already keeps prices, breadth and saved experiments in IndexedDB. It keeps using the same storage so your data stays visible.", "Ake に保存したデータを開けませんでした。データを守るため、保存先は切り替えていません。ページを開き直してください": "Could not open the data saved in Ake. To protect it, storage was not switched. Reload the page", "Ake の起動": "Starting Ake", "IndexedDB の一覧": "Listing IndexedDB", "Ake が使えない理由を調べます。別の練習用の保存先で Ake の各手順を試すので、今のデータや保存先は変わりません。": "Find out why Ake cannot run. Each Ake step is tried in a separate test store, so your data and storage do not change.", "Ake を診断する": "Diagnose Ake", "保存先を Ake に移す": "Move storage to Ake", "Ake に移しました。IndexedDB の分は控えとして残しています": "Moved to Ake. The IndexedDB copy is kept as a backup", "確認した手順": "Step", "モジュール型 SharedWorker": "Module SharedWorker", "クラシック型 SharedWorker": "Classic SharedWorker", "専用 Worker": "Dedicated Worker", "SharedWorker 内の Web Locks": "Web Locks in a SharedWorker", "応答なし。Ake を専用 Worker で動かします": "no answer; Ake runs in a dedicated worker", "Ake の Worker": "Ake worker", "起動しませんでした": "did not start", "Worker 内の OPFS（フォルダ）": "OPFS in worker (directory)", "Worker 内の OPFS（ファイル作成）": "OPFS in worker (create file)", "Worker 内の OPFS（同期アクセス）": "OPFS in worker (sync access)", "ストアを開く": "Open a store", "書き込みと確定": "Write and commit", "読み出し": "Read", "Worker 内の IndexedDB": "IndexedDB in worker", "Worker 内の OPFS": "OPFS in worker", "Worker 内の Web Locks": "Web Locks in worker", "Worker 内の WebAssembly": "WebAssembly in worker", "Worker 内の Promise.withResolvers": "Promise.withResolvers in worker", "ありません": "missing", "Ake の読み込み": "Loading Ake", "テーブルの登録": "Registering tables", "Ake のストアを開く処理": "Opening the Ake store", "保存データの読み込み": "Reading saved data", "IndexedDB を開く処理": "Opening IndexedDB", "キーボード": "Keyboard", "バックテストを実行（Windows は Ctrl＋Enter）": "Run the backtest (Ctrl+Enter on Windows)", "上のタブを切り替え": "Switch the top tabs",
    "グラフにフォーカスがあるとき、日付を動かす": "Move the date when a chart has focus", "株価ライブラリの銘柄コード欄へ移動": "Jump to the symbol field in the price library",
  };
  const ERR = { "Ake を起動できませんでした": "Could not start Ake", "Ake に移せませんでした": "Could not move to Ake", "保存できませんでした": "Could not save", "取り込めませんでした": "Could not import", "取得できませんでした": "Could not fetch", "削除できませんでした": "Could not delete", "削除を保存できませんでした": "Could not save the deletion", "復元できませんでした": "Could not restore", "保存に失敗しました": "Save failed" };
  const title = (s) => s.replace(/Breadth 50\+200日/g, "Breadth 50+200d").replace(/Breadth 50日/g, "Breadth 50d").replace(/Breadth 200日/g, "Breadth 200d").replace(/買い持ち/g, "Buy & hold").replace(/（/g, " (").replace(/）/g, ")");
  const lagEn = (l) => (l === "翌営業日" ? "next-day" : l.replace("営業日後", "-day-later"));
  const R = [
    [/^(\d{4}-\d\d-\d\d \d\d:\d\d) から (\d+) 回目の表示$/, (m) => `View ${m[2]} since ${m[1]}`],
    [/^記録できません（(.*)）$/, (m) => `Cannot record (${m[1]})`],
    [/^以前の保存データを移せませんでした。次に開いたときにもう一度試します：(.*)$/, (m) => `Could not move earlier saved data. It will be tried again next time: ${m[1]}`],
    [/^以前の保存データをまだ移せていません（(.*)）。以前のデータは消えていません。次に開いたときにもう一度試します。$/, (m) => `Earlier saved data has not been moved yet (${m[1]}). It is still there and will be tried again next time.`],
    [/^以前の保存データ（(\d+) 銘柄、実験など (\d+) 件）を新しい保存形式に移しました$/, (m) => `Moved earlier saved data (${m[1]} symbols, ${m[2]} saved items) to the new storage format`],
    [/^ブレドスを読み込めませんでした：(.*)$/, (m) => "Could not load breadth: " + m[1]],
    [/^(.+)（(\d+)\/(\d+)）$/, (m) => `${tr(m[1])} (${m[2]}/${m[3]})`],
    [/^買い持ち (.+?) · 差$/, (m) => `Buy & hold ${m[1]} · diff`],
    [/^買い持ち (\S+)$/, (m) => `Buy & hold ${m[1]}`],
    [/^決済 (\d+) 回$/, (m) => `${m[1]} closed trade${m[1] === "1" ? "" : "s"}`],
    [/^決済 (\d+) 回の合計$/, (m) => `Total of ${m[1]} closed trades`],
    [/^決済した取引は (\d+) 回です。回数が少ないので、勝率とシャープレシオはぶれやすい数字です。$/, (m) => `${m[1] === "0" ? "No closed trades" : m[1] === "1" ? "Only 1 closed trade" : `Only ${m[1]} closed trades`}. With so few, win rate and Sharpe ratio are unstable.`],
    [/^CAGR (\S+)（1 年未満は年率にすると大きく振れます）$/, (m) => `CAGR ${m[1]} (annualizing under one year swings widely)`],
    [/^(\S+) の配当の履歴を取り込めていないため、配当なしで計算しています。株価ライブラリで FMP から取り込み直すと配当込みになります。$/, (m) => `No dividend history for ${m[1]}, so this run excludes dividends. Fetch it again from FMP in the Price library to include them.`],
    [/^配当・分配金を (\d+) 回受け取り、その日の終値で再投資しています（合計 (.+)、税金は含めていません）。$/, (m) => `Received ${m[1]} dividend payments, reinvested at that day's close (total ${m[2]}, before taxes).`],
    [/^(\S+) の配当の履歴を取得中…$/, (m) => `Fetching dividend history for ${m[1]}…`],
    [/^(\S+) は配当調整済みの価格なので、配当は値動きに含まれています。二重に足さないよう、配当は追加していません。$/, (m) => `${m[1]} uses dividend-adjusted prices, which already include dividends, so none are added again.`],
    [/^(\S+) は価格の基準が不明な CSV なので、配当は足していません。株価ライブラリで基準を「価格のみ」にして配当の履歴を取り込むと配当込みになります。$/, (m) => `${m[1]} is a CSV with an unknown price basis, so no dividends are added. Mark it as price-only in the Price library and load its dividend history to include them.`],
    [/^株を持っていたのは期間の (.+) です。現金の金利は計算に入れていません。$/, (m) => `Invested ${m[1]} of the time. Interest on cash is not included.`],
    [/^ブレドスのデータは (\S+) からです。それより前は現金のままなので、期間を合わせると比べやすくなります。$/, (m) => `Breadth data starts on ${m[1]}. Before that the strategy stays in cash, so match the period for a fair comparison.`],
    [/^(\S+) 〜 (\S+) · (翌営業日|\d営業日後)の始値で約定 · 片道 (.+) bps · 初期資金 ([^ ]+)(?: · (配当込み|配当なし))?(?: · 買い持ちは(翌営業日|同じ日)に買う)?$/, (m) => `${m[1]} – ${m[2]} · ${lagEn(m[3])} open fill · ${m[4]} bps one-way · capital ${m[5]}` + (m[6] ? (m[6] === "配当込み" ? " · dividends included" : " · no dividends") : "") + (m[7] ? ` · buy & hold buys ${m[7] === "翌営業日" ? "the next trading day" : "with the same delay"}` : "")],
    [/^(\S+) · (\S+) 〜 (\S+) の移動平均クロス。各マスは CAGR、買い持ちとの差、最大ドローダウン、シャープレシオです。買い持ちは CAGR (.+)、最大ドローダウン (.+)。$/, (m) => `${m[1]} · SMA crossover, ${m[2]} – ${m[3]}. Each cell shows CAGR, the difference from buy & hold, max drawdown and Sharpe ratio. Buy & hold: CAGR ${m[4]}, max drawdown ${m[5]}.`],
    [/^(\S+) 〜 (\S+)$/, (m) => `${m[1]} – ${m[2]}`],
    [/^· (\d+) 銘柄$/, (m) => `· ${m[1]} symbols`], [/^· (\d+) 件$/, (m) => `· ${m[1]} saved`],
    [/^(\d+) 日$/, (m) => `${m[1]} d`],
    [/^(\d{4})年(\d{1,2})月(\d{1,2})日 (\d{1,2}:\d{2})$/, (m) => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")} ${m[4]}`],
    [/^(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}:\d{2}):\d{2}$/, (m) => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")} ${m[4]}`],
    [/^(.+) を削除しました$/, (m) => `Deleted ${m[1]}`], [/^(.+) を削除$/, (m) => `Delete ${m[1]}`],
    [/^(\S+) を保存中$/, (m) => `Saving ${m[1]}`], [/^(\S+) の保存$/, (m) => `saving ${m[1]}`],
    [/^(\S+) を FMP から取得中…$/, (m) => `Fetching ${m[1]} from FMP…`],
    [/^(\S+) に (\d+) 日分を追加しました$/, (m) => `Added ${m[2]} days to ${m[1]}`],
    [/^(\S+)：(\S+) 〜 (\S+) を取得中（ここまで (\S+) 日分）$/, (m) => `${m[1]}: fetching ${m[2]} – ${m[3]} (${m[4]} days so far)`],
    [/^(\S+)：(\S+) 日分を保存中…$/, (m) => `${m[1]}: saving ${m[2]} days…`],
    [/^(\S+)：(\S+) 〜 (\S+) の (\S+) 日分を取り込みました(（(.+) に保存済み）|（保存できなかったため、このタブの間だけ使えます）)。(バックテストの銘柄に追加しています。)?$/, (m) => `${m[1]}: imported ${m[4]} days, ${m[2]} – ${m[3]}${m[6] ? ` (saved to ${m[6]})` : " (could not be saved, so it lasts only while this tab is open)"}.${m[7] ? " Added to the backtest symbols." : ""}`],
    [/^(\S+)：(\S+) のデータが見つかりませんでした。銘柄コードを確かめてください。$/, (m) => `${m[1]}: no data found for ${m[2]}. Check the symbol.`],
    [/^(\S+) のデータが見つかりませんでした。銘柄コードを確かめてください。$/, (m) => `No data found for ${m[1]}. Check the symbol.`],
    [/^(\S+) は (\d+) 日分しかありませんでした。30 日分以上が必要です。$/, (m) => `${m[1]} has only ${m[2]} days. At least 30 are needed.`],
    [/^([^：\s]+)：(.+)$/, (m) => (J.test(m[1]) ? null : `${m[1]}: ${tr(m[2])}`)],
    [/^想定外の形の応答でした（(.*)）$/, (m) => `Unexpected response format (${m[1]})`],
    [/^(\S+) のデータがありません$/, (m) => `No data for ${m[1]}`],
    [/^(\S+) 行を取り込みました(（読めなかった行 (\d+)）)?。$/, (m) => `Imported ${m[1]} rows${m[3] ? ` (${m[3]} unreadable rows skipped)` : ""}.`],
    [/^(\S+) 日分（(\S+) 〜 (\S+)）を取り込み済みです。(このブラウザに保存しています。|保存できないため、このタブを閉じると消えます。)$/, (m) => `${m[1]} days imported (${m[2]} – ${m[3]}). ${m[4].startsWith("この") ? "Saved in this browser." : "Not saved; it disappears when the tab closes."}`],
    [/^ブレドスを (\S+) 日分取り込みました$/, (m) => `Imported ${m[1]} days of breadth`],
    [/^実験を保存しました（(.+)）$/, (m) => `Experiment saved (${m[1]})`],
    [/^「(.+)」に合う銘柄はありません$/, (m) => `No symbols match “${m[1]}”`],
    [/^FMP（同梱、(\S+) まで）$/, (m) => `FMP (bundled, through ${m[1]})`], [/^FMP（(\S+) 取得）$/, (m) => `FMP (fetched ${m[1]})`], [/^FMP（(\S+) まで）$/, (m) => `FMP (through ${m[1]})`],
    [/^CSV（(.+)）$/, (m) => `CSV (${m[1]})`],
    [/^(\S+) · RSI (\d+)（(.+)）$/, (m) => `${m[1]} · RSI ${m[2]} (${m[3]})`],
    [/^(\S+) · (.*(買い持ち|Breadth).*)$/, (m) => `${m[1]} · ${title(m[2])}`],
    [/^取り込んだ銘柄（(\d+)）$/, (m) => `Imported (${m[1]})`],
    [/^([A-Z0-9.\-^]+) (\S+) · 差$/, (m) => `${m[1]} ${m[2]} · diff`],
    [/^([A-Z0-9.\-^]+)　(.+)$/, (m) => `${m[1]}　${tr(m[2])}`],
    [/^Ake に保存したデータを開けませんでした。理由：(.+)。データを守るため、保存先は切り替えていません$/, (m) => `Could not open the data saved in Ake. Reason: ${tr(m[1])}. Storage was not switched, to protect your data`],
    [/^(.+)（未保存）$/, (m) => `${m[1]} (unsaved)`],
    [/^ルールを保存しました（(.+)）$/, (m) => `Rule saved (${m[1]})`],
    [/^ルールを組み立てられませんでした：(.+)$/, (m) => `Could not build the rule: ${m[1]}`],
    [/^ルールを保存できませんでした：(.+)$/, (m) => `Could not save the rule: ${m[1]}`],
    [/^(\S+) の買い持ち$/, (m) => `${m[1]} buy & hold`],
    [/^(\d+) 銘柄中 (\d+) 銘柄を取り込みました。$/, (m) => `Fetched ${m[2]} of ${m[1]} symbols.`],
    [/^(.+?) · (Mozilla.*)$/, (m) => `${tr(m[1])} · ${m[2]}`],
    [/^iOS \/ iPadOS の WebKit(（(.+)）)?$/, (m) => `iOS / iPadOS WebKit${m[2] ? ` (${m[2].replace("相当", "equivalent").replace("Safari", "Safari")})` : ""}`],
    [/^(.+) が (\d+) 秒たっても終わりません$/, (m) => `${tr(m[1])} did not finish within ${m[2]} s`],
    [/^Ake を起動できなかったため（(.*)）、ブラウザ標準の IndexedDB に保存しています。取り込んだ銘柄、ブレドス、保存した実験は、タブを閉じても残ります。Ake の対応ブラウザは Chrome の最新版と Safari 27 以降です。$/, (m) => `Ake could not start (${tr(m[1])}), so data is stored in the browser's standard IndexedDB. Imported symbols, breadth and saved experiments stay after the tab closes. Ake supports the latest Chrome and Safari 27 or later.`],
    [/^このブラウザでは保存先を開けませんでした（(.*)）。保存なしで動いているので、取り込んだ銘柄や保存した実験はタブを閉じると消えます。「バックアップを書き出す」で手元に残せます。$/, (m) => `Storage could not be opened in this browser (${tr(m[1])}). The app runs without storage, so imported symbols and saved experiments disappear when the tab closes. Use Backup to keep a copy.`],
    [/^起動しましたが「(.+)」で止まりました$/, (m) => `started, but hung at “${tr(m[1])}”`], [/^([^：]+)：(.+) を確認中…$/, (m) => `${tr(m[1])}: checking ${tr(m[2])}…`], [/^(.+) がありません$/, (m) => `${m[1]} is missing`],
    [/^(\S+) を確認中…$/, (m) => `Checking ${tr(m[1])}…`], [/^(\d+) 行$/, (m) => `${m[1]} rows`], [/^(\d+) 秒で終わりませんでした$/, (m) => `did not finish in ${m[1]} s`],
    [/^(\S+) ms$/, (m) => `${m[1]} ms`],
    [/^(.+?) · (\d+) ms$/, (m) => `${tr(m[1])} · ${m[2]} ms`],
    [/^v(\S+)、$/, (m) => `v${m[1]}, `],
  ];
  const ERRK = Object.keys(ERR).join("|"), ERR_RE = new RegExp(`^(${ERRK})：(.*)$`);
  function tr(s) {
    if (!s || !J.test(s)) return s;
    if (E[s] != null) return E[s];
    const m0 = s.match(ERR_RE); if (m0) return `${ERR[m0[1]]}: ${tr(m0[2])}`;
    for (const [re, f] of R) { const m = s.match(re); if (m) { const r = f(m); if (r != null) return r; } }
    return s;
  }
  const ATTRS = ["placeholder", "aria-label", "title", "data-l", "label"];
  const orig = new WeakMap();
  let lang = "ja", busy = false;
  const skip = (n) => { const e = n.nodeType === 1 ? n : n.parentNode; return !e || !!e.closest("script,style,[data-noi18n]"); };
  function doText(n) {
    const v = n.nodeValue; if (!v || !J.test(v) || skip(n)) return;
    const t = v.trim(), out = tr(t); if (out === t) return;
    orig.set(n, { ja: v, en: v.replace(t, out) }); n.nodeValue = v.replace(t, out);
  }
  function doEl(el) {
    if (skip(el)) return;
    for (const a of ATTRS) { const v = el.getAttribute(a); if (v && J.test(v)) { const o = tr(v); if (o !== v) { el.setAttribute("data-ja-" + a, v); el.setAttribute(a, o); } } }
  }
  function walk(root) {
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1) return;
    doEl(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT); let n;
    while ((n = w.nextNode())) n.nodeType === 3 ? doText(n) : doEl(n);
  }
  function revert() {
    const w = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT); let n;
    while ((n = w.nextNode())) {
      if (n.nodeType === 3) { const o = orig.get(n); if (o && n.nodeValue === o.en) n.nodeValue = o.ja; orig.delete(n); }
      else for (const a of ATTRS) { const v = n.getAttribute("data-ja-" + a); if (v != null) { n.setAttribute(a, v); n.removeAttribute("data-ja-" + a); } }
    }
  }
  const mo = new MutationObserver((list) => {
    if (lang !== "en" || busy) return; busy = true;
    try { for (const r of list) { if (r.type === "childList") r.addedNodes.forEach(walk); else if (r.type === "characterData") doText(r.target); else if (r.type === "attributes") doEl(r.target); } }
    finally { busy = false; }
  });
  function setLang(l, save) {
    lang = l === "en" ? "en" : "ja";
    document.documentElement.lang = lang;
    document.title = "TraderMonty Lab";
    if (save) try { localStorage.setItem("cts-lang", lang); } catch { }
    for (const x of document.querySelectorAll('input[name="lang"]')) x.checked = x.value === lang;
    if (lang === "en") walk(document.documentElement); else revert();
    document.dispatchEvent(new CustomEvent("langchange", { detail: lang }));
  }
  window.I18N = { tr: (s) => (lang === "en" ? tr(s) : s), get lang() { return lang; }, setLang, missing() { const out = new Set(); const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (J.test(n.nodeValue) && !skip(n)) out.add(n.nodeValue.trim()); for (const el of document.querySelectorAll("[placeholder],[aria-label],[title],[data-l],[label]")) for (const a of ATTRS) { const v = el.getAttribute(a); if (v && J.test(v) && !skip(el)) out.add("@" + v); } return [...out]; } };
  function start() {
    mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    for (const x of document.querySelectorAll('input[name="lang"]')) x.addEventListener("change", () => x.checked && setLang(x.value, true));
    let l = null;
    try { l = new URLSearchParams(location.search).get("lang"); } catch { }
    if (!l) try { l = localStorage.getItem("cts-lang"); } catch { }
    if (!l) l = /^ja\b/i.test(navigator.language || "ja") ? "ja" : "en";
    setLang(l, false);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
