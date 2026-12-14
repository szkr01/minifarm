# minifarm

Web ページに埋め込める、Minecraft 風の小さな農園トイ（UI なし・正方形）。

**Demo:** https://szkr01.github.io/minifarm/

<img src="docs/images/sunset.png" alt="minifarm" width="420" />

## 使い方

### タグを置くだけ

```html
<script type="module" src="https://szkr01.github.io/minifarm/minifarm.js"></script>
<mini-farm></mini-farm>
```

サイズや時間帯は属性で指定できます。

```html
<mini-farm size="360" time="sunset" rounded="16"></mini-farm>
```

| 属性 | デフォルト | 内容 |
| :--- | :--- | :--- |
| `size` | `320px` | 正方形のサイズ（例: `360`, `100%`） |
| `time` | `day` | `dawn` / `morning` / `day` / `afternoon` / `sunset` / `night`、または `0`〜`1` |
| `cycle` | `165` | 1日の長さ（秒）。`0` で時間固定 |
| `sound` | `true` | `false` でミュート |
| `rounded` | なし | 角丸（例: `16`, `1rem`） |

要素から `el.setTime('night')` / `el.setSound(false)` / `el.resetCamera()` も呼べます。

### `iframe` で埋め込む

```html
<iframe src="https://szkr01.github.io/minifarm/?time=sunset" width="360" height="360" style="border: 0;"></iframe>
```

クエリ: `?time=day|sunset|night` / `?cycle=165` / `?sound=false`

### JavaScript API

```js
import { createMiniFarm } from 'https://szkr01.github.io/minifarm/minifarm.js';

const farm = await createMiniFarm(document.getElementById('box'), {
  initialTime: 'sunset',
  cycleDuration: 165,
  sound: true,
});
```

## 操作

- **完熟した作物をクリック**: 収穫して自動回収
- **空の耕地をクリック**: ランダムな作物（小麦・ニンジン・ジャガイモ・ビートルート）を植える
- **育ち途中の作物を右クリック**: 骨粉で成長させる（放置でも自動で育ちます）
- **サトウキビ / コンポスター / かまど / 作業台 / ランタン / ひまわり / 水をクリック**: それぞれのギミックが反応
- **ドラッグ / ホイール / 空をダブルクリック**: 少し視点を動かす・ズーム・視点リセット

## ローカル起動

```bash
npm install
npm run dev
npm run build
```

---

個人制作のファンメイドプロジェクトです。Mojang AB / Microsoft の公式ではありません。
