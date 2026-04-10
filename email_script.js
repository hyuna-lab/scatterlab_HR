/**
 * 교수님들께 개인화된 이메일 발송 스크립트
 *
 * 사용 방법:
 * 1. 구글 스프레드시트에서 확장 프로그램 > Apps Script 클릭
 * 2. 이 코드를 전체 복사해서 붙여넣기
 * 3. 저장 (Ctrl+S 또는 Cmd+S)
 * 4. onOpen 함수 실행 (상단 실행 버튼) - 처음 한 번만
 * 5. 권한 승인 후 스프레드시트 새로고침
 * 6. 상단에 "📧 이메일 발송" 메뉴 생성됨
 */

// ============================================
// 설정 부분
// ============================================

// 열 번호 설정 (B=2, C=3, D=4...)
const NAME_COLUMN = 3;    // C열: 교수님 이름
const EMAIL_COLUMN = 4;   // D열: 이메일

// 발신자 정보
const SENDER_NAME = "김종윤";

// 참조(CC) 이메일 (여러 명은 쉼표로 구분)
const CC_EMAILS = "dafunk@scatterlab.co.kr,hyuna@scatterlab.co.kr";

// 이메일 제목 템플릿 ({name}이 교수님 이름으로 치환됨)
const EMAIL_SUBJECT_TEMPLATE = "{name} 교수님께 - 스캐터랩 산학협력 제안";

// ============================================
// 이메일 본문 함수
// ============================================

function getEmailBody(professorName) {
  return `안녕하세요, ${professorName} 교수님.

AI 스타트업 '스캐터랩' 대표 김종윤입니다.

AI 기술의 발전을 위해 헌신하시는 교수님과 학생 분들에게 깊은 존경심을 담아 연락드립니다.

다름이 아니라, 저희가 정말 오랜만에 ML Researcher 포지션 채용을 열고 좋은 분들을 찾고 있습니다.

**그 과정에서 뛰어난 제자 분들의 추천을 요청드리고자 메일을 드리게 되었습니다.**

스캐터랩은 생성형 인공지능 캐릭터·스토리 플랫폼 'zeta'를 운영하고 있습니다. 서비스 출시 이후 한국과 일본을 중심으로 사용자 기반을 확대해 왔으며, 2025년 12월 기준 글로벌 월간활성이용자 수(MAU)는 약 150만 명 수준에 이르렀습니다. 이 중 한국 이용자가 약 110만 명, 일본 이용자가 40만 명 이상을 차지하고 있습니다.

서비스 성과 또한 빠르게 성장했습니다. 2025년 12월 기준 누적 매출은 약 270억 원(해외 매출 비중 30%), 영업이익은 26억 원을 기록했으며, 출시 초기 9개월간 약 50억 원 수준이었던 매출과 비교하면 1년여 만에 수배 이상 성과를 냈습니다. 이처럼 zeta는 AI 서비스 가운데 이용자 규모와 매출 성장을 동시에 입증한 사례로 평가받고 있습니다.

이러한 성장은 단순한 지표 확장을 넘어, 한국·일본·북미 사용자가 동시에 서비스를 이용하는 환경을 만들었습니다. 서로 다른 언어와 문화권의 사용자들이 언어 모델을 사용하면서 발생하는 행동 차이는 모델 설계와 학습 전략에 지속적인 연구 과제를 제공하고 있습니다.

zeta는 실시간 사용자 상호작용이 매우 활발한 서비스이기 때문에, 모델의 작은 구조 변화나 학습 전략의 차이가 곧바로 사용자 경험과 서비스 지표로 이어집니다. 연구 결과가 실험 수준에 머무르지 않고 실제 서비스 환경에서 반복적으로 검증된다는 점이 저희 연구 환경의 중요한 특징입니다.

지난 수년간 스캐터랩은 모델 연구와 서비스 운영을 분리하지 않고 하나의 흐름으로 연결하기 위해 인프라와 조직 구조를 설계해 왔습니다. 데이터 수집부터 학습·배포·운영에 이르기까지 전 과정을 내부에서 통합적으로 운영하며, 매주 수십 개의 모델 학습과 실제 사용자 대상 테스트가 동시에 이루어지는 환경을 구축해 왔습니다. 이 과정에서 단순한 벤치마크 성능이 아닌 실제 사용자 피드백을 기반으로 모델의 우위와 방향성을 탐색하며, 자체 언어 모델을 포함한 다양한 모델 실험을 지속하고 있습니다. 현재는 대규모 GPU 인프라와 최적화된 추론 시스템을 기반으로 글로벌 트래픽을 안정적으로 처리하고 있습니다.

이제 스캐터랩은 제품과 사업의 안정적인 운영 단계를 넘어, 일본과 미국을 포함한 글로벌 시장에서 AI 엔터테인먼트가 가질 수 있는 새로운 형태의 '재미'와 몰입 경험을 연구하는 다음 단계에 와 있습니다. 최근에는 미국 시장을 대상으로 한 본격적인 테스트를 시작했으며, 초기 사용자 지표가 한국과 일본 시장의 초기 지표를 상회하는 수준의 반응을 보이고 있습니다.

이러한 시점에서 저희는 모델 성능 그 자체보다도 실제 사용자 경험과 서비스 성과로 검증되는 ML 연구에 관심을 가진 연구자 분들을 찾고 있습니다. ML 기반 서비스 개발과 실사용자 데이터를 활용한 연구에 흥미를 가진 제자 분들이 계시다면 언제든지 편하게 추천해 주시면 진심으로 감사하겠습니다.

필요하시다면 온라인 미팅을 통해 현재 저희가 풀고 있는 문제와 연구 방향에 대해 보다 자세히 설명드릴 수 있습니다.

바쁘신 와중에도 긴 메일을 읽어주셔서 진심으로 감사드립니다.

앞으로도 종종 연락을 드리며 장기적인 산학 교류와 인연을 이어갈 수 있기를 희망합니다.

감사합니다.

김종윤 드림

[참고 자료]

- 스캐터랩 회사/서비스 소개: https://www.scatterlab.co.kr/ko/intro
- ML Researcher 포지션 JD: https://www.scatterlab.co.kr/ko/o/148529
- ML Research 리드 인터뷰: https://blog.scatterlab.co.kr/interview-mlresearch

김종윤 드림
스캐터랩 대표`;
}

