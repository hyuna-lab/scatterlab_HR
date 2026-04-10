// ============================================================
// 리쿠르터 콜 → Notion 자동 전송기
// ============================================================
//
// [설치 방법]
// 1. Google Doc 새로 하나 만들기 (예: "🚀 리쿠르터 콜 Notion 전송기")
// 2. 확장 프로그램 → Apps Script 열기
// 3. 이 파일 전체 붙여넣기
// 4. RECRUITER_DB_ID 채우기 (아래 설명 참고)
// 5. 저장 → 실행 → sendToNotion 선택해서 최초 권한 승인
// 6. 이후 문서에 "📤 Notion" 메뉴가 생김
//
// [RECRUITER_DB_ID 찾는 법]
// Notion에서 "리쿠르터 콜" 페이지 열기
//   → 데이터베이스 위 "..." 클릭 → "링크 복사"
//   → URL에서 notion.so/mlpingpong/XXXXXXXX 부분이 DB ID
//   → 예: 1b98134480b980af882dfe92cdf2b4e5
//
// [Notion 연동 설정]
// 기존 "아웃바운드 리크루팅 관리" Integration을 재사용하거나
// https://www.notion.so/my-integrations 에서 새 Internal Integration 생성
// → 리쿠르터 콜 데이터베이스 페이지 오른쪽 위 "..." → "연결" → Integration 추가
// ============================================================

const NOTION_TOKEN = 'YOUR_NOTION_TOKEN'; // 아웃바운드 리크루팅 관리 integration 토큰
const RECRUITER_DB_ID = '';  // ← 여기에 DB ID 입력 (위 설명 참고)

// ─────────────────────────────────────────
// 문서 열릴 때 커스텀 메뉴 추가
// ─────────────────────────────────────────
function onOpen() {
  DocumentApp.getUi()
    .createMenu('📤 Notion')
    .addItem('리쿠르터 콜 노트 전송', 'showInputDialog')
    .addToUi();
}

// ─────────────────────────────────────────
// URL 입력 다이얼로그
// ─────────────────────────────────────────
function showInputDialog() {
  const ui = DocumentApp.getUi();

  if (!RECRUITER_DB_ID) {
    ui.alert('⚠️ 설정 필요', 'RECRUITER_DB_ID를 스크립트에 입력해주세요.\n(스크립트 상단 주석 참고)', ui.ButtonSet.OK);
    return;
  }

  const result = ui.prompt(
    '📤 Notion 전송',
    'Gemini 회의록 Google Doc URL을 붙여넣으세요:',
    ui.ButtonSet.OK_CANCEL
  );

  if (result.getSelectedButton() !== ui.Button.OK) return;

  const url = result.getResponseText().trim();
  if (!url) return;

  sendToNotion(url);
}

