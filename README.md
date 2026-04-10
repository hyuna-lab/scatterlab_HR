# ScatterLab HR 자동화

스캐터랩 HR팀의 채용 및 업무 자동화 스크립트 모음입니다.

---

## 프로젝트 목록

### 1. 위클리 리크루팅 리포트 (`generate-report.js`)
매주 목요일 18시 자동 실행 (launchd 트리거).
- Notion 아웃바운드 DB에서 발송/응답/퍼널 데이터를 읽어 위클리 리포트 페이지 자동 생성
- 오가닉 유입 현황은 `data/weekly.xlsx` 수동 입력 필요

### 2. 아침 자동화 (`morning-automation.gs`)
Google Apps Script — 매일 평일 오전 9시 자동 실행.
- **스크럼 보드**: 오늘 Google Calendar 이벤트를 MO스크럼보드 DB에 신현아 카드로 생성
- **티타임 노트**: '티타임' 포함 이벤트는 채용 티타임 노트 DB에 노트 템플릿 자동 생성

### 3. 서류 스크리닝 봇 (`screen-resumes.js`)
그리팅에서 지원자 이력서를 가져와 AI로 스크리닝 점수 산정.
- 가중 합산 + 소프트 신호 보정 방식 (`feedback_screening_score.md` 기준)
- 결과를 Notion에 자동 저장

### 4. 리쿠르터 콜 자동화 (`recruiter-call-automation.gs`)
Google Apps Script.
- Google Calendar에서 리쿠르터 콜 일정 감지 → Notion 페이지 자동 생성
- Gemini 회의록 이메일 감지 → Notion 페이지에 회의록 자동 추가

### 5. 리쿠르터 콜 → Notion 연동 (`recruiter-call-to-notion.gs`)
Google Docs에서 리쿠르터 콜 내용을 Notion으로 직접 전송하는 Apps Script.

### 6. AI 리크루팅 에이전트 (`recruiting-agent.js`)
후보자 탐색 및 아웃리치를 보조하는 AI 에이전트.

### 7. 데이터 스크래핑
| 파일 | 설명 |
|------|------|
| `scrape-greeting.js` | 그리팅 지원자 목록 스크래핑 |
| `scrape-greeting-detail.js` | 그리팅 지원자 상세 정보 스크래핑 |
| `scrape-remember.js` | 리멤버 인재풀 스크래핑 |

### 8. Notion 데이터 관리
| 파일 | 설명 |
|------|------|
| `add-professor-candidates.js` | 교수 추천 후보자 Notion 일괄 추가 |
| `add-specific-candidates.js` | 특정 후보자 Notion 일괄 추가 |
| `migrate-to-notion.js` | 기존 데이터 Notion 마이그레이션 |
| `update-followup-dates.js` | 팔로업 날짜 자동 업데이트 |
| `import-remember-resumes.py` | 리멤버 이력서 Notion 임포트 |

### 9. 기타
| 파일 | 설명 |
|------|------|
| `email_script.js` | 이메일 자동화 |
| `resume-analyzer.html` | 이력서 분석 웹 툴 |
| `리포트_생성_방법.md` | 위클리 리포트 수동 실행 가이드 |

---

## 환경 설정

### `.env` 파일 (로컬 전용, git 제외)
```
NOTION_TOKEN=your_notion_token
OUTBOUND_DB_ID=your_db_id
ANTHROPIC_API_KEY=your_api_key
GREETING_EMAIL=your_email
GREETING_PASSWORD=your_password
GREETING_OPENING_ID=your_opening_id
GREETING_WORKSPACE_ID=your_workspace_id
```

### Apps Script 토큰
`morning-automation.gs`, `recruiter-call-automation.gs` 상단의 `YOUR_NOTION_TOKEN` 을 실제 Notion Integration 토큰으로 교체 후 사용.

---

## 자동화 실행 구조

```
매일 오전 9시 (Google Apps Script)
└── morning-automation.gs
    ├── 스크럼 보드 카드 생성 (MO스크럼보드 DB)
    └── 티타임 노트 생성 (채용 티타임 노트 DB)

매주 목요일 18시 (launchd)
└── generate-report.js
    └── 위클리 리크루팅 리포트 → Notion
```
