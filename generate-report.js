#!/usr/bin/env node
/**
 * generate-report.js — 아웃바운드 리크루팅 위클리 리포트 자동 생성
 *
 * 사용법:
 *   node generate-report.js --excel ./data/weekly.xlsx
 *   node generate-report.js --excel ./data/weekly.xlsx --week 10 --date 2026-03-06 --dry-run
 *   node generate-report.js --excel ./data/weekly.xlsx --note "YAI 회사 방문" --note "손세호 PO 인턴 전형 희망"
 *
 * 옵션:
 *   --excel   이번 주 그리팅 데이터가 담긴 엑셀 파일 경로 (필수)
 *   --week    주차 번호 (기본: 현재 날짜 기준 ISO 주차)
 *   --date    리포트 날짜 (기본: 이번 주 목요일, YYYY-MM-DD)
 *   --note    이번 주 특이사항 (여러 개 반복 가능)
 *   --dry-run Notion 페이지 생성 없이 콘솔로만 출력
 *
 * 엑셀 형식 (data/weekly_template.xlsx 참고):
 *   시트 "유입":  A열=직무, B~G열=채널별 이번주신규 수 (헤더 포함)
 *   시트 "전형":  A열=직무, B~G열=서류단계/리쿠르터콜/티타임/과제테스트/면접이상/합계
 */

require('dotenv').config();
const https   = require('https');
const fs      = require('fs');
const path    = require('path');
const XLSX    = require('xlsx');

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const NOTION_TOKEN      = process.env.NOTION_TOKEN;
const OUTBOUND_DB_ID    = process.env.OUTBOUND_DB_ID    || '3128134480b9808c9c92ee314bf3827a';
const TTATIME_DB_ID     = process.env.TTATIME_DB_ID     || '2fd8134480b980c6a081eb7f1a3bc41b';
const REPORT_PARENT_ID  = process.env.REPORT_PARENT_ID  || '3128134480b98141ad32d301197d7568';
const OUTBOUND_DB_VIEW  = '3128134480b980fc889c000c2fc2d515';
const TTATIME_PAGE_ID   = '2fd8134480b98098af38fce84b73508d';
const TARGET_LIST_ID    = '2fd8134480b980eca6cad446c84c18e0';
const TARGET_LIST_VIEW  = '2fd8134480b9810c8c3f000c10aaac01';
const CUMULATIVE_FILE   = path.join(__dirname, 'data', 'cumulative.json');

const POSITIONS = ['ML Researcher', 'Backend Engineer', 'Product Owner', 'SRE'];
const CHANNELS  = ['LinkedIn', '구글/검색', '원티드', '스캐터랩 홈페이지', '리멤버', '알수없음/기타'];
const DM_CHANNELS = ['LinkedIn', '리멤버'];

// ─── CLI 파싱 ─────────────────────────────────────────────────────────────────
function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { dryRun: false, notes: [] };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--excel')   opts.excel   = args[++i];
    if (args[i] === '--week')    opts.week    = parseInt(args[++i]);
    if (args[i] === '--date')    opts.date    = args[++i];
    if (args[i] === '--note')    opts.notes.push(args[++i]);
    if (args[i] === '--dry-run') opts.dryRun  = true;
  }
  return opts;
}

// ─── 날짜 유틸 ────────────────────────────────────────────────────────────────
function getISOWeekNumber(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}

function getWeekBounds(offsetWeeks = 0) {
  const today = new Date();
  const day   = today.getDay();
  const mon   = new Date(today);
  mon.setDate(today.getDate() - (day === 0 ? 6 : day - 1) + offsetWeeks * 7);
  mon.setHours(0, 0, 0, 0);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  sun.setHours(23, 59, 59, 999);
  return { start: mon.toISOString().slice(0, 10), end: sun.toISOString().slice(0, 10) };
}

function getThursday(offsetWeeks = 0) {
  const today = new Date();
  const day   = today.getDay();
  const thu   = new Date(today);
  thu.setDate(today.getDate() + (4 - day) + offsetWeeks * 7);
  return thu.toISOString().slice(0, 10);
}

// "2026-03-04" → "3/4(수)" 형식 (타임존 문제 없이)
function formatDateLabel(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const d = new Date(year, month - 1, day);
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  return `${month}/${day}(${days[d.getDay()]})`;
}

function pct(num, denom) {
  if (!denom) return '-';
  return Math.round(num / denom * 100) + '%';
}

// 포지션 약어 변환
const POSITION_ABBREV = {
  'ML Researcher':    'MLR',
  'Backend Engineer': 'BE',
  'Product Owner':    'PO',
  'SRE':              'SRE',
  'Global Marketer':  'GM',
  'ML Engineer':      'MLE',
};

// "이름(포지션/회사)" 형식
function formatName(r) {
  const pos     = POSITION_ABBREV[r.position] || r.position || '';
  const company = r.company || '';
  const parts   = [pos, company].filter(Boolean);
  return parts.length ? `${r.name}(${parts.join('/')})` : r.name;
}

