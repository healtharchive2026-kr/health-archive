# -*- coding: utf-8 -*-
"""식품안전나라 개별인정원료 게시물에 첨부된 '소비자 리포트' PDF를 자동 수집한다.

소비자 리포트는 인정 공고보다 늦게 같은 게시물에 첨부되므로, report가 비어 있는
원료만 다시 확인해 받는다. R2 환경변수가 있으면 reports/<인정번호>.pdf로 올리고
업로드에 성공한 원료만 ingredients 데이터에 연결한다.

  python scripts/fetch_consumer_reports.py            # 내려받기 + (R2 키가 있으면) 업로드·연결
  python scripts/fetch_consumer_reports.py --link     # 로컬 reports/에 있는 파일을 업로드 없이 연결
"""
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from _data_files import read_records, write_records
from _status import touch
import json
from update_ingredients import DATA_FILE, JS_FILE, DETAIL_URL, LIST_URL, get, log, normalize_notice, post

BASE_DIR = Path(__file__).resolve().parent.parent
REPORT_DIR = BASE_DIR / 'reports'
DOWNLOAD_URL = 'https://www.foodsafetykorea.go.kr/common/downloadAttchdFile.do'
FIRST_REPORT_YEAR = 2017  # 그 이전 인정 원료는 소비자 리포트가 대부분 발간되지 않았다.
ATTACH_RE = re.compile(r"downloadFile\('([^']*)',\s*'([^']*)',\s*'([^']*)',\s*'([^']*)',\s*'([^']*)'\)")


def board_posts(needed):
    """게시판을 100건씩 넘기며 필요한 인정번호의 게시물 번호를 찾는다."""
    found, start = {}, 1
    while needed - set(found) and start < 3000:
        raw = post(LIST_URL, {"menu_no": "2660", "bbs_no": "bbs987", "ctgry_type_cd": "CTG_TYPE01",
                              "ctgryno": "1207", "start_idx": str(start), "show_cnt": "100"})
        items = json.loads(raw).get('list', [])
        if not items:
            break
        for item in items:
            found.setdefault(normalize_notice(item.get('titl', '')), item['ntctxt_no'])
        start += 100
    return found


def find_report(ntctxt_no):
    page = get(f"{DETAIL_URL}?menu_no=2660&menu_grp=MENU_NEW01&bbs_no=bbs987&ntctxt_no={ntctxt_no}")
    for path, physical, logical, ftype, ecm in ATTACH_RE.findall(page):
        if ftype.lower() == 'pdf' and '리포트' in logical.replace(' ', ''):
            return {'filePath': path, 'fileName': physical, 'orgFileName': logical,
                    'file_type_cd': ftype, 'ecm_file_no': ecm}
    return None


def download(form, dest):
    req = urllib.request.Request(
        DOWNLOAD_URL, data=urllib.parse.urlencode(form).encode(),
        headers={'User-Agent': 'Mozilla/5.0', 'Referer': 'https://www.foodsafetykorea.go.kr/portal/board/boardDetail.do'})
    body = urllib.request.urlopen(req, timeout=60).read()
    if body[:5] != b'%PDF-':
        raise ValueError('PDF가 아닌 응답')
    dest.write_bytes(body)


def r2_client():
    if not all(os.environ.get(k) for k in ('R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY')):
        return None
    import boto3
    from botocore.config import Config
    return boto3.client('s3', endpoint_url=os.environ['R2_ENDPOINT'].rstrip('/'),
                        aws_access_key_id=os.environ['R2_ACCESS_KEY_ID'],
                        aws_secret_access_key=os.environ['R2_SECRET_ACCESS_KEY'],
                        region_name='auto', config=Config(signature_version='s3v4'))


def main():
    link_only = '--link' in sys.argv
    rows = read_records(DATA_FILE, JS_FILE)
    missing = {r['noticeNo']: r for r in rows if r.get('noticeNo') and not r.get('report')
               and int(re.search(r'\d{4}', r['noticeNo']).group()) >= FIRST_REPORT_YEAR}
    REPORT_DIR.mkdir(exist_ok=True)
    s3 = None if link_only else r2_client()
    linked = []

    if link_only:
        for notice, row in missing.items():
            if (REPORT_DIR / f"{notice}.pdf").exists():
                row['report'] = f"{notice}.pdf"
                linked.append(notice)
    else:
        posts = board_posts(set(missing))
        for notice, row in missing.items():
            ntctxt = posts.get(notice)
            if not ntctxt:
                continue
            try:
                form = find_report(ntctxt)
                if not form:
                    continue
                dest = REPORT_DIR / f"{notice}.pdf"
                download(form, dest)
                if s3:
                    s3.upload_file(str(dest), os.environ.get('R2_BUCKET', 'healtharchive-assets'), f"reports/{notice}.pdf",
                                   ExtraArgs={'ContentType': 'application/pdf', 'CacheControl': 'public, max-age=86400'})
                    row['report'] = f"{notice}.pdf"
                    linked.append(notice)
                log(f"consumer report {'linked' if s3 else 'downloaded'}: {notice} ({dest.stat().st_size} bytes)")
            except Exception as exc:
                log(f"WARN consumer report {notice}: {exc}")
            time.sleep(1)

    if linked:
        write_records(rows, DATA_FILE, JS_FILE, 'INGREDIENTS_DATA')
    log(f"DONE consumer reports: linked={len(linked)} still_missing={len(missing) - len(linked)}")
    touch('consumer_reports', count=sum(1 for r in rows if r.get('report')), new_count=len(linked))


if __name__ == '__main__':
    main()
