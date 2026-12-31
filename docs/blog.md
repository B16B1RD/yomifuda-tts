# ブログに組み込む

Astro のブログに、確かめた読みでの読み上げを組み込む手順です。終えると、次のようになります。

- 読みは原稿と同じリポジトリに残り、サイトを作り直しても消えません。
- 読み上げの付いた記事を、1 つのコマンドでまとめて確認できます。
- 語の読みを 1 つのファイルに書けば、全部の記事に使われます。
- 読みの決まっていない文があると、ビルドが失敗します。

必要なものは次のとおりです。

- [Node.js](https://nodejs.org/) 22 以上
- yomifuda-tts 0.2.0 以降
- 静的なサイトを作る Astro のブログ
- Chromium 系のブラウザーか Firefox

コマンドは、どれもブログの `package.json` があるディレクトリで実行します。

[組み込む](#組み込む) · [記事を書いたとき](#記事を書いたとき) · [設定](#設定) · [止まったとき](#止まったとき) · [Astro のほかで使う](#astro-のほかで使う)

## 組み込む

### 1. yomifuda-tts を入れる

```sh
npm install --save-dev yomifuda-tts
```

`package.json` の `devDependencies` に `yomifuda-tts` が入ります。終わりに domutils の脆弱性の警告が出ることがありますが、`npm audit fix --force` は実行しないでください。理由は [README](../README.md#手元で動かす)にあります。

### 2. 設定のファイルを置く

`package.json` の隣に、次の内容で `yomifuda.config.json` を作ります。

```json
{ "site": "dist", "readings": "yomi" }
```

`site` は Astro が HTML を出力するディレクトリ、`readings` は読みを置くディレクトリです。`yomi` は最初の check が作ります。
サイトを `https://example.com/my-blog/` のような場所に公開しているなら、[`base`](#設定) も書きます。

### 3. 記事のレイアウトに読み上げを足す

記事のレイアウト（Astro のブログのひな型では `src/layouts/BlogPost.astro`）を、3 か所直します。

初めに、上の `---` で囲まれた部分に次の 3 行を足します。`Astro.props` を受け取る行がすでにあれば、そこに `yomifuda` を加えます。
記事のページがレイアウトへ `title` などを 1 つずつ渡しているなら、`yomifuda={post.data.yomifuda}` も渡します。

```js
const { yomifuda } = Astro.props;
const base = import.meta.env.BASE_URL.replace(/\/$/, "");
const readings = `${Astro.url.pathname.replace(/(\/|\.html)$/, "")}.yomi.json`;
```

次に、`<head>` の中に次の行を足します。

```astro
{yomifuda && <script type="module" src={`${base}/yomifuda/yomifuda.mjs`}></script>}
```

最後に、読ませたい範囲を囲む要素に `id="article"` を付けます。題名も読ませるなら、題名を含む要素に付けます。
読み上げのボタンを出したい所には、次の行を足します。`id="article"` の要素の中でも外でもかまいません。

```astro
{yomifuda && <yomifuda-player for="article" readings={readings} voice="shitora"></yomifuda-player>}
```

声や速さの決め方は、[README の属性の表](../README.md#1-ページに-2-行を足す)にあります。

### 4. 読み上げを付ける記事を選ぶ

`src/content.config.ts` の記事の `schema` に、次の項目を足します。

```ts
yomifuda: z.boolean().default(false),
```

読み上げを付ける記事の frontmatter に、`yomifuda: true` と書きます。書かない記事は、これまでと同じ HTML になり、読みの確認も不要です。

### 5. 読みの決まっていない記事の公開を止める

`package.json` の `build` の後ろに `yomifuda publish` をつなぎます。

```json
"build": "astro build && yomifuda publish"
```

publish は、全部の文の読みが決まっているときだけ、読みと声のファイルを `dist` に置きます。決まっていない文があれば、ビルドを失敗で終えます。
ビルドが失敗したら公開しない設定のサービスでは、これで公開も止まります。

これで組み込みは終わりです。続けて、次の節の手順で記事の読みを決めます。

## 記事を書いたとき

組み込んだ直後も、新しい記事を書いたときも、公開した記事を直したときも、手順は同じです。

1. サイトを作ります。

   ```sh
   npx astro build
   ```

   最後に `Complete!` と出れば成功です。

2. 全部の記事の読みを確認します。

   ```sh
   npx yomifuda check
   ```

   初めて確認する記事と、前の check から変わった記事について、確認待ちの文が出ます。初めの 1 回だけ、2 つの読み手のモデル（32.3 MB）をダウンロードします。記事が 2 本のときの例です。

   ```text
   ■ dist/blog/morning/index.html
   全 2 文、変わらない 0、一致 0、確認待ち 2

   市場の朝
     chibi-yomi  イ'チバノ/ア'サ。
     Mecari      シジョーノ/ア'サ。

   市場の朝は早いです。
     chibi-yomi  イ'チバノ/ア'サワ/ハヤ'イデス。
     Mecari      シジョーノ/ア'サワ/ハヤ'イデス。

   ■ dist/blog/walk/index.html
   全 3 文、変わらない 0、一致 2、確認待ち 1

   人気のない道を歩いて、市場へ行きました。
     chibi-yomi  ニンキノ/ナ'イ/ミチヲ/アル'イテ_イ'チバエ/イキマ'シタ。
     Mecari      ヒトケノナ'イ/ミチオ/アル'イテ_シジョーエ/イキマ'シタ。

   2 ページの全 5 文、変わらない 0、一致 2、確認待ち 3

   確認待ちの文の読みを決めてください: yomifuda review
   ```

   「確認待ちはありません。」と出たら、手順 4 に進みます。

3. 確認画面で読みを決めます。

   ```sh
   npx yomifuda review
   ```

   `確認画面:` の後に出た URL をブラウザーで開きます。「ページ」の欄で 1 本の記事に絞れます。
   上の例の「市場」のように何度も出る語は、「語」と「読み」の欄から足すと、全部の記事に使われます。読みの決め方は、[README](../README.md#3-読みを決めるreview)と同じです。
   決めるたびに保存されます。画面に「確認待ちはありません。」と出たら、Ctrl+C で止めます。

4. もう一度サイトを作り、読みを `dist` に置きます。

   ```sh
   npm run build
   ```

   「2 ページの読みと、25 個のファイル（dist/yomifuda）を置きました。」のように出れば成功です。

5. 読み上げを聴いて確かめます。

   ```sh
   npx astro preview
   ```

   表示された URL で記事を開き、「読み上げる」を押します。読んでいる文に色が付きます。

   `astro dev` の画面には、読み上げのボタンが出ません。publish の置くファイルが無いためです。

6. 記事と `yomi` を、一緒にコミットします。`yomi` をコミットし忘れると、公開のためのビルドが「まだ読んでいない文です」と出て失敗します。

公開のためのビルドは、声のモデル（3.1 MB）だけを huggingface.co からダウンロードします。2 つの読み手のモデルは不要です。

### 1 本の記事だけを確認する

check と review には、ページを 1 つ指定できます。全部の記事を確認するときと同じ、`yomi` の中のファイルを使います。

```sh
npx yomifuda check dist/blog/walk/index.html
```

[MP3](../README.md#mp3-で配るとき) も、同じように `dist` のページを指定して書き出します。先に check と review で読みを決めておきます。`dist` はビルドのたびに空になるので、MP3 は `public` に置きます。

```sh
npx yomifuda mp3 dist/blog/walk/index.html public/walk.mp3
```

記事には `<audio controls src="/walk.mp3"></audio>` を足し、`public/walk.mp3` もコミットします。`base` を設定したサイトでは、`src` の先頭に `base` の値を付けます。

### 記事の URL を変えたとき

読みのファイルの名前は、記事の URL から決まります。`/blog/walk/` の読みは `yomi/blog/walk.yomi.json` です。
URL を `/blog/stroll/` に変えたときは、check の前に、読みのファイルの名前も変えます。

```sh
git mv yomi/blog/walk.yomi.json yomi/blog/stroll.yomi.json
```

名前を変えずに check を実行すると、記事は新しい記事として扱われ、「次の読みのファイルは、どのページも使っていません。」と出ます。
そのときは、新しくできた `stroll.yomi.json` を `walk.yomi.json` で置き換えてから、check をやり直します。決めた読みを引き継げます。

```sh
mv yomi/blog/walk.yomi.json yomi/blog/stroll.yomi.json
```

記事を消したときも同じ知らせが出ます。読みが不要なら、そのファイルを消します。

### 読み上げをやめるとき

1 本の記事だけなら、frontmatter の `yomifuda: true` を消し、その記事の読みのファイルを `yomi` から消します。
全部やめるときは、[組み込む](#組み込む)で足した行と `yomifuda.config.json`・`yomi` を消し、`npm uninstall yomifuda-tts` を実行します。`dist` に置いたファイルは、次に `astro build` を実行すると消えます。

## 設定

`yomifuda.config.json` に書ける項目は、次の 3 つです。

| 項目 | 意味 |
|---|---|
| `site` | 作られた HTML のディレクトリ。Astro では、`outDir` を変えていなければ `dist` です |
| `readings` | 読みと語の読みを置くディレクトリ。`site` の中には置けません |
| `base` | サイトを置く場所。省くと `/`。`astro.config.mjs` に `base: "/my-blog"` と書いているなら、同じ値にします |

`readings` のディレクトリには、次のファイルが入ります。どちらも自分で作る必要はありません。読みのファイルは check が、語の読みのファイルは review の画面で語を足したときに作られます。

- **読みのファイル**：`<yomifuda-player>` の `readings` が指す URL と同じ並びです。
- **`yomifuda.words.tsv`**：[語の読みのファイル](readings.md#語の読みのファイル)です。全部の記事に使われます。

`site` の外にあるページを指定したときは、設定の無いときと同じように、ページの隣の読みと語の読みを使います。

## 止まったとき

| 表示 | 直し方 |
|---|---|
| `読みが決まっていない文が、…`、`まだ読んでいない文です`、`確認待ちです` | 上の[記事を書いたとき](#記事を書いたとき)の手順 2 からやり直します。手元では成功するなら、`yomi` のコミットを忘れていないか確かめます |
| `… がありません。先にサイトを作ってください` | `npx astro build` を実行します。それでも出るなら、`site` を Astro の出力先に合わせます |
| `… に、<yomifuda-player> のあるページがありません。` | 記事の frontmatter の `yomifuda: true` と、レイアウトの直しを確かめます |
| `… の <script> の src="…" は、publish が置く場所（…）と違います。` | `yomifuda.config.json` の `base` を、`astro.config.mjs` の `base` と同じ値にします |
| `… が、同じ読みのファイル … を使っています。` | `<yomifuda-player>` の `readings` を、ページごとに違う URL にします |

## Astro のほかで使う

本文の入った HTML をファイルに出力するツールなら、同じ設定で使えます。ツールごとの動作は確かめていません。

1. `site` に、そのツールの出力先のディレクトリを書きます。
2. 読み上げを付けるページに、次の 2 行を出力します。`readings` は、ページごとに違う、`.yomi.json` で終わる URL にします。

   ```html
   <script type="module" src="/yomifuda/yomifuda.mjs"></script>
   <yomifuda-player for="article" readings="/blog/walk.yomi.json"></yomifuda-player>
   ```

3. サイトを作り、`yomifuda check` と `yomifuda review` で読みを決めます。
4. サイトを作るコマンドの後に `yomifuda publish` を実行します。
