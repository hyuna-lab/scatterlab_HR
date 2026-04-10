require('dotenv').config();
const { chromium } = require('playwright');
const fs = require('fs');

async function main() {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  await page.goto('https://app.greetinghr.com/login');
  console.log('로그인해 주세요. 완료되면 자동으로 진행됩니다...');

  // 로그인 완료 대기 (workspace URL로 이동될 때까지)
  await page.waitForURL((url) => url.href.includes('/workspace/'), { timeout: 120000 });
  console.log('로그인 완료! 데이터 수집 중...');
  await page.waitForTimeout(2000);

  // workspace ID 추출
  const workspaceMatch = page.url().match(/workspace\/(\d+)/);
  const workspaceId = workspaceMatch ? workspaceMatch[1] : '12430';
  console.log('Workspace ID:', workspaceId);

  // 전체 공고 목록 조회
  await page.goto(`https://app.greetinghr.com/workspace/${workspaceId}/openings`);
  await page.waitForTimeout(3000);
  const openingsText = await page.evaluate(() => document.body.innerText);
  fs.writeFileSync('/tmp/greeting-openings.txt', openingsText);
  console.log('\n--- 공고 목록 ---');
  console.log(openingsText.slice(0, 2000));

  // 오가닉 지원자 데이터 수집 (2026-01-01부터)
  const results = {};

  // 공고 ID 파싱 시도
  const openingLinks = await page.locator('a[href*="/opening/"]').all();
  const openingIds = new Set();
  for (const link of openingLinks) {
    const href = await link.getAttribute('href');
    const match = href?.match(/opening\/(\d+)/);
    if (match) openingIds.add(match[1]);
  }
  console.log('\n발견된 공고 IDs:', [...openingIds]);

  for (const openingId of openingIds) {
    await page.goto(`https://app.greetinghr.com/workspace/${workspaceId}/opening/${openingId}/applicants?dateFrom=2026-01-01`);
    await page.waitForTimeout(2500);

    const title = await page.title();
    const text = await page.evaluate(() => document.body.innerText);

    // 지원자 수 파싱
    const countMatch = text.match(/(\d+)\s*명/) || text.match(/총\s*(\d+)/);
    results[openingId] = {
      title: title.replace(' - 그리팅', '').trim(),
      rawText: text.slice(0, 1000),
      count: countMatch ? countMatch[1] : '?',
    };

    console.log(`\n[공고 ${openingId}] ${title}`);
    console.log(text.slice(0, 500));

    fs.writeFileSync(`/tmp/greeting-opening-${openingId}.txt`, text);
  }

  // 결과 저장
  fs.writeFileSync('/tmp/greeting-results.json', JSON.stringify(results, null, 2));
  console.log('\n\n데이터 저장: /tmp/greeting-results.json');

  await browser.close();
}

main().catch(console.error);
