// ============================================================
// 리쿠르터 콜 자동화
// Step 1: Google Calendar → Notion 페이지 자동 생성
// Step 2: Gemini 이메일 → Notion 페이지 회의록 자동 추가
// ============================================================
//
// [설치 방법]
// 1. https://script.google.com → 새 프로젝트
// 2. 이 파일 전체 붙여넣기 → 저장
// 3. 상단 메뉴 실행 → setupTriggers 선택 → 권한 허용
// 4. 끝! 이후 완전 자동으로 돌아감
// ============================================================

const NOTION_TOKEN = 'YOUR_NOTION_TOKEN'; // 리쿠르터 콜 자동화 integration 토큰
const RECRUITER_DB_ID = '1bd8134480b9802dbcc4dc043c9179f9';

// 캘린더 이벤트 제목 패턴: "[스캐터랩] MLR 권승현님 리크루터콜"
const CALENDAR_PATTERN = /\[([^\]]+)\]\s*(\S+)\s+(.+?)님\s*리크루터콜/;

// Gmail 검색 쿼리 (Gemini 이메일 감지용)
const GMAIL_SEARCH = 'from:gemini-notes@google.com subject:리크루터콜 subject:회의록 newer_than:1d';

// ─────────────────────────────────────────
// 트리거 설정 (최초 1회만 실행)
// ─────────────────────────────────────────
function setupTriggers() {
  // 기존 트리거 삭제
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));

  // Step 1: 매일 오전 9시 — 캘린더 확인 후 Notion 페이지 생성
  ScriptApp.newTrigger('checkCalendarAndCreatePages')
    .timeBased()
    .everyDays(1)
    .atHour(9)
    .create();

  // Step 2: 매일 오후 7시 — Gemini 이메일 감지 후 회의록 추가
  ScriptApp.newTrigger('checkEmailAndAddNotes')
    .timeBased()
    .everyDays(1)
    .atHour(19)
    .create();

  Logger.log('✅ 트리거 설정 완료');
}

// ─────────────────────────────────────────
// Step 1: 캘린더 → Notion 페이지 자동 생성
// ─────────────────────────────────────────
function checkCalendarAndCreatePages() {
  const processed = getProcessedEvents();

  // 오늘부터 14일 이내 이벤트 확인
  const now = new Date();
  const twoWeeksLater = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
  const events = CalendarApp.getEvents(now, twoWeeksLater);

  for (const event of events) {
    const title = event.getTitle();
    const eventId = event.getId();

    // 리쿠르터콜 패턴 확인
    const match = title.match(CALENDAR_PATTERN);
    if (!match) continue;

    // 이미 처리한 이벤트 스킵
    if (processed[eventId]) continue;

    const position = match[2].trim();       // MLR
    const candidateName = match[3].trim();  // 권승현
    const eventDate = event.getStartTime();
    const dateStr = Utilities.formatDate(eventDate, 'Asia/Seoul', 'yyyy-MM-dd');

    // Notion에 이미 같은 이름+날짜 페이지가 있는지 확인
    if (notionPageExists(candidateName, dateStr)) {
      markEventProcessed(eventId);
      continue;
    }

    // Notion 페이지 생성
    const pageId = createNotionPage(candidateName, position, dateStr);

    if (pageId) {
      markEventProcessed(eventId);
      Logger.log(`✅ Notion 페이지 생성: ${candidateName} (${dateStr})`);
    }
  }
}

// ─────────────────────────────────────────
// Step 2: Gemini 이메일 → Notion 회의록 추가
// ─────────────────────────────────────────
function checkEmailAndAddNotes() {
  const processedEmails = getProcessedEmails();

  const threads = GmailApp.search(GMAIL_SEARCH);

  for (const thread of threads) {
    const messages = thread.getMessages();
    for (const message of messages) {
      const msgId = message.getId();
      if (processedEmails[msgId]) continue;

      const subject = message.getSubject();
      const body = message.getBody();

      // 제목 형식: '"[스캐터랩] MLR 권승현님 리크루터콜" 회의록'
      const match = subject.match(/\[([^\]]+)\]\s*(\S+)\s+(.+?)님\s*리크루터콜/);
      if (!match) continue;

      const candidateName = match[3].trim();

      // 이메일 본문(HTML)에서 Google Doc URL 추출
      // "회의록 열기" 버튼 링크
      const rawBody = message.getRawContent();
      const docUrlMatch = rawBody.match(/https:\/\/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/);
      if (!docUrlMatch) continue;

      const docId = docUrlMatch[1];

      // Notion 페이지 찾기 (이름으로 검색)
      const notionPageId = findNotionPageByName(candidateName);
      if (!notionPageId) {
        Logger.log(`⚠️ Notion 페이지 없음: ${candidateName}`);
        continue;
      }

      // Google Doc 내용 읽기
      const blocks = readDocAndBuildBlocks(docId);
      if (blocks.length === 0) continue;

      // Notion 페이지에 회의록 추가
      appendToNotionPage(notionPageId, blocks);
      markEmailProcessed(msgId);
      Logger.log(`✅ 회의록 추가: ${candidateName}`);
    }
  }
}

// ─────────────────────────────────────────
// Notion API: 페이지 존재 여부 확인
// ─────────────────────────────────────────
function notionPageExists(name, dateStr) {
  const payload = {
    filter: {
      and: [
        { property: '이름', title: { equals: name } },
        { property: '날짜', date: { equals: dateStr } }
      ]
    }
  };

  const res = notionRequest(
    `POST`,
    `/databases/${RECRUITER_DB_ID}/query`,
    payload
  );

  return res.results && res.results.length > 0;
}

