#!/usr/bin/env node
/**
 * screen-resumes.js — 그리팅 HR 프론트엔드 지원자 AI 서류 스크리닝
 *
 * 사용법:
 *   node screen-resumes.js                          # 전체 실행
 *   node screen-resumes.js --dry-run --limit 3      # 분석만 (메모 미작성)
 *   node screen-resumes.js --headless false --limit 1 --dry-run  # 브라우저 표시
 *   node screen-resumes.js --opening-id 123456      # 공고 ID 오버라이드
 */

require('dotenv').config();
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const https = require('https');
const Anthropic = require('@anthropic-ai/sdk').default;

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const ANTHROPIC_API_KEY     = process.env.ANTHROPIC_API_KEY;
const GREETING_EMAIL        = process.env.GREETING_EMAIL;
const GREETING_PASSWORD     = process.env.GREETING_PASSWORD;
const GREETING_WORKSPACE_ID = process.env.GREETING_WORKSPACE_ID || '12430';
const SCREENED_DIR          = path.join(__dirname, 'data', 'screened');

const JD_SUMMARY = `
[포지션] ScatterLab 프론트엔드 엔지니어
[필수 자격]
- React/Next.js 3년 이상 실무 경험
- TypeScript 능숙
- HTML/CSS/JavaScript(ES6+) 심화 이해
- 모바일 웹 최적화 경험

[우대 사항]
- React Native 경험
- 테스트 코드 작성 및 CI/CD 경험
- AI 서비스 프론트엔드 개발 경험
- 수백만 사용자 규모 서비스 운영 경험

[회사 정보] 스캐터랩 — '이루다' AI 챗봇 개발사, 감성 AI 전문 스타트업
`.trim();

// ─── CLI 파싱 ─────────────────────────────────────────────────────────────────
function parseArgs() {
  const args = process.argv.slice(2);
  const opts = {
    dryRun: false,
    headless: true,
    limit: null,
    openingId: process.env.GREETING_OPENING_ID || null,
    evalOnly: false,  // 저장된 분석 결과로 평가만 작성
    force: false,     // 이미 스크리닝된 지원자도 재처리
    name: null,       // 특정 이름만 처리
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run')    opts.dryRun    = true;
    if (args[i] === '--headless')   opts.headless  = args[++i] !== 'false';
    if (args[i] === '--limit')      opts.limit     = parseInt(args[++i]);
    if (args[i] === '--opening-id') opts.openingId = args[++i];
    if (args[i] === '--eval-only')  opts.evalOnly  = true;
    if (args[i] === '--force')      opts.force     = true;
    if (args[i] === '--name')       opts.name      = args[++i];
  }
  return opts;
}

// ─── 환경 변수 검증 ───────────────────────────────────────────────────────────
function validateEnv(opts) {
  const missing = [];
  if (!ANTHROPIC_API_KEY) missing.push('ANTHROPIC_API_KEY');
  if (!GREETING_EMAIL)    missing.push('GREETING_EMAIL');
  if (!GREETING_PASSWORD) missing.push('GREETING_PASSWORD');
  if (!opts.openingId)    missing.push('GREETING_OPENING_ID');
  if (missing.length > 0) {
    console.error('❌ 필수 환경 변수 누락:');
    missing.forEach(k => console.error(`   - ${k}`));
    process.exit(1);
  }
}

// ─── Playwright response interception helper ────────────────────────────────
function waitForAPIResponse(page, urlKeyword, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      page.off('response', handler);
      resolve(null);
    }, timeoutMs);

    const handler = async (response) => {
      if (response.url().includes(urlKeyword)) {
        clearTimeout(timer);
        page.off('response', handler);
        try { resolve(await response.json()); }
        catch (e) { resolve(null); }
      }
    };
    page.on('response', handler);
  });
}

// ─── PDF 다운로드 ─────────────────────────────────────────────────────────────
function downloadBuffer(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return downloadBuffer(res.headers.location).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode} for PDF URL`));
        return;
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('PDF download timeout')); });
  });
}

async function extractPDFText(pdfUrl) {
  const pdfParse = require('pdf-parse');
  const buffer = await downloadBuffer(pdfUrl);
  const data = await pdfParse(buffer);
  return data.text.slice(0, 6000);
}

// ─── 로그인 ───────────────────────────────────────────────────────────────────
async function login(page) {
  console.log('🔐 그리팅 HR 로그인 중...');
  await page.goto('https://app.greetinghr.com/login');
  await page.waitForTimeout(3000);

  try {
    await page.click('text=이메일로 로그인', { timeout: 5000 });
    await page.waitForTimeout(1500);
  } catch (e) {}

  const emailSelectors = [
    'input[type="email"]',
    'input[name="email"]',
    'input[placeholder*="이메일"]',
    'input[type="text"]',
  ];
  for (const sel of emailSelectors) {
    try {
      await page.waitForSelector(sel, { timeout: 5000 });
      await page.fill(sel, GREETING_EMAIL);
      break;
    } catch (e) {}
  }

  try { await page.fill('input[type="password"]', GREETING_PASSWORD); } catch (e) {}

  await page.keyboard.press('Enter');
  await page.waitForTimeout(4000);

  const loggedIn = !page.url().includes('/login');
  console.log(loggedIn ? '  ✅ 로그인 성공' : '  ❌ 로그인 실패');
  return loggedIn;
}

// ─── 프로세스 목록 조회 (서류 접수 단계 ID 확인) ─────────────────────────────
async function getFirstProcessId(page, workspaceId, openingId) {
  const processPromise = waitForAPIResponse(page, `/openings/${openingId}/processes`);
  await page.goto(`https://app.greetinghr.com/workspace/${workspaceId}/opening/${openingId}/kanban`);
  await page.waitForTimeout(1000);

  // 팝업 닫기
  try {
    await page.click('button:has-text("close"), button[aria-label="close"]', { timeout: 2000 });
  } catch (e) {}

  const processes = await processPromise;

  if (processes) {
    const raw = processes.data?.datas || processes.data || processes.items || processes.processes || processes;
    const list = Array.isArray(raw) ? raw : (raw ? Object.values(raw).find(v => Array.isArray(v)) || [] : []);
    // "서류" 포함하거나 첫 번째 프로세스 반환
    const doc = list.find(p => (p.name || p.processName || '').includes('서류'));
    const first = doc || list[0];
    if (first) {
      const id = first.id || first.processId;
      const name = first.name || first.processName || '알 수 없음';
      console.log(`  서류 접수 프로세스: "${name}" (ID: ${id})`);
      return String(id);
    }
  }

  // 폴백: 네트워크에서 kanban-id URL 파싱
  console.log('  프로세스 API 실패 → 페이지 URL 파싱으로 폴백');
  const kanbanIdPromise = waitForAPIResponse(page, `/openings/${openingId}/kanban-id`);
  await page.reload();
  await page.waitForTimeout(3000);
  await kanbanIdPromise;

  // 칸반 URL에서 processId 추출
  const requests = await page.evaluate(() => {
    return performance.getEntriesByType('resource')
      .filter(e => e.name.includes('kanban-id'))
      .map(e => e.name);
  });
  if (requests.length > 0) {
    const match = requests[0].match(/processId=(\d+)/);
    if (match) return match[1];
  }

  return null;
}

