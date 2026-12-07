// 参加者の席（1〜20）とは別の、初夜の襲撃専用の相手。
export const firstVictim = Object.freeze({id:0, name:'初日犠牲者（CPU）'});

export const reportTitles = {seer:'占い結果', medium:'霊能結果'};
export const reportMoment = (kind, day) => day == null ? '未記録' : day === 0 ? '初夜' : day + (kind === 'seer' ? '日目の夜' : '日目');
export function villageChatPause(state) {
  if (state.players.find(p => p.id === state.me)?.alive === false) return '脱落後は閲覧のみです';
  if (state.phase === 'appeal' || state.phase === 'defense') return '自分の発言順になると送れます';
  if (state.phase === 'night' || state.phase === 'opening') return '夜の間は閲覧のみです';
  if (state.phase === 'vote') return '投票中は閲覧のみです';
  return '今は閲覧のみです';
}
export const isChatDeclaration = message => message.kind === 'claim' || message.kind === 'report';
export const isChatUuid = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
export const scanName = role => role==='妖術師' ? '妖術' : role==='賢者' ? '役職占い' : '占い';

export const roles = {
  citizen: ['市民', '話し合いと投票で人狼を探します。'],
  wolf: ['人狼', '仲間を知り、夜に相談して一人を襲撃します。人狼と人間が同数になれば勝利です。'],
  seer: ['占い師', '夜に一人を占うと、その場で白黒が分かります。「初日白出し」の村では、初夜の相手は自動で決まります。'],
  medium: ['霊能者', '投票で処刑された人が人狼だったか分かります。'],
  guard: ['狩人', '毎晩、自分以外の一人を襲撃から守ります。同じ人を続けて守れます。'],
  traitor: ['狂人', '人狼陣営の人間です。誰が人狼かは分かりません。占いと霊能の判定は人間です。'],
  baker: ['パン屋', '生きている朝には、村にパンが届きます。'],
  fox: ['妖狐', '襲撃を受けても生き残り、占われると脱落します。他の陣営が勝利条件を満たした時、妖狐が一人でも生きていれば妖狐陣営の勝利です。'],
  '双子': ['双子', '対になる双子の名前を最初に知ります。'],
  '猫又': ['猫又', '処刑時は生存者を、狼の襲撃で倒れた時は人狼を一人巻き込みます。'],
  '怪盗': ['怪盗', '初夜に一人の本役職を盗みます。盗んだ役職の夜の能力は、次の日の夜から使えます。'],
  '市長': ['市長', '投票すると2票分として集計されます。'],
  '狼憑き': ['狼憑き', '市民側ですが、通常の占いでは人狼と判定されます。'],
  '罠師': ['罠師', '毎晩一人に罠を設置。襲撃者を倒せますが、同じ相手を守った狩人は罠にかかります。'],
  '逃亡者': ['逃亡者', '逃亡先が安全なら狼の襲撃をかわします。狼のもとへ逃げると死亡。市民勝利に加えて生存が必要です。'],
  '賢者': ['賢者', '夜に一人の役職を調べます。妖狐を占うと呪殺します。'],
  '赤ずきん': ['赤ずきん', '狼に襲われると一度だけ仮死になり、人狼の死亡後に朝を迎えると戻ります。'],
  '貴族': ['貴族', '襲撃されると、生きている奴隷が身代わりになります。'],
  '奴隷': ['奴隷', '誰が貴族かを知ります。貴族の襲撃を引き受け、貴族が死んだうえで市民が勝つと勝利します。'],
  '呪われし者': ['呪われし者', '自分には市民と表示されます。狼の襲撃を受けると人狼に変わります。'],
  '独裁者': ['独裁者', '昼に一度、正体を明かして一人を即時処刑できます。'],
  '聖職者': ['聖職者', '一度だけ他者に護りを授けます。突然死や後追いを除く死を一回防ぎます。'],
  '暗殺者': ['暗殺者', '最初の議論の後、一晩だけ一人を暗殺できます。'],
  'わら人形': ['わら人形', '処刑・襲撃で死ぬ時に道連れにする一人を選びます。'],
  '占い師の弟子': ['占い師の弟子', '占い師が全員死亡すると占い師を継ぎます。'],
  '女王': ['女王', '市民側に正体が伝わります。継承者がいないまま死ぬと人狼・妖狐を除く村人が後追いします。'],
  '巫女': ['巫女', '一度だけ、その夜から翌日の処刑まで自分を死から守ります。'],
  '魔女': ['魔女', '毒薬で生存者を倒すか、蘇生薬でその日に処刑された人を戻します。薬は合計2回、蘇生は1回です。'],
  '番犬': ['番犬', '最初の夜に飼い主を決め、自動で護衛。後の夜に飼い主を噛むこともできます。'],
  '長老': ['長老', '最初の襲撃に耐えます。死ぬと市民側の能力が失われます。'],
  '生霊': ['生霊', '最初の夜に選んだ人の死亡時に役職を引き継ぎます。'],
  '医者': ['医者', '注射した相手を襲撃から守ります。重複・連続の注射は致命的です。'],
  '人狼キラー': ['人狼キラー', '狼の襲撃で倒れると人狼を一人道連れにします。'],
  '偽占い師': ['偽占い師', '本人には占い師と表示されます。占いは常に白で、呪殺も起きません。'],
  '病人': ['病人', '狼に襲撃されて死亡すると、翌晩の人狼の行動を妨げます。'],
  '饒舌な狩人': ['饒舌な狩人', '護衛に加え、日ごとのお題を議論中に発言する必要があります。'],
  '名探偵': ['名探偵', '夜の犠牲者の役職が捜査結果に届きます。'],
  'プリンセス': ['プリンセス', '本人には市民と表示。女王の死後に即位し、後追いを防ぎます。'],
  '新聞配達': ['新聞配達', '生きて朝を迎えると、昨晩の犠牲者の死因を村に届けます。'],
  'ギャンブラー': ['ギャンブラー', '投票を見送って票を蓄積し、投票時にまとめて使えます。'],
  'イタコ': ['イタコ', '夜に一度だけ、死亡者一人の役職を調べられます。'],
  '神父': ['神父', '夜に自分を訪れた能力者の正体を知ります。狼の襲撃は読み取れません。'],
  '家政婦': ['家政婦', '訪問先が狼に襲われ死亡すると人狼を一人目撃します。狼を訪ねると死亡します。'],
  '鉄の女': ['鉄の女', '通常の襲撃を受けた場合、死亡が翌晩まで遅れます。'],
  '詩人': ['詩人', '前夜の能力使用者から一件を選び、役職と対象を朝に公表します。'],
  '幸福の梟': ['幸福の梟', '夜に祝福した相手の翌日の票を増やします。同じ相手は二度祝福できません。'],
  '狼憑きの狩人': ['狼憑きの狩人', '毎夜の護衛ができますが、通常の占いでは人狼と出ます。'],
  '貴族の息子': ['貴族の息子', '一度だけ、処刑されると他の生存者が代わりに処刑されます。'],
  '迷惑な狩人': ['迷惑な狩人', '毎夜護衛できます。自分が襲撃死すると護衛先も巻き込みます。'],
  '二丁拳銃': ['二丁拳銃', '通常の護衛に加えて一晩だけ二人を同時に護衛できます。'],
  'ささやく双子': ['ささやく双子', '対になる双子を知り、二人だけで秘密の会話ができます。'],
  '聖騎士': ['聖騎士', '夜に一人を討ちます。相手が市民陣営なら自分が倒れます。'],
  '指導者': ['指導者', '昼に一度、相手を指定して処刑できます。市民陣営を指定すると自分が処刑されます。'],
  '墓場の司祭': ['墓場の司祭', '夜に死亡した後も墓場から投票できます。'],
  '魔法少女': ['魔法少女', '占い・霊能・護衛の三つの能力を各一度ずつ使えます。'],
  'チキン': ['チキン', '敵陣営からの投票や襲撃で死亡します。生き残れば他陣営の勝利を市民勝利に覆せます。'],
  '偽女王': ['偽女王', '自分を女王だと思っていますが、死亡しても後追いは発生しません。'],
  'マッチ売り': ['マッチ売り', 'マッチを使った人狼の襲撃を妨げます。一晩に複数人選べますが、使い切ると死亡します。'],
  '風来坊': ['風来坊', '訪れた相手がその夜に能力を使ったかを調べます。'],
  '光の使徒': ['光の使徒', '配役に入っていない市民側の役職に最初に変化します。'],
  '狂信者': ['狂信者', '人狼の顔ぶれを知る、人狼陣営の人間です。'],
  'サイコ': ['サイコ', '夜に能力で関わった人を返り討ちにします。'],
  '饒舌な人狼': ['饒舌な人狼', '人狼として襲撃・相談し、昼は指定のお題を発言します。'],
  '大狼': ['大狼', '通常占いでは白、役職占いでは市民。霊能では大狼と判明します。'],
  '狼少年': ['狼少年', '投票時に一人を指定し、その夜の占い結果を人狼に変えます。'],
  '妖術師': ['妖術師', '夜に一人の役職を調べます。妖狐の呪殺はできません。'],
  '黒猫': ['黒猫', '処刑された時だけ、人狼以外の生存者を一人道連れにします。'],
  'ささやく狂人': ['ささやく狂人', '人間として数えますが、人狼の秘密の会話に加われます。'],
  '強欲な人狼': ['強欲な人狼', '一晩だけ通常の襲撃にもう一人を追加できます。'],
  '賢狼': ['賢狼', '群れが襲撃した相手の役職を知ります。'],
  '蘇る人狼': ['蘇る人狼', '一晩だけ仮死を選び、翌々朝に復活できます。'],
  '能ある人狼': ['能ある人狼', '狼全員の合意で、その夜の襲撃を見送れます。'],
  '一途な人狼': ['一途な人狼', '一度だけ守りを越える襲撃が可能です。通常倒せない相手を倒すと自分も死亡します。'],
  '一匹狼': ['一匹狼', '仲間を認識しますが、他の狼から正体が見えず、狼の秘密の会話にも入りません。'],
  '反逆の狂人': ['反逆の狂人', '生存中に独裁者が能力を使うと独裁者自身が処刑されます。'],
  '爆弾狂': ['爆弾狂', '一度だけ一人に爆弾を置き、その夜の訪問者を巻き込みます。訪問者がいないと自分が倒れます。'],
  '呪狼': ['呪狼', '処刑されるとその夜の市民陣営の能力を封じます。'],
  '狼少女': ['狼少女', '投票時に一人を指定し、その夜の占い結果を市民に変えます。'],
  '新種の人狼': ['新種の人狼', '朝に存在の知らせが出ます。通常占いと霊能では白、役職占いでは市民です。'],
  'ギャンブル狂': ['ギャンブル狂', '狼側の人間。投票を見送って票を蓄積できます。'],
  '心眼の人狼': ['心眼の人狼', '投票先に自分の1票しか入らなかった時、その人の役職を知ります。'],
  'ギャンブル狼': ['ギャンブル狼', '狼が全員合意すれば襲撃を貯め、後の夜に最大三人を襲えます。'],
  '人狼王': ['人狼王', '他に人狼が生存中は、処刑や通常の殺害では倒れません。'],
  '窮地の人狼': ['窮地の人狼', '最後の人狼になると、護衛や狐の耐性を越えて襲撃します。'],
  '悪徳政治家': ['悪徳政治家', '投票の代わりに一度だけ、自分以外の二人が得た票数を入れ替えます。'],
  '人狼の末裔': ['人狼の末裔', '最後の人狼が倒れた時に生存していると、人狼に変わります。'],
  '黒い占い師': ['黒い占い師', '狼側の占い師。白黒を調べ、妖狐を呪殺できます。'],
  '誘惑の狼信者': ['誘惑の狼信者', '一度だけ投票の代わりに市民陣営を狂人に変えられます。他陣営を誘うと自分が死亡します。'],
  '封魔の狼信者': ['封魔の狼信者', '投票を使って相手のその夜の能動的な能力を封じます。人狼の行動と復讐者の仇敵指名は封印の対象外です。'],
  '女王騙り': ['女王騙り', '市民側からは女王の候補に見える狼陣営の人間です。'],
  '闇の化身': ['闇の化身', '配役外の狼陣営の役職に変化します。'],
  '背徳者': ['背徳者', '狐の仲間を知ります。最後の狐が死亡すると後追いします。'],
  '子狐': ['子狐', '狼に襲われると死亡し、占いでは呪殺されません。二分の一の確率で白黒を占えます。'],
  '背信者': ['背信者', '狐に自分の正体が伝わり、狐の全滅で後追いします。'],
  '九尾の狐': ['九尾の狐', '妖狐の特性に加え、一晩だけ一人を襲撃できます。'],
  '饒舌な妖狐': ['饒舌な妖狐', '通常の妖狐と同じ耐性を持ち、毎日のお題の発言も必要です。'],
  'ささやく背教者': ['ささやく背教者', '親狐と秘密の会話ができ、親狐の全滅で後追いします。'],
  '変異狐': ['変異狐', '夜ごとに、襲撃を防ぐ通常の体質か、呪殺を防ぐ体質かを選べます。'],
  '背徳の呪術師': ['背徳の呪術師', '一人に呪いをかけます。その夜は相手と自分が占いによる呪殺の対象になります。'],
  '狐憑き': ['狐憑き', '本役職に追加。狐陣営に加わり、占いで呪殺され、狐の全滅で後追いします。'],
  'ゾンビ': ['ゾンビ', '毎晩一人を感染させます。他の生存者をすべて感染させると勝利します。'],
  'ゾンビマニア': ['ゾンビマニア', 'ゾンビを知ります。ゾンビの全滅時、感染済みならゾンビに変わり、未感染なら後追いします。'],
  '囁くゾンビ博士': ['囁くゾンビ博士', 'ゾンビと相談し、襲撃されたゾンビの身代わりになります。'],
  '襲撃のゾンビ': ['襲撃のゾンビ', '通常の感染に加えて、一度だけ殺害を伴う襲撃ができます。'],
  '恋人': ['恋人', '本役職に追加。二人の一方が死亡すると後追いし、二人とも生存したまま決着すれば勝利します。'],
  'キューピット': ['キューピット', '最初の夜に二人を選んで恋人にし、そのペアと勝敗を共にします。'],
  '悪女': ['悪女', '最初の夜に本命と手玉を選びます。本命だけが本当の恋人です。'],
  '悪魔': ['悪魔', '本役職に追加。死んで初めて覚醒し、選んだ眷属が生存して決着すると勝利します。'],
  'サンタ': ['サンタ', '毎晩プレゼントを贈り、自分以外の生存者全員に届けた朝に退去して追加勝利を得ます。'],
  '赤鼻のトナカイ': ['赤鼻のトナカイ', 'サンタを知り、襲撃の身代わりになります。一緒に退去すれば追加勝利します。'],
  '殉教者': ['殉教者', '突然死を除き、自分が死亡して決着すると追加勝利します。'],
  'てるてる坊主': ['てるてる坊主', '投票などによる処刑で死亡すると追加勝利します。'],
  'ぶた男': ['ぶた男', '人狼の襲撃で死亡すると追加勝利します。'],
  'コウモリ男': ['コウモリ男', '決着時に生きていれば追加勝利します。'],
  '復讐者': ['復讐者', '一晩だけ仇敵を指名。仇敵が死亡し、自分が生き残ると追加勝利します。'],
  '天邪鬼': ['天邪鬼', '市民陣営以外が勝利すると追加勝利します。'],
  '純愛者': ['純愛者', '最初に愛する人を選び、その人を身代わりで守り、その人の勝利で自分も勝利します。'],
  '酔っぱらい': ['酔っぱらい', '本役職に追加。酔いが覚めるまで市民だと思い込み、能動的な能力を使えません。'],
  '疫病神': ['疫病神', '本役職に追加。本人に知らされず、投票の重みが1票減ります。'],
  'テレパシスト': ['テレパシスト', '最初に一人と交信し、役職を知り秘密の会話が可能になります。その人と勝敗を共にします。'],
  'ジキルとハイド': ['ジキルとハイド', '市民側と狼側の人格が毎朝交代します。生存して今の陣営が勝つと勝利します。'],
  'ねずみ娘': ['ねずみ娘', '第三陣営の正体を知り、いずれかの第三陣営の勝利で追加勝利します。全滅すると後追いします。'],
  '激愛女': ['激愛女', '最初に愛する人を選び、その人への夜の訪問者を倒します。二人が生き残ると追加勝利です。'],
  '銀色の影': ['銀色の影', '配役外の第三陣営・特殊役職の本役職に変化します。'],
};
export const roleGroups = {
  "市民陣営": [
    "citizen",
    "seer",
    "guard",
    "medium",
    "双子",
    "猫又",
    "怪盗",
    "baker",
    "市長",
    "狼憑き",
    "罠師",
    "逃亡者",
    "賢者",
    "赤ずきん",
    "貴族",
    "奴隷",
    "呪われし者",
    "独裁者",
    "聖職者",
    "暗殺者",
    "わら人形",
    "占い師の弟子",
    "女王",
    "巫女",
    "魔女",
    "番犬",
    "長老",
    "生霊",
    "医者",
    "人狼キラー",
    "偽占い師",
    "病人",
    "饒舌な狩人",
    "名探偵",
    "プリンセス",
    "新聞配達",
    "ギャンブラー",
    "イタコ",
    "神父",
    "家政婦",
    "鉄の女",
    "詩人",
    "幸福の梟",
    "狼憑きの狩人",
    "貴族の息子",
    "迷惑な狩人",
    "二丁拳銃",
    "ささやく双子",
    "聖騎士",
    "指導者",
    "墓場の司祭",
    "魔法少女",
    "チキン",
    "偽女王",
    "マッチ売り",
    "風来坊",
    "光の使徒"
  ],
  "人狼陣営": [
    "wolf",
    "traitor",
    "狂信者",
    "サイコ",
    "饒舌な人狼",
    "大狼",
    "狼少年",
    "妖術師",
    "黒猫",
    "ささやく狂人",
    "強欲な人狼",
    "賢狼",
    "蘇る人狼",
    "能ある人狼",
    "一途な人狼",
    "一匹狼",
    "反逆の狂人",
    "爆弾狂",
    "呪狼",
    "狼少女",
    "新種の人狼",
    "ギャンブル狂",
    "心眼の人狼",
    "ギャンブル狼",
    "人狼王",
    "窮地の人狼",
    "悪徳政治家",
    "人狼の末裔",
    "黒い占い師",
    "誘惑の狼信者",
    "封魔の狼信者",
    "女王騙り",
    "闇の化身"
  ],
  "妖狐陣営": [
    "fox",
    "背徳者",
    "子狐",
    "背信者",
    "九尾の狐",
    "饒舌な妖狐",
    "ささやく背教者",
    "変異狐",
    "背徳の呪術師",
    "狐憑き"
  ],
  "ゾンビ陣営": [
    "ゾンビ",
    "ゾンビマニア",
    "囁くゾンビ博士",
    "襲撃のゾンビ"
  ],
  "恋人陣営": [
    "恋人",
    "キューピット",
    "悪女"
  ],
  "悪魔陣営": [
    "悪魔"
  ],
  "特殊な役職": [
    "サンタ",
    "赤鼻のトナカイ",
    "殉教者",
    "てるてる坊主",
    "ぶた男",
    "コウモリ男",
    "復讐者",
    "天邪鬼",
    "純愛者",
    "酔っぱらい",
    "疫病神",
    "テレパシスト",
    "ジキルとハイド",
    "ねずみ娘",
    "激愛女",
    "銀色の影"
  ]
};
export const presets = { standard: 'スタンダード', baker: 'パン屋の村', fox: '妖狐の村', custom: 'カスタム' };
export const MAX_PLAYERS = 20;
// 昼の60秒延長は、日数の区切りごとに村主が回数を決める。[司会設定の名前, 画面での呼び名]
// 区切りは2日ずつで、最後の区切りは7日目から後すべて。
export const extensionBands = [['extensions','1・2日目'],['extensions3','3・4日目'],['extensions5','5・6日目'],['extensions7','7日目以降']];
export const baseRoles = ['citizen','wolf','seer','medium','guard','traitor','baker','fox'];
export const wolfKinds = new Set(['wolf','饒舌な人狼','大狼','強欲な人狼','賢狼','蘇る人狼','能ある人狼','一途な人狼','一匹狼','呪狼','新種の人狼','心眼の人狼','ギャンブル狼','人狼王','窮地の人狼']);
export const foxKinds = new Set(['fox','子狐','九尾の狐','饒舌な妖狐','変異狐']);
export const wolfLimit = n => n<=6?1:n<=11?2:n<=16?3:4;
export const openingSeers = new Set(['seer','偽占い師','賢者','妖術師','子狐','黒い占い師']);
export function reportKindsForClaim(role) {
  if (openingSeers.has(role)) return ['seer'];
  if (role === 'medium') return ['medium'];
  if (role === '魔法少女') return ['seer', 'medium'];
  return [];
}
export const overlays = new Set(['狐憑き','恋人','悪魔','酔っぱらい','疫病神']);
export const dependencies = {
  '占い師の弟子':['seer'], 'プリンセス':['女王'],'偽女王':['女王'],'女王騙り':['女王'],
  '反逆の狂人':['独裁者'],'赤鼻のトナカイ':['サンタ'],'奴隷':['貴族'],'貴族':['奴隷'],
  '背徳者':[...foxKinds],'背信者':[...foxKinds],'背徳の呪術師':[...foxKinds],'狐憑き':[...foxKinds],
  'ささやく背教者':[...foxKinds].filter(r=>r!=='子狐'),
  '囁くゾンビ博士':['ゾンビ','襲撃のゾンビ'],'ゾンビマニア':['ゾンビ','襲撃のゾンビ'],
  'ねずみ娘':[...foxKinds,'ゾンビ','襲撃のゾンビ','恋人','キューピット','悪女','悪魔'],
};
// Each entry describes a symmetric restriction on composing a village.
const conflicts={
  女王:['キューピット','悪女','酔っぱらい','誘惑の狼信者','狐憑き'],
  恋人:['赤ずきん','魔女','蘇る人狼','キューピット','悪女'],
  独裁者:['疫病神','指導者'], 生霊:['赤ずきん','魔女','蘇る人狼','怪盗','純愛者','復讐者','テレパシスト'],
  赤ずきん:['キューピット','悪女'], 魔女:['怪盗','プリンセス','ゾンビマニア','キューピット','悪女'],
  蘇る人狼:['キューピット','悪女'], 怪盗:['饒舌な狩人','酔っぱらい','悪女','純愛者','復讐者','テレパシスト'],
  プリンセス:['キューピット','悪女','酔っぱらい','誘惑の狼信者','狐憑き'], キューピット:['悪女'],
  指導者:['疫病神','反逆の狂人'], 純愛者:['テレパシスト'], 狼少年:['狼少女'],
  偽女王:['キューピット','悪女','酔っぱらい','誘惑の狼信者','狐憑き'],
  女王騙り:['キューピット','悪女','酔っぱらい','誘惑の狼信者','狐憑き'], ゾンビ:['襲撃のゾンビ'],
};
export function conflictWith(id,others){
  return [...others].find(other=>conflicts[id]?.includes(other)||conflicts[other]?.includes(id));
}
export const faction = id => Object.keys(roleGroups).find(g=>roleGroups[g].includes(id));
export function overlayEligible(id, sub) {
  if (['女王','偽女王'].includes(id))return false;
  if (sub==='悪魔') return !['medium','女王','人狼王'].includes(id);
  if (sub==='狐憑き') return !wolfKinds.has(id) && faction(id)!=='妖狐陣営' && !['怪盗','狂信者','ささやく狂人','キューピット','悪女','ゾンビ','襲撃のゾンビ'].includes(id);
  return true;
}
export const seatsIn = counts => Object.entries(counts).reduce((n,[r,v])=>n+(overlays.has(r)?0:v),0);
// 各席に付く開始時のサブ役職は一つ。先に置いた役も移し、抽選順による割り当て失敗を避ける。
export function assignOverlays(deck,counts={}){
  const assigned=Array(deck.length).fill(null);
  function place(sub,visited){
    for(let i=0;i<deck.length;i++){
      if(visited.has(i)||!overlayEligible(deck[i],sub))continue;
      visited.add(i);
      if(!assigned[i]||place(assigned[i],visited)){assigned[i]=sub;return true;}
    }
    return false;
  }
  for(const sub of overlays)for(let n=0;n<(counts?.[sub]||0);n++)if(!place(sub,new Set()))return null;
  return assigned;
}
const roleIds = Object.keys(roles);
export function roleCounts(deck) {
  const counts = Object.fromEntries(roleIds.map(role => [role, 0]));
  for (const role of deck) counts[role]++;
  return counts;
}
export function draftProblem(counts) {
  if (!counts || typeof counts !== 'object' || Array.isArray(counts) ||
      Object.entries(counts).some(([r,n])=>!Object.hasOwn(roles,r) || !Number.isInteger(n) || n<0 || n>MAX_PLAYERS)) {
    return '各役職の人数を0〜20の整数で入力してください。';
  }
  if (seatsIn(counts) > MAX_PLAYERS) return '本役職は合計20人まで選べます。';
  return '';
}
const transformGroups={'光の使徒':'市民陣営','闇の化身':'人狼陣営','銀色の影':'other'};
const excludedChanges=new Set(['双子','ささやく双子','貴族','奴隷','呪われし者','プリンセス','偽占い師','偽女王']);
const interacts=new Set([...Object.keys(conflicts),...Object.values(conflicts).flat(),...Object.values(dependencies).flat()]);
// 抽選順で行き止まりになったら、前の変化先を選び直す。条件が同じ候補の並べ替えは一度だけ試す。
export function transformedDeck(deck,counts,shuffle=xs=>xs){
  const result=[...deck], selected=new Set(deck);
  const subs=[...overlays].filter(sub=>counts?.[sub]>0);
  for(const sub of subs)selected.add(sub);
  const seats=id=>deck.flatMap((role,i)=>role===id?[i]:[]);
  const dark=seats('闇の化身'), wolves=deck.filter(id=>wolfKinds.has(id)).length;
  const required=Math.min(dark.length,wolfLimit(deck.length)-wolves);
  const order=[...dark.slice(0,required),...seats('光の使徒'),...dark.slice(required),...seats('銀色の影')];
  if(!order.length)return result;
  const pool=shuffle(roleIds.filter(id=>!selected.has(id)&&!overlays.has(id)&&!excludedChanges.has(id)&&!Object.hasOwn(transformGroups,id)));
  const totalWolves=wolves+required;
  const failed=new Set();
  function choose(step){
    if(step===order.length)return true;
    const key=step+':'+[...selected].sort().join(',');
    if(failed.has(key))return false;
    const seat=order[step], before=deck[seat], group=transformGroups[before];
    let available=pool.filter(id=>{
      if(selected.has(id)||conflictWith(id,selected))return false;
      if(group==='other')return !['市民陣営','人狼陣営'].includes(faction(id));
      return faction(id)===group && (before!=='闇の化身'||wolfKinds.has(id)===(step<required));
    });
    const fits=id=>{
      result[seat]=id;
      const ok=deck.length-result.filter(x=>foxKinds.has(x)).length>2*totalWolves && (!subs.length||!!assignOverlays(result,counts));
      result[seat]=before;
      return ok;
    };
    const allowed=id=>(id!=='人狼王'||totalWolves>1) && (!dependencies[id]||dependencies[id].some(dep=>selected.has(dep)));
    const exhausted=before==='闇の化身' && step>=required && !available.some(allowed);
    available=available.filter(fits);
    if(group==='other'){
      // 残りの影に必要な親役が候補にも無い場合、その従者には変化できない。
      available=available.filter(id=>!dependencies[id]||dependencies[id].some(dep=>selected.has(dep)||available.includes(dep)));
      const remaining=new Set(available);
      let upper=available.length;
      for(const id of available)if(remaining.delete(id)){
        const other=conflictWith(id,remaining);
        if(other){remaining.delete(other);upper--;}
      }
      if(upper<order.length-step)return false;
    }
    const tried=new Set();
    const candidates=available.filter(allowed);
    if(exhausted && fits('traitor'))candidates.push('traitor');
    for(const id of candidates){
      const signature=interacts.has(id)?id:[foxKinds.has(id),...subs.map(sub=>overlayEligible(id,sub))].join('/');
      if(tried.has(signature))continue;
      tried.add(signature);
      result[seat]=id;
      const wasSelected=selected.has(id);
      selected.add(id);
      if(choose(step+1))return true;
      if(!wasSelected)selected.delete(id);
      result[seat]=before;
    }
    failed.add(key);
    return false;
  }
  return choose(0)?result:null;
}
export function customProblem(counts, players) {
  const issue = draftProblem(counts);
  if (issue) return issue;
  const total = seatsIn(counts);
  if (total < 5) return total ? '開始には、本役職をあと'+(5-total)+'人分以上選んでください。' : 'ゲームを始めるには、本役職を5〜20人分選んでください。';
  const sum = ids => [...ids].reduce((n,r)=>n+(counts[r]||0),0);
  const wolves=sum(wolfKinds), foxes=sum(foxKinds);
  if (!wolves && !counts['闇の化身']) return '人狼として数える役職を1人以上入れてください。';
  if (!sum(roleGroups['市民陣営'])) return '市民陣営の役職を1人以上入れてください。';
  const limit=wolfLimit(total);
  if(wolves>limit)return total+'人の村で配役できる人狼は'+limit+'人までです。';
  const dealtWolves=wolves+Math.min(counts['闇の化身']||0,Math.max(0,limit-wolves));
  if (total-dealtWolves-foxes<=dealtWolves) return '開始時の人間は人狼より多くしてください。';
  const chosen=Object.keys(counts).filter(id=>counts[id]>0);
  for(const id of chosen){
    const other=conflictWith(id,chosen);
    if(other)return roles[id][0]+'と'+roles[other][0]+'は同じ村に入れられません。';
  }
  for (const [r,needed] of Object.entries(dependencies)) {
    if (counts[r] && !sum(needed)) return roles[r][0]+'には「'+needed.map(k=>roles[k][0]).join('・')+'」のいずれかが必要です。';
  }
  for (const r of ['双子','ささやく双子','恋人']) if ((counts[r]||0)%2) return r+'は2人1組で指定してください。';
  if ((counts['貴族']||0)!==(counts['奴隷']||0)) return '貴族と奴隷は同じ人数にしてください。';
  for (const sub of overlays) {
    const changingToWolf=sub==='狐憑き'?dealtWolves-wolves:0;
    const eligible=sum(roleIds.filter(r=>!overlays.has(r) && overlayEligible(r,sub)))-changingToWolf;
    if ((counts[sub]||0)>eligible) return sub+'を付けられる参加者が足りません。';
  }
  if(chosen.some(id=>overlays.has(id))){
    const deck=chosen.filter(id=>!overlays.has(id)).flatMap(id=>Array(counts[id]).fill(id));
    for(let n=wolves;n<dealtWolves;n++)deck[deck.indexOf('闇の化身')]='wolf';
    if(!assignOverlays(deck,counts))return 'サブ役職は開始時に一人一つです。対象になる参加者を増やしてください。';
  }
  if(chosen.some(id=>Object.hasOwn(transformGroups,id))){
    const deck=chosen.filter(id=>!overlays.has(id)).flatMap(id=>Array(counts[id]).fill(id));
    if(!transformedDeck(deck,counts))return 'この配役では、全員に条件を満たす変化先を割り当てられません。';
  }
  if (players === undefined) return '';
  if (players < total) return 'この配役で始めるには、あと'+(total-players)+'人の参加が必要です。';
  if (players > total) return '参加者に合わせて、配役をあと'+(players-total)+'人分追加してください。';
  return '';
}
export function lineup(count, preset, counts) {
  if (preset === 'custom') {
    const issue = customProblem(counts,count);
    if (issue) throw Error(issue);
    return roleIds.filter(role=>!overlays.has(role)).flatMap(role => Array(counts[role]||0).fill(role));
  }
  const wolves = Math.min(wolfLimit(count),Math.max(1, Math.floor(count / 4)));
  const list = [...Array(wolves).fill('wolf'), 'seer'];
  if (count >= 6) list.push('guard');
  if (count >= 7) list.push('medium');
  if (count >= 9) list.push('traitor');
  if (preset === 'baker' || preset === 'fox') list.push(preset);
  while (list.length < count) list.push('citizen');
  return list;
}

