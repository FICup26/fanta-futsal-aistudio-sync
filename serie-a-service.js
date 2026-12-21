import {
  OFFICIAL_URLS,
  SERIE_A_TOTAL_ROUNDS,
  computeOfficialRoundKickoffSummary,
  officialStatusLabel,
  parseKickoffTimestampMs,
  parseSerieAMatchDetailHtml,
  parseSerieARoundHtml,
  parseSerieAStandingsHtml
} from './serie-a-parser.js';

export const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;
const FINAL_MATCH_TTL_MS = 6 * 60 * 60 * 1000;

export function createSerieAService({
  fetchImpl = globalThis.fetch,
  snapshot = null,
  catalogTeams = [],
  catalogPlayers = [],
  ttlMs = DEFAULT_CACHE_TTL_MS,
  nowFn = () => Date.now(),
  timeoutMs = 9000,
  verifyConcurrency = 5
} = {}) {
  let overviewCache = null;
  const roundCache = new Map();
  const matchCache = new Map();
  const inFlight = new Map();

  async function fetchHtml(url) {
    if (typeof fetchImpl !== 'function') {
      throw new Error('Fetch non disponibile in questo runtime.');
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'User-Agent': 'FICUP-FantaFutsal/1.0 (+https://divisionecalcioa5.it/serie-a/)'
        },
        signal: controller?.signal
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} da divisionecalcioa5.it`);
      }
      return await response.text();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function withSingleFlight(key, task) {
    if (inFlight.has(key)) return inFlight.get(key);
    const promise = Promise.resolve().then(task).finally(() => {
      inFlight.delete(key);
    });
    inFlight.set(key, promise);
    return promise;
  }

  function detectSelectedRound(htmlText) {
    const m = String(htmlText || '').match(/<option[^>]+selected[^>]*>\s*(?:Giornata\s*)?(\d+)/i);
    if (m) {
      const n = Number(m[1]);
      if (n >= 1 && n <= SERIE_A_TOTAL_ROUNDS) return n;
    }
    return Number(snapshot?.currentRound) || 13;
  }

  function buildSourcesMeta() {
    return {
      serieA: OFFICIAL_URLS.serieA,
      matches: OFFICIAL_URLS.matches,
      pdf: OFFICIAL_URLS.pdf
    };
  }

  async function getMatchDetail(matchId, {forceRefresh = false} = {}) {
    const cleanId = String(matchId || '').trim();
    if (!/^[A-Za-z0-9._-]{2,64}$/.test(cleanId)) {
      throw new Error('Identificativo partita non valido.');
    }
    const now = nowFn();
    const cached = matchCache.get(cleanId);
    if (!forceRefresh && cached && cached.expiresAt > now) {
      return {...cached.data, cacheHit: true, sourceStatus: 'live-cache'};
    }

    return withSingleFlight(`match:${cleanId}:${forceRefresh ? '1' : '0'}`, async () => {
      try {
        const url = OFFICIAL_URLS.matchUrl(cleanId);
        const html = await fetchHtml(url);
        const parsed = parseSerieAMatchDetailHtml(html, cleanId, url, catalogTeams, catalogPlayers);
        if (!parsed) {
          throw new Error('Tabellino ufficiale non presente nella risposta sorgente.');
        }
        const entryTtl = parsed.status === 'final' ? Math.max(ttlMs, FINAL_MATCH_TTL_MS) : ttlMs;
        const payload = {
          ...parsed,
          fetchedAt: new Date(nowFn()).toISOString()
        };
        matchCache.set(cleanId, {
          data: payload,
          fetchedAt: nowFn(),
          expiresAt: nowFn() + entryTtl
        });
        return {...payload, cacheHit: false, sourceStatus: 'live'};
      } catch (error) {
        if (cached) {
          return {
            ...cached.data,
            cacheHit: true,
            sourceStatus: 'stale-cache',
            sourceWarning: error?.message || 'Fonte temporaneamente non raggiungibile.'
          };
        }
        const snapDetail = snapshot?.matchDetails?.[cleanId];
        if (snapDetail) {
          return {
            ...snapDetail,
            fetchedAt: snapshot.fetchedAt,
            cacheHit: false,
            sourceStatus: 'snapshot-fallback',
            sourceWarning: error?.message || 'Fonte temporaneamente non raggiungibile.'
          };
        }
        for (const rMatches of Object.values(snapshot?.rounds || {})) {
          const base = (rMatches || []).find(item => item.matchId === cleanId);
          if (base) {
            return {
              ...base,
              events: [],
              fetchedAt: snapshot.fetchedAt,
              cacheHit: false,
              sourceStatus: 'snapshot-fallback',
              sourceWarning: error?.message || 'Fonte temporaneamente non raggiungibile.'
            };
          }
        }
        throw error;
      }
    });
  }

  function needsDetailVerification(match) {
    if (!match) return false;
    if (match.listStatusHint === 'bg-success' || match.listStatusHint === 'bg-dark') return true;
    if (match.listStatusHint === 'unknown') return true;
    if (match.kickoffIso) {
      const kickoffMs = parseKickoffTimestampMs(match.kickoffIso);
      if (Number.isFinite(kickoffMs) && kickoffMs <= nowFn() + 30 * 60 * 1000) return true;
    }
    return false;
  }

  async function verifyRoundMatches(matches, {forceRefresh = false} = {}) {
    const targets = matches.filter(needsDetailVerification);
    if (!targets.length) return matches;
    let cursor = 0;
    const workers = Array.from({length: Math.min(verifyConcurrency, targets.length)}, async () => {
      while (cursor < targets.length) {
        const m = targets[cursor++];
        try {
          const detail = await getMatchDetail(m.matchId, {forceRefresh});
          if (detail) {
            m.status = detail.status;
            m.officialStatusText = detail.officialStatusText || officialStatusLabel(detail.status);
            m.homeScore = detail.homeScore;
            m.awayScore = detail.awayScore;
            m.arena = detail.arena || m.arena || '';
            if (detail.kickoffIso) m.kickoffIso = detail.kickoffIso;
            if (detail.dateText) m.dateText = detail.dateText;
            if (detail.timeText) m.timeText = detail.timeText;
            m.verifiedFromDetail = detail.verifiedFromDetail !== false;
            m.eventCount = Array.isArray(detail.events) ? detail.events.length : 0;
          }
        } catch {
          // Leave unverified rather than promoting provisional list score
          m.status = 'unverified';
          m.officialStatusText = 'Da verificare';
          m.homeScore = null;
          m.awayScore = null;
          m.verifiedFromDetail = false;
        }
      }
    });
    await Promise.all(workers);
    return matches;
  }

  async function getRound(roundNumber, {forceRefresh = false, verify = true} = {}) {
    const rNum = Number(roundNumber);
    if (!Number.isInteger(rNum) || rNum < 1 || rNum > SERIE_A_TOTAL_ROUNDS) {
      throw new Error(`Giornata non valida (atteso 1–${SERIE_A_TOTAL_ROUNDS}).`);
    }
    const now = nowFn();
    const cached = roundCache.get(rNum);
    if (!forceRefresh && cached && cached.expiresAt > now) {
      return {...cached.data, cacheHit: true, sourceStatus: 'live-cache'};
    }

    return withSingleFlight(`round:${rNum}:${verify ? 'v' : 'n'}:${forceRefresh ? '1' : '0'}`, async () => {
      try {
        const html = await fetchHtml(OFFICIAL_URLS.roundUrl(rNum));
        const parsed = parseSerieARoundHtml(html, rNum, catalogTeams);
        if (!parsed.matches.length) {
          throw new Error(`Nessuna partita estratta per la giornata ${rNum}.`);
        }
        if (verify) {
          await verifyRoundMatches(parsed.matches, {forceRefresh});
        }
        const payload = {
          ...parsed,
          firstKickoff: computeOfficialRoundKickoffSummary(parsed.matches, rNum),
          totalRounds: SERIE_A_TOTAL_ROUNDS,
          sources: buildSourcesMeta(),
          fetchedAt: new Date(nowFn()).toISOString()
        };
        roundCache.set(rNum, {
          data: payload,
          fetchedAt: nowFn(),
          expiresAt: nowFn() + ttlMs
        });
        return {...payload, cacheHit: false, sourceStatus: 'live'};
      } catch (error) {
        if (cached) {
          return {
            ...cached.data,
            cacheHit: true,
            sourceStatus: 'stale-cache',
            sourceWarning: error?.message || 'Fonte temporaneamente non raggiungibile.'
          };
        }
        const snapMatches = snapshot?.rounds?.[String(rNum)];
        if (Array.isArray(snapMatches) && snapMatches.length) {
          const normalizedMatches = snapMatches.map(item => {
            const ms = parseKickoffTimestampMs(item.kickoffIso);
            return {
              ...item,
              kickoffIso: ms != null ? new Date(ms).toISOString() : item.kickoffIso
            };
          });
          return {
            roundId: String(rNum),
            roundNumber: rNum,
            leg: rNum <= 13 ? 'Andata' : 'Ritorno',
            sourceUrl: OFFICIAL_URLS.roundUrl(rNum),
            totalRounds: SERIE_A_TOTAL_ROUNDS,
            sources: buildSourcesMeta(),
            matches: normalizedMatches,
            firstKickoff: computeOfficialRoundKickoffSummary(normalizedMatches, rNum),
            fetchedAt: snapshot.fetchedAt,
            cacheHit: false,
            sourceStatus: 'snapshot-fallback',
            sourceWarning: error?.message || 'Fonte temporaneamente non raggiungibile.'
          };
        }
        throw error;
      }
    });
  }

  async function getOverview({forceRefresh = false} = {}) {
    const now = nowFn();
    if (!forceRefresh && overviewCache && overviewCache.expiresAt > now) {
      return {...overviewCache.data, cacheHit: true, sourceStatus: 'live-cache'};
    }

    return withSingleFlight(`overview:${forceRefresh ? '1' : '0'}`, async () => {
      try {
        const html = await fetchHtml(OFFICIAL_URLS.serieA);
        const standings = parseSerieAStandingsHtml(html, catalogTeams);
        if (!standings.length) {
          throw new Error('Classifica Serie A non trovata nella risposta sorgente.');
        }
        const currentRound = detectSelectedRound(html);
        const payload = {
          season: '2026-27',
          totalRounds: SERIE_A_TOTAL_ROUNDS,
          currentRound,
          standings,
          sources: buildSourcesMeta(),
          fetchedAt: new Date(nowFn()).toISOString()
        };
        overviewCache = {
          data: payload,
          fetchedAt: nowFn(),
          expiresAt: nowFn() + ttlMs
        };
        return {...payload, cacheHit: false, sourceStatus: 'live'};
      } catch (error) {
        if (overviewCache) {
          return {
            ...overviewCache.data,
            cacheHit: true,
            sourceStatus: 'stale-cache',
            sourceWarning: error?.message || 'Fonte temporaneamente non raggiungibile.'
          };
        }
        if (snapshot?.standings?.length) {
          return {
            season: snapshot.season || '2026-27',
            totalRounds: snapshot.totalRounds || SERIE_A_TOTAL_ROUNDS,
            currentRound: snapshot.currentRound || 13,
            standings: snapshot.standings.map(row => ({...row})),
            sources: buildSourcesMeta(),
            fetchedAt: snapshot.fetchedAt,
            cacheHit: false,
            sourceStatus: 'snapshot-fallback',
            sourceWarning: error?.message || 'Fonte temporaneamente non raggiungibile.'
          };
        }
        throw error;
      }
    });
  }

  return {
    getOverview,
    getRound,
    getMatchDetail
  };
}
