require('dotenv').config();
const { chromium } = require('playwright');
const fs = require('fs');

const FOLDER_ID = '842725';
const BASE_URL = `https://career.rememberapp.co.kr/folders/${FOLDER_ID}`;

async function scrapePage(page, stage) {
  const url = `${BASE_URL}?per=100&page=1&jobOfferStatus=offered&jobSeekingStatus=all&stage=${stage}`;
  await page.goto(url);
  await page.waitForTimeout(2500);

  return await page.evaluate((stageLabel) => {
    const results = [];

    // 다양한 선택자 시도
    const selectors = [
      '[class*="TalentCard"]',
      '[class*="talentCard"]',
      '[class*="talent-card"]',
      '[class*="candidate"]',
      'li[class*="item"]',
      '[data-testid*="talent"]',
    ];

    let rows = [];
    for (const sel of selectors) {
      rows = [...document.querySelectorAll(sel)];
      if (rows.length > 0) break;
    }

    rows.forEach((row) => {
      const text = row.innerText?.trim() || '';
      if (!text) return;

      // 이름 추출 시도
      const nameEl = row.querySelector('[class*="name" i], [class*="Name"]');
      const name = nameEl?.innerText?.trim() || '';

      results.push({ stage: stageLabel, name, raw: text.slice(0, 300) });
    });

    return results;
  }, stage);
}

async function main() {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  // 로그인 페이지로 이동
  await page.goto(BASE_URL);

  // 로그인 감지
  const currentUrl = page.url();
  if (currentUrl.includes('/login')) {
    console.log('로그인해 주세요. 자동으로 감지됩니다...');
    await page.waitForURL((url) => !url.href.includes('/login'), { timeout: 120000 });
    console.log('로그인 완료!');
    await page.waitForTimeout(2000);
  }

  console.log('데이터 수집 중...');

  // 각 단계별 데이터 수집
  const stageMap = {
    'SENT': '제안 발송',
    'ACCEPTED': '수락',
    'REJECTED': '거절',
    'READ': '열람',
  };

  const allData = {};

  for (const [stageKey, stageLabel] of Object.entries(stageMap)) {
    process.stdout.write(`  ${stageLabel} 수집 중... `);
    try {
      const items = await scrapePage(page, stageKey);
      allData[stageLabel] = items;
      console.log(`${items.length}명`);
    } catch (e) {
      console.log(`실패: ${e.message}`);
      allData[stageLabel] = [];
    }
  }

  // 결과 출력
  console.log('\n========== 리멤버 제안 현황 ==========\n');

  let totalCount = 0;
  for (const [label, items] of Object.entries(allData)) {
    if (items.length === 0) continue;
    console.log(`\n【${label}】 ${items.length}명`);
    items.forEach((item, i) => {
      if (item.name) {
        console.log(`  ${i + 1}. ${item.name}`);
      } else {
        // 이름을 raw에서 첫 번째 줄로 추출
        const firstLine = item.raw.split('\n')[0].trim();
        console.log(`  ${i + 1}. ${firstLine}`);
      }
    });
    totalCount += items.length;
  }

  console.log(`\n총 ${totalCount}명`);

  // 스크린샷 및 데이터 저장
  await page.screenshot({ path: '/tmp/remember-result.png', fullPage: false });
  fs.writeFileSync('/tmp/remember-data.json', JSON.stringify(allData, null, 2));
  console.log('\n데이터 저장: /tmp/remember-data.json');
  console.log('스크린샷: /tmp/remember-result.png');

  // 페이지 내용도 저장 (디버깅용)
  await page.goto(`${BASE_URL}?per=100&page=1&jobOfferStatus=offered&jobSeekingStatus=all&stage=SENT`);
  await page.waitForTimeout(2000);
  const bodyText = await page.evaluate(() => document.body.innerText);
  fs.writeFileSync('/tmp/remember-page-text.txt', bodyText);
  console.log('페이지 텍스트: /tmp/remember-page-text.txt');

  await browser.close();
  console.log('\n완료!');
}

main().catch(console.error);