// ─── NOTION API ───────────────────────────────────────────────────────────────
function notionRequest(method, apiPath, body) {
  return new Promise((resolve, reject) => {
    const bodyStr = body ? JSON.stringify(body) : '';
    const req = https.request({
      hostname: 'api.notion.com',
      path:     apiPath,
      method,
      headers: {
        'Authorization':  `Bearer ${NOTION_TOKEN}`,
        'Content-Type':   'application/json',
        'Notion-Version': '2022-06-28',
        'Content-Length': Buffer.byteLength(bodyStr),
      },
    }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        const parsed = JSON.parse(data);
        if (parsed.object === 'error') reject(new Error(`Notion API: ${parsed.message}`));
        else resolve(parsed);
      });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function queryDB(dbId, filter, sorts) {
  const results = [];
  let cursor;
  do {
    const body = { page_size: 100 };
    if (filter)  body.filter = filter;
    if (sorts)   body.sorts  = sorts;
    if (cursor)  body.start_cursor = cursor;
    const res = await notionRequest('POST', `/v1/databases/${dbId}/query`, body);
    results.push(...res.results);
    cursor = res.has_more ? res.next_cursor : null;
  } while (cursor);
  return results;
}

// ─── 엑셀 파싱 ────────────────────────────────────────────────────────────────
function loadExcel(filePath) {
  const wb = XLSX.readFile(filePath);

  const inflow = {};
  const inflowSheet = wb.Sheets['유입'];
  if (!inflowSheet) throw new Error('엑셀에 "유입" 시트가 없습니다.');
  const inflowData = XLSX.utils.sheet_to_json(inflowSheet, { header: 1 });
  const headers = inflowData[0].slice(1);
  for (let i = 1; i < inflowData.length; i++) {
    const row  = inflowData[i];
    const pos  = row[0];
    if (!pos) continue;
    inflow[pos] = {};
    headers.forEach((ch, idx) => {
      inflow[pos][ch] = Number(row[idx + 1]) || 0;
    });
  }

  const pipeline = {};
  const pipeSheet = wb.Sheets['전형'];
  if (pipeSheet) {
    const pipeData = XLSX.utils.sheet_to_json(pipeSheet, { header: 1 });
    const pHeaders = pipeData[0].slice(1);
    for (let i = 1; i < pipeData.length; i++) {
      const row = pipeData[i];
      const pos = row[0];
      if (!pos) continue;
      pipeline[pos] = {};
      pHeaders.forEach((col, idx) => {
        pipeline[pos][col] = Number(row[idx + 1]) || 0;
      });
    }
  }

  return { inflow, pipeline };
}

// ─── 누적 데이터 ─────────────────────────────────────────────────────────────
function loadCumulative() {
  if (!fs.existsSync(CUMULATIVE_FILE)) {
    const init = { organic: {}, pipeline: {} };
    POSITIONS.forEach(p => {
      init.organic[p] = {};
      CHANNELS.forEach(c => { init.organic[p][c] = 0; });
      init.pipeline[p] = { 서류단계: 0, 리쿠르터콜: 0, 티타임: 0, 과제테스트: 0, 면접이상: 0 };
    });
    return init;
  }
  return JSON.parse(fs.readFileSync(CUMULATIVE_FILE, 'utf-8'));
}

function saveCumulative(data, weekNum, dateStr) {
  const saved = { ...data, _lastUpdated: dateStr, _lastWeek: weekNum };
  fs.mkdirSync(path.dirname(CUMULATIVE_FILE), { recursive: true });
  fs.writeFileSync(CUMULATIVE_FILE, JSON.stringify(saved, null, 2));
}

// ─── 아웃바운드 DB 파싱 ───────────────────────────────────────────────────────
function parseOutboundPages(pages) {
  return pages.map(p => {
    const pr = p.properties;
    return {
      id:             p.id,
      name:           pr['이름']?.title?.[0]?.plain_text || '',
      company:        pr['현재 회사']?.rich_text?.[0]?.plain_text || '',
      funnelStage:    pr['퍼널 단계']?.select?.name || '',
      channel:        pr['접촉 채널']?.select?.name || '',
      contactDate:    pr['커피챗 전송 날짜']?.date?.start || null,
      responseResult: pr['응답 결과']?.select?.name || null,
      position:       pr['직군/포지션']?.select?.name || '',
      memo:           pr['메모']?.rich_text?.[0]?.plain_text || '',
      followUp1:      pr['1차 팔로업']?.date?.start || null,
      followUp2:      pr['2차 팔로업']?.date?.start || null,
    };
  });
}

function calcDMStats(list) {
  const total    = list.length;
  const accepted = list.filter(r => r.responseResult === '수락').length;
  const rejected = list.filter(r => r.responseResult === '거절').length;
  const noResp   = total - accepted - rejected;
  const responded = accepted + rejected;
  return {
    total, accepted, rejected, noResp, responded,
    responseRate:   pct(responded, total),
    noResponseRate: pct(noResp, total),
    acceptRate:     pct(accepted, responded),
    rejectRate:     pct(rejected, responded),
  };
}

// ─── 티타임 DB 파싱 ───────────────────────────────────────────────────────────
function parseTtatimePages(pages) {
  return pages.map(p => ({
    name:   p.properties['이름']?.title?.[0]?.plain_text || '',
    date:   p.properties['날짜']?.date?.start || '',
    status: p.properties['상태']?.status?.name || '',
  })).filter(r => r.name);
}

// ─── 퍼널 단계 결정 ───────────────────────────────────────────────────────────
// 퍼널 단계 + 응답 결과를 조합해서 리포트 표시용 단계 반환
function getDisplayStage(r) {
  const s = r.funnelStage;
  // 커피챗 이후 단계는 퍼널 단계 우선
  if (s === '커피챗 완료')                return '커피챗 완료';
  if (s === '전형 진행')                  return '전형 진행';
  if (s === '탈락' || s === '탈락/보류')  return '탈락';
  if (s === '보류')                        return '탈락';
  if (s === '최종 합격')                  return '최종 합격';
  if (s === '최종 합격/탈락 보류')        return '탈락';
  if (s === '미접촉')                     return '미접촉';
  // DM 발송 이후: 응답 결과로 판단
  if (r.responseResult === '수락')        return '응답 (수락) — 커피챗 예정';
  if (r.responseResult === '거절')        return '응답 (거절)';
  if (s === '커피챗 예정')               return '응답 (수락) — 커피챗 예정';
  if (s === '응답')                       return '응답 (수락) — 커피챗 예정';
  // 발송 완료 무응답
  return '커피챗 요청 발송 완료 (무응답)';
}

// ─── 퍼널/채널 집계 ──────────────────────────────────────────────────────────
function buildFunnelData(records) {
  const grouped = {};
  records.forEach(r => {
    const stage = getDisplayStage(r);
    if (!grouped[stage]) grouped[stage] = [];
    grouped[stage].push(r);
  });

  return Object.entries(grouped).map(([stage, recs]) => ({
    stage,
    count: recs.length,
    records: recs,
    names: recs.slice(0, 15).map(formatName).join(', ')
          + (recs.length > 15 ? ` 외 ${recs.length - 15}명` : ''),
  }));
}

function buildChannelData(records) {
  const channelNote = {
    'LinkedIn':  '직접 DM 발송',
    '리멤버':    '리멤버 DM 발송',
    '교수 추천': '',
    '내부 추천': '',
    '기타':      '',
  };
  const grouped = {};
  records.forEach(r => {
    const ch = r.channel || '기타';
    if (!grouped[ch]) grouped[ch] = { count: 0, names: [] };
    grouped[ch].count++;
    grouped[ch].names.push(r.name);
  });
  return Object.entries(grouped).map(([channel, d]) => ({
    channel,
    count: d.count,
    note: channelNote[channel] ?? '',
  }));
}

// ─── Notion 블록 빌더 ────────────────────────────────────────────────────────
const rich = (text, bold = false) => ([{ type: 'text', text: { content: String(text) }, annotations: { bold } }]);
const richGray = (text) => ([{ type: 'text', text: { content: String(text) }, annotations: { color: 'gray' } }]);

function heading2(text) {
  return { object: 'block', type: 'heading_2', heading_2: { rich_text: rich(text) } };
}
function heading3(text) {
  return { object: 'block', type: 'heading_3', heading_3: { rich_text: rich(text) } };
}
function paragraph(text) {
  return { object: 'block', type: 'paragraph', paragraph: { rich_text: rich(text) } };
}
function callout(text, emoji = '💡') {
  return {
    object: 'block', type: 'callout',
    callout: { rich_text: rich(text), icon: { type: 'emoji', emoji } },
  };
}
function quote(text) {
  return { object: 'block', type: 'quote', quote: { rich_text: rich(text) } };
}
function divider() {
  return { object: 'block', type: 'divider', divider: {} };
}
function todo(text) {
  return { object: 'block', type: 'to_do', to_do: { rich_text: rich(text), checked: false } };
}
function bulletItem(text) {
  return { object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: rich(text) } };
}

function tableBlock(rows, hasColHeader = false) {
  return {
    object: 'block',
    type: 'table',
    table: {
      table_width: rows[0].length,
      has_column_header: true,
      has_row_header: hasColHeader,
      children: rows.map((row, ri) => ({
        object: 'block',
        type: 'table_row',
        table_row: {
          cells: row.map((cell, ci) => {
            const bold = ri === 0 || (hasColHeader && ci === 0);
            if (cell === '__GRAY__') return richGray('—');
            return rich(cell === null || cell === undefined ? '' : String(cell), bold);
          }),
        },
      })),
    },
  };
}

// ─── 보고서 블록 생성 ────────────────────────────────────────────────────────
function buildBlocks(data) {
  const {
    weekNum, weekLabel, prevWeekLabel,
    thisWeekDMs, prevWeekDMs, allDMs,
    funnelThisWeek, funnelCum, channelCum,
    organic, cumOrganic, pipeline,
    titatimeThisWeek, titatimeNextWeek,
    notes,
  } = data;

  const inWeek = (date, w) => date && date >= w.start && date <= w.end;

  // 채널별 통계
  const thisLI  = thisWeekDMs.filter(r => r.channel === 'LinkedIn');
  const prevLI  = prevWeekDMs.filter(r => r.channel === 'LinkedIn');
  const cumLI   = allDMs.filter(r => r.channel === 'LinkedIn');
  const thisLIStats  = calcDMStats(thisLI);
  const prevLIStats  = calcDMStats(prevLI);
  const cumLIStats   = calcDMStats(cumLI);

  const thisRM  = thisWeekDMs.filter(r => r.channel === '리멤버');
  const prevRM  = prevWeekDMs.filter(r => r.channel === '리멤버');
  const cumRM   = allDMs.filter(r => r.channel === '리멤버');
  const thisRMStats  = calcDMStats(thisRM);
  const prevRMStats  = calcDMStats(prevRM);
  const cumRMStats   = calcDMStats(cumRM);

  const thisStats = calcDMStats(thisWeekDMs);

  const blocks = [];

  // ── 이번 주 요약 callout ──────────────────────────────────────────────────
  const summaryParts = [];
  if (thisRMStats.total > 0) {
    summaryParts.push(`리멤버 ${thisRMStats.total}건 중 ${thisRMStats.responded}건 응답(${thisRMStats.responseRate})`);
  }
  if (thisLIStats.total > 0) {
    summaryParts.push(`LinkedIn ${thisLIStats.total}건 중 ${thisLIStats.accepted}건 수락(${thisLIStats.acceptRate})`);
  }
  const acceptedEntry = funnelThisWeek.find(f => f.stage === '응답 (수락) — 커피챗 예정');
  const acceptedNames = acceptedEntry ? acceptedEntry.records.map(formatName).join('·') : '';
  let summaryText = summaryParts.join(', ');
  if (acceptedEntry && acceptedEntry.count > 0) {
    summaryText += `. 이번 주 수락 총 ${thisStats.accepted}건 → 커피챗 확정 대상 ${acceptedEntry.count}명`;
    if (acceptedNames) summaryText += ` (${acceptedNames})`;
  }
  if (summaryText) blocks.push(callout(`🎯 이번 주 요약: ${summaryText}`, '🎯'));

  // ── 아웃바운드 발송 현황 ──────────────────────────────────────────────────
  blocks.push(heading2('📊 아웃바운드 발송 현황'));

  // LinkedIn 테이블
  blocks.push(heading3('LinkedIn DM 발송 & 응답'));
  if (thisLIStats.total > 0 || cumLIStats.total > 0) {
    const liDesc = thisLI.filter(r => r.responseResult === '수락').map(r => r.name).join('·');
    if (liDesc) blocks.push(paragraph(`이번 주 ${thisLIStats.total}건 신규 발송 (${liDesc} 수락)`));
    else blocks.push(paragraph(`이번 주 ${thisLIStats.total}건 신규 발송`));
    blocks.push(tableBlock([
      ['', weekLabel, prevWeekLabel, '누적'],
      ['발송 건수',        thisLIStats.total,         prevLIStats.total || 0,         cumLIStats.total],
      ['수락 건수',        thisLIStats.accepted,      prevLIStats.accepted || 0,      cumLIStats.accepted],
      ['거절 건수',        thisLIStats.rejected,      prevLIStats.rejected || 0,      cumLIStats.rejected],
      ['무응답 건수',      thisLIStats.noResp,        prevLIStats.noResp || 0,        cumLIStats.noResp],
      ['응답률',           thisLIStats.responseRate,  prevLIStats.responseRate || '-', cumLIStats.responseRate],
      ['수락률 (응답 중)', thisLIStats.acceptRate,    prevLIStats.acceptRate || '-',  cumLIStats.acceptRate],
      ['거절률 (응답 중)', thisLIStats.rejectRate,    prevLIStats.rejectRate || '-',  cumLIStats.rejectRate],
      ['미응답률',         thisLIStats.noResponseRate, prevLIStats.noResponseRate || '-', cumLIStats.noResponseRate],
    ], true));
  } else {
    blocks.push(paragraph('LinkedIn 발송 이력 없음'));
  }

  // 리멤버 테이블
  blocks.push(heading3('리멤버 DM 발송 & 응답'));
  if (thisRMStats.total > 0 || cumRMStats.total > 0) {
    blocks.push(paragraph(`이번 주 ${thisRMStats.total}건 신규 발송`));
    blocks.push(tableBlock([
      ['', weekLabel, prevWeekLabel, '누적'],
      ['발송 건수',        thisRMStats.total,         prevRMStats.total || 0,         cumRMStats.total],
      ['수락 건수',        thisRMStats.accepted,      prevRMStats.accepted || 0,      cumRMStats.accepted],
      ['거절 건수',        thisRMStats.rejected,      prevRMStats.rejected || 0,      cumRMStats.rejected],
      ['무응답 건수',      thisRMStats.noResp,        prevRMStats.noResp || 0,        cumRMStats.noResp],
      ['응답률',           thisRMStats.responseRate,  prevRMStats.responseRate || '-', cumRMStats.responseRate],
      ['수락률 (응답 중)', thisRMStats.acceptRate,    prevRMStats.acceptRate || '-',  cumRMStats.acceptRate],
      ['거절률 (응답 중)', thisRMStats.rejectRate,    prevRMStats.rejectRate || '-',  cumRMStats.rejectRate],
      ['미응답률',         thisRMStats.noResponseRate, prevRMStats.noResponseRate || '-', cumRMStats.noResponseRate],
    ], true));
  } else {
    blocks.push(paragraph('리멤버 발송 이력 없음'));
  }

  // ── 퍼널 단계 이번주 ──────────────────────────────────────────────────────
  blocks.push(heading3('퍼널 단계별 현황 (이번 주)'));
  const funnelOrder = [
    '미접촉',
    '커피챗 요청 발송 완료 (무응답)',
    '응답 (수락) — 커피챗 예정',
    '응답 (거절)',
    '커피챗 완료',
    '전형 진행',
    '탈락',
    '최종 합격',
  ];
  const funnelThisRows = [['퍼널 단계', '인원', '비고']];
  funnelOrder.forEach(stage => {
    const entry = funnelThisWeek.find(f => f.stage === stage);
    if (entry) funnelThisRows.push([stage, `${entry.count}명`, entry.names]);
  });
  funnelThisRows.push(['합계', `${thisWeekDMs.length}명`, '이번 주 발송 기준']);
  blocks.push(tableBlock(funnelThisRows));
  blocks.push(quote(`현재 현황을 보고싶다면? → 아웃바운드 리크루팅 관리 DB\nhttps://www.notion.so/mlpingpong/${OUTBOUND_DB_ID}?v=${OUTBOUND_DB_VIEW}`));

  // ── 퍼널 단계 누적 ────────────────────────────────────────────────────────
  blocks.push(heading3('퍼널 단계별 현황 (누적)'));
  const totalContacted = funnelCum.filter(f => f.stage !== '미접촉').reduce((s, f) => s + f.count, 0);
  const totalAll = funnelCum.reduce((s, f) => s + f.count, 0);
  blocks.push(paragraph(`총 ${totalAll}명 관리 중 (접촉 이력 ${totalContacted}명 + 미접촉 ${totalAll - totalContacted}명)`));
  const funnelCumRows = [['퍼널 단계', '인원']];
  funnelOrder.forEach(stage => {
    const entry = funnelCum.find(f => f.stage === stage);
    funnelCumRows.push([stage, `${entry ? entry.count : 0}명`]);
  });
  funnelCumRows.push(['합계', `${totalContacted}명`]);
  blocks.push(tableBlock(funnelCumRows));

  // ── 채널별 현황 누적 ──────────────────────────────────────────────────────
  blocks.push(heading2('📢 채널별 현황 (누적)'));
  const chRows = [['접촉 채널', '인원', '비고']];
  channelCum.forEach(c => chRows.push([c.channel, `${c.count}명`, c.note]));
  chRows.push(['합계', `${channelCum.reduce((s, c) => s + c.count, 0)}명`, '']);
  blocks.push(tableBlock(chRows));

  // ── 내부 티타임 현황 ──────────────────────────────────────────────────────
  blocks.push(heading2('🍵 내부 티타임 현황'));

  // 이번 주
  blocks.push(heading3(`이번 주 티타임 (${weekLabel})`));
  if (titatimeThisWeek.length > 0) {
    const ttRows = [['이름', '날짜', '상태']];
    titatimeThisWeek.forEach(t => {
      const dateLabel = t.date ? formatDateLabel(t.date) : '';
      ttRows.push([t.name, dateLabel, t.status]);
    });
    ttRows.push(['합계', `${titatimeThisWeek.length}명`, '']);
    blocks.push(tableBlock(ttRows));
  } else {
    blocks.push(paragraph('이번 주 티타임 없음'));
  }

  // 다음 주
  blocks.push(heading3(`다음 주 티타임 예정 (Week ${weekNum + 1})`));
  if (titatimeNextWeek.length > 0) {
    const ttNextRows = [['이름', '날짜', '상태']];
    titatimeNextWeek.forEach(t => {
      const dateLabel = t.date ? formatDateLabel(t.date) : '';
      ttNextRows.push([t.name, dateLabel, t.status]);
    });
    ttNextRows.push(['합계', `${titatimeNextWeek.length}명`, '']);
    blocks.push(tableBlock(ttNextRows));
  } else {
    blocks.push(paragraph('다음 주 티타임 예정 없음'));
  }

  blocks.push(quote(`티타임 노트 전체 보기 → 내부 티타임 노트\nhttps://www.notion.so/mlpingpong/${TTATIME_PAGE_ID}`));
  blocks.push(quote(`추천 타겟 리스트 → 타겟 리스트\nhttps://www.notion.so/mlpingpong/${TARGET_LIST_ID}?v=${TARGET_LIST_VIEW}`));

  // ── 오가닉 유입 현황 ──────────────────────────────────────────────────────
  blocks.push(heading2('🌱 오가닉 유입 현황 (그리팅 기준, 2026.1.1~)'));
  blocks.push(callout('매주 그리팅에서 직접 확인 후 엑셀(data/weekly.xlsx) 입력 → 누적은 data/cumulative.json에 자동 저장', '📌'));

  const organicHeader = ['직무', '유입 경로', '이번 주 신규', '누적 합계 (26.1.1~)', '전형 진행 중', '불합격'];
  const organicRows = [organicHeader];
  let totalThisWeek = 0, totalCum = 0, totalActive = 0, totalFailed = 0;

  POSITIONS.forEach(pos => {
    let posThisTotal = 0, posCumTotal = 0;
    CHANNELS.forEach((ch, ci) => {
      const thisVal = (organic[pos]?.[ch]) || 0;
      const cumVal  = (cumOrganic[pos]?.[ch]) || 0;
      posThisTotal += thisVal;
      posCumTotal  += cumVal;
      organicRows.push([ci === 0 ? pos : '', ch, thisVal, cumVal, '', '']);
    });

    const pipe = pipeline[pos] || {};
    const active = pipe['전형진행중'] || 0;
    const failed = pipe['불합격'] || 0;
    organicRows.push([`${pos} 소계`, '—', posThisTotal, posCumTotal, active, failed]);
    totalThisWeek += posThisTotal;
    totalCum      += posCumTotal;
    totalActive   += active;
    totalFailed   += failed;
  });
  organicRows.push(['전체 합계', '—', totalThisWeek, totalCum, totalActive, totalFailed]);
  blocks.push(tableBlock(organicRows, true));

  // ── 전형 단계 현황 ────────────────────────────────────────────────────────
  blocks.push(heading2('📋 전형 단계 현황 (오가닉 기준, 26.1.1~)'));
  blocks.push(heading3('포지션별 현재 단계'));
  blocks.push(callout('서류 단계 = 지원접수 후 다음 단계 미진행 (서류 심사 중 + 탈락 포함)', '📌'));

  const pipeHeader = ['포지션', '서류 단계', '리쿠르터 콜', '티타임', '과제/테스트', '면접 이상', '합계'];
  const pipeRows = [pipeHeader];
  let pTotals = [0, 0, 0, 0, 0, 0];

  POSITIONS.forEach(pos => {
    const p = pipeline[pos] || {};
    const cols = [
      p['서류단계']   || 0,
      p['리쿠르터콜'] || 0,
      p['티타임']     || 0,
      p['과제테스트'] || 0,
      p['면접이상']   || 0,
    ];
    const total = cols.reduce((s, v) => s + v, 0);
    pipeRows.push([pos, ...cols, total]);
    cols.forEach((v, i) => { pTotals[i] += v; });
    pTotals[5] += total;
  });
  pipeRows.push(['합계', ...pTotals]);
  blocks.push(tableBlock(pipeRows, true));

  // ── 채용 채널별 지원자 현황 ───────────────────────────────────────────────
  blocks.push(heading3('채용 채널별 지원자 현황 (누적)'));

  POSITIONS.forEach(pos => {
    const posTotal = CHANNELS.reduce((s, ch) => s + ((cumOrganic[pos]?.[ch]) || 0), 0);
    blocks.push(paragraph(`${pos} (${posTotal}명)`));
    const chTableRows = [['유입 채널', '인원', '비율']];
    CHANNELS.forEach(ch => {
      const val = (cumOrganic[pos]?.[ch]) || 0;
      chTableRows.push([ch, val, pct(val, posTotal)]);
    });
    chTableRows.push(['합계', posTotal, '100%']);
    blocks.push(tableBlock(chTableRows));

    const sorted = [...CHANNELS].sort((a, b) => ((cumOrganic[pos]?.[b]) || 0) - ((cumOrganic[pos]?.[a]) || 0));
    const top = sorted.filter(ch => ((cumOrganic[pos]?.[ch]) || 0) > 0).slice(0, 2);
    const comment = top.length
      ? `주요 유입: ${top.map(ch => `${ch}(${pct((cumOrganic[pos]?.[ch]) || 0, posTotal)})`).join(', ')}`
      : '유입 데이터 없음';
    blocks.push(callout(comment));
  });

  // ── 이번 주 특이사항 ──────────────────────────────────────────────────────
  blocks.push(heading2('📌 이번 주 특이사항'));
  if (notes && notes.length > 0) {
    notes.forEach(note => blocks.push(bulletItem(note)));
  } else {
    blocks.push(bulletItem('없음'));
  }

  // ── 다음 주 액션 아이템 ───────────────────────────────────────────────────
  blocks.push(heading2('✅ 다음 주 액션 아이템'));

  // 1. 이번 주 수락자 커피챗 일정 확정
  const accepted = funnelThisWeek.find(f => f.stage === '응답 (수락) — 커피챗 예정');
  if (accepted && accepted.count > 0) {
    blocks.push(todo(`수락 ${accepted.count}명 커피챗 일정 확정 → ${accepted.names}`));
  }

  // 2. 이번 주 신규 무응답 팔로업
  const thisNoResp = thisWeekDMs.filter(r => !r.responseResult || r.responseResult === '무응답');
  if (thisNoResp.length > 0) {
    const names = thisNoResp.map(formatName).join(', ');
    blocks.push(todo(`이번 주 신규 무응답 1차 팔로업 여부 결정 → ${names}`));
  }

  // 3. 이전 주 무응답 팔로업 (채널별)
  const prevNoRespLI = allDMs.filter(r =>
    r.channel === 'LinkedIn' &&
    (!r.contactDate || r.contactDate < data.thisWeek.start) &&
    (!r.responseResult || r.responseResult === '무응답')
  );
  if (prevNoRespLI.length > 0) {
    const names = prevNoRespLI.map(formatName).join(', ');
    blocks.push(todo(`LinkedIn 이전 무응답 팔로업 여부 검토 → ${names}`));
  }
  const prevNoRespRM = allDMs.filter(r =>
    r.channel === '리멤버' &&
    (!r.contactDate || r.contactDate < data.thisWeek.start) &&
    (!r.responseResult || r.responseResult === '무응답')
  );
  if (prevNoRespRM.length > 0) {
    const names = prevNoRespRM.map(formatName).join(', ');
    blocks.push(todo(`리멤버 이전 무응답 팔로업 여부 검토 → ${names}`));
  }

  // 4. 거절자 재접촉 캘린더 등록
  const rejected = funnelCum.find(f => f.stage === '응답 (거절)');
  if (rejected && rejected.count > 0) {
    blocks.push(todo(`거절 ${rejected.count}명 재접촉 캘린더 등록 → ${rejected.names}`));
  }

  // 5. 커피챗 완료 → 전형 전환 검토
  const coffeeCompleted = funnelCum.find(f => f.stage === '커피챗 완료');
  if (coffeeCompleted && coffeeCompleted.count > 0) {
    blocks.push(todo(`커피챗 완료 → 전형 전환 검토 → ${coffeeCompleted.names}`));
  }

  // 6. 다음 주 내부 티타임
  if (titatimeNextWeek.length > 0) {
    const byDate = {};
    titatimeNextWeek.forEach(t => {
      if (!byDate[t.date]) byDate[t.date] = [];
      byDate[t.date].push(t.name);
    });
    const parts = Object.entries(byDate)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([d, names]) => `${names.join('·')} (${formatDateLabel(d)})`)
      .join(', ');
    blocks.push(todo(`다음 주 내부 티타임 진행 → ${parts}`));
  }

  // 7. 신규 아웃바운드
  blocks.push(todo('신규 아웃바운드 대상 발굴 및 DM 발송'));

  return blocks;
}

