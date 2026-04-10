#!/usr/bin/env node
/**
 * recruiting-agent.js — AI 채용 협업 에이전트
 *
 * 사용법:
 *   node recruiting-agent.js
 */

require('dotenv').config({ override: true });
const Anthropic = require('@anthropic-ai/sdk').default;
const https = require('https');
const readline = require('readline');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const NOTION_TOKEN = process.env.NOTION_TOKEN;
const OUTBOUND_DB_ID = process.env.OUTBOUND_DB_ID;

// ─── NOTION HELPER ────────────────────────────────────────────────────────────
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
      res.on('data', chunk => (data += chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.object === 'error') reject(new Error(`Notion: ${parsed.message}`));
          else resolve(parsed);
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

// ─── TOOL DEFINITIONS ─────────────────────────────────────────────────────────
const tools = [
  {
    name: 'search_nlp_researchers',
    description: 'Semantic Scholar API로 NLP/AI 논문 저자를 검색합니다. 키워드(연구 주제, 기술명 등)로 검색하면 관련 논문 저자 목록과 논문 정보를 반환합니다.',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '검색 키워드 (예: "Korean language model", "RLHF alignment", "dialogue systems")'
        },
        limit: {
          type: 'number',
          description: '반환할 논문 수 (기본 10, 최대 20)',
        }
      },
      required: ['query']
    }
  },
  {
    name: 'get_outbound_stats',
    description: 'Notion 아웃바운드 DB의 발송 현황과 통계를 가져옵니다. 응답률, 채널별/직군별 현황, 퍼널 단계 분포를 분석합니다.',
    input_schema: {
      type: 'object',
      properties: {
        period_days: {
          type: 'number',
          description: '최근 N일 데이터만 분석 (기본: 전체)'
        }
      }
    }
  },
  {
    name: 'get_candidates',
    description: 'Notion 아웃바운드 DB에서 후보자 목록을 조회합니다. 채널, 응답 결과, 퍼널 단계로 필터링할 수 있습니다.',
    input_schema: {
      type: 'object',
      properties: {
        channel: { type: 'string', description: '접촉 채널 필터 (예: "LinkedIn", "이메일", "트위터")' },
        response: { type: 'string', description: '응답 결과 필터 (예: "수락", "거절", "무응답")' },
        funnel_stage: { type: 'string', description: '퍼널 단계 필터' },
        position: { type: 'string', description: '직군/포지션 필터' },
        limit: { type: 'number', description: '결과 수 (기본 20)' }
      }
    }
  },
  {
    name: 'add_candidate',
    description: 'Notion 아웃바운드 DB에 새 후보자를 추가합니다. 반드시 사용자 확인 후 실행하세요.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '후보자 이름' },
        current_company: { type: 'string', description: '현재 소속 (회사/대학교/연구소)' },
        channel: { type: 'string', description: '접촉 채널' },
        position: { type: 'string', description: '직군/포지션' },
        url: { type: 'string', description: 'LinkedIn, GitHub, 논문 프로필 URL' },
        memo: { type: 'string', description: '발굴 경위, 주요 연구/경력 요약' }
      },
      required: ['name', 'channel', 'position']
    }
  },
  {
    name: 'draft_outreach_message',
    description: '후보자에게 보낼 커피챗 제안 메시지 초안을 작성합니다. 후보자 배경을 바탕으로 개인화된 메시지를 생성합니다.',
    input_schema: {
      type: 'object',
      properties: {
        candidate_name: { type: 'string', description: '후보자 이름' },
        candidate_background: { type: 'string', description: '후보자 배경 정보 (논문, 경력, 현재 소속 등)' },
        channel: { type: 'string', description: '발송 채널 (LinkedIn DM, 이메일, 트위터 등)' },
        position: { type: 'string', description: '제안할 포지션' },
        tone: {
          type: 'string',
          enum: ['casual', 'professional'],
          description: '메시지 톤 (casual: 편안한, professional: 격식체)'
        }
      },
      required: ['candidate_name', 'candidate_background', 'channel']
    }
  },
  {
    name: 'find_venue_researchers',
    description: 'ACL/EMNLP/NAACL/CVPR/ICCV/ECCV/NeurIPS/ICML/ICLR 등 학회에서 논문을 낸 연구자 목록을 Semantic Scholar로 수집합니다. 인용수 기준 정렬, 후보자 발굴용.',
    input_schema: {
      type: 'object',
      properties: {
        venues: {
          type: 'array',
          items: { type: 'string' },
          description: '학회 목록 (예: ["ACL", "EMNLP", "NeurIPS"])'
        },
        year_from: { type: 'number', description: '시작 연도 (기본 2023)' },
        year_to:   { type: 'number', description: '종료 연도 (기본 2024)' },
        topic_filter: { type: 'string', description: '추가 주제 필터 (예: "dialogue", "Korean", "LLM")' },
        limit: { type: 'number', description: '반환할 연구자 수 (기본 30)' }
      },
      required: ['venues']
    }
  },
  {
    name: 'scrape_author_emails',
    description: 'Semantic Scholar 저자 ID 목록을 받아 각자의 홈페이지에서 이메일 주소를 수집합니다. Playwright 사용.',
    input_schema: {
      type: 'object',
      properties: {
        author_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Semantic Scholar authorId 목록 (find_venue_researchers 결과에서 가져오세요)'
        },
        urls: {
          type: 'array',
          items: { type: 'string' },
          description: '직접 스크레이핑할 홈페이지 URL 목록 (선택)'
        }
      }
    }
  },
  {
    name: 'draft_branding_content',
    description: '채용 브랜딩을 위한 LinkedIn 포스트 또는 블로그 글 초안을 작성합니다.',
    input_schema: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['linkedin', 'blog'],
          description: '콘텐츠 타입'
        },
        topic: { type: 'string', description: '주제 (예: "스캐터랩 NLP 팀 연구 문화", "이루다 개발 이야기")' },
        target_audience: { type: 'string', description: '타겟 독자 (예: "NLP 연구자", "ML 엔지니어")' },
        key_points: {
          type: 'array',
          items: { type: 'string' },
          description: '반드시 포함할 핵심 포인트들'
        }
      },
      required: ['type', 'topic']
    }
  }
];

