// 平台上架名與策展名不同的歌（數字寫法、異體字、外語名），比對時視為同曲。
export const AKA = {
  "蔡依林|愛情三十六計": ["愛情36計"],
  "張惠妹|姐妹": ["姊妹"],
  "IU|좋은 날": ["Good Day"],
};

// 《不說猜歌王》題庫種子清單（人工策展）。
// 格式：{ artist, en（羅馬拼音/英文名，給 Deezer 與海外 iTunes 比對用）, lang, songs: [[歌名, 主題...], ...] }
// 年份不寫死，build 時從 API 的 releaseDate 取。主題未填時預設「流行金曲」。
export const ARTISTS = [
  // ── 華語 ─────────────────────────────────────────────
  { artist: "周杰倫", en: "Jay Chou", lang: "華", songs: [
    ["青花瓷"], ["稻香"], ["告白氣球"], ["晴天"], ["簡單愛"], ["七里香"],
    ["夜曲"], ["擱淺"], ["菊花台"], ["東風破"], ["雙截棍", "饒舌"], ["聽媽媽的話"],
  ]},
  { artist: "五月天", en: "Mayday", lang: "華", songs: [
    ["倔強", "勵志打氣"], ["溫柔"], ["知足"], ["擁抱"], ["突然好想你"], ["乾杯"],
    ["後來的我們"], ["戀愛ING"], ["你不是真正的快樂"], ["洋蔥"], ["傷心的人別聽慢歌"],
    ["離開地球表面", "搖滾"], ["派對動物"], ["天使"],
  ]},
  { artist: "蔡依林", en: "Jolin Tsai", lang: "華", songs: [
    ["日不落"], ["倒帶"], ["說愛你"], ["舞孃"], ["大藝術家"], ["Play我呸"],
    ["怪美的"], ["愛情三十六計"], ["看我72變"],
  ]},
  { artist: "林俊傑", en: "JJ Lin", lang: "華", songs: [
    ["江南"], ["一千年以後"], ["背對背擁抱"], ["修煉愛情", "情歌"], ["可惜沒如果"],
    ["她說"], ["曹操"], ["小酒窩"], ["學不會"], ["不為誰而作的歌"],
  ]},
  { artist: "鄧紫棋", en: "G.E.M.", lang: "華", songs: [
    ["泡沫"], ["光年之外", "影視"], ["喜歡你"], ["再見"], ["倒數"], ["句號"], ["你把我灌醉"],
  ]},
  { artist: "李聖傑", en: "Sam Lee", lang: "華", songs: [
    ["痴心絕對", "情歌"], ["手放開"], ["最近"], ["擦肩而過"],
  ]},
  { artist: "張惠妹", en: "A-mei", lang: "華", songs: [
    ["聽海", "情歌"], ["姐妹"], ["剪愛"], ["我最親愛的"], ["連名帶姓"],
    ["記得"], ["三天三夜"], ["如果你也聽說"], ["人質"],
  ]},
  { artist: "王菲", en: "Faye Wong", lang: "華", songs: [
    ["紅豆", "情歌"], ["傳奇"], ["匆匆那年", "影視"], ["執迷不悔"], ["約定"], ["人間"],
  ]},
  { artist: "孫燕姿", en: "Stefanie Sun", lang: "華", songs: [
    ["遇見", "情歌"], ["天黑黑"], ["綠光"], ["我懷念的"], ["開始懂了"], ["第一天", "勵志打氣"], ["逆光", "勵志打氣"],
  ]},
  { artist: "梁靜茹", en: "Fish Leong", lang: "華", songs: [
    ["勇氣", "情歌"], ["分手快樂"], ["寧夏"], ["可惜不是你", "情歌"], ["崇拜"], ["會呼吸的痛"], ["情歌"],
  ]},
  { artist: "蕭敬騰", en: "Jam Hsiao", lang: "華", songs: [
    ["王妃", "搖滾"], ["新不了情"], ["王子的新衣"], ["怎麼說我不愛你"],
  ]},
  { artist: "S.H.E", en: "S.H.E", lang: "華", songs: [
    ["Super Star"], ["美麗新世界"], ["中國話"], ["熱帶雨林"], ["不想長大"], ["波斯貓"],
  ]},
  { artist: "蘇打綠", en: "Sodagreen", lang: "華", songs: [
    ["小情歌"], ["無與倫比的美麗"], ["我好想你", "影視"], ["你在煩惱什麼"],
  ]},
  { artist: "動力火車", en: "Power Station", lang: "華", songs: [
    ["當", "影視"], ["無情的情書"], ["忠孝東路走九遍"], ["彩虹"],
  ]},
  { artist: "劉德華", en: "Andy Lau", lang: "華", songs: [
    ["忘情水", "經典老歌"], ["笨小孩"], ["練習"], ["今天"], ["冰雨"], ["愛你一萬年"],
  ]},
  { artist: "張學友", en: "Jacky Cheung", lang: "華", songs: [
    ["吻別", "經典老歌", "情歌"], ["一千個傷心的理由"], ["情書", "情歌"], ["她來聽我的演唱會"], ["每天愛你多一些"],
  ]},
  { artist: "莫文蔚", en: "Karen Mok", lang: "華", songs: [["陰天"], ["盛夏的果實"]] },
  { artist: "陳奕迅", en: "Eason Chan", lang: "華", songs: [["十年", "情歌"], ["愛情轉移"]] },
  { artist: "田馥甄", en: "Hebe Tien", lang: "華", songs: [["小幸運", "影視"], ["魔鬼中的天使"]] },
  { artist: "楊丞琳", en: "Rainie Yang", lang: "華", songs: [["曖昧"], ["雨愛"]] },
  { artist: "張韶涵", en: "Angela Chang", lang: "華", songs: [["隱形的翅膀", "勵志打氣"], ["歐若拉"]] },
  { artist: "范瑋琪", en: "FanFan", lang: "華", songs: [["一個像夏天一個像秋天"]] },
  { artist: "陶喆", en: "David Tao", lang: "華", songs: [["愛很簡單"], ["就是愛你"]] },
  { artist: "王力宏", en: "Leehom Wang", lang: "華", songs: [["改變自己"], ["龍的傳人"]] },
  { artist: "蔡健雅", en: "Tanya Chua", lang: "華", songs: [["紅色高跟鞋", "影視"]] },
  { artist: "A-Lin", en: "A-Lin", lang: "華", songs: [["給我一個理由忘記"]] },
  { artist: "林宥嘉", en: "Yoga Lin", lang: "華", songs: [["說謊"], ["伯樂"]] },
  { artist: "周興哲", en: "Eric Chou", lang: "華", songs: [["以後別做朋友"], ["你，好不好？"]] },
  { artist: "告五人", en: "Accusefive", lang: "華", songs: [["愛人錯過"], ["披星戴月的想你"]] },
  { artist: "盧廣仲", en: "Crowd Lu", lang: "華", songs: [["刻在我心底的名字", "影視"]] },
  { artist: "徐佳瑩", en: "LaLa Hsu", lang: "華", songs: [["身騎白馬"], ["失落沙洲"]] },
  { artist: "羅志祥", en: "Show Lo", lang: "華", songs: [["精舞門"]] },
  { artist: "潘瑋柏", en: "Wilber Pan", lang: "華", songs: [["快樂崇拜", "饒舌"]] },
  { artist: "家家", en: "Jia Jia", lang: "華", songs: [["命運"]] },

  // ── 台語 ─────────────────────────────────────────────
  { artist: "伍佰", en: "Wu Bai", lang: "台", songs: [
    ["挪威的森林"], ["樹枝孤鳥", "搖滾"], ["浪人情歌", "搖滾"], ["白鴿"],
    ["世界第一等"], ["妳是我的花朵"], ["愛情限時批"], ["心愛的再會啦"],
  ]},
  { artist: "江蕙", en: "Jody Chiang", lang: "台", songs: [
    ["家後", "情歌"], ["博杯"], ["炮仔聲"], ["半醉半清醒"], ["無言花"], ["落雨聲"],
  ]},
  { artist: "茄子蛋", en: "EggPlantEgg", lang: "台", songs: [
    ["浪子回頭"], ["浪流連"], ["這款自作多情"],
  ]},
  { artist: "五月天", en: "Mayday", lang: "台", songs: [
    ["志明與春嬌"], ["憨人"], ["垃圾車"], ["出頭天"],
  ]},
  { artist: "盧廣仲", en: "Crowd Lu", lang: "台", songs: [["魚仔"]] },
  { artist: "李千娜", en: "Lee Chien Na", lang: "台", songs: [["查某囡仔"]] },
  { artist: "謝金燕", en: "Jeannie Hsieh", lang: "台", songs: [["姐姐"]] },
  { artist: "玖壹壹", en: "Nine One One", lang: "台", songs: [["打鐵", "饒舌"]] },
  { artist: "黃乙玲", en: "Huang Yee-ling", lang: "台", songs: [["愛到才知痛"]] },
  { artist: "陳一郎", en: "Chen Yi Lang", lang: "台", songs: [["舞女", "經典老歌"]] },

  // ── 粵語 ─────────────────────────────────────────────
  { artist: "陳奕迅", en: "Eason Chan", lang: "粵", songs: [
    ["浮誇"], ["富士山下"], ["K歌之王"], ["明年今日"], ["葡萄成熟時"], ["無條件"],
  ]},
  { artist: "Beyond", en: "Beyond", lang: "粵", songs: [
    ["海闊天空", "勵志打氣", "搖滾"], ["光輝歲月", "勵志打氣", "搖滾"], ["真的愛你"], ["大地"], ["喜歡你"],
  ]},
  { artist: "容祖兒", en: "Joey Yung", lang: "粵", songs: [
    ["心淡"], ["我的驕傲", "勵志打氣"], ["痛愛"],
  ]},
  { artist: "張國榮", en: "Leslie Cheung", lang: "粵", songs: [["風繼續吹", "經典老歌"], ["當年情", "經典老歌"]] },
  { artist: "李克勤", en: "Hacken Lee", lang: "粵", songs: [["紅日", "勵志打氣"]] },
  { artist: "楊千嬅", en: "Miriam Yeung", lang: "粵", songs: [["少女的祈禱"]] },
  { artist: "Twins", en: "Twins", lang: "粵", songs: [["下一站天后"]] },
  { artist: "梅艷芳", en: "Anita Mui", lang: "粵", songs: [["夕陽之歌", "經典老歌"]] },
  { artist: "鄧麗欣", en: "Stephy Tang", lang: "粵", songs: [["電燈膽"]] },

  // ── 西洋 ─────────────────────────────────────────────
  { artist: "Adele", en: "Adele", lang: "英", songs: [["Hello"], ["Someone Like You"], ["Rolling in the Deep"]] },
  { artist: "Ed Sheeran", en: "Ed Sheeran", lang: "英", songs: [["Shape of You"], ["Perfect"], ["Thinking Out Loud"]] },
  { artist: "Taylor Swift", en: "Taylor Swift", lang: "英", songs: [["Love Story"], ["Shake It Off"], ["Blank Space"], ["You Belong With Me"]] },
  { artist: "Bruno Mars", en: "Bruno Mars", lang: "英", songs: [["Just the Way You Are"], ["Grenade"], ["When I Was Your Man"]] },
  { artist: "Mark Ronson", en: "Mark Ronson", lang: "英", songs: [["Uptown Funk"]] },
  { artist: "Maroon 5", en: "Maroon 5", lang: "英", songs: [["Sugar"], ["Moves Like Jagger"], ["Payphone"], ["Girls Like You"]] },
  { artist: "OneRepublic", en: "OneRepublic", lang: "英", songs: [["Counting Stars"], ["Apologize"]] },
  { artist: "John Legend", en: "John Legend", lang: "英", songs: [["All of Me"]] },
  { artist: "Sam Smith", en: "Sam Smith", lang: "英", songs: [["Stay With Me"]] },
  { artist: "Imagine Dragons", en: "Imagine Dragons", lang: "英", songs: [["Believer", "搖滾"], ["Radioactive", "搖滾"]] },
  { artist: "Coldplay", en: "Coldplay", lang: "英", songs: [["Viva la Vida"], ["A Sky Full of Stars"]] },
  { artist: "Lady Gaga", en: "Lady Gaga", lang: "英", songs: [["Shallow", "影視"], ["Bad Romance"]] },
  { artist: "Justin Bieber", en: "Justin Bieber", lang: "英", songs: [["Love Yourself"]] },
  { artist: "The Weeknd", en: "The Weeknd", lang: "英", songs: [["Blinding Lights"]] },
  { artist: "Dua Lipa", en: "Dua Lipa", lang: "英", songs: [["Levitating"]] },
  { artist: "Harry Styles", en: "Harry Styles", lang: "英", songs: [["As It Was"]] },
  { artist: "Billie Eilish", en: "Billie Eilish", lang: "英", songs: [["Bad Guy"]] },

  // ── 日韓 ─────────────────────────────────────────────
  { artist: "YOASOBI", en: "YOASOBI", lang: "日", songs: [["アイドル", "動漫"], ["夜に駆ける"], ["群青"]] },
  { artist: "米津玄師", en: "Kenshi Yonezu", lang: "日", songs: [["Lemon", "影視"], ["打上花火", "動漫"]] },
  { artist: "Official髭男dism", en: "Official HIGE DANdism", lang: "日", songs: [["Pretender"]] },
  { artist: "LiSA", en: "LiSA", lang: "日", songs: [["紅蓮華", "動漫"], ["炎", "動漫"]] },
  { artist: "Ado", en: "Ado", lang: "日", songs: [["新時代", "動漫"], ["うっせぇわ"]] },
  { artist: "あいみょん", en: "Aimyon", lang: "日", songs: [["マリーゴールド"]] },
  { artist: "BTS", en: "BTS", lang: "韓", songs: [["Dynamite"], ["Butter"], ["Spring Day"], ["DNA"]] },
  { artist: "BLACKPINK", en: "BLACKPINK", lang: "韓", songs: [["How You Like That"], ["DDU-DU DDU-DU"], ["Pink Venom"], ["Shut Down"]] },
  { artist: "TWICE", en: "TWICE", lang: "韓", songs: [["TT"], ["CHEER UP"], ["FANCY"], ["Feel Special"]] },
  { artist: "NewJeans", en: "NewJeans", lang: "韓", songs: [["Hype Boy"], ["Ditto"]] },
  { artist: "IVE", en: "IVE", lang: "韓", songs: [["LOVE DIVE"]] },
  { artist: "IU", en: "IU", lang: "韓", songs: [["좋은 날"], ["Blueming"]] },
  { artist: "PSY", en: "PSY", lang: "韓", songs: [["GANGNAM STYLE"]] },
  { artist: "(G)I-DLE", en: "(G)I-DLE", lang: "韓", songs: [["Queencard"]] },
];
