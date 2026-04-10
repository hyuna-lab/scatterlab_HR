require('dotenv').config();
const https = require('https');

const NOTION_TOKEN = process.env.NOTION_TOKEN;
const OUTBOUND_DB_ID = process.env.OUTBOUND_DB_ID;

function notionRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    const bodyStr = body ? JSON.stringify(body) : '';
    const options = {
      hostname: 'api.notion.com',
      path,
      method,
      headers: {
        'Authorization': `Bearer ${NOTION_TOKEN}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28',
        'Content-Length': Buffer.byteLength(bodyStr),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.object === 'error') {
            reject(new Error(`Notion API error: ${parsed.message}`));
          } else {
            resolve(parsed);
          }
        } catch (e) {
          reject(new Error(`JSON parse error: ${data}`));
        }
      });
    });

    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

// 팔로업 날짜 데이터
const followupData = [
  { name: '주세환', followup1: '2026-02-04', followup2: '2026-02-23' },
  { name: '손규진', followup1: '2026-04-01', followup2: null },
  { name: '이수경', followup1: '2026-04-01', followup2: null },
  { name: '김지후', followup1: '2026-04-01', followup2: null },
  { name: '박지민', followup1: '2026-04-01', followup2: null },
];

async function queryOutboundDB() {
  const result = await notionRequest('POST', `/v1/databases/${OUTBOUND_DB_ID}/query`, {});
  return result.results;
}

async function updatePage(pageId, followup1, followup2) {
  const properties = {};
  if (followup1) {
    properties['1차 팔로업'] = { date: { start: followup1 } };
  }
  if (followup2) {
    properties['2차 팔로업'] = { date: { start: followup2 } };
  }
  return notionRequest('PATCH', `/v1/pages/${pageId}`, { properties });
}

async function main() {
  console.log('아웃바운드 DB 조회 중...\n');
  const pages = await queryOutboundDB();

  for (const data of followupData) {
    const page = pages.find((p) => {
      const name = p.properties['이름']?.title?.[0]?.plain_text;
      return name === data.name;
    });

    if (!page) {
      console.log(`✗ ${data.name}: 페이지를 찾지 못했습니다.`);
      continue;
    }

    process.stdout.write(`업데이트 중: ${data.name} (1차: ${data.followup1}${data.followup2 ? ', 2차: ' + data.followup2 : ''})... `);
    try {
      await updatePage(page.id, data.followup1, data.followup2);
      console.log('✓');
    } catch (err) {
      console.log(`✗ 실패: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  console.log('\n✅ 완료!');
}

main().catch((err) => {
  console.error('❌ 오류:', err.message);
  process.exit(1);
});
