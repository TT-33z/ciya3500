# -*- coding: utf-8 -*-
import json, re, unicodedata, zipfile, html, collections, sys
from pathlib import Path

TMP = Path(r'C:\Users\zsy\AppData\Local\Temp')
sys.path.insert(0, str(TMP / 'pylibs'))
from opencc import OpenCC

cc = OpenCC('t2s')

# ---------- load sources ----------
q = json.load(open(TMP / 'GaoKao_3500.json', encoding='utf-8'))
wf = json.load(open(TMP / 'wordforest.json', encoding='utf-8'))
wf_map = {}
for x in wf:
    if ' ' not in x['word'] and '-' not in x['word']:
        wf_map[x['word'].lower()] = x

# frequency: open subtitles 50k
freq = {}
for i, line in enumerate(open(TMP / 'en_50k.txt', encoding='utf-8')):
    parts = line.split()
    if parts:
        freq.setdefault(parts[0].lower(), i)

# ---------- helpers ----------
PRIVATE = re.compile(r'[\ue000-\uf8ff]')
SPACE = re.compile(r'\s+')

def clean_space(s):
    s = s.replace('\u00a0', ' ').replace('\u3000', ' ')
    s = PRIVATE.sub('', s)
    return SPACE.sub(' ', s).strip()

def norm_head(name):
    s = unicodedata.normalize('NFKC', name).strip()
    s = s.replace('’', "'").replace('‘', "'")
    s = s.strip('* ')
    # cut grammar annotations
    s = re.split(r'[\(（=\[【]', s)[0]
    s = clean_space(s)
    return s

def extract_variants(name):
    out = []
    for m in re.findall(r'=\s*([A-Za-z][A-Za-z\- ]*)', name):
        v = norm_head(m)
        if re.fullmatch(r'[A-Za-z]+', v):
            out.append(v)
    for m in re.findall(r'[\(（]\s*(?:美|英)?\s*([A-Za-z][A-Za-z\- ]*)\s*[\)）]', name):
        v = norm_head(m)
        if re.fullmatch(r'[A-Za-z]+', v):
            out.append(v)
    return out

POS_RE = re.compile(r'^\s*(?:r\s+)?((?:[a-zA-Z]{1,5}\.\s*(?:&\s*)?){1,4}|(?:modal|aux|art|conj|prep|pron|num|int)\b\.?)\s*', re.I)
POS_MAP = {
    'n': 'n.', 'v': 'v.', 'vt': 'vt.', 'vi': 'vi.', 'a': 'adj.', 'adj': 'adj.',
    'ad': 'adv.', 'adv': 'adv.', 'prep': 'prep.', 'conj': 'conj.', 'pron': 'pron.',
    'num': 'num.', 'int': 'int.', 'art': 'art.', 'aux': 'aux.', 'modal': 'modal',
    'abbr': 'abbr.', 'pl': 'pl.'
}

def parse_pos_prefix(text):
    text = clean_space(text)
    m = POS_RE.match(text)
    if not m:
        return '', text
    raw = m.group(1)
    raw = raw.replace('&', '/')
    parts = re.findall(r'[a-zA-Z]+', raw)
    mapped = []
    for p in parts:
        p = p.lower()
        if p in POS_MAP and POS_MAP[p] not in mapped:
            mapped.append(POS_MAP[p])
    rest = text[m.end():].strip()
    return '/'.join(mapped), rest

def all_pos(text):
    found = []
    for m in re.finditer(r'(?:n|v|vt|vi|adj|adv|prep|conj|pron|num|int|art|aux|modal|a|ad)\.', text, flags=re.I):
        key = m.group(0).rstrip('.').lower()
        if key in POS_MAP and POS_MAP[key] not in found:
            found.append(POS_MAP[key])
    return '/'.join(found)

def clean_def(text):
    text = clean_space(text)
    text = re.sub(r'【[^】]*】', '', text)
    text = re.sub(r'\[[^\]]*\]', '', text)
    # remove part-of-speech markers that appear in the middle of a merged definition
    text = re.sub(r'(?:n|v|vt|vi|adj|adv|prep|conj|pron|num|int|art|aux|modal|a|ad)\.\s*', '', text, flags=re.I)
    text = re.sub(r'\br\s+ad\.\s*', '', text, flags=re.I)
    text = re.sub(r'\s+(?=[\u4e00-\u9fff])', '；', text)
    text = re.sub(r'；{2,}', '；', text)
    text = re.sub(r'[；;]\s*[；;]', '；', text)
    text = re.sub(r'\s+', ' ', text).strip(' ;；,，')
    return text

