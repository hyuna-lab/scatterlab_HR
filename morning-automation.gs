// ============================================================
// 아침 자동화 스크립트 (매일 오전 9시 실행)
// 1. 오늘 캘린더 이벤트 → 신현아 스크럼 보드 카드 생성
// 2. 캘린더 '티타임' 이벤트 → 채용 티타임 노트 생성
//
// [설치 방법]
// 1. https://script.google.com → 새 프로젝트 생성
// 2. 이 파일 전체 붙여넣기 → 저장
// 3. 상단 메뉴 실행 → setupTrigger 선택 → 권한 허용
// 4. 끝! 이후 평일 매일 오전 9시 자동 실행
// ============================================================

// ─────────────────────────────────────────
// 설정값
// ─────────────────────────────────────────
const NOTION_TOKEN_SCRUM    = 'YOUR_NOTION_TOKEN_SCRUM';    // 스크럼 보드용 (리쿠르터 콜 자동화 integration)
const NOTION_TOKEN_RECRUIT  = 'YOUR_NOTION_TOKEN_RECRUIT';  // 채용 티타임 노트용 (아웃바운드 리크루팅 관리 integration)

const SCRUM_DB_ID           = '3348134480b981c18368f42b592211b8'; // MO스크럼보드 DB
const TEATIME_DB_ID         = '1738134480b980abb345cf448ee52973'; // 채용 티타임 노트 DB
const HYUNAH_NOTION_ID      = '67ecefcc-12a9-4bf0-b36b-063c723155c8'; // 신현아 Notion 유저 ID

const KR_HOLIDAY_CAL_ID     = 'ko.south_korea#holiday@group.v.calendar.google.com';

// ─────────────────────────────────────────
// 트리거 설정 (최초 1회 실행)
// ─────────────────────────────────────────
function setupTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('morningAutomation')
    .timeBased()
    .everyDays(1)
    .atHour(9)
    .create();

  Logger.log('✅ 트리거 설정 완료 — 평일 매일 오전 9시 실행');
}

// ─────────────────────────────────────────
// 메인 함수
// ─────────────────────────────────────────
function morningAutomation() {
  const today = new Date();

  // 주말 스킵
  const dow = today.getDay();
  if (dow === 0 || dow === 6) {
    Logger.log('주말 — 스킵');
    return;
  }

  // 한국 공휴일 스킵
  if (isKoreanHoliday(today)) {
    Logger.log('공휴일 — 스킵');
    return;
  }

  // 오늘 캘린더 이벤트
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0);
  const end   = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59);
  const events = CalendarApp.getDefaultCalendar().getEvents(start, end);

  Logger.log(`오늘 이벤트 ${events.length}개`);

  // 1. 스크럼 보드 카드 생성
  createScrumBoard(today, events);

  // 2. 티타임 이벤트 → 채용 티타임 노트 생성
  events.forEach(event => {
    if (event.getTitle().includes('티타임')) {
      createTeaTimeNote(event);
    }
  });
}

// ─────────────────────────────────────────
// 1. 스크럼 보드 카드 생성
// ─────────────────────────────────────────
function createScrumBoard(date, events) {
  const dateStr = Utilities.formatDate(date, 'Asia/Seoul', 'yyyy-MM-dd');

  // 중복 방지: 오늘 신현아 카드가 이미 있으면 스킵
  const check = notionRequest('POST', `/databases/${SCRUM_DB_ID}/query`, {
    filter: {
      and: [
        { property: '스크럼일자', date: { equals: dateStr } },
        { property: '담당자', people: { contains: HYUNAH_NOTION_ID } }
      ]
    }
  }, NOTION_TOKEN_SCRUM);

  if (check.results && check.results.length > 0) {
    Logger.log(`스크럼 보드 이미 존재 (${dateStr}) — 스킵`);
    return;
  }

  // 카드 생성
  const page = notionRequest('POST', '/pages', {
    parent: { database_id: SCRUM_DB_ID },
    properties: {
      '이름':      { title: [{ text: { content: '' } }] },
      '스크럼일자': { date: { start: dateStr } },
      '담당자':    { people: [{ id: HYUNAH_NOTION_ID }] }
    }
  }, NOTION_TOKEN_SCRUM);

  if (!page.id) {
    Logger.log('❌ 스크럼 보드 생성 실패: ' + JSON.stringify(page));
    return;
  }

  // 이벤트 → to-do 블록
  if (events.length > 0) {
    const todoBlocks = events.map(e => ({
      object: 'block',
      type: 'to_do',
      to_do: {
        rich_text: [{ type: 'text', text: { content: e.getTitle() } }],
        checked: false
      }
    }));

    notionRequest('PATCH', `/blocks/${page.id}/children`, { children: todoBlocks }, NOTION_TOKEN_SCRUM);
  }

  Logger.log(`✅ 스크럼 보드 생성 (${dateStr}) — ${events.length}개 항목`);
}