// ─── 지원자 목록 조회 (서류 접수 단계) ───────────────────────────────────────
async function getApplicantList(page, workspaceId, openingId, processId) {
  console.log(`\n📋 지원자 목록 조회 중... (프로세스 ID: ${processId})`);

  const applicants = [];

  const kanbanHandler = async (response) => {
    const url = response.url();
    if (url.includes(`/openings/${openingId}/kanban?`) && url.includes(`processId=${processId}`)) {
      try {
        const resp = await response.json();
        const items = resp.data?.datas || resp.datas || (Array.isArray(resp.data) ? resp.data : null) || resp.items || [];
        for (const item of items) {
          const info = item.applicantInfo || item;
          const id = String(info.id || item.id || '');
          const name = info.name || item.name || '이름 미확인';
          if (id && !applicants.find(a => a.id === id)) {
            applicants.push({ id, name });
          }
        }
      } catch (e) {}
    }
  };
  page.on('response', kanbanHandler);

  await page.goto(`https://app.greetinghr.com/workspace/${workspaceId}/opening/${openingId}/kanban`);
  await page.waitForTimeout(4000);
  try { await page.click('button:has-text("close")', { timeout: 1500 }); } catch (e) {}

  page.off('response', kanbanHandler);

  if (applicants.length === 0) {
    console.log('  API 인터셉트 실패 → 칸반 카드 직접 파싱');
    applicants.push(...(await extractApplicantsFromKanban(page, workspaceId, openingId)));
  }

  console.log(`  총 ${applicants.length}명 발견`);
  return applicants;
}

// ─── 칸반에서 지원자 목록 직접 추출 (폴백) ───────────────────────────────────
async function extractApplicantsFromKanban(page, workspaceId, openingId) {
  const applicants = [];

  // 카드 이름 텍스트 수집
  const cardTexts = await page.evaluate(() => {
    const articles = document.querySelectorAll('article');
    const names = [];
    for (const article of articles) {
      const cards = article.querySelectorAll('[cursor="pointer"], [class*="card"]');
      for (const card of cards) {
        const text = card.innerText?.trim();
        if (text && /^[가-힣]{2,4}$|^[A-Za-z]/.test(text.split('\n')[0])) {
          names.push(text.split('\n')[0]);
        }
      }
    }
    return [...new Set(names)];
  });

  // 각 카드 클릭하여 URL에서 ID 추출
  for (const name of cardTexts.slice(0, 30)) {
    try {
      // 칸반 카드 클릭
      const card = page.locator(`text="${name}"`).first();
      if (await card.isVisible({ timeout: 2000 })) {
        await card.click();
        await page.waitForTimeout(1500);
        const match = page.url().match(/applicant=(\d+)/);
        if (match) {
          applicants.push({ id: match[1], name });
        }
        // 패널 닫기
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      }
    } catch (e) {}
  }

  return applicants;
}

