require('dotenv').config();
const https = require('https');

const NOTION_TOKEN = process.env.NOTION_TOKEN;
const OUTBOUND_DB_ID = process.env.OUTBOUND_DB_ID;
const TITATIME_DB_ID = '1738134480b980abb345cf448ee52973';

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

const TARGET_NAMES = ['손세호', '정의현'];

async function queryTitatimeDB() {
  const result = await notionRequest('POST', `/v1/databases/${TITATIME_DB_ID}/query`, {});
  return result.results.filter((page) => {
    const name = page.properties['이름']?.title?.[0]?.plain_text || '';
    return TARGET_NAMES.includes(name);
  });
}

function mapFunnelStage(status) {
  if (!status) return '커피챗 완료';
  if (status === '최종탈락') return '탈락';
  if (status === '채용프로세스 진행') return '전형 진행';
  return '커피챗 완료'; // 시작 전, 진행 중, 티타임완료 등
}

async function createOutboundPage(titatimePage) {
  const props = titatimePage.properties;

  const name = props['이름']?.title?.[0]?.plain_text;
  const status = props['상태']?.status?.name;
  const linkedinUrl = props['URL']?.url;
  const inboundRoute = props['유입 경로']?.select?.name || '';
  const titatimeDate = props['티타임 일정']?.date?.start;

  const funnelStage = mapFunnelStage(status);

  console.log(`  이름: ${name}, 상태: ${status}, 유입: ${inboundRoute}, 티타임: ${titatimeDate}`);

  const outboundProps = {
    '이름': {
      title: [{ text: { content: name } }],
    },
    '퍼널 단계': {
      select: { name: funnelStage },
    },
    '응답 결과': {
      select: { name: '수락' },
    },
    '티타임 노트': {
      relation: [{ id: titatimePage.id }],
    },
  };

  if (inboundRoute) {
    outboundProps['메모'] = {
      rich_text: [{ text: { content: `유입: ${inboundRoute}` } }],
    };
  }

  if (linkedinUrl) {
    outboundProps['LinkedIn URL'] = { url: linkedinUrl };
  }

  if (titatimeDate) {
    outboundProps['접촉 날짜'] = { date: { start: titatimeDate } };
  }

  // 유입 경로에 따라 접촉 채널 설정
  if (inboundRoute.includes('교수님')) {
    outboundProps['접촉 채널'] = { select: { name: '교수 추천' } };
  } else if (inboundRoute.includes('내부') || inboundRoute.includes('추천')) {
    outboundProps['접촉 채널'] = { select: { name: '내부 추천' } };
  } else if (inboundRoute.includes('LinkedIn') || inboundRoute.includes('링크드인')) {
    outboundProps['접촉 채널'] = { select: { name: 'LinkedIn' } };
  }

  return notionRequest('POST', '/v1/pages', {
    parent: { database_id: OUTBOUND_DB_ID },
    properties: outboundProps,
  });
}

async function main() {
  console.log('채용 티타임 노트에서 손세호, 정의현 조회 중...\n');

  const candidates = await queryTitatimeDB();

  if (candidates.length === 0) {
    console.log('해당 이름을 찾지 못했습니다.');
    return;
  }

  console.log(`${candidates.length}명 발견:\n`);

  for (const c of candidates) {
    const name = c.properties['이름']?.title?.[0]?.plain_text;
    process.stdout.write(`추가 중: ${name}... `);
    try {
      await createOutboundPage(c);
      console.log('✓');
    } catch (err) {
      console.log(`✗ 실패: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  // 못 찾은 이름 알림
  const foundNames = candidates.map((c) => c.properties['이름']?.title?.[0]?.plain_text);
  for (const name of TARGET_NAMES) {
    if (!foundNames.includes(name)) {
      console.log(`⚠️  ${name}: 채용 티타임 노트에서 찾지 못했습니다.`);
    }
  }

  console.log('\n✅ 완료!');
}

main().catch((err) => {
  console.error('❌ 오류:', err.message);
  process.exit(1);
});
