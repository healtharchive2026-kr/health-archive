# -*- coding: utf-8 -*-
"""
식품안전나라 '개별인정원료' 게시판(menu_no=2660, ctgryno=1207)을 주기적으로
조회하여 새로 인정된 원료를 data/ingredients.json에 자동으로 추가하는 스크립트.

Windows 작업 스케줄러에 등록해서 매일 자동 실행하도록 구성한다.
"""
import json
import html as html_lib
import os
import re
import sys
import time
import urllib.request
import urllib.parse
from datetime import datetime
from _status import touch
from _data_files import read_records, write_records
from _radar import record_new

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_FILE = os.path.join(BASE_DIR, 'data', 'ingredients.json')
JS_FILE = os.path.join(BASE_DIR, 'data', 'ingredients.js')
LOG_FILE = os.path.join(BASE_DIR, 'scripts', 'update_log.txt')

LIST_URL = "https://www.foodsafetykorea.go.kr/portal/board/boardList.do"
DETAIL_URL = "https://www.foodsafetykorea.go.kr/portal/board/boardDetail.do"

POST_HEADERS = {
    "Content-Type": "application/x-www-form-urlencoded",
    "X-Requested-With": "XMLHttpRequest",
    "User-Agent": "Mozilla/5.0",
}

GET_HEADERS = {
    "User-Agent": "Mozilla/5.0",
    "Accept": "*/*",
    "Accept-Encoding": "identity",
}

CATEGORY_RULES = [
    ("어린이", "키 성장"),
    ("키성장", "키 성장"),
    ("키 성장", "키 성장"),
    ("기억력", "기억력 개선"),
    ("인지기능", "인지 개선"),
    ("인지력", "인지 개선"),
    ("긴장완화", "긴장 완화"),
    ("긴장 완화", "긴장 완화"),
    ("수면", "수면"),
    ("피로", "피로 개선"),
    ("치아", "치아 건강"),
    ("잇몸", "잇몸 건강"),
    ("눈 건강", "눈 건강"),
    ("황반색소", "눈 건강"),
    ("피부", "피부 건강"),
    ("모발", "모발 건강"),
    ("기관·기관지", "호흡기 건강"),
    ("기관지", "호흡기 건강"),
    ("기침", "호흡기 건강"),
    ("가래", "호흡기 건강"),
    ("간 건강", "간 건강"),
    ("간손상", "간 건강"),
    ("위 건강", "위 건강"),
    ("위 점막", "위 건강"),
    ("장 건강", "장 건강"),
    ("배변활동", "장 건강"),
    ("체지방", "체지방 감소"),
    ("칼슘", "칼슘"),
    ("혈당", "혈당"),
    ("갱년기 여성", "여성 갱년기"),
    ("여성 건강", "여성 갱년기"),
    ("갱년기 남성", "남성 갱년기"),
    ("월경", "월경"),
    ("중성지방", "혈중중성지방"),
    ("콜레스테롤", "콜레스테롤"),
    ("혈압", "혈압조절"),
    ("혈행", "혈행개선"),
    ("면역과민", "면역과민"),
    ("코상태", "면역과민"),
    ("면역기능", "면역"),
    ("면역 기능", "면역"),
    ("면역", "면역"),
    ("항산화", "항산화"),
    ("관절", "관절 건강"),
    ("연골", "관절 건강"),
    ("뼈 건강", "뼈 건강"),
    ("근력", "근력 개선"),
    ("운동수행능력", "운동수행능력"),
    ("질 건강", "질 건강"),
    ("전립선", "전립선 건강"),
    ("요로", "요로 건강"),
]


def clean_text(value):
    """Decode HTML entities and normalize whitespace from upstream board fields."""
    decoded = html_lib.unescape(str(value or '')).replace('\xa0', ' ')
    return re.sub(r'\s+', ' ', decoded).strip()


