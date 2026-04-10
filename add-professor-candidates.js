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

// 채용 티타임 노트에서 교수님 추천 항목 조회 (전체 조회 후 클라이언트 필터)
async function queryProfessorCandidates() {
  const result = await notionRequest('POST', `/v1/databases/${TITATIME_DB_ID}/query`, {});
  return result.results.filter((page) => {
    const route = page.properties['유입 경로']?.select?.name || '';
    return route.includes('교수님');
  });
}

// 채용 티타임 노트 상태 → 아웃바운드 퍼널 단계 매핑
function mapFunnelStage(titatimeStatus) {
  if (!titatimeStatus) return '커피챗 완료';
  if (titatimeStatus === '최종탈락') return '최종 합격/탈락 보류';
  if (titatimeStatus === '채용프로세스 진행') return '전형 진행';
  return '커피챗 완료'; // 시작 전, 진행 중, 티타임완료
}

async function createOutboundPage(titatimePage) {
  const props = titatimePage.properties;

  const name = props['이름']?.title?.[0]?.plain_text;
  const status = props['상태']?.select?.name;
  const linkedinUrl = props['URL']?.url;
  const inboundRoute = props['유입 경로']?.select?.name || '';
  const titatimeDate = props['티타임 일정']?.date?.start;

  const funnelStage = mapFunnelStage(status);

  const outboundProps = {
    '이름': {
      title: [{ text: { content: name } }],
    },
    '접촉 채널': {
      select: { name: '교수 추천' },
    },
    '퍼널 단계': {
      select: { name: funnelStage },
    },
    '응답 결과': {
      select: { name: '수락' },
    },
    '메모': {
      rich_text: [{ text: { content: `유입: ${inboundRoute}` } }],
    },
    '티타임 노트': {
      relation: [{ id: titatimePage.id }],
    },
  };

  if (linkedinUrl) {
    outboundProps['LinkedIn URL'] = { url: linkedinUrl };
  }

  // 접촉 날짜를 티타임 일정 기준으로 추정 (정확한 접촉일 불명)
  if (titatimeDate) {
    outboundProps['접촉 날짜'] = { date: { start: titatimeDate } };
  }

  return notionRequest('POST', '/v1/pages', {
    parent: { database_id: OUTBOUND_DB_ID },
    properties: outboundProps,
  });
}

async function main() {
  console.log('📋 채용 티타임 노트에서 교수님 추천 후보 조회 중...\n');

  const candidates = await queryProfessorCandidates();

  if (candidates.length === 0) {
    console.log('교수님 추천 후보를 찾지 못했습니다.');
    console.log('유입 경로 필터를 확인해주세요 (select.contains는 지원되지 않을 수 있음)');
    return;
  }

  console.log(`총 ${candidates.length}명 발견:\n`);
  for (const c of candidates) {
    const name = c.properties['이름']?.title?.[0]?.plain_text;
    const route = c.properties['유입 경로']?.select?.name;
    const status = c.properties['상태']?.select?.name;
    console.log(`  - ${name} (${route}, ${status})`);
  }

  console.log('\n아웃바운드 DB에 추가 중...\n');

  for (const candidate of candidates) {
    const name = candidate.properties['이름']?.title?.[0]?.plain_text;
    const funnelStage = mapFunnelStage(candidate.properties['상태']?.select?.name);
    process.stdout.write(`추가 중: ${name} (${funnelStage})... `);
    try {
      await createOutboundPage(candidate);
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