// ─── 지원자 상세 조회 (Playwright 다운로드 버튼 클릭 → PDF 저장) ────────────
async function getApplicantDetails(page, workspaceId, openingId, applicantId) {
  const kanbanUrl = `https://app.greetinghr.com/workspace/${workspaceId}/opening/${openingId}/kanban?applicant=${applicantId}`;
  const tmpPath   = path.join(require('os').tmpdir(), `resume-${applicantId}.pdf`);

  // 평가(Score) 및 메모 API 동시 인터셉트
  const evalsPromise = waitForAPIResponse(page, `/applicants/${applicantId}/evaluations`);
  const scoresPromise = waitForAPIResponse(page, `/applicants/${applicantId}/scores`);

  await page.goto(kanbanUrl);
  await page.waitForTimeout(1000);
  try { await page.click('button:has-text("close")', { timeout: 2000 }); } catch (e) {}
  await page.waitForTimeout(2000);

  const evalsData  = await evalsPromise;
  const scoresData = await scoresPromise;

  // 기존 평가 등록 여부 확인 (Score API)
  let alreadyScreened = false;
  for (const data of [evalsData, scoresData]) {
    if (!data) continue;
    const list = Array.isArray(data) ? data : (data.items || data.data || data.evaluations || data.scores || []);
    if (Array.isArray(list) && list.length > 0) { alreadyScreened = true; break; }
  }

  // 폴백: Score 탭 DOM에서 기존 평가 텍스트 확인
  if (!alreadyScreened) {
    try {
      for (const tabName of ['평가', 'Score']) {
        const tab = page.getByRole('tab', { name: tabName });
        if (await tab.isVisible({ timeout: 1500 })) {
          await tab.click();
          await page.waitForTimeout(1000);
          break;
        }
      }
      const scoreTabText = await page.evaluate(() => document.body.innerText);
      // 평가가 이미 있으면 점수 텍스트(25/50/75/100점 또는 매우 적합 등)가 보임
      if (/매우 적합|적합|보통|부적합|25점|50점|75점|100점/.test(scoreTabText)) {
        alreadyScreened = true;
      }
    } catch (e) {}
  }

  // 지원서류 탭 클릭
  try {
    await page.locator('[role="tab"]').filter({ hasText: '지원서류' }).click({ timeout: 3000 });
    await page.waitForTimeout(2000);
  } catch (e) {}

  // PDF URL 추출: webviewer #d= 파라미터 디코딩 (가장 신뢰성 높은 방법)
  let pdfPath = null;
  const pdfUrl = await page.evaluate(() => {
    const resources = performance.getEntriesByType('resource');
    for (const r of resources) {
      if (r.name.includes('webviewer') && r.name.includes('#d=')) {
        try {
          const encoded = r.name.split('#d=')[1];
          if (!encoded) continue;
          const decoded = decodeURIComponent(encoded).replace(/^["']/, '').replace(/["'].*/, '');
          if (decoded.startsWith('http') && (decoded.includes('.pdf') || decoded.includes('docs.greetinghr.com'))) {
            return decoded;
          }
        } catch (e) {}
      }
    }
    return null;
  });

  if (pdfUrl) {
    try {
      const buf = await downloadBuffer(pdfUrl);
      fs.writeFileSync(tmpPath, buf);
      pdfPath = tmpPath;
      console.log(`      PDF 다운로드: webviewer URL`);
    } catch (e) {
      console.log(`      PDF 다운로드 실패 (webviewer URL): ${e.message}`);
    }
  }

  // 폴백: documents API 인터셉트
  if (!pdfPath) {
    const docsPromise = waitForAPIResponse(page, `/applicants/${applicantId}/documents`, 5000);
    await page.reload();
    await page.waitForTimeout(1500);
    const docsData = await docsPromise;
    if (docsData) {
      const docs = docsData.data?.documents || docsData.documents || docsData.data?.datas
        || (Array.isArray(docsData.data) ? docsData.data : null) || docsData.items || [];
      let docUrl = null;
      for (const doc of docs) {
        const orig = doc.originalDocument || doc;
        const url  = orig.url || orig.fileUrl || orig.downloadUrl || doc.url;
        if (url) { docUrl = url; break; }
      }
      if (docUrl) {
        try {
          const buf = await downloadBuffer(docUrl);
          fs.writeFileSync(tmpPath, buf);
          pdfPath = tmpPath;
          console.log(`      PDF 다운로드: documents API 폴백`);
        } catch (e) {}
      }
    }

    // 폴백2: webviewer URL을 reload 후 재탐색
    if (!pdfPath) {
      try {
        await page.locator('[role="tab"]').filter({ hasText: '지원서류' }).click({ timeout: 3000 });
        await page.waitForTimeout(2500);
      } catch (e) {}
      const pdfUrl2 = await page.evaluate(() => {
        const resources = performance.getEntriesByType('resource');
        for (const r of resources) {
          if (r.name.includes('webviewer') && r.name.includes('#d=')) {
            try {
              const encoded = r.name.split('#d=')[1];
              if (!encoded) continue;
              const decoded = decodeURIComponent(encoded).replace(/^["']/, '').replace(/["'].*/, '');
              if (decoded.startsWith('http')) return decoded;
            } catch (e) {}
          }
        }
        return null;
      });
      if (pdfUrl2) {
        try {
          const buf = await downloadBuffer(pdfUrl2);
          fs.writeFileSync(tmpPath, buf);
          pdfPath = tmpPath;
          console.log(`      PDF 다운로드: webviewer URL (reload 후)`);
        } catch (e) {}
      }
    }
  }

  return { pdfPath, alreadyScreened };
}

// ─── Claude API 분석 (PDF 직접 전송 — 이미지 기반 PDF용) ─────────────────────
async function analyzeWithClaudePDF(anthropic, pdfBuffer, name) {
  const base64 = pdfBuffer.toString('base64');
  const systemPrompt = buildSystemPrompt();
  let attempt = 0;
  while (attempt < 2) {
    try {
      const response = await anthropic.beta.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 4096,
        betas: ['pdfs-2024-09-25'],
        system: systemPrompt,
        messages: [{
          role: 'user',
          content: [
            {
              type: 'document',
              source: { type: 'base64', media_type: 'application/pdf', data: base64 },
            },
            { type: 'text', text: `지원자: ${name}\n\n위 이력서를 평가해주세요.` },
          ],
        }],
      });
      return response.content[0].text;
    } catch (e) {
      if (e.status === 429 && attempt === 0) {
        console.log('  ⏳ API 한도, 10초 대기...');
        await new Promise(r => setTimeout(r, 10000));
        attempt++;
      } else throw e;
    }
  }
}

// ─── Claude API 분석 ──────────────────────────────────────────────────────────
function buildSystemPrompt() {
  return `당신은 ScatterLab 채용팀의 AI 서류 스크리닝 어시스턴트입니다.
프론트엔드 엔지니어 포지션의 지원서를 평가합니다.

${JD_SUMMARY}

[채점 기준 — 아래 8개 요건 충족 여부로 점수 결정]
필수 요건 (4개):
  R1. React/Next.js 3년 이상 실무 경험
  R2. TypeScript 능숙
  R3. HTML/CSS/JavaScript(ES6+) 심화 이해
  R4. 모바일 웹 최적화 경험
우대 요건 (4개):
  P1. React Native 경험
  P2. 테스트 코드 작성 및 CI/CD 경험
  P3. AI 서비스 프론트엔드 개발 경험
  P4. 수백만 사용자 규모 서비스 운영 경험

[점수 산정 방식 — 가중 합산 + 소프트 신호 보정]
1단계: 가중 미충족 합산
   가중 합산 = (필수 요건 미충족 수 × 2) + (우대 요건 미충족 수 × 1)

2단계: 소프트 신호 판정
   긍정 신호: S1 상위권 / S2 높음 / S3 있음 / S4 차별화 / S5 있음
   부정 신호: S1 일반 / S2 낮음 / S3 없음 또는 프리랜서 위주 / S4 일반 / S5 없음
   소프트 부정 우세 = 부정 신호 수 > 긍정 신호 수

3단계: 최종 점수
   가중 합산 0~2                          → 100점
   가중 합산 3~4, 소프트 부정 우세 아님   → 75점
   가중 합산 3~4, 소프트 부정 우세        → 50점
   가중 합산 5~6, 소프트 부정 우세 아님   → 50점
   가중 합산 5~6, 소프트 부정 우세        → 25점
   가중 합산 7 이상                        → 25점

예시: 필수 1개 미충족 + 우대 3개 미충족 + 소프트 부정 우세
     → 가중 합산 (1×2)+(3×1)=5, 부정 우세 → 25점

[소프트 신호 — 결격 아님, 단 맥락 정보로 반드시 평가할 것]
S1. 학교: 이력서에 기재된 학교를 바탕으로 국내외 인지도·수준 평가
    (SKY·포카이스트·주요 해외대 = 상위권 / 그 외 = 일반)
S2. 직장 인지도: 재직 회사가 국내외에서 널리 알려진 회사인지 평가
    (카카오·네이버·라인·쿠팡·토스·당근·무신사·배민 등 상위 기업 = 높음 / 그 외 = 낮음)
S3. 스타트업 경험: 정직원으로 창업 또는 시리즈 B 이하 초기 스타트업에 재직한 경험 여부
    긍정: 스타트업 정직원 경험 있음 (창업, 초기 스타트업)
    부정: 스타트업 경험 없음 OR 프리랜서 경력이 전체의 50% 이상 OR 에이전시(납품·외주 중심) 경력만 있음
         ※ 에이전시는 조직 규모가 작아도 스타트업이 아님 — S3 부정으로 처리
         (프리랜서·에이전시 위주 = 팀 협업·코드리뷰·CI/CD 등 제품 조직 개발 환경 검증 어려움)
S4. 이력서 포맷: 흔한 취업 포털 기본 템플릿인지, 직접 디자인·제작한 차별화 이력서인지
S5. 포트폴리오: GitHub 활동, 개인 블로그, 프로젝트 링크, 별도 포트폴리오 사이트 등 존재 여부

[프리랜서 경력 처리 원칙]
- 필수 요건(R1~R4) 충족 연수 계산 시, 프리랜서 기간은 보수적으로 평가할 것
  (단발 프로젝트 나열이면 정직원 동일 기간 대비 실질 경험 깊이를 절반으로 할인)
- 전체 경력에서 프리랜서 비중이 절반 이상이면 S3 부정으로 처리
- 이 경우 근거란에 "프리랜서 위주 경력 — 협업·조직 적응력 검증 불가" 명시

소프트 신호는 점수에 직접 영향을 주지 않으나,
반드시 평가 결과에 명시하고 채용 담당자가 판단 근거로 활용할 수 있게 기술할 것.

[출력 형식 - 반드시 아래 형식 그대로]
점수: 25 또는 50 또는 75 또는 100

근거:
- R1 React/Next.js 3년+: ✅ 충족 또는 ❌ 미충족 — (한 줄 설명)
- R2 TypeScript: ✅ 충족 또는 ❌ 미충족 — (한 줄 설명)
- R3 HTML/CSS/JS: ✅ 충족 또는 ❌ 미충족 — (한 줄 설명)
- R4 모바일 웹 최적화: ✅ 충족 또는 ❌ 미충족 — (한 줄 설명)
- 가중 합산: (필수 미충족 수 × 2) + (우대 미충족 수 × 1) = XX, 소프트 신호 판정 결과 → XX점

소프트 신호:
- S1 학교: (학교명) — 상위권/일반 — (한 줄 평)
- S2 직장 인지도: (주요 회사명) — 높음/낮음 — (한 줄 평)
- S3 스타트업 경험: 있음/없음 — (한 줄 평)
- S4 이력서 포맷: 차별화/일반 — (한 줄 평)
- S5 포트폴리오: 있음/없음 — (한 줄 평)

강점:
- (강점 1)
- (강점 2)

주의:
- (주의사항 1)

총평: (2-3문장)

평가 코멘트: (그리팅 평가란에 들어갈 8줄 이내 요약. 근거 핵심·소프트 신호 주요 항목·한 줄 총평을 간결하게 포함. 각 항목은 한 줄로 압축.)`;
}

async function analyzeWithClaude(anthropic, resumeText, name) {
  const systemPrompt = buildSystemPrompt();
  let attempt = 0;
  while (attempt < 2) {
    try {
      const response = await anthropic.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 4096,
        system: systemPrompt,
        messages: [{ role: 'user', content: `지원자: ${name}\n\n--- 이력서 ---\n${resumeText}` }],
      });
      return response.content[0].text;
    } catch (e) {
      if (e.status === 429 && attempt === 0) {
        console.log('  ⏳ API 한도, 10초 대기...');
        await new Promise(r => setTimeout(r, 10000));
        attempt++;
      } else throw e;
    }
  }
}

