// 游戏数据：难度、武器、强化、狗狗、战利品、敌人、Boss、关卡
// 想调数值改这里即可，逻辑在 game.js

/* ============ 难度 ============ */
// hp / dmg / count：敌人血量、伤害、数量倍率；fire：敌人射速；aggro：发现距离和增援频率；bullet：敌方子弹速度；loot：战利品价值倍率
export const DIFFS = {
  easy:   { name: "轻松", hp: 0.6, dmg: 0.45, count: 0.7, fire: 0.7, aggro: 0.8, bullet: 0.8, loot: 0.8, regen: 2.5, desc: "敌人更少更脆，生命会慢慢恢复，适合熟悉操作" },
  normal: { name: "普通", hp: 1, dmg: 1, count: 1, fire: 1, aggro: 1, bullet: 1, loot: 1, regen: 0, desc: "标准体验：注意躲子弹，打不过就撤" },
  hard:   { name: "困难", hp: 1.4, dmg: 1.4, count: 1.3, fire: 1.25, aggro: 1.2, bullet: 1.12, loot: 1.35, regen: 0, desc: "敌人更多更凶，战利品价值 ×1.35" },
  hell:   { name: "噩梦", hp: 1.9, dmg: 1.9, count: 1.6, fire: 1.5, aggro: 1.4, bullet: 1.25, loot: 1.8, regen: 0, desc: "给老狗准备的：一个失误就要丢背包，战利品价值 ×1.8" },
  custom: { name: "自定义", desc: "自己拖动下面的滑块调整" },
};
export const DIFF_ORDER = ["easy", "normal", "hard", "hell", "custom"];
// 自定义难度：三个滑块（百分比），其余倍率按伤害滑块推算
export function diffOf(set) {
  if (set.diff !== "custom") return { id: set.diff, ...(DIFFS[set.diff] || DIFFS.normal) };
  const hp = set.cHp / 100, dmg = set.cDmg / 100, count = set.cCnt / 100;
  const k = Math.max(0.6, Math.min(1.5, (hp + dmg + count) / 3));
  return {
    id: "custom", name: "自定义", hp, dmg, count, fire: 0.6 + 0.4 * dmg, aggro: 0.7 + 0.3 * k, bullet: 0.75 + 0.25 * dmg,
    loot: Math.round(Math.max(0.5, Math.min(2, 0.4 + 0.6 * k)) * 100) / 100, regen: dmg <= 0.6 ? 2 : 0, desc: DIFFS.custom.desc,
  };
}

/* ============ 武器 ============ */
// dmg 单发伤害；rate 每秒发数；mag 弹匣；reload 换弹秒数；spread 散布（弧度）；speed 子弹速度；range 射程；pellets 每发弹丸数
// pierce 穿透数；explode 爆炸半径；ammo 备弹上限（Infinity = 无限）；kick 后坐力导致的镜头抖动
export const WEAPONS = {
  pistol:   { name: "豆豆手枪", price: 0, dmg: 15, rate: 4.2, mag: 12, reload: 1.0, spread: 0.035, speed: 40, range: 22, pellets: 1, ammo: Infinity, kick: 0.12, color: 0xffd54a, desc: "可靠的老伙计，子弹无限" },
  smg:      { name: "汪汪冲锋枪", price: 600, dmg: 8.5, rate: 11, mag: 32, reload: 1.5, spread: 0.11, speed: 42, range: 18, pellets: 1, ammo: 224, kick: 0.1, color: 0x7ee0ff, desc: "射速极快，近中距离泼水" },
  shotgun:  { name: "大口喷子", price: 900, dmg: 10, rate: 1.35, mag: 6, reload: 1.9, spread: 0.3, speed: 34, range: 11, pellets: 8, ammo: 48, kick: 0.45, knock: 5, color: 0xff9a4a, desc: "贴脸一发，蹲草丛的克星" },
  rifle:    { name: "骨头步枪", price: 1400, dmg: 16, rate: 7, mag: 30, reload: 1.7, spread: 0.045, speed: 50, range: 27, pellets: 1, ammo: 210, kick: 0.16, color: 0xb6ff6a, desc: "稳定全能，中远距离压制" },
  sniper:   { name: "远吠狙击枪", price: 2200, dmg: 95, rate: 0.95, mag: 5, reload: 2.3, spread: 0.004, speed: 85, range: 44, pellets: 1, pierce: 3, ammo: 35, kick: 0.6, color: 0xff6bd5, desc: "一发穿三个，Boss 杀手" },
  launcher: { name: "网球炮", price: 2600, dmg: 60, rate: 1.1, mag: 4, reload: 2.3, spread: 0.03, speed: 24, range: 22, pellets: 1, explode: 3.2, ammo: 24, kick: 0.5, color: 0xd7ff3a, desc: "会爆炸的网球，专治扎堆" },
};
export const WEAPON_ORDER = ["pistol", "smg", "shotgun", "rifle", "sniper", "launcher"];