def short_def(text):
    text = clean_space(text)
    text = re.sub(r'【[^】]*】', '', text)
    text = re.sub(r'\[[^\]]*\]', '', text)
    # remove parenthetical notes
    text = re.sub(r'\([^)]*\)', '', text)
    text = re.sub(r'（[^）]*）', '', text)
    # remove leading grammar words left over
    text = re.sub(r'^(?:r\s+)?(?:[a-zA-Z]{1,5}\.\s*)+', '', text).strip()
    # first sense
    parts = re.split(r'[；;，,]', text)
    text = parts[0] if parts else text
    text = re.sub(r'^[（(]\s*', '', text).strip(' 。.；;，,')
    if len(text) > 26:
        text = text[:25] + '…'
    return text

def clean_phone(s):
    s = clean_space(s or '')
    s = s.strip('[]/ ')
    s = s.replace(';', ', ')
    s = re.sub(r'\s+', ' ', s)
    return s

# ---------- build entries ----------
entries = {}
for e in q:
    name = e['name'].strip()
    trans = e.get('trans') or []
    raw_def = '；'.join(t.strip() for t in trans if t and t.strip())
    raw_def = clean_space(raw_def)
    # base headword
    base = norm_head(name)
    candidates = []
    if re.fullmatch(r'[A-Za-z]+', base):
        candidates.append(base)
    # grammar/form headwords like "good better best", "have has had had", "mean meant meant"
    if base and ' ' in base:
        first = base.split()[0]
        grammar_markers = ['比较级', '最高级', '过去式', '过去分词', '第三人称', '一般现在', '复数', 'modal', '人称', '时态']
        if re.fullmatch(r'[A-Za-z]+', first) and any(k in raw_def for k in grammar_markers):
            candidates.append(first)
    for c in candidates:
        key = c.lower()
        if key not in entries:
            entries[key] = {
                'word': c,
                'usphone': e.get('usphone', ''),
                'ukphone': e.get('ukphone', ''),
                'raw_def': raw_def,
                'source': 'qwerty',
            }
    # variants
    for v in extract_variants(name):
        key = v.lower()
        if key not in entries:
            entries[key] = {
                'word': v,
                'usphone': e.get('usphone', ''),
                'ukphone': e.get('ukphone', ''),
                'raw_def': raw_def,
                'source': 'variant',
            }

# Ensure high-value base words that appear as form lists
for extra in ['good', 'have', 'mean', 'does']:
    if extra not in entries:
        for e in q:
            name = e['name'].strip()
            if name.lower().startswith(extra + ' '):
                entries[extra] = {
                    'word': extra,
                    'usphone': e.get('usphone', ''),
                    'ukphone': e.get('ukphone', ''),
                    'raw_def': '；'.join(e.get('trans') or []),
                    'source': 'qwerty',
                }
                break

# ---------- choose exactly 3500 ----------
all_words = sorted(entries.keys())
# rank ascending = most frequent first; missing words at end
ranked = sorted(all_words, key=lambda w: (freq.get(w, 10**9), w))
drop = set(ranked[-(len(all_words) - 3500):])
selected = [w for w in all_words if w not in drop]
assert len(selected) == 3500, len(selected)

# ---------- definitions / phonetics ----------
def build_word(w):
    e = entries[w]
    wf_e = wf_map.get(w)
    raw = e.get('raw_def', '')
    qpos, qdef = parse_pos_prefix(raw)
    qdef = clean_def(qdef)
    qpos = qpos or ''
    # wordforest override
    pos = ''
    d = ''
    if wf_e:
        wpos = clean_space(wf_e.get('pos', ''))
        wdef = clean_space(wf_e.get('def', ''))
        wdef = re.sub(r'【[^】]*】', '', wdef)
        wdef = re.sub(r'\[[^\]]*\]', '', wdef)
        wdef = PRIVATE.sub('', wdef)
        # strip a leading pos if wordforest accidentally includes one
        p2, d2 = parse_pos_prefix(wdef)
        if p2:
            wdef = d2
        if wpos:
            tokens = re.findall(r'[a-zA-Z]+', wpos)
            mapped = []
            for t in tokens:
                t = t.lower()
                if t in POS_MAP and POS_MAP[t] not in mapped:
                    mapped.append(POS_MAP[t])
            pos = '/'.join(mapped)
        d = clean_def(wdef)
    if not d:
        d = qdef
        pos = pos or all_pos(raw) or qpos
    if not d:
        d = clean_space(raw)
    if not pos:
        pos = all_pos(raw) or qpos
    # final clean of d
    d = clean_def(d)
    s = short_def(d)
    if not s:
        s = d[:25]
    us = clean_phone(e.get('usphone', ''))
    uk = clean_phone(e.get('ukphone', ''))
    if not us and wf_e:
        us = clean_phone(wf_e.get('ph', ''))
    if not uk and wf_e:
        uk = clean_phone(wf_e.get('ph', ''))
    if not uk:
        uk = us
    if not us:
        us = uk
    return {
        'w': e['word'],
        'p': us,
        'k': uk,
        'pos': pos,
        'd': d,
        's': s,
        'raw': raw,
    }