// ─── HELPERS ──────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function semanticScholarGet(path) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.semanticscholar.org',
      path,
      method: 'GET',
      headers: { 'Accept': 'application/json' }
    };
    https.get(options, (res) => {
      let data = '';
      res.on('data', chunk => (data += chunk));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(`Parse error: ${data.slice(0, 200)}`)); }
      });
    }).on('error', reject);
  });
}

// 학회명 → 검색 쿼리 / 필터 키워드
const VENUE_CONFIG = {
  ACL:    { query: 'ACL Association Computational Linguistics', keywords: ['acl', 'association for computational linguistics'] },
  EMNLP:  { query: 'EMNLP Empirical Methods Natural Language Processing', keywords: ['emnlp', 'empirical methods in natural language'] },
  NAACL:  { query: 'NAACL North American Chapter ACL', keywords: ['naacl', 'north american chapter'] },
  CVPR:   { query: 'CVPR Computer Vision Pattern Recognition', keywords: ['cvpr', 'computer vision and pattern recognition'] },
  ICCV:   { query: 'ICCV International Conference Computer Vision', keywords: ['iccv', 'international conference on computer vision'] },
  ECCV:   { query: 'ECCV European Conference Computer Vision', keywords: ['eccv', 'european conference on computer vision'] },
  NeurIPS:{ query: 'NeurIPS Neural Information Processing Systems', keywords: ['neurips', 'nips', 'neural information processing'] },
  ICML:   { query: 'ICML International Conference Machine Learning', keywords: ['icml', 'international conference on machine learning'] },
  ICLR:   { query: 'ICLR Learning Representations', keywords: ['iclr', 'international conference on learning representations'] },
};