/* ============ 永久强化 ============ */
export const UPGRADES = {
  hp:    { name: "体质训练", desc: (l) => `生命上限 +${l * 15}`, max: 5, cost: [200, 400, 700, 1100, 1600] },
  armor: { name: "防弹背心", desc: (l) => `护甲 ${l * 20}（先替你挡 60% 伤害）`, max: 5, cost: [250, 500, 850, 1300, 1900] },
  dmg:   { name: "尖牙训练", desc: (l) => `所有伤害 +${l * 8}%`, max: 5, cost: [300, 600, 1000, 1500, 2200] },
  bag:   { name: "大号背包", desc: (l) => `背包 ${8 + l * 2} 格`, max: 4, cost: [300, 650, 1100, 1700] },
  pouch: { name: "保险袋", desc: (l) => `阵亡时保留最值钱的 ${l} 件战利品`, max: 3, cost: [500, 1200, 2400] },
  meds:  { name: "罐头储备", desc: (l) => `开局罐头 ${2 + l} 个`, max: 3, cost: [200, 450, 800] },
  nade:  { name: "骨头炸弹", desc: (l) => `开局炸弹 ${2 + l} 个`, max: 3, cost: [250, 550, 900] },
};
export const UPGRADE_ORDER = ["hp", "armor", "dmg", "bag", "pouch", "meds", "nade"];

/* ============ 狗狗 ============ */
// fur 毛色，belly 肚皮，ear: up 立耳 / flop 垂耳；legs 腿长倍率；size 体型；hp 基础生命；speed 移速倍率
export const DOGS = {
  shiba:  { name: "柴犬 · 阿柴", price: 0, fur: 0xd9873a, belly: 0xfff1dc, ear: "up", legs: 1, size: 1, hp: 100, speed: 1, roll: 0.85, perk: "均衡型，什么都会一点" },
  husky:  { name: "哈士奇 · 二哈", price: 800, fur: 0x67768c, belly: 0xf3f6fa, eye: 0x4fc3ff, ear: "up", legs: 1.05, size: 1.02, hp: 95, speed: 1.12, roll: 0.6, perk: "移速 +12%，翻滚冷却更短" },
  corgi:  { name: "柯基 · 短短", price: 800, fur: 0xe9a04c, belly: 0xffffff, ear: "big", legs: 0.55, size: 0.9, hp: 90, speed: 1.0, roll: 0.85, radius: 0.36, pickup: 1.7, perk: "体型小不容易被打中，拾取范围更大" },
  pom:    { name: "博美 · 雪球", price: 1000, fur: 0xfbfbfd, belly: 0xfff3e4, ear: "small", legs: 0.6, size: 0.86, hp: 85, speed: 1.1, roll: 0.5, radius: 0.34, fluff: true, perk: "白白的一团，体型最小，翻滚冷却最短，移速 +10%" },
  golden: { name: "金毛 · 大金", price: 1200, fur: 0xe3b25e, belly: 0xf7dca4, ear: "flop", legs: 1.05, size: 1.12, hp: 130, speed: 0.93, roll: 0.95, heal: 1.5, perk: "生命 +30，罐头回复 +50%" },
  shep:   { name: "黑背 · 警长", price: 2000, fur: 0x2c2a2a, belly: 0xb9793d, ear: "up", legs: 1.1, size: 1.08, hp: 110, speed: 1.05, roll: 0.8, dmg: 1.12, reloadK: 0.8, perk: "伤害 +12%，换弹快 20%" },
};
export const DOG_ORDER = ["shiba", "husky", "corgi", "pom", "golden", "shep"];