built = {w: build_word(w) for w in selected}
# a few merged definitions read better with a manual tidy-up
for w, d in {
    'after': '在…之后；在…后面；后来；以后',
    'be': '是；成为（其人称和时态形式有 am, is, are, was, were, being, been）',
    'do': '做，干（第三人称单数 does，过去式 did，过去分词 done）',
    'mean': '意思是；意味着；意指',
}.items():
    if w in built:
        built[w]['d'] = d
        built[w]['s'] = short_def(d)

# ---------- examples from Tatoeba ----------
z = zipfile.ZipFile(TMP / 'cmn-eng.zip')
name = [n for n in z.namelist() if n.endswith('.txt')][0]
pairs = []
for line in z.read(name).decode('utf-8').splitlines():
    parts = line.split('\t')
    if len(parts) >= 3:
        pairs.append((parts[0].strip(), parts[1].strip()))

BAD = set('fuck shit bitch asshole rape sex sexy porn suicide kill killed killing gun guns drug drugs drunk cigarette smoking violence murder dead death die died dying'.split())
def acceptable(en):
    low = en.lower()
    if any(b in low for b in BAD):
        return False
    if len(en) < 8 or len(en) > 95:
        return False
    if en.count('"') or en.count('“') or en.count('”'):
        return False
    return True

# Prefer short, simple sentences. Keep a few candidates per word, then choose
# the one whose Chinese translation overlaps most with the Chinese definition.
CN_STOP = set('的了在是有和与就不也很都而及或被把让给对从到以于之其这那你我他她它们吗呢吧啊一个上下中里外来去说会能要可为所着过得地')
def cn_chars(s):
    return {c for c in s if '\u4e00' <= c <= '\u9fff' and c not in CN_STOP}

candidates = collections.defaultdict(list)
for en, zh in pairs:
    if not acceptable(en):
        continue
    low = en.lower()
    tokens = set(re.findall(r"[a-z]+(?:'[a-z]+)?", low))
    for w in tokens:
        if w in built:
            lst = candidates[w]
            # keep only the 14 shortest candidate sentences
            if len(lst) < 14:
                lst.append((en, zh))
            else:
                # replace the longest if this one is shorter
                worst = max(range(len(lst)), key=lambda i: len(lst[i][0]))
                if len(en) < len(lst[worst][0]):
                    lst[worst] = (en, zh)

examples = {}
for w, lst in candidates.items():
    target = cn_chars(built[w]['d'])
    best = None
    for en, zh in lst:
        overlap = len(target & cn_chars(zh))
        # shorter is better; semantic overlap is much better
        score = len(en) - overlap * 9
        if best is None or score < best[0]:
            best = (score, en, zh)
    if best:
        examples[w] = (best[1], best[2])

