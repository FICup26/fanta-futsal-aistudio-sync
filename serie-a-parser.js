export const OFFICIAL_URLS = Object.freeze({
  serieA: 'https://divisionecalcioa5.it/serie-a/',
  matches: 'https://divisionecalcioa5.it/calendar/partite-e-risultati/',
  pdf: 'https://divisionecalcioa5.it/wp-content/uploads/2026/08/Calendario-Serie-A-KINTO-2026_27.pdf',
  roundUrl(roundNumber) {
    return `https://divisionecalcioa5.it/serie-a/?md=${Number(roundNumber)}`;
  },
  matchUrl(matchId) {
    return `https://divisionecalcioa5.it/partita/?match_id=${encodeURIComponent(String(matchId))}&season=2026-27&pid=28909`;
  }
});

export const SERIE_A_TOTAL_ROUNDS = 26;
export const SERIE_A_ANDATA_ROUNDS = 13;

export function decodeHtml(input) {
  return String(input || '')
    .replace(/&#0*38;|&amp;/gi, '&')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

export function stripTags(input) {
  return decodeHtml(String(input || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function normalizeKey(text) {
  return String(text || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const ITALIAN_MONTHS = Object.freeze({
  gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6,
  luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12
});

export const ROME_TIME_ZONE = 'Europe/Rome';

function getRomeDateParts(date) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: ROME_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });
  const map = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second
  };
}

export function romeWallClockToUtcMs(year, month, day, hour = 0, minute = 0, second = 0) {
  if (![year, month, day, hour, minute, second].every(Number.isFinite)) return null;
  const desiredUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = desiredUtcMs;
  for (let i = 0; i < 4; i++) {
    const parts = getRomeDateParts(new Date(guess));
    const gotAsUtcMs = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const diff = desiredUtcMs - gotAsUtcMs;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

export function parseKickoffTimestampMs(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value?.toMillis === 'function') {
    const ms = value.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value?.toDate === 'function') {
    const d = value.toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d.getTime() : null;
  }
  if (typeof value === 'object' && typeof value.seconds === 'number') {
    const ms = value.seconds * 1000 + Math.floor(Number(value.nanoseconds || 0) / 1e6);
    return Number.isFinite(ms) ? ms : null;
  }
  const str = String(value).trim();
  if (!str) return null;
  const naiveMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (naiveMatch) {
    const [, y, m, d, h, min, sec] = naiveMatch;
    return romeWallClockToUtcMs(Number(y), Number(m), Number(d), Number(h), Number(min), Number(sec || 0));
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? parsed : null;
}

export function toRomeDateTimeInputValue(value) {
  const ms = parseKickoffTimestampMs(value);
  if (ms == null) return '';
  const parts = getRomeDateParts(new Date(ms));
  const pad = n => String(n).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

export function romeDateTimeInputToDate(inputStr) {
  const match = String(inputStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const [, y, m, d, h, min, sec] = match;
  const ms = romeWallClockToUtcMs(Number(y), Number(m), Number(d), Number(h), Number(min), Number(sec || 0));
  return ms != null && Number.isFinite(ms) ? new Date(ms) : null;
}

export function formatRomeDateTimeLabel(value, {includeZone = true} = {}) {
  const ms = parseKickoffTimestampMs(value);
  if (ms == null) return '';
  const formatted = new Date(ms).toLocaleString('it-IT', {
    timeZone: ROME_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
  return includeZone ? `${formatted} (Europe/Rome)` : formatted;
}

export function parseItalianMatchDateTime(dateLabel, timeLabel, seasonStartYear = 2026) {
  const cleanDate = stripTags(dateLabel);
  const cleanTime = stripTags(timeLabel);
  // Match "18/12/2026 20:30"
  const slashMatch = cleanDate.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (slashMatch) {
    const [, dd, mm, yyyy, hh, min] = slashMatch;
    const tMatch = cleanTime.match(/(\d{1,2}):(\d{2})/);
    const hour = hh || tMatch?.[1] || '00';
    const minute = min || tMatch?.[2] || '00';
    const utcMs = romeWallClockToUtcMs(Number(yyyy), Number(mm), Number(dd), Number(hour), Number(minute), 0);
    return {
      iso: utcMs != null ? new Date(utcMs).toISOString() : null,
      dateText: `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`,
      timeText: (hh || tMatch) ? `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}` : ''
    };
  }
  // Match "VEN. 18 DICEMBRE"
  const wordMatch = cleanDate.match(/(\d{1,2})\s+([A-Za-zÀ-ÿ]+)/i);
  if (wordMatch) {
    const day = Number(wordMatch[1]);
    const monthName = normalizeKey(wordMatch[2]);
    const month = ITALIAN_MONTHS[monthName];
    if (month && day >= 1 && day <= 31) {
      const year = month >= 8 ? seasonStartYear : seasonStartYear + 1;
      const tMatch = cleanTime.match(/(\d{1,2}):(\d{2})/);
      const hour = tMatch ? tMatch[1].padStart(2, '0') : '00';
      const minute = tMatch ? tMatch[2].padStart(2, '0') : '00';
      const utcMs = romeWallClockToUtcMs(year, month, day, Number(hour), Number(minute), 0);
      return {
        iso: utcMs != null ? new Date(utcMs).toISOString() : null,
        dateText: `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`,
        timeText: tMatch ? `${hour}:${minute}` : ''
      };
    }
  }
  return {iso: null, dateText: cleanDate, timeText: cleanTime};
}

export function computeOfficialRoundKickoffSummary(matches = [], roundNumber = null) {
  const valid = [];
  let ignoredCount = 0;
  for (const m of Array.isArray(matches) ? matches : []) {
    if (!m) continue;
    if (m.status === 'postponed' || m.status === 'suspended') {
      ignoredCount += 1;
      continue;
    }
    const ms = parseKickoffTimestampMs(m.kickoffIso ?? m.kickoffAt);
    if (ms == null) continue;
    valid.push({match: m, ms});
  }
  valid.sort((a, b) => a.ms - b.ms);
  const earliest = valid[0] || null;
  return {
    roundNumber: roundNumber != null ? Number(roundNumber) : null,
    firstKickoffUtcIso: earliest ? new Date(earliest.ms).toISOString() : null,
    firstKickoffMs: earliest ? earliest.ms : null,
    firstKickoffRomeInput: earliest ? toRomeDateTimeInputValue(earliest.ms) : '',
    firstKickoffRomeLabel: earliest ? formatRomeDateTimeLabel(earliest.ms) : '',
    firstMatchId: earliest?.match?.matchId || '',
    firstMatchTitle: earliest ? `${earliest.match.homeTeamName || earliest.match.homeOfficialName || ''} – ${earliest.match.awayTeamName || earliest.match.awayOfficialName || ''}`.trim() : '',
    sourceUrl: earliest?.match?.sourceUrl || '',
    validMatchCount: valid.length,
    ignoredCount,
    totalMatches: Array.isArray(matches) ? matches.length : 0
  };
}

export function matchCatalogTeam(officialName, teamIdHint, catalogTeams = []) {
  const cleanId = teamIdHint ? String(teamIdHint).trim() : '';
  if (cleanId) {
    const byId = catalogTeams.find(t => String(t.id) === cleanId);
    if (byId) return byId;
  }
  const target = normalizeKey(officialName);
  if (!target) return null;
  const exact = catalogTeams.filter(t => normalizeKey(t.name) === target);
  if (exact.length === 1) return exact[0];
  const partial = catalogTeams.filter(t => {
    const candidate = normalizeKey(t.name);
    return candidate.includes(target) || target.includes(candidate);
  });
  return partial.length === 1 ? partial[0] : null;
}

export function matchCatalogPlayer(officialPlayerName, officialPlayerId, teamId, catalogPlayers = []) {
  const pid = officialPlayerId ? String(officialPlayerId).trim() : '';
  if (pid) {
    const exactId = catalogPlayers.find(p => String(p.id) === pid);
    if (exactId) return exactId;
  }
  const cleanName = normalizeKey(officialPlayerName);
  if (!cleanName || cleanName === 'autogol') return null;
  const pool = teamId ? catalogPlayers.filter(p => String(p.teamId) === String(teamId)) : catalogPlayers;
  const exactName = pool.filter(p => normalizeKey(p.name) === cleanName);
  if (exactName.length === 1) return exactName[0];
  const surnameMatches = pool.filter(p => {
    const tokens = normalizeKey(p.name).split(' ');
    return tokens.includes(cleanName) || normalizeKey(p.name).endsWith(cleanName);
  });
  return surnameMatches.length === 1 ? surnameMatches[0] : null;
}

export function mapOfficialStatusBadge(rawStatus) {
  const upper = stripTags(rawStatus).toUpperCase();
  if (upper === 'TERMINATA' || upper === 'FINALE' || upper === 'A TAVOLINO') return 'final';
  if (upper === 'IN CORSO' || upper === 'LIVE' || upper === 'INTERVALLO') return 'live';
  if (upper === 'DA GIOCARE' || upper === 'PROGRAMMATA') return 'scheduled';
  if (upper === 'RINVIATA') return 'postponed';
  if (upper === 'SOSPESA') return 'suspended';
  return 'unverified';
}

export function officialStatusLabel(status, rawStatus = '') {
  if (status === 'final' && /A\s+TAVOLINO/i.test(rawStatus)) return 'A tavolino';
  switch (status) {
    case 'final': return 'Terminata';
    case 'live': return 'In corso';
    case 'scheduled': return 'Programmata';
    case 'postponed': return 'Rinviata';
    case 'suspended': return 'Sospesa';
    default: return 'Da verificare';
  }
}

function extractTeamIdFromImg(blockHtml) {
  const m = String(blockHtml || '').match(/Teams\/\d+\/(\d+)\.(?:png|jpg|jpeg|webp)/i);
  return m ? m[1] : '';
}

function extractImgUrl(blockHtml) {
  const m = String(blockHtml || '').match(/<img[^>]+src=["']([^"']+)["']/i);
  return m ? decodeHtml(m[1]) : '';
}

export function parseSerieARoundHtml(htmlText, roundNumber, catalogTeams = []) {
  const rNum = Number(roundNumber);
  const leg = rNum <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno';
  const htmlStr = String(htmlText || '');
  const tcmdStart = htmlStr.indexOf('id="tcmd-');
  const slice = tcmdStart !== -1 ? htmlStr.slice(tcmdStart, tcmdStart + 65000) : htmlStr;
  const endSection = slice.indexOf('</section>');
  const body = endSection !== -1 ? slice.slice(0, endSection) : slice;

  // Tokenize sectionTitle dates and .rowg match blocks in document order
  const tokenRegex = /<div class="sectionTitle bg-white">([\s\S]*?)<\/div>|<div class="rowg">([\s\S]*?)<div class="text-end"><a class="btnmatch" href="([^"]+)"[^>]*>[\s\S]*?<\/a><\/div>\s*<\/div>/gi;
  let currentDateLabel = '';
  const matches = [];
  let match;
  while ((match = tokenRegex.exec(body)) !== null) {
    if (match[1] !== undefined) {
      currentDateLabel = stripTags(match[1]);
      continue;
    }
    const rowHtml = match[2] || '';
    const detailUrl = decodeHtml(match[3] || '');
    const idMatch = detailUrl.match(/[?&]match_id=([^&]+)/i);
    const matchId = idMatch ? decodeURIComponent(idMatch[1]) : `${rNum}.${matches.length + 1}_IT.K.A.SA`;
    const timeMatch = rowHtml.match(/<span class="time"[^>]*>([\s\S]*?)<\/span>/i);
    const timeLabel = stripTags(timeMatch ? timeMatch[1] : '');

    const teamBlocks = [...rowHtml.matchAll(/<div class="team">([\s\S]*?)<\/div>/gi)];
    if (teamBlocks.length < 2) continue;
    const homeBlock = teamBlocks[0][1];
    const awayBlock = teamBlocks[1][1];
    const homeOfficialName = stripTags((homeBlock.match(/<a class="name[^>]*>([\s\S]*?)<\/a>/i) || [])[1] || homeBlock);
    const awayOfficialName = stripTags((awayBlock.match(/<a class="name[^>]*>([\s\S]*?)<\/a>/i) || [])[1] || awayBlock);
    const homeIdHint = extractTeamIdFromImg(homeBlock);
    const awayIdHint = extractTeamIdFromImg(awayBlock);
    const homeCatalog = matchCatalogTeam(homeOfficialName, homeIdHint, catalogTeams);
    const awayCatalog = matchCatalogTeam(awayOfficialName, awayIdHint, catalogTeams);

    const scoreMatch = rowHtml.match(/<span class="score([^"]*)">([\s\S]*?)<\/span>/i);
    const scoreClasses = scoreMatch ? scoreMatch[1] : '';
    const rawScore = stripTags(scoreMatch ? scoreMatch[2] : '');
    const nums = rawScore.match(/^(\d+)\s*[-–:]\s*(\d+)$/);
    const isListSuccess = /\bbg-success\b/i.test(scoreClasses);
    const isListDark = /\bbg-dark\b/i.test(scoreClasses);
    const isListSecondary = /\bbg-secondary\b/i.test(scoreClasses);
    const isPlaceholderZeroZero = Boolean(nums && Number(nums[1]) === 0 && Number(nums[2]) === 0 && !isListSuccess && !isListDark);

    const dt = parseItalianMatchDateTime(currentDateLabel, timeLabel);
    matches.push({
      matchId,
      roundId: String(rNum),
      roundNumber: rNum,
      leg,
      dateLabel: currentDateLabel,
      timeLabel,
      kickoffIso: dt.iso,
      dateText: dt.dateText,
      timeText: dt.timeText,
      homeTeamId: homeCatalog ? String(homeCatalog.id) : (homeIdHint || ''),
      homeTeamName: homeCatalog ? homeCatalog.name : homeOfficialName,
      homeOfficialName,
      homeLogo: homeCatalog?.logo || extractImgUrl(homeBlock),
      homeMatchedCatalog: Boolean(homeCatalog),
      awayTeamId: awayCatalog ? String(awayCatalog.id) : (awayIdHint || ''),
      awayTeamName: awayCatalog ? awayCatalog.name : awayOfficialName,
      awayOfficialName,
      awayLogo: awayCatalog?.logo || extractImgUrl(awayBlock),
      awayMatchedCatalog: Boolean(awayCatalog),
      // Never auto-promote 0-0 or list score to final without /partita/ verification
      status: isListSecondary || isPlaceholderZeroZero ? 'scheduled' : 'unverified',
      listStatusHint: isListSuccess ? 'bg-success' : isListDark ? 'bg-dark' : isListSecondary ? 'bg-secondary' : 'unknown',
      provisionalHomeScore: nums ? Number(nums[1]) : null,
      provisionalAwayScore: nums ? Number(nums[2]) : null,
      homeScore: null,
      awayScore: null,
      sourceUrl: detailUrl || OFFICIAL_URLS.matchUrl(matchId),
      verifiedFromDetail: false,
      isAdminOverride: false
    });
  }
  return {
    roundId: String(rNum),
    roundNumber: rNum,
    leg,
    sourceUrl: OFFICIAL_URLS.roundUrl(rNum),
    matches
  };
}

export function parseSerieAStandingsHtml(htmlText, catalogTeams = []) {
  const htmlStr = String(htmlText || '');
  const tableMatch = htmlStr.match(/<table[^>]*class="[^"]*table-light[^"]*"[^>]*>([\s\S]*?)<\/table>/i);
  if (!tableMatch) return [];
  const tbodyMatch = tableMatch[1].match(/<tbody>([\s\S]*?)<\/tbody>/i);
  const rowsHtml = tbodyMatch ? tbodyMatch[1] : tableMatch[1];
  const rows = [...rowsHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const standings = [];
  for (const row of rows) {
    const cells = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => c[1]);
    if (cells.length < 9) continue;
    const teamCell = cells[1];
    const posBadge = teamCell.match(/<span class="pos_rnkg"[^>]*>(\d+)<\/span>/i);
    const plainCellZero = stripTags(cells[0]);
    const rank = posBadge ? Number(posBadge[1]) : (plainCellZero ? Number(plainCellZero) : NaN);
    if (!Number.isFinite(rank) || rank <= 0) continue;
    const teamAnchor = teamCell.match(/<a[^>]*>([\s\S]*?)<\/a>/i);
    const officialTeamName = stripTags(
      teamAnchor ? teamAnchor[1] : teamCell.replace(/<span class="pos_rnkg"[^>]*>[\s\S]*?<\/span>/gi, '')
    );
    const zoneMatch = row[1].match(/rk--([a-z0-9_-]+)/i);
    const zone = zoneMatch ? zoneMatch[1].toLowerCase() : '';
    const idHint = extractTeamIdFromImg(teamCell);
    const catalogTeam = matchCatalogTeam(officialTeamName, idHint, catalogTeams);
    const pts = Number(stripTags(cells[2]));
    const played = Number(stripTags(cells[3]));
    const wins = Number(stripTags(cells[4]));
    const draws = Number(stripTags(cells[5]));
    const losses = Number(stripTags(cells[6]));
    const goalsFor = Number(stripTags(cells[7]));
    const goalsAgainst = Number(stripTags(cells[8]));
    const goalDiff = cells[9] !== undefined ? Number(stripTags(cells[9])) : (goalsFor - goalsAgainst);
    if (!Number.isFinite(pts) || !Number.isFinite(played)) continue;
    standings.push({
      rank,
      zone,
      teamId: catalogTeam ? String(catalogTeam.id) : (idHint || ''),
      teamName: catalogTeam ? catalogTeam.name : officialTeamName,
      officialTeamName,
      matchedCatalog: Boolean(catalogTeam),
      logo: catalogTeam?.logo || extractImgUrl(teamCell),
      points: pts,
      played,
      wins,
      draws,
      losses,
      goalsFor,
      goalsAgainst,
      goalDiff
    });
  }
  return standings.sort((a, b) => a.rank - b.rank || b.points - a.points);
}

function parseTimelineEvents(cardSlice, homeTeamId, awayTeamId, catalogPlayers) {
  const tlMatch = cardSlice.match(/<ul class="tc-timeline">([\s\S]*?)<\/ul>/i);
  if (!tlMatch) return [];
  const items = [...tlMatch[1].matchAll(/<li class="tc-tl-item\s+(home|away)">([\s\S]*?)<\/li>/gi)];
  const events = [];
  for (const item of items) {
    const side = item[1].toLowerCase();
    const block = item[2];
    const titleMatch = block.match(/<div class="tc-tl-title">([\s\S]*?)<\/div>/i);
    if (!titleMatch) continue;
    const titleHtml = titleMatch[1];
    const titleText = stripTags(titleHtml);
    let type = null;
    if (/Autogol/i.test(titleText)) type = 'ownGoal';
    else if (/Pallone/i.test(titleHtml) || /⚽/.test(titleText)) type = 'goal';
    else if (/🟨/.test(titleHtml) || /ammoniz|giallo/i.test(titleHtml)) type = 'yellow';
    else if (/🟥/.test(titleHtml) || /espuls|rosso/i.test(titleHtml)) type = 'red';
    if (!type) continue;

    const period = stripTags((block.match(/<span class="tc-tl-period">([\s\S]*?)<\/span>/i) || [])[1] || '');
    const minute = stripTags((block.match(/<span class="tc-tl-minute">([\s\S]*?)<\/span>/i) || [])[1] || '');
    const playerLinkMatch = titleHtml.match(/player_id=(\d+)[^"]*team_id=(\d+)/i);
    const officialPlayerId = playerLinkMatch ? playerLinkMatch[1] : '';
    const officialTeamId = playerLinkMatch ? playerLinkMatch[2] : (side === 'home' ? homeTeamId : awayTeamId);
    const strongName = stripTags((titleHtml.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i) || [])[1] || '');
    const playerName = strongName || titleText.replace(/^[—\-\s]+/, '').trim();
    const catalogPlayer = type === 'ownGoal'
      ? null
      : matchCatalogPlayer(playerName, officialPlayerId, officialTeamId, catalogPlayers);

    events.push({
      type,
      side,
      teamId: officialTeamId || '',
      officialPlayerId,
      catalogPlayerId: catalogPlayer ? String(catalogPlayer.id) : null,
      playerName: catalogPlayer ? catalogPlayer.name : playerName,
      officialPlayerName: playerName,
      period,
      minute
    });
  }
  return events;
}

function parseScorersFallback(cardSlice, sideClass, teamId, catalogPlayers) {
  const regex = new RegExp(`<div class="${sideClass}">([\\s\\S]*?)<\\/div>`, 'i');
  const box = cardSlice.match(regex);
  if (!box) return [];
  const items = [...box[1].matchAll(/<li class="tc-scorer">([\s\S]*?)<\/li>/gi)];
  const list = [];
  for (const item of items) {
    const htmlItem = item[1];
    const strongName = stripTags((htmlItem.match(/<strong>([\s\S]*?)<\/strong>/i) || [])[1] || '');
    if (!strongName) continue;
    const isOwnGoal = /^autogol$/i.test(strongName);
    const minutesText = stripTags((htmlItem.match(/<span class="tc-muted">([\s\S]*?)<\/span>/i) || [])[1] || '');
    const pMatch = htmlItem.match(/player_id=(\d+)[^"]*team_id=(\d+)/i);
    const officialPlayerId = pMatch ? pMatch[1] : '';
    const tid = pMatch ? pMatch[2] : teamId;
    const catalogPlayer = isOwnGoal ? null : matchCatalogPlayer(strongName, officialPlayerId, tid, catalogPlayers);
    const minutes = minutesText.split(',').map(s => s.trim()).filter(Boolean);
    for (const min of (minutes.length ? minutes : [''])) {
      list.push({
        type: isOwnGoal ? 'ownGoal' : 'goal',
        side: sideClass === 'tc-scorers-left' ? 'home' : 'away',
        teamId: tid || '',
        officialPlayerId,
        catalogPlayerId: catalogPlayer ? String(catalogPlayer.id) : null,
        playerName: catalogPlayer ? catalogPlayer.name : strongName,
        officialPlayerName: strongName,
        period: '',
        minute: min
      });
    }
  }
  return list;
}

export function parseSerieAMatchDetailHtml(htmlText, matchId, sourceUrl, catalogTeams = [], catalogPlayers = []) {
  const htmlStr = String(htmlText || '');
  const headerIdx = htmlStr.indexOf('<div class="tc-header">');
  if (headerIdx === -1) return null;
  const startIdx = Math.max(0, htmlStr.lastIndexOf('<div class="tc-card">', headerIdx));
  const endMarker = htmlStr.indexOf('<div class="tc-columns">', startIdx);
  const cardSlice = htmlStr.slice(startIdx, endMarker !== -1 ? endMarker : startIdx + 30000);

  const teamBlocks = [...cardSlice.matchAll(/<div class="tc-team">([\s\S]*?)<\/div>/gi)];
  const homeBlock = teamBlocks[0]?.[1] || '';
  const awayBlock = teamBlocks[1]?.[1] || '';
  const homeOfficialName = stripTags((homeBlock.match(/<span class="name">([\s\S]*?)<\/span>/i) || [])[1] || homeBlock);
  const awayOfficialName = stripTags((awayBlock.match(/<span class="name">([\s\S]*?)<\/span>/i) || [])[1] || awayBlock);
  const homeIdHint = extractTeamIdFromImg(homeBlock);
  const awayIdHint = extractTeamIdFromImg(awayBlock);
  const homeCatalog = matchCatalogTeam(homeOfficialName, homeIdHint, catalogTeams);
  const awayCatalog = matchCatalogTeam(awayOfficialName, awayIdHint, catalogTeams);

  const rawScore = stripTags((cardSlice.match(/<div class="tc-score">([\s\S]*?)<\/div>/i) || [])[1] || '');
  const scoreNums = rawScore.match(/^(\d+)\s*[-–:]\s*(\d+)$/);

  const metaIdx = cardSlice.indexOf('<div class="tc-meta">');
  const rawMetaArea = metaIdx !== -1 ? cardSlice.slice(metaIdx, metaIdx + 4000) : cardSlice;
  const metaSansTv = rawMetaArea.replace(/<div class="tc-tv-row">[\s\S]*?<\/div>/gi, '');
  const metaEndCandidates = [
    metaSansTv.indexOf('<div class="tc-scorers-row">'),
    metaSansTv.indexOf('</div>'),
    metaSansTv.indexOf('<div class="tc-card')
  ].filter(i => i > 0);
  const metaHtml = metaEndCandidates.length ? metaSansTv.slice(0, Math.min(...metaEndCandidates)) : metaSansTv;
  const badgeMatch = metaHtml.match(/<span class="badge event-status[^>]*>([\s\S]*?)<\/span>/i);
  const rawStatus = badgeMatch ? stripTags(badgeMatch[1]) : '';
  const status = mapOfficialStatusBadge(rawStatus);

  // Critical rule: NEVER treat 0-0 or unverified badge as final score
  const allowScore = status === 'final' || status === 'live';
  const homeScore = allowScore && scoreNums ? Number(scoreNums[1]) : null;
  const awayScore = allowScore && scoreNums ? Number(scoreNums[2]) : null;

  const metaClean = stripTags(metaHtml);
  const roundMatch = metaClean.match(/Giornata\s+(\d+)/i);
  const roundNumber = roundMatch ? Number(roundMatch[1]) : null;
  const dtMatch = metaClean.match(/(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})/);
  const dt = dtMatch ? parseItalianMatchDateTime(`${dtMatch[1]} ${dtMatch[2]}`, dtMatch[2]) : {iso: null, dateText: '', timeText: ''};
  const arenaParts = metaClean.split('·').map(p => p.trim()).filter(Boolean);
  const arena = arenaParts.length >= 4 ? arenaParts.slice(3).join(' · ') : '';

  let events = [];
  if (allowScore) {
    events = parseTimelineEvents(cardSlice, homeCatalog?.id || homeIdHint, awayCatalog?.id || awayIdHint, catalogPlayers);
    if (!events.length) {
      events = [
        ...parseScorersFallback(cardSlice, 'tc-scorers-left', homeCatalog?.id || homeIdHint, catalogPlayers),
        ...parseScorersFallback(cardSlice, 'tc-scorers-right', awayCatalog?.id || awayIdHint, catalogPlayers)
      ];
    }
  }

  return {
    matchId: String(matchId || ''),
    roundId: roundNumber ? String(roundNumber) : '',
    roundNumber,
    leg: roundNumber ? (roundNumber <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno') : '',
    homeTeamId: homeCatalog ? String(homeCatalog.id) : homeIdHint,
    homeTeamName: homeCatalog ? homeCatalog.name : homeOfficialName,
    homeOfficialName,
    homeLogo: homeCatalog?.logo || extractImgUrl(homeBlock),
    awayTeamId: awayCatalog ? String(awayCatalog.id) : awayIdHint,
    awayTeamName: awayCatalog ? awayCatalog.name : awayOfficialName,
    awayOfficialName,
    awayLogo: awayCatalog?.logo || extractImgUrl(awayBlock),
    status,
    officialStatusText: rawStatus || officialStatusLabel(status, rawStatus),
    homeScore,
    awayScore,
    kickoffIso: dt.iso,
    dateText: dt.dateText,
    timeText: dt.timeText,
    arena,
    events,
    sourceUrl: sourceUrl || OFFICIAL_URLS.matchUrl(matchId),
    verifiedFromDetail: true,
    isAdminOverride: false
  };
}

export function normalizeAdminMatchToOfficial(adminMatch, catalogTeams = []) {
  const rNum = Number(adminMatch?.roundId || 0);
  const homeCat = matchCatalogTeam(adminMatch?.homeTeamName, adminMatch?.homeTeamId, catalogTeams);
  const awayCat = matchCatalogTeam(adminMatch?.awayTeamName, adminMatch?.awayTeamId, catalogTeams);
  const kDate = adminMatch?.kickoffAt?.toDate ? adminMatch.kickoffAt.toDate() : (adminMatch?.kickoffAt ? new Date(adminMatch.kickoffAt) : null);
  const validDate = kDate && Number.isFinite(kDate.getTime()) ? kDate : null;
  const status = ['scheduled', 'live', 'final', 'postponed', 'suspended'].includes(adminMatch?.status)
    ? adminMatch.status
    : 'unverified';
  const showScore = status === 'final' || status === 'live';
  return {
    firestoreId: adminMatch.id || '',
    matchId: adminMatch.id || `${rNum}_${adminMatch.homeTeamId}_${adminMatch.awayTeamId}`,
    roundId: String(adminMatch.roundId),
    roundNumber: rNum,
    leg: rNum <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno',
    homeTeamId: String(homeCat?.id || adminMatch.homeTeamId || ''),
    homeTeamName: homeCat?.name || adminMatch.homeTeamName || '',
    homeOfficialName: adminMatch.homeTeamName || homeCat?.name || '',
    homeLogo: homeCat?.logo || '',
    awayTeamId: String(awayCat?.id || adminMatch.awayTeamId || ''),
    awayTeamName: awayCat?.name || adminMatch.awayTeamName || '',
    awayOfficialName: adminMatch.awayTeamName || awayCat?.name || '',
    awayLogo: awayCat?.logo || '',
    status,
    officialStatusText: `${officialStatusLabel(status)} · Convalida ADMIN`,
    homeScore: showScore && adminMatch.homeScore != null ? Number(adminMatch.homeScore) : null,
    awayScore: showScore && adminMatch.awayScore != null ? Number(adminMatch.awayScore) : null,
    kickoffIso: validDate ? validDate.toISOString() : null,
    dateText: validDate ? validDate.toLocaleDateString('it-IT', {timeZone: ROME_TIME_ZONE}) : '',
    timeText: validDate ? validDate.toLocaleTimeString('it-IT', {timeZone: ROME_TIME_ZONE, hour: '2-digit', minute: '2-digit'}) : '',
    arena: '',
    sourceUrl: adminMatch.sourceUrl || '',
    validatedBy: adminMatch.validatedBy || 'Admin verificato',
    validatedAt: adminMatch.validatedAt || adminMatch.updatedAt || null,
    verifiedFromDetail: true,
    isAdminOverride: true
  };
}

export function mergeOfficialAndAdminMatches(officialMatches = [], adminMatches = [], catalogTeams = []) {
  const normalizedAdmins = (adminMatches || []).map(m => normalizeAdminMatchToOfficial(m, catalogTeams));
  const merged = [];
  const consumedAdminIds = new Set();

  for (const off of officialMatches || []) {
    const adminOverride = normalizedAdmins.find(adm =>
      String(adm.roundId) === String(off.roundId)
      && adm.homeTeamId && off.homeTeamId && adm.homeTeamId === off.homeTeamId
      && adm.awayTeamId && off.awayTeamId && adm.awayTeamId === off.awayTeamId
    );
    if (adminOverride) {
      consumedAdminIds.add(adminOverride.matchId);
      merged.push({
        ...off,
        ...adminOverride,
        matchId: off.matchId || adminOverride.matchId,
        events: off.events || [],
        sourceUrl: adminOverride.sourceUrl || off.sourceUrl,
        officialSourceUrl: off.sourceUrl,
        isAdminOverride: true
      });
    } else {
      merged.push(off);
    }
  }
  for (const adm of normalizedAdmins) {
    if (!consumedAdminIds.has(adm.matchId)) merged.push(adm);
  }
  return merged.sort((a, b) => {
    const da = parseKickoffTimestampMs(a.kickoffIso) || 0;
    const db = parseKickoffTimestampMs(b.kickoffIso) || 0;
    return da - db || String(a.homeTeamName).localeCompare(String(b.homeTeamName), 'it');
  });
}

export function computeOfficialStandingsFromMatches(allMatches = [], catalogTeams = []) {
  const table = new Map();
  for (const team of catalogTeams || []) {
    table.set(String(team.id), {
      teamId: String(team.id),
      teamName: team.name,
      officialTeamName: team.name,
      matchedCatalog: true,
      logo: team.logo || '',
      points: 0,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDiff: 0
    });
  }
  for (const m of allMatches || []) {
    if (m.status !== 'final' || m.homeScore == null || m.awayScore == null) continue;
    const hs = Number(m.homeScore);
    const as = Number(m.awayScore);
    if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
    const home = table.get(String(m.homeTeamId));
    const away = table.get(String(m.awayTeamId));
    if (!home || !away) continue;
    home.played += 1;
    away.played += 1;
    home.goalsFor += hs;
    home.goalsAgainst += as;
    away.goalsFor += as;
    away.goalsAgainst += hs;
    if (hs > as) {
      home.wins += 1;
      home.points += 3;
      away.losses += 1;
    } else if (as > hs) {
      away.wins += 1;
      away.points += 3;
      home.losses += 1;
    } else {
      home.draws += 1;
      away.draws += 1;
      home.points += 1;
      away.points += 1;
    }
    home.goalDiff = home.goalsFor - home.goalsAgainst;
    away.goalDiff = away.goalsFor - away.goalsAgainst;
  }
  return [...table.values()]
    .sort((a, b) =>
      b.points - a.points
      || b.goalDiff - a.goalDiff
      || b.goalsFor - a.goalsFor
      || b.wins - a.wins
      || a.teamName.localeCompare(b.teamName, 'it')
    )
    .map((row, idx) => ({rank: idx + 1, ...row}));
}