// ─── 페이지 생성 (100블록 배치 제한 처리) ────────────────────────────────────
async function appendBlocks(pageId, blocks) {
  const BATCH = 100;
  for (let i = 0; i < blocks.length; i += BATCH) {
    await notionRequest('PATCH', `/v1/blocks/${pageId}/children`, {
      children: blocks.slice(i, i + BATCH),
    });
  }
}

async function createReportPage(title, blocks, dryRun) {
  if (dryRun) {
    console.log('\n[DRY-RUN] 페이지 생성 생략. 블록 수:', blocks.length);
    return null;
  }
  const page = await notionRequest('POST', '/v1/pages', {
    parent: { type: 'page_id', page_id: REPORT_PARENT_ID },
    properties: { title: { title: [{ type: 'text', text: { content: title } }] } },
  });
  await appendBlocks(page.id, blocks);
  return page;
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
async function main() {
  const opts = parseArgs();

  if (!opts.excel) {
    console.error('에러: --excel 옵션이 필요합니다.\n예) node generate-report.js --excel data/weekly.xlsx');
    process.exit(1);
  }
  if (!NOTION_TOKEN) {
    console.error('에러: .env에 NOTION_TOKEN이 설정되어 있지 않습니다.');
    process.exit(1);
  }

  const thisWeek   = getWeekBounds(0);
  const prevWeek   = getWeekBounds(-1);
  const nextWeek   = getWeekBounds(1);
  const weekNum    = opts.week  || getISOWeekNumber(new Date());
  const reportDate = opts.date  || getThursday(0);
  const weekLabel  = `Week ${weekNum}`;
  const prevLabel  = `Week ${weekNum - 1}`;

  console.log(`\n📋 ${weekLabel} 리포트 생성 중... (${reportDate})`);
  console.log(`이번 주: ${thisWeek.start} ~ ${thisWeek.end}`);
  console.log(`지난 주: ${prevWeek.start} ~ ${prevWeek.end}`);
  console.log(`다음 주: ${nextWeek.start} ~ ${nextWeek.end}\n`);

  // 1. 엑셀 파싱 (그리팅 오가닉 데이터)
  console.log('📊 엑셀 파싱 중...');
  const { inflow: organic, pipeline } = loadExcel(opts.excel);

  // 2. 누적 데이터 로드 & 업데이트
  const cumData = loadCumulative();
  const cumOrganic = JSON.parse(JSON.stringify(cumData.organic || {}));
  POSITIONS.forEach(pos => {
    if (!cumOrganic[pos]) cumOrganic[pos] = {};
    CHANNELS.forEach(ch => {
      cumOrganic[pos][ch] = (cumOrganic[pos][ch] || 0) + ((organic[pos]?.[ch]) || 0);
    });
  });

  // 3. 아웃바운드 DB 조회
  console.log('🔍 아웃바운드 DB 조회 중...');
  const outboundPages = await queryDB(OUTBOUND_DB_ID);
  const records = parseOutboundPages(outboundPages);

  const inWeek = (date, w) => date && date >= w.start && date <= w.end;
  const dmRecords   = records.filter(r => DM_CHANNELS.includes(r.channel));
  const thisWeekDMs = dmRecords.filter(r => inWeek(r.contactDate, thisWeek));
  const prevWeekDMs = dmRecords.filter(r => inWeek(r.contactDate, prevWeek));
  const allDMs      = dmRecords.filter(r => r.contactDate);

  console.log(`  이번 주 DM: ${thisWeekDMs.length}건 | 지난 주: ${prevWeekDMs.length}건 | 누적: ${allDMs.length}건`);

  // 4. 퍼널/채널 집계
  const funnelThisWeek = buildFunnelData(thisWeekDMs);
  const funnelCum      = buildFunnelData(records.filter(r => r.contactDate || r.funnelStage === '미접촉'));
  const channelCum     = buildChannelData(records.filter(r => r.contactDate));

  // 5. 이번 주 티타임 조회
  console.log('🍵 티타임 DB 조회 중...');
  const ttThisPages = await queryDB(TTATIME_DB_ID, {
    and: [
      { property: '날짜', date: { on_or_after: thisWeek.start } },
      { property: '날짜', date: { on_or_before: thisWeek.end   } },
    ],
  });
  const titatimeThisWeek = parseTtatimePages(ttThisPages);
  console.log(`  이번 주 티타임: ${titatimeThisWeek.length}명`);

  // 6. 다음 주 티타임 조회
  const ttNextPages = await queryDB(TTATIME_DB_ID, {
    and: [
      { property: '날짜', date: { on_or_after: nextWeek.start } },
      { property: '날짜', date: { on_or_before: nextWeek.end   } },
    ],
  });
  const titatimeNextWeek = parseTtatimePages(ttNextPages);
  console.log(`  다음 주 티타임 예정: ${titatimeNextWeek.length}명`);

  // 7. 블록 생성
  console.log('\n📝 보고서 블록 생성 중...');
  const blocks = buildBlocks({
    weekNum, weekLabel, prevWeekLabel: prevLabel,
    thisWeek, prevWeek,
    thisWeekDMs, prevWeekDMs, allDMs,
    funnelThisWeek, funnelCum, channelCum,
    organic, cumOrganic, pipeline,
    titatimeThisWeek, titatimeNextWeek,
    notes: opts.notes,
  });

  // 8. Notion 페이지 생성
  const title = `리크루팅 리포트 (${reportDate})`;
  console.log(`\n🚀 Notion 페이지 생성 중: "${title}"`);
  const page = await createReportPage(title, blocks, opts.dryRun);

  if (page) {
    console.log(`✅ 완료! https://www.notion.so/${page.id.replace(/-/g, '')}`);
  }

  // 9. 누적 데이터 저장
  if (!opts.dryRun) {
    cumData.organic = cumOrganic;
    if (Object.keys(pipeline).length > 0) cumData.pipeline = pipeline;
    saveCumulative(cumData, weekNum, reportDate);
    console.log(`💾 누적 데이터 저장 완료: ${CUMULATIVE_FILE}`);
  }
}

main().catch(err => {
  console.error('\n❌ 오류:', err.message);
  process.exit(1);
});
