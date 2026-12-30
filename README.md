# yomifuda-tts

日本語の Web ページに、**書き手が確かめた読み**で読み上げる機能を足すツールです。
2 つの読み手（読みを推定するプログラムの chibi-yomi と Mecari）に同じ文章を読ませ、読みが食い違った文だけを、公開の前に書き手に見せます。読みが一致した文は、書き手が直さなければ、その読みを使います。
決まった読みは文章と一緒に配ります。読者のブラウザーが読み込むモデルは声のモデルだけで、その場で音声を合成します。

> [!NOTE]
> これは [chibi-tts](https://github.com/simulacra-inc/chibi-tts) を土台にした、**非公式の派生**です。
> Simulacra Inc.（chibi-tts の作者）や Google（Mecari の作者）が作ったものではなく、関係も承認もありません。
> 土台のプログラムとモデルは、改造せずに使っています。くわしくは[出典と敬意](#出典と敬意)をご覧ください。

[デモを動かす](#デモを動かす) · [自分のページに足す](#自分のページに足す) · [どう働くか](#どう働くか) · [測った結果](#測った結果) · [できないこと](#できないこと) · [出典と敬意](#出典と敬意) · [ライセンス](#ライセンス)

くわしい文書：[ブログに組み込む](docs/blog.md) · [読みの直し方と書き方](docs/readings.md) · [測定の結果と測り直し方](docs/evaluation.md)

## なぜ「確かめた読み」なのか

「人気のない道を歩いて、市場へ行きました。」という文の「人気」は、ニンキともヒトケとも読めます。「市場」も、イチバともシジョウとも読めます。
どちらが正しいかは、書いた人なら分かります。けれども自動の読み上げは、ときどき違うほうを選びます。書き手がそれに気付くのは難しいものです。

全部の文を聴いて確かめるのは大変なので、このツールは疑わしい文を絞って見せます。流れは次のとおりです。

1. **check**：2 つの読み手で文章を読み、食い違った文を「確認待ち」にします。
2. **review**：確認待ちの文だけを画面に出します。読みを選ぶか直して、声で聴いて決めます。
3. **publish**：読みがすべて決まっていれば、読者に配るファイルを書き出します。
4. ページに 2 行を足して、読みのファイルと一緒に公開します。

読み上げを [1 つの MP3 に書き出して配る](#mp3-で配るとき)こともできます。

![確認画面。「人気のない道を歩いて、市場へ行きました。」に、Mecari の「ヒトケ……シジョー」と chibi-yomi の「ニンキ……イチバ」という 2 つの読みが並び、違う所に色が付いている](docs/review.png)

読者のページでは、ボタンを押すと読み上げが始まり、読んでいる文に色が付きます。始めた後は、記事の文を押すと、そこから読みます。押されるまでは、読みのファイルも声のモデルも読み込みません。

![読者のページ。「一時停止」のボタン、「文を押すと、そこから読みます」の案内、「3 / 77 文」の表示、「声」「高さ」「速さ」の欄があり、本文の読んでいる文に色が付いている](docs/reading.png)

## デモを動かす

実際の記事 3 本（随筆、技術ブログ、オープンソースの手引き）を、確かめた読みで読み上げます。
Chrome や Edge などの Chromium 系のブラウザーか、Firefox、Safari で次の URL を開いてください。記事を選んで「読み上げる」を押すだけで聴けます。

**<https://b16b1rd.github.io/yomifuda-tts/>**

ページの初めでは、「人気のない道を歩いて、市場へ行きました。」を 3 つの読みで聴き比べられます。
chibi-yomi と Mecari が自動で付けた読みは、それぞれ違う語を間違えます。3 つ目は、書き手が確かめた読みです。

声のモデル（3.1 MB）は、初めて押したときに読み込みます。
記事のページでは、「声」の欄で `mio` か `yamato` を選べます。「高さ」の欄は 6 段、「速さ」の欄は 5 段です。どれも読み上げの途中で変えられます。

### 手元で動かす

用意するものは、Git と [Node.js](https://nodejs.org/) 22 以上、Chromium 系のブラウザーか Firefox です。

```sh
git clone https://github.com/B16B1RD/yomifuda-tts.git
cd yomifuda-tts
npm ci
npm run demo
```

1. `デモ: http://127.0.0.1:…/` と出たら、その URL をブラウザーで開きます。
2. 記事を選びます。
3. 「読み上げる」を押します。
4. 終わるときは Ctrl+C を押します。

初めの 1 回だけ、声のモデル（3.1 MB）を huggingface.co からダウンロードします。モデルの保存先は `~/.cache/yomifuda-tts/models` です
（環境変数 `XDG_CACHE_HOME` があれば、その下の `yomifuda-tts/models`）。不要になったら、このディレクトリごと消せます。
デモの記事は読みがもう決まっているので、読み手のモデルはダウンロードしません。
「429 Too Many Requests」などと出てダウンロードできなかったときは、少し待ってから、もう一度実行してください。

公開しているデモは、`npm run demo:build` が `out/site/` に作るファイルを、main に push するたびに GitHub Pages へ出したものです。

`npm ci` の終わりに、linkedom が使う domutils について脆弱性の警告が出ます（2026 年 12 月の時点）。入れ子が極端に深い HTML や要素が極端に多く並ぶ HTML で、処理が遅くなったり止まったりするものです。
書き手が自分の HTML を読むときにだけ使い、読者には配らないので、そのままにしています。
`npm audit fix --force` は実行しないでください。linkedom が古いバージョンに変わり、check が動かなくなります。他人の作った HTML を check にかけるときは、気を付けてください。

## 自分のページに足す

[npm](https://www.npmjs.com/package/yomifuda-tts) で公開しているので、`npx` で動かせます。clone は不要です。
用意するものは、[Node.js](https://nodejs.org/) 22 以上と、Chromium 系のブラウザーか Firefox です。

ページはどこに置いてあってもかまいません。この節の例では、`my-site` というディレクトリに `article.html` を置きます。コマンドは、どれも `my-site` の中で実行します。

この節の手順は、手で書いた HTML を 1 ページずつ扱うものです。Astro などで作るブログでは、[ブログに組み込む](docs/blog.md)の手順を使ってください。サイトを作り直すと HTML の隣に置いた読みは消えるので、読みを原稿の側に置き、全部の記事をまとめて確認します。

### 1. ページに 2 行を足す

`<script>` と `<yomifuda-player>` の 2 行を足します。読ませたい範囲の要素には `id` を付けます。次の内容を `my-site/article.html` に置くと、このまま試せます。

```html
<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>週末の散歩</title>
<script type="module" src="./yomifuda/yomifuda.mjs"></script>
</head>
<body>
<yomifuda-player for="article" readings="article.yomi.json" voice="mio"></yomifuda-player>
<article id="article">
<h1>週末の散歩</h1>
<p>今日はいい天気です。人気のない道を歩いて、市場へ行きました。</p>
</article>
</body>
</html>
```

| 属性 | 意味 |
|---|---|
| `for` | 読み上げる範囲の `id` |
| `readings` | 読みのファイルの場所。ページからの相対パスで書きます。次の check が作ります |
| `voice` | 声。`mio` か `yamato`。省くと `yamato`。読み上げの途中で変えると、いまの文の頭から新しい声で読み直します |
| `speed` | 速さ。省くと 1 で、1.2 なら少し速くなります。途中で変えると、いまの文の頭から新しい速さで読み直します。1.5 から上では、[言葉が崩れます](#できないこと) |
| `pitch` | 声の高さ。省くと 1 で、0.8 なら元の 8 割の高さに下がります。話す速さは変わりません。途中で変えると、いまの文の頭から新しい高さで読み直します |

`<yomifuda-player>` は、1 つのページに 1 つだけ置けます。

読者は、読み上げの途中か一時停止中に記事の文を押すと、その文から聴けます。このための設定は不要です。
次のときは、押しても読む所は変わりません。

- リンクやボタンなど、押したときの働きがほかにある所を押したとき
- 文字を選んだとき
- 文のない余白を押したとき
- ページのスクリプトが、クリックを `preventDefault()` で止めたとき

[文章を直した](#文章を直したとき)後に読みのファイルを置き換え忘れると、読みの無い文が残ることがあります。その文を押すと、次の、読みのある文から読みます。

### 2. 疑わしい文を選び出す（check）

```sh
npx yomifuda-tts check article.html
```

初めて実行するときと、新しいバージョンが出た後に実行するときは、npx が `Ok to proceed? (y)` と確認します。`y` を入力して進みます。

初めの 1 回だけ、2 つの読み手のモデル（合わせて 32.3 MB）を huggingface.co からダウンロードします。上の例では、次のように出ます。

```text
全 3 文、変わらない 0、一致 2、確認待ち 1

人気のない道を歩いて、市場へ行きました。
  chibi-yomi  ニンキノ/ナ'イ/ミチヲ/アル'イテ_イ'チバエ/イキマ'シタ。
  Mecari      ヒトケノナ'イ/ミチオ/アル'イテ_シジョーエ/イキマ'シタ。

確認待ちの文の読みを決めてください: yomifuda review article.html
```

読みは `article.yomi.json` に書かれます。1 文が 1 行なので、Git で管理すると、変わった読みが差分で分かります。
なお、表示に出てくる `yomifuda …` は、`npx yomifuda-tts …` のことです。

「429 Too Many Requests」と出たときの対処、モデルの保存先と消し方、他人の作った HTML を check にかけるときの注意は、[手元で動かす](#手元で動かす)にあります。

### 3. 読みを決める（review）

```sh
npx yomifuda-tts review article.html
```

出てきた URL をブラウザーで開きます。この画面は、自分のパソコンの中だけで動きます。確認待ちの文ごとに、次のように決めます。

1. 2 つの読みのどちらかを選ぶか、欄の中を直します。
2. 「この読みを聴く」を押して確かめます。
3. 「この読みで決める」を押します。

読みは、カタカナで聞こえるとおりに書きます。`ー` は伸ばす音、`'` は声が下がる所です。`/` は句の境、`_` は休みを表します。くわしくは[読みの書き方](docs/readings.md#読みの書き方)をご覧ください。
check で出た例の文は、2 つの読みが半分ずつ正しいので、欄を次のように直します。

```text
ヒトケノナ'イ/ミチオ/アル'イテ_イ'チバエ/イキマ'シタ。
```

決めるたびに `article.yomi.json` に保存されます。全部決まったら、Ctrl+C で止めます。

2 つの読み手が**同じ間違い**をした文は、確認待ちに出てきません。「すべての文を出す」にすると、一致した文も聴いて直せます。大事な記事では、一度通して聴くことを勧めます。

### 4. 配るファイルを書き出す（publish）

```sh
npx yomifuda-tts publish article.html yomifuda
```

`yomifuda/` に、読み上げのプログラムと声のモデルが置かれます（25 個、合わせて約 3.6 MB）。
決まっていない文が残っていると、その文を並べて止まり、何も書きません。

### 5. 手元で確かめて公開する

ファイルを直接開く（`file://`）と動かないので、手元でも Web サーバーを通して見ます。Python があれば、次の 1 行で足ります。

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

1. ブラウザーで `http://127.0.0.1:8000/article.html` を開きます。
2. 「読み上げる」を押して確かめます。
3. よければ、`article.html`・`article.yomi.json`・`yomifuda/` の 3 つを、同じ並びのままサイトに置きます。

同じ `yomifuda/` は、いくつものページから使えます。

公開する場所には、次の決まりがあります。

- **https が必要です。** http のままで動くのは、localhost と 127.0.0.1 だけです。
- **`.mjs` を JavaScript の MIME タイプ（`text/javascript`）で返すサーバーが必要です。** 違う MIME タイプで返ると、ボタンが出ません。
- **Content-Security-Policy を使っているなら、WebAssembly の許可が必要です。** 次の指定で動くことを確かめました。
  `'unsafe-inline'` はボタンの見た目のためで、無くても読み上げはできます。

  ```text
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'
  ```

読み上げが動くことは、Playwright の Linux 用の Chromium・Firefox・WebKit（Safari のもとになっているエンジン）と、Safari、iPhone で確かめました。iPad と Android では確かめていません。

### MP3 で配るとき

読み上げの全体を 1 つの MP3 に書き出せます。記事に置く `<audio>`、ダウンロード、ポッドキャストなどに使えます。読者のブラウザーでは、音声を合成しません。
check と review で読みを決めてから実行します。publish は、MP3 だけを配るなら要りません。

```sh
npx yomifuda-tts mp3 article.html article.mp3
```

上の例のページでは、次のように出ます。

```text
3 文を合成しています。
article.mp3 に書き出しました（3 文、7 秒、0.06 MB）。
ページに置くなら、次の行を足してください。
<audio controls src="./article.mp3"></audio>
```

最後の行をページの聴かせたい所に足し、`article.mp3` をページと一緒にサイトに置きます。

- **声・速さ・高さ**：`<yomifuda-player>` の `voice`・`speed`・`pitch` のとおりに話します。
- **決まっていない文**：1 つでも残っていると、publish と同じようにその文を並べて止まり、何も書きません。
- **大きさ**：64 kbps なので、1 分で約 0.48 MB です。デモの「茶わんの湯」（10 分 54 秒）は 5.23 MB になりました。
- **MP3 だけを配るとき**：ページの `<script>` の行と、`article.yomi.json`・`yomifuda/` の公開は不要です。`<yomifuda-player>` の行は、mp3 が声などの設定を調べるのに使うので残してください。`<script>` の行が無ければ、読者のページには何も出ません。
- **付かないもの**：曲名などの情報（ID3 タグ）と、文ごとの頭出しは付きません。読んでいる文に色を付けることもできません。

文章・読み・声の設定を変えたら、MP3 を作り直します。文章・ルビ・語の読みのファイルを直したときは、check からやり直します。review で読みを決め直したときと、声の設定だけを変えたときは、mp3 だけで足ります。できたファイルで、前の MP3 を置き換えてください。

書き出した MP3 が `<audio>` で再生できることは、Playwright の Linux 用の Chromium・Firefox・WebKit で確かめました。Safari そのものと、iPhone や iPad では確かめていません。
再生の位置を動かすには、Range リクエスト（ファイルの一部だけを返すこと）に対応したサーバーが必要です。[手元で確かめる](#5-手元で確かめて公開する)ときの `python3 -m http.server` は対応していないので、Chromium では、位置を動かすと初めに戻ります。

### 文章を直したとき

1. もう一度 check を実行します。
2. 確認待ちが出たら、review で決めます。
3. publish をもう一度実行して、すべて決まっていることを確かめます。
4. ページと `article.yomi.json` を一緒に置き換えます。MP3 も配っているなら、[書き出し直して](#mp3-で配るとき)置き換えます。

ページだけを置き換えると、読みのファイルに無い文は、読み上げのときに飛ばされます。推測の読みでは読みません。

review を開いたまま check を実行してもかまいませんが、**check が終わるまでは読みを決めないでください**。check が保存する一瞬と重なると、その読みは知らせもなく失われます。

check で読み直されるのは、変わった文・新しい文・まだ決めていない文と、2 つの読みが一致した文のうち、語の読みやルビが変わったものです。どれにも当たらない文の読みは、そのまま残ります。
自分で読みを決めた文を直したときや消したときの動きは、[文章を直したとき](docs/readings.md#文章を直したとき)で例を使って説明しています。

### 同じ語が何度も出るとき

語の読みを一度決めれば、その語のある文に使われます。ただし、自分で読みを決めた文では、後から語の読みやルビを足しても決めた読みのほうを使います。
決め方は 2 つあります。

- **語の読みのファイル**：ページと同じディレクトリの `yomifuda.words.tsv` に、語と読みを書きます。[ブログに組み込んだ](docs/blog.md)ときは、サイト全体で 1 つのファイルを使います。review の画面の「語」と「読み」の欄からも足せます。
- **ルビ**：`<ruby>心<rt>しん</rt></ruby>` のように、カナのルビが付いた語は、その文ではルビのとおりに読みます。語の読みのファイルより優先します。

ファイルの書式と、「5kg」の kg のように語の読みでは決まらない単位の説明は、[語の読みとルビ](docs/readings.md#語の読みとルビ)にあります。

### 読ませたくない所があるとき

読ませたくない所には、`data-yomifuda-skip` を付けてください。
`<pre>` や `<button>` のように、付けなくても読まないものもあります。一覧は[読まない所](docs/readings.md#読まない所)にあります。

## どう働くか

**食い違いで絞る。** [chibi-yomi](https://github.com/simulacra-inc/chibi-yomi) と [Mecari](https://github.com/google/mecari) は、作った人も作り方も違う読み手です。
同じ文を両方に読ませます。音が違えば、どちらかが間違っているか、読み方がいくつもある文です。その文だけを書き手に見せます。
音が同じなら、確かめたことにして chibi-yomi の読みを使います。
比べるのは音だけです。「トウキョウ」と「トーキョー」のような書き方の違いと、アクセントの違いは数えません。

**読みを文章と一緒に配る。** 読みのファイルには、文と読みの組が、文章の順に入っています。
読者のブラウザーは、ページの文章を同じ規則で文に切り、同じ文の読みを探します。文が 1 文字でも違えば使いません。

**読者は声だけを読み込む。** 読みはもう決まっているので、読者のブラウザーは 2 つの読み手を読み込みません。
chibi-tts は「どう読むか」と「音声の合成」が分かれていて、読みを外から渡せます。このツールは、その仕組みをそのまま使っています。
音声はブラウザーの中で合成するので、文章や音声をサーバーに送ることはありません。

## 測った結果

ここの数字は、このリポジトリのスクリプトで測ったものです。表・数字を読むときの注意・測り直し方は、[測定の結果と測り直し方](docs/evaluation.md)にあります。

- **食い違いで見つけられる誤読の割合**：正しい読みの分かっている 2 つのコーパス（文を集めた資料）を使い、chibi-yomi の誤読のうち、食い違いで見つかった割合を測りました。JSUT の 1000 文では 79.4%、ITA の 424 文では 100% でした。
- **実際の記事 3 本**：デモの 3 本では、誤読のある 65 文のうち 57 文を見つけ、8 文を見逃しました。誤読かどうかは、Claude（AI）が 1 文ずつ読んで判定しました。人が聴いて確かめたものではありません。
- **書き手が確かめる文の数**：同じ 3 本をそのまま check すると、77 文のうち 14 文、122 文のうち 60 文、112 文のうち 17 文が確認待ちになりました。ルビと語の読みを使うと、10 文、11 文、15 文に減りました。語の読みは、この 3 本に合わせて決めたものです。
- **初めて押したときに読み込む量**：デモの 3 本では 3381.2〜3398.0 kB でした。ほとんどは声のモデル（3100.1 kB）です。大きさは、圧縮をしない配信でのものです。

## できないこと

**誤読を全部は見つけられません。**

- 2 つの読み手が[同じ間違いをした文](#3-読みを決めるreview)は、[測った記事 3 本](#測った結果)では 8 文ありました。
- アクセントの誤りは、比べていないので出ません。聴いて直すことはできます。
- 固有名や専門用語の多い文章では、確認する文が増えます。語の読みのファイルで減らせます。

**ページの作りに条件があります。**

- check は、HTML のファイルに書かれた文章だけを読みます。JavaScript で後から作る本文は見えないので、読み上げの対象になりません。
- 同じ文が 2 度以上出るときや、読みを決めた文を直して動かしたときは、決めた読みが別の文に付いたり、外れたりすることがあります。確認待ちに出ないこともあります。くわしくは[同じ文があるときと文を動かしたとき](docs/readings.md#同じ文があるときと文を動かしたとき)をご覧ください。

**読み上げは簡単なものです。**

- 声は `mio` と `yamato` の 2 つで、変えられるのは速さと高さだけです。質は chibi-tts のままです。英語も、カタカナの音で読みます。
- 速さを 1.5 以上にすると、言葉が崩れます。音声認識で測った割合は、[声が読みのとおりに話しているか](docs/evaluation.md#声が読みのとおりに話しているか)にあります。デモの「速さ」の欄は 1.4 までにしています。
- 途中の文から聴くには、先に「読み上げる」を押す必要があります。キーボードだけでは文を選べません。
- 動くことを確かめたのは、Linux の Chromium・Firefox・WebKit と、Safari、iPhone だけです。文を押してそこから読む操作は、Safari と iPhone ではまだ確かめていません。iPad と Android、読み上げソフトでは、どの操作も確かめていません。

**デモの読みにも、確かでないものがあります。**

- 人の名前（Nyman・Holovaty・Marz・pazdera・jhamrick・Reinhard・shazow）は、つづりからの推測です。
- 用語の一部（JSConf・Kyverno・OOM・OPA・Rego・CEL・/healthz・urllib3）も、公式の読みを確かめていません。

## テストを実行するには

```sh
npm test
npm run test:browser
```

どちらも、モデルは不要です。`npm run test:browser` には [Playwright](https://playwright.dev/) が必要です。入れ方は[測り直すには](docs/evaluation.md#測り直すには)にあります。

`npm run test:browser` は Chromium で動きます。Firefox と WebKit で流すには、先に `npx playwright install firefox webkit` を実行します。流すときは、次のように指定します。Firefox のテストは、音を出せる環境でだけ通ります。

```sh
TEST_BROWSER=firefox npm run test:browser
TEST_BROWSER=webkit npm run test:browser
```

## 出典と敬意

このツールで新しいのは、2 つの読みを比べて書き手に見せ、決まった読みを配る所だけです。読むことも話すことも、次の人たちの仕事に支えられています。

### 土台にしたもの

- **[chibi-tts](https://github.com/simulacra-inc/chibi-tts)**（Simulacra Inc.、Apache-2.0）：声そのものです。3.1 MB のモデルが、ブラウザーの中だけで話します。この小ささが無ければ、個人の記事に声を添えようとは考えませんでした。
- **[chibi-yomi](https://github.com/simulacra-inc/chibi-yomi)**（Simulacra Inc.、Apache-2.0）：1 つ目の読み手です。語の読みの決め方・読みの比べ方・評価のプログラムまで公開されているので、同じ基準で測れました。
- **[chibi-runtime](https://github.com/simulacra-inc/chibi-runtime)**（Simulacra Inc.、Apache-2.0）：上の 2 つをブラウザーと Node.js で動かします。初めから chibi-yomi 以外の読み手も渡せる作りなので、確かめた読みをそのまま話させることができました。Mecari をつなぐ [chibi-runtime-mecari](https://www.npmjs.com/package/chibi-runtime-mecari) と、聞き取りに使った chibi-asr も、同じ作者のものです。
- **[Mecari](https://github.com/google/mecari)**（Google、Apache-2.0）：2 つ目の読み手です。JSUT で 2 つの読みが食い違った 119 文のうち、85 文では Mecari だけが正しい読みでした。確認画面でも、初めに選ばれるようにしています。

chibi-tts の声は、Aratako さんの [Irodori-TTS v4.1-Small](https://huggingface.co/Aratako/Irodori-TTS-v4.1-Small) と
[Semantic-DACVAE-Japanese-32dim](https://huggingface.co/Aratako/Semantic-DACVAE-Japanese-32dim)（どちらも MIT）が作った音声から学んだものです。
HTML を読むのには [linkedom](https://github.com/WebReflection/linkedom)（ISC）を使っています。
MP3 の書き出しに使う [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders)（MIT）は、MP3 のエンコーダー [LAME](https://lame.sourceforge.io/)（LGPL）を WebAssembly にしたものです。publish が置くファイルには入りません。

**どれも改造していません。** バージョンは chibi-runtime 0.6.0・chibi-runtime-mecari 0.1.1・wasm-media-encoders 0.7.0 に固定しています。
publish が置く `yomifuda/chibi-runtime/` は、npm の配布物から声に必要なファイルを選んで写したものです。1 バイトも変えていないことをテストで確かめています。
モデルは huggingface.co の元のファイルのままで、読み込むたびに大きさと SHA-256 が確かめられます。

文の切り方・語の見つけ方・読みの比べ方は、結果がそろうように、chibi-runtime と chibi-yomi の決まりに合わせて書きました。
`test/fixtures/layer1.json` は、chibi-runtime のテストの資料の写しです。

### デモの記事

| 記事 | 書いた人など | 利用条件 | 変えた点 |
|---|---|---|---|
| 茶わんの湯 | 寺田寅彦。底本は『日本の名随筆33　水』（作品社）。入力は砂場清隆さん、校正は田中敬三さん、[青空文庫](https://www.aozora.gr.jp/) | 著作権の保護期間が満了 | テキストを HTML にし、傍点を除いた |
| [よくあるKubernetesの7つの落とし穴](https://kubernetes.io/ja/blog/2025/10/20/seven-kubernetes-pitfalls-and-how-to-avoid/) | Abdelkoddous Lhajouji さん著、Takuya Hashimoto さん訳、The Kubernetes Authors | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Markdown を HTML にした |
| [あなたのプロジェクトのユーザーを見つけよう](https://opensource.guide/ja/finding-users/) | © Open Source Guides authors | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Markdown を HTML にし、画像を除いた |

3 本とも、読み上げのボタンと読みのファイルを足しています。書いた人や訳した人が、このツールを勧めているわけではありません。

### 測るのに使ったもの

- **[JSUT コーパス](https://sites.google.com/site/shinnosuketakamichi/publication/jsut)と [jsut-label](https://github.com/sarulab-speech/jsut-label)**（東京大学 猿渡研究室。文の出典によって CC BY-SA 4.0、CC BY-SA 3.0、CC BY 2.0）：人が付けた読みの正解です。
  このリポジトリに置いたのは、測った文の番号と、見逃した文の違う所だけです。文と正解の読みは写していません。
- **[ITA コーパス](https://github.com/mmorise/ita-corpus)**（パブリックドメイン）：音の種類のつり合いを考えて作られた 424 文です。文は写していません。

## ライセンス

[Apache License 2.0](LICENSE) です。ただし、記事の文章は、上の表の利用条件に従います。
`demo/` の記事と読みのファイルのほか、`eval/judged/` と `eval/results/` にも、記事の文章が入っています。