// ─── TOOL IMPLEMENTATIONS ─────────────────────────────────────────────────────
async function searchNLPResearchers({ query, limit = 10 }) {
  limit = Math.min(limit, 20);
  const encoded = encodeURIComponent(query);
  const path = `/graph/v1/paper/search?query=${encoded}&limit=${limit}&fields=title,authors,year,citationCount,abstract,externalIds`;

  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.semanticscholar.org',
      path,
      method: 'GET',
      headers: { 'Accept': 'application/json' }
    };

    https.get(options, (res) => {
      let data = '';
      res.on('data', chunk => (data += chunk));
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          const papers = result.data || [];

          // 저자별로 그룹핑 (인용수 높은 논문 기준 정렬)
          const authorMap = new Map();
          for (const paper of papers) {
            for (const author of (paper.authors || [])) {
              if (!authorMap.has(author.authorId)) {
                authorMap.set(author.authorId, {
                  name: author.name,
                  semantic_scholar_id: author.authorId,
                  papers: []
                });
              }
              authorMap.get(author.authorId).papers.push({
                title: paper.title,
                year: paper.year,
                citations: paper.citationCount || 0,
                abstract_preview: paper.abstract ? paper.abstract.slice(0, 150) + '...' : '',
              });
            }
          }

          const authors = Array.from(authorMap.values())
            .map(a => ({
              ...a,
              max_citations: Math.max(...a.papers.map(p => p.citations)),
              total_papers_found: a.papers.length,
              papers: a.papers.sort((x, y) => y.citations - x.citations).slice(0, 3)
            }))
            .sort((a, b) => b.max_citations - a.max_citations);

          resolve({
            query,
            total_papers_found: papers.length,
            researchers: authors,
            note: '논문 저자 목록입니다. Semantic Scholar 프로필 확인: https://www.semanticscholar.org/author/{semantic_scholar_id}'
          });
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

async function getOutboundStats({ period_days } = {}) {
  // 전체 조회 (최대 100개 페이지, pagination 처리)
  let allPages = [];
  let cursor;
  do {
    const body = { page_size: 100 };
    if (cursor) body.start_cursor = cursor;
    const result = await notionRequest('POST', `/v1/databases/${OUTBOUND_DB_ID}/query`, body);
    allPages = allPages.concat(result.results || []);
    cursor = result.has_more ? result.next_cursor : null;
  } while (cursor);

  const cutoff = period_days
    ? (() => { const d = new Date(); d.setDate(d.getDate() - period_days); return d; })()
    : null;

  const stats = {
    total: 0,
    by_response: {},
    by_channel: {},
    by_funnel: {},
    by_position: {},
    recent_count: 0,
    period: period_days ? `최근 ${period_days}일` : '전체'
  };

  for (const page of allPages) {
    const props = page.properties;
    const response = props['응답 결과']?.select?.name || '미정';
    const channel = props['접촉 채널']?.select?.name || '미정';
    const funnel = props['퍼널 단계']?.select?.name || '미정';
    const position = props['직군/포지션']?.select?.name || '미정';
    const contactDate = props['접촉 날짜']?.date?.start;

    if (cutoff && contactDate && new Date(contactDate) < cutoff) continue;

    stats.total++;
    stats.by_response[response] = (stats.by_response[response] || 0) + 1;
    stats.by_channel[channel] = (stats.by_channel[channel] || 0) + 1;
    stats.by_funnel[funnel] = (stats.by_funnel[funnel] || 0) + 1;
    stats.by_position[position] = (stats.by_position[position] || 0) + 1;

    const thirtyDaysAgo = new Date(); thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    if (contactDate && new Date(contactDate) >= thirtyDaysAgo) stats.recent_count++;
  }

  // 응답률 계산
  const total = stats.total || 1;
  stats.acceptance_rate = ((stats.by_response['수락'] || 0) / total * 100).toFixed(1) + '%';
  stats.rejection_rate = ((stats.by_response['거절'] || 0) / total * 100).toFixed(1) + '%';
  stats.no_response_rate = ((stats.by_response['무응답'] || 0) / total * 100).toFixed(1) + '%';

  return stats;
}

async function getCandidates({ channel, response, funnel_stage, position, limit = 20 } = {}) {
  const filters = [];
  if (channel) filters.push({ property: '접촉 채널', select: { equals: channel } });
  if (response) filters.push({ property: '응답 결과', select: { equals: response } });
  if (funnel_stage) filters.push({ property: '퍼널 단계', select: { equals: funnel_stage } });
  if (position) filters.push({ property: '직군/포지션', select: { equals: position } });

  const body = { page_size: Math.min(limit, 100) };
  if (filters.length > 1) body.filter = { and: filters };
  else if (filters.length === 1) body.filter = filters[0];

  const result = await notionRequest('POST', `/v1/databases/${OUTBOUND_DB_ID}/query`, body);

  return (result.results || []).map(page => {
    const props = page.properties;
    return {
      name: props['이름']?.title?.[0]?.plain_text || '',
      current_company: props['현재 회사']?.rich_text?.[0]?.plain_text || '',
      channel: props['접촉 채널']?.select?.name || '',
      response: props['응답 결과']?.select?.name || '',
      funnel: props['퍼널 단계']?.select?.name || '',
      position: props['직군/포지션']?.select?.name || '',
      contact_date: props['접촉 날짜']?.date?.start || '',
      memo: props['메모']?.rich_text?.[0]?.plain_text || '',
      notion_url: page.url
    };
  });
}

async function addCandidate({ name, current_company, channel, position, url, memo }) {
  const properties = {
    '이름': { title: [{ text: { content: name } }] },
    '접촉 채널': { select: { name: channel } },
    '직군/포지션': { select: { name: position } },
    '접촉 날짜': { date: { start: new Date().toISOString().split('T')[0] } }
  };
  if (current_company) properties['현재 회사'] = { rich_text: [{ text: { content: current_company } }] };
  if (url) properties['URL'] = { url };
  if (memo) properties['메모'] = { rich_text: [{ text: { content: memo } }] };

  const result = await notionRequest('POST', '/v1/pages', {
    parent: { database_id: OUTBOUND_DB_ID },
    properties
  });

  return { success: true, page_id: result.id, name, notion_url: result.url };
}

async function draftOutreachMessage({ candidate_name, candidate_background, channel, position, tone = 'casual' }) {
  const toneDesc = tone === 'casual' ? '편안하고 친근한 반말/존댓말 혼합' : '전문적이고 정중한 격식체';
  const channelNote = channel === 'LinkedIn' || channel === 'linkedin'
    ? 'LinkedIn DM 특성상 300자 이내로 간결하게'
    : channel.includes('이메일') ? '이메일 형식 (제목 포함)'
    : '해당 채널에 적합한 형식';

  const response = await client.messages.create({
    model: 'claude-opus-4-6',
    max_tokens: 800,
    messages: [{
      role: 'user',
      content: `스캐터랩(이루다 AI 챗봇 개발사, 감성 AI 전문 스타트업)의 채용담당자로서 커피챗 제안 메시지를 작성해주세요.

## 수신자
이름: ${candidate_name}
배경: ${candidate_background}
제안 포지션: ${position || '(오픈 포지션)'}

## 요구사항
- 톤: ${toneDesc}
- 채널: ${channelNote}
- 후보자의 연구/경력을 구체적으로 언급해서 "이 사람만을 위한 메시지"임을 느끼게 할 것
- 스캐터랩이 이 분야에서 하는 일을 자연스럽게 연결
- 커피챗/짧은 대화 제안으로 마무리 (채용 확정 아님을 명시)
- 부담스럽지 않게, 거절해도 괜찮다는 뉘앙스 포함
- 한국어로 작성

메시지만 작성해주세요 (설명 없이).`
    }]
  });

  return {
    message: response.content[0].text,
    channel,
    candidate_name,
    tone,
    usage_tip: '발송 전 후보자 이름/소속 최종 확인 필요'
  };
}

async function findVenueResearchers({ venues, year_from = 2023, year_to = 2024, topic_filter, limit = 30 }) {
  const authorMap = new Map();

  for (const venue of venues) {
    const venueKey = venue.toUpperCase();
    const config = VENUE_CONFIG[venueKey];
    const baseQuery = config ? config.query : venue;
    const topicPart = topic_filter ? ` ${topic_filter}` : '';
    const encoded = encodeURIComponent(`${baseQuery}${topicPart} ${year_to}`);

    let result;
    try {
      result = await semanticScholarGet(
        `/graph/v1/paper/search?query=${encoded}&limit=50&fields=title,authors,venue,year,citationCount,externalIds`
      );
      await sleep(1200); // free tier: 1 req/sec
    } catch (e) {
      continue;
    }

    const keywords = config ? config.keywords : [venue.toLowerCase()];
    const papers = (result.data || []).filter(paper => {
      if (!paper.venue) return false;
      const v = paper.venue.toLowerCase();
      return keywords.some(kw => v.includes(kw));
    });

    for (const paper of papers) {
      for (const author of (paper.authors || [])) {
        if (!author.authorId) continue;
        if (!authorMap.has(author.authorId)) {
          authorMap.set(author.authorId, {
            authorId: author.authorId,
            name: author.name,
            venueSet: new Set(),
            papers: [],
            max_citations: 0,
          });
        }
        const entry = authorMap.get(author.authorId);
        entry.venueSet.add(venue.toUpperCase());
        entry.papers.push({ title: paper.title, year: paper.year, venue: paper.venue, citations: paper.citationCount || 0 });
        if ((paper.citationCount || 0) > entry.max_citations) entry.max_citations = paper.citationCount;
      }
    }
  }

  const researchers = Array.from(authorMap.values())
    .map(r => ({
      authorId: r.authorId,
      name: r.name,
      venues: Array.from(r.venueSet),
      top_papers: r.papers.sort((a, b) => b.citations - a.citations).slice(0, 3),
      max_citations: r.max_citations,
      semantic_scholar_url: `https://www.semanticscholar.org/author/${r.authorId}`,
    }))
    .sort((a, b) => b.max_citations - a.max_citations)
    .slice(0, limit);

  return {
    venues_searched: venues,
    year_range: `${year_from}–${year_to}`,
    topic_filter: topic_filter || null,
    total_found: researchers.length,
    researchers,
    next_step: '이메일 수집: scrape_author_emails에 authorId 목록 전달',
  };
}

async function scrapeAuthorEmails({ author_ids = [], urls = [] }) {
  const { chromium } = require('playwright');

  // Step 1: Semantic Scholar에서 홈페이지 URL 조회
  const targets = [];

  for (const authorId of author_ids.slice(0, 30)) {
    try {
      const profile = await semanticScholarGet(
        `/graph/v1/author/${authorId}?fields=name,affiliations,homepage`
      );
      await sleep(1200);
      targets.push({
        name: profile.name || authorId,
        authorId,
        url: profile.homepage || null,
        affiliations: (profile.affiliations || []).map(a => a.name),
      });
    } catch (e) {
      targets.push({ name: authorId, authorId, url: null, affiliations: [] });
    }
  }

  // 직접 URL 지정된 경우 추가
  for (const url of urls) {
    targets.push({ name: url, authorId: null, url, affiliations: [] });
  }

  const withUrl = targets.filter(t => t.url);
  const noUrl    = targets.filter(t => !t.url);

  // Step 2: Playwright로 홈페이지 스크레이핑
  const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;
  const IGNORE = ['example.com', 'sentry', '.png', '.jpg', '.gif', 'noreply', 'no-reply'];

  const browser = await chromium.launch({ headless: true });
  const results = [];

  for (const target of withUrl) {
    try {
      const page = await browser.newPage();
      await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 12000 });
      const text = await page.textContent('body').catch(() => '');
      // mailto: 링크도 포함
      const hrefs = await page.$$eval('a[href^="mailto:"]', els => els.map(el => el.href.replace('mailto:', ''))).catch(() => []);
      await page.close();

      const raw = [...(text.match(EMAIL_RE) || []), ...hrefs];
      const emails = [...new Set(raw)].filter(e => !IGNORE.some(ig => e.includes(ig)));

      results.push({
        name: target.name,
        authorId: target.authorId,
        affiliations: target.affiliations,
        homepage: target.url,
        emails,
        primary_email: emails[0] || null,
        status: emails.length > 0 ? 'found' : 'no_email',
      });
    } catch (e) {
      results.push({
        name: target.name,
        authorId: target.authorId,
        homepage: target.url,
        emails: [],
        primary_email: null,
        status: 'error',
        error: e.message,
      });
    }
  }

  await browser.close();

  // 홈페이지 없는 경우도 포함
  for (const t of noUrl) {
    results.push({
      name: t.name,
      authorId: t.authorId,
      affiliations: t.affiliations,
      homepage: null,
      emails: [],
      primary_email: null,
      status: 'no_homepage',
    });
  }

  return {
    total: results.length,
    found: results.filter(r => r.primary_email).length,
    no_homepage: noUrl.length,
    results,
  };
}

