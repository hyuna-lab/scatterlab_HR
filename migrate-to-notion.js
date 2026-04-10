require('dotenv').config();
const https = require('https');

const NOTION_TOKEN = process.env.NOTION_TOKEN;
const OUTBOUND_DB_ID = process.env.OUTBOUND_DB_ID;

// 채용 티타임 노트에 이미 기록 있는 사람 (커피챗 완료로 간주)
const COFFEE_CHAT_DONE = ['주세환', '김윤기', '손규진'];

// 구글 시트에서 읽은 데이터 (순번, 이름, 링크드인URL, 코멘트, DM발송자, 1차발송일, 답변일, 답변내용, 커피챗예정)
const candidates = [
  {
    name: '송원호',
    linkedinUrl: null, // 하이퍼링크 텍스트만 있고 URL 없음
    memo: 'ML Research Engineer, 현 업스테이지, 캐글 마스터, 모델링 실력이 아주 좋고 나이스한 분. 비즈니스 감각 같은건 부족하실 수 있음',
    contactDate: '2026-01-16',
    responseDate: null,
    responseContent: null,
  },
  {
    name: '주세환',
    linkedinUrl: 'https://www.linkedin.com/in/sehwanjoo/',
    memo: 'ML Research Engineer, 현 업스테이지, 캐글 마스터, 모델링 실력이 아주 좋고 나이스한 분. 사는 곳이 지방이었던 걸로 기억.. 그래서 땡겨오기 애매할 수도. 답변: 티타임 하기로 함. 연락처: 010-2514-9438',
    contactDate: '2026-01-21',
    responseDate: '2026-01-22',
    responseContent: '수락',
  },
  {
    name: '이수경',
    linkedinUrl: 'https://www.linkedin.com/in/%EC%88%98%EA%B2%BD-%EC%9D%B4-a9b628264/',
    memo: 'ML Research Engineer, 현 업스테이지, 자기 업무에 책임감이 강하고 빠릿빠릿하게 일하심. 열정 있음. 나이가 좀 어린편 (2000~2001?), 주니어라 주도적으로 일하는 느낌은 좀 부족할 수도. 최근에 이직 고민도 좀 하셨던걸로 기억. 답변: 아직 이직 생각이 없고 현재 프로젝트 때문에 일정이 안나와서 커피챗은 어려울 것 같음. 재접촉: 4월중',
    contactDate: '2026-01-20',
    responseDate: '2026-01-20',
    responseContent: '거절',
  },
  {
    name: '이광한',
    linkedinUrl: 'https://www.linkedin.com/in/%EA%B4%91%ED%95%9C-%EC%9D%B4-a7849b239/',
    memo: 'ML Research Engineer, 현 토스, 캐글 마스터, 같이 일은 안해봤는데 잘하신다는 얘기는 많이 들음',
    contactDate: '2026-01-20',
    responseDate: null,
    responseContent: null,
  },
  {
    name: '김지후',
    linkedinUrl: 'https://www.linkedin.com/in/jihoo-kim/',
    memo: 'ML Research Engineer, 현 토스, 스타트업에 관심 많고 회사의 비전이나 기업 문화 등에 관심 많음. 링크드인에 글 자주 올려서 업계에선 꽤 유명인사. 답변: 아직 이직 생각이 없고 현재 프로젝트 때문에 일정이 안나와서 커피챗은 어려울 것 같음. 재접촉: 4월중',
    contactDate: '2026-01-20',
    responseDate: '2026-01-20',
    responseContent: '거절',
  },
  {
    name: '김윤기',
    linkedinUrl: 'https://www.linkedin.com/in/yungi-kim/',
    memo: 'ML Research Engineer, 현 라이너, 같이 길게 일한건 아니지만 잘하셨고 주변에서 좋은 이야기 많이 들음. 스타트업에도 관심 많고 나이도 어려서 성장하고 싶은 욕구가 많으셨던 걸로 기억함. 커피챗 예정: 3월',
    contactDate: '2026-01-16',
    responseDate: '2026-01-18',
    responseContent: '수락',
  },
  {
    name: '박지민',
    linkedinUrl: 'https://www.linkedin.com/in/zimin-park-4b63b8122/',
    memo: 'ML Research Engineer 겸 PO, 현재 타 스타트업 재직중, 스타트업/비즈니스에 AI 접목시키는 일에 관심 많고 잘했어서 나갈때 다들 아쉬워 하셨음. 답변: 지금 하고 있는 일에 집중하고 싶으심. 재접촉: 4월중',
    contactDate: '2026-01-20',
    responseDate: '2026-01-20',
    responseContent: '거절',
  },
  {
    name: '윤주성',
    linkedinUrl: 'https://www.linkedin.com/in/joosung-yoon/?originalSubdomain=kr',
    memo: '엔비디아 딥러닝 솔루션 아키텍트, 원래 SKT, 네이버 등에서 모델 개발하다가 엔비디아로 넘어가셨는데, Customer Facing/영업 업무에 좀 지쳐있고, 연구하고 싶어하신다는 얘기를 들음.',
    contactDate: '2026-01-21',
    responseDate: null,
    responseContent: null,
  },
  {
    name: '손규진',
    linkedinUrl: 'https://www.linkedin.com/in/guijin-son-4909331bb/',
    memo: 'OnelineAI ML Researcher, 해례 벤치 만드신 분. 실행력 좋음. 평가쪽에 관심 많아서 리더보드 시스템이나 내부 평가 시스템 보여드리면 꽤 좋아할 듯. 이메일: spthsrbwls123@yonsei.ac.kr',
    contactDate: '2026-01-16',
    responseDate: '2026-01-18',
    responseContent: '수락',
  },
  {
    name: '이한울',
    linkedinUrl: 'https://www.linkedin.com/in/hanwoolalbert/',
    memo: 'AIM Intelligence ML Researcher, 업계에서 활동 많으신 분. 원래 금융쪽에 계셨다가 최근에 스타트업 이직. 스타트업에 관심 많아서 핏은 꽤 잘 맞을 수도. [별로인 것 같음 - DM 미발송]',
    contactDate: null,
    responseDate: null,
    responseContent: null,
  },
  {
    name: '김대한',
    linkedinUrl: 'https://www.linkedin.com/in/realdaehankim/',
    memo: 'EverAI AI Engineer, 예전에 스캐터랩 지원했었던 분. EverAI라는 Zeta와 유사한 서비스 만드는 글로벌 스타트업에 있어서 결이 잘 맞을 수도. 링크드인 보니 외국에 나가있는 것 같기도 함. 답변: 현재 만족함. 그래도 티타임 해보자고 함.',
    contactDate: '2026-01-21',
    responseDate: '2026-01-22',
    responseContent: '수락',
  },
];