def sanitize_ingredients(ingredients):
    changed = 0
    text_fields = ('name', 'company', 'category', 'efficacy', 'dailyIntake', 'intakeBase')
    for row in ingredients:
        for key in text_fields:
            if key not in row:
                continue
            original = row.get(key) or ''
            cleaned = clean_text(original)
            if cleaned != original:
                row[key] = cleaned
                changed += 1
    return changed


def infer_category(text):
    normalized = re.sub(r'\s+', ' ', text or '').strip()
    if not normalized:
        return ''

    matches = []
    for keyword, category in CATEGORY_RULES:
        if keyword in normalized and category not in matches:
            matches.append(category)

    if not matches:
        return ''

    # 같은 계열의 표현이 여러 번 잡힌 것은 첫 카테고리로 정리하고,
    # 서로 다른 기능성이 섞인 경우에는 기존 데이터 관례에 맞춰 복합으로 둔다.
    return matches[0] if len(matches) == 1 else '복합'


def fill_missing_categories(ingredients):
    changed = 0
    for row in ingredients:
        if (row.get('category') or '').strip():
            continue
        category = infer_category(' '.join([
            row.get('efficacy') or '',
            row.get('name') or '',
        ]))
        if category:
            row['category'] = category
            changed += 1
    return changed


def log(msg):
    ts = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    line = f"[{ts}] {msg}"
    print(line)
    with open(LOG_FILE, 'a', encoding='utf-8') as f:
        f.write(line + '\n')


def post(url, data):
    body = urllib.parse.urlencode(data).encode('utf-8')
    req = urllib.request.Request(url, data=body, headers=POST_HEADERS, method='POST')
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.read().decode('utf-8', errors='replace')


def get(url):
    req = urllib.request.Request(url, headers=GET_HEADERS, method='GET')
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.read().decode('utf-8', errors='replace')


def fetch_list(show_cnt=20):
    raw = post(LIST_URL, {
        "menu_no": "2660",
        "bbs_no": "bbs987",
        "ctgry_type_cd": "CTG_TYPE01",
        "ctgryno": "1207",
        "start_idx": "1",
        "show_cnt": str(show_cnt),
    })
    data = json.loads(raw)
    return data.get('list', [])


def normalize_notice(text):
    m = re.search(r'제(\d{4})-(\d+)호', text or '')
    if not m:
        return None
    return f"제{int(m.group(1))}-{int(m.group(2))}호"


def fetch_detail(ntctxt_no):
    html = get(
        f"{DETAIL_URL}?menu_no=2660&menu_grp=MENU_NEW01&bbs_no=bbs987"
        f"&ntctxt_no={ntctxt_no}&ctgry_type_cd=CTG_TYPE01&ctgryno=1207"
    )
    m = re.search(r'<p id="bdt_pre">(.*?)</p>', html, re.S)
    block = m.group(1) if m else html

    def field(label):
        fm = re.search(rf'○\s*{label}\s*[:：]\s*(.+?)(?:</span>|</div>|<br|$)', block)
        if not fm:
            return ''
        val = re.sub(r'<[^>]+>', '', fm.group(1))
        return clean_text(val)

    def field_bulleted(label):
        # 기능성이 여러 개면 "○ 기능성내용 :&nbsp;" 뒤 <div>마다 "&nbsp;-&nbsp; 항목"으로 온다.
        fm = re.search(rf'○\s*{label}(.*?)(?=○|$)', block, re.S)
        if not fm:
            return ''
        lines = [clean_text(t) for t in re.sub(r'<[^>]+>', '\n', fm.group(1)).split('\n')]
        items = [t.lstrip('-').strip() for t in lines if t.startswith('-')]
        return ' - '.join(i for i in items if i)

    name = field('원료명')
    notice_raw = field('인정번호')
    company = field('업체명')
    efficacy = clean_text(field('기능성내용')) or field_bulleted('기능성내용')
    daily_intake = field('일일섭취량')

    notice_no = normalize_notice(notice_raw) or normalize_notice(html)
    # 인정번호 필드: "제2026-33호(2026.10.1.)" → 인정일
    date_m = re.search(r'\((\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?)\)', notice_raw)
    approval_date = re.sub(r'\s+', '', date_m.group(1)) if date_m else ''
    if approval_date and not approval_date.endswith('.'):
        approval_date += '.'
    year_m = re.search(r'제(\d{4})-', notice_no or '')
    return {
        'name': name,
        'noticeNo': notice_no,
        'year': int(year_m.group(1)) if year_m else None,
        'approvalDate': approval_date or None,
        'company': company,
        'category': infer_category(efficacy) if efficacy else infer_category(name),
        'efficacy': efficacy,
        'dailyIntake': daily_intake,
        'report': None,
    }