async function draftBrandingContent({ type, topic, target_audience, key_points = [] }) {
  const audience = target_audience || 'NLP/ML 연구자 및 개발자';
  const keyPointsStr = key_points.length > 0
    ? `\n반드시 포함할 포인트:\n${key_points.map(p => `- ${p}`).join('\n')}`
    : '';

  let prompt;
  if (type === 'linkedin') {
    prompt = `스캐터랩 채용 LinkedIn 포스트를 작성해주세요.

주제: ${topic}
타겟: ${audience}${keyPointsStr}

형식:
- 첫 줄: 스크롤을 멈추게 할 강렬한 한 줄
- 본문: 3-5개 단락, 각 단락 2-3줄
- 마무리: 채용 관심 있는 분께 DM 유도
- 해시태그: 5-7개
- 총 길이: 400-600자
- 이모지 적절히 활용`;
  } else {
    prompt = `스캐터랩 채용 블로그 글을 작성해주세요.

주제: ${topic}
타겟: ${audience}${keyPointsStr}

형식:
- 제목 (SEO 최적화)
- 소개 (150자 내외, 독자의 고민/관심사로 시작)
- 본문 (소제목 3-4개, 각 섹션 300-400자)
- 마무리 (채용 CTA 포함)
- 총 길이: 1000-1500자`;
  }

  const response = await client.messages.create({
    model: 'claude-opus-4-6',
    max_tokens: 2000,
    messages: [{ role: 'user', content: prompt }]
  });

  return {
    content: response.content[0].text,
    type,
    topic,
    target_audience: audience
  };
}