# ---------- category emoji ----------
CATS = [
    ('动物', '🐾', ['动物', '兽', '鸟', '鱼', '昆虫', '宠物', '动物园', '斑马', '猫', '狗', '马', '牛', '羊', '鸡', '鸭', '兔', '猴', '象', '熊', '狮', '虎', '鲸', '海豚', '熊猫', '蝴蝶', '蜜蜂', '蚂蚁', '蜘蛛', '蚊子', '苍蝇', '蛇', '青蛙', '乌龟', '企鹅', '鹰', '鸽子']),
    ('食物', '🍎', ['食物', '食品', '吃', '喝', '饭', '菜', '水果', '蔬菜', '肉', '面包', '牛奶', '茶', '咖啡', '糖', '盐', '味道', '饮料', '啤酒', '酒', '早餐', '午餐', '晚餐', '零食', '蛋糕', '巧克力', '冰淇淋', '三明治', '汉堡', '面条', '汤', '米', '麦', '豆', '蛋', '黄油', '奶酪', '蜂蜜', '胡椒', '酱油', '醋', '饿', '渴', '烹饪', '厨房', '厨师']),
    ('学习', '📚', ['学校', '学生', '学习', '教育', '课', '老师', '教师', '考试', '大学', '知识', '读', '写', '拼写', '字典', '词典', '作业', '班级', '年级', '校园', '图书馆', '教授', '研究', '科学', '数学', '物理', '化学', '历史', '地理', '文学', '语言', '语法', '单词', '词汇', '问题', '答案', '练习', '记忆', '毕业', '学位', '奖学金', '学院', '课程', '讲座', '黑板', '粉笔', '铅笔', '钢笔', '橡皮', '尺子', '书包', '课本', '教材', '笔记', '文章', '作文', '论文', '报告', '演讲', '讨论', '解释', '意思', '翻译']),
    ('家庭', '🏠', ['家庭', '父母', '父亲', '母亲', '兄弟', '姐妹', '孩子', '亲戚', '婚姻', '结婚', '丈夫', '妻子', '儿子', '女儿', '爷爷', '奶奶', '外公', '外婆', '叔叔', '阿姨', '表兄', '表弟', '侄子', '侄女', '邻居', '家', '家务', '家具', '房间', '卧室', '客厅', '厨房', '浴室', '花园', '阳台', '屋顶', '门', '窗', '墙', '地板', '楼梯']),
    ('自然', '🌿', ['自然', '天气', '雨', '雪', '风', '云', '太阳', '月亮', '星', '树', '花', '草', '山', '河', '海', '森林', '岛', '沙漠', '湖', '池塘', '瀑布', '岩石', '石头', '土壤', '泥土', '空气', '天空', '季节', '春天', '夏天', '秋天', '冬天', '温度', '气候', '环境', '污染', '植物', '种子', '叶子', '根', '果实', '收获', '农场', '田野', '草原', '火山', '地震', '洪水', '干旱', '风暴', '闪电', '雷', '彩虹', '日出', '日落', '海洋', '海滩', '海岸', '山谷', '洞穴', '冰川']),
    ('身体', '💪', ['身体', '头', '手', '脚', '眼', '耳', '鼻', '口', '牙', '病', '健康', '医', '医院', '医生', '护士', '药', '疼痛', '痛', '伤', '血', '心脏', '肺', '胃', '背', '肩', '腿', '膝', '手指', '脚趾', '皮肤', '头发', '脸', '嘴', '喉咙', '感冒', '发烧', '咳嗽', '头痛', '牙痛', '胃痛', '背痛', '伤口', '手术', '治疗', '病人', '疾病', '病毒', '细菌', '疫苗', '锻炼', '运动', '体重', '身高', '呼吸', '睡觉', '梦', '疲劳', '累']),
    ('情感', '💛', ['情感', '爱', '喜欢', '高兴', '快乐', '悲伤', '害怕', '生气', '惊讶', '希望', '担心', '恐惧', '焦虑', '紧张', '兴奋', '激动', '满意', '失望', '孤独', '寂寞', '同情', '可怜', '羡慕', '嫉妒', '骄傲', '自豪', '羞耻', '尴尬', '后悔', '遗憾', '感激', '感谢', '友善', '善良', '温柔', '耐心', '勇敢', '勇气', '诚实', '诚实', '信任', '心情', '情绪', '感情', '友谊', '朋友', '爱慕', '恨', '愤怒', '痛苦', '幸福', '愉快', '微笑', '笑', '哭', '眼泪']),
    ('工作', '💼', ['工作', '职业', '公司', '办公室', '生意', '商业', '雇', '工资', '同事', '经理', '老板', '员工', '职员', '秘书', '工程师', '律师', '记者', '作家', '画家', '音乐家', '科学家', '医生', '护士', '警察', '消防员', '士兵', '农民', '工人', '司机', '飞行员', '演员', '导演', '歌手', '舞蹈家', '运动员', '教练', '服务员', '售货员', '会计', '银行', '工厂', '车间', '会议', '项目', '任务', '职责', '经验', '简历', '面试', '退休', '失业', '招聘', '职业', '事业']),
    ('旅行', '✈️', ['旅行', '旅游', '交通', '车', '火车', '飞机', '船', '酒店', '机场', '票', '地图', '行李', '护照', '签证', '假期', '观光', '导游', '游客', '旅馆', '车站', '地铁', '公交', '出租车', '自行车', '摩托车', '汽车', '卡车', '道路', '街道', '桥', '方向', '距离', '公里', '英里', '出发', '到达', '旅程', '路线', '迷路', '导航', '驾驶', '乘客', '司机', '座位', '车厢', '码头', '港口', '灯塔', '景点', '纪念品']),
    ('科技', '💻', ['科学', '技术', '电脑', '网络', '手机', '机器', '发明', '电', '数字', '数据', '互联网', '网站', '软件', '硬件', '程序', '编程', '机器人', '人工智能', '实验', '研究', '发现', '宇宙', '太空', '卫星', '火箭', '飞船', '宇航员', '星球', '地球', '太阳系', '银河', '望远镜', '显微镜', '电池', '屏幕', '键盘', '鼠标', '打印机', '相机', '摄像机', '收音机', '电视', '录音机', '电话', '电报', '邮件', '电子邮件', '信息', '信号', '密码', '账户', '下载', '上传', '搜索', '点击', '连接', '无线', '电波', '激光', '能源', '核', '基因', '克隆', '机器人']),
    ('时间', '⏰', ['时间', '年', '月', '日', '小时', '分钟', '星期', '今天', '明天', '昨天', '过去', '未来', '现在', '早上', '上午', '中午', '下午', '晚上', '夜晚', '白天', '黎明', '黄昏', '周末', '假日', '节日', '生日', '世纪', '时代', '时期', '季节', '钟', '手表', '日历', '准时', '迟到', '早', '晚', '永远', '暂时', '立刻', '马上', '已经', '曾经', '即将', '最近', '古代', '现代', '当代', '历史', '传统', '习俗', '节日', '新年', '圣诞', '春节']),
    ('运动', '⚽', ['运动', '比赛', '足球', '篮球', '游泳', '跑', '跳', '球', '队', '赢', '输', '体育', '运动员', '教练', '裁判', '球场', '体育馆', '田径', '体操', '乒乓', '羽毛球', '排球', '网球', '棒球', '拳击', '摔跤', '滑雪', '滑冰', '骑行', '登山', '徒步', '钓鱼', '射击', '射箭', '赛跑', '马拉松', '冠军', '奖牌', '金牌', '银牌', '铜牌', '纪录', '训练', '锻炼', '健身', '力量', '速度', '胜利', '失败', '加油', '球迷']),
    ('艺术', '🎨', ['艺术', '音乐', '绘画', '电影', '戏剧', '舞蹈', '歌', '乐器', '钢琴', '小提琴', '吉他', '鼓', '笛子', '二胡', '唱歌', '歌手', '乐队', '音乐会', '演唱会', '舞台', '演员', '剧院', '电影院', '影片', '导演', '剧本', '角色', '表演', '演出', '展览', '博物馆', '美术馆', '画廊', '雕塑', '油画', '水彩', '素描', '设计', '摄影', '照片', '相机', '色彩', '颜色', '美丽', '漂亮', '风格', '作品', '诗人', '诗歌', '小说', '故事', '童话', '寓言', '漫画', '动画', '卡通', '娱乐', '爱好']),
    ('社会', '⚖️', ['法律', '政府', '国家', '政治', '社会', '权利', '义务', '犯罪', '警察', '战争', '和平', '军队', '法律', '法院', '法官', '律师', '监狱', '罪犯', '偷', '盗', '抢劫', '谋杀', '欺骗', '说谎', '公平', '正义', '自由', '民主', '选举', '投票', '总统', '国王', '女王', '皇帝', '王子', '公主', '公民', '人民', '群众', '公共', '社区', '社会', '人口', '文化', '文明', '宗教', '信仰', '教堂', '寺庙', '节日', '风俗', '道德', '责任', '规则', '秩序', '安全', '危险', '保护', '帮助', '慈善', '志愿者', '公益']),
    ('工具', '🔧', ['工具', '机器', '设备', '家具', '物品', '容器', '锤子', '钉子', '螺丝', '刀', '剪刀', '钥匙', '锁', '箱子', '盒子', '袋子', '篮子', '瓶子', '杯子', '碗', '盘子', '勺子', '叉子', '筷子', '锅', '壶', '炉子', '冰箱', '洗衣机', '电灯', '蜡烛', '镜子', '梳子', '牙刷', '毛巾', '肥皂', '伞', '绳子', '梯子', '刷子', '扫帚', '拖把', '垃圾桶', '信封', '邮票', '纸张', '卡片', '礼物', '包裹', '篮子', '桶', '水龙头', '管道', '轮子', '齿轮', '发动机', '引擎', '零件', '材料', '金属', '塑料', '玻璃', '木头', '布', '皮革', '纸', '黄金', '银', '铁', '钢', '铜']),
    ('服饰', '👕', ['衣服', '服装', '衬衫', '裙子', '裤子', '鞋', '帽子', '袜子', '手套', '围巾', '外套', '大衣', '夹克', '毛衣', '西装', '领带', '纽扣', '口袋', '拉链', '穿', '戴', '脱', '时尚', '漂亮', '颜色', '红色', '蓝色', '绿色', '黄色', '白色', '黑色', '棕色', '灰色', '紫色', '橙色', '粉色', '金色', '银色', '布料', '丝绸', '棉', '羊毛', '皮革', '珠宝', '项链', '戒指', '耳环', '手镯', '手表', '眼镜', '太阳镜', '雨衣', '泳衣', '制服', '校服']),
    ('数量', '🔢', ['数', '数字', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '百', '千', '万', '百万', '十亿', '零', '第一', '第二', '第三', '半', '双', '对', '打', ' dozen', '许多', '大量', '少数', '多数', '全部', '部分', '数量', '总数', '增加', '减少', '加', '减', '乘', '除', '计算', '数学', '几何', '面积', '体积', '长度', '宽度', '高度', '重量', '速度', '比例', '百分比', '分数', '小数', '整数', '平均', '大约', '左右', '超过', '少于', '等于', '差不多']),
]
DEFAULT_IC = '📘'
DEFAULT_CT = '词汇'

