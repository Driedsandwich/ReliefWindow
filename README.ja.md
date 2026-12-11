# ReliefWindow（日本語の案内）

**We can press Pay. We can't change who gets paid.**
（Pay は押せる。受け取る人は変えられない。）

XRP Ledger の上の地震の給付です。東京の京島の公開データと合成の住民の報告で街区ごとに点を付け、寄付者が給付をロックした後は、受け取る人・額・戻る日が台帳の上で変わりません。

このページは英語の [README](README.md) の要点を日本語でまとめたものです。すべての根拠と細目は英語の README にあります。数と台帳の番号は、英語の README と同じ記録の回から取っています。

**主催の求める 4 つの部品と台帳の記録**（XRPL Testnet の RLUSD の回 · [詳しく](#主催の求める-4-つの部品)）：

| 求める部品 | 台帳に残った事 |
| --- | --- |
| Verified eligibility（資格の確認） | 台帳 391632 には 5 件の請求がある。承認された街区の住民 2 人の請求は通り、3 件は拒まれた。その 1 件は正しい資格でも閉じた街区への請求。リンクはその拒まれた請求：**[391632](https://testnet.xrpl.org/transactions/54B160F2DABA9EEF38FA3CC26CD26D3CE554573485D949FFF11C6F9E890C8E9E)** （`tecNO_PERMISSION`）。 |
| Programmable disbursement（プログラムで決めた給付） | Pay（`EscrowFinish`）はエスクローに決まっていた受け取り手へ 100 RLUSD を送った（台帳 **[391662](https://testnet.xrpl.org/transactions/0BB0B6F83F7173B516849A3161491AC04E2104A323C11F9304240506C65BCF85)**）。 |
| Layered donor flows（寄付者ごとの流れ） | 1 人の住民に 3 つの寄付者が別々のエスクローで 100・70・50 RLUSD（それぞれの `EscrowFinish`）（台帳 **[391662](https://testnet.xrpl.org/transactions/0BB0B6F83F7173B516849A3161491AC04E2104A323C11F9304240506C65BCF85)**・**[391664](https://testnet.xrpl.org/transactions/4C0957451F162959A892367373DA780AC994525E4D005A06CB9920A78FBBB5F8)**・**[391666](https://testnet.xrpl.org/transactions/0493096BA0E4E46B9FEA10C9771B6C9410754AD6D550CF1F641BF658D1D2C54C)**）。 |
| Expiry and reversion（期限と戻り） | 期限の後に keeper の `EscrowCancel` が 60 RLUSD を政府の寄付者へ戻した（台帳 **[391723](https://testnet.xrpl.org/transactions/3118CE71C905E960863C75D0CC813E386FA9B6B5B3010C8523E2986BF4D3C2C2)**・`tesSUCCESS`）。 |

[デモ動画（4 分 56 秒・英語）](docs/demo.mp4) · [60 秒版](docs/demo_60s.mp4)（[日本語字幕つき](docs/demo_60s_ja.mp4)） · [本編の日本語字幕（SRT）](docs/demo_captions.ja.srt) · [ピッチのスライド（PDF・英語）](docs/pitch/ReliefWindow_pitch_16x9.pdf)

[![京島の 3D（公開の 50 m のデータと PLATEAU の建物から作った）。RLUSD の回で 2 つの街区が開いた。閉じた 2 つのうち 1 つは 60 点に届かず、もう 1 つは 77.4 点だったが署名は 3 つのうち 1 つだけだった。住民 1 の 4 件の給付（合計 240 RLUSD）はそれぞれ台帳の記録へのリンク付き](docs/media/kyojima-3d-ja.gif)](docs/media/kyojima-3d-ja.png)

**京島の 3D（公開データから世帯への支払いまで）。** 各街区は 50 m の区画です。公開データの点数は東京都の揺れの想定と PLATEAU の建物のデータから出し、回で使った 4 街区には合成の住民の報告も加えました。分類の分かる建物が 5 棟に満たない街区には点数を付けません。色は RLUSD の回で台帳が出した結果です。点数のいちばん高い街区の住民 1 は、3 者すべてから合計 240 RLUSD の給付を受け取りました（政府 100 RLUSD・県 70 RLUSD と天気の上乗せ 20 RLUSD・NGO 50 RLUSD）。点数の表示では、各街区の柱が式の 3 層を積み上げます（下から公開データの揺れと耐火の分類の無い建物の割合、その上に斜線で合成の住民の報告）。開いた 2 街区では、横の板の「Testnet で確かめる」のボタンが、承認・請求・すべての支払いを XRPL Testnet からその場で読みます。[3D の画面を開く](https://driedsandwich.github.io/ReliefWindow/kyojima-3d/?lang=ja)（1 つのファイルで動く [docs/kyojima-3d/index.html](docs/kyojima-3d/index.html)・ドラッグで回し街区を押す・日本語のボタンで切り替え）· [点数の 3 層](docs/media/kyojima-3d-score-ja.png) · [住民の画面](https://driedsandwich.github.io/ReliefWindow/resident/?lang=ja) · [紙の請求（QR）](https://driedsandwich.github.io/ReliefWindow/paper-claim/) · [ダッシュボードの画面](docs/screens/08-japanese-1280x800.png)

**90 秒で見る：** [主催の求める 4 つの部品](#主催の求める-4-つの部品) · [被害の点数（被害オラクル）](#被害の点数被害オラクル) · [住民に届くまで（紙の請求も）](#住民に届くまで) · [動かし方](#動かし方)

**1 分以内で確かめる。** インストールは要りません。[3D の画面](https://driedsandwich.github.io/ReliefWindow/kyojima-3d/?lang=ja)を開いて「Testnet で確かめる」を押すと、選んだ街区の承認・請求・各支払いを XRPL Testnet からその場で数秒で読みます。Docker では `docker compose run --build verify` が、記録した RLUSD の回の寄付者ごとの合計を、確定した Testnet の記録から組み直します。私たちの Mac（Node の土台の像は取得済み）では、新しい clone が約 3 秒、build が約 5 秒、verify が約 5 秒でした。Testnet で新しく回す `docker compose run --build demo` は 8 分 53 秒でした。

## これは何か

ReliefWindow は、東京の地震の想定を題材にした、XRP Ledger（XRPL）上の被災者への給付のデモです。XRPL Testnet（無料の練習用のネットワーク）で動き、本物のお金は使いません。給付は Testnet の RLUSD（Ripple の米ドル建てのステーブルコインの Testnet 版）で払います。

各給付はエスクロー（escrow）に入ります。エスクローは、決まった受け取り手 1 人のためにお金を台帳の上で預かる記録です。払われるか、期限の後に寄付者へ戻るかのどちらかしかありません（戻すには、期限の後に誰かが取り消しの命令を送ります）。寄付者が給付をロックした時点で、受け取り手・額・戻る日は公開の台帳に固定され、誰でも確かめられます。請求が下の資格の確認を通った後、私たちの運営者は Pay を押せますが、お金の行き先は変えられません。

## Testnet で確かめられること

下の台帳の番号は **RLUSD の回** から取っています。2026 年 12 月 11 日に Testnet で通した回で、すべての給付を Testnet の RLUSD で払いました。結果は [docs/rlusd-full/run](docs/rlusd-full/run/) にあります。デモ動画は、この回の 3D の画面で始まり、台帳の部分は別の回（これも Testnet の RLUSD で払った回）を見せ、手伝いが運ぶ請求の回を再生する住民の画面で終わります。

- **ロックした時点で固定される。** Pay は XRPL の `EscrowFinish` という命令で、受け取り手の欄がありません。私たちの試しで Pay の命令に受け取り手の欄を足して送ると、Testnet のサーバーが受け付けずに拒みました（`invalidTransaction`）。
- **攻撃は台帳が拒んだ。** 承認されていない街区からの請求・消した資格情報での 2 度目の請求・期限の前の取り消しを、台帳が拒みました（確定した台帳 [391632](https://testnet.xrpl.org/transactions/54B160F2DABA9EEF38FA3CC26CD26D3CE554573485D949FFF11C6F9E890C8E9E)・[391640](https://testnet.xrpl.org/transactions/A05B70AA81F4253F37B68B06B687A026ED9F136D250F3CF814991F4F38D57426)・[391658](https://testnet.xrpl.org/transactions/E9754691B4654E533D3C8AFB41DEF4CB016AFA76FECDBCF553CC94563F4EB521)）。
- **払われなかった給付は戻る。** 戻る日の後、keeper の `EscrowCancel` が台帳 [391723](https://testnet.xrpl.org/transactions/3118CE71C905E960863C75D0CC813E386FA9B6B5B3010C8523E2986BF4D3C2C2) で Government へ 60 RLUSD を戻しました（`tesSUCCESS`）。
- **給付はすべて Testnet の RLUSD。** 各寄付者は、XRPL に組み込まれた自動の交換プール（XRP/RLUSD の AMM）で RLUSD を買い、それぞれ自分のウォレットから給付をロックしました（3 者の合計 360 RLUSD＝政府 160・県 150・NGO 50。この回で給付を受けた住民は 2 人で、NGO には 1 人目の分だけを頼んだので、NGO の給付は 50 RLUSD の 1 件です。それは住民へ払われ、NGO へは何も戻りませんでした）。運営者の RLUSD の残高は 0 のままでした。[RLUSD の入手のしかた（英語）](README.md#testnet-rlusd)
- **2 度目の災害では台帳から上限を読む。** 別の回では、合成の余震が、すでに払われた世帯をもう一度襲いました。各寄付者は、同じ住民のウォレットへ自分が前に出した給付（払い済みとロック中のエスクロー）を、確定した Testnet の履歴から足し上げ、自分の世帯の上限の残りだけをロックしました（規則の 125・90・75 RLUSD ではなく 80・10・10 RLUSD）。デモの役を持たない避難所の手伝いのウォレットがそのうち 1 件の Pay を押し、増えたのは住民の残高だけでした。運営者でなくても Pay を押せ、それでも行き先は変わらないことを示します。[2 度目の回（英語）](README.md#second-event-run)
- **手伝いが運ぶ請求。** 別の回では、住民が Ticket（前もって取っておく取引の番号）の上で、`LastLedgerSequence` を付けずに請求へ署名し（そのため台帳の期限がありません）、その後はウォレットから何も送りませんでした。署名済みの請求は、避難所の手伝いの役をした私たちのスクリプトが住民のウォレットの外から送り、デモの役を持たない手伝いのウォレットが Pay を押しました。給付はその住民にだけ届きました。[住民に届くまで](#住民に届くまで)
- **本物の天気でも確かめた。** 別の回（デモが Testnet で出す試しのトークン tUSD で払った回）では、Wellbian Labs のライブの配信から、東京の 1 時間ごとの実際の天気のデータを取って確かめました。天気の買い手は値を 1 件ずつ x402 で買いました。Wellbian 自身のその項目の点検に通った値だけを数えます。気温は通り、雨は通りませんでした。雨の値は数えず、気温は 2 °C の線より上だったので、上乗せの 2 件はどちらも期限の後に寄付者へ戻りました。[Wellbian のライブの回（英語）](docs/wellbian-live/)
- **誰でも計算し直せる被害の点数。** 主催は AI の被害オラクルを求め、審査員が区域の選ばれた訳を聞くと書いています。私たちは学習したモデルではなく公開の式で答え、その訳を誰でも計算し直せるようにしました。式は 0.5 × 地面の揺れ ＋ 0.3 × 耐火の分類の無い建物の建築面積の割合 ＋ 0.2 × 住民の報告（100 点満点）です。60 点以上で、3 つの情報源のうち 2 つが承認に署名すると、その街区は開きます。各街区の署名つきの証拠のカードには、情報源を 1 つ外した時の点数も載っています。[被害の点数](#被害の点数被害オラクル)
- **公開の 50 m のデータ。** 街区は市の格子の名目 50 m の区画です。墨田区京島の街区に、東京都の 2022 年の 50 m メッシュごとの揺れの想定と、国の 3D 都市モデル PLATEAU の建物のデータを使います。
- **公開の検証ツールが台帳から組み直す。** `npm run verify` が、確定した Testnet の履歴から寄付者ごとの合計を組み直します。

画面の街区の点数は、この公開データから私たちが計算したものです。東京都も国土交通省もこれらの街区を採点していません。

## 主催の求める 4 つの部品

金額は RLUSD の回のものです。表の左の列は、ハッカソンの主催が求める部品の名前（英語の原文）です。

| 求める部品 | しくみ | 確かめる所 |
| --- | --- | --- |
| Verified eligibility（資格の確認） | **XRPL の Credential** は、発行者の口座が作る台帳の記録で、住民のウォレットと 1 つの街区を結びます。 | 閉じた街区への有効な資格での請求を、台帳 **[391632](https://testnet.xrpl.org/transactions/54B160F2DABA9EEF38FA3CC26CD26D3CE554573485D949FFF11C6F9E890C8E9E)** が `tecNO_PERMISSION` で拒みました。[攻撃の記録](docs/rlusd-full/run/attacks_report.json) |
| Programmable disbursement（プログラムで決めた給付） | 寄付者は[公開した給付の規則](rules.json)に従い、決まった受け取り手のためにお金を **エスクロー** にロックします。 | Pay が台帳 **[391662](https://testnet.xrpl.org/transactions/0BB0B6F83F7173B516849A3161491AC04E2104A323C11F9304240506C65BCF85)** で **100 RLUSD** を決まった受け取り手へ届けました。[Pay の結果と残高](docs/rlusd-full/run/attacks_report.json) |
| Layered donor flows（寄付者ごとの流れ） | デモの 3 つの寄付者（Government・Prefecture・NGO）は、それぞれ自分のウォレットから自分の規則でロックします。共通の池はありません。 | RLUSD の回では、1 人の住民に 3 つの寄付者がそれぞれ別のエスクローをロックしました。[寄付者ごとの内訳](docs/rlusd-full/run/demo_report.json) · 2 度目の回では、台帳から数えた世帯の上限で 80・10・10 RLUSD に削りました。 |
| Expiry and reversion（期限と戻り） | **keeper** は資金のある任意のウォレットで、期限の後に `EscrowCancel` を出して給付を寄付者へ戻します。 | 期限の後、keeper が台帳 **[391723](https://testnet.xrpl.org/transactions/3118CE71C905E960863C75D0CC813E386FA9B6B5B3010C8523E2986BF4D3C2C2)** で Government へ **60 RLUSD** を戻しました（`tesSUCCESS`）。[戻しの記録](docs/rlusd-full/run/demo_report.json) |

各行の点検と根拠の一覧は [docs/REQUIRED_PARTS.md](docs/REQUIRED_PARTS.md)（英語）にあります。

## 台帳がしていること・台帳の外でしていること

台帳が強制するのは、ゲート口座（gate account：請求を受け取り、どの街区が請求できるかを決める台帳の口座）での街区の承認（3 つの情報源のうち 2 つの署名）・資格の確認・受け取り手と額の固定・戻る日です。台帳の外では、私たちのアプリが街区の点数を計算し、60 点の線を確かめます。住民ごとに最初の有効な請求を選びます。同じ住民の 2 度目の請求は、使った資格の削除が確定するまでアプリが止め、確定した後は台帳が拒みます。天気の点検もアプリがします。各寄付者は、給付をロックする前に給付の規則（額・上限・1 人の住民に寄付者ごとに 1 給付）を当てます。このデモでは、資格の発行者の役とすべての役の署名も、1 つの試しの環境の中で私たちのスクリプトがしています。エスクローは街区の承認を見られないため、承認から請求を経て給付に至る結び付きは、公開の検証ツールが後から確かめます。検証ツールは、点数・給付の額・世帯の上限・天気による支払いを、台帳の履歴と署名つきの証拠で確かめ直します。

## 被害の点数（被害オラクル）

固定の公開の式で、学習したモデルではありません。同じ入力からは必ず同じ点数が出て、街区が開いた訳を誰でも計算し直せます。

- **点数**: 0.5 × `SHAKE` ＋ 0.3 × `FRAGILITY` ＋ 0.2 × `REPORTS`（100 点満点）。60 点以上で、3 つの情報源のうち 2 つが台帳の上で承認に署名すると、その街区は請求を受け付けます。[重み](src/damage.ts) · [採点のコード](src/evidence.ts)
- `SHAKE` は、東京都の 2022 年の被害想定（都心東部直下地震）の 50 m メッシュごとの想定震度から計算した 0〜100 の点数です（震度から 4.5 を引いて 2 で割り、0〜1 に収めて 100 倍し、整数に丸めます）。実際の地震の記録ではなく想定です。この 300 m の範囲では想定の揺れの差は小さく（気象庁の震度で 6.35〜6.54）、街区の差はおもに建物から生まれます。
- `FRAGILITY` は、PLATEAU の建物のうち、耐火でも準耐火でもない建物の建築面積の割合です（耐火の分類が不明な建物は除き、分類の分かる建物が 5 棟以上の街区だけを採点します）。`REPORTS`（住民の報告）は合成です。
- 天気は街区を開きません。承認済みの街区に、大雨や寒さの上乗せを足すかどうかだけを決めます。私たちの天気の買い手（値を買う自動の処理）は、予報が危険の線に近い時だけ x402（1 回の頼みごとに払うしくみ）で値を買います。

## 動かし方

Node.js 22.18 以上の 22.x を使います。

```sh
npm ci && npm run demo
npm run verify
```

新しい clone で `npm run verify` を回すと、記録済みの RLUSD の回を検証します。新しいデモを回す必要はありません（Testnet への接続は要ります）。

Docker なら、Docker Compose とネットの接続を用意し、リポジトリのルートで次を回します（ビルドの後に約 9 分・Testnet のフォーセット〈無料の XRP を配る所〉と AMM とサーバーに依ります）。`Run failed.` で止まったら、同じ命令をもう一度回してください。記録済みの回だけを検証するなら `docker compose run --build verify` です。

```sh
docker compose run --build demo
```

`npm test` の 50 本の試験は、ネットにつながずに回ります。GitHub Actions は、push のたびに型の点検とこの試験を回します。

`OFFLINE_CLAIM=1 npm run demo` は、2 人目の住民の請求の送り方と、その Pay を押すウォレットを替えます（既定では切れています）。請求は、住民のウォレットからゲート口座へ住民の資格をつけて送る 1 drop（1 XRP の 100 万分の 1）の支払いで、ふだんは住民のウォレットが送ります。この旗を立てると、2 人目の住民のウォレットがまず Ticket（前もって取っておく取引の番号）を 1 つ作り（記録の回では台帳 **394310**）、その上で `LastLedgerSequence` を付けずに請求へ署名します。そのため請求に台帳の期限は無く、住民のウォレットはその後何も送りません。署名済みの請求は、避難所の手伝いの役をした私たちのスクリプトが住民のウォレットの外から送りました。ゲート口座は台帳 **394324** で請求を受け付け、デモの役を持たない新しい手伝いのウォレットが台帳 **394359** で県の給付の Pay を押しました。手伝いの残高から減ったのは手数料だけです。

検証ツールは、署名済みのバイトが確定した請求と同じハッシュで住民の口座の鍵による有効な署名を持つこと、住民の Ticket を使い台帳の期限が無いこと、Ticket の後に住民のウォレットが何も送っていないこと、Pay がデモの役の外のウォレットから手数料だけで送られ、その住民のエスクローを閉じたことを確かめます。請求のハッシュ・手伝い・住民を書き換えた写しや、請求の記録を消した写しでは、`npm run verify` が終了コード 1 で落ちます。検証ツールは、Ticket を使って送られ、ゲート口座が受け付けた（`tesSUCCESS`）請求を台帳から探し、対応する記録が無ければ落とします。記録の請求がこの回のゲート口座に届いていない時も落とします。`npm run verify -- --offline` は、Testnet につながずに、署名済みの請求のバイトを確かめます。台帳は送り手を住民と記録し、誰が運んだかは記録しません。この回では、請求を Ticket の作成から 14 台帳の後（ゲート口座がこの回の 2 つの街区を承認した後）に送りました。もっと長い間は試していません。[記録の回](docs/offline-claim/run/demo_report.json) · [検証の出力](docs/offline-claim/verification.txt) · 検証し直すには `RELIEF_DATA_DIR=docs/offline-claim/run npm run verify`。

画面は `docker compose up --build api` で立ち上げ、`http://127.0.0.1:3000` を開きます。npm なら `npm run ui:build && npm run api` です。

## 信頼が要るところ（要点）

英語の README の「What you still have to trust」の要点です。

- 検証ツールは署名を確かめ点数を計算し直しますが、被害そのものは見られません。情報源が正直に報告し、鍵を分けて持つことを信頼します。不正な情報源が 2 つ組めば、ゲート口座で街区を開けられます。
- 資格の発行者が正しい住民に発行し、使った資格を最初の有効な請求のすぐ後に消すことを信頼します。
- 誰に給付するかは、私たちのソフトが台帳の外で選びます。受け取り手が固まるのは、寄付者のウォレットがエスクローを作る時です。各エスクローは、承認済みの街区の住民の最初の確定した有効な請求・その街区の署名つきの証拠のカード・給付の段（中か高）・規則の額にメモで結ばれていなければなりません。結ばれないエスクローが 1 つでもあれば、検証ツールは監査の全体を落とします。
- 期限の後の戻しには、資金のある keeper が要ります。その時、運営者と API は止まっていても構いません。
- 署名済みの請求を運ぶ人は、中身を変えられません（ゲート口座・資格・手数料は住民の署名に含まれます）。ただし、間違った時に送ることはできます。街区がまだ承認されていない時や資格の期限が切れた時は、台帳が失敗を記録して Ticket が使われるので、住民は請求に署名し直すことになります。台帳は送り手を住民と記録し、誰が運んだかは記録しません。
- デモでは、寄付者を含む役のウォレットを 1 つの試しの場で作り、私たちのスクリプトが署名しています。本当の独立は、誰が鍵を持つかに依ります。

## 住民に届くまで

給付は、住民が請求し、使えて初めて役に立ちます。電話が使えないこともあります。各段と、Testnet の回で示したことを並べ、次に作る物を挙げます。

![住民の画面（手伝いが運ぶ請求の回）：40 RLUSD を受け取り、60 と 20 RLUSD の給付は戻る日の後に寄付者へ戻った。Ticket から台帳の結果までの 4 段は、それぞれ台帳の記録へのリンク付き](docs/screens/resident-ja-1280x800.png)

[住民の画面](https://driedsandwich.github.io/ReliefWindow/resident/?lang=ja)（1 つのファイルで動く [docs/resident/index.html](docs/resident/index.html)・日本語のボタンで切り替え）は、手伝いが運ぶ請求の回の記録をそのまま見せます。運ばれた請求の取引 ID をブラウザの中で計算し直し、台帳の記録と同じかも確かめられます。画面の数はどれも `node scripts/resident-page.check.mjs` が回の記録と照らします。

<a href="https://driedsandwich.github.io/ReliefWindow/paper-claim/"><img src="docs/screens/paper-claim.png" width="360" align="right" alt="印刷できる紙の請求シート：署名済みの請求の QR。台帳 394324 で使用済みと明記"></a>

**紙の請求。** 印刷できる[紙の請求シート](https://driedsandwich.github.io/ReliefWindow/paper-claim/)（[docs/paper-claim/index.html](docs/paper-claim/index.html)）は、同じ署名済みの請求を QR で運びます。スマートフォンで読み取ると住民の画面が開き、取引 ID を計算し直して台帳の請求と一致することを示します。この請求は台帳 394324 で使用済みなので、読み取りは確認の再生で、取引は送りません。実際の紙の請求には未使用の署名済みの請求を載せ、秘密鍵は決して載せません。住民の画面の「いま Testnet で確かめる」のボタンは、請求を XRPL Testnet からその場で読みます。

<br clear="right">

| 段 | 本当の災害では | Testnet で示したこと |
| --- | --- | --- |
| 前 | 市が、住民がすでに持つウォレットへ居住の資格を出し、住民が受け入れる。 | 住民のウォレットが居住の資格を受け入れた（RLUSD の回・台帳 [391616](https://testnet.xrpl.org/transactions/54C262512073BBE7B4BF0C4FED3692140A3C8AF0AD79E7229F6A0E83D423F345)）。 |
| 最中 | 住民は電波のあるうちに請求へ署名しておく。住民の電波が無くなった後、通信のできる避難所の職員がそれを送って Pay を押す。給付はその住民にだけ届く。 | Ticket の上で署名した請求が住民のウォレットの外から送られ（台帳 [394324](https://testnet.xrpl.org/transactions/A7D736463DACE031676DEFBEEE1FF709CDE6214E56DE0416F76CF3C0B11BE7C3)）、手伝いのウォレットが Pay を押した（台帳 [394359](https://testnet.xrpl.org/transactions/A4104BA2128462FE52F19BC3B7367307C5CC0B03121E2DA547B341B2E4452C03)）。2 度目の回では、手伝いの Pay で増えたのは住民の残高だけだった（台帳 [392147](https://testnet.xrpl.org/transactions/951D19F9FDDF0E6006D30653ED617463D22281AC16650273EB3EDEAD50E740F7)）。 |
| 後 | 払われなかった給付は、戻る日の後に各寄付者へ戻る。私たちのサーバーが止まっていても戻り、合計は誰でも確かめ直せる。 | API を止めた後、新しい keeper のウォレットが 50 RLUSD を NGO へ戻した（台帳 [392436](https://testnet.xrpl.org/transactions/4AD0BBDE291CD4099396CD2FDAC240B20872ED9208B26758C2BD516F1B7B46FC)）。`npm run verify` が寄付者ごとの合計を組み直す。 |

次に作る物：

- 市が配れる簡単な住民のウォレットで、電話を失くしても住民が取り戻せるもの。
- 避難所で配る印刷の請求（それぞれに未使用の署名済みの請求を載せる）と、それを送る避難所の職員のアプリ。
- 給付を使うか、認可を受けた事業者を通して円に替える道。
- 1 つの市での試行（本当の登録・異議の申し立て・プライバシーの守りを含む）。

## 本番に要るもの（要点）

- 責任を持つ資格の発行者と、住民が誤りを直したり異議を申し立てたりする道（点数が線の下の街区の住民も含む）、居住の情報のプライバシーの守り。
- [住民に届くまで](#住民に届くまで) の次に作る物（住民のウォレット・署名済みの請求を運ぶ形・給付を使う道・試行）。このデモには住民向けのアプリはありません。画面は運営者と審査する人のためのものです。
- 世帯ごとの給付の共有の記録。デモは 1 つの寄付者が 1 つの住民のウォレットへ前に出した給付を数えます。本当の世帯は複数のウォレットを持ちうるうえ、寄付者はほかの寄付者の給付も上限に数えたいかもしれません。
- 独立した情報源の運営者、鍵の安全な保管と回復、複数の独立した keeper。
- 本物のお金を扱う前の、資産と発行者の対応・安全・運用・適用される法令への適合の点検。

## 限り

地震は東京都の想定で、実際の出来事ではありません。住民のデータと 2 度目の災害は合成です。天気は既定では模擬の値です。本当の本人確認はせず、本物の政府の ID や本物のお金は使いません。Testnet の RLUSD と、別の回で使った私たちの試しのトークン tUSD は、Testnet にしかありません。台帳に当たる検証と画面の再生（Try）は、Testnet の稼働と台帳の履歴の保持に依ります。

## データの出典とライセンス

出典：東京都総務局『震度分布・液状化（令和4年度首都直下型地震等による東京の被害想定結果） 計測震度50mメッシュ別_都心東部直下地震』（https://www.opendata.metro.tokyo.lg.jp/soumu/2_keisokusinndo50m_tosinntoubutyokka.csv）を加工して作成。Licensed under CC BY 4.0 International (https://creativecommons.org/licenses/by/4.0/), Tokyo Metropolitan Government.

出典：国土交通省 PLATEAUウェブサイト (https://www.mlit.go.jp/plateau/) を加工して作成。PLATEAU data is offered under terms compatible with CC BY 4.0; copyright in the 3D city models belongs to the local governments concerned.

Wellbian の天気の値: [Powered by Weather Data Market](https://weathermarket.io)。上流の出典と条件は [docs/wellbian-live/README.md](docs/wellbian-live/README.md#sources-behind-wellbians-values) にあります。

コードは [MIT License](LICENSE) です。データはそれぞれの条件に従います（英語の README の [License](README.md#license) の節）。
