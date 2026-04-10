require('dotenv').config();
const { chromium } = require('playwright');
const fs = require('fs');

const EMAIL = 'hyuna@scatterlab.co.kr';
const PASSWORD = 'Gusdk134679!';
const OPENINGS = [
  { id: '148529', name: 'ML Researcher' },
  { id: '123249', name: 'Backend Engineer' },
  { id: '140006', name: 'Product Owner' },
  { id: '122939', name: 'SRE' },
];
const WORKSPACE_ID = '12430';

async function login(page) {
  await page.goto('https://app.greetinghr.com/login');
  await page.waitForTimeout(3000);
  await page.screenshot({ path: '/tmp/g-login.png' });

  // 이메일로 로그인 버튼이 있으면 먼저 클릭
  try {
    await page.click('text=이메일로 로그인', { timeout: 5000 });
    await page.waitForTimeout(1500);
  } catch (e) { console.log('이메일 로그인 버튼 없음'); }

  await page.screenshot({ path: '/tmp/g-login2.png' });
  const bodyText = await page.evaluate(() => document.body.innerText);
  console.log('로그인 페이지 내용:', bodyText.slice(0, 300));

  // 모든 input 찾기
  const inputs = await page.evaluate(() => {
    return [...document.querySelectorAll('input')].map(i => ({
      type: i.type,
      name: i.name,
      placeholder: i.placeholder,
      id: i.id,
    }));
  });
  console.log('발견된 inputs:', inputs);

  // ID/이메일 필드 채우기
  const emailSel = inputs.find(i => i.type === 'email' || i.type === 'text' || i.name === 'email' || i.placeholder?.includes('이메일'));
  const pwdSel = inputs.find(i => i.type === 'password');

  if (emailSel) {
    const sel = emailSel.id ? `#${emailSel.id}` : `input[type="${emailSel.type}"]`;
    await page.fill(sel, EMAIL);
  }
  if (pwdSel) {
    await page.fill('input[type="password"]', PASSWORD);
  }

  await page.screenshot({ path: '/tmp/g-login3.png' });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(4000);
  console.log('로그인 후 URL:', page.url());
  return !page.url().includes('/login');
}

async function scrapeRejected(page, opening) {
  console.log(`\n=== ${opening.name} 불합격자 조회 ===`);

  // 지원자 목록 페이지
  await page.goto(`https://app.greetinghr.com/workspace/${WORKSPACE_ID}/opening/${opening.id}/applicants`);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `/tmp/g-${opening.id}-list.png` });

  // 탭 목록 확인
  const allInteractable = await page.evaluate(() => {
    const elements = document.querySelectorAll('button, [role="tab"], li, a');
    return [...elements]
      .map(el => el.innerText?.trim())
      .filter(t => t && t.length < 50 && (
        t.includes('불합격') || t.includes('전체') || t.includes('평가') || t.includes('합격') || t.includes('All') || t.includes('Fail')
      ));
  });
  console.log('관련 탭/버튼:', allInteractable);

  // "불합격" 클릭 - 여러 방법 시도
  let clicked = false;
  const selectors = [
    'text=불합격',
    'button:has-text("불합격")',
    '[role="tab"]:has-text("불합격")',
    'li:has-text("불합격")',
    'a:has-text("불합격")',
  ];
  for (const sel of selectors) {
    try {
      const el = page.locator(sel).first();
      if (await el.isVisible({ timeout: 2000 })) {
        await el.click();
        await page.waitForTimeout(2500);
        clicked = true;
        console.log(`클릭 성공: ${sel}`);
        break;
      }
    } catch (e) {}
  }

  if (!clicked) console.log('불합격 탭을 클릭하지 못했습니다.');

  // 전체 페이지 텍스트 수집 (여러 페이지 지원)
  const allText = [];
  let paginationDone = false;
  let pageIdx = 1;

  while (!paginationDone && pageIdx <= 20) {
    const text = await page.evaluate(() => document.body.innerText);
    allText.push(text);

    // 페이지 정보 파싱
    const pMatch = text.match(/(\d+) - (\d+) \((?:All |전체 )?(\d+)\)/);
    if (pMatch) {
      const [, start, end, total] = pMatch.map(Number);
      console.log(`  페이지 ${pageIdx}: ${start}-${end} / ${total}명`);
      if (end >= total) { paginationDone = true; break; }
    } else {
      paginationDone = true; break;
    }

    // 다음 페이지 버튼
    try {
      const nextBtns = await page.evaluate(() => {
        const btns = [...document.querySelectorAll('button, [role="button"]')];
        return btns.map((b, i) => ({ idx: i, text: b.innerText?.trim(), disabled: b.disabled }))
          .filter(b => b.text.includes('다음') || b.text === '>' || b.text === '→');
      });
      if (nextBtns.length === 0 || nextBtns.every(b => b.disabled)) {
        paginationDone = true; break;
      }
      await page.evaluate((idx) => {
        const btns = [...document.querySelectorAll('button, [role="button"]')];
        btns[idx]?.click();
      }, nextBtns[0].idx);
      await page.waitForTimeout(2000);
      pageIdx++;
    } catch (e) {
      paginationDone = true;
    }
  }

  const combinedText = allText.join('\n\n--- NEXT PAGE ---\n\n');
  fs.writeFileSync(`/tmp/g-${opening.id}-rejected.txt`, combinedText);
  return combinedText;
}

async function main() {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  const loggedIn = await login(page);
  if (!loggedIn) {
    console.log('로그인 실패!');
    await browser.close();
    return;
  }

  const results = {};
  for (const opening of OPENINGS) {
    results[opening.name] = await scrapeRejected(page, opening);
    await page.waitForTimeout(1000);
  }

  // 결과 분석 출력
  console.log('\n\n====== 분석 결과 ======');
  for (const [name, text] of Object.entries(results)) {
    const pMatch = text.match(/(\d+) - (\d+) \((?:All |전체 )?(\d+)\)/);
    console.log(`\n${name}: ${pMatch ? `${pMatch[3]}명` : '?명'}`);
    // 이름 라인 출력
    const lines = text.split('\n').map(l => l.trim()).filter(l => l);
    const nameLines = lines.filter(l => /^[가-힣]{2,4}$|^[A-Z][a-z]+\s[A-Z]/.test(l));
    nameLines.slice(0, 20).forEach(n => console.log('  -', n));
  }

  await browser.close();
}

main().catch(console.error);