def category_for(w, d):
    text = (w + ' ' + d).lower()
    for label, ic, kws in CATS:
        for kw in kws:
            if kw.lower() in text:
                return ic, label
    return DEFAULT_IC, DEFAULT_CT

# ---------- assemble ----------
out = []
for w in selected:
    b = built[w]
    ex, ez = examples.get(w, ('', ''))
    ez = cc.convert(ez) if ez else ''
    if ez:
        ez = re.sub(r'\s+([，。！？；：])', r'\1', ez)
        ez = re.sub(r'([\u4e00-\u9fff])\s+([A-Za-z0-9])', r'\1\2', ez)
        ez = re.sub(r'([A-Za-z0-9])\s+([\u4e00-\u9fff])', r'\1\2', ez)
    # strip example attribution artifacts and odd quotes
    ex = clean_space(ex)
    ez = clean_space(ez)
    ic, ct = category_for(w, b['s'])
    out.append({
        'w': b['w'],
        'p': b['p'],
        'k': b['k'],
        'pos': b['pos'],
        'd': b['d'],
        's': b['s'],
        'e': ex,
        'z': ez,
        'ic': ic,
        'ct': ct,
    })

# sort alphabetically, case-insensitive
out.sort(key=lambda x: x['w'].lower())

# validation
assert len(out) == 3500, len(out)
assert len({x['w'].lower() for x in out}) == 3500
for x in out:
    assert re.fullmatch(r'[A-Za-z]+', x['w']), x['w']
    assert x['d'], x['w']
    assert x['s'], x['w']
    if x['e']:
        assert x['w'].lower() in x['e'].lower(), (x['w'], x['e'])

# stats
print('selected', len(out))
print('examples', sum(1 for x in out if x['e']))
print('with phonetics', sum(1 for x in out if x['p']))
print('with pos', sum(1 for x in out if x['pos']))
print('dropped sample', sorted(drop)[:80])
print('categories', collections.Counter(x['ct'] for x in out).most_common())
for w in ['abandon','ability','good','have','mean','schoolbag','fluency','zebra','zoo','zoom','yoghurt','a','an','be','do','after']:
    x = next((x for x in out if x['w'].lower() == w), None)
    print(w, x)

# write data JS
target = Path(r'D:\百度网盘下载内容\上海家教\单词闯关\assets\words.js')
js = '/* 3500 高考核心词数据。例句来自 Tatoeba（CC-BY 2.0 FR），中文释义基于公开高考词表整理。 */\n'
js += 'window.WORDS=' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';\n'
target.write_text(js, encoding='utf-8')
print('wrote', target, target.stat().st_size)