// ============================================
// 메뉴 추가 (스프레드시트 열 때 자동 실행)
// ============================================

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('📧 이메일 발송')
    .addItem('👀 미리보기 (처음 3명)', 'previewEmails')
    .addItem('✉️ 전체 발송', 'sendAllEmails')
    .addSeparator()
    .addItem('ℹ️ 사용 방법', 'showInstructions')
    .addToUi();
}

// ============================================
// 데이터 가져오기
// ============================================

function getProfessorsData() {
  const sheet = SpreadsheetApp.getActiveSheet();
  const lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    throw new Error('데이터가 없습니다. 2행부터 교수님 정보를 입력해주세요.');
  }

  const professors = [];

  // 2행부터 데이터 읽기 (1행은 헤더)
  for (let i = 2; i <= lastRow; i++) {
    const name = sheet.getRange(i, NAME_COLUMN).getValue();
    const email = sheet.getRange(i, EMAIL_COLUMN).getValue();

    // 이름과 이메일이 모두 있는 경우만 추가
    if (name && email) {
      professors.push({
        row: i,
        name: String(name).trim(),
        email: String(email).trim()
      });
    }
  }

  if (professors.length === 0) {
    throw new Error('유효한 데이터가 없습니다. C열(이름)과 D열(이메일)을 확인해주세요.');
  }

  return professors;
}

// ============================================
// 미리보기
// ============================================

function previewEmails() {
  const ui = SpreadsheetApp.getUi();

  try {
    const professors = getProfessorsData();
    const previewCount = Math.min(3, professors.length);

    let preview = `📊 총 ${professors.length}명의 교수님께 발송 예정\n\n`;
    preview += '='.repeat(60) + '\n\n';

    for (let i = 0; i < previewCount; i++) {
      const prof = professors[i];
      const subject = EMAIL_SUBJECT_TEMPLATE.replace('{name}', prof.name);
      const body = getEmailBody(prof.name);

      preview += `📧 [${i + 1}번] ${prof.name} 교수님\n`;
      preview += `받는 사람: ${prof.email}\n`;
      preview += `참조(CC): ${CC_EMAILS}\n`;
      preview += `제목: ${subject}\n\n`;
      preview += `본문 미리보기:\n${body.substring(0, 200)}...\n`;
      preview += '\n' + '-'.repeat(60) + '\n\n';
    }

    if (professors.length > previewCount) {
      preview += `\n... 외 ${professors.length - previewCount}명`;
    }

    ui.alert('📧 이메일 미리보기', preview, ui.ButtonSet.OK);

  } catch (e) {
    ui.alert('❌ 오류', e.message, ui.ButtonSet.OK);
  }
}

// ============================================
// 전체 발송
// ============================================