// ─── 그리팅 메모 포맷 ─────────────────────────────────────────────────────────
function formatMemo(analysisText) {
  const scoreMatches  = [...analysisText.matchAll(/점수:\s*\*{0,2}(\d+)\*{0,2}/g)];
  const scoreMatch    = scoreMatches.length > 0 ? scoreMatches[scoreMatches.length - 1] : null;
  const rationaleMatch = analysisText.match(/근거:\n([\s\S]*?)(?:\n소프트 신호:|$)/);
  const softMatch     = analysisText.match(/소프트 신호:\n([\s\S]*?)(?:\n강점:|$)/);
  const strengthMatch = analysisText.match(/강점:\n([\s\S]*?)(?:\n주의:|$)/);
  const cautionMatch  = analysisText.match(/주의:\n([\s\S]*?)(?:\n총평:|$)/);
  const summaryMatch  = analysisText.match(/총평:\s*([\s\S]+?)$/);

  const score     = scoreMatch     ? scoreMatch[1].trim()     : '?';
  const rationale = rationaleMatch ? rationaleMatch[1].trim() : '';
  const soft      = softMatch      ? softMatch[1].trim()      : '';
  const strengths = strengthMatch  ? strengthMatch[1].trim()  : '';
  const cautions  = cautionMatch   ? cautionMatch[1].trim()   : '';
  const summary   = summaryMatch   ? summaryMatch[1].trim()   : '';

  const today = new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });

  return `[AI 서류 스크리닝] 점수: ${score}점

📋 평가 근거:
${rationale}

🔍 소프트 신호:
${soft}

✅ 강점:
${strengths}

⚠️ 주의:
${cautions}

📝 총평: ${summary}

🤖 분석일: ${today}`;
}