// 人数別のおすすめ配役。[id, 村の名前, ひとこと, 遊べる最少人数, 基本の配役からの変更]
// 基本の配役は lineup(人数, 'standard')（人狼は4人に1人、6人から狩人、7人から霊能者、9人から狂人）。
// 変更は (人数表, 参加人数) を受け取って役職を足したり入れ替えたりする。残りの席は市民で埋まる。
const swap = (c, from, to) => { if (c[from] > 0) { c[from]--; c[to] = (c[to] || 0) + 1; } };
export const recommendations = [
  ['standard', 'スタンダード', '基本の役職だけ。はじめての村に。', 5, () => {}],
  ['traitor', '狂人の村', '人狼に味方する人間が手ごわい村。占い師の偽物が出やすくなります。', 5, (c, n) => { c.traitor = 1; if (n >= 11) c['狂信者'] = 1; else if (n >= 9) swap(c, 'traitor', '狂信者'); }],
  ['baker', 'パン屋の村', '毎朝パンが届く、のんびりした村。', 5, c => { c.baker = 1; }],
  ['teruteru', 'てるてる坊主の村', '処刑されたい人が一人。怪しい人を吊るのが怖くなります。', 5, c => { c['てるてる坊主'] = 1; }],
  ['thief', '怪盗の村', '最初の夜に誰かの役職が盗まれます。自分の役職を信じきれない村。', 6, c => { c['怪盗'] = 1; }],
  ['fox', '妖狐の村', '市民でも人狼でもない妖狐が、最後まで生き残りを狙います。', 7, (c, n) => { c.fox = 1; if (n >= 14) c['背徳者'] = 1; }],
  ['lovers', '恋人の村', 'キューピットが二人を恋人にします。陣営をまたぐ恋が生まれるかも。', 7, c => { c['キューピット'] = 1; }],
  ['twins', '双子の村', 'お互いを知っている双子がいます。信じられる人が最初から一組。', 8, c => { c['双子'] = 2; }],
  ['cat', '猫又の村', '猫又を処刑しても襲っても、誰かが道連れになります。', 8, (c, n) => { c['猫又'] = 1; if (n >= 11) swap(c, 'traitor', '狂信者'); }],
  ['queen', '女王の村', '女王が倒れると村が道連れに。全員で女王を守り抜きます。', 8, (c, n) => { c['女王'] = 1; if (n >= 11) c['プリンセス'] = 1; if (n >= 14) c['女王騙り'] = 1; }],
  ['sage', '賢者と大狼の村', '役職まで見抜く賢者と、占いをすり抜ける大狼の読み合い。', 9, (c, n) => { swap(c, 'seer', '賢者'); swap(c, 'wolf', '大狼'); swap(c, 'traitor', '妖術師'); if (n >= 13) c['名探偵'] = 1; }],
  ['dictator', '独裁者の村', '独裁者は一度だけ即処刑できます。ただし反逆の狂人がいると自分に返ります。', 9, c => { c['独裁者'] = 1; swap(c, 'traitor', '反逆の狂人'); }],
  ['zombie', 'ゾンビの村', '夜ごとに感染が広がります。人狼探しと感染の両方に追われる村。', 9, (c, n) => { c['ゾンビ'] = 1; if (n >= 13) c['ゾンビマニア'] = 1; }],
];
// 人数表がおすすめ配役のどれかと同じなら、その [id, 村の名前] を返す。違えば null。
export function recommendationOf(counts) {
  const size = seatsIn(counts || {});
  for (const [id, name] of recommendations) {
    const plan = recommended(id, size);
    if (plan && Object.keys(roles).every(role => (plan[role] || 0) === (counts[role] || 0))) return [id, name];
  }
  return null;
}
// 村の一覧や待合室に出す村の呼び名。5人のスタンダードは「はじめての5人村」。
export function villageTitle(counts) {
  const size = seatsIn(counts || {}), match = recommendationOf(counts || {});
  if (match?.[0] === 'standard' && size === 5) return 'はじめての5人村';
  return (match ? match[1] : 'カスタム配役') + ' ' + size + '人村';
}
// その人数で遊べるおすすめの人数表。遊べない人数や知らない id には null を返す。
export function recommended(id, count) {
  const entry = recommendations.find(([key]) => key === id);
  if (!entry || !Number.isInteger(count) || count < entry[3] || count > MAX_PLAYERS) return null;
  const counts = roleCounts(lineup(count, 'standard'));
  counts.citizen = 0;
  entry[4](counts, count);
  counts.citizen = count - seatsIn(counts);
  return counts.citizen >= 0 && !customProblem(counts, count) ? counts : null;
}
