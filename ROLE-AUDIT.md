# 人狼 ジャッジメントとの役職照合

本役職119種とサブ役職5種を対象に、公式の役職別説明、屋敷の設定、FAQと月待ち村の処理を照合した。下の表から各役職の公式説明を開ける。[公式の役職一覧](https://help.sorairo.jp/werewolf-judgment/01.html)・[役職固有の設定](https://help.sorairo.jp/werewolf-judgment/02.html#08)・[公式FAQ](https://help.sorairo.jp/werewolf-judgment/04.html#04_01)

## 2026-12-07 の再点検

公式の4ページから124役の名前を取り出して配役一覧と照合した。変化役3種とサブ役職5種を除く116種は、公式表の人数カウント、通常占い、霊能、単独の人狼による襲撃結果と一致した。版 `8cdd684` の再点検で再現した5件を修正し、同じ場面を通常の入村・配役・投票・夜の操作で再検証した。

### パン屋とてるてる坊主

| 場面 | 月待ち村で確認した結果 |
| --- | --- |
| パン屋が二人で朝を迎える | 全員に「パンが焼けました。」が一件出た。パン屋の名前は出ない。一人目を処刑した翌朝も焼けた。最後の一人を人狼が襲った朝だけ「今日はパンが届きませんでした。」が出た。 |
| チャットを開いて朝の知らせを読む | 「朝のお知らせ」の名で、パンの配達・不配が村内チャットの履歴に一件ずつ残る。新聞、詩人の歌、チキンの鳴き声、新種の人狼の気配も同じ仕組み。「進行」の日別記録でも読める。 |
| てるてる坊主を5人村で投票処刑する | 本人が脱落し、残り4人で夜へ進んだ。市民側が勝った別の村では、通常投票、同票の弁明を経た決選投票、独裁者の指名のいずれで処刑しても本人が追加勝利した。聖なる護りで処刑を生き延びた後に噛まれた場合と、最初から噛まれた場合は追加勝利なし。 |
| キューピットがてるてる坊主を恋人にしてから処刑する | 相方とキューピットが後追いした。村は続き、市民陣営が勝利した時にてるてる坊主の個人勝利も付いた。恋人の相方は敗北した。 |
| てるてる坊主の処刑後、本当に全滅する | 後日、強欲な人狼が猫又と最後の市民を同じ夜に襲い、狼も猫又の道連れで死亡。全員の結果画面で生存者は0人、結末は「全滅」、個人の勝者は処刑済みのてるてる坊主一人だった。 |
| 女王の後追い | 女王を処刑した村で、継ぐ人がいなければ人狼と妖狐だけが残り、妖狐が勝利。プリンセスのいる村では新女王が即位し、残る7人で次の夜に進んだ。 |

公式では、パン屋は生存中に朝のパンを焼く。てるてる坊主には処刑による追加勝利がある。生存者がゼロになった場合、陣営は敗北し、成立済みの個人の追加勝利は認められる。[パン屋](https://help.sorairo.jp/werewolf-judgment/01_01.html#08)・[てるてる坊主](https://help.sorairo.jp/werewolf-judgment/01_04.html#02)・[公式FAQ「その他について」07](https://help.sorairo.jp/werewolf-judgment/04.html#04_04)

### 修正した5件と再検証

| 場面 | 修正後に確認した結果 |
| --- | --- |
| 夜にわら人形が襲われる | 追加行動で指定した人とその恋人の後追いを、朝の犠牲者・新聞・名探偵の捜査結果に反映した。道連れが新聞配達本人なら、その朝は不配。時間切れ、村主による場面変更、わら人形本人の退出でも朝の集計は一回。 [公式FAQ「その他について」09](https://help.sorairo.jp/werewolf-judgment/04.html#04_04)・[新聞配達](https://help.sorairo.jp/werewolf-judgment/01_01.html#36) |
| 復讐者の仇敵がサンタ・赤鼻のトナカイ | 配達を終えた退去では復讐が成立しなかった。仇敵が襲撃で死亡し復讐者本人が生存した場合は追加勝利した。 [復讐者](https://help.sorairo.jp/werewolf-judgment/01_04.html#06)・[退去と死亡の扱い](https://help.sorairo.jp/werewolf-judgment/01_01.html#28) |
| 迷惑な狩人がサイコを護衛 | この村では公式設定「全部」を使用する。襲撃が狩人に届いた夜は両者が死亡。人狼が見送った夜と、別の狩人が襲撃を防いだ夜にはサイコが生存した。 [公式FAQ「役職について」49](https://help.sorairo.jp/werewolf-judgment/04.html#04_01) |
| 30日目の夜 | わら人形の選択を含めて通常の勝敗を先に判定。未決着だった村では護りのある席を含めて全員が死亡し、31日目に入らず決着した。処刑済みのてるてる坊主には追加勝利が付いた。最後の人狼が道連れで死亡した村では市民陣営が勝利した。 [公式FAQ「その他について」07・08](https://help.sorairo.jp/werewolf-judgment/04.html#04_04) |
| 投票先を非公開にした村 | 開票ごとに候補の得票数だけが参加者と配信に届く。市長・疫病神・墓場の司祭の票、悪徳政治家の入れ替えを反映し、決選では決選候補のみを表示する。 [公式の投票先設定](https://help.sorairo.jp/werewolf-judgment/02.html#05) |

修正後の待ち受けなしの自動テスト332件と、個別に場面を作った照合26項目が通過した。5〜20人の混成配役512局も全局が決着し、全124役と全滅を含む7種類の結末を通った。PC幅・スマホ幅を含む待ち受けなしの模擬画面455項目も全件通過した。パン屋・チキン・新聞配達・新種の人狼の知らせを村内チャットの発言行で読み、市長の2票を匿名の参加者画面・配信画面の両方で確認した。全ての役職の組み合わせでの公式アプリとの比較対戦、スマホ実機・別回線での対戦は未実施。

狼の襲撃と他の夜の死因を分ける表示、犠牲者ゼロの夜の護衛成功表示、村主による場面変更は月待ち村独自の進行。公開先は手動デプロイで更新される。この日の点検開始時点でRenderから配信された `app.js` は、手元の `70d95be` のものと一致していた。

## 同じ夜に何が起きるか（2026-12-06 の照合）

- 人狼の相談、怪盗の対象選び、占い、護衛には同じ夜の時計を使う。怪盗は初夜だけ盗みを行い、盗んだ能力を使えるのは次の夜から。盗まれて生存した人への通知も次の夜に届く。[怪盗](https://help.sorairo.jp/werewolf-judgment/01_01.html#07)
- 逃亡者・暗殺者・聖騎士・魔女・魔法少女が行動できるのは初夜が明けた次の夜から。神父の訪問者の報告、詩人の歌、激愛女の反撃も初夜には発生しない。酔っぱらいが目覚める日は月待ち村では初夜を含めて三晩目に設定しており、番犬などはその夜に最初の相手を決める。[市民陣営の役職](https://help.sorairo.jp/werewolf-judgment/01_01.html)・[目覚める日の設定](https://help.sorairo.jp/werewolf-judgment/02.html#0809)
- 初夜の自動占いは6役が対象。賢者と妖術師は役職名を読み、候補の範囲も異なる。通常の候補が一人もいなければ他の生存者から選ぶ。この場合はサイコの反撃や妖狐の呪殺も起こり得る。[初日占い](https://help.sorairo.jp/werewolf-judgment/02.html#0801)・[公式FAQ 10](https://help.sorairo.jp/werewolf-judgment/04.html#04_01)
- 複数の人狼が別々の相手を選んだ夜は、挙がった相手から襲撃先を抽選する。罠やサイコによる人狼への反撃では、襲撃先を入力した人以外の人狼に当たる場合もある。純愛者の身代わりは狩人の護衛より先に処理する。鉄の女の遅延死と蘇る人狼の仮死では純愛者が後を追う。[公式FAQ 9・31・36・74〜76・83](https://help.sorairo.jp/werewolf-judgment/04.html#04_01)
- 仮死中は墓場の文字も声も届かない。蘇る人狼は人狼の秘密の会話に参加できる。ささやく狂人や交信相手が人狼のテレパシストには会話が届くが、襲撃先の申告は人狼だけに表示する。[人狼陣営](https://help.sorairo.jp/werewolf-judgment/01_02.html)・[特殊な役職](https://help.sorairo.jp/werewolf-judgment/01_04.html)

## 配役と公開情報

- 村の人数が5〜6人、7〜11人、12〜16人、17〜20人のとき、人狼として配れる上限は順に1・2・3・4人。闇の化身が埋める人狼の席も含む。開始時に同じ席に付くサブ役職は一つまで。開始後にキューピットが酔っぱらいを恋人にするなど、ゲーム中の能力による組み合わせは別に扱う。[公式FAQ 33・45・85](https://help.sorairo.jp/werewolf-judgment/04.html#04_01)
- 光の使徒・銀色の影が複数いれば、変化先を重複させず、必要な相方とサブ役職を配れる組み合わせから選ぶ。変化先では役職固有の初期設定を使用する。たとえばマッチは2本、新聞配達と幸福の梟は1回、貴族の息子は代理を自分で選ぶ。初日占いの対象役を元から配役した村では、その村の初日占い設定を引き継ぐ。[公式FAQ 32〜34・46](https://help.sorairo.jp/werewolf-judgment/04.html#04_01)
- 開票表を公開する村では、市長の2票や疫病神で減った票数も表示する。非公開の村では、候補ごとの得票数を表示する。[市長・疫病神の公式説明](https://help.sorairo.jp/werewolf-judgment/01.html)

## 役職別の照合表

人数は勝敗判定での扱い。占いは通常の占い師による判定、霊能は処刑後の判定を示す。襲撃は通常の人狼によるもので、他者からの護衛や役職固有の追加行動がない場合を基準にした。大狼の霊能は役職名まで判別する。

### 市民陣営

| 役職と公式説明 | 人数 | 占い | 霊能 | 通常襲撃 |
| --- | --- | --- | --- | --- |
| [市民](https://help.sorairo.jp/werewolf-judgment/01_01.html#01) | 人間 | 白 | 白 | 死亡 |
| [占い師](https://help.sorairo.jp/werewolf-judgment/01_01.html#02) | 人間 | 白 | 白 | 死亡 |
| [狩人](https://help.sorairo.jp/werewolf-judgment/01_01.html#03) | 人間 | 白 | 白 | 死亡 |
| [霊能者](https://help.sorairo.jp/werewolf-judgment/01_01.html#04) | 人間 | 白 | 白 | 死亡 |
| [双子](https://help.sorairo.jp/werewolf-judgment/01_01.html#05) | 人間 | 白 | 白 | 死亡 |
| [猫又](https://help.sorairo.jp/werewolf-judgment/01_01.html#06) | 人間 | 白 | 白 | 死亡・狼を道連れ |
| [怪盗](https://help.sorairo.jp/werewolf-judgment/01_01.html#07) | 人間 | 白 | 白 | 死亡 |
| [パン屋](https://help.sorairo.jp/werewolf-judgment/01_01.html#08) | 人間 | 白 | 白 | 死亡 |
| [市長](https://help.sorairo.jp/werewolf-judgment/01_01.html#09) | 人間 | 白 | 白 | 死亡 |
| [狼憑き](https://help.sorairo.jp/werewolf-judgment/01_01.html#10) | 人間 | 黒 | 白 | 死亡 |
| [罠師](https://help.sorairo.jp/werewolf-judgment/01_01.html#11) | 人間 | 白 | 白 | 死亡 |
| [逃亡者](https://help.sorairo.jp/werewolf-judgment/01_01.html#12) | 人間 | 白 | 白 | 逃亡先で決まる |
| [賢者](https://help.sorairo.jp/werewolf-judgment/01_01.html#13) | 人間 | 白 | 白 | 死亡 |
| [赤ずきん](https://help.sorairo.jp/werewolf-judgment/01_01.html#14) | 人間 | 白 | 白 | 初回は仮死 |
| [貴族](https://help.sorairo.jp/werewolf-judgment/01_01.html#15) | 人間 | 白 | 白 | 奴隷がいれば身代わり |
| [奴隷](https://help.sorairo.jp/werewolf-judgment/01_01.html#16) | 人間 | 白 | 白 | 死亡 |
| [呪われし者](https://help.sorairo.jp/werewolf-judgment/01_01.html#17) | 人間 | 白 | 白 | 狼になる |
| [独裁者](https://help.sorairo.jp/werewolf-judgment/01_01.html#18) | 人間 | 白 | 白 | 死亡 |
| [聖職者](https://help.sorairo.jp/werewolf-judgment/01_01.html#19) | 人間 | 白 | 白 | 死亡 |
| [暗殺者](https://help.sorairo.jp/werewolf-judgment/01_01.html#20) | 人間 | 白 | 白 | 死亡 |
| [わら人形](https://help.sorairo.jp/werewolf-judgment/01_01.html#21) | 人間 | 白 | 白 | 死亡・道連れを選ぶ |
| [占い師の弟子](https://help.sorairo.jp/werewolf-judgment/01_01.html#22) | 人間 | 白 | 白 | 死亡 |
| [女王](https://help.sorairo.jp/werewolf-judgment/01_01.html#23) | 人間 | 白 | 白 | 死亡 |
| [巫女](https://help.sorairo.jp/werewolf-judgment/01_01.html#24) | 人間 | 白 | 白 | 死亡 |
| [魔女](https://help.sorairo.jp/werewolf-judgment/01_01.html#25) | 人間 | 白 | 白 | 死亡 |
| [番犬](https://help.sorairo.jp/werewolf-judgment/01_01.html#26) | 人間 | 黒 | 黒 | 死亡 |
| [長老](https://help.sorairo.jp/werewolf-judgment/01_01.html#27) | 人間 | 白 | 白 | 初回は耐える |
| [生霊](https://help.sorairo.jp/werewolf-judgment/01_01.html#28) | 人間 | 白 | 白 | 死亡 |
| [医者](https://help.sorairo.jp/werewolf-judgment/01_01.html#29) | 人間 | 白 | 白 | 死亡 |
| [人狼キラー](https://help.sorairo.jp/werewolf-judgment/01_01.html#30) | 人間 | 白 | 白 | 死亡・狼を道連れ |
| [偽占い師](https://help.sorairo.jp/werewolf-judgment/01_01.html#31) | 人間 | 白 | 白 | 死亡 |
| [病人](https://help.sorairo.jp/werewolf-judgment/01_01.html#32) | 人間 | 白 | 白 | 死亡・翌晩の襲撃を止める |
| [饒舌な狩人](https://help.sorairo.jp/werewolf-judgment/01_01.html#33) | 人間 | 白 | 白 | 死亡 |
| [名探偵](https://help.sorairo.jp/werewolf-judgment/01_01.html#34) | 人間 | 白 | 白 | 死亡 |
| [プリンセス](https://help.sorairo.jp/werewolf-judgment/01_01.html#35) | 人間 | 白 | 白 | 死亡 |
| [新聞配達](https://help.sorairo.jp/werewolf-judgment/01_01.html#36) | 人間 | 白 | 白 | 死亡 |
| [ギャンブラー](https://help.sorairo.jp/werewolf-judgment/01_01.html#37) | 人間 | 白 | 白 | 死亡 |
| [イタコ](https://help.sorairo.jp/werewolf-judgment/01_01.html#38) | 人間 | 白 | 白 | 死亡 |
| [神父](https://help.sorairo.jp/werewolf-judgment/01_01.html#39) | 人間 | 白 | 白 | 死亡 |
| [家政婦](https://help.sorairo.jp/werewolf-judgment/01_01.html#40) | 人間 | 白 | 白 | 死亡 |
| [鉄の女](https://help.sorairo.jp/werewolf-judgment/01_01.html#41) | 人間 | 白 | 白 | 翌晩に死亡 |
| [詩人](https://help.sorairo.jp/werewolf-judgment/01_01.html#42) | 人間 | 白 | 白 | 死亡 |
| [幸福の梟](https://help.sorairo.jp/werewolf-judgment/01_01.html#43) | 人間 | 白 | 白 | 死亡 |
| [狼憑きの狩人](https://help.sorairo.jp/werewolf-judgment/01_01.html#44) | 人間 | 黒 | 白 | 死亡 |
| [貴族の息子](https://help.sorairo.jp/werewolf-judgment/01_01.html#45) | 人間 | 白 | 白 | 死亡 |
| [迷惑な狩人](https://help.sorairo.jp/werewolf-judgment/01_01.html#46) | 人間 | 白 | 白 | 死亡・護衛先を道連れ |
| [二丁拳銃](https://help.sorairo.jp/werewolf-judgment/01_01.html#47) | 人間 | 白 | 白 | 死亡 |
| [ささやく双子](https://help.sorairo.jp/werewolf-judgment/01_01.html#48) | 人間 | 白 | 白 | 死亡 |
| [聖騎士](https://help.sorairo.jp/werewolf-judgment/01_01.html#50) | 人間 | 白 | 白 | 死亡 |
| [指導者](https://help.sorairo.jp/werewolf-judgment/01_01.html#51) | 人間 | 白 | 白 | 死亡 |
| [墓場の司祭](https://help.sorairo.jp/werewolf-judgment/01_01.html#52) | 人間 | 白 | 白 | 死亡 |
| [魔法少女](https://help.sorairo.jp/werewolf-judgment/01_01.html#53) | 人間 | 白 | 白 | 死亡 |
| [チキン](https://help.sorairo.jp/werewolf-judgment/01_01.html#54) | 人間 | 白 | 白 | 死亡 |
| [偽女王](https://help.sorairo.jp/werewolf-judgment/01_01.html#55) | 人間 | 白 | 白 | 死亡 |
| [マッチ売り](https://help.sorairo.jp/werewolf-judgment/01_01.html#56) | 人間 | 白 | 白 | 死亡 |
| [風来坊](https://help.sorairo.jp/werewolf-judgment/01_01.html#57) | 人間 | 白 | 白 | 死亡 |
| [光の使徒](https://help.sorairo.jp/werewolf-judgment/01_01.html#49) | 変化先 | 変化先 | 変化先 | 変化先 |

### 人狼陣営

| 役職と公式説明 | 人数 | 占い | 霊能 | 通常襲撃 |
| --- | --- | --- | --- | --- |
| [人狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#01) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [狂人](https://help.sorairo.jp/werewolf-judgment/01_02.html#02) | 人間 | 白 | 白 | 死亡 |
| [狂信者](https://help.sorairo.jp/werewolf-judgment/01_02.html#03) | 人間 | 白 | 白 | 死亡 |
| [サイコ](https://help.sorairo.jp/werewolf-judgment/01_02.html#04) | 人間 | 白・反撃 | 白 | 生存・狼に反撃 |
| [饒舌な人狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#05) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [大狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#06) | 狼 | 白 | 大狼 | 仲間の対象外 |
| [狼少年](https://help.sorairo.jp/werewolf-judgment/01_02.html#07) | 人間 | 白 | 白 | 死亡 |
| [妖術師](https://help.sorairo.jp/werewolf-judgment/01_02.html#08) | 人間 | 白 | 白 | 死亡 |
| [黒猫](https://help.sorairo.jp/werewolf-judgment/01_02.html#09) | 人間 | 白 | 白 | 死亡 |
| [ささやく狂人](https://help.sorairo.jp/werewolf-judgment/01_02.html#10) | 人間 | 白 | 白 | 死亡 |
| [強欲な人狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#11) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [賢狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#12) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [蘇る人狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#13) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [能ある人狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#14) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [一途な人狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#15) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [一匹狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#16) | 狼 | 黒 | 黒 | 仲間に狙われても生存 |
| [反逆の狂人](https://help.sorairo.jp/werewolf-judgment/01_02.html#17) | 人間 | 白 | 白 | 死亡 |
| [爆弾狂](https://help.sorairo.jp/werewolf-judgment/01_02.html#18) | 人間 | 白 | 白 | 死亡 |
| [呪狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#19) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [狼少女](https://help.sorairo.jp/werewolf-judgment/01_02.html#20) | 人間 | 白 | 白 | 死亡 |
| [新種の人狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#21) | 狼 | 白 | 白 | 仲間の対象外 |
| [ギャンブル狂](https://help.sorairo.jp/werewolf-judgment/01_02.html#22) | 人間 | 白 | 白 | 死亡 |
| [心眼の人狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#24) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [ギャンブル狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#25) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [人狼王](https://help.sorairo.jp/werewolf-judgment/01_02.html#26) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [窮地の人狼](https://help.sorairo.jp/werewolf-judgment/01_02.html#27) | 狼 | 黒 | 黒 | 仲間の対象外 |
| [悪徳政治家](https://help.sorairo.jp/werewolf-judgment/01_02.html#28) | 人間 | 白 | 白 | 死亡 |
| [人狼の末裔](https://help.sorairo.jp/werewolf-judgment/01_02.html#29) | 人間 | 白 | 白 | 死亡 |
| [黒い占い師](https://help.sorairo.jp/werewolf-judgment/01_02.html#30) | 人間 | 白 | 白 | 死亡 |
| [誘惑の狼信者](https://help.sorairo.jp/werewolf-judgment/01_02.html#31) | 人間 | 白 | 白 | 死亡 |
| [封魔の狼信者](https://help.sorairo.jp/werewolf-judgment/01_02.html#32) | 人間 | 白 | 白 | 死亡 |
| [女王騙り](https://help.sorairo.jp/werewolf-judgment/01_02.html#33) | 人間 | 白 | 白 | 死亡 |
| [闇の化身](https://help.sorairo.jp/werewolf-judgment/01_02.html#23) | 変化先 | 変化先 | 変化先 | 変化先 |

### 妖狐陣営・その他の陣営

| 役職と公式説明 | 人数 | 占い | 霊能 | 通常襲撃 |
| --- | --- | --- | --- | --- |
| [妖狐](https://help.sorairo.jp/werewolf-judgment/01_03.html#01) | 対象外 | 白・呪殺 | 白 | 生存 |
| [背徳者](https://help.sorairo.jp/werewolf-judgment/01_03.html#02) | 人間 | 白 | 白 | 死亡 |
| [子狐](https://help.sorairo.jp/werewolf-judgment/01_03.html#03) | 対象外 | 白 | 子狐 | 死亡 |
| [背信者](https://help.sorairo.jp/werewolf-judgment/01_03.html#08) | 人間 | 白 | 白 | 死亡 |
| [九尾の狐](https://help.sorairo.jp/werewolf-judgment/01_03.html#12) | 対象外 | 白・呪殺 | 白 | 生存 |
| [饒舌な妖狐](https://help.sorairo.jp/werewolf-judgment/01_03.html#13) | 対象外 | 白・呪殺 | 白 | 生存 |
| [ささやく背教者](https://help.sorairo.jp/werewolf-judgment/01_03.html#14) | 人間 | 白 | 白 | 死亡 |
| [変異狐](https://help.sorairo.jp/werewolf-judgment/01_03.html#16) | 対象外 | 白・呪殺 | 白 | 生存 |
| [背徳の呪術師](https://help.sorairo.jp/werewolf-judgment/01_03.html#17) | 人間 | 白 | 白 | 死亡 |
| [狐憑き](https://help.sorairo.jp/werewolf-judgment/01_03.html#18) | 本役職 | 本役職の判定・呪殺 | 本役職 | 本役職 |
| [ゾンビ](https://help.sorairo.jp/werewolf-judgment/01_03.html#05) | 人間 | 白 | 白 | 博士がいれば身代わり |
| [ゾンビマニア](https://help.sorairo.jp/werewolf-judgment/01_03.html#09) | 人間 | 白 | 白 | 死亡 |
| [囁くゾンビ博士](https://help.sorairo.jp/werewolf-judgment/01_03.html#15) | 人間 | 白 | 白 | 死亡 |
| [襲撃のゾンビ](https://help.sorairo.jp/werewolf-judgment/01_03.html#19) | 人間 | 白 | 白 | 博士がいれば身代わり |
| [恋人](https://help.sorairo.jp/werewolf-judgment/01_03.html#07) | 本役職 | 本役職 | 本役職 | 本役職 |
| [キューピット](https://help.sorairo.jp/werewolf-judgment/01_03.html#10) | 人間 | 白 | 白 | 死亡 |
| [悪女](https://help.sorairo.jp/werewolf-judgment/01_03.html#11) | 人間 | 白 | 白 | 死亡 |
| [悪魔](https://help.sorairo.jp/werewolf-judgment/01_03.html#20) | 本役職 | 本役職 | 本役職 | 本役職 |

### 特殊な役職

| 役職と公式説明 | 人数 | 占い | 霊能 | 通常襲撃 |
| --- | --- | --- | --- | --- |
| [サンタ](https://help.sorairo.jp/werewolf-judgment/01_04.html#00) | 人間 | 白 | 白 | トナカイがいれば身代わり |
| [赤鼻のトナカイ](https://help.sorairo.jp/werewolf-judgment/01_04.html#05) | 人間 | 白 | 白 | 死亡 |
| [殉教者](https://help.sorairo.jp/werewolf-judgment/01_04.html#01) | 人間 | 白 | 白 | 死亡 |
| [てるてる坊主](https://help.sorairo.jp/werewolf-judgment/01_04.html#02) | 人間 | 白 | 白 | 死亡 |
| [ぶた男](https://help.sorairo.jp/werewolf-judgment/01_04.html#03) | 人間 | 白 | 白 | 死亡 |
| [コウモリ男](https://help.sorairo.jp/werewolf-judgment/01_04.html#04) | 人間 | 白 | 白 | 死亡 |
| [復讐者](https://help.sorairo.jp/werewolf-judgment/01_04.html#06) | 人間 | 白 | 白 | 死亡 |
| [天邪鬼](https://help.sorairo.jp/werewolf-judgment/01_04.html#07) | 人間 | 白 | 白 | 死亡 |
| [純愛者](https://help.sorairo.jp/werewolf-judgment/01_04.html#08) | 人間 | 白 | 白 | 死亡 |
| [酔っぱらい](https://help.sorairo.jp/werewolf-judgment/01_04.html#09) | 本役職 | 本役職 | 本役職 | 本役職 |
| [疫病神](https://help.sorairo.jp/werewolf-judgment/01_04.html#10) | 本役職 | 本役職 | 本役職 | 本役職 |
| [テレパシスト](https://help.sorairo.jp/werewolf-judgment/01_04.html#11) | 人間 | 白 | 白 | 死亡 |
| [ジキルとハイド](https://help.sorairo.jp/werewolf-judgment/01_04.html#12) | 人間 | 白 | 白 | 死亡 |
| [ねずみ娘](https://help.sorairo.jp/werewolf-judgment/01_04.html#13) | 人間 | 白 | 白 | 死亡 |
| [激愛女](https://help.sorairo.jp/werewolf-judgment/01_04.html#15) | 人間 | 白 | 白 | 死亡 |
| [銀色の影](https://help.sorairo.jp/werewolf-judgment/01_04.html#14) | 変化先 | 変化先 | 変化先 | 変化先 |

## 2026-12-06 の検証の範囲

全124役職を一つずつ配役し、開始・進行・決着・結果公開をゲームの通常の操作で検証した。変化役3種とサブ役職5種には割当と継承の試験を行い、残る116種には人数・占い・霊能・通常襲撃を照合する共通試験を追加した。能力が重なる場面は、初夜、身代わり、仮死、変化先の設定、秘密の会話などを個別に検証した。待ち受けのない自動テスト302件と、PC幅・スマホ幅の模擬画面191項目が通過した。さらに5〜20人の混成配役256局を、投票と能力選択から決着まで模擬進行した。[役職の自動テスト](test/catalog.test.mjs)・[通信の自動テスト](test/secure.test.mjs)

公式資料で選択式のルールには月待ち村で採用する値がある。たとえば通常配役の狩人は連続護衛可、魔女の薬は合計2回。公式アプリとの全配役の総当たり対戦、スマホ実機での通話は今回の検証範囲外。[設定一覧](https://help.sorairo.jp/werewolf-judgment/02.html#08)