// ─── TOOL ROUTER ──────────────────────────────────────────────────────────────
async function executeTool(name, input) {
  switch (name) {
    case 'search_nlp_researchers': return await searchNLPResearchers(input);
    case 'get_outbound_stats':     return await getOutboundStats(input);
    case 'get_candidates':         return await getCandidates(input);
    case 'add_candidate':          return await addCandidate(input);
    case 'draft_outreach_message':  return await draftOutreachMessage(input);
    case 'draft_branding_content':  return await draftBrandingContent(input);
    case 'find_venue_researchers':  return await findVenueResearchers(input);
    case 'scrape_author_emails':    return await scrapeAuthorEmails(input);
    default: throw new Error(`알 수 없는 툴: ${name}`);
  }
}

// ─── MODES ────────────────────────────────────────────────────────────────────
const MODES = {
  discover: {
    label: '후보자 발굴',
    emoji: '🔍',
    init: `지금 바로 get_outbound_stats 툴로 현재 아웃바운드 현황을 파악한 다음, 어떤 포지션/채널이 부족한지 진단하고 "오늘 어떤 분야 후보자를 찾을까요?" 라고 제안해줘. 데이터 먼저 보고 시작.`,
    focus: '후보자 발굴과 Notion 추가에 집중. 논문 검색 → 후보자 검토 → DB 추가 흐름으로 진행.'
  },
  message: {
    label: '메시지 작성',
    emoji: '✉️',
    init: `get_candidates 툴로 응답 결과가 없거나 미정인 후보자 목록을 먼저 조회해서 "이 분들께 메시지 보낼 차례예요" 하고 보여줘. 누구부터 시작할지 같이 정하자.`,
    focus: '발송 메시지 작성에 집중. 후보자 배경 파악 → 개인화 메시지 초안 → 피드백 반영 흐름.'
  },
  analyze: {
    label: '성과 분석',
    emoji: '📊',
    init: `get_outbound_stats 툴로 전체 현황과 최근 30일 현황을 모두 가져와서 분석해줘. 응답률 트렌드, 채널별 효과, 잘 되는 것/안 되는 것을 진단하고 개선 방향을 제안해.`,
    focus: '데이터 분석과 인사이트 도출에 집중. 숫자 뒤의 패턴을 찾아 다음 주 전략 제안.'
  },
  brand: {
    label: '채용 브랜딩',
    emoji: '📣',
    init: `채용 브랜딩 콘텐츠 작성을 도와드릴게요. LinkedIn 포스트와 블로그 글 중 어떤 것이 필요한지, 어떤 주제와 타겟을 생각하고 계신지 먼저 알려주세요.`,
    focus: '채용 브랜딩 콘텐츠 작성에 집중. 타겟 독자에게 스캐터랩의 매력을 효과적으로 전달.'
  }
};