function sendAllEmails() {
  const ui = SpreadsheetApp.getUi();

  try {
    const professors = getProfessorsData();

    // 확인 메시지
    const response = ui.alert(
      '✉️ 이메일 발송 확인',
      `총 ${professors.length}명의 교수님께 이메일을 발송합니다.\n\n` +
      `제목 형식: "[교수님 이름] 교수님께 - 스캐터랩 산학협력 제안"\n` +
      `발신자: ${SENDER_NAME}\n\n` +
      `⚠️ 발송 후에는 취소할 수 없습니다.\n\n` +
      `계속하시겠습니까?`,
      ui.ButtonSet.YES_NO
    );

    if (response !== ui.Button.YES) {
      ui.alert('❌ 발송 취소', '이메일 발송이 취소되었습니다.', ui.ButtonSet.OK);
      return;
    }

    // 이메일 발송
    const sheet = SpreadsheetApp.getActiveSheet();
    let successCount = 0;
    let failCount = 0;
    const failedList = [];

    ui.alert(
      '⏳ 발송 중',
      `이메일 발송을 시작합니다.\n${professors.length}명에게 순차적으로 발송됩니다.\n\n` +
      `창을 닫지 마시고 기다려주세요...`,
      ui.ButtonSet.OK
    );

    for (const prof of professors) {
      try {
        const subject = EMAIL_SUBJECT_TEMPLATE.replace('{name}', prof.name);
        const body = getEmailBody(prof.name);

        // 이메일 발송
        GmailApp.sendEmail(
          prof.email,
          subject,
          body,
          {
            name: SENDER_NAME,
            cc: CC_EMAILS
          }
        );

        // E열에 발송 완료 표시
        const timestamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
        sheet.getRange(prof.row, 5).setValue('✓ ' + timestamp);

        successCount++;
        Logger.log(`✓ 성공: ${prof.name} (${prof.email})`);

        // Gmail 발송 제한 방지를 위한 대기 (1초)
        Utilities.sleep(1000);

      } catch (e) {
        // E열에 실패 표시
        sheet.getRange(prof.row, 5).setValue('✗ 실패: ' + e.message);
        failCount++;
        failedList.push(`${prof.name} (${prof.email}): ${e.message}`);
        Logger.log(`✗ 실패: ${prof.name} (${prof.email}) - ${e.message}`);
      }
    }

    // 결과 메시지
    let resultMessage = `📊 발송 결과\n\n`;
    resultMessage += `✅ 성공: ${successCount}건\n`;
    resultMessage += `❌ 실패: ${failCount}건\n\n`;
    resultMessage += `발송 결과가 E열에 기록되었습니다.`;

    if (failedList.length > 0) {
      resultMessage += `\n\n실패 목록:\n` + failedList.join('\n');
    }

    ui.alert('✅ 발송 완료', resultMessage, ui.ButtonSet.OK);

  } catch (e) {
    ui.alert('❌ 오류', e.message, ui.ButtonSet.OK);
  }
}

// ============================================
// 사용 방법 안내
// ============================================

function showInstructions() {
  const ui = SpreadsheetApp.getUi();
  const instructions = `
📧 이메일 발송 스크립트 사용 방법

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

1️⃣ 스프레드시트 구조:
   • B열: 학부/대학원 (참고용)
   • C열: 교수님 이름 ← 필수!
   • D열: 이메일 주소 ← 필수!
   • E열: 발송 결과 (자동 기록)
   • 2행부터 데이터 입력

2️⃣ 미리보기:
   • "미리보기" 메뉴 클릭
   • 처음 3명의 이메일 확인
   • 이름 개인화 확인

3️⃣ 이메일 발송:
   • "전체 발송" 메뉴 클릭
   • 확인 메시지에서 YES
   • E열에 발송 결과 자동 기록
   • ✓ 표시: 발송 성공
   • ✗ 표시: 발송 실패

4️⃣ 이메일 형식:
   • 제목: "[이름] 교수님께 - 스캐터랩 산학협력 제안"
   • 본문: "안녕하세요, [이름] 교수님." 으로 시작
   • 발신자: ${SENDER_NAME}

5️⃣ 주의사항:
   ⚠️ Gmail 일일 발송 한도:
      - 일반 Gmail: 500통/일
      - Google Workspace: 2,000통/일
   ⚠️ 한 번에 너무 많이 보내면 스팸 처리될 수 있음
   ⚠️ 처음 사용 시 권한 승인 필요
   ⚠️ 발송 중 창을 닫지 마세요

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

문제가 있으면 E열의 오류 메시지를 확인하세요.
`;

  ui.alert('📖 사용 방법', instructions, ui.ButtonSet.OK);
}
