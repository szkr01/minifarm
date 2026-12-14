# minifarm

Web ページにポンッと埋め込める、Minecraft 風の小さな農園トイです。  
UI は一切なく、正方形のキャンバスの中でクリックして収穫したり種を植えたり、昼から夜へ移り変わる空を眺めたりして遊べます。

**Demo:** https://szkr01.github.io/minifarm/

| 昼 | 夕暮れ |
| :---: | :---: |
| ![昼の農園](docs/images/day.png) | ![夕暮れの農園](docs/images/sunset.png) |

| 夜 | 収穫・ギミック |
| :---: | :---: |
| ![夜の農園](docs/images/night.png) | ![かまど・波紋・収穫](docs/images/action.png) |

---

## 特徴

- **タグを置くだけですぐ使える** — `<mini-farm></mini-farm>` を HTML に貼るだけで動きます。
- **UI なしの動くおもちゃ** — ボタンやメニューはなく、画面のブロックを直接クリックして遊びます。
- **ゆっくり流れる1日** — 朝・昼・夕暮れ・夜へと切れ目なく移り変わり、雲・光の筋・満月と月明かり・星空・ほこりやホタルが景色を彩ります。
- **自動で育つ小さな畑** — 眺めているだけでも、光が届く時間帯やランタンの明かりのもとで作物やサトウキビが育ちます。育つたびに小さなきらめきと `pop` 音が鳴ります。
- **Minecraft の効果音** — 収穫、種まき、水しぶき、かまど、作業台、回収音までおなじみの音で反応します。

---

## 遊び方

画面上の各ブロックをクリック・操作して遊べます。

| 場所 | 操作 | 反応 |
| :--- | :--- | :--- |
| **完熟した作物** | 左クリック | 収穫して 3D アイテムが飛び出し、自動で回収されます |
| **空の耕地** | 左クリック | 小麦・ニンジン・ジャガイモ・ビートルートからランダムに種を植えます |
| **育ち途中の作物** | 左クリック | まだ収穫されず、やさしく揺れます |
| **育ち途中の作物・サトウキビ** | 右クリック | 骨粉のように一気に成長させます |
| **サトウキビ / 砂** | 左クリック | 育った上段を収穫します（1段だけのときは全収穫、砂をクリックで植え直し） |
| **コンポスター** | 左クリック | 堆肥を貯めます。満タンのときにクリックすると骨粉が出て畑全体が成長します |
| **かまど** | 左クリック | 火のオン / オフを切り替えます。しばらく焼くとベイクドポテトが出てきます |
| **作業台** | 左クリック | パンやケーキなどの農産アイテムが飛び出します |
| **ランタン** | 左クリック | 点灯 / 消灯を切り替えます（消すと夜の作物の成長が止まります） |
| **ひまわり** | 左クリック | 揺れて花粉が舞います |
| **水** | 左クリック | クリックした場所から波紋と水しぶきが広がります |
| **画面全体** | ドラッグ / ホイール | 少しだけ視点を動かしたり、近づいたり引いたりできます |
| **何もない空** | ダブルクリック | 最初の視点へスムーズに戻ります |

---

## 使い方（Web ページへの埋め込み）

### 1. タグを置くだけ（おすすめ）

HTML に `<script>` と `<mini-farm>` タグを書くだけで設置できます。

```html
<script type="module" src="https://szkr01.github.io/minifarm/minifarm.js"></script>

<mini-farm></mini-farm>
```

サイズ・時間帯・角丸なども属性だけで調整できます。

```html
<!-- 360px の正方形・夕暮れスタート・角丸 16px -->
<mini-farm size="360" time="sunset" rounded="16"></mini-farm>

<!-- 夜の景色で時間を固定・音なし -->
<mini-farm size="300" time="night" cycle="0" sound="false"></mini-farm>
```

CSS でサイズや影を自由に指定することもできます（`size` を省略するとデフォルトで `320px` の正方形になり、狭い画面では自動で幅に収まります）。

```html
<mini-farm style="width: 100%; max-width: 480px; border-radius: 20px;"></mini-farm>
```

#### 属性一覧

| 属性 | デフォルト | 説明 |
| :--- | :--- | :--- |
| `size` | `320px` | 正方形のサイズ（数値のみなら `px` 扱い。例: `360`, `100%`, `24rem`） |
| `time` | `day` | 開始時の時間帯。`dawn` / `morning` / `day` / `afternoon` / `sunset` / `night`、または `0`〜`1` の数値 |
| `cycle` | `165` | 1日が1周する秒数。`0` にすると時間帯を固定できます |
| `sound` | `true` | `false` で効果音をミュートします |
| `rounded` | なし | 角丸サイズ（例: `16`, `12px`, `1rem`） |
| `asset-base` | 自動検出 | 自分のサーバーに `textures/` と `sounds/` を別配置する場合のベース URL |

#### JavaScript から要素を操作する

設置した `<mini-farm>` 要素から時間帯・音声・視点を切り替えられます。

```html
<mini-farm id="my-farm" size="360"></mini-farm>

<script type="module">
  const farmEl = document.getElementById('my-farm');

  farmEl.setTime('night');   // 時間帯を変更（'day' | 'sunset' | 'night' | 0..1）
  farmEl.setSound(false);    // 効果音をオフ
  farmEl.resetCamera();      // 視点を初期位置に戻す
</script>
```

属性を書き換えてもそのまま反映されます（例: `farmEl.setAttribute('time', 'sunset')`）。

---

### 2. `<iframe>` で埋め込む

タグ読み込みの代わりに `<iframe>` 1行でも埋め込めます。

```html
<iframe
  src="https://szkr01.github.io/minifarm/?time=day&cycle=165"
  width="360"
  height="360"
  style="border: 0; border-radius: 16px; display: block;"
  loading="lazy"
></iframe>
```

URL クエリで同じ設定が使えます。

- `?time=day` / `sunset` / `night` / `0.22`
- `?cycle=165`（`0` で時間固定）
- `?sound=false`

---

### 3. JavaScript API でマウントする

任意の `<div>` などにプログラムから生成したい場合は `createMiniFarm` を使えます。

```html
<div id="farm-box" style="width: 400px; height: 400px;"></div>

<script type="module">
  import { createMiniFarm } from 'https://szkr01.github.io/minifarm/minifarm.js';

  const farm = await createMiniFarm(document.getElementById('farm-box'), {
    initialTime: 'day',
    cycleDuration: 165,
    sound: true,
  });

  // 必要に応じて操作・破棄できます
  // farm.setTime('night');
  // farm.setSound(false);
  // farm.resetCamera();
  // farm.destroy();
</script>
```

---

## ローカルでの起動・ビルド

```bash
npm install
npm run dev
```

本番ビルド（`dist/` にデモページと `minifarm.js` を出力）:

```bash
npm run build
npm run preview
```

---

## クレジット・注意

Minecraft の世界観を再現した個人制作のファンメイドトイです。Mojang AB / Microsoft の公式プロジェクトではありません。