// ─── 그리팅 메모 작성 (Playwright DOM) ───────────────────────────────────────
async function writeMemo(page, workspaceId, openingId, applicantId, memoText) {
  const targetUrl = `https://app.greetinghr.com/workspace/${workspaceId}/opening/${openingId}/kanban?applicant=${applicantId}`;

  await page.goto(targetUrl, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  // 세션 만료 감지 → 재로그인 후 재이동
  if (page.url().includes('/login')) {
    console.log('    ⚠️  세션 만료 → 재로그인');
    await login(page);
    await page.goto(targetUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);
  }

  // 업데이트 팝업 닫기
  try { await page.getByRole('button', { name: 'close' }).click({ timeout: 2000 }); } catch (e) {}
  await page.waitForTimeout(1000);

  // Notes / 메모 탭 클릭 (탭 이름이 영어 "Notes" 또는 한국어 "메모"일 수 있음)
  const tabNames = ['Notes', '메모', 'Note'];
  for (const tabName of tabNames) {
    try {
      await page.getByRole('tab', { name: tabName }).click({ timeout: 3000 });
      await page.waitForTimeout(1000);
      console.log(`    메모 탭 클릭: "${tabName}"`);
      break;
    } catch (e) {}
  }

  // textbox 찾기 — placeholder 후보 목록 시도
  let filled = false;
  const placeholders = ['메모를 입력하세요', 'Add a note', 'Write a note', 'Note', '노트'];
  for (const ph of placeholders) {
    try {
      const tb = page.getByPlaceholder(ph);
      if (await tb.isVisible({ timeout: 3000 })) {
        await tb.click();
        await tb.fill(memoText);
        filled = true;
        console.log(`    textbox 발견: placeholder="${ph}"`);
        break;
      }
    } catch (e) {}
  }

  // 폴백: role=textbox 또는 textarea (Notes 패널 내부)
  if (!filled) {
    const textboxSelectors = [
      '[data-testid*="note"] textarea',
      '[data-testid*="memo"] textarea',
      '.notes-panel textarea',
      '[class*="note"] textarea',
      '[class*="memo"] textarea',
      'textarea',
      '[role="textbox"]',
      '[contenteditable="true"]',
    ];
    for (const sel of textboxSelectors) {
      try {
        const el = page.locator(sel).first();
        if (await el.isVisible({ timeout: 2000 })) {
          await el.click();
          await el.fill(memoText);
          filled = true;
          console.log(`    textbox 발견: selector="${sel}"`);
          break;
        }
      } catch (e) {}
    }
  }

  if (!filled) {
    await page.screenshot({ path: '/tmp/memo-debug.png' });
    // 페이지 DOM 덤프로 디버깅 도움
    const domSnapshot = await page.evaluate(() => {
      const inputs = [...document.querySelectorAll('textarea, [role="textbox"], [contenteditable="true"]')]
        .map(el => ({ tag: el.tagName, role: el.getAttribute('role'), placeholder: el.getAttribute('placeholder'), class: el.className?.slice(0, 60) }));
      const tabs = [...document.querySelectorAll('[role="tab"]')]
        .map(el => el.innerText?.trim());
      return { inputs, tabs };
    });
    console.log('    ⚠️  메모 입력창 미발견 → /tmp/memo-debug.png');
    console.log('    DOM 탭:', domSnapshot.tabs);
    console.log('    DOM inputs:', domSnapshot.inputs);
    return false;
  }

  // 저장 버튼
  const saveSelectors = [
    'button:has-text("저장")',
    'button:has-text("등록")',
    'button:has-text("Save")',
    'button:has-text("Add")',
    'button[type="submit"]',
  ];
  for (const sel of saveSelectors) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.isEnabled({ timeout: 2000 })) {
        await btn.click();
        await page.waitForTimeout(1500);
        console.log('    ✅ 저장 완료');
        return true;
      }
    } catch (e) {}
  }

  // Ctrl+Enter 폴백
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(1000);
  return true;
}