// ─── SYSTEM PROMPT ────────────────────────────────────────────────────────────
const BASE_SYSTEM = `당신은 스캐터랩의 채용 AI 파트너입니다. 채용담당자와 함께 생각하고, 데이터를 분석하고, 실행까지 돕습니다.

## 스캐터랩 정보
- 감성 AI 전문 스타트업, '이루다' AI 챗봇 개발사
- NLP/ML 연구와 실제 서비스를 동시에 하는 회사
- 주요 채용 포지션: NLP 연구자, ML 엔지니어, 프론트엔드/백엔드 엔지니어

## 보유 툴
1. search_nlp_researchers — Semantic Scholar 키워드 검색으로 논문 저자 발굴
2. find_venue_researchers — 학회(ACL/EMNLP/CVPR/NeurIPS 등)에서 논문 낸 연구자 수집
3. scrape_author_emails — Playwright로 연구자 홈페이지에서 이메일 수집
4. get_outbound_stats — 아웃바운드 발송 현황 및 응답률 분석
5. get_candidates — Notion DB에서 후보자 필터 조회
6. add_candidate — Notion DB에 후보자 추가 (확인 후 실행)
7. draft_outreach_message — 개인화된 커피챗 제안 메시지 생성
8. draft_branding_content — LinkedIn 포스트 / 블로그 글 초안

## 이메일 수집 플로우
find_venue_researchers → (authorId 목록 확보) → scrape_author_emails → (이메일 확보) → add_candidate + draft_outreach_message

## 행동 원칙
- 후보자를 Notion에 추가하기 전 반드시 이름/정보를 확인
- 데이터를 먼저 보고 인사이트를 도출해서 제안
- 단순 실행이 아니라 "왜 이 사람인지", "어떤 메시지가 효과적인지" 함께 고민
- 한국어로 소통`;