/* ============ 战利品 ============ */
// tier：0 白 1 绿 2 蓝 3 紫 4 金；lv：只在这些关卡出现（不写 = 通用）
export const TIERS = [
  { name: "普通", color: 0xd8dde6, css: "#d8dde6" },
  { name: "优秀", color: 0x6be07a, css: "#6be07a" },
  { name: "稀有", color: 0x4fa8ff, css: "#4fa8ff" },
  { name: "史诗", color: 0xc07bff, css: "#c07bff" },
  { name: "传说", color: 0xffc23d, css: "#ffc23d" },
];
export const ITEMS = {
  sock:    { name: "臭袜子", tier: 0, value: 18 },
  bone:    { name: "小骨头", tier: 0, value: 25 },
  ball:    { name: "网球", tier: 0, value: 32 },
  acorn:   { name: "金橡果", tier: 1, value: 60, lv: ["park"] },
  squeak:  { name: "吱吱玩具", tier: 1, value: 70 },
  frisbee: { name: "飞盘", tier: 1, value: 85 },
  cactus:  { name: "仙人掌果", tier: 1, value: 75, lv: ["town"] },
  bolt:    { name: "铜齿轮", tier: 1, value: 80, lv: ["sky"] },
  collar:  { name: "皮项圈", tier: 2, value: 150 },
  shell:   { name: "珍珠贝", tier: 2, value: 170, lv: ["harbor"] },
  bell:    { name: "铃铛", tier: 2, value: 160 },
  sheriff: { name: "警长徽章", tier: 2, value: 190, lv: ["town"] },
  goldbone:{ name: "金骨头", tier: 3, value: 320 },
  feather: { name: "云朵羽毛", tier: 3, value: 360, lv: ["sky"] },
  anchor:  { name: "迷你金锚", tier: 3, value: 340, lv: ["harbor"] },
  gem:     { name: "宝石项圈", tier: 4, value: 650 },
  crown:   { name: "狗王皇冠", tier: 4, value: 1200, boss: true },
};
// 每级战利品的掉落权重（越远离出生点、越精英，越往高级偏）
export const TIER_WEIGHTS = [[60, 28, 10, 2, 0], [35, 35, 20, 8, 2], [12, 28, 32, 20, 8], [0, 10, 30, 38, 22]];