// ─────────────────────────────────────────
// Notion API: 페이지 이름으로 검색
// ─────────────────────────────────────────
function findNotionPageByName(name) {
  const payload = {
    filter: { property: '이름', title: { equals: name } },
    sorts: [{ property: '날짜', direction: 'descending' }],
    page_size: 1
  };

  const res = notionRequest('POST', `/databases/${RECRUITER_DB_ID}/query`, payload);

  if (res.results && res.results.length > 0) {
    return res.results[0].id;
  }
  return null;
}

// ─────────────────────────────────────────
// Notion API: 새 페이지 생성
// ─────────────────────────────────────────
function createNotionPage(name, position, dateStr) {
  const payload = {
    parent: { database_id: RECRUITER_DB_ID },
    properties: {
      '이름': { title: [{ text: { content: name } }] },
      '날짜': { date: { start: dateStr } },
      '지원 포지션': { multi_select: [{ name: position }] }
    }
  };

  const res = notionRequest('POST', '/pages', payload);
  return res.id || null;
}

// ─────────────────────────────────────────
// Notion API: 페이지에 블록 추가
// ─────────────────────────────────────────
function appendToNotionPage(pageId, blocks) {
  // Notion API 한 번에 최대 100개
  for (let i = 0; i < blocks.length; i += 100) {
    notionRequest('PATCH', `/blocks/${pageId}/children`, {
      children: blocks.slice(i, i + 100)
    });
  }
}

// ─────────────────────────────────────────
// Google Doc → Notion 블록 변환
// ─────────────────────────────────────────
function readDocAndBuildBlocks(docId) {
  const blocks = [];

  let doc;
  try {
    doc = DocumentApp.openById(docId);
  } catch (e) {
    Logger.log('❌ Doc 열기 실패: ' + e.message);
    return blocks;
  }

  // 원본 링크 callout
  blocks.push({
    object: 'block',
    type: 'callout',
    callout: {
      rich_text: [{
        type: 'text',
        text: {
          content: '📄 Gemini 회의록 원본',
          link: { url: `https://docs.google.com/document/d/${docId}/edit` }
        }
      }],
      icon: { emoji: '📝' },
      color: 'gray_background'
    }
  });

  // 회의록 탭 찾기
  const tabs = doc.getTabs();
  let body = null;

  for (const tab of tabs) {
    if (tab.getTitle().includes('회의록')) {
      body = tab.asDocumentTab().getBody();
      break;
    }
  }
  if (!body) body = doc.getBody();

  // 스킵할 메타데이터 접두사
  const SKIP = ['초대됨', '첨부파일', '회의 관련 기록'];

  for (let i = 0; i < body.getNumChildren(); i++) {
    const child = body.getChild(i);
    const type = child.getType();

    if (type === DocumentApp.ElementType.PARAGRAPH) {
      const para = child.asParagraph();
      const text = para.getText().trim();
      if (!text) continue;
      if (SKIP.some(s => text.startsWith(s))) continue;

      // 날짜 라인 스킵 (예: "2026년 3월 24일")
      if (/^\d{4}년 \d{1,2}월 \d{1,2}일$/.test(text)) continue;

      const heading = para.getHeading();

      if (heading === DocumentApp.ParagraphHeading.HEADING1 ||
          heading === DocumentApp.ParagraphHeading.HEADING2) {
        blocks.push({ object: 'block', type: 'heading_2',
          heading_2: { rich_text: [{ type: 'text', text: { content: text } }] } });
      } else if (heading === DocumentApp.ParagraphHeading.HEADING3) {
        blocks.push({ object: 'block', type: 'heading_3',
          heading_3: { rich_text: [{ type: 'text', text: { content: text } }] } });
      } else {
        blocks.push({ object: 'block', type: 'paragraph',
          paragraph: { rich_text: [{ type: 'text', text: { content: text } }] } });
      }

    } else if (type === DocumentApp.ElementType.LIST_ITEM) {
      const text = child.asListItem().getText().trim();
      if (!text) continue;
      blocks.push({ object: 'block', type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: [{ type: 'text', text: { content: text } }] } });
    }
  }

  return blocks;
}

// ─────────────────────────────────────────
// Notion API 공통 요청
// ─────────────────────────────────────────
function notionRequest(method, path, payload) {
  const options = {
    method: method.toLowerCase(),
    headers: {
      'Authorization': 'Bearer ' + NOTION_TOKEN,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28'
    },
    muteHttpExceptions: true
  };
  if (payload) options.payload = JSON.stringify(payload);

  const res = UrlFetchApp.fetch('https://api.notion.com/v1' + path, options);
  return JSON.parse(res.getContentText());
}

// ─────────────────────────────────────────
// 처리된 이벤트/이메일 추적 (중복 방지)
// ─────────────────────────────────────────
function getProcessedEvents() {
  const raw = PropertiesService.getScriptProperties().getProperty('processedEvents');
  return raw ? JSON.parse(raw) : {};
}

function markEventProcessed(eventId) {
  const data = getProcessedEvents();
  data[eventId] = true;
  PropertiesService.getScriptProperties().setProperty('processedEvents', JSON.stringify(data));
}

function getProcessedEmails() {
  const raw = PropertiesService.getScriptProperties().getProperty('processedEmails');
  return raw ? JSON.parse(raw) : {};
}

function markEmailProcessed(msgId) {
  const data = getProcessedEmails();
  data[msgId] = true;
  PropertiesService.getScriptProperties().setProperty('processedEmails', JSON.stringify(data));
}