// ─────────────────────────────────────────
// 메인 함수: Google Doc → Notion 페이지 생성
// ─────────────────────────────────────────
function sendToNotion(docUrl) {
  const ui = DocumentApp.getUi();

  // 1. URL에서 Doc ID 추출
  const docIdMatch = docUrl.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (!docIdMatch) {
    ui.alert('❌ 올바른 Google Doc URL이 아니에요.');
    return;
  }
  const docId = docIdMatch[1];

  // 2. 문서 열기
  let doc;
  try {
    doc = DocumentApp.openById(docId);
  } catch (e) {
    ui.alert('❌ 문서를 열 수 없어요:\n' + e.message);
    return;
  }

  const docTitle = doc.getName();

  // 3. 제목 파싱
  // 형식: "[스캐터랩] MLR 권승현님 리크루터콜 - 2026/03/24 13:54 KST"
  const match = docTitle.match(
    /\[([^\]]+)\]\s*(\S+)\s+(.+?)님\s*리크루터콜.*?(\d{4}\/\d{2}\/\d{2})/
  );

  if (!match) {
    ui.alert(
      '❌ 제목 형식 불일치\n\n' +
      '현재 제목: ' + docTitle + '\n\n' +
      '예상 형식: [스캐터랩] MLR 이름님 리크루터콜 - 2026/03/24 ...'
    );
    return;
  }

  const position      = match[2];               // MLR
  const candidateName = match[3];               // 권승현
  const callDate      = match[4].replace(/\//g, '-'); // 2026-03-24

  // 4. 탭 접근 (회의록 / 스크립트)
  const tabs = doc.getTabs();
  let meetingBody = null;
  let scriptTabId = null;

  for (const tab of tabs) {
    const title = tab.getTitle();
    if (title.includes('회의록')) {
      meetingBody = tab.asDocumentTab().getBody();
    }
    if (title.includes('스크립트')) {
      scriptTabId = tab.getId();
    }
  }

  // 탭 구조가 없으면 기본 본문 사용
  if (!meetingBody) {
    meetingBody = doc.getBody();
  }

  // 5. Notion 블록 빌드
  const blocks = buildNotionBlocks(meetingBody, docId, scriptTabId);

  // 6. Notion API 호출
  const payload = {
    parent: { database_id: RECRUITER_DB_ID },
    properties: {
      '이름':      { title: [{ text: { content: candidateName } }] },
      '날짜':      { date: { start: callDate } },
      '지원 포지션': { select: { name: position } }
    },
    children: blocks.slice(0, 100) // Notion API 한 번에 최대 100개
  };

  const response = UrlFetchApp.fetch('https://api.notion.com/v1/pages', {
    method: 'post',
    headers: {
      'Authorization': 'Bearer ' + NOTION_TOKEN,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28'
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const result = JSON.parse(response.getContentText());

  if (result.object === 'error') {
    ui.alert('❌ Notion API 오류:\n' + result.message);
    return;
  }

  // 7. 성공
  const notionPageUrl = 'https://www.notion.so/' + result.id.replace(/-/g, '');
  ui.alert(
    '✅ Notion 페이지 생성 완료!\n\n' +
    '이름: ' + candidateName + '\n' +
    '날짜: ' + callDate + '\n' +
    '포지션: ' + position + '\n\n' +
    notionPageUrl + '\n\n' +
    '※ 희망 연봉, 처우, 컬처 과제 일정은 직접 입력해주세요.'
  );
}

// ─────────────────────────────────────────
// Google Doc 본문 → Notion 블록 변환
// ─────────────────────────────────────────
function buildNotionBlocks(body, docId, scriptTabId) {
  const blocks = [];

  // 원본 링크 callout
  const docUrl = 'https://docs.google.com/document/d/' + docId + '/edit';
  blocks.push({
    object: 'block',
    type: 'callout',
    callout: {
      rich_text: [{
        type: 'text',
        text: { content: '📄 Gemini 회의록 원본 보기', link: { url: docUrl } }
      }],
      icon: { emoji: '📝' },
      color: 'gray_background'
    }
  });

  // 본문 순회
  const SKIP_PREFIXES = ['초대됨', '첨부파일', '회의 관련 기록', '2026', '2025', '2027'];

  for (let i = 0; i < body.getNumChildren(); i++) {
    const child = body.getChild(i);
    const type = child.getType();

    if (type === DocumentApp.ElementType.PARAGRAPH) {
      const para = child.asParagraph();
      const text = para.getText().trim();
      if (!text) continue;

      // 메타데이터 라인 스킵 (날짜, 초대됨 등)
      if (SKIP_PREFIXES.some(p => text.startsWith(p))) continue;

      const heading = para.getHeading();

      if (heading === DocumentApp.ParagraphHeading.HEADING1 ||
          heading === DocumentApp.ParagraphHeading.HEADING2) {
        blocks.push({
          object: 'block',
          type: 'heading_2',
          heading_2: { rich_text: [{ type: 'text', text: { content: text } }] }
        });
      } else if (heading === DocumentApp.ParagraphHeading.HEADING3) {
        blocks.push({
          object: 'block',
          type: 'heading_3',
          heading_3: { rich_text: [{ type: 'text', text: { content: text } }] }
        });
      } else {
        blocks.push({
          object: 'block',
          type: 'paragraph',
          paragraph: { rich_text: [{ type: 'text', text: { content: text } }] }
        });
      }

    } else if (type === DocumentApp.ElementType.LIST_ITEM) {
      const text = child.asListItem().getText().trim();
      if (!text) continue;
      blocks.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: [{ type: 'text', text: { content: text } }] }
      });

    } else if (type === DocumentApp.ElementType.TABLE) {
      // 표는 스킵 (Notion 표 변환은 복잡)
      continue;
    }
  }

  return blocks;
}