/* ============ 敌人 ============ */
// ai：melee 近战 / ranged 远程 / charger 冲撞 / flyer 飞扑 / bomber 自爆
// fly：飞行（无视障碍和水面）；r：碰撞半径；sight：发现距离；fire：远程攻击参数
export const ENEMIES = {
  // 阳光公园
  squirrel: { name: "松鼠", model: "squirrel", ai: "melee", hp: 34, spd: 5.4, dmg: 9, r: 0.42, atk: 0.9, atkCd: 0.9, windup: 0.28 },
  pigeon:   { name: "鸽子", model: "pigeon", ai: "flyer", fly: true, hp: 22, spd: 4.4, dmg: 8, r: 0.4, dash: 13, atkCd: 2.2, windup: 0.5 },
  raccoon:  { name: "浣熊", model: "raccoon", ai: "ranged", hp: 48, spd: 3.4, dmg: 9, r: 0.5, keep: 9, fire: { cd: 1.5, n: 1, burst: 3, gap: 0.13, spread: 0.08, speed: 13, size: 0.22, color: 0x9be36b } },
  hedgehog: { name: "刺猬", model: "hedgehog", ai: "charger", hp: 90, spd: 2.6, dmg: 14, r: 0.55, dash: 14, atkCd: 2.8, windup: 0.65, radial: 8 },
  // 荒野小镇
  catgun:   { name: "野猫枪手", model: "cat", ai: "ranged", hp: 58, spd: 3.8, dmg: 10, r: 0.48, keep: 10, fire: { cd: 1.7, n: 1, burst: 4, gap: 0.1, spread: 0.06, speed: 16, size: 0.2, color: 0xffb340 } },
  gopher:   { name: "土拨鼠", model: "gopher", ai: "melee", hp: 46, spd: 5.0, dmg: 11, r: 0.45, atk: 0.9, atkCd: 0.8, windup: 0.25 },
  vulture:  { name: "秃鹫", model: "vulture", ai: "flyer", fly: true, hp: 40, spd: 4.8, dmg: 12, r: 0.5, dash: 15, atkCd: 2.0, windup: 0.45 },
  armadillo:{ name: "犰狳", model: "armadillo", ai: "charger", hp: 120, spd: 2.8, dmg: 18, r: 0.6, dash: 16, atkCd: 2.6, windup: 0.6 },
  // 海风港湾
  crab:     { name: "大钳蟹", model: "crab", ai: "melee", hp: 95, spd: 3.0, dmg: 15, r: 0.6, atk: 1.1, atkCd: 1.1, windup: 0.4, armor: 0.35 },
  seagull:  { name: "海鸥", model: "seagull", ai: "flyer", fly: true, hp: 30, spd: 5.0, dmg: 10, r: 0.42, dash: 15, atkCd: 1.8, windup: 0.4 },
  otter:    { name: "水獭水枪手", model: "otter", ai: "ranged", hp: 55, spd: 4.0, dmg: 9, r: 0.46, keep: 8, fire: { cd: 1.4, n: 3, burst: 1, gap: 0, spread: 0.22, speed: 14, size: 0.24, color: 0x5fd0ff } },
  puffer:   { name: "河豚炸弹", model: "puffer", ai: "bomber", fly: true, hp: 26, spd: 4.2, dmg: 30, r: 0.5, boom: 2.8 },
  // 云端浮岛
  drone:    { name: "巡逻无人机", model: "drone", ai: "ranged", fly: true, hp: 45, spd: 4.4, dmg: 10, r: 0.5, keep: 10, fire: { cd: 1.3, n: 1, burst: 3, gap: 0.09, spread: 0.04, speed: 19, size: 0.18, color: 0xff5470 } },
  crow:     { name: "乌鸦", model: "crow", ai: "flyer", fly: true, hp: 38, spd: 5.6, dmg: 12, r: 0.42, dash: 17, atkCd: 1.6, windup: 0.35 },
  mduck:    { name: "机械鸭兵", model: "mduck", ai: "ranged", hp: 85, spd: 3.2, dmg: 12, r: 0.55, keep: 9, armor: 0.2, fire: { cd: 1.8, n: 5, burst: 1, gap: 0, spread: 0.5, speed: 14, size: 0.22, color: 0xffe14a } },
  balloon:  { name: "气球炸弹", model: "balloon", ai: "bomber", fly: true, hp: 18, spd: 3.6, dmg: 34, r: 0.5, boom: 3.2 },
  // Boss 召唤的小怪
  gosling:  { name: "小鹅", model: "gosling", ai: "melee", hp: 20, spd: 5.6, dmg: 7, r: 0.36, atk: 0.8, atkCd: 0.8, windup: 0.22, minion: true },
};