function getFunnelStage(candidate) {
  if (COFFEE_CHAT_DONE.includes(candidate.name)) return '커피챗 완료';
  if (!candidate.contactDate) return '미접촉';
  if (candidate.responseContent) return '응답';
  return '접촉';
}

function getResponseResult(candidate) {
  if (!candidate.contactDate) return null; // 미접촉 - 응답 결과 없음
  if (!candidate.responseContent) return '무응답';
  if (candidate.responseContent === '수락') return '수락';
  if (candidate.responseContent === '거절') return '거절';
  return null;
}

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

async function createPage(candidate) {
  const funnelStage = getFunnelStage(candidate);
  const responseResult = getResponseResult(candidate);

  const properties = {
    '이름': {
      title: [{ text: { content: candidate.name } }],
    },
    '접촉 채널': {
      select: { name: 'LinkedIn' },
    },
    '퍼널 단계': {
      select: { name: funnelStage },
    },
  };

  if (candidate.linkedinUrl) {
    properties['LinkedIn URL'] = { url: candidate.linkedinUrl };
  }

  if (candidate.contactDate) {
    properties['접촉 날짜'] = { date: { start: candidate.contactDate } };
  }

  if (responseResult) {
    properties['응답 결과'] = { select: { name: responseResult } };
  }

  if (candidate.memo) {
    properties['메모'] = {
      rich_text: [{ text: { content: candidate.memo.slice(0, 2000) } }],
    };
  }

  return notionRequest('POST', '/v1/pages', {
    parent: { database_id: OUTBOUND_DB_ID },
    properties,
  });
}

async function main() {
  console.log('🚀 Notion 마이그레이션 시작...\n');

  for (const candidate of candidates) {
    const funnel = getFunnelStage(candidate);
    const response = getResponseResult(candidate);
    process.stdout.write(`추가 중: ${candidate.name} (${funnel}${response ? ' / ' + response : ''})... `);

    try {
      await createPage(candidate);
      console.log('✓');
    } catch (err) {
      console.log(`✗ 실패: ${err.message}`);
    }

    // Notion API rate limit 방지
    await new Promise((r) => setTimeout(r, 350));
  }

  console.log('\n✅ 마이그레이션 완료!');
  console.log(`총 ${candidates.length}명 처리됨`);
  console.log(`\n노션 DB 확인: https://www.notion.so/mlpingpong/3128134480b9808c9c92ee314bf3827a`);
}

main().catch((err) => {
  console.error('❌ 오류:', err.message);
  process.exit(1);
});