// ─────────────────────────────────────────
// 2. 채용 티타임 노트 생성
// ─────────────────────────────────────────
function createTeaTimeNote(event) {
  const title   = event.getTitle();
  const dateStr = Utilities.formatDate(event.getStartTime(), 'Asia/Seoul', 'yyyy-MM-dd');
  const name    = extractTeaTimeName(title);

  // 중복 방지
  const check = notionRequest('POST', `/databases/${TEATIME_DB_ID}/query`, {
    filter: {
      and: [
        { property: '이름', title: { equals: name } },
        { property: '티타임 일정', date: { equals: dateStr } }
      ]
    }
  }, NOTION_TOKEN_RECRUIT);

  if (check.results && check.results.length > 0) {
    Logger.log(`티타임 노트 이미 존재: ${name} (${dateStr}) — 스킵`);
    return;
  }

  // 페이지 생성
  const page = notionRequest('POST', '/pages', {
    parent: { database_id: TEATIME_DB_ID },
    properties: {
      '이름':       { title: [{ text: { content: name } }] },
      '티타임 일정': { date: { start: dateStr } },
      '티타임 참여자': { people: [{ id: HYUNAH_NOTION_ID }] }
    }
  }, NOTION_TOKEN_RECRUIT);

  if (!page.id) {
    Logger.log('❌ 티타임 노트 생성 실패: ' + JSON.stringify(page));
    return;
  }

  // 템플릿 블록
  const blocks = [
    h2(`☕️ ${name} 님 티타임 메모`),
    h3('🎯 주요 논의 주제'),
    bullet(''),
    divider(),
    h3('💼 경력 및 현재 상황'),
    bullet(''),
    divider(),
    h3('🤝 스캐터랩 핏 & 다음 스텝'),
    bullet(''),
    divider(),
    h3('📝 기타 메모'),
    bullet('')
  ];

  notionRequest('PATCH', `/blocks/${page.id}/children`, { children: blocks }, NOTION_TOKEN_RECRUIT);

  Logger.log(`✅ 티타임 노트 생성: ${name} (${dateStr})`);
}

// ─────────────────────────────────────────
// 티타임 이름 추출
// ─────────────────────────────────────────
function extractTeaTimeName(title) {
  // "동훈-현아 티타임" → "동훈"
  let m = title.match(/^(.+?)-현아\s*티타임/);
  if (m) return m[1].trim();

  // "나연-현아, 혜인-현아 티타임" → "나연, 혜인"
  m = title.match(/^(.+?)\s*티타임/);
  if (m) {
    return m[1].replace(/-현아/g, '').replace(/,\s*/g, ', ').trim();
  }

  // "[스캐터랩] MLR 홍길동님 1:1 티타임" → "홍길동"
  m = title.match(/([가-힣]{2,4})님/);
  if (m) return m[1];

  return title.replace('티타임', '').trim();
}

// ─────────────────────────────────────────
// 한국 공휴일 체크
// ─────────────────────────────────────────
function isKoreanHoliday(date) {
  try {
    const cal = CalendarApp.getCalendarById(KR_HOLIDAY_CAL_ID);
    if (!cal) return false;
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const end   = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    return cal.getEvents(start, end).length > 0;
  } catch (e) {
    Logger.log('공휴일 체크 오류: ' + e.message);
    return false;
  }
}

// ─────────────────────────────────────────
// Notion 블록 헬퍼
// ─────────────────────────────────────────
function h2(text) {
  return { object: 'block', type: 'heading_2',
    heading_2: { rich_text: [{ type: 'text', text: { content: text } }] } };
}
function h3(text) {
  return { object: 'block', type: 'heading_3',
    heading_3: { rich_text: [{ type: 'text', text: { content: text } }] } };
}
function bullet(text) {
  return { object: 'block', type: 'bulleted_list_item',
    bulleted_list_item: { rich_text: [{ type: 'text', text: { content: text } }] } };
}
function divider() {
  return { object: 'block', type: 'divider', divider: {} };
}

// ─────────────────────────────────────────
// Notion API 공통 요청
// ─────────────────────────────────────────
function notionRequest(method, path, payload, token) {
  const options = {
    method: method.toLowerCase(),
    headers: {
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28'
    },
    muteHttpExceptions: true
  };
  if (payload) options.payload = JSON.stringify(payload);
  const res = UrlFetchApp.fetch('https://api.notion.com/v1' + path, options);
  return JSON.parse(res.getContentText());
}