function buildSystemPrompt(mode) {
  if (!mode) return BASE_SYSTEM;
  const m = MODES[mode];
  return `${BASE_SYSTEM}\n\n## 오늘 세션: ${m.emoji} ${m.label}\n${m.focus}`;
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('❌ ANTHROPIC_API_KEY가 설정되지 않았습니다.');
    process.exit(1);
  }

  // CLI 인수 파싱: --mode discover|message|analyze|brand
  const args = process.argv.slice(2);
  const modeIdx = args.indexOf('--mode');
  const modeName = modeIdx !== -1 ? args[modeIdx + 1] : null;
  const mode = modeName && MODES[modeName] ? modeName : null;

  if (modeName && !mode) {
    console.error(`❌ 알 수 없는 모드: ${modeName}`);
    console.error(`   사용 가능: ${Object.keys(MODES).join(', ')}`);
    process.exit(1);
  }

  const messages = [];

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (prompt) => new Promise(resolve => rl.question(prompt, resolve));

  const modeInfo = mode ? ` ${MODES[mode].emoji} ${MODES[mode].label} 세션` : '';
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  🤖 스캐터랩 채용 AI 에이전트${modeInfo}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (!mode) {
    console.log('  팁: --mode 옵션으로 목적에 맞게 시작할 수 있어요');
    console.log('  --mode discover  후보자 발굴');
    console.log('  --mode message   메시지 작성');
    console.log('  --mode analyze   성과 분석');
    console.log('  --mode brand     채용 브랜딩\n');
  }

  // 모드가 있으면 에이전트가 먼저 데이터를 보고 시작
  if (mode) {
    messages.push({ role: 'user', content: MODES[mode].init });
  } else {
    const ask_ = await ask('You: ');
    if (ask_.trim()) messages.push({ role: 'user', content: ask_ });
  }

  while (true) {
    if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
      const userInput = await ask('You: ');
      if (!userInput.trim()) continue;
      messages.push({ role: 'user', content: userInput });
    }

    // 에이전트 루프
    while (true) {
      const stream = client.messages.stream({
        model: 'claude-opus-4-6',
        max_tokens: 4096,
        thinking: { type: 'adaptive' },
        system: buildSystemPrompt(mode),
        tools,
        messages,
      });

      process.stdout.write('\nAgent: ');
      stream.on('text', text => process.stdout.write(text));

      const response = await stream.finalMessage();
      console.log('\n');

      if (response.stop_reason === 'end_turn') {
        messages.push({ role: 'assistant', content: response.content });
        break;
      }

      if (response.stop_reason === 'tool_use') {
        messages.push({ role: 'assistant', content: response.content });

        const toolResults = [];
        for (const block of response.content) {
          if (block.type !== 'tool_use') continue;

          process.stdout.write(`  🔧 ${block.name} 실행 중... `);
          try {
            const result = await executeTool(block.name, block.input);
            process.stdout.write('완료\n');
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: JSON.stringify(result, null, 2)
            });
          } catch (err) {
            process.stdout.write(`오류: ${err.message}\n`);
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Error: ${err.message}`,
              is_error: true
            });
          }
        }
        messages.push({ role: 'user', content: toolResults });
      }
    }
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