def main():
    ingredients = read_records(DATA_FILE, JS_FILE)
    sanitized_count = sanitize_ingredients(ingredients)
    filled_count = fill_missing_categories(ingredients)

    known_notices = {r['noticeNo'] for r in ingredients if r.get('noticeNo')}
    max_id = max((r.get('id', 0) for r in ingredients), default=0)

    try:
        items = fetch_list(show_cnt=40)
    except Exception as e:
        log(f"ERROR fetching list: {e}")
        sys.exit(1)

    # 최근 게시물 중 인정일·연도·기능성이 비어 있는 기존 레코드는 상세에서 빈 칸만 채운다.
    by_notice = {r.get('noticeNo'): r for r in ingredients}
    for item in items:
        row = by_notice.get(normalize_notice(item.get('titl', '')))
        if not row or all(str(row.get(k) or '').strip() for k in ('year', 'approvalDate', 'efficacy', 'category')):
            continue
        try:
            detail = fetch_detail(item.get('ntctxt_no'))
        except Exception as e:
            log(f"WARN: failed to refill {row.get('noticeNo')}: {e}")
            continue
        for key in ('year', 'approvalDate', 'efficacy', 'category'):
            if not str(row.get(key) or '').strip() and detail.get(key):
                row[key] = detail[key]
                filled_count += 1
        time.sleep(1)

    new_count = 0
    radar_entries = []
    for item in items:
        notice_no = normalize_notice(item.get('titl', ''))
        if not notice_no or notice_no in known_notices:
            continue

        ntctxt_no = item.get('ntctxt_no')
        try:
            detail = fetch_detail(ntctxt_no)
        except Exception as e:
            log(f"WARN: failed to fetch detail for {notice_no}: {e}")
            continue

        if not detail['noticeNo']:
            detail['noticeNo'] = notice_no
        if not detail['name']:
            # fallback: parse name from list title "원료명(업체, 제xxxx-x호)"
            tm = re.match(r'^(.*?)\(', item.get('titl', ''))
            detail['name'] = tm.group(1).strip() if tm else item.get('titl', '')

        max_id += 1
        detail['id'] = max_id
        ingredients.append(detail)
        known_notices.add(detail['noticeNo'])
        new_count += 1
        radar_entries.append({
            'title': detail['name'],
            'meta': ' · '.join(filter(None, [detail.get('noticeNo'), detail.get('category')])),
            'link': 'ingredients',
        })
        log(f"added {detail['noticeNo']} - {detail['name']}")
        time.sleep(1)  # be polite to the server

    record_new('ingredients', radar_entries)

    if new_count or filled_count or sanitized_count:
        write_records(ingredients, DATA_FILE, JS_FILE, 'INGREDIENTS_DATA')
        log(
            f"DONE: {new_count} new ingredient(s) added, "
            f"{filled_count} category value(s) filled, "
            f"{sanitized_count} text value(s) sanitized. total={len(ingredients)}"
        )
    else:
        log("DONE: no new ingredients found.")

    touch('ingredients', count=len(ingredients), new_count=new_count)


if __name__ == '__main__':
    main()
