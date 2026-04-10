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
      res.on('end', () => { resolve(JSON.parse(data)); });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

// 이번 주 범위: 월~일 (목요일 리포트 기준 직전 주 월~일)
function getWeekRange(offsetWeeks = 0) {
  const today = new Date('2026-02-25');
  const dayOfWeek = today.getDay(); // 0=일, 1=월 ...
  const monday = new Date(today);
  monday.setDate(today.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1) + offsetWeeks * 7);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return {
    start: monday.toISOString().slice(0, 10),
    end: sunday.toISOString().slice(0, 10),
    label: `Week ${getWeekNumber(monday)}`,
  };
}

function getWeekNumber(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}

async function main() {
  const result = await notionRequest('POST', `/v1/databases/${OUTBOUND_DB_ID}/query`, { page_size: 100 });
  const pages = result.results;

  console.log(`총 ${pages.length}명 조회\n`);

  const thisWeek = getWeekRange(0);
  const lastWeek = getWeekRange(-1);

  console.log(`이번 주: ${thisWeek.start} ~ ${thisWeek.end} (${thisWeek.label})`);
  console.log(`지난 주: ${lastWeek.start} ~ ${lastWeek.end} (${lastWeek.label})\n`);

  // 데이터 파싱
  const records = pages.map((p) => {
    const props = p.properties;
    return {
      name: props['이름']?.title?.[0]?.plain_text || '',
      funnelStage: props['퍼널 단계']?.select?.name || '',
      channel: props['접촉 채널']?.select?.name || '',
      contactDate: props['접촉 날짜']?.date?.start || null,
      responseResult: props['응답 결과']?.select?.name || null,
    };
  });

  // 주간 필터
  function inWeek(date, week) {
    return date && date >= week.start && date <= week.end;
  }

  const thisWeekContacts = records.filter((r) => inWeek(r.contactDate, thisWeek));
  const lastWeekContacts = records.filter((r) => inWeek(r.contactDate, lastWeek));
  const allContacted = records.filter((r) => r.contactDate);

  function calcStats(list) {
    const total = list.length;
    const responded = list.filter((r) => r.responseResult && r.responseResult !== '무응답').length;
    const noResponse = list.filter((r) => r.responseResult === '무응답' || !r.responseResult).length;
    const accepted = list.filter((r) => r.responseResult === '수락').length;
    const rejected = list.filter((r) => r.responseResult === '거절').length;

    return {
      total,
      responded,
      noResponse,
      accepted,
      rejected,
      responseRate: total > 0 ? `${Math.round(responded / total * 100)}%` : '-',
      noResponseRate: total > 0 ? `${Math.round(noResponse / total * 100)}%` : '-',
      acceptRate: responded > 0 ? `${Math.round(accepted / responded * 100)}%` : '-',
      rejectRate: responded > 0 ? `${Math.round(rejected / responded * 100)}%` : '-',
    };
  }

  const thisStats = calcStats(thisWeekContacts);
  const lastStats = calcStats(lastWeekContacts);
  const cumStats = calcStats(allContacted);

  console.log('=== 커피챗 발송 현황 ===');
  console.log(`            이번주(${thisWeek.label})  지난주(${lastWeek.label})  누적`);
  console.log(`발송 건수:  ${String(thisStats.total).padStart(6)}  ${String(lastStats.total).padStart(6)}  ${cumStats.total}`);
  console.log(`응답률:     ${String(thisStats.responseRate).padStart(6)}  ${String(lastStats.responseRate).padStart(6)}  ${cumStats.responseRate}`);
  console.log(`미응답률:   ${String(thisStats.noResponseRate).padStart(6)}  ${String(lastStats.noResponseRate).padStart(6)}  ${cumStats.noResponseRate}`);
  console.log(`  응답 중 수락률: ${String(thisStats.acceptRate).padStart(6)}  ${String(lastStats.acceptRate).padStart(6)}  ${cumStats.acceptRate}`);
  console.log(`  응답 중 거절률: ${String(thisStats.rejectRate).padStart(6)}  ${String(lastStats.rejectRate).padStart(6)}  ${cumStats.rejectRate}`);
  console.log(`수락 건수:  ${String(thisStats.accepted).padStart(6)}  ${String(lastStats.accepted).padStart(6)}  ${cumStats.accepted}`);
  console.log(`거절 건수:  ${String(thisStats.rejected).padStart(6)}  ${String(lastStats.rejected).padStart(6)}  ${cumStats.rejected}`);

  console.log('\n=== 퍼널 단계별 현황 (누적) ===');
  const funnelCounts = {};
  records.forEach((r) => {
    const stage = r.funnelStage || '(없음)';
    funnelCounts[stage] = (funnelCounts[stage] || 0) + 1;
  });
  const funnelOrder = ['미접촉', '접촉', '응답', '커피챗 완료', '전형 진행', '최종 합격', '탈락', '보류'];
  funnelOrder.forEach((stage) => {
    if (funnelCounts[stage]) console.log(`  ${stage}: ${funnelCounts[stage]}명`);
  });
  Object.entries(funnelCounts).forEach(([stage, count]) => {
    if (!funnelOrder.includes(stage)) console.log(`  ${stage}: ${count}명`);
  });

  console.log('\n=== 채널별 현황 (누적) ===');
  const channelCounts = {};
  records.forEach((r) => {
    const ch = r.channel || '(없음)';
    channelCounts[ch] = (channelCounts[ch] || 0) + 1;
  });
  Object.entries(channelCounts).forEach(([ch, count]) => {
    console.log(`  ${ch}: ${count}명`);
  });

  // JSON으로도 저장 (노션 페이지 생성용)
  const reportData = {
    weekLabel: thisWeek.label,
    reportDate: '2026-02-27',
    thisWeek: { ...thisStats, range: `${thisWeek.start} ~ ${thisWeek.end}`, label: thisWeek.label },
    lastWeek: { ...lastStats, range: `${lastWeek.start} ~ ${lastWeek.end}`, label: lastWeek.label },
    cumulative: cumStats,
    funnelCounts,
    channelCounts,
    total: records.length,
  };

  const fs = require('fs');
  fs.writeFileSync('/tmp/recruiting-report-data.json', JSON.stringify(reportData, null, 2));
  console.log('\n데이터 저장: /tmp/recruiting-report-data.json');
}

main().catch(console.error);