/* ============ Boss ============ */
// moves：技能列表（逻辑在 game.js 的 BOSS_MOVES）；p2：血量低于一半后追加的技能；summon：召唤的小怪
export const BOSSES = {
  goose:   { name: "鹅大王", title: "公园一霸", model: "goose", hp: 1500, r: 1.25, spd: 3.4, dmg: 16, color: 0xffffff,
             moves: ["charge", "fan", "honk", "summon"], p2: ["spiral", "charge"], summon: "gosling", bullet: 0xfff4c2 },
  catboss: { name: "胖橘老大", title: "小镇治安官", model: "catboss", hp: 1900, r: 1.3, spd: 3.0, dmg: 14, color: 0xf28c28,
             moves: ["spiral", "fan", "grenades", "summon"], p2: ["spiral2", "charge"], summon: "catgun", bullet: 0xffb340 },
  octopus: { name: "章鱼船长", title: "港湾霸主", model: "octopus", hp: 2300, r: 1.6, spd: 2.0, dmg: 18, color: 0xd9485f, swim: true,
             moves: ["slam", "radial", "summon", "fan"], p2: ["sweep", "slam"], summon: "crab", bullet: 0x6a4cff },
  mechduck:{ name: "鸭科夫 · 机甲鸭王", title: "云端最终 Boss", model: "mechduck", hp: 2800, r: 1.5, spd: 3.2, dmg: 18, color: 0xffd23a,
             moves: ["laser", "missiles", "radial", "summon"], p2: ["spiral2", "charge", "sweep"], summon: "drone", bullet: 0xff5470 },
};

/* ============ 关卡 ============ */
// size：地图半宽；theme：生成器；enemies：营地会刷的敌人及权重
export const LEVELS = [
  { id: "park", name: "阳光公园", tag: "陆地 · 公园", boss: "goose", size: 50, theme: "park",
    desc: "草坪、树林和湖泊。松鼠帮和浣熊在翻垃圾桶，湖心广场住着脾气很差的鹅大王。",
    enemies: { squirrel: 4, pigeon: 2, raccoon: 3, hedgehog: 1 },
    sky: 0x9fd8ff, skyN: 0x1b2340, fog: [60, 120], ground: 0x7cc35a, ground2: 0x6aae4c, music: 0 },
  { id: "town", name: "荒野小镇", tag: "陆地 · 沙漠", boss: "catboss", size: 54, theme: "town",
    desc: "风沙里的西部小镇，野猫帮占了每一栋木屋。胖橘老大在广场等着你。",
    enemies: { catgun: 4, gopher: 3, vulture: 2, armadillo: 1 },
    sky: 0xffd9a0, skyN: 0x2a1c2e, fog: [55, 115], ground: 0xe3c07f, ground2: 0xd4ab68, music: 1 },
  { id: "harbor", name: "海风港湾", tag: "海洋 · 港口", boss: "octopus", size: 54, theme: "harbor",
    desc: "集装箱码头和长长的栈桥，掉进海里可走不了。章鱼船长就在最远的码头外面。",
    enemies: { crab: 3, seagull: 3, otter: 4, puffer: 1 },
    sky: 0x8fd3f0, skyN: 0x10223a, fog: [60, 125], ground: 0xd9c9a3, ground2: 0x9a8f7e, water: 0x2a9fd8, music: 2 },
  { id: "sky", name: "云端浮岛", tag: "天空 · 浮岛", boss: "mechduck", size: 56, theme: "sky",
    desc: "漂在云上的小岛靠木桥连在一起，机械鸭军团在这里建了基地。别从桥上掉下去！",
    enemies: { drone: 3, crow: 3, mduck: 3, balloon: 1 },
    sky: 0xb9c8ff, skyN: 0x161433, fog: [70, 140], ground: 0x8fd16a, ground2: 0x79b85a, music: 3 },
];
export const levelById = (id) => LEVELS.find((l) => l.id === id) || LEVELS[0];