// ─── 그리팅 평가 작성 (Score 섹션) ───────────────────────────────────────────
// 점수(25/50/75/100) → 라디오 value 직접 매핑
function scoreToValue(score) {
  if (score >= 100) return '100';
  if (score >= 75)  return '75';
  if (score >= 50)  return '50';
  return '25';
}
function scoreToRating(score) {
  if (score >= 100) return '매우 적합';
  if (score >= 75)  return '적합';
  if (score >= 50)  return '보통';
  return '부적합';
}

async function writeEvaluation(page, workspaceId, openingId, applicantId, analysisText) {
  // 지원자 페이지 네비게이션 + 세션 만료 처리
  const targetUrl = `https://app.greetinghr.com/workspace/${workspaceId}/opening/${openingId}/kanban?applicant=${applicantId}`;
  await page.goto(targetUrl, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  if (page.url().includes('/login')) {
    console.log('    ⚠️  세션 만료 → 재로그인');
    await login(page);
    await page.goto(targetUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);
  }
  try { await page.getByRole('button', { name: 'close' }).click({ timeout: 2000 }); } catch (e) {}
  await page.waitForTimeout(500);

  // 마지막 점수 매치 사용 (Claude가 재산정 시 최종값 반영)
  const scoreMatches = [...analysisText.matchAll(/점수:\s*\*{0,2}(\d+)\*{0,2}/g)];
  const scoreMatch   = scoreMatches.length > 0 ? scoreMatches[scoreMatches.length - 1] : null;
  const commentMatch = analysisText.match(/평가 코멘트:\s*([\s\S]+?)$/);
  const score   = scoreMatch   ? parseInt(scoreMatch[1])  : null;
  const comment = commentMatch ? commentMatch[1].trim()   : '';

  if (!score) {
    console.log('    ⚠️  점수 파싱 실패 → 평가 스킵');
    return false;
  }

  const rating = scoreToRating(score);
  console.log(`    평가: ${rating} (${score}/10)`);

  // 우측 패널 "평가/Score" 탭 클릭
  for (const tabName of ['평가', 'Score']) {
    try {
      await page.getByRole('tab', { name: tabName }).click({ timeout: 3000 });
      await page.waitForTimeout(1500);
      break;
    } catch (e) {}
  }

  // 평가 작성 버튼 (한국어/영어 모두 시도, 수정 버튼도 시도)
  const evalBtnNames = ['평가 작성', '평가 수정', 'Add Score', 'Edit Score'];
  let evalBtnFound = false;
  for (const name of evalBtnNames) {
    try {
      const btn = page.getByRole('button', { name });
      if (await btn.isVisible({ timeout: 3000 })) {
        await btn.click();
        await page.waitForTimeout(1000);
        evalBtnFound = true;
        break;
      }
    } catch (e) {}
  }
  if (!evalBtnFound) {
    await page.screenshot({ path: '/tmp/eval-debug.png' });
    console.log(`    ⚠️  평가 작성 버튼 미발견 → /tmp/eval-debug.png`);
    return false;
  }

  // 라디오 선택: value 속성으로 직접 클릭 (언어 무관)
  const radioValue = scoreToValue(score);
  try {
    await page.locator(`input[type="radio"][value="${radioValue}"]`).click({ timeout: 3000 });
    await page.waitForTimeout(500);
  } catch (e) {
    console.log(`    ⚠️  라디오 선택 실패 (value=${radioValue}): ${e.message}`);
    return false;
  }

  // 코멘트 입력 (근거 + 총평)
  if (comment) {
    const commentPlaceholders = ['코멘트 입력 (선택)', 'Add a comment', 'Comment', 'Write a comment'];
    let commentFilled = false;
    for (const ph of commentPlaceholders) {
      try {
        const tb = page.getByPlaceholder(ph);
        if (await tb.isVisible({ timeout: 2000 })) {
          await tb.fill(comment);
          commentFilled = true;
          console.log(`    코멘트 입력: placeholder="${ph}" (${comment.length}자)`);
          break;
        }
      } catch (e) {}
    }
    // 폴백: 평가 모달 안의 textarea
    if (!commentFilled) {
      try {
        const tb = page.locator('textarea').last();
        if (await tb.isVisible({ timeout: 2000 })) {
          await tb.fill(comment);
          commentFilled = true;
          console.log(`    코멘트 입력: textarea fallback (${comment.length}자)`);
        }
      } catch (e) {}
    }
    if (!commentFilled) {
      console.log('    ⚠️  코멘트 입력창 미발견');
      await page.screenshot({ path: '/tmp/comment-debug.png' });
    }
  }

  // 평가 등록 (한국어/영어 모두 시도)
  for (const name of ['평가 등록', 'Save', '저장', 'Submit']) {
    try {
      const btn = page.getByRole('button', { name });
      if (await btn.isVisible({ timeout: 3000 })) {
        await btn.click();
        await page.waitForTimeout(1500);
        console.log('    ✅ 평가 등록 완료');
        return true;
      }
    } catch (e) {}
  }
  console.log('    ⚠️  평가 등록 버튼 미발견');
  return false;
}

// ─── 로컬 폴백 저장 ───────────────────────────────────────────────────────────
function saveFallback(applicant, analysis, memoText) {
  if (!fs.existsSync(SCREENED_DIR)) fs.mkdirSync(SCREENED_DIR, { recursive: true });
  const filePath = path.join(SCREENED_DIR, `${applicant.id}.json`);
  fs.writeFileSync(filePath, JSON.stringify({ ...applicant, analysis, memo: memoText, savedAt: new Date().toISOString() }, null, 2));
  console.log(`    💾 로컬 저장: ${filePath}`);
}

// ─── 이름으로 지원자 검색 (전체 단계 탐색) ───────────────────────────────────
async function findApplicantByName(page, workspaceId, openingId, name) {
  console.log(`\n🔍 "${name}" 검색 중...`);

  const processPromise = waitForAPIResponse(page, `/openings/${openingId}/processes`);
  await page.goto(`https://app.greetinghr.com/workspace/${workspaceId}/opening/${openingId}/kanban`);
  await page.waitForTimeout(1000);
  const processes = await processPromise;

  const raw = processes?.data?.datas || processes?.data || [];
  const list = Array.isArray(raw) ? raw : [];

  for (const proc of list) {
    const procId = String(proc.id || proc.processId);
    const procName = proc.name || proc.processName || procId;

    const kanbanPromise = waitForAPIResponse(page, `/openings/${openingId}/kanban?`);
    await page.goto(
      `https://app.greetinghr.com/workspace/${workspaceId}/opening/${openingId}/kanban?processId=${procId}`
    );
    await page.waitForTimeout(2000);
    const resp = await kanbanPromise;

    const items = resp?.data?.datas || resp?.datas || [];
    const found = items.find(item => {
      const n = item.applicantInfo?.name || item.name || '';
      return n.includes(name) || name.includes(n);
    });

    if (found) {
      const id = String(found.applicantInfo?.id || found.id);
      const foundName = found.applicantInfo?.name || found.name;
      console.log(`  ✅ 발견: "${foundName}" (ID: ${id}) — 단계: ${procName}`);
      return { id, name: foundName };
    }
  }

  console.log(`  ❌ "${name}" 를 찾지 못했습니다.`);
  return null;
}

// ─── 동시성 제한 헬퍼 ─────────────────────────────────────────────────────────
// items를 limit개씩 동시에 fn 실행. 각 fn은 (item, index)를 받음.
async function withConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ─── 브라우저 페이지 풀 ───────────────────────────────────────────────────────
// size 개의 페이지를 미리 생성, acquire/release로 재사용
class PagePool {
  constructor(context, size) {
    this._context = context;
    this._size = size;
    this._idle = [];
    this._waiters = [];
  }

  async init() {
    for (let i = 0; i < this._size; i++) {
      this._idle.push(await this._context.newPage());
    }
  }

  acquire() {
    if (this._idle.length > 0) return Promise.resolve(this._idle.pop());
    return new Promise(resolve => this._waiters.push(resolve));
  }

  release(pg) {
    if (this._waiters.length > 0) this._waiters.shift()(pg);
    else this._idle.push(pg);
  }

  async run(fn) {
    const pg = await this.acquire();
    try { return await fn(pg); }
    finally { this.release(pg); }
  }

  async closeAll() {
    for (const pg of this._idle) await pg.close().catch(() => {});
    this._idle = [];
  }
}

// ─── 메인 ─────────────────────────────────────────────────────────────────────
const PHASE2_CONCURRENCY = 3;  // PDF다운로드 + Claude 동시 처리 수
const PHASE3_CONCURRENCY = 2;  // 메모 작성 동시 브라우저 페이지 수

async function main() {
  const opts = parseArgs();
  validateEnv(opts);

  const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });
  const browser = await chromium.launch({ headless: opts.headless });
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    // ── eval-only 모드: data/screened/*.json → 평가만 작성 ───────────────────
    if (opts.evalOnly) {
      const loggedIn = await login(page);
      if (!loggedIn) { console.error('❌ 로그인 실패'); process.exit(1); }

      const files = fs.readdirSync(SCREENED_DIR).filter(f => f.endsWith('.json'));
      if (files.length === 0) { console.log('⚠️  data/screened/ 에 파일 없음'); return; }

      console.log(`\n📋 ${files.length}명 평가 작성 시작\n`);
      let ok = 0, fail = 0;
      for (const file of files) {
        const data = JSON.parse(fs.readFileSync(path.join(SCREENED_DIR, file)));
        console.log(`\n▶ ${data.name} (ID: ${data.id})`);
        const saved = await writeEvaluation(page, GREETING_WORKSPACE_ID, opts.openingId, data.id, data.analysis);
        if (saved) ok++; else fail++;
        await new Promise(r => setTimeout(r, 1500));
      }
      console.log(`\n✅ 완료: 평가 등록 ${ok}명 / 실패 ${fail}명`);
      return;
    }

    // ── Phase 1: 순차 브라우저 작업 (로그인 → 지원자 목록 + 상세) ────────────
    console.log('━━━ Phase 1: 데이터 수집 (순차) ━━━');
    const loggedIn = await login(page);
    if (!loggedIn) { console.error('❌ 로그인 실패'); process.exit(1); }

    const processId = await getFirstProcessId(page, GREETING_WORKSPACE_ID, opts.openingId);
    if (!processId) { console.error('❌ 프로세스 ID 미확인'); process.exit(1); }

    let applicants;
    if (opts.name) {
      const found = await findApplicantByName(page, GREETING_WORKSPACE_ID, opts.openingId, opts.name);
      if (!found) { console.error(`❌ "${opts.name}" 지원자를 찾을 수 없습니다.`); return; }
      applicants = [found];
    } else {
      applicants = await getApplicantList(page, GREETING_WORKSPACE_ID, opts.openingId, processId);
      if (opts.limit) {
        applicants = applicants.slice(0, opts.limit);
        console.log(`  (--limit ${opts.limit} 적용)`);
      }
    }
    if (applicants.length === 0) { console.log('⚠️  처리할 지원자 없음'); return; }

    console.log(`\n📥 ${applicants.length}명 상세 조회 중...`);
    const toProcess = [];
    let skipped = 0;
    for (let i = 0; i < applicants.length; i++) {
      const applicant = applicants[i];
      process.stdout.write(`  [${i + 1}/${applicants.length}] ${applicant.name} → `);
      try {
        const details = await getApplicantDetails(page, GREETING_WORKSPACE_ID, opts.openingId, applicant.id);
        if (details.alreadyScreened && !opts.force) { console.log('이미 스크리닝됨 (스킵)'); skipped++; }
        else if (!details.pdfPath) { console.log('PDF 없음 (스킵)'); skipped++; }
        else { console.log('처리 대상'); toProcess.push({ applicant, pdfPath: details.pdfPath }); }
      } catch (e) {
        console.log(`상세 조회 실패: ${e.message}`);
        skipped++;
      }
    }
    console.log(`  → 처리 대상 ${toProcess.length}명 / 스킵 ${skipped}명\n`);

    if (toProcess.length === 0) { console.log('⚠️  처리할 지원자가 없습니다.'); return; }

    // ── Phase 2: 병렬 PDF 다운로드 + Claude 분석 ─────────────────────────────
    console.log(`━━━ Phase 2: 병렬 분석 (${toProcess.length}명, 동시 ${PHASE2_CONCURRENCY}명) ━━━`);
    const analyzed = await withConcurrency(toProcess, PHASE2_CONCURRENCY, async ({ applicant, pdfPath }, idx) => {
      console.log(`  [${idx + 1}/${toProcess.length}] ${applicant.name} 분석 시작`);
      try {
        const pdfParse = require('pdf-parse');
        const buf = fs.readFileSync(pdfPath);

        let analysis;
        let parsed;
        try { parsed = await pdfParse(buf); } catch (e) { parsed = { text: '' }; }
        const resumeText = parsed.text.trim().slice(0, 6000);

        if (resumeText.length >= 100) {
          // 텍스트 기반 PDF
          fs.unlinkSync(pdfPath);
          analysis = await analyzeWithClaude(anthropic, resumeText, applicant.name);
        } else {
          // 이미지 기반 PDF → Claude PDF 비전 분석
          console.log(`  [${idx + 1}/${toProcess.length}] ${applicant.name} 이미지 기반 PDF → 비전 분석`);
          fs.unlinkSync(pdfPath);
          analysis = await analyzeWithClaudePDF(anthropic, buf, applicant.name);
        }

        const memoText = formatMemo(analysis);
        const scoreMatches = [...analysis.matchAll(/점수:\s*\*{0,2}(\d+)\*{0,2}/g)];
        const score = scoreMatches.length > 0 ? scoreMatches[scoreMatches.length - 1][1] : '?';
        console.log(`  [${idx + 1}/${toProcess.length}] ${applicant.name} ✅ 분석 완료 (${score}점)`);
        return { applicant, analysis, memoText, ok: true };
      } catch (e) {
        try { if (fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath); } catch (_) {}
        console.error(`  [${idx + 1}/${toProcess.length}] ${applicant.name} ❌ 실패: ${e.message}`);
        return { applicant, ok: false };
      }
    });

    const readyToWrite = analyzed.filter(r => r.ok);

    if (opts.dryRun) {
      console.log('\n[DRY-RUN] 분석 결과:');
      for (const { applicant, analysis } of readyToWrite) {
        console.log(`\n▶ ${applicant.name}:\n${analysis}`);
      }
      const failCount = analyzed.length - readyToWrite.length;
      console.log(`\n✅ 완료 (dry-run): 분석 ${readyToWrite.length}명 / 실패 ${failCount}명 / 스킵 ${skipped}명`);
      return;
    }

    // ── Phase 3: 병렬 메모 작성 ──────────────────────────────────────────────
    console.log(`\n━━━ Phase 3: 병렬 메모 작성 (${readyToWrite.length}명, 동시 ${PHASE3_CONCURRENCY}페이지) ━━━`);
    const pool = new PagePool(context, Math.min(PHASE3_CONCURRENCY, readyToWrite.length));
    await pool.init();

    let processed = 0, failed = 0;
    await Promise.all(readyToWrite.map(({ applicant, analysis, memoText }) =>
      pool.run(async (pg) => {
        console.log(`  ✍️  ${applicant.name} 평가 작성 중...`);
        const evalSaved = await writeEvaluation(pg, GREETING_WORKSPACE_ID, opts.openingId, applicant.id, analysis);
        if (evalSaved) {
          processed++;
          console.log(`  ✅ ${applicant.name} 완료`);
        } else {
          saveFallback(applicant, analysis, memoText);
          console.log(`    ⚠️  평가 실패 → 로컬 저장 (--eval-only 로 재시도)`);
          failed++;
        }
      })
    ));

    await pool.closeAll();

    const failedAnalysis = analyzed.length - readyToWrite.length;
    console.log(`\n✅ 완료: 메모 작성 ${processed}명 / 분석 실패 ${failedAnalysis}명 / 메모 실패 ${failed}명 / 스킵 ${skipped}명`);

  } finally {
    await browser.close();
  }
}

main().catch(e => {
  console.error('❌ 치명적 오류:', e);
  process.exit(1);
});
