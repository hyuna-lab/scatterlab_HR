#!/usr/bin/env python3
"""
리멤버 이력서 PDF → 아웃바운드 리크루팅 관리 Notion DB 임포트
- 이름, 현재 회사 추출
- 접촉 채널: 리멤버, 응답 결과: 무응답, 직군/포지션: 전략기획
- 커피챗 전송 날짜: 파일명의 날짜 (260306 → 2026-03-06)
"""

import os
import re
import sys
import json
import time
import requests
from io import StringIO
from pathlib import Path
from pdfminer.high_level import extract_text_to_fp
from pdfminer.layout import LAParams

NOTION_TOKEN = "YOUR_NOTION_TOKEN"
DB_ID = "3128134480b9808c9c92ee314bf3827a"
PDF_DIR = "/Users/hyunah/Desktop/리멤버 이력서"

headers = {
    "Authorization": f"Bearer {NOTION_TOKEN}",
    "Content-Type": "application/json",
    "Notion-Version": "2022-06-28",
}


def extract_pdf_text(pdf_path):
    output = StringIO()
    with open(pdf_path, "rb") as f:
        extract_text_to_fp(f, output, laparams=LAParams(), output_type="text", codec="utf-8")
    return output.getvalue()


def parse_resume(text, filename):
    lines = [l.strip() for l in text.split("\n") if l.strip()]

    # 이름: 파일명에서 추출 (코드_이름_날짜.pdf)
    # 파일명 파싱
    stem = Path(filename).stem  # e.g. EKY5938_오준엽_260306
    parts = stem.split("_")
    # 이름은 두 번째 파트이나 OO 마스킹된 경우 PDF 텍스트에서 추출
    # PDF 첫 줄: 코드, 두 번째 줄: 이름
    name = None
    for i, line in enumerate(lines):
        if re.match(r'^[A-Z]{3}\d{4}$', line):  # 코드 라인
            if i + 1 < len(lines):
                name = lines[i + 1]
            break

    # 현재 회사: "재직 중"이 포함된 줄 앞에 있는 회사명
    current_company = None
    for i, line in enumerate(lines):
        if "재직 중" in line:
            # "재직 중"과 같은 줄에 회사명이 있을 수 있음: "보스톤컨설팅그룹 2022.01 ~ 재직 중"
            # 또는 이전 줄에 회사명이 있을 수 있음
            # 먼저 같은 줄에서 추출 시도
            # 날짜 패턴 및 "재직 중" 제거 후 남는 텍스트
            cleaned = re.sub(r'\d{4}\.\d{2}\s*~\s*재직 중', '', line).strip()
            cleaned = re.sub(r'\d+년\s*\d*개월', '', cleaned).strip()
            cleaned = re.sub(r'\d+년', '', cleaned).strip()
            if cleaned:
                current_company = cleaned
            else:
                # 이전 줄 확인
                for j in range(i - 1, max(i - 4, -1), -1):
                    prev = lines[j]
                    # 날짜/숫자/직책이 아닌 라인
                    if (not re.search(r'\d{4}', prev) and
                        not re.search(r'총\s*\d+년', prev) and
                        not prev in ['경력', '학력', '전문 분야', '스킬', '외국어', '메모']):
                        current_company = prev
                        break
            break

    # 날짜 파싱: 260306 → 2026-03-06
    date_match = re.search(r'_(\d{6})$', Path(filename).stem)
    contact_date = None
    if date_match:
        d = date_match.group(1)
        contact_date = f"20{d[:2]}-{d[2:4]}-{d[4:6]}"

    return name, current_company, contact_date


def create_notion_entry(name, current_company, contact_date):
    properties = {
        "이름": {"title": [{"text": {"content": name or "이름 미상"}}]},
        "접촉 채널": {"select": {"name": "리멤버"}},
        "응답 결과": {"select": {"name": "무응답"}},
        "직군/포지션": {"select": {"name": "전략기획"}},
    }
    if current_company:
        properties["현재 회사"] = {"rich_text": [{"text": {"content": current_company}}]}
    if contact_date:
        properties["커피챗 전송 날짜"] = {"date": {"start": contact_date}}

    payload = {
        "parent": {"database_id": DB_ID},
        "properties": properties,
    }

    resp = requests.post(
        "https://api.notion.com/v1/pages",
        headers=headers,
        json=payload,
    )
    if resp.status_code == 200:
        return True, resp.json().get("id")
    else:
        return False, resp.text


def main():
    pdf_files = sorted(Path(PDF_DIR).glob("*.pdf"))
    print(f"PDF 파일 {len(pdf_files)}개 발견\n")

    success_count = 0
    fail_count = 0
    results = []

    for i, pdf_path in enumerate(pdf_files, 1):
        try:
            text = extract_pdf_text(str(pdf_path))
            name, company, date = parse_resume(text, pdf_path.name)

            if not name:
                print(f"[{i:2d}/{len(pdf_files)}] ⚠️  이름 추출 실패: {pdf_path.name}")
                fail_count += 1
                results.append({"file": pdf_path.name, "status": "fail", "reason": "name not found"})
                continue

            ok, result = create_notion_entry(name, company, date)
            if ok:
                print(f"[{i:2d}/{len(pdf_files)}] ✓  {name} | {company or '-'} | {date or '-'}")
                success_count += 1
                results.append({"file": pdf_path.name, "name": name, "company": company, "date": date, "status": "ok", "page_id": result})
            else:
                print(f"[{i:2d}/{len(pdf_files)}] ✗  {name} | 노션 오류: {result[:100]}")
                fail_count += 1
                results.append({"file": pdf_path.name, "name": name, "status": "fail", "reason": result[:200]})

            # API rate limit 방지
            time.sleep(0.35)

        except Exception as e:
            print(f"[{i:2d}/{len(pdf_files)}] ✗  오류: {pdf_path.name} → {e}")
            fail_count += 1
            results.append({"file": pdf_path.name, "status": "error", "reason": str(e)})

    print(f"\n완료: 성공 {success_count}개, 실패 {fail_count}개")

    # 결과 저장
    with open("/Users/hyunah/Personal_Project/import_results.json", "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    print("결과 저장: import_results.json")


if __name__ == "__main__":
    main()
