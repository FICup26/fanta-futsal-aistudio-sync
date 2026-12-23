import officialGoals from './official-goals-data.js';
import serieASnapshot from './serie-a-snapshot-data.js';
import {
  OFFICIAL_URLS,
  SERIE_A_ANDATA_ROUNDS,
  SERIE_A_TOTAL_ROUNDS,
  computeOfficialRoundKickoffSummary,
  computeOfficialStandingsFromMatches,
  formatRomeDateTimeLabel,
  mergeOfficialAndAdminMatches,
  officialStatusLabel,
  parseKickoffTimestampMs,
  romeDateTimeInputToDate,
  toRomeDateTimeInputValue
} from './serie-a-parser.js';
import { firebaseConfig } from './firebase-config.js';
import {
  Timestamp, addDoc, collection, doc, getDoc, getDocs, query, runTransaction,
  serverTimestamp, setDoc, where, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  RULES, buildOfficialRoundsMetadata, computeStandings, generateLeagueH2HSchedule, isGoalkeeper,
  officialGoalsFor, playerPrice, rosterSummary, scoreLineup, validateLineup,
  validateOfficialTabellinoUrl, validateRoster, validateTrade
} from './game-rules.js';
import {uniqueCatalogPlayers} from './catalog-players.js';
import {
  archiveLeagueFlow, buildArchiveWarning, createLeagueFlow,
  isLeagueArchived, joinLeagueFlow, loadLeaguesFlow
} from './league-actions.js';
import {
  OFFICIAL_TEAM_ID,
  addLocalTeam,
  appendLocalHistory,
  createTeamsState,
  deleteLocalTeam,
  getActiveLocalTeam,
  getTeamLogoUrl,
  listAllTeams,
  renameTeamInState,
  selectActiveTeam,
  setTeamLogoInState,
  updateLocalTeam,
  validateLogoFile
} from './teams-store.js';

const CATALOG_COLLECTION = 'catalog_futsal_2026_27_snapshots';
const CATALOG_DOCUMENT = 'serie-a-2026-27';
const ADMIN_EMAIL = 'u7280500384@gmail.com';
const $ = id => document.getElementById(id);
const targetElement = event => (event?.target instanceof Element ? event.target : event?.target?.parentElement || null);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const normalize = text => String(text || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const state = {
  uid: null, email: '', displayName: '', emailVerified: false, db: null, isAdmin: false,
  players: [], playersById: new Map(), teams: [],
  roster: [], rosterComplete: false, draftRoster: [], confirmClearDraft: false,
  lineup: {starterIds: [], captainId: null},
  weekStarters: [], weekCaptain: null, slotMovOrder: [null, null, null, null], lineupMode: 'pitch', selectedBenchId: null,
  pendingInviteCode: '', pendingInviteInfo: null,
  leagues: [], leaguesLoadSeq: 0, leaguesLoading: false, leaguesLoaded: false, creatingLeague: false, joiningLeague: false, archivingLeague: false,
  selectedLeague: null, selectedLeagueLogs: [], selectedLeagueLineups: [],
  selectedLeagueScores: [], selectedLeagueAdjustments: [], selectedLeagueSchedule: null,
  selectedLeagueLineupSaved: null, activeLeagueTab: 'classifica',
  confirmRotateInvite: false, confirmRemoveMemberUid: null,
  confirmArchiveLeague: false, confirmRestoreLeague: false,
  confirmSyncKickoff: false, pendingSyncKickoffData: null,
  roundsList: [], selectedMatchesRound: String(serieASnapshot?.currentRound || 13), matches: [], matchEvents: [], matchCorrections: new Map(),
  serieAOverview: null, serieARounds: new Map(), serieADetails: new Map(), serieAAllAdminMatches: new Map(),
  matchesPhaseFilter: 'all', matchesStatusFilter: 'all', activeDetailMatchId: null, serieALoading: false,
  activeRound: null, transferCount: 0, trades: [],
  adminCorrectionRoster: [], adminMembersByLeague: new Map(),
  teamsState: null, officialTeamSnapshot: null, teamFormMode: '', activeAppView: 'home',
  loading: false, catalogLoaded: false
};

const gameStatus = $('gameAccountStatus');
const gameLoginLink = $('gameLoginLink');
const verifyEmailButton = $('verifyEmailButton');
const userPanel = $('gameUserPanel');
const rosterStateBadge = $('gameRosterStateBadge');
const budgetLabel = $('gameBudget');
const marketBudgetLabel = $('marketBudgetLabel');
const marketCreditsHint = $('marketCreditsHint');
const formationLeagueName = $('formationLeagueName');
const formationLeagueHint = $('formationLeagueHint');
const rosterSummaryBox = $('gameRosterSummary');
const rosterChecklist = $('gameRosterChecklist');
const rosterList = $('gameRosterList');
const draftReviewPanel = $('gameDraftReview');
const draftReviewList = $('gameDraftReviewList');
const draftClubBreakdown = $('gameDraftClubBreakdown');
const draftReviewStatus = $('gameDraftReviewStatus');
const commitRosterButton = $('gameCommitOfficialRoster');
const clearDraftButton = $('gameClearDraft');
const clearDraftConfirm = $('gameClearDraftConfirm');
const confirmClearDraftYes = $('gameConfirmClearDraftYes');
const confirmClearDraftNo = $('gameConfirmClearDraftNo');
const playerGrid = $('gamePlayerGrid');
const searchBox = $('gameSearch');
const teamFilter = $('gameTeamFilter');
const roleFilter = $('gameRoleFilter');
const moreButton = $('gameMore');
const leagueList = $('gameLeagueList');
const archivedLeaguesDetails = $('archivedLeaguesDetails');
const archivedLeaguesCount = $('archivedLeaguesCount');
const archivedLeagueList = $('gameArchivedLeagueList');
const leagueDetail = $('gameLeagueDetail');
const leagueArchivedBanner = $('leagueArchivedBanner');
const leagueArchivedBannerText = $('leagueArchivedBannerText');
const leagueTitle = $('gameLeagueTitle');
const leagueMeta = $('gameLeagueMeta');
const leagueInvite = $('gameLeagueInvite');
const leagueInviteCodeChip = $('gameLeagueInviteCode');
const inviteShareFeedback = $('inviteShareFeedback');
const shareLeagueWhatsapp = $('shareLeagueWhatsapp');
const copyLeagueInviteMessageBtn = $('copyLeagueInviteMessage');
const invitePreviewBanner = $('invitePreviewBanner');
const joinLeagueCodeInput = $('joinLeagueCodeInput');
const leagueTradeArchivedNote = $('leagueTradeArchivedNote');
const leagueManage = $('gameLeagueManage');
const leagueMyRoleBadge = $('gameLeagueMyRoleBadge');
const leagueOwnerControls = $('gameLeagueOwnerControls');
const leagueActionReason = $('leagueActionReason');
const renameLeagueForm = $('renameLeagueForm');
const renameLeagueInput = $('renameLeagueInput');
const renameLeagueSubmitBtn = $('renameLeagueSubmitBtn');
const rotateLeagueInviteBtn = $('rotateLeagueInviteBtn');
const rotateInviteConfirm = $('rotateInviteConfirm');
const rotateInviteConfirmYes = $('rotateInviteConfirmYes');
const rotateInviteConfirmNo = $('rotateInviteConfirmNo');
const leagueArchiveControls = $('leagueArchiveControls');
const leagueArchiveSummary = $('leagueArchiveSummary');
const archiveLeagueBtn = $('archiveLeagueBtn');
const restoreLeagueBtn = $('restoreLeagueBtn');
const archiveLeagueConfirm = $('archiveLeagueConfirm');
const archiveLeagueWarningText = $('archiveLeagueWarningText');
const archiveLeagueConfirmYes = $('archiveLeagueConfirmYes');
const archiveLeagueConfirmNo = $('archiveLeagueConfirmNo');
const restoreLeagueConfirm = $('restoreLeagueConfirm');
const restoreLeagueConfirmYes = $('restoreLeagueConfirmYes');
const restoreLeagueConfirmNo = $('restoreLeagueConfirmNo');
const leagueMembersList = $('gameLeagueMembersList');
const leagueMemberLineups = $('gameLeagueMemberLineups');
const leagueAdminLogs = $('gameLeagueAdminLogs');
const roundStatus = $('gameRoundStatus');
const pitchReadonlyBanner = $('pitchReadonlyBanner');
const lineupForm = $('gameLineupForm');
const futsalPitch = $('futsalPitch');
const lineupModePitchBtn = $('lineupModePitchBtn');
const lineupModeListBtn = $('lineupModeListBtn');
const pitchVisualMode = $('pitchVisualMode');
const pitchListMode = $('pitchListMode');
const pitchRowGk = $('pitchRowGk');
const pitchRowFixo = $('pitchRowFixo');
const pitchRowBack = $('pitchRowBack');
const pitchRowFront = $('pitchRowFront');
const pitchBenchCount = $('pitchBenchCount');
const pitchBenchList = $('pitchBenchList');
const pitchAccessibleChecklist = $('pitchAccessibleChecklist');
const weekStarters = $('gameWeekStarters');
const weekCaptain = $('gameWeekCaptain');
const lineupFeedback = $('gameLineupFeedback');
const standingsBox = $('gameStandings');
const h2hStandingsBox = $('gameH2HStandings');
const leagueCalH2HStandingsBox = $('leagueCalendarH2HStandings');
const leagueCalLeagueName = $('leagueCalendarLeagueName');
const leagueCalLeagueHint = $('leagueCalendarLeagueHint');
const leagueCalPhaseFilter = $('leagueCalendarPhaseFilter');
const leagueCalRoundFilter = $('leagueCalendarRoundFilter');
const leagueCalStatus = $('leagueCalendarStatus');
const leagueCalGrid = $('leagueCalendarGrid');
const matchesRoundSelect = $('matchesRoundSelect');
const matchesPrevRoundBtn = $('matchesPrevRoundBtn');
const matchesNextRoundBtn = $('matchesNextRoundBtn');
const matchesPhaseFilter = $('matchesPhaseFilter');
const matchesStatusFilter = $('matchesStatusFilter');
const matchesRefreshBtn = $('matchesRefreshBtn');
const serieASourceBadge = $('serieASourceBadge');
const serieASourceTimestamp = $('serieASourceTimestamp');
const matchesStatus = $('matchesStatus');
const matchesGrid = $('matchesGrid');
const matchesUnlinkedEvents = $('matchesUnlinkedEvents');
const officialStandingsSourceBadge = $('officialStandingsSourceBadge');
const officialStandingsTimestamp = $('officialStandingsTimestamp');
const officialStandingsRefreshBtn = $('officialStandingsRefreshBtn');
const officialStandingsContainer = $('officialStandingsContainer');
const matchDetailModal = $('matchDetailModal');
const matchDetailClose = $('matchDetailClose');
const matchDetailKicker = $('matchDetailKicker');
const matchDetailTitle = $('matchDetailTitle');
const matchDetailBody = $('matchDetailBody');
const gameMatchForm = $('gameMatchForm');
const matchRoundInput = $('matchRoundInput');
const matchOfficialPrefillSelect = $('matchOfficialPrefillSelect');
const matchEditSelect = $('matchEditSelect');
const matchHomeTeam = $('matchHomeTeam');
const matchAwayTeam = $('matchAwayTeam');
const matchKickoff = $('matchKickoff');
const matchStatusInput = $('matchStatus');
const matchHomeScore = $('matchHomeScore');
const matchAwayScore = $('matchAwayScore');
const matchSourceUrl = $('matchSourceUrl');
const matchCorrectionReason = $('matchCorrectionReason');
const eventMatchSelect = $('eventMatchSelect');
const adminPanel = $('gameAdminPanel');
const adminOfficialRoundCard = $('adminOfficialRoundCard');
const adminOfficialSyncBadge = $('adminOfficialSyncBadge');
const adminOfficialRoundInfo = $('adminOfficialRoundInfo');
const prefillOfficialRoundBtn = $('prefillOfficialRoundBtn');
const syncActiveRoundKickoffBtn = $('syncActiveRoundKickoffBtn');
const syncKickoffConfirm = $('syncKickoffConfirm');
const syncKickoffConfirmText = $('syncKickoffConfirmText');
const syncKickoffConfirmYes = $('syncKickoffConfirmYes');
const syncKickoffConfirmNo = $('syncKickoffConfirmNo');
const adminRoundNumberInput = $('adminRoundNumberInput');
const adminRoundKickoffInput = $('adminRoundKickoffInput');
const adminWorkflowNote = $('adminWorkflowNote');
const adminStatus = $('gameAdminStatus');
const eventForm = $('gameEventForm');
const eventPlayer = eventForm.elements.playerId;
const eventList = $('gameAdminEvents');
const lineupCorrectionForm = $('lineupCorrectionForm');
const scoreAdjustmentForm = $('scoreAdjustmentForm');
const tradeForm = $('gameTradeForm');
const tradeList = $('gameTradeList');
const tradeRecipient = $('gameTradeRecipient');
const tradeGive = $('gameTradeGive');
const tradeReceive = $('gameTradeReceive');
const swapBox = $('gameSwap');
const swapOut = $('gameSwapOut');
const swapIn = $('gameSwapIn');
const swapPreview = $('gameSwapPreview');
const swapStatus = $('gameSwapStatus');
const dashGreeting = $('dashGreeting');
const dashSubtitle = $('dashSubtitle');
const dashPrimaryCta = $('dashPrimaryCta');
const dashNextFantasyRound = $('dashNextFantasyRound');
const dashNextFantasySub = $('dashNextFantasySub');
const dashDeadline = $('dashDeadline');
const dashCountdown = $('dashCountdown');
const dashEditBtn = $('dashEditBtn');
const dashOpponentBtn = $('dashOpponentBtn');
const dashLastMatchBtn = $('dashLastMatchBtn');
const dashTeamsRowBtn = $('dashTeamsRowBtn');
const dashRosterBadge = $('dashRosterBadge');
const dashSwapsBadge = $('dashSwapsBadge');
const dashMiniTeamsLogos = $('dashMiniTeamsLogos');
const dashLineupStatus = $('dashLineupStatus');
const dashLineupSub = $('dashLineupSub');
const dashOpponent = $('dashOpponent');
const dashOpponentSub = $('dashOpponentSub');
const dashNextRealMatch = $('dashNextRealMatch');
const dashNextRealMatchSub = $('dashNextRealMatchSub');
const dashLeagueInfo = $('dashLeagueInfo');
const dashRosterInfo = $('dashRosterInfo');
const createLeagueNameInput = $('createLeagueNameInput');
const gameLeagueRoleExplain = $('gameLeagueRoleExplain');
const leagueTabsBar = $('leagueTabsBar');
const leagueParticipantsCount = $('leagueParticipantsCount');
const leagueParticipantsPublicList = $('leagueParticipantsPublicList');
const leaguePendingInvitesList = $('leaguePendingInvitesList');
const leagueCompetitionSummary = $('leagueCompetitionSummary');
const leagueCompStandingsPreview = $('leagueCompStandingsPreview');
const leagueCompCalendarPreview = $('leagueCompCalendarPreview');
const leagueCompOpenStandingsBtn = $('leagueCompOpenStandingsBtn');
const leagueTabCalendarSummary = $('leagueTabCalendarSummary');
const adminMissingChecklist = $('adminMissingChecklist');
const previewScoresBtn = $('previewScoresBtn');
const adminScorePreviewPanel = $('adminScorePreviewPanel');
const adminScorePreviewTableWrap = $('adminScorePreviewTableWrap');
const adminScoreResultBox = $('adminScoreResultBox');
const adminHistorySummaryList = $('adminHistorySummaryList');
const myTeamsBar = $('myTeamsBar');
const activeTeamMeta = $('activeTeamMeta');
const newLocalTeamBtn = $('newLocalTeamBtn');
const renameActiveTeamBtn = $('renameActiveTeamBtn');
const deleteLocalTeamBtn = $('deleteLocalTeamBtn');
const myTeamsList = $('myTeamsList');
const teamNameInlineForm = $('teamNameInlineForm');
const teamNameInlineInput = $('teamNameInlineInput');
const teamNameInlineSubmit = $('teamNameInlineSubmit');
const teamNameInlineCancel = $('teamNameInlineCancel');
const localTeamNotice = $('localTeamNotice');
const rosterCardTitle = $('rosterCardTitle');
const journeyBreadcrumb = $('journeyBreadcrumb');
const journeySteps = $('journeySteps');
const journeyNextBtn = $('journeyNextBtn');
const pitchStatusStrip = $('pitchStatusStrip');
const pitchSquadLabel = $('pitchSquadLabel');
const pitchCompletenessLabel = $('pitchCompletenessLabel');
const pitchMissingRolesLabel = $('pitchMissingRolesLabel');
const activeTeamLogo = $('activeTeamLogo');
const teamLogoFileInput = $('teamLogoFileInput');
const removeTeamLogoBtn = $('removeTeamLogoBtn');
const teamLogoFeedback = $('teamLogoFeedback');
const dashTeamLogo = $('dashTeamLogo');
const dashTeamName = $('dashTeamName');
const dashOpponentBadge = $('dashOpponentBadge');
const dashLastMatch = $('dashLastMatch');
const dashLastMatchSub = $('dashLastMatchSub');
const lineupTeamLogo = $('lineupTeamLogo');
const lineupTeamName = $('lineupTeamName');
const lineupLeagueMeta = $('lineupLeagueMeta');
const lineupRoundLabel = $('lineupRoundLabel');
const lineupCountdownPill = $('lineupCountdownPill');
const lineupOpponentLabel = $('lineupOpponentLabel');
const lineupResetBtn = $('lineupResetBtn');
const lineupClearBtn = $('lineupClearBtn');
const lineupRetryBtn = $('lineupRetryBtn');
let dashCountdownTimer = null;
let renderLimit = 30;

function safeLocalStorage() {
  try {
    return window.localStorage || null;
  } catch {
    return null;
  }
}
function activeLocalTeam() {
  return state.teamsState ? getActiveLocalTeam(state.teamsState) : null;
}
function isLocalTeamActive() {
  return Boolean(activeLocalTeam());
}
function activeTeamName() {
  const local = activeLocalTeam();
  if (local) return local.name;
  return state.teamsState?.officialName || 'Squadra principale';
}
function activeTeamLogoUrl() {
  if (!state.teamsState) return '';
  return getTeamLogoUrl(state.teamsState, state.teamsState.activeTeamId);
}
function teamInitials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'FF';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
}
function renderTeamLogoInto(node, logoUrl, name) {
  if (!node) return;
  node.replaceChildren();
  if (logoUrl) {
    const img = document.createElement('img');
    img.src = logoUrl;
    img.alt = `Logo ${name || 'squadra'}`;
    node.append(img);
  } else {
    node.textContent = teamInitials(name);
  }
}
function setLogoFeedback(message, error = false) {
  if (!teamLogoFeedback) return;
  teamLogoFeedback.hidden = !message;
  teamLogoFeedback.textContent = message || '';
  teamLogoFeedback.dataset.error = String(Boolean(error));
}
function snapshotOfficialTeamState() {
  state.officialTeamSnapshot = {
    roster: [...state.roster],
    rosterComplete: Boolean(state.rosterComplete),
    draftRoster: [...state.draftRoster],
    lineup: {
      starterIds: [...(state.lineup?.starterIds || [])],
      captainId: state.lineup?.captainId == null ? null : String(state.lineup.captainId)
    },
    weekStarters: [...state.weekStarters],
    weekCaptain: state.weekCaptain == null ? null : String(state.weekCaptain),
    slotMovOrder: Array.isArray(state.slotMovOrder) ? [...state.slotMovOrder] : [null, null, null, null],
    transferCount: Number(state.transferCount || 0),
    selectedLeagueLineupSaved: state.selectedLeagueLineupSaved
  };
}
function restoreOfficialTeamState() {
  const snap = state.officialTeamSnapshot;
  if (!snap) return;
  state.roster = [...snap.roster];
  state.rosterComplete = Boolean(snap.rosterComplete);
  state.draftRoster = [...snap.draftRoster];
  state.lineup = {
    starterIds: [...(snap.lineup?.starterIds || [])],
    captainId: snap.lineup?.captainId == null ? null : String(snap.lineup.captainId)
  };
  state.weekStarters = [...(snap.weekStarters || [])];
  state.weekCaptain = snap.weekCaptain == null ? null : String(snap.weekCaptain);
  state.slotMovOrder = Array.isArray(snap.slotMovOrder) ? [...snap.slotMovOrder] : [null, null, null, null];
  state.transferCount = Number(snap.transferCount || 0);
  state.selectedLeagueLineupSaved = snap.selectedLeagueLineupSaved;
  state.confirmClearDraft = false;
  state.selectedBenchId = null;
}
function applyLocalTeamToState(team) {
  state.roster = [...(team.roster || [])];
  state.rosterComplete = Boolean(team.rosterComplete);
  state.draftRoster = [...(team.draftRoster || [])];
  const savedLineup = team.lineup || {starterIds: [], captainId: null};
  state.lineup = {
    starterIds: [...(savedLineup.starterIds || [])],
    captainId: savedLineup.captainId == null ? null : String(savedLineup.captainId)
  };
  state.weekStarters = [...(savedLineup.starterIds || [])].filter(id => state.roster.includes(id));
  state.weekCaptain = savedLineup.captainId && state.weekStarters.includes(String(savedLineup.captainId))
    ? String(savedLineup.captainId)
    : null;
  state.slotMovOrder = Array.isArray(team.slotMovOrder) ? team.slotMovOrder.slice(0, 4) : [null, null, null, null];
  while (state.slotMovOrder.length < 4) state.slotMovOrder.push(null);
  state.transferCount = Number(team.transferCount || 0);
  state.selectedLeagueLineupSaved = Boolean(team.rosterComplete && state.weekStarters.length === 5 && state.weekCaptain);
  state.confirmClearDraft = false;
  state.selectedBenchId = null;
}
function persistCurrentLocalDraft(actionNote = '') {
  const local = activeLocalTeam();
  if (!local || !state.teamsState) return null;
  const result = updateLocalTeam(state.teamsState, local.id, draft => {
    draft.draftRoster = [...state.draftRoster];
    draft.roster = [...state.roster];
    draft.rosterComplete = Boolean(state.rosterComplete);
    draft.transferCount = Number(state.transferCount || 0);
    draft.lineup = {
      starterIds: [...(state.lineup?.starterIds || [])],
      captainId: state.lineup?.captainId == null ? null : String(state.lineup.captainId)
    };
    draft.slotMovOrder = Array.isArray(state.slotMovOrder) ? [...state.slotMovOrder] : [null, null, null, null];
    if (actionNote) draft.history = appendLocalHistory(draft, actionNote);
    return draft;
  }, {storage: safeLocalStorage()});
  state.teamsState = result.state;
  return result.team;
}
function openTeamNameForm(mode) {
  if (!teamNameInlineForm || !teamNameInlineInput) return;
  state.teamFormMode = mode;
  teamNameInlineForm.hidden = false;
  teamNameInlineInput.value = mode === 'rename' ? activeTeamName() : '';
  teamNameInlineInput.placeholder = mode === 'rename' ? 'Nuovo nome squadra' : 'Nome nuova squadra (es. Futsal Nord)';
  if (teamNameInlineSubmit) teamNameInlineSubmit.textContent = mode === 'rename' ? 'Salva nome' : 'Crea squadra';
  teamNameInlineInput.focus();
  teamNameInlineInput.select();
}
function closeTeamNameForm() {
  state.teamFormMode = '';
  if (teamNameInlineForm) teamNameInlineForm.hidden = true;
  if (teamNameInlineInput) teamNameInlineInput.value = '';
}
function renderMyTeamsBar() {
  if (!myTeamsBar || !myTeamsList || !state.teamsState) return;
  const local = activeLocalTeam();
  const isLocal = Boolean(local);
  const teams = listAllTeams(state.teamsState, state.officialTeamSnapshot || {
    roster: state.roster,
    rosterComplete: state.rosterComplete,
    draftRoster: state.draftRoster,
    lineup: state.lineup,
    slotMovOrder: state.slotMovOrder,
    transferCount: state.transferCount
  });
  myTeamsList.replaceChildren();
  for (const team of teams) {
    const active = team.id === state.teamsState.activeTeamId;
    const btn = el('button', `my-team-tab${active ? ' is-active' : ''}${team.storageMode === 'local' ? ' is-local' : ''}`);
    btn.type = 'button';
    btn.dataset.selectTeam = team.id;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    const count = team.rosterComplete ? RULES.rosterSize : (team.draftRoster || []).length;
    const tag = team.storageMode === 'local' ? 'Bozza locale' : 'Account';
    const badge = el('span', 'team-logo-badge');
    renderTeamLogoInto(badge, team.logoDataUrl || '', team.name);
    const meta = el('span');
    meta.append(
      el('strong', '', team.name),
      el('small', '', `${tag} · ${count}/${RULES.rosterSize}`)
    );
    btn.append(badge, meta);
    myTeamsList.append(btn);
  }
  const currentLogo = activeTeamLogoUrl();
  renderTeamLogoInto(activeTeamLogo, currentLogo, activeTeamName());
  if (removeTeamLogoBtn) removeTeamLogoBtn.hidden = !currentLogo;
  if (activeTeamMeta) {
    activeTeamMeta.textContent = isLocal
      ? `${local.name} · Bozza locale temporanea nel browser`
      : `${activeTeamName()} · Rosa collegata all’account`;
  }
  if (rosterCardTitle) {
    rosterCardTitle.textContent = `Rosa: ${activeTeamName()}`;
  }
  if (localTeamNotice) localTeamNotice.hidden = !isLocal;
  if (deleteLocalTeamBtn) deleteLocalTeamBtn.hidden = !isLocal;
  if (rosterStateBadge) {
    if (isLocal) {
      rosterStateBadge.textContent = state.rosterComplete
        ? 'Bozza locale completa (10/10)'
        : `Bozza locale (${state.draftRoster.length}/10)`;
    } else {
      rosterStateBadge.textContent = state.rosterComplete
        ? 'Rosa ufficiale salvata'
        : 'Bozza non ancora salvata';
    }
  }
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      const activeTab = myTeamsList.querySelector('.my-team-tab.is-active');
      if (activeTab && typeof activeTab.scrollIntoView === 'function') {
        activeTab.scrollIntoView({behavior: 'smooth', inline: 'center', block: 'nearest'});
      }
    });
  }
  syncLineupHeader();
}
function syncLineupHeader() {
  const loggedIn = Boolean(state.uid);
  const logoUrl = loggedIn ? activeTeamLogoUrl() : 'ficup-logo.jpg';
  const teamLabel = loggedIn ? activeTeamName() : 'La mia squadra';
  renderTeamLogoInto(lineupTeamLogo, logoUrl, teamLabel);
  if (lineupTeamName) lineupTeamName.textContent = teamLabel;
  if (lineupLeagueMeta) {
    lineupLeagueMeta.textContent = !loggedIn
      ? 'Serie A Kinto (Calcio a 5)'
      : state.selectedLeague
      ? `${state.selectedLeague.name || 'Lega privata'} · Campionato H2H`
      : isLocalTeamActive()
      ? 'Bozza locale nel browser · nessuna lega collegata'
      : getActiveLeaguesList().length === 0
      ? 'Crea o unisciti a una lega'
      : 'Scegli una lega attiva';
  }
  const rId = currentRoundId();
  const target = resolveCountdownTarget();
  if (lineupRoundLabel) {
    lineupRoundLabel.textContent = rId
      ? `Giornata ${rId}`
      : target?.roundNumber
      ? `Giornata ${target.roundNumber}`
      : 'Prossimo turno';
  }
  const matchup = findMyUpcomingH2HMatch(state.selectedLeagueSchedule);
  if (lineupOpponentLabel) {
    if (!state.selectedLeague) {
      lineupOpponentLabel.textContent = target?.source === 'serie-a-calendar'
        ? target.label
        : 'Prossima sfida: scegli una lega';
    } else if ((state.selectedLeague.members?.length || 0) < 2) {
      lineupOpponentLabel.textContent = 'Prossima sfida: servono almeno 2 iscritti';
    } else if (matchup?.isBye) {
      lineupOpponentLabel.textContent = `Giornata ${matchup.roundId}: turno di riposo`;
    } else if (matchup?.opponentName) {
      lineupOpponentLabel.textContent = `Giornata ${matchup.roundId}: contro ${matchup.opponentName}`;
    } else {
      lineupOpponentLabel.textContent = target?.source === 'serie-a-calendar' ? target.label : 'Prossima sfida: dato non disponibile';
    }
  }
  const roundStatusEl = $('gameRoundStatus');
  if (roundStatusEl) {
    if (target) {
      roundStatusEl.textContent = target.sub;
    } else {
      roundStatusEl.textContent = 'Scadenza futsal: dato non disponibile';
    }
  }
  updateDashboardCountdown();
  ensureDashboardTimer();
}
function switchToTeam(teamId) {
  if (!state.teamsState || teamId === state.teamsState.activeTeamId) return;
  closeTeamNameForm();
  setLogoFeedback('');
  if (lineupRetryBtn) lineupRetryBtn.hidden = true;
  // Salva sempre lo stato della squadra attiva prima di cambiare.
  if (isLocalTeamActive()) {
    persistCurrentLocalDraft();
  } else {
    snapshotOfficialTeamState();
  }
  state.teamsState = selectActiveTeam(state.teamsState, teamId, {storage: safeLocalStorage()});
  const nextLocal = getActiveLocalTeam(state.teamsState);
  if (nextLocal) {
    applyLocalTeamToState(nextLocal);
    flash(`Squadra attiva: ${nextLocal.name} (bozza locale temporanea nel browser).`);
  } else {
    restoreOfficialTeamState();
    flash(`Squadra attiva: ${activeTeamName()} (collegata all’account).`);
  }
  renderRoster();
  updateRoundForms();
  renderParticipantDashboard();
}
function updatePitchStatusStrip() {
  if (!pitchStatusStrip) return;
  pitchStatusStrip.hidden = true;
  if (pitchSquadLabel) pitchSquadLabel.textContent = '';
  if (pitchCompletenessLabel) pitchCompletenessLabel.textContent = '';
  if (pitchMissingRolesLabel) pitchMissingRolesLabel.textContent = '';
}
function renderJourneyBreadcrumb() {
  if (!journeyBreadcrumb || !journeySteps) return;
  const view = state.activeAppView || 'rosa';
  const stepMap = {
    rosa: 'rosa',
    mercato: 'rosa',
    formazione: 'formazione',
    classifiche: 'classifiche',
    'lega-calendario': 'lega-calendario'
  };
  const activeStep = stepMap[view] || 'rosa';
  journeySteps.querySelectorAll('[data-jstep]').forEach(node => {
    node.classList.toggle('is-current', node.dataset.jstep === activeStep);
    const key = node.dataset.jstep;
    const isDone = (key === 'rosa' && state.rosterComplete)
      || (key === 'classifiche' && Boolean(state.selectedLeague))
      || (key === 'formazione' && Boolean(state.selectedLeagueLineupSaved));
    node.classList.toggle('is-done', isDone && key !== activeStep);
  });
  if (journeyNextBtn) {
    if (!state.rosterComplete) {
      journeyNextBtn.textContent = view === 'mercato' ? 'Controlla rosa' : 'Vai al mercato';
      journeyNextBtn.dataset.appTab = view === 'mercato' ? 'rosa' : 'mercato';
    } else if (!state.selectedLeague && !isLocalTeamActive()) {
      journeyNextBtn.textContent = 'Scegli o crea lega';
      journeyNextBtn.dataset.appTab = 'classifiche';
    } else if (view !== 'formazione') {
      journeyNextBtn.textContent = 'Vai alla formazione';
      journeyNextBtn.dataset.appTab = 'formazione';
    } else {
      journeyNextBtn.textContent = 'Vedi leghe e sfide';
      journeyNextBtn.dataset.appTab = 'classifiche';
    }
  }
}

function activeDraftIds() {
  return state.rosterComplete ? state.roster : state.draftRoster;
}
function setStatus(message, error = false) {
  gameStatus.textContent = message;
  gameStatus.dataset.error = String(error);
}
function currentRoundId() {
  return state.activeRound?.roundId ? String(state.activeRound.roundId) : null;
}
function roundKickoff() {
  const ms = parseKickoffTimestampMs(state.activeRound?.kickoffAt);
  return ms != null ? new Date(ms) : null;
}
function marketOpen() {
  return state.activeRound?.status === 'open' && roundKickoff() instanceof Date && roundKickoff().getTime() > Date.now();
}
function roleLabel(player) {
  return isGoalkeeper(player) ? 'POR' : 'MOV';
}
function roleLongLabel(player) {
  return isGoalkeeper(player) ? 'Portiere' : 'Movimento';
}
function playerGoalsText(player) {
  const goals = officialGoalsFor(player.id);
  return goals === null ? 'gol 25/26 n.d. (5 cr)' : `${goals} gol 25/26`;
}
function playerLabel(player) {
  return `${player.name} · ${player.teamName} (${roleLabel(player)}, ${playerPrice(player)} cr)`;
}
function displayPlayerPhoto(player) {
  if (!player.photo) {
    const placeholder = el('span', 'game-player-placeholder', 'Foto non disponibile');
    placeholder.setAttribute('aria-label', 'Foto non disponibile nella fonte');
    return placeholder;
  }
  const image = el('img', '', '');
  image.src = player.photo;
  image.alt = '';
  image.loading = 'lazy';
  image.addEventListener('error', () => image.replaceWith(el('span', 'game-player-placeholder', 'Foto non disponibile')), {once: true});
  return image;
}
function flash(message, error = false) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.toggle('toast-error', error);
  toast.classList.add('show');
  window.clearTimeout(flash.timer);
  flash.timer = window.setTimeout(() => toast.classList.remove('show'), 3600);
}
function makeCheckPill(label, value, ok, warn = false) {
  const item = el('div', `game-check-pill${ok ? ' is-ok' : warn ? ' is-warn' : ''}`);
  item.append(el('small', '', label), el('strong', '', value));
  return item;
}
function describeRoster(ids = activeDraftIds()) {
  const validation = validateRoster(ids, state.playersById, playerPrice, {requireComplete: false});
  const completeValidation = validateRoster(ids, state.playersById, playerPrice, {requireComplete: true});
  const summary = rosterSummary(ids, state.playersById, playerPrice);
  const progress = `${ids.length} / ${RULES.rosterSize}`;
  budgetLabel.textContent = `${summary.spent} / ${RULES.budget} cr`;
  if (marketBudgetLabel) marketBudgetLabel.textContent = `${summary.spent} / ${RULES.budget} cr`;
  if (marketCreditsHint) {
    const residuiLabel = summary.remaining >= 0
      ? `Budget residuo: ${summary.remaining} cr`
      : `Oltre budget di ${Math.abs(summary.remaining)} cr`;
    marketCreditsHint.textContent = `${residuiLabel} · ${summary.goalkeepers}/${RULES.goalkeepers} POR · ${summary.fieldPlayers}/${RULES.fieldPlayers} MOV · max ${RULES.maxPerClub} per club`;
  }
  $('gameRosterProgress').textContent = progress;

  if (rosterStateBadge) {
    rosterStateBadge.textContent = state.rosterComplete ? 'Rosa ufficiale salvata' : 'Bozza non ancora salvata';
    rosterStateBadge.classList.toggle('is-official', state.rosterComplete);
  }

  if (rosterChecklist) {
    rosterChecklist.replaceChildren(
      makeCheckPill('Giocatori', `${ids.length}/${RULES.rosterSize}`, ids.length === RULES.rosterSize),
      makeCheckPill('Portieri', `${summary.goalkeepers}/${RULES.goalkeepers}`, summary.goalkeepers === RULES.goalkeepers, summary.goalkeepers > RULES.goalkeepers),
      makeCheckPill('Movimento', `${summary.fieldPlayers}/${RULES.fieldPlayers}`, summary.fieldPlayers === RULES.fieldPlayers, summary.fieldPlayers > RULES.fieldPlayers),
      makeCheckPill('Budget', `${summary.spent}/${RULES.budget} cr`, summary.spent <= RULES.budget && summary.remaining >= 0, summary.spent > RULES.budget),
      makeCheckPill('Club max 3', summary.clubLimitViolations.length ? `${summary.clubLimitViolations[0].count}/3` : 'OK', summary.clubLimitViolations.length === 0, summary.clubLimitViolations.length > 0)
    );
  }

  if (state.rosterComplete) {
    rosterSummaryBox.textContent = completeValidation.ok
      ? `Rosa ufficiale salvata · ${summary.goalkeepers} POR, ${summary.fieldPlayers} MOV · ${summary.spent} cr spesi (${summary.remaining} residui). Per modifiche usa Mercato (fino a 3 cambi prima del primo calcio d’inizio).`
      : `Rosa ufficiale da verificare: ${completeValidation.message}`;
  } else {
    rosterSummaryBox.textContent = completeValidation.ok
      ? `Bozza completa e valida (${summary.spent}/${RULES.budget} cr). Conferma qui sotto per salvarla in modo atomico come rosa ufficiale.`
      : `${ids.length}/${RULES.rosterSize} in bozza · ${summary.remaining >= 0 ? `${summary.remaining} cr residui` : `${Math.abs(summary.remaining)} cr oltre il budget`} · ${validation.ok ? completeValidation.message : validation.message}`;
  }

  return {summary, validation, completeValidation, valid: validation.ok, complete: completeValidation.ok};
}
function fillTeamFilter() {
  const current = teamFilter.value;
  const option = teamFilter.options[0];
  teamFilter.replaceChildren(option);
  for (const team of state.teams) {
    const item = document.createElement('option');
    item.value = team.id;
    item.textContent = team.name;
    teamFilter.append(item);
  }
  if (state.teams.some(team => team.id === current)) teamFilter.value = current;
  for (const select of [matchHomeTeam, matchAwayTeam]) {
    if (!select) continue;
    const prev = select.value;
    select.replaceChildren(new Option('Scegli club', ''));
    for (const team of state.teams) select.add(new Option(team.name, team.id));
    if (state.teams.some(team => team.id === prev)) select.value = prev;
  }
}
function renderDraftReview(summary, completeValidation) {
  if (!draftReviewPanel) return;
  draftReviewPanel.hidden = state.rosterComplete;
  if (state.rosterComplete) return;

  const selected = state.draftRoster.map(id => state.playersById.get(id)).filter(Boolean);
  const sorted = [...selected].sort((a, b) => {
    const roleDiff = Number(isGoalkeeper(b)) - Number(isGoalkeeper(a));
    if (roleDiff !== 0) return roleDiff;
    return a.teamName.localeCompare(b.teamName, 'it') || a.name.localeCompare(b.name, 'it');
  });

  draftReviewList.replaceChildren();
  if (!sorted.length) {
    draftReviewList.append(el('p', 'catalog-empty', 'Aggiungi 2 portieri e 8 giocatori di movimento dal catalogo qui sopra per preparare il riepilogo.'));
  } else {
    for (const player of sorted) {
      const row = el('div', 'game-review-row');
      const left = el('div', 'game-review-info');
      left.append(
        el('b', '', player.name),
        el('small', '', `${roleLongLabel(player)} · ${player.teamName} · ${playerGoalsText(player)}`)
      );
      row.append(left, el('span', 'price', `${playerPrice(player)} cr`));
      draftReviewList.append(row);
    }
  }

  draftClubBreakdown.replaceChildren();
  const clubs = [...summary.clubs.entries()]
    .map(([teamId, count]) => ({teamId, teamName: summary.clubNames.get(teamId) || teamId, count}))
    .sort((a, b) => b.count - a.count || a.teamName.localeCompare(b.teamName, 'it'));
  for (const club of clubs) {
    const badge = el('span', `game-club-chip${club.count > RULES.maxPerClub ? ' is-warn' : ''}`, `${club.teamName}: ${club.count}/${RULES.maxPerClub}`);
    draftClubBreakdown.append(badge);
  }

  commitRosterButton.disabled = state.loading || !completeValidation.ok;
  clearDraftButton.disabled = state.loading || state.draftRoster.length === 0;
  clearDraftConfirm.hidden = !state.confirmClearDraft;
  draftReviewStatus.textContent = completeValidation.ok
    ? `Tutto pronto: ${RULES.rosterSize} giocatori, ${RULES.goalkeepers} POR, ${RULES.fieldPlayers} MOV, max ${RULES.maxPerClub} per club e ${summary.spent}/${RULES.budget} crediti. Il salvataggio è atomico.`
    : completeValidation.message;
}
function renderRoster() {
  const ids = activeDraftIds();
  const {summary, completeValidation} = describeRoster(ids);
  rosterList.replaceChildren();
  const players = ids.map(id => state.playersById.get(id)).filter(Boolean);
  players.sort((a, b) => Number(isGoalkeeper(b)) - Number(isGoalkeeper(a)) || a.name.localeCompare(b.name, 'it'));

  for (const player of players) {
    const row = el('div', 'game-roster-row');
    const main = el('div', 'game-roster-row-main');
    const info = el('span');
    info.append(
      el('b', '', player.name),
      el('small', '', `${player.teamName} · ${roleLongLabel(player)} · ${playerPrice(player)} cr · ${playerGoalsText(player)}`)
    );
    main.append(createPlayerAvatarElement(player, 'list'), info);
    const button = el('button', '', state.rosterComplete ? 'Ufficiale' : 'Togli');
    button.type = 'button';
    button.dataset.removeRosterPlayer = player.id;
    button.disabled = state.loading || state.rosterComplete;
    row.append(main, button);
    rosterList.append(row);
  }
  if (!players.length) {
    rosterList.append(el('p', 'catalog-empty', state.rosterComplete
      ? 'Rosa ufficiale non disponibile.'
      : 'La bozza è vuota. Vai nella sezione Mercato per aggiungere 2 portieri e 8 giocatori di movimento. I preferiti del catalogo non vengono importati automaticamente.'));
  }

  updateFormationLeagueBanner();
  if (!state.selectedLeague) {
    if (state.rosterComplete && !state.weekStarters.length && state.lineup.starterIds.length) {
      state.weekStarters = state.lineup.starterIds.filter(id => state.roster.includes(id));
      state.weekCaptain = state.lineup.captainId;
    }
  }
  renderPitchLineup();

  renderDraftReview(summary, completeValidation);
  renderPlayerPicker();
  renderSwapControls();
  renderMyTeamsBar();
  updatePitchStatusStrip();
  renderJourneyBreadcrumb();
}
function renderPlayerPicker() {
  const queryText = normalize(searchBox.value);
  const club = teamFilter.value;
  const role = roleFilter ? roleFilter.value : '';
  const ids = activeDraftIds();
  const visible = state.players.filter(player => {
    if (club && player.teamId !== club) return false;
    if (role === 'POR' && !isGoalkeeper(player)) return false;
    if (role === 'MOV' && isGoalkeeper(player)) return false;
    if (queryText && !normalize(`${player.name} ${player.teamName}`).includes(queryText)) return false;
    return true;
  });

  playerGrid.replaceChildren();
  if (!visible.length) {
    playerGrid.append(el('p', 'catalog-empty', 'Nessun calciatore corrisponde ai filtri selezionati.'));
  }
  for (const player of visible.slice(0, renderLimit)) {
    const inSelected = ids.includes(player.id);
    const card = el('article', `game-player${inSelected ? ' is-selected' : ''}`);
    card.append(displayPlayerPhoto(player));
    const info = el('div');
    info.append(
      el('b', '', player.name),
      el('small', '', `${player.teamName} · ${roleLabel(player)} · ${playerPrice(player)} cr`),
      el('small', 'game-player-goals', playerGoalsText(player))
    );
    const button = el('button', '', inSelected ? (state.rosterComplete ? 'In rosa' : 'In bozza') : (state.rosterComplete ? 'Proponi cambio' : 'Aggiungi'));
    button.type = 'button';
    button.dataset.addRosterPlayer = player.id;

    if (state.rosterComplete) {
      button.disabled = state.loading || inSelected || !marketOpen() || state.transferCount >= RULES.maxTransfers;
      if (!inSelected && !marketOpen()) button.title = 'Il mercato è chiuso o non è stata aperta una giornata.';
      if (!inSelected && state.transferCount >= RULES.maxTransfers) button.title = 'Hai già usato i 3 cambi di giornata.';
    } else {
      const candidate = validateRoster([...state.draftRoster, player.id], state.playersById, playerPrice);
      button.disabled = state.loading || inSelected || !candidate.ok;
      if (!inSelected && !candidate.ok) {
        button.title = candidate.message;
        button.textContent = candidate.code === 'over-budget' ? 'Budget'
          : candidate.code === 'club-limit' ? 'Max 3 club'
          : candidate.code === 'too-many-goalkeepers' ? 'Max 2 POR'
          : candidate.code === 'too-many-field-players' ? 'Max 8 MOV'
          : 'Bloccato';
      }
    }
    card.append(info, button);
    playerGrid.append(card);
  }
  moreButton.hidden = renderLimit >= visible.length;
  moreButton.textContent = `Mostra altri (${Math.min(30, Math.max(visible.length - renderLimit, 0))})`;
}
function fillCaptainSelect(select, ids, selectedId) {
  select.replaceChildren();
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = 'Scegli il capitano';
  select.append(empty);
  for (const id of ids) {
    const player = state.playersById.get(id);
    if (!player) continue;
    const option = document.createElement('option');
    option.value = id;
    option.textContent = `${player.name} (${roleLabel(player)})`;
    option.selected = id === selectedId;
    select.append(option);
  }
  select.disabled = ids.length !== RULES.starters;
}
function renderSwapPreview() {
  if (!swapPreview) return;
  const outgoing = swapOut.value;
  const incoming = swapIn.value;
  const remaining = Math.max(0, RULES.maxTransfers - state.transferCount);
  if (!outgoing || !incoming) {
    swapPreview.textContent = '';
    $('gameConfirmSwap').disabled = true;
    return;
  }
  const next = state.roster.filter(id => id !== outgoing).concat(incoming);
  const result = validateRoster(next, state.playersById, playerPrice, {requireComplete: true});
  if (!result.ok) {
    swapPreview.textContent = `Non consentito: ${result.message}`;
    swapPreview.dataset.valid = 'false';
    $('gameConfirmSwap').disabled = true;
    return;
  }
  const local = isLocalTeamActive();
  const canSwapNow = local ? state.rosterComplete : marketOpen();
  swapPreview.textContent = local
    ? `Anteprima bozza locale valida: ${result.spent}/${RULES.budget} cr (${result.remaining} residui) · ${result.goalkeepers} POR, ${result.fieldPlayers} MOV · club OK.`
    : `Anteprima valida: ${result.spent}/${RULES.budget} cr (${result.remaining} residui) · ${result.goalkeepers} POR, ${result.fieldPlayers} MOV · club OK.`;
  swapPreview.dataset.valid = 'true';
  $('gameConfirmSwap').disabled = state.loading || !canSwapNow || remaining === 0;
}
function renderSwapControls() {
  swapBox.hidden = !state.rosterComplete;
  if (!state.rosterComplete) return;
  const prevOut = swapOut.value;
  const prevIn = swapIn.value;
  swapOut.replaceChildren();
  swapIn.replaceChildren();
  for (const id of state.roster) {
    const player = state.playersById.get(id);
    const option = document.createElement('option');
    option.value = id;
    option.textContent = player ? playerLabel(player) : id;
    swapOut.append(option);
  }
  if (state.roster.includes(prevOut)) swapOut.value = prevOut;
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Scegli un sostituto';
  swapIn.append(placeholder);
  for (const player of state.players) {
    if (state.roster.includes(player.id)) continue;
    const option = document.createElement('option');
    option.value = player.id;
    option.textContent = playerLabel(player);
    swapIn.append(option);
  }
  if ([...swapIn.options].some(opt => opt.value === prevIn)) swapIn.value = prevIn;
  const remaining = Math.max(0, RULES.maxTransfers - state.transferCount);
  if (isLocalTeamActive()) {
    swapStatus.textContent = `Bozza locale (${activeTeamName()}) · cambi usati ${state.transferCount}/${RULES.maxTransfers} · disponibili ${remaining}. Nessuna scrittura su server.`;
  } else {
    swapStatus.textContent = marketOpen()
      ? `Giornata ${currentRoundId()} · cambi usati ${state.transferCount}/${RULES.maxTransfers} · disponibili ${remaining}.`
      : 'Per sostituire giocatori serve una giornata aperta con il primo calcio d’inizio ancora futuro.';
  }
  renderSwapPreview();
}
function renderTradeChoices() {
  // Gli scambi tra utenti sono stati disattivati: nessuna creazione o modifica consentita.
  if (tradeForm) tradeForm.hidden = true;
  if (leagueTradeArchivedNote) leagueTradeArchivedNote.hidden = true;
  updateTradeButtonState();
}
function updateTradeButtonState() {
  const createBtn = $('gameCreateTrade');
  if (createBtn) createBtn.disabled = true;
}
function personName(uid) {
  return state.selectedLeague?.members?.find(member => member.uid === uid)?.displayName || uid;
}
function renderTradeList() {
  if (!tradeList) return;
  tradeList.replaceChildren();
  const ownTrades = state.trades.filter(trade => trade.fromUid === state.uid || trade.toUid === state.uid);
  if (!ownTrades.length) {
    tradeList.append(el('p', 'game-small-inline', 'Nessuno scambio precedente registrato in questa lega. Gli scambi tra utenti sono disattivati.'));
    return;
  }
  for (const trade of ownTrades) {
    const row = el('div', 'game-event-row game-trade-item');
    const fromPlayer = state.playersById.get(String(trade.fromPlayerId));
    const toPlayer = state.playersById.get(String(trade.toPlayerId));
    const statusMap = {
      pending: 'in sospeso (disattivato — sola lettura)',
      accepted: 'accettato (storico)',
      settled: 'completato (storico)',
      rejected: 'rifiutato (storico)',
      cancelled: 'annullato (storico)'
    };
    const title = `${personName(trade.fromUid)} offriva ${fromPlayer ? playerLabel(fromPlayer) : trade.fromPlayerId} per ${toPlayer ? playerLabel(toPlayer) : trade.toPlayerId} a ${personName(trade.toUid)}`;
    row.append(
      el('strong', '', title),
      el('small', '', `Stato: ${statusMap[trade.status] || `${trade.status} (sola lettura)`} · Giornata ${trade.roundId || '—'}`)
    );
    tradeList.append(row);
  }
}
async function fetchCatalogPayloadViaRest() {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/(default)/documents/${encodeURIComponent(CATALOG_COLLECTION)}/${encodeURIComponent(CATALOG_DOCUMENT)}`;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {Accept: 'application/json'},
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Risposta Firestore non valida (HTTP ${response.status}).`);
    const json = await response.json();
    const payload = json?.fields?.payload?.stringValue;
    if (typeof payload !== 'string') throw new Error('Il catalogo Serie A 2026/27 manca in Firestore.');
    return payload;
  } finally {
    window.clearTimeout(timeoutId);
  }
}
async function loadCatalog() {
  if (!state.db || state.catalogLoaded) return;
  let payload;
  try {
    const snapshot = await getDoc(doc(state.db, CATALOG_COLLECTION, CATALOG_DOCUMENT));
    if (!snapshot.exists()) throw new Error('Il catalogo Serie A 2026/27 manca in Firestore.');
    payload = snapshot.data().payload;
  } catch (error) {
    const code = error?.code || '';
    const message = String(error?.message || '').toLowerCase();
    const offline = code === 'unavailable' || code === 'deadline-exceeded' || message.includes('offline') || message.includes('could not reach');
    if (!offline) throw error;
    payload = await fetchCatalogPayloadViaRest();
  }
  const data = JSON.parse(payload);
  state.teams = data.teams.map(team => ({id: String(team.id), name: team.name, logo: team.logo || ''}));
  state.players = uniqueCatalogPlayers(data.teams).map(player => ({
    ...player,
    id: String(player.id),
    teamId: String(player.teamId),
    teamName: player.teamName,
    role: player.role || 'MOV',
    goals: officialGoals.goalsByPlayerId[String(player.id)],
    price: playerPrice(String(player.id))
  }));
  state.playersById = new Map(state.players.map(player => [player.id, player]));
  state.catalogLoaded = true;
  fillTeamFilter();
  renderEventPlayerOptions();
}
function renderEventPlayerOptions() {
  if (!eventPlayer) return;
  eventPlayer.replaceChildren(new Option('Scegli un calciatore', ''));
  for (const player of state.players) {
    eventPlayer.add(new Option(playerLabel(player), player.id));
  }
}
async function loadActiveRound() {
  state.activeRound = null;
  state.transferCount = 0;
  const snap = await getDoc(doc(state.db, 'fantasyRounds', 'current'));
  if (!snap.exists()) {
    roundStatus.textContent = 'Nessuna giornata fantasy aperta. L’amministratore verificato deve indicare il primo calcio d’inizio (Europe/Rome).';
    updateRoundForms();
    return;
  }
  state.activeRound = snap.data();
  const kickoff = roundKickoff();
  const kickoffLabel = kickoff ? formatRomeDateTimeLabel(kickoff) : 'non indicato';
  if (state.activeRound.status === 'open' && kickoff && kickoff.getTime() <= Date.now()) {
    roundStatus.textContent = `Giornata ${currentRoundId()} · in corso (scelte bloccate dal kickoff ${kickoffLabel}; tabellini in inserimento).`;
  } else {
    roundStatus.textContent = `Giornata ${currentRoundId()} · ${state.activeRound.status === 'open' ? 'aperta' : 'chiusa'} · primo calcio d’inizio ${kickoffLabel}.`;
  }
  if (state.rosterComplete && currentRoundId()) {
    const transferDoc = await getDoc(doc(state.db, 'fantasyTransfers', state.uid, 'rounds', currentRoundId()));
    state.transferCount = transferDoc.exists() ? Number(transferDoc.data().count || 0) : 0;
  }
  updateRoundForms();
}
function canEditPitchLineup() {
  if (isLocalTeamActive()) return Boolean(state.rosterComplete);
  if (!state.rosterComplete) return false;
  if (!state.selectedLeague) return true;
  return Boolean(!isLeagueArchived(state.selectedLeague) && marketOpen());
}
function updatePitchReadonlyBanner() {
  if (!pitchReadonlyBanner) return;
  const editable = canEditPitchLineup();
  const isLocal = isLocalTeamActive();
  const saved = Boolean(state.selectedLeagueLineupSaved && (isLocal || (state.selectedLeague && currentRoundId())));
  pitchReadonlyBanner.classList.toggle('is-locked', !editable);
  pitchReadonlyBanner.classList.toggle('is-saved', editable && saved);
  if (futsalPitch) futsalPitch.classList.toggle('is-readonly', !editable);
  if (isLocal) {
    pitchReadonlyBanner.hidden = false;
    if (!state.rosterComplete) {
      pitchReadonlyBanner.textContent = `Bozza locale "${activeTeamName()}": salva prima 10 giocatori.`;
    } else if (saved) {
      pitchReadonlyBanner.textContent = `Bozza locale salvata solo nel browser.`;
    } else {
      pitchReadonlyBanner.textContent = `Bozza locale nel browser.`;
    }
    return;
  }
  if (!state.rosterComplete) {
    pitchReadonlyBanner.hidden = false;
    pitchReadonlyBanner.textContent = 'Salva prima la rosa da 10 giocatori per schierare i titolari.';
  } else if (!state.selectedLeague) {
    pitchReadonlyBanner.hidden = true;
    pitchReadonlyBanner.textContent = '';
  } else if (isLeagueArchived(state.selectedLeague)) {
    pitchReadonlyBanner.hidden = false;
    pitchReadonlyBanner.textContent = 'Lega archiviata: sola lettura.';
  } else if (!currentRoundId()) {
    pitchReadonlyBanner.hidden = true;
    pitchReadonlyBanner.textContent = '';
  } else if (!marketOpen()) {
    pitchReadonlyBanner.hidden = false;
    pitchReadonlyBanner.textContent = `Giornata ${currentRoundId()} chiusa: sola lettura.`;
  } else if (saved) {
    const kickoff = roundKickoff();
    const label = kickoff ? ` entro ${formatRomeDateTimeLabel(kickoff)}` : '';
    pitchReadonlyBanner.hidden = false;
    pitchReadonlyBanner.textContent = `Salvata · Giornata ${currentRoundId()}${label}`;
  } else {
    pitchReadonlyBanner.hidden = true;
    pitchReadonlyBanner.textContent = '';
  }
}
function updateRoundForms() {
  const editable = canEditPitchLineup();
  const canRecordEvents = Boolean(
    state.isAdmin
    && currentRoundId()
    && (state.activeRound?.status === 'open'
      || (state.activeRound?.status === 'closed' && state.activeRound?.scoringComplete !== true))
  );
  if (lineupForm) lineupForm.hidden = false;
  eventForm.hidden = !canRecordEvents;
  const valid = validateLineup(state.weekStarters, state.weekCaptain, state.roster, state.playersById);
  const submitBtn = $('gameSubmitLineup');
  if (submitBtn) {
    submitBtn.disabled = !editable || !valid.ok;
    submitBtn.textContent = isLocalTeamActive() ? 'Salva bozza locale' : 'Salva formazione';
  }
  if (lineupResetBtn) lineupResetBtn.disabled = !editable;
  if (lineupClearBtn) lineupClearBtn.disabled = !editable;
  syncLineupHeader();
  updatePitchReadonlyBanner();
  updatePitchStatusStrip();
  renderSwapControls();
  renderTradeList();
  renderAdminOfficialRoundCard();
}
async function loadRosterAndLineup() {
  const [rosterSnap, lineupSnap] = await Promise.all([
    getDoc(doc(state.db, 'fantasyRosters', state.uid)),
    getDoc(doc(state.db, 'fantasyLineups', state.uid))
  ]);
  const storedIds = rosterSnap.exists() ? (rosterSnap.data().playerIds || []).map(String) : [];
  const storedComplete = Boolean(rosterSnap.exists() && rosterSnap.data().complete === true && storedIds.length === RULES.rosterSize);
  state.rosterComplete = storedComplete;
  if (storedComplete) {
    state.roster = storedIds;
    state.draftRoster = [];
  } else {
    state.roster = [];
    // Mantieni eventuale bozza locale in corso o ripristina una rosa incompleta preesistente senza segnarla come ufficiale.
    if (!state.draftRoster.length && storedIds.length) {
      state.draftRoster = [...new Set(storedIds)].filter(id => state.playersById.has(id));
    }
  }
  state.confirmClearDraft = false;
  state.lineup = lineupSnap.exists() ? {
    starterIds: (lineupSnap.data().starterIds || []).map(String),
    captainId: lineupSnap.data().captainId == null ? null : String(lineupSnap.data().captainId)
  } : {starterIds: [], captainId: null};
  if (state.lineup.starterIds.some(id => !state.roster.includes(id))) {
    state.lineup = {starterIds: [], captainId: null};
  }
  snapshotOfficialTeamState();
  const activeLocal = activeLocalTeam();
  if (activeLocal) {
    applyLocalTeamToState(activeLocal);
  }
  renderRoster();
}
function safeDisplayName() {
  const raw = String(state.displayName || state.email.split('@')[0] || 'Allenatore').trim();
  return (raw || 'Allenatore').slice(0, 60);
}
function sanitizeInviteCode(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  let candidate = input;
  if (/[?&]invite=/i.test(input) || /^https?:\/\//i.test(input)) {
    try {
      const parsed = new URL(input);
      candidate = parsed.searchParams.get('invite') || '';
    } catch {
      const match = input.match(/[?&]invite=([^&#\s]+)/i);
      candidate = match ? decodeURIComponent(match[1]) : '';
    }
  }
  const cleaned = String(candidate || '').trim().toUpperCase();
  return /^[A-HJ-NP-Z2-9]{6,12}$/.test(cleaned) ? cleaned : '';
}
function buildInviteUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = 'view-classifiche';
  if (code) url.searchParams.set('invite', code);
  return url.toString();
}
function buildInviteMessage(league) {
  if (!league?.inviteCode) return '';
  const link = buildInviteUrl(league.inviteCode);
  return `Unisciti alla mia lega Fanta Futsal "${league.name}"!\nCodice invito: ${league.inviteCode}\nApri l'app: ${link}`;
}
function updateInviteShareControls(league) {
  if (leagueInviteCodeChip) leagueInviteCodeChip.textContent = league?.inviteCode || '—';
  if (inviteShareFeedback) inviteShareFeedback.textContent = '';
  if (shareLeagueWhatsapp) {
    if (league?.inviteCode) {
      shareLeagueWhatsapp.href = `https://wa.me/?text=${encodeURIComponent(buildInviteMessage(league))}`;
      shareLeagueWhatsapp.setAttribute('aria-disabled', 'false');
    } else {
      shareLeagueWhatsapp.href = '#';
      shareLeagueWhatsapp.setAttribute('aria-disabled', 'true');
    }
  }
}
function clearInviteQueryParam() {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('invite')) return;
    url.searchParams.delete('invite');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  } catch {
    // Non critico se la history API non è disponibile.
  }
}
function renderInvitePreviewBanner() {
  if (!invitePreviewBanner) return;
  const code = state.pendingInviteCode;
  if (!code) {
    invitePreviewBanner.hidden = true;
    invitePreviewBanner.replaceChildren();
    return;
  }
  invitePreviewBanner.hidden = false;
  invitePreviewBanner.replaceChildren();
  if (!state.uid) {
    invitePreviewBanner.append(
      el('strong', '', `Invito ricevuto: ${code}`),
      el('span', '', 'Accedi o crea un account nella sezione Account: poi potrai controllare la lega e premere "Accetta invito".')
    );
    const loginAnchor = el('a', 'game-text-button', 'Vai ad Account');
    loginAnchor.href = '#rosa';
    invitePreviewBanner.append(loginAnchor);
    return;
  }
  const info = state.pendingInviteInfo;
  if (info?.status === 'valid') {
    const title = info.leagueName ? `Invito valido per la lega "${info.leagueName}"` : 'Invito valido per una lega privata';
    invitePreviewBanner.append(
      el('strong', '', title),
      el('span', '', `Codice ${code} pronto nel campo qui sotto. Controlla e premi "Accetta invito" per entrare.`)
    );
  } else if (info?.status === 'invalid') {
    invitePreviewBanner.append(
      el('strong', '', `Codice invito non valido o scaduto: ${code}`),
      el('span', '', 'Chiedi all’owner della lega il codice invito aggiornato.')
    );
  } else {
    invitePreviewBanner.append(
      el('strong', '', `Verifica del codice ${code} in corso…`),
      el('span', '', 'Controllo dell’invito su Firebase.')
    );
  }
}
async function resolvePendingInvite() {
  const code = state.pendingInviteCode;
  if (!code) return renderInvitePreviewBanner();
  if (joinLeagueCodeInput && !joinLeagueCodeInput.value) joinLeagueCodeInput.value = code;
  if (!state.uid || !state.db) {
    state.pendingInviteInfo = null;
    renderInvitePreviewBanner();
    return;
  }
  state.pendingInviteInfo = {status: 'loading'};
  renderInvitePreviewBanner();
  try {
    const snap = await getDoc(doc(state.db, 'fantasyInvites', code));
    if (!snap.exists()) {
      state.pendingInviteInfo = {status: 'invalid'};
    } else {
      const data = snap.data();
      state.pendingInviteInfo = {
        status: 'valid',
        leagueId: data.leagueId,
        leagueName: typeof data.leagueName === 'string' && data.leagueName.trim() ? data.leagueName.trim() : ''
      };
    }
  } catch {
    state.pendingInviteInfo = {status: 'invalid'};
  }
  renderInvitePreviewBanner();
}
function initInviteFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = sanitizeInviteCode(params.get('invite'));
    if (!code) return;
    state.pendingInviteCode = code;
    if (joinLeagueCodeInput) joinLeagueCodeInput.value = code;
    renderInvitePreviewBanner();
  } catch {
    // Ignora eventuali URL malformati.
  }
}
function friendlyLeagueError(error, actionLabel) {
  if (error?.code === 'permission-denied') {
    return `${actionLabel} negata da Firebase (permessi insufficienti). Verifica che le regole aggiornate in firestore.rules siano pubblicate sul progetto fanta-futsal-autonomo e di essere autenticato con questo account.`;
  }
  return error?.message || `${actionLabel} non riuscita.`;
}
async function generateUniqueInviteCode() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateInviteCode();
    try {
      const snap = await getDoc(doc(state.db, 'fantasyInvites', candidate));
      if (!snap.exists()) return candidate;
    } catch {
      return candidate;
    }
  }
  return generateInviteCode();
}
function currentOwnerReason(fallback) {
  const raw = String(leagueActionReason?.value || '').trim();
  if (!raw) return fallback;
  if (raw.length < 3) throw new Error('Se inserisci una motivazione, scrivi almeno 3 caratteri.');
  return raw.slice(0, 500);
}
function generateInviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map(byte => alphabet[byte % alphabet.length]).join('');
}
function memberRole(member, league) {
  if (!member || !league) return 'member';
  if (member.uid === league.ownerUid) return 'owner';
  return member.role === 'admin' ? 'admin' : 'member';
}
function myLeagueRole(league) {
  if (!league || !state.uid) return 'member';
  if (league.ownerUid === state.uid) return 'owner';
  const me = league.members?.find(person => person.uid === state.uid);
  return memberRole(me, league);
}
function roleLabelText(role) {
  if (role === 'owner') return 'Admin lega';
  if (role === 'admin') return 'Co-admin';
  return 'Partecipante';
}
function adminActionLabel(action) {
  switch (action) {
    case 'rename_league': return 'Nome lega modificato';
    case 'rotate_invite': return 'Codice invito rigenerato';
    case 'promote_admin': return 'Promosso a co-admin';
    case 'demote_admin': return 'Ruolo co-admin rimosso';
    case 'remove_member': return 'Partecipante rimosso';
    case 'archive_league': return 'Lega archiviata (sola lettura)';
    case 'unarchive_league': return 'Lega ripristinata (attiva)';
    default: return action || 'Azione di lega';
  }
}
function leagueAdminLogPayload(action, targetUid, reason, before, after) {
  return {
    action,
    actorUid: state.uid,
    actorEmail: state.email || '',
    targetUid: targetUid || null,
    reason,
    before: before == null ? null : String(before),
    after: after == null ? null : String(after),
    createdAt: serverTimestamp()
  };
}
function renderLeagueMemberLineups(league) {
  if (!leagueMemberLineups) return;
  leagueMemberLineups.replaceChildren();
  const roundId = currentRoundId();
  const items = (state.selectedLeagueLineups || []).filter(item => !roundId || String(item.roundId) === roundId);
  if (!items.length) {
    leagueMemberLineups.append(el('p', 'game-small-inline', roundId
      ? `Nessuna formazione inviata finora per la giornata ${roundId} in questa lega.`
      : 'Nessuna giornata selezionata per consultare le formazioni.'));
    return;
  }
  for (const lineup of items) {
    const member = league.members?.find(person => person.uid === lineup.uid);
    const box = el('div', 'league-lineup-item');
    box.append(el('strong', '', `${member?.displayName || lineup.uid} · Giornata ${lineup.roundId}`));
    const startersText = (lineup.starterIds || []).map(id => {
      const player = state.playersById.get(String(id));
      const label = player ? `${player.name} (${roleLabel(player)})` : String(id);
      return String(id) === String(lineup.captainId) ? `${label} [C]` : label;
    }).join(', ');
    box.append(el('span', '', startersText || '—'));
    leagueMemberLineups.append(box);
  }
}
function renderLeagueManage() {
  if (!leagueManage) return;
  const league = state.selectedLeague;
  if (!league) {
    leagueManage.hidden = true;
    return;
  }
  const role = myLeagueRole(league);
  const isOwner = role === 'owner';
  const isLeagueAdmin = isOwner || role === 'admin';
  const canView = isLeagueAdmin || state.isAdmin;
  const archived = isLeagueArchived(league);
  leagueManage.hidden = !canView;
  if (!canView) return;

  if (leagueMyRoleBadge) {
    const label = isOwner ? 'Admin della lega (Owner)' : role === 'admin' ? 'Co-admin lega' : 'Admin globale';
    leagueMyRoleBadge.textContent = label;
    leagueMyRoleBadge.dataset.role = isOwner ? 'owner' : role === 'admin' ? 'admin' : 'global';
  }

  if (leagueOwnerControls) leagueOwnerControls.hidden = !isOwner;
  if (isOwner) {
    const busy = state.loading || state.archivingLeague;
    if (renameLeagueInput) {
      renameLeagueInput.value = league.name || '';
      renameLeagueInput.disabled = archived || busy;
    }
    if (renameLeagueSubmitBtn) renameLeagueSubmitBtn.disabled = archived || busy;
    if (rotateLeagueInviteBtn) rotateLeagueInviteBtn.disabled = archived || busy;
    if (rotateInviteConfirm) rotateInviteConfirm.hidden = archived || !state.confirmRotateInvite;

    if (leagueArchiveSummary) {
      leagueArchiveSummary.textContent = archived
        ? 'Questa lega è archiviata in sola lettura. Puoi ripristinarla in qualsiasi momento senza perdere alcun dato.'
        : 'Archivia questa lega in modo reversibile senza perdere partecipanti, punteggi o storico.';
    }
    if (archiveLeagueBtn) {
      archiveLeagueBtn.hidden = archived;
      archiveLeagueBtn.disabled = busy;
    }
    if (restoreLeagueBtn) {
      restoreLeagueBtn.hidden = !archived;
      restoreLeagueBtn.disabled = busy;
    }
    if (archiveLeagueWarningText) {
      const warning = buildArchiveWarning({
        league,
        hasLineups: (state.selectedLeagueLineups || []).length > 0,
        hasScores: (state.selectedLeagueScores || []).length > 0
      });
      archiveLeagueWarningText.textContent = warning.message;
    }
    if (archiveLeagueConfirm) archiveLeagueConfirm.hidden = archived || !state.confirmArchiveLeague;
    if (restoreLeagueConfirm) restoreLeagueConfirm.hidden = !archived || !state.confirmRestoreLeague;
    if (archiveLeagueConfirmYes) archiveLeagueConfirmYes.disabled = busy;
    if (restoreLeagueConfirmYes) restoreLeagueConfirmYes.disabled = busy;

    renderLeagueMembersAdmin(league);
  }
  renderLeagueMemberLineups(league);
  renderLeagueAdminLogs(league, state.selectedLeagueLogs || []);
}
function renderLeagueMembersAdmin(league) {
  if (!leagueMembersList) return;
  leagueMembersList.replaceChildren();
  const archived = isLeagueArchived(league);
  const members = [...(league.members || [])].sort((a, b) => {
    const rank = {owner: 0, admin: 1, member: 2};
    const diff = rank[memberRole(a, league)] - rank[memberRole(b, league)];
    return diff !== 0 ? diff : String(a.displayName || a.uid).localeCompare(String(b.displayName || b.uid), 'it');
  });
  if (!members.length) {
    leagueMembersList.append(el('p', 'game-small-inline', 'Nessun partecipante registrato.'));
    return;
  }
  for (const member of members) {
    const role = memberRole(member, league);
    const row = el('div', 'game-member-row');
    const info = el('div', 'game-member-info');
    info.append(el('strong', '', member.displayName || member.uid));
    const badge = el('span', 'game-role-badge', roleLabelText(role));
    badge.dataset.role = role;
    info.append(badge);
    row.append(info);

    if (role !== 'owner' && member.uid !== state.uid) {
      const actions = el('div', 'game-member-actions');
      const roleBtn = el(
        'button',
        'btn btn-ghost',
        role === 'admin' ? 'Rimuovi co-admin' : 'Promuovi a co-admin'
      );
      roleBtn.type = 'button';
      roleBtn.disabled = archived || state.loading || state.archivingLeague;
      roleBtn.dataset.setMemberRole = member.uid;
      roleBtn.dataset.nextRole = role === 'admin' ? 'member' : 'admin';
      actions.append(roleBtn);

      if (!archived && state.confirmRemoveMemberUid === member.uid) {
        const confirmYes = el('button', 'btn btn-danger', 'Conferma rimozione');
        confirmYes.type = 'button';
        confirmYes.disabled = state.loading || state.archivingLeague;
        confirmYes.dataset.confirmRemoveMember = member.uid;
        const confirmNo = el('button', 'btn btn-ghost', 'Annulla');
        confirmNo.type = 'button';
        confirmNo.dataset.cancelRemoveMember = member.uid;
        actions.append(confirmYes, confirmNo);
      } else {
        const removeBtn = el('button', 'btn btn-danger', 'Rimuovi');
        removeBtn.type = 'button';
        removeBtn.disabled = archived || state.loading || state.archivingLeague;
        removeBtn.dataset.askRemoveMember = member.uid;
        actions.append(removeBtn);
      }
      row.append(actions);
    }
    leagueMembersList.append(row);
  }
}
function renderLeagueAdminLogs(league, logs) {
  if (!leagueAdminLogs) return;
  leagueAdminLogs.replaceChildren();
  const sorted = [...logs].sort((a, b) => {
    const ms = item => item.createdAt?.toMillis?.() ?? new Date(item.createdAt?.toDate?.() || item.createdAt || 0).getTime();
    return ms(b) - ms(a);
  });
  if (!sorted.length) {
    leagueAdminLogs.append(el('p', 'game-small-inline', 'Nessuna operazione amministrativa registrata per questa lega.'));
    return;
  }
  for (const item of sorted) {
    const row = el('div', 'game-event-row');
    const targetMember = item.targetUid
      ? league.members?.find(person => person.uid === item.targetUid)
      : null;
    const targetSuffix = item.targetUid ? ` · ${targetMember?.displayName || item.targetUid}` : '';
    row.append(el('strong', '', `${adminActionLabel(item.action)}${targetSuffix}`));
    row.append(el('p', '', item.reason || 'Motivazione non disponibile'));
    if (item.before != null || item.after != null) {
      row.append(el('p', 'game-small-inline', `${item.before ?? '—'} → ${item.after ?? '—'}`));
    }
    row.append(el('small', '', `${item.actorEmail || item.actorUid || 'owner'} · ${auditTime(item.createdAt)} · ID ${item.id}`));
    leagueAdminLogs.append(row);
  }
}
function formatShortInviteCode(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return '';
  return clean.length > 5 ? `${clean.slice(0, 4)}…${clean.slice(-2)}` : clean;
}
function formatLeagueDate(value) {
  const ms = parseKickoffTimestampMs(value);
  if (ms == null) return '';
  return new Date(ms).toLocaleDateString('it-IT', {timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric'});
}
function leagueDistinguisher(league) {
  const parts = [];
  const shortCode = formatShortInviteCode(league?.inviteCode);
  if (shortCode) parts.push(`Cod. ${shortCode}`);
  const created = formatLeagueDate(league?.createdAt);
  if (created) parts.push(`Creata il ${created}`);
  if (!parts.length && league?.id) parts.push(`ID ${String(league.id).slice(0, 6)}`);
  return parts.join(' · ');
}
function getMergedOfficialRoundsMetadata() {
  const combined = new Map();
  for (let r = 1; r <= SERIE_A_TOTAL_ROUNDS; r++) {
    combined.set(r, {matches: getMergedRoundMatches(r)});
  }
  return buildOfficialRoundsMetadata(combined, SERIE_A_TOTAL_ROUNDS);
}
function lastLeagueStorageKey() {
  return state.uid ? `ficup_selected_league_v1_${state.uid}` : '';
}
function getSavedLeagueId() {
  const key = lastLeagueStorageKey();
  const storage = safeStorage();
  if (!key || !storage) return '';
  try {
    return String(storage.getItem(key) || '').trim();
  } catch {
    return '';
  }
}
function setSavedLeagueId(leagueId) {
  const key = lastLeagueStorageKey();
  const storage = safeStorage();
  if (!key || !storage) return;
  try {
    if (leagueId) storage.setItem(key, String(leagueId));
    else storage.removeItem(key);
  } catch {
    // Non critico se localStorage non è disponibile.
  }
}
function getActiveLeaguesList() {
  return (Array.isArray(state.leagues) ? state.leagues : []).filter(l => l && l.id && !isLeagueArchived(l));
}
function updateFormationLeagueBanner() {
  const actionBtn = $('formationLeagueActionBtn');
  const selectEl = $('formationLeagueSelect');
  const activeLeagues = getActiveLeaguesList();
  if (selectEl) {
    selectEl.replaceChildren();
    if (activeLeagues.length > 0) {
      for (const l of activeLeagues) {
        const opt = document.createElement('option');
        opt.value = l.id;
        opt.textContent = l.name || 'Lega privata';
        if (state.selectedLeague?.id === l.id) opt.selected = true;
        selectEl.append(opt);
      }
      selectEl.hidden = false;
      if (state.selectedLeague?.id && activeLeagues.some(l => l.id === state.selectedLeague.id)) {
        selectEl.value = state.selectedLeague.id;
      }
    } else {
      selectEl.hidden = true;
    }
  }
  if (formationLeagueName) {
    if (activeLeagues.length > 0) {
      formationLeagueName.textContent = 'Lega';
    } else {
      formationLeagueName.textContent = 'Crea o unisciti a una lega';
    }
  }
  if (formationLeagueHint) {
    formationLeagueHint.hidden = true;
    formationLeagueHint.textContent = '';
  }
  if (actionBtn) {
    actionBtn.textContent = 'Crea o unisciti';
    actionBtn.hidden = activeLeagues.length > 0;
  }
}
function updateLeagueSummaryMeta(league) {
  if (!leagueMeta) return;
  leagueMeta.replaceChildren();
  if (!league) {
    if (gameLeagueRoleExplain) gameLeagueRoleExplain.textContent = '';
    return;
  }
  if (isLeagueArchived(league)) {
    leagueMeta.append(el('span', 'league-archived-tag', 'Archiviata (sola lettura)'));
  }
  const role = myLeagueRole(league);
  if (role === 'owner' || role === 'admin' || league.members?.length) {
    const roleChip = el('span', 'league-meta-chip is-role', role === 'owner' ? 'Admin della lega' : role === 'admin' ? 'Co-admin lega' : 'Partecipante');
    leagueMeta.append(roleChip);
  }
  if (Array.isArray(league.members) && league.members.length) {
    leagueMeta.append(el('span', 'league-meta-chip', `${league.members.length} ${league.members.length === 1 ? 'partecipante' : 'partecipanti'}`));
  }
  const shortCode = formatShortInviteCode(league.inviteCode);
  if (shortCode) {
    leagueMeta.append(el('span', 'league-meta-chip', `Cod. ${shortCode}`));
  }
  const created = formatLeagueDate(league.createdAt);
  if (created) {
    leagueMeta.append(el('span', 'league-meta-chip', `Creata il ${created}`));
  }
  if (gameLeagueRoleExplain) {
    gameLeagueRoleExplain.textContent = role === 'owner'
      ? 'Admin della lega (creatore): puoi rinominarla, rigenerare il codice, gestire i membri e consultare formazioni e registro.'
      : role === 'admin'
      ? 'Co-admin della lega: puoi consultare formazioni e registro della lega.'
      : 'Ruolo Partecipante: puoi inviare la tua formazione e consultare calendario e classifiche.';
  }
}
function setActiveLeagueTab(tab) {
  const allowed = new Set(['classifica', 'partecipanti', 'competizioni', 'calendario', 'scambi', 'regole']);
  const next = allowed.has(tab) ? tab : 'classifica';
  state.activeLeagueTab = next;
  if (leagueTabsBar) {
    leagueTabsBar.querySelectorAll('[data-league-tab]').forEach(btn => {
      const active = btn.dataset.leagueTab === next;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
      if (active && typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({behavior: 'smooth', inline: 'center', block: 'nearest'});
      }
    });
  }
  document.querySelectorAll('[data-league-panel]').forEach(panel => {
    panel.hidden = panel.dataset.leaguePanel !== next;
  });
}
function renderLeagueParticipantsTab(league) {
  if (!leagueParticipantsPublicList) return;
  const members = [...(league?.members || [])].sort((a, b) => {
    const rank = {owner: 0, admin: 1, member: 2};
    const diff = rank[memberRole(a, league)] - rank[memberRole(b, league)];
    return diff !== 0 ? diff : String(a.displayName || a.uid).localeCompare(String(b.displayName || b.uid), 'it');
  });
  if (leagueParticipantsCount) leagueParticipantsCount.textContent = String(members.length);
  leagueParticipantsPublicList.replaceChildren();
  if (!members.length) {
    leagueParticipantsPublicList.append(el('p', 'game-small-inline', 'Nessun partecipante confermato caricato per questa lega.'));
  } else {
    for (const member of members) {
      const role = memberRole(member, league);
      const row = el('div', 'league-member-public-row');
      const nameLabel = member.uid === state.uid
        ? `${member.displayName || member.uid} (tu)`
        : (member.displayName || member.uid);
      row.append(el('strong', '', nameLabel));
      const badge = el('span', 'game-role-badge', `${roleLabelText(role)} · Confermato`);
      badge.dataset.role = role;
      row.append(badge);
      leagueParticipantsPublicList.append(row);
    }
  }
  if (leaguePendingInvitesList) {
    leaguePendingInvitesList.replaceChildren();
    if (!league) {
      leaguePendingInvitesList.append(el('p', 'game-small-inline', 'Seleziona una lega per verificare lo stato degli inviti.'));
    } else if (isLeagueArchived(league)) {
      leaguePendingInvitesList.append(el('p', 'game-small-inline', 'Lega archiviata: il codice invito è sospeso e non accetta nuovi ingressi.'));
    } else {
      const row = el('div', 'league-member-public-row');
      const left = el('div');
      left.append(
        el('strong', '', league.inviteCode ? `Codice invito aperto: ${league.inviteCode}` : 'Invito aperto tramite link'),
        el('small', 'game-small-inline', ' Chi ha questo codice o link non è ancora nella lega finché non accede e non conferma l’iscrizione.')
      );
      row.append(left, el('span', 'game-role-badge', 'In attesa di accettazione'));
      leaguePendingInvitesList.append(row);
    }
  }
}
function renderLeagueCompetitionTab(league, schedule) {
  if (leagueCompetitionSummary) {
    leagueCompetitionSummary.replaceChildren();
    const memberCount = league?.members?.length || 0;
    const ready = memberCount >= 2;
    const boxFormat = el('div', 'league-info-box');
    boxFormat.append(el('h5', '', 'Formula attiva'));
    boxFormat.append(el('p', '', 'Campionato H2H (scontri diretti andata e ritorno) allineato alle giornate reali Serie A (Giornata 1–26). Punti: 3 vittoria · 1 pareggio · 0 sconfitta.'));
    const boxStatus = el('div', 'league-info-box');
    boxStatus.append(el('h5', '', 'Stato calendario competizione'));
    if (!ready) {
      boxStatus.append(el('p', '', `In attesa di almeno 2 partecipanti confermati (attualmente ${memberCount}). Condividi il codice invito per generare il calendario.`));
    } else {
      const roundCount = schedule?.rounds?.length || 0;
      const byeText = memberCount % 2 === 1 ? ' Riposo automatico attivo (numero dispari).' : '';
      boxStatus.append(el('p', '', `Attiva · ${roundCount} giornate programmate per ${memberCount} partecipanti.${byeText}`));
    }
    const boxNext = el('div', 'league-info-box');
    boxNext.append(el('h5', '', 'Prossima azione'));
    boxNext.append(el('p', '', !ready
      ? 'Invita almeno un altro partecipante usando codice o WhatsApp.'
      : isLeagueArchived(league)
      ? 'Lega archiviata in sola lettura: solo l’organizzatore può ripristinarla.'
      : 'Schiera la formazione prima della scadenza; l’ADMIN Fanta Futsal convalida i tabellini reali.'));
    const boxMissing = el('div', 'league-info-box');
    boxMissing.append(el('h5', '', 'Limiti attuali'));
    const ul = document.createElement('ul');
    for (const text of [
      '1 sola competizione H2H automatica per lega (nessuna coppa o multi-competizione separata)',
      '1 sola squadra account collegabile alle leghe ufficiali',
      'Nessun limite massimo iscritti configurabile o rigenerazione manuale calendario'
    ]) {
      ul.append(el('li', '', text));
    }
    boxMissing.append(ul);
    leagueCompetitionSummary.append(boxFormat, boxStatus, boxNext, boxMissing);
  }
  if (leagueCompStandingsPreview) {
    leagueCompStandingsPreview.replaceChildren();
    if (!league) {
      leagueCompStandingsPreview.append(el('p', 'game-small-inline', 'Seleziona una lega per consultare la classifica della competizione.'));
    } else if ((schedule?.totalMembers || 0) < 2) {
      leagueCompStandingsPreview.append(el('p', 'game-small-inline', 'Servono almeno 2 partecipanti confermati per la classifica H2H della competizione.'));
    } else {
      leagueCompStandingsPreview.append(buildH2HTable(schedule));
    }
  }
  if (leagueCompCalendarPreview) {
    leagueCompCalendarPreview.replaceChildren();
    if (!league) {
      leagueCompCalendarPreview.append(el('p', 'game-small-inline', 'Seleziona una lega per consultare il calendario della competizione.'));
    } else if ((schedule?.totalMembers || 0) < 2 || !(schedule?.rounds?.length)) {
      leagueCompCalendarPreview.append(el('p', 'game-small-inline', 'Il calendario della competizione verrà generato appena ci saranno almeno 2 partecipanti confermati.'));
    } else {
      const targetId = currentRoundId();
      const targetRound = (targetId && schedule.rounds.find(r => String(r.roundId) === String(targetId)))
        || schedule.rounds.find(r => r.status !== 'scored')
        || schedule.rounds[0];
      if (targetRound) {
        leagueCompCalendarPreview.append(el('p', 'game-small-inline', `Giornata ${targetRound.roundId} (${targetRound.leg}) · ${h2hRoundStatusLabel(targetRound.status)}`));
        for (const m of (targetRound.matches || []).slice(0, 6)) {
          const scored = m.homePoints != null && m.awayPoints != null;
          const row = el('div', 'league-member-public-row');
          row.append(
            el('strong', '', `${m.homeName} vs ${m.awayName}`),
            el('span', 'game-role-badge', scored ? `${m.homePoints} – ${m.awayPoints}` : 'Programmata')
          );
          leagueCompCalendarPreview.append(row);
        }
        if (targetRound.byeName) {
          const byeRow = el('div', 'league-member-public-row');
          byeRow.append(el('strong', '', `Riposo: ${targetRound.byeName}`), el('span', 'game-role-badge', '0 pt'));
          leagueCompCalendarPreview.append(byeRow);
        }
      }
    }
  }
}
function renderLeagueCalendarTabSummary(schedule) {
  if (!leagueTabCalendarSummary) return;
  const matchup = findMyUpcomingH2HMatch(schedule);
  if (!state.selectedLeague) {
    leagueTabCalendarSummary.textContent = 'Seleziona una lega per vedere la prossima sfida.';
  } else if ((state.selectedLeague.members?.length || 0) < 2) {
    leagueTabCalendarSummary.textContent = 'Servono almeno 2 partecipanti per generare gli scontri diretti fantasy.';
  } else if (matchup?.isBye) {
    leagueTabCalendarSummary.textContent = `Giornata ${matchup.roundId}: turno di riposo automatico (0 pt H2H).`;
  } else if (matchup?.opponentName) {
    leagueTabCalendarSummary.textContent = `Prossima sfida · Giornata ${matchup.roundId}: contro ${matchup.opponentName} (${matchup.isHome ? 'Casa' : 'Trasferta'}).`;
  } else {
    leagueTabCalendarSummary.textContent = 'Consulta il calendario completo delle sfide andata e ritorno.';
  }
}
function findMyUpcomingH2HMatch(schedule) {
  if (!state.uid || !schedule?.rounds?.length) return null;
  const activeId = currentRoundId();
  const candidates = activeId
    ? [...schedule.rounds.filter(r => String(r.roundId) === activeId), ...schedule.rounds.filter(r => r.status !== 'scored')]
    : [...schedule.rounds.filter(r => r.status !== 'scored'), schedule.rounds[schedule.rounds.length - 1]];
  const seen = new Set();
  for (const round of candidates) {
    if (!round || seen.has(round.roundId)) continue;
    seen.add(round.roundId);
    if (round.byeUid === state.uid) {
      return {roundId: round.roundId, isBye: true, status: round.status, opponentName: null};
    }
    const match = (round.matches || []).find(m => m.homeUid === state.uid || m.awayUid === state.uid);
    if (match) {
      const isHome = match.homeUid === state.uid;
      return {
        roundId: round.roundId,
        isBye: false,
        isHome,
        status: round.status,
        opponentName: isHome ? match.awayName : match.homeName,
        myPoints: isHome ? match.homePoints : match.awayPoints,
        oppPoints: isHome ? match.awayPoints : match.homePoints
      };
    }
  }
  return null;
}
function resolveNextRealSerieAMatch() {
  const nowMs = Date.now();
  const baseRound = Number(state.serieAOverview?.currentRound || serieASnapshot?.currentRound || 13);
  const candidates = [];
  for (let r = Math.max(1, baseRound - 1); r <= SERIE_A_TOTAL_ROUNDS; r++) {
    const matches = getMergedRoundMatches(r);
    for (const m of matches) {
      if (m.status === 'final' || m.status === 'postponed' || m.status === 'suspended') continue;
      const ms = parseKickoffTimestampMs(m.kickoffIso || m.kickoffAt);
      if (ms != null && ms >= nowMs - 2 * 60 * 60 * 1000) {
        candidates.push({match: m, ms, roundNumber: r});
      }
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.ms - b.ms);
  return candidates[0];
}
function findLastPlayedH2HMatch(schedule) {
  if (!state.uid || !schedule?.rounds?.length) return null;
  const scored = schedule.rounds.filter(r => r && r.status === 'scored');
  if (!scored.length) return null;
  const latest = scored[scored.length - 1];
  if (latest.byeUid === state.uid) {
    return {roundId: latest.roundId, isBye: true, status: 'scored'};
  }
  const match = (latest.matches || []).find(m => m.homeUid === state.uid || m.awayUid === state.uid);
  if (!match) return null;
  const isHome = match.homeUid === state.uid;
  return {
    roundId: latest.roundId,
    isBye: false,
    isHome,
    status: 'scored',
    opponentName: isHome ? match.awayName : match.homeName,
    myPoints: isHome ? match.homePoints : match.awayPoints,
    oppPoints: isHome ? match.awayPoints : match.homePoints
  };
}
function resolveCountdownTarget() {
  const kickoff = roundKickoff();
  if (state.activeRound?.status === 'open' && kickoff) {
    const rId = currentRoundId();
    return {
      source: 'admin-round',
      roundNumber: rId ? Number(rId) : null,
      ms: kickoff.getTime(),
      label: rId ? `Giornata ${rId} · Aperta` : 'Giornata aperta',
      sub: `Scadenza futsal: ${formatRomeDateTimeLabel(kickoff)} (Europe/Rome)`
    };
  }
  const nextReal = resolveNextRealSerieAMatch();
  if (nextReal && Number.isFinite(nextReal.ms)) {
    return {
      source: 'serie-a-calendar',
      roundNumber: nextReal.roundNumber,
      ms: nextReal.ms,
      label: `Giornata ${nextReal.roundNumber} · ${nextReal.match.homeTeamName} – ${nextReal.match.awayTeamName}`,
      sub: `Prossima gara Serie A · ${formatRomeDateTimeLabel(nextReal.ms)} (Europe/Rome)`
    };
  }
  return null;
}
function formatCountdownCompact(diffMs) {
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'In corso';
  const totalSec = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (days > 0) return `${days}g ${hh}:${mm}:${ss}`;
  return `${hh}:${mm}:${ss}`;
}
function renderStylishCountdown(node, target, diffMs) {
  if (!node) return;
  node.replaceChildren();
  if (!target || diffMs <= 0) {
    const label = !target
      ? (state.activeRound?.status === 'closed' ? 'Chiusa' : 'Dato non disponibile')
      : (target.source === 'admin-round' ? 'Scadenza raggiunta' : 'In corso');
    node.append(el('span', 'cd-status-pill', label));
    return;
  }
  const totalSec = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const grid = el('div', 'cd-grid');
  const units = [
    [String(days).padStart(2, '0'), 'Giorni'],
    [String(hours).padStart(2, '0'), 'Ore'],
    [String(mins).padStart(2, '0'), 'Min'],
    [String(secs).padStart(2, '0'), 'Sec']
  ];
  for (const [val, lbl] of units) {
    const box = el('div', 'cd-unit');
    box.append(el('span', 'cd-num', val), el('span', 'cd-lbl', lbl));
    grid.append(box);
  }
  node.append(grid);
}
function updateDashboardCountdown() {
  const target = resolveCountdownTarget();
  const diff = target ? target.ms - Date.now() : -1;
  const compactText = !target
    ? (state.activeRound?.status === 'closed' ? 'Chiusa' : 'Dato non disponibile')
    : diff > 0
    ? formatCountdownCompact(diff)
    : (target.source === 'admin-round' ? 'Chiusa' : 'In corso');

  renderStylishCountdown(dashCountdown, target, diff);
  if (lineupCountdownPill) lineupCountdownPill.textContent = compactText;
  if (dashNextFantasyRound && target && target.source === 'serie-a-calendar' && !currentRoundId()) {
    dashNextFantasyRound.textContent = target.label;
  }
  if (dashDeadline && target && target.source === 'serie-a-calendar' && !(currentRoundId() && roundKickoff())) {
    dashDeadline.textContent = target.sub;
  }
  const roundStatusEl = $('gameRoundStatus');
  if (roundStatusEl && target && !(currentRoundId() && roundKickoff())) {
    roundStatusEl.textContent = target.sub;
  }
}
function ensureDashboardTimer() {
  if (dashCountdownTimer) {
    window.clearInterval(dashCountdownTimer);
    dashCountdownTimer = null;
  }
  const target = resolveCountdownTarget();
  if (target && target.ms > Date.now()) {
    dashCountdownTimer = window.setInterval(updateDashboardCountdown, 1000);
  }
}
function renderParticipantDashboard() {
  if (!dashGreeting) return;
  if (!state.uid) {
    dashGreeting.textContent = '';
    if (dashTeamName) dashTeamName.textContent = 'La mia squadra';
    renderTeamLogoInto(dashTeamLogo, 'ficup-logo.jpg', 'La mia squadra');
    if (dashSubtitle) dashSubtitle.textContent = '';
    if (dashRosterBadge) {
      dashRosterBadge.classList.remove('is-ok', 'is-warn');
      dashRosterBadge.textContent = '10 giocatori · 100 cr';
    }
    if (dashSwapsBadge) dashSwapsBadge.textContent = '3 cambi disponibili';
    if (dashLineupStatus) {
      dashLineupStatus.classList.remove('is-ok', 'is-warn', 'is-closed');
      dashLineupStatus.textContent = 'Da inserire';
      dashLineupStatus.classList.add('is-warn');
    }
    if (dashOpponentBadge) dashOpponentBadge.hidden = true;
    if (dashOpponent) dashOpponent.textContent = 'Da calendario ufficiale';
    if (dashOpponentSub) dashOpponentSub.textContent = '';
    if (dashLastMatch) dashLastMatch.textContent = 'Dati ufficiali';
    if (dashLastMatchSub) dashLastMatchSub.textContent = '';
    if (dashMiniTeamsLogos) {
      dashMiniTeamsLogos.replaceChildren();
      const m1 = el('span', 'team-logo-badge is-sm is-active-mini');
      renderTeamLogoInto(m1, 'ficup-logo.jpg', 'La mia squadra');
      dashMiniTeamsLogos.append(m1);
    }
    if (dashPrimaryCta) {
      dashPrimaryCta.textContent = 'Entra e schiera';
      dashPrimaryCta.dataset.appTab = 'formazione';
      dashPrimaryCta.dataset.intent = 'lineup';
    }
    if (dashEditBtn) dashEditBtn.dataset.intent = 'create-team';
    if (dashTeamsRowBtn) dashTeamsRowBtn.dataset.intent = 'create-team';
    if (dashOpponentBtn) dashOpponentBtn.dataset.intent = 'join-league';
    if (dashLastMatchBtn) dashLastMatchBtn.dataset.intent = 'create-league';
    updateDashboardCountdown();
    ensureDashboardTimer();
    syncLineupHeader();
    return;
  }
  if (dashPrimaryCta) delete dashPrimaryCta.dataset.intent;
  if (dashEditBtn) delete dashEditBtn.dataset.intent;
  if (dashTeamsRowBtn) delete dashTeamsRowBtn.dataset.intent;
  if (dashOpponentBtn) delete dashOpponentBtn.dataset.intent;
  if (dashLastMatchBtn) delete dashLastMatchBtn.dataset.intent;
  const name = state.displayName || state.email.split('@')[0] || 'Allenatore';
  const teamLabel = activeTeamName();
  const activeLeagues = (Array.isArray(state.leagues) ? state.leagues : []).filter(l => !isLeagueArchived(l));
  const selected = state.selectedLeague;
  const leaguesPending = Boolean(state.leaguesLoading && !state.leaguesLoaded);

  dashGreeting.textContent = `Ciao, ${name}`;
  if (dashTeamName) dashTeamName.textContent = teamLabel;
  renderTeamLogoInto(dashTeamLogo, activeTeamLogoUrl() || 'ficup-logo.jpg', teamLabel);
  if (dashSubtitle) {
    if (isLocalTeamActive()) {
      dashSubtitle.textContent = 'Bozza salvata solo nel browser · nessuna lega collegata';
    } else if (selected) {
      dashSubtitle.textContent = `${selected.name || 'Lega privata'} · Campionato H2H`;
    } else if (leaguesPending) {
      dashSubtitle.textContent = 'Caricamento leghe e competizioni…';
    } else if (activeLeagues.length === 1) {
      dashSubtitle.textContent = `${activeLeagues[0].name || 'Lega privata'} · Campionato H2H`;
    } else if (activeLeagues.length > 1) {
      dashSubtitle.textContent = `${activeLeagues.length} leghe attive · seleziona una lega`;
    } else {
      dashSubtitle.textContent = 'Nessuna lega attiva: crea o entra in una lega per le sfide.';
    }
  }

  const rId = currentRoundId();
  const kickoff = roundKickoff();
  const countdownTarget = resolveCountdownTarget();
  if (dashNextFantasyRound) {
    if (rId) {
      const stLabel = state.activeRound?.status === 'open'
        ? (kickoff && kickoff.getTime() <= Date.now() ? 'In corso (bloccata)' : 'Aperta')
        : state.activeRound?.scoringComplete === true ? 'Calcolata' : 'Chiusa (in attesa calcolo)';
      dashNextFantasyRound.textContent = `Giornata ${rId} · ${stLabel}`;
      if (dashNextFantasySub) dashNextFantasySub.textContent = '';
    } else if (countdownTarget?.source === 'serie-a-calendar') {
      dashNextFantasyRound.textContent = countdownTarget.label;
      if (dashNextFantasySub) dashNextFantasySub.textContent = '';
    } else {
      dashNextFantasyRound.textContent = 'Dato non disponibile';
      if (dashNextFantasySub) dashNextFantasySub.textContent = '';
    }
  }
  if (dashDeadline) {
    if (rId && kickoff) {
      dashDeadline.textContent = `Scadenza futsal: ${formatRomeDateTimeLabel(kickoff)} (Europe/Rome)`;
    } else if (countdownTarget?.source === 'serie-a-calendar') {
      dashDeadline.textContent = countdownTarget.sub;
    } else {
      dashDeadline.textContent = 'Scadenza futsal: dato non disponibile';
    }
  }
  updateDashboardCountdown();
  ensureDashboardTimer();

  if (dashRosterBadge) {
    dashRosterBadge.classList.remove('is-ok', 'is-warn');
    if (state.rosterComplete) {
      dashRosterBadge.textContent = 'Rosa completa';
      dashRosterBadge.classList.add('is-ok');
    } else {
      const count = Array.isArray(state.draftRoster) ? state.draftRoster.length : 0;
      dashRosterBadge.textContent = `${count}/${RULES.rosterSize} in bozza`;
      dashRosterBadge.classList.add('is-warn');
    }
  }
  if (dashSwapsBadge) {
    const remaining = Math.max(0, RULES.maxTransfers - (state.transferCount || 0));
    dashSwapsBadge.textContent = `${remaining} ${remaining === 1 ? 'cambio disponibile' : 'cambi disponibili'}`;
  }
  if (dashMiniTeamsLogos && state.teamsState) {
    const teams = listAllTeams(state.teamsState, state.officialTeamSnapshot || {
      roster: state.roster,
      rosterComplete: state.rosterComplete,
      draftRoster: state.draftRoster,
      lineup: state.lineup,
      slotMovOrder: state.slotMovOrder,
      transferCount: state.transferCount
    });
    dashMiniTeamsLogos.replaceChildren();
    for (const team of teams) {
      const mini = el('span', `team-logo-badge is-sm${team.id === state.teamsState.activeTeamId ? ' is-active-mini' : ''}`);
      mini.title = team.name;
      renderTeamLogoInto(mini, team.logoDataUrl || 'ficup-logo.jpg', team.name);
      dashMiniTeamsLogos.append(mini);
    }
  }

  if (dashLineupStatus) {
    dashLineupStatus.classList.remove('is-ok', 'is-warn', 'is-closed');
    if (!state.rosterComplete) {
      dashLineupStatus.textContent = 'Da inserire';
      if (dashLineupSub) dashLineupSub.textContent = `Completa prima la rosa (${state.draftRoster.length}/${RULES.rosterSize} giocatori).`;
      dashLineupStatus.classList.add('is-warn');
    } else if (isLocalTeamActive()) {
      dashLineupStatus.textContent = state.selectedLeagueLineupSaved ? 'Salvata' : 'Da inserire';
      if (dashLineupSub) {
        dashLineupSub.textContent = state.selectedLeagueLineupSaved
          ? 'Salvata come bozza locale nel browser.'
          : 'Seleziona 1 portiere, 4 di movimento e capitano.';
      }
      dashLineupStatus.classList.add(state.selectedLeagueLineupSaved ? 'is-ok' : 'is-warn');
    } else if (!selected) {
      dashLineupStatus.textContent = leaguesPending ? 'Caricamento…' : 'Da inserire';
      if (dashLineupSub) {
        dashLineupSub.textContent = leaguesPending
          ? 'Verifica leghe in corso…'
          : '';
      }
      dashLineupStatus.classList.add('is-warn');
    } else if (isLeagueArchived(selected)) {
      dashLineupStatus.textContent = 'Chiusa';
      if (dashLineupSub) dashLineupSub.textContent = 'La lega selezionata è archiviata in sola lettura.';
      dashLineupStatus.classList.add('is-closed');
    } else if (!rId) {
      dashLineupStatus.textContent = 'Chiusa';
      if (dashLineupSub) dashLineupSub.textContent = 'Nessuna giornata futsal aperta al momento.';
      dashLineupStatus.classList.add('is-closed');
    } else if (state.selectedLeagueLineupSaved) {
      dashLineupStatus.textContent = 'Salvata';
      if (dashLineupSub) dashLineupSub.textContent = marketOpen() ? `Modificabile fino al calcio d’inizio (Giornata ${rId}).` : `Bloccata dopo la scadenza (Giornata ${rId}).`;
      dashLineupStatus.classList.add('is-ok');
    } else if (marketOpen()) {
      dashLineupStatus.textContent = 'Da inserire';
      if (dashLineupSub) dashLineupSub.textContent = `Inserisci la formazione per Giornata ${rId}.`;
      dashLineupStatus.classList.add('is-warn');
    } else {
      dashLineupStatus.textContent = 'Chiusa';
      if (dashLineupSub) dashLineupSub.textContent = `Scadenza superata per Giornata ${rId}.`;
      dashLineupStatus.classList.add('is-closed');
    }
  }

  const matchup = findMyUpcomingH2HMatch(state.selectedLeagueSchedule);
  if (dashOpponent && dashOpponentSub) {
    if (leaguesPending && !selected) {
      if (dashOpponentBadge) dashOpponentBadge.hidden = true;
      dashOpponent.textContent = 'Caricamento leghe…';
      dashOpponentSub.textContent = '';
    } else if (!selected) {
      if (dashOpponentBadge) {
        dashOpponentBadge.hidden = true;
        dashOpponentBadge.textContent = 'VS';
      }
      dashOpponent.textContent = 'Nessuna lega attiva';
      dashOpponentSub.textContent = activeLeagues.length > 1
        ? 'Seleziona una delle tue leghe per vedere il prossimo avversario.'
        : 'Crea o entra in una lega per vedere la prossima sfida.';
    } else if ((selected.members?.length || 0) < 2) {
      if (dashOpponentBadge) {
        dashOpponentBadge.hidden = false;
        dashOpponentBadge.textContent = '02';
      }
      dashOpponent.textContent = 'In attesa iscritti';
      dashOpponentSub.textContent = 'Servono almeno 2 partecipanti nella lega.';
    } else if (matchup?.isBye) {
      if (dashOpponentBadge) {
        dashOpponentBadge.hidden = false;
        dashOpponentBadge.textContent = 'BYE';
      }
      dashOpponent.textContent = 'Riposo';
      dashOpponentSub.textContent = `Giornata ${matchup.roundId} · turno automatico (0 pt H2H).`;
    } else if (matchup?.opponentName) {
      if (dashOpponentBadge) {
        dashOpponentBadge.hidden = false;
        dashOpponentBadge.textContent = teamInitials(matchup.opponentName);
      }
      dashOpponent.textContent = matchup.opponentName;
      dashOpponentSub.textContent = `Giornata ${matchup.roundId} · ${matchup.isHome ? 'Casa' : 'Trasferta'}`;
    } else {
      if (dashOpponentBadge) {
        dashOpponentBadge.hidden = true;
        dashOpponentBadge.textContent = 'VS';
      }
      dashOpponent.textContent = 'Dato non disponibile';
      dashOpponentSub.textContent = 'Nessun incontro programmato nel calendario della lega.';
    }
  }

  const lastPlayed = findLastPlayedH2HMatch(state.selectedLeagueSchedule);
  if (dashLastMatch && dashLastMatchSub) {
    if (!selected) {
      dashLastMatch.textContent = 'Nessuna gara';
      dashLastMatchSub.textContent = activeLeagues.length ? 'Seleziona una lega per vedere i risultati.' : 'Entra in una lega per consultare i risultati.';
    } else if (!lastPlayed) {
      dashLastMatch.textContent = 'Nessuna gara conclusa';
      dashLastMatchSub.textContent = 'I risultati compaiono dopo la convalida ufficiale.';
    } else if (lastPlayed.isBye) {
      dashLastMatch.textContent = `Giornata ${lastPlayed.roundId} · Riposo`;
      dashLastMatchSub.textContent = 'Calcolo confermato · 0 pt H2H.';
    } else {
      dashLastMatch.textContent = `${lastPlayed.myPoints ?? '—'}–${lastPlayed.oppPoints ?? '—'} vs ${lastPlayed.opponentName}`;
      dashLastMatchSub.textContent = `Giornata ${lastPlayed.roundId} · Calcolo ufficiale confermato`;
    }
  }

  const nextReal = resolveNextRealSerieAMatch();
  if (dashNextRealMatch && dashNextRealMatchSub) {
    if (nextReal) {
      dashNextRealMatch.textContent = `${nextReal.match.homeTeamName} – ${nextReal.match.awayTeamName}`;
      dashNextRealMatchSub.textContent = `Giornata ${nextReal.roundNumber} · ${formatRomeDateTimeLabel(nextReal.ms)} (Europe/Rome)`;
    } else {
      dashNextRealMatch.textContent = 'Dato non disponibile';
      dashNextRealMatchSub.textContent = 'Serie A Kinto (Calcio a 5)';
    }
  }

  if (dashLeagueInfo && dashRosterInfo) {
    dashLeagueInfo.textContent = selected ? (selected.name || 'Lega privata') : `${activeLeagues.length} ${activeLeagues.length === 1 ? 'lega attiva' : 'leghe attive'}`;
    dashRosterInfo.textContent = selected
      ? `Campionato H2H · ${selected.members?.length || 0} iscritti`
      : activeLeagues.length === 0
      ? 'Crea o unisciti a una lega'
      : 'Scegli una lega attiva';
  }

  if (dashPrimaryCta) {
    dashPrimaryCta.textContent = state.selectedLeagueLineupSaved ? 'Modifica formazione' : 'Entra e schiera';
    dashPrimaryCta.dataset.appTab = 'formazione';
  }
  syncLineupHeader();
}
function createLeagueListButton(league, selectedId, archived = false) {
  const isSelected = league.id === selectedId;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `game-league-button${isSelected ? ' is-selected' : ''}${archived ? ' is-archived' : ''}`;
  button.dataset.openLeague = league.id;
  button.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

  const head = el('span', 'game-league-btn-head');
  head.append(el('strong', 'game-league-btn-name', league.name || 'Lega privata'));
  if (archived) {
    head.append(el('span', 'league-archived-tag', 'Archiviata'));
  }
  if (isSelected) {
    head.append(el('span', 'game-league-selected-tag', 'Selezionata'));
  }
  button.append(head);

  const meta = leagueDistinguisher(league);
  if (meta) {
    button.append(el('span', 'game-league-btn-meta', meta));
  }
  return button;
}
function renderLeagueList(leagues, selectedId) {
  leagueList.replaceChildren();
  if (archivedLeagueList) archivedLeagueList.replaceChildren();
  const seen = new Set();
  const active = [];
  const archived = [];
  for (const league of leagues) {
    if (!league?.id || seen.has(league.id)) continue;
    seen.add(league.id);
    if (isLeagueArchived(league)) archived.push(league);
    else active.push(league);
  }
  const createJoinDetails = $('leagueCreateJoinDetails');
  const activeHint = $('leagueActiveHint');
  if (!active.length) {
    if (activeHint) activeHint.textContent = 'Nessuna lega attiva';
    if (createJoinDetails) createJoinDetails.open = true;
    leagueList.append(el('p', 'game-small-inline', archived.length
      ? 'Nessuna lega attiva. Ripristina una lega archiviata oppure crea o unisciti a una lega qui sotto.'
      : 'Crea o unisciti a una lega qui sotto per iniziare.'));
  } else {
    if (activeHint) {
      activeHint.textContent = `${active.length} ${active.length === 1 ? 'lega attiva' : 'leghe attive'}`;
    }
    if (createJoinDetails && state.leaguesLoaded && !state.creatingLeague && !state.joiningLeague && !state.pendingInviteCode) {
      createJoinDetails.open = false;
    }
    for (const league of active) {
      leagueList.append(createLeagueListButton(league, selectedId, false));
    }
  }
  if (archivedLeaguesDetails && archivedLeaguesCount && archivedLeagueList) {
    archivedLeaguesCount.textContent = String(archived.length);
    archivedLeaguesDetails.hidden = archived.length === 0;
    for (const league of archived) {
      archivedLeagueList.append(createLeagueListButton(league, selectedId, true));
    }
    if (archived.some(league => league.id === selectedId)) {
      archivedLeaguesDetails.open = true;
    }
  }
}
function showSavedLeagueFallback(league) {
  if (!league?.id) return;
  const archived = isLeagueArchived(league);
  if (!archived) setSavedLeagueId(league.id);
  renderLeagueList(state.leagues, league.id);
  leagueDetail.hidden = false;
  if (leagueArchivedBanner) leagueArchivedBanner.hidden = !archived;
  leagueTitle.textContent = league.name || 'Lega privata';
  updateLeagueSummaryMeta(league);
  updateFormationLeagueBanner();
  leagueInvite.textContent = archived
    ? 'Lega archiviata: il codice invito e i nuovi ingressi sono sospesi finché non la ripristini.'
    : league.inviteCode
      ? 'Lega salvata. Condividi il codice o il link su WhatsApp solo con gli amici che vuoi invitare.'
      : 'Lega salvata.';
  updateInviteShareControls(league);
}
async function loadLeagues() {
  state.leaguesLoading = true;
  try {
    const result = await loadLeaguesFlow({
      state,
      deps: {
        listUserLeagueIds: async () => {
          const index = await getDocs(collection(state.db, 'fantasyUserLeagues', state.uid, 'leagues'));
          return index.docs.map(item => item.id);
        },
        getLeagueById: async leagueId => {
          const leagueSnap = await getDoc(doc(state.db, 'fantasyLeagues', leagueId));
          return leagueSnap.exists() ? {id: leagueId, ...leagueSnap.data()} : null;
        },
        renderLeagueList: (leagues, selectedId) => {
          renderLeagueList(leagues, selectedId);
          leagueDetail.hidden = !selectedId;
        },
        onSelectionCleared: () => {
          state.selectedLeagueLogs = [];
          state.selectedLeagueLineups = [];
          state.selectedLeagueScores = [];
          state.selectedLeagueAdjustments = [];
          state.selectedLeagueSchedule = null;
          state.selectedLeagueLineupSaved = null;
          state.confirmRotateInvite = false;
          state.confirmRemoveMemberUid = null;
          state.confirmArchiveLeague = false;
          state.confirmRestoreLeague = false;
          if (leagueArchivedBanner) leagueArchivedBanner.hidden = true;
          updateFormationLeagueBanner();
          renderH2HViews();
          renderParticipantDashboard();
        },
        openLeague: leagueId => openLeague(leagueId)
      }
    });
    if (result?.status === 'loaded' && !state.selectedLeague) {
      const active = (Array.isArray(result.leagues) ? result.leagues : []).filter(l => l && l.id && !isLeagueArchived(l));
      let autoId = '';
      if (active.length === 1) {
        autoId = active[0].id;
      } else if (active.length > 1) {
        const savedId = getSavedLeagueId();
        autoId = (savedId && active.some(l => l.id === savedId)) ? savedId : active[0].id;
      }
      if (autoId) {
        setSavedLeagueId(autoId);
        await openLeague(autoId);
      } else {
        updateFormationLeagueBanner();
      }
    }
    return result;
  } finally {
    state.leaguesLoading = false;
    state.leaguesLoaded = true;
    updateFormationLeagueBanner();
    renderParticipantDashboard();
  }
}
async function openLeague(leagueId) {
  const league = state.leagues.find(item => item.id === leagueId);
  if (!league) return;
  const isDifferentLeague = state.selectedLeague?.id !== leagueId;
  if (isDifferentLeague) {
    state.confirmRotateInvite = false;
    state.confirmRemoveMemberUid = null;
    state.confirmArchiveLeague = false;
    state.confirmRestoreLeague = false;
    if (leagueManage) leagueManage.open = false;
  }
  const archived = isLeagueArchived(league);
  state.selectedLeague = league;
  if (!archived) setSavedLeagueId(leagueId);
  state.selectedLeagueLogs = [];
  state.selectedLeagueLineups = [];
  renderLeagueList(state.leagues, leagueId);
  leagueDetail.hidden = false;
  if (leagueArchivedBanner) leagueArchivedBanner.hidden = !archived;
  leagueTitle.textContent = league.name;
  updateLeagueSummaryMeta(league);
  updateFormationLeagueBanner();
  leagueInvite.textContent = archived
    ? 'Lega archiviata: nuovi ingressi e rotazioni codice sono sospesi finché resta archiviata.'
    : 'Condividi il codice o il link su WhatsApp solo con gli amici che vuoi invitare.';
  updateInviteShareControls(league);
  const [membersSnap, scoreSnap, lineupCorrectionsSnap, adjustmentsSnap] = await Promise.all([
    getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'members')),
    getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'scores')),
    getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'lineupCorrections')),
    getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'scoreAdjustments'))
  ]);
  state.selectedLeague.members = membersSnap.docs.map(item => ({uid: item.id, ...item.data()}));
  updateLeagueSummaryMeta(state.selectedLeague);
  const role = myLeagueRole(state.selectedLeague);
  if (role === 'owner' || role === 'admin' || state.isAdmin) {
    const [logsResult, lineupsResult] = await Promise.allSettled([
      getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'adminLogs')),
      getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'lineups'))
    ]);
    state.selectedLeagueLogs = logsResult.status === 'fulfilled'
      ? logsResult.value.docs.map(item => ({id: item.id, ...item.data()}))
      : [];
    state.selectedLeagueLineups = lineupsResult.status === 'fulfilled'
      ? lineupsResult.value.docs.map(item => ({id: item.id, ...item.data()}))
      : [];
  }
  const scores = scoreSnap.docs.map(item => item.data());
  const adjustments = adjustmentsSnap.docs.map(item => ({id: item.id, ...item.data()}));
  state.selectedLeagueScores = scores;
  state.selectedLeagueAdjustments = adjustments;
  state.selectedLeagueSchedule = generateLeagueH2HSchedule({
    league: state.selectedLeague,
    members: state.selectedLeague.members,
    rounds: state.roundsList,
    scores,
    adjustments,
    officialRounds: getMergedOfficialRoundsMetadata()
  });
  renderStandings(state.selectedLeague.members, scores, adjustments);
  renderH2HViews();
  renderLeagueParticipantsTab(state.selectedLeague);
  renderLeagueCompetitionTab(state.selectedLeague, state.selectedLeagueSchedule);
  renderLeagueCalendarTabSummary(state.selectedLeagueSchedule);
  setActiveLeagueTab(state.activeLeagueTab);
  renderCorrectionAudit(lineupCorrectionsSnap.docs, adjustmentsSnap.docs);
  renderLeagueManage();
  await loadLeagueLineup(leagueId);
  await loadTrades();
  updateRoundForms();
  renderParticipantDashboard();
}
function h2hRoundStatusLabel(status) {
  switch (status) {
    case 'scored': return 'Convalidata';
    case 'pending_score': return 'In attesa di conteggio';
    case 'live': return 'In corso';
    case 'open': return 'Giornata aperta';
    case 'waiting': return 'In attesa membri';
    default: return 'Programmata';
  }
}
function buildH2HTable(schedule) {
  const rows = schedule?.standings || [];
  if (!rows.length) {
    return el('p', 'game-small-inline', 'Nessun partecipante disponibile per la classifica H2H.');
  }
  const table = document.createElement('table');
  table.className = 'h2h-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['#', 'Allenatore', 'G', 'V', 'P', 'S', 'PF', 'PS', 'Pt']) {
    headRow.append(el('th', '', label));
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  rows.forEach((row, index) => {
    const tr = document.createElement('tr');
    if (row.uid === state.uid) tr.className = 'is-me';
    tr.append(
      el('td', '', String(index + 1)),
      el('td', '', row.displayName || row.uid),
      el('td', '', String(row.played)),
      el('td', '', String(row.wins)),
      el('td', '', String(row.draws)),
      el('td', '', String(row.losses)),
      el('td', '', String(row.fantasyFor)),
      el('td', '', String(row.fantasyAgainst)),
      el('td', 'h2h-pts-cell', String(row.h2hPoints))
    );
    tbody.append(tr);
  });
  table.append(thead, tbody);
  return table;
}
function renderH2HStandings(schedule) {
  for (const container of [h2hStandingsBox, leagueCalH2HStandingsBox]) {
    if (!container) continue;
    container.replaceChildren();
    if (!state.selectedLeague) {
      container.append(el('p', 'game-small-inline', 'Seleziona una lega privata per vedere la classifica degli scontri diretti (3-1-0).'));
      continue;
    }
    if ((schedule?.totalMembers || 0) < 2) {
      container.append(el('p', 'game-small-inline', 'Servono almeno 2 partecipanti nella lega per generare gli scontri diretti e la classifica H2H.'));
      continue;
    }
    container.append(buildH2HTable(schedule));
  }
}
function renderLeagueH2HCalendar(schedule) {
  if (leagueCalLeagueName && leagueCalLeagueHint) {
    if (state.selectedLeague) {
      const archived = isLeagueArchived(state.selectedLeague);
      leagueCalLeagueName.textContent = `${archived ? 'Lega archiviata: ' : 'Lega attiva: '}${state.selectedLeague.name || 'Lega privata'}`;
      leagueCalLeagueHint.textContent = `${state.selectedLeague.members?.length || 0} partecipanti · Andata e ritorno allineati alle giornate ufficiali Serie A 2026/27 (Giornata 1–26), con accoppiamenti stabili${archived ? ' · Lega in sola lettura' : ''}.`;
    } else {
      leagueCalLeagueName.textContent = getActiveLeaguesList().length === 0
        ? 'Crea o unisciti a una lega'
        : 'Scegli una lega attiva';
      leagueCalLeagueHint.textContent = 'Seleziona una lega privata nella sezione Leghe per consultare il calendario andata e ritorno degli scontri diretti.';
    }
  }
  if (!leagueCalGrid) return;
  leagueCalGrid.replaceChildren();

  if (!state.selectedLeague) {
    if (leagueCalRoundFilter) leagueCalRoundFilter.replaceChildren(new Option('Tutte le giornate', 'all'));
    if (leagueCalStatus) leagueCalStatus.textContent = 'Seleziona una lega privata nella sezione Classifiche.';
    return;
  }
  const rounds = schedule?.rounds || [];
  if (leagueCalRoundFilter) {
    const prevRound = leagueCalRoundFilter.value || 'all';
    leagueCalRoundFilter.replaceChildren(new Option('Tutte le giornate', 'all'));
    for (const r of rounds) {
      leagueCalRoundFilter.add(new Option(`Giornata ${r.roundId} · Serie A (${r.officialLeg || r.leg}) · H2H ${r.leg}`, r.roundId));
    }
    if ([...leagueCalRoundFilter.options].some(opt => opt.value === prevRound)) {
      leagueCalRoundFilter.value = prevRound;
    }
  }
  if ((schedule?.totalMembers || 0) < 2 || !rounds.length) {
    if (leagueCalStatus) {
      leagueCalStatus.textContent = schedule?.truncatedAtOfficialEnd
        ? 'Nessuna giornata residua disponibile nel calendario ufficiale Serie A (Giornata 1–26).'
        : 'Servono almeno 2 partecipanti nella lega per generare il calendario andata e ritorno.';
    }
    leagueCalGrid.append(el('p', 'game-small-inline', schedule?.truncatedAtOfficialEnd
      ? 'Tutte le 26 giornate del campionato Serie A 2026/27 risultano già avviate o concluse rispetto alla creazione della lega.'
      : 'Condividi il codice invito della lega con almeno un altro partecipante per avviare il calendario degli scontri diretti.'));
    return;
  }

  const phaseFilter = leagueCalPhaseFilter?.value || 'all';
  const roundFilter = leagueCalRoundFilter?.value || 'all';
  const visibleRounds = rounds.filter(r => {
    if (phaseFilter !== 'all' && r.leg !== phaseFilter) return false;
    if (roundFilter !== 'all' && r.roundId !== roundFilter) return false;
    return true;
  });

  if (leagueCalStatus) {
    const cycleInfo = schedule.cycleLength ? `Ciclo completo A/R: ${schedule.cycleLength} giornate` : '';
    const cohortInfo = schedule.cohortsChanged ? ' · Nuovi ingressi attivi dalle giornate successive senza alterare il passato' : '';
    const capInfo = schedule.truncatedAtOfficialEnd ? ` · ${schedule.unscheduledCycleRounds} giornate oltre Giornata 26 Serie A non programmate` : '';
    leagueCalStatus.textContent = `${visibleRounds.length} / ${rounds.length} giornate mostrate${cycleInfo ? ` · ${cycleInfo}` : ''}${cohortInfo}${capInfo}.`;
  }

  if (!visibleRounds.length) {
    leagueCalGrid.append(el('p', 'game-small-inline', 'Nessuna giornata corrisponde ai filtri selezionati.'));
    return;
  }

  for (const round of visibleRounds) {
    const card = el('article', 'h2h-round-card');
    const head = el('div', 'h2h-round-head');
    const titleWrap = el('div');
    const officialLabel = round.officialRoundNumber
      ? `Giornata ${round.roundId} · Serie A (${round.officialLeg || (round.officialRoundNumber <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno')})`
      : `Giornata ${round.roundId}`;
    titleWrap.append(el('h4', '', officialLabel));
    const subParts = [];
    if (round.cycleNumber > 1) subParts.push(`${round.cycleNumber}° Ciclo H2H`);
    subParts.push(`${round.cohortSize} partecipanti`);
    const kickoffRome = round.kickoffAt ? formatRomeDateTimeLabel(round.kickoffAt) : (round.officialKickoffRomeLabel || '');
    if (kickoffRome) subParts.push(`Kickoff ${kickoffRome}`);
    if (round.officialMatchTitle) subParts.push(`1ª gara: ${round.officialMatchTitle}`);
    titleWrap.append(el('p', 'h2h-round-sub', subParts.join(' · ')));

    const badges = el('div', 'h2h-round-badges');
    badges.append(el('span', `h2h-leg-badge${round.leg === 'Ritorno' ? ' is-ritorno' : ''}`, `H2H ${round.leg}`));
    const statusCls = round.status === 'scored' ? ' is-scored' : round.status === 'pending_score' ? ' is-pending' : '';
    badges.append(el('span', `h2h-status-badge${statusCls}`, h2hRoundStatusLabel(round.status)));
    head.append(titleWrap, badges);
    card.append(head);

    if (round.isNewJoinEpoch) {
      card.append(el('div', 'h2h-epoch-note', `Nuovo ciclo A/R avviato dalla Giornata ${round.roundId} per includere i nuovi iscritti senza modificare le giornate precedenti.`));
    }

    const list = el('div', 'h2h-match-list');
    for (const match of round.matches) {
      const involvesMe = match.homeUid === state.uid || match.awayUid === state.uid;
      const row = el('div', `h2h-match-row${involvesMe ? ' is-me' : ''}`);
      const homeSide = el('div', `h2h-team-side is-home${match.winner === 'home' ? ' is-winner' : ''}`);
      homeSide.append(
        el('strong', '', match.homeName),
        el('small', '', match.homeH2H != null ? `Casa · +${match.homeH2H} pt H2H` : 'Casa')
      );

      const scored = match.homePoints != null && match.awayPoints != null;
      const scoreBox = el('div', `h2h-score-box${scored ? ' is-scored' : ''}`, scored ? `${match.homePoints} – ${match.awayPoints}` : 'vs');

      const awaySide = el('div', `h2h-team-side is-away${match.winner === 'away' ? ' is-winner' : ''}`);
      awaySide.append(
        el('strong', '', match.awayName),
        el('small', '', match.awayH2H != null ? `Trasferta · +${match.awayH2H} pt H2H` : 'Trasferta')
      );
      row.append(homeSide, scoreBox, awaySide);
      list.append(row);
    }
    card.append(list);

    if (round.byeName) {
      const byeRow = el('div', 'h2h-bye-row');
      byeRow.append(
        el('strong', '', `Riposo automatico: ${round.byeName}`),
        el('span', '', round.status === 'scored' ? 'Turno di riposo (0 pt H2H)' : 'Numero dispari · riposa')
      );
      card.append(byeRow);
    }
    leagueCalGrid.append(card);
  }
}
function renderH2HViews() {
  const schedule = state.selectedLeagueSchedule;
  renderH2HStandings(schedule);
  renderLeagueH2HCalendar(schedule);
}
function renderStandings(members, scores, adjustments = []) {
  standingsBox.replaceChildren();
  const roundId = currentRoundId();
  const sorted = computeStandings(members, scores, adjustments, roundId);
  if (!sorted.length) {
    standingsBox.append(el('p', 'game-small-inline', 'La lega non ha ancora membri.'));
    return;
  }
  sorted.forEach((member, index) => {
    const row = el('div', 'game-standing');
    const roundPoints = roundId
      ? ` · Giornata ${roundId}: ${member.roundPoints !== null ? `${member.roundPoints} pt` : 'non calcolata'}`
      : '';
    row.append(
      el('span', '', String(index + 1)),
      el('strong', '', member.displayName || member.uid),
      el('b', '', `${member.totalPoints} pt${roundPoints}`)
    );
    standingsBox.append(row);
  });
}
function auditTime(value) {
  return formatRomeDateTimeLabel(value) || 'data non disponibile';
}
function renderCorrectionAudit(lineupDocs, adjustmentDocs) {
  const box = $('gameCorrectionAudit');
  if (!box) return;
  box.replaceChildren();
  const entries = [
    ...lineupDocs.map(item => ({kind: 'formazione', id: item.id, ...item.data()})),
    ...adjustmentDocs.map(item => ({kind: 'punti', id: item.id, ...item.data()}))
  ].sort((a, b) => {
    const date = item => item.createdAt?.toMillis?.() ?? new Date(item.createdAt?.toDate?.() || item.createdAt || 0).getTime();
    return date(b) - date(a);
  });
  if (!entries.length) {
    box.append(el('p', 'game-small-inline', 'Nessuna rettifica storica registrata.'));
    return;
  }
  for (const item of entries) {
    const row = el('div', 'game-event-row');
    const member = state.selectedLeague?.members?.find(person => person.uid === item.uid);
    const title = item.kind === 'punti'
      ? `${member?.displayName || item.uid} · ${item.delta > 0 ? '+' : ''}${item.delta} pt · giornata ${item.roundId}`
      : `${member?.displayName || item.uid} · formazione corretta · giornata ${item.roundId}`;
    row.append(el('strong', '', title), el('p', '', item.reason || 'Motivazione non disponibile'));
    row.append(el('small', '', `Registrata da ${item.createdBy || 'admin'} · ${auditTime(item.createdAt)} · ID ${item.id}`));
    if (validateOfficialTabellinoUrl(item.sourceUrl)) {
      const link = el('a', '', 'Tabellino ufficiale');
      link.href = item.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      row.append(link);
    }
    box.append(row);
  }
}
function setLineupMode(mode) {
  state.lineupMode = mode === 'list' ? 'list' : 'pitch';
  if (pitchVisualMode) pitchVisualMode.hidden = state.lineupMode !== 'pitch';
  if (pitchListMode) pitchListMode.hidden = state.lineupMode !== 'list';
  const captainBar = $('lineupCaptainBar');
  const captainSummary = $('pitchCaptainSummary');
  if (captainBar) captainBar.hidden = state.lineupMode === 'pitch';
  if (captainSummary) captainSummary.hidden = state.lineupMode !== 'pitch';
  if (lineupModePitchBtn) lineupModePitchBtn.setAttribute('aria-pressed', String(state.lineupMode === 'pitch'));
  if (lineupModeListBtn) lineupModeListBtn.setAttribute('aria-pressed', String(state.lineupMode === 'list'));
}
function syncLineupFormControls() {
  const starters = state.weekStarters;
  weekStarters.replaceChildren();
  for (const playerId of state.roster) {
    const player = state.playersById.get(playerId);
    if (!player) continue;
    const option = document.createElement('option');
    option.value = playerId;
    option.textContent = `${player.name} · ${roleLongLabel(player)}`;
    option.selected = starters.includes(playerId);
    weekStarters.append(option);
  }
  if (state.weekCaptain && !starters.includes(state.weekCaptain)) state.weekCaptain = null;
  fillCaptainSelect(weekCaptain, starters, state.weekCaptain);
  const captainSummary = $('pitchCaptainSummary');
  if (captainSummary) {
    const capPlayer = state.weekCaptain ? state.playersById.get(state.weekCaptain) : null;
    captainSummary.textContent = capPlayer
      ? `Capitano: ${capPlayer.name} (×2 solo bonus)`
      : 'Capitano: tocca ☆ C su un titolare';
  }
  const editable = canEditPitchLineup();
  weekCaptain.disabled = !editable || starters.length !== RULES.starters;
  if ($('gameSubmitLineup')) {
    const valid = validateLineup(starters, state.weekCaptain, state.roster, state.playersById);
    $('gameSubmitLineup').disabled = !editable || !valid.ok;
  }
  updatePitchReadonlyBanner();
}
function toggleStarterId(playerId) {
  if (!canEditPitchLineup()) return;
  const player = state.playersById.get(playerId);
  if (!player) return;
  if (state.weekStarters.includes(playerId)) {
    state.weekStarters = state.weekStarters.filter(id => id !== playerId);
    if (state.weekCaptain === playerId) state.weekCaptain = null;
    renderPitchLineup();
    return;
  }
  const gkSelected = state.weekStarters.filter(id => isGoalkeeper(state.playersById.get(id))).length;
  const movSelected = state.weekStarters.length - gkSelected;
  if (isGoalkeeper(player) && gkSelected >= 1) return flash('Puoi schierare un solo portiere titolare.', true);
  if (!isGoalkeeper(player) && movSelected >= 4) return flash('Puoi schierare esattamente 4 giocatori di movimento.', true);
  state.weekStarters = [...state.weekStarters, playerId];
  if (!state.weekCaptain && state.weekStarters.length === RULES.starters) state.weekCaptain = playerId;
  state.selectedBenchId = null;
  renderPitchLineup();
}
function syncDiamondMovOrder(rosterSet, starterIds) {
  const movIds = [...new Set(starterIds.map(String))].filter(id => {
    const p = state.playersById.get(id);
    return p && rosterSet.has(id) && !isGoalkeeper(p);
  });
  const current = Array.isArray(state.slotMovOrder) && state.slotMovOrder.length === 4
    ? [...state.slotMovOrder]
    : [null, null, null, null];
  const movSet = new Set(movIds);
  const cleaned = current.map((id, idx) => {
    if (!id || !movSet.has(id)) return null;
    if (current.indexOf(id) !== idx) return null;
    return id;
  });
  const placed = new Set(cleaned.filter(Boolean));
  for (const id of movIds) {
    if (placed.has(id)) continue;
    const emptyIdx = cleaned.indexOf(null);
    if (emptyIdx === -1) break;
    cleaned[emptyIdx] = id;
    placed.add(id);
  }
  state.slotMovOrder = cleaned;
  return cleaned;
}
function assignPlayerToSlot(incomingId, slotRole, currentSlotPlayerId, movSlotIndex = null) {
  if (!canEditPitchLineup()) return;
  const normalizedIncoming = String(incomingId || '');
  const incoming = state.playersById.get(normalizedIncoming);
  if (!incoming || !state.roster.includes(normalizedIncoming)) return;
  if (slotRole === 'POR' && !isGoalkeeper(incoming)) return flash('In porta puoi schierare solo un portiere.', true);
  if (slotRole === 'MOV' && isGoalkeeper(incoming)) return flash('In questo slot puoi schierare solo un giocatore di movimento.', true);
  if (currentSlotPlayerId === normalizedIncoming) return;
  const rosterSet = new Set(state.roster.map(String));
  const next = [...new Set(state.weekStarters.map(String))].filter(id => id !== String(currentSlotPlayerId || '') && id !== normalizedIncoming && rosterSet.has(id));
  next.push(normalizedIncoming);
  const gks = next.filter(id => isGoalkeeper(state.playersById.get(id))).length;
  if (gks > 1 || next.length - gks > 4) return flash('La formazione richiede 1 portiere e 4 giocatori di movimento.', true);
  state.weekStarters = next;
  if (slotRole === 'MOV' && Number.isInteger(movSlotIndex) && movSlotIndex >= 0 && movSlotIndex < 4) {
    const order = syncDiamondMovOrder(rosterSet, next.filter(id => id !== normalizedIncoming));
    for (let i = 0; i < 4; i++) {
      if (order[i] === normalizedIncoming) order[i] = null;
    }
    order[movSlotIndex] = normalizedIncoming;
    state.slotMovOrder = order;
  }
  if (state.weekCaptain === currentSlotPlayerId && !next.includes(currentSlotPlayerId)) {
    state.weekCaptain = normalizedIncoming;
  }
  state.selectedBenchId = null;
  renderPitchLineup();
}
function playerInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
function createPlayerFallbackIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const head = document.createElementNS(ns, 'circle');
  head.setAttribute('cx', '12');
  head.setAttribute('cy', '8');
  head.setAttribute('r', '4');
  const shoulders = document.createElementNS(ns, 'path');
  shoulders.setAttribute('d', 'M5 20a7 7 0 0 1 14 0');
  svg.append(head, shoulders);
  return svg;
}
function safeCatalogPhotoUrl(photo) {
  if (typeof photo !== 'string') return '';
  const trimmed = photo.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('assets/') || trimmed.startsWith('/assets/')) return trimmed;
  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (parsed.protocol === 'https:') return parsed.href;
  } catch {
    return '';
  }
  return '';
}
function createPlayerAvatarElement(player, variant = 'pitch') {
  const avatar = el('span', `player-avatar player-avatar--${variant}`);
  avatar.dataset.playerId = String(player.id);
  const makeFallback = () => {
    const fb = el('span', `player-avatar-fallback${isGoalkeeper(player) ? ' is-gk' : ''}`);
    fb.setAttribute('aria-label', `Foto non disponibile per ${player.name}`);
    fb.append(
      createPlayerFallbackIcon(),
      el('span', 'player-avatar-initials', playerInitials(player.name))
    );
    return fb;
  };
  const photoUrl = safeCatalogPhotoUrl(player.photo);
  if (!photoUrl) {
    avatar.append(makeFallback());
    return avatar;
  }
  const img = document.createElement('img');
  img.src = photoUrl;
  img.alt = `Foto di ${player.name}`;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.addEventListener('error', () => {
    img.replaceWith(makeFallback());
  }, {once: true});
  avatar.append(img);
  return avatar;
}
function slotShortToken(label) {
  switch (label) {
    case 'Portiere': return 'POR';
    case 'Difensore': return 'DIF';
    case 'Laterale sx': return 'LSX';
    case 'Laterale dx': return 'LDX';
    case 'Pivot': return 'PIV';
    default: return '+';
  }
}
function buildPitchSlotElement(slotRole, label, playerId, movSlotIndex = null) {
  const canEdit = canEditPitchLineup();
  const player = playerId ? state.playersById.get(String(playerId)) : null;
  const isCap = Boolean(player && state.weekCaptain === player.id);
  const slot = el('div', `pitch-slot${slotRole === 'POR' ? ' is-gk' : ''}${player ? ' is-filled' : ' is-empty'}${isCap ? ' is-captain' : ''}${canEdit ? '' : ' is-readonly'}`);
  slot.dataset.slotRole = slotRole;
  slot.dataset.slotPosition = label;
  slot.dataset.slotPlayerId = player ? String(player.id) : '';
  if (Number.isInteger(movSlotIndex)) slot.dataset.movSlotIndex = String(movSlotIndex);
  slot.setAttribute('role', 'button');
  slot.tabIndex = 0;
  slot.setAttribute('aria-label', player
    ? `${label}: ${player.name}, ${roleLongLabel(player)}${isCap ? ' (Capitano)' : ''}`
    : `${label}: slot vuoto`);
  if (player) {
    const avatarWrap = el('div', 'pitch-avatar-wrap');
    avatarWrap.append(createPlayerAvatarElement(player, 'pitch'));
    const meta = el('div', 'pitch-slot-meta');
    meta.append(el('span', 'pitch-slot-role', `${label} · ${roleLabel(player)}`));
    if (isCap) meta.append(el('span', 'pitch-cap-badge', '★ Capitano'));
    const actions = el('div', 'pitch-slot-actions');
    const capBtn = el('button', `pitch-chip-btn${isCap ? ' is-cap-active' : ''}`, isCap ? '★ C' : '☆ C');
    capBtn.type = 'button';
    capBtn.disabled = !canEdit;
    capBtn.dataset.setPitchCaptain = player.id;
    capBtn.setAttribute('aria-label', `Scegli ${player.name} come capitano`);
    const benchBtn = el('button', 'pitch-chip-btn', '×');
    benchBtn.type = 'button';
    benchBtn.disabled = !canEdit;
    benchBtn.dataset.removePitchStarter = player.id;
    benchBtn.setAttribute('aria-label', `Sposta ${player.name} in panchina`);
    benchBtn.setAttribute('title', 'Sposta in panchina');
    actions.append(capBtn, benchBtn);
    slot.append(
      avatarWrap,
      meta,
      el('span', 'pitch-slot-name', player.name),
      el('span', 'pitch-slot-team', player.teamName),
      actions
    );
  } else {
    const emptyAvatar = el('span', 'pitch-avatar-empty', slotShortToken(label));
    emptyAvatar.setAttribute('aria-hidden', 'true');
    slot.append(
      emptyAvatar,
      el('span', 'pitch-slot-role', label),
      el('span', 'pitch-slot-name', 'Slot vuoto'),
      el('span', 'pitch-empty-hint', canEdit ? 'Tocca per inserire' : (slotRole === 'POR' ? 'Portiere' : 'Movimento'))
    );
  }
  if (canEdit) {
    slot.addEventListener('dragover', event => {
      event.preventDefault();
      slot.classList.add('is-drop-target');
    });
    slot.addEventListener('dragleave', () => slot.classList.remove('is-drop-target'));
    slot.addEventListener('drop', event => {
      event.preventDefault();
      slot.classList.remove('is-drop-target');
      const droppedId = event.dataTransfer?.getData('text/plain');
      if (droppedId) assignPlayerToSlot(droppedId, slotRole, playerId || null, movSlotIndex);
    });
    const handleSlotActivate = () => {
      if (state.selectedBenchId) {
        assignPlayerToSlot(state.selectedBenchId, slotRole, playerId || null, movSlotIndex);
      } else if (!player) {
        const candidate = state.roster.find(id => !state.weekStarters.includes(id) && (slotRole === 'POR' ? isGoalkeeper(state.playersById.get(id)) : !isGoalkeeper(state.playersById.get(id))));
        if (candidate) assignPlayerToSlot(candidate, slotRole, null, movSlotIndex);
      }
    };
    slot.addEventListener('click', event => {
      if (targetElement(event)?.closest('button')) return;
      handleSlotActivate();
    });
    slot.addEventListener('keydown', event => {
      if (targetElement(event)?.closest('button')) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        handleSlotActivate();
      }
    });
  }
  return slot;
}
function renderPitchLineup() {
  const uniqueRoster = [...new Set(state.roster.map(String))].filter(id => state.playersById.has(id));
  const rosterSet = new Set(uniqueRoster);
  const uniqueStarters = [...new Set(state.weekStarters.map(String))].filter(id => rosterSet.has(id));
  const gkId = uniqueStarters.find(id => isGoalkeeper(state.playersById.get(id))) || null;
  const movSlots = syncDiamondMovOrder(rosterSet, uniqueStarters);
  if (pitchRowFront && pitchRowBack && pitchRowFixo && pitchRowGk) {
    // Rombo verticale 3D 1-1-2-1 (1 POR + 4 MOV): Pivot in alto, 2 Laterali, Difensore, Portiere in basso.
    pitchRowFront.replaceChildren(buildPitchSlotElement('MOV', 'Pivot', movSlots[0] || null, 0));
    pitchRowBack.replaceChildren(
      buildPitchSlotElement('MOV', 'Laterale sx', movSlots[1] || null, 1),
      buildPitchSlotElement('MOV', 'Laterale dx', movSlots[2] || null, 2)
    );
    pitchRowFixo.replaceChildren(buildPitchSlotElement('MOV', 'Difensore', movSlots[3] || null, 3));
    pitchRowGk.replaceChildren(buildPitchSlotElement('POR', 'Portiere', gkId, null));
  }
  if (pitchBenchList) {
    const canEdit = canEditPitchLineup();
    const benchPlayers = uniqueRoster
      .filter(id => !uniqueStarters.includes(id))
      .map(id => state.playersById.get(id))
      .filter(Boolean)
      .sort((a, b) => Number(isGoalkeeper(b)) - Number(isGoalkeeper(a)) || a.name.localeCompare(b.name, 'it'));
    if (pitchBenchCount) pitchBenchCount.textContent = String(benchPlayers.length);
    pitchBenchList.replaceChildren();
    if (!benchPlayers.length) {
      pitchBenchList.append(el('p', 'game-small-inline', state.rosterComplete ? 'Tutti i giocatori sono già schierati.' : 'Salva la rosa ufficiale da 10 giocatori per riempire il campo e la panchina.'));
    }
    for (const player of benchPlayers) {
      const card = el('button', `pitch-bench-card${state.selectedBenchId === player.id ? ' is-selected' : ''}`);
      card.type = 'button';
      card.disabled = !canEdit;
      card.draggable = canEdit;
      card.dataset.benchPlayer = player.id;
      card.setAttribute('aria-pressed', String(state.selectedBenchId === player.id));
      const info = el('span', 'pitch-bench-card-info');
      info.append(
        el('strong', '', player.name),
        el('small', '', `${roleLabel(player)} · ${player.teamName}`)
      );
      card.append(createPlayerAvatarElement(player, 'bench'), info);
      card.addEventListener('dragstart', event => {
        event.dataTransfer?.setData('text/plain', player.id);
      });
      pitchBenchList.append(card);
    }
  }
  if (pitchAccessibleChecklist) {
    const canEdit = canEditPitchLineup();
    pitchAccessibleChecklist.replaceChildren();
    const ordered = uniqueRoster
      .map(id => state.playersById.get(id))
      .filter(Boolean)
      .sort((a, b) => Number(isGoalkeeper(b)) - Number(isGoalkeeper(a)) || a.name.localeCompare(b.name, 'it'));
    for (const player of ordered) {
      const label = el('label', 'pitch-list-option');
      const left = el('span', 'pitch-list-option-left');
      const text = el('span', 'pitch-list-option-text');
      text.append(
        el('strong', '', player.name),
        el('small', '', `${roleLabel(player)} · ${player.teamName}`)
      );
      left.append(createPlayerAvatarElement(player, 'list'), text);
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = uniqueStarters.includes(player.id);
      checkbox.disabled = !canEdit;
      checkbox.dataset.checkStarter = player.id;
      label.append(left, checkbox);
      pitchAccessibleChecklist.append(label);
    }
  }
  syncLineupFormControls();
  updatePitchStatusStrip();
  setLineupMode(state.lineupMode);
}
async function loadLeagueLineup(leagueId) {
  const roundId = currentRoundId();
  if (!roundId) {
    state.selectedLeagueLineupSaved = null;
    $('gameRoundStatus').textContent = 'Nessuna giornata futsal aperta (campo consultabile in sola lettura).';
    state.weekStarters = state.lineup.starterIds.filter(pid => state.roster.includes(pid));
    state.weekCaptain = state.lineup.captainId;
    state.selectedBenchId = null;
    if (lineupForm) lineupForm.hidden = false;
    lineupFeedback.textContent = state.rosterComplete
      ? 'Nessuna giornata aperta: campo consultabile in sola lettura.'
      : 'Completa e salva prima la rosa da 10 giocatori.';
    renderPitchLineup();
    renderParticipantDashboard();
    return;
  }
  const id = `${roundId}_${state.uid}`;
  const snap = await getDoc(doc(state.db, 'fantasyLeagues', leagueId, 'lineups', id));
  state.selectedLeagueLineupSaved = snap.exists();
  const savedStarters = snap.exists() ? (snap.data().starterIds || []).map(String) : state.lineup.starterIds;
  const savedCaptain = snap.exists() && snap.data().captainId != null ? String(snap.data().captainId) : null;
  const savedValidation = snap.exists() ? validateLineup(savedStarters, savedCaptain, state.roster, state.playersById) : {ok: false};
  state.weekStarters = (savedValidation.ok ? savedStarters : state.lineup.starterIds).filter(pid => state.roster.includes(pid));
  state.weekCaptain = savedValidation.ok ? savedCaptain : state.lineup.captainId;
  state.selectedBenchId = null;
  lineupFeedback.textContent = isLeagueArchived(state.selectedLeague)
    ? 'Sola lettura: la lega selezionata è archiviata. Il campo resta consultabile senza modifiche fino al ripristino.'
    : !state.rosterComplete
    ? 'Completa e salva prima la rosa ufficiale da 10 giocatori per inviare la formazione.'
    : !marketOpen()
    ? 'Mercato e formazione chiusi: il primo calcio d’inizio è già passato. Il campo resta consultabile in sola lettura.'
    : snap.exists() && !savedValidation.ok
    ? 'La formazione salvata contiene un titolare non più in rosa o non è valida. Schiera di nuovo 1 portiere e 4 giocatori di movimento prima del calcio d’inizio.'
    : snap.exists() ? 'La formazione per questa lega e giornata è già salvata; puoi aggiornarla prima del calcio d’inizio.' : 'Schiera 1 portiere e 4 giocatori di movimento sul campo (o usa la modalità Elenchi).';
  if (lineupForm) lineupForm.hidden = false;
  renderPitchLineup();
  renderParticipantDashboard();
}
async function loadTrades() {
  state.trades = [];
  if (!state.selectedLeague) return;
  const snapshots = await Promise.all([
    getDocs(query(collection(state.db, 'fantasyTrades'), where('fromUid', '==', state.uid))),
    getDocs(query(collection(state.db, 'fantasyTrades'), where('toUid', '==', state.uid)))
  ]);
  const records = new Map();
  for (const snapshot of snapshots) {
    for (const item of snapshot.docs) {
      const trade = {id: item.id, ...item.data()};
      if (trade.leagueId === state.selectedLeague.id) records.set(item.id, trade);
    }
  }
  state.trades = [...records.values()].sort((a, b) => {
    const ms = t => t.createdAt?.toMillis?.() ?? new Date(t.createdAt?.toDate?.() || t.createdAt || 0).getTime();
    return ms(b) - ms(a);
  });
  renderTradeList();
}
async function loadAdminEvents() {
  eventList.replaceChildren();
  if (!state.isAdmin || !currentRoundId()) return;
  const events = await getDocs(collection(state.db, 'fantasyRounds', currentRoundId(), 'events'));
  if (!events.docs.length) {
    eventList.append(el('p', '', 'Nessun evento registrato per la giornata corrente.'));
  }
  events.docs.forEach(snapshot => {
    const event = snapshot.data();
    const player = state.playersById.get(String(event.playerId));
    const typeLabel = {goal: 'Gol (+3)', ownGoal: 'Autogol (−2)', yellow: 'Ammonizione (−1)', red: 'Espulsione (−3)'}[event.type] || event.type;
    const matchInfo = event.matchId ? ` · Partita ${event.matchId}` : '';
    const row = el('div', 'game-event-row', `${player?.name || event.playerId} · ${typeLabel}${matchInfo} · ${event.sourceUrl}`);
    eventList.append(row);
  });
  $('finalizeMatchday').hidden = state.activeRound?.status !== 'open';
  renderAdminMissingChecklist(events.docs.map(item => item.data()));
  renderAdminHistorySummary();
}
function renderAdminMissingChecklist(roundEvents = []) {
  if (!adminMissingChecklist) return;
  adminMissingChecklist.replaceChildren();
  const rId = currentRoundId();
  if (!rId) {
    const card = el('div', 'admin-check-card is-warn');
    card.append(el('small', '', 'Giornata'), el('strong', '', 'Nessuna attiva'));
    adminMissingChecklist.append(card);
    return;
  }
  const officialMatches = getOfficialRoundMatches(Number(rId));
  const savedMatches = state.matches.filter(m => String(m.roundId) === rId);
  const finalSaved = savedMatches.filter(m => m.status === 'final').length;
  const nonFinalSaved = savedMatches.filter(m => m.status !== 'final').length;
  const validEvents = roundEvents.filter(ev => validateOfficialTabellinoUrl(ev.sourceUrl));
  const unverifiedEvents = roundEvents.length - validEvents.length;
  const unlinkedEvents = roundEvents.filter(ev => !ev.matchId).length;
  const expectedMatches = officialMatches.length || savedMatches.length;

  const items = [
    {
      label: `Partite finali G${rId}`,
      value: expectedMatches ? `${finalSaved} / ${expectedMatches}` : `${finalSaved}`,
      ok: expectedMatches > 0 && finalSaved >= expectedMatches
    },
    {
      label: 'Gare non convalidate',
      value: String(Math.max(0, expectedMatches - finalSaved, nonFinalSaved)),
      ok: expectedMatches > 0 && finalSaved >= expectedMatches && nonFinalSaved === 0
    },
    {
      label: 'Eventi ufficiali validi',
      value: String(validEvents.length),
      ok: validEvents.length > 0
    },
    {
      label: 'Eventi senza URL valido',
      value: String(unverifiedEvents),
      ok: unverifiedEvents === 0
    },
    {
      label: 'Eventi non collegati a gara',
      value: String(unlinkedEvents),
      ok: unlinkedEvents === 0
    }
  ];
  for (const item of items) {
    const card = el('div', `admin-check-card${item.ok ? ' is-ok' : ' is-warn'}`);
    card.append(el('small', '', item.label), el('strong', '', item.value));
    adminMissingChecklist.append(card);
  }
}
function renderAdminHistorySummary() {
  if (!adminHistorySummaryList) return;
  adminHistorySummaryList.replaceChildren();
  const rounds = [...(state.roundsList || [])];
  if (!rounds.length) {
    adminHistorySummaryList.append(el('p', 'game-small-inline', 'Nessuna giornata ancora registrata su Firestore.'));
    return;
  }
  for (const r of rounds.slice(0, 12)) {
    const kickoff = parseKickoffTimestampMs(r.kickoffAt);
    const label = kickoff ? formatRomeDateTimeLabel(kickoff) : 'orario n.d.';
    const stateText = r.status === 'open'
      ? 'Aperta'
      : r.scoringComplete === true ? 'Chiusa · punteggi completati' : 'Chiusa · conteggio da completare';
    const row = el('div', 'game-event-row');
    row.append(
      el('strong', '', `Giornata ${r.id} · ${stateText}`),
      el('span', '', `Kickoff: ${label}${r.closedBy ? ` · Chiusa da ${r.closedBy}` : ''}`)
    );
    adminHistorySummaryList.append(row);
  }
}
function matchStatusLabel(status, rawStatus = '') {
  return officialStatusLabel(status, rawStatus);
}
function eventMeta(type) {
  return {
    goal: {label: 'Gol', pts: '+3', neg: false, badgeClass: ''},
    ownGoal: {label: 'Autogol', pts: '−2', neg: true, badgeClass: 'is-ownGoal'},
    yellow: {label: 'Ammonizione 🟨', pts: '−1', neg: true, badgeClass: 'is-yellow'},
    red: {label: 'Espulsione 🟥', pts: '−3', neg: true, badgeClass: 'is-red'}
  }[type] || {label: type, pts: '0', neg: false, badgeClass: ''};
}
function teamLogoById(teamId) {
  const tid = String(teamId || '');
  if (!tid) return '';
  const fromState = state.teams.find(team => team.id === tid)?.logo;
  if (fromState) return fromState;
  const fromStanding = (serieASnapshot?.standings || []).find(row => String(row.teamId) === tid)?.logo;
  return fromStanding || '';
}
function catalogTeamsForLookup() {
  if (state.teams.length) return state.teams;
  return (serieASnapshot?.standings || []).map(row => ({
    id: String(row.teamId),
    name: row.teamName,
    logo: row.logo || ''
  }));
}
function formatSourceStatusLabel(sourceStatus, hasAdminOverride = false) {
  if (hasAdminOverride) return 'Priorità ADMIN · Divisione C5';
  switch (sourceStatus) {
    case 'live': return 'Live · Divisione Calcio a 5';
    case 'live-cache': return 'Cache server · Divisione C5';
    case 'stale-cache': return 'Cache precedente (fonte offline)';
    case 'snapshot-fallback': return 'Snapshot verificata Divisione C5';
    default: return 'Divisione Calcio a 5';
  }
}
function formatIsoTimestamp(iso) {
  if (!iso) return 'n.d.';
  return formatRomeDateTimeLabel(iso) || String(iso);
}
async function fetchJsonSafe(url) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), 9000) : null;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {Accept: 'application/json'},
      signal: controller?.signal
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      throw new Error(`Endpoint JSON non disponibile (HTTP ${res.status})`);
    }
    return await res.json();
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}
function populateOfficialPrefillOptions(roundNumber) {
  if (!matchOfficialPrefillSelect) return;
  const rNum = Number(roundNumber || matchRoundInput?.value || state.selectedMatchesRound || 1);
  const official = state.serieARounds.get(rNum)?.matches || serieASnapshot?.rounds?.[String(rNum)] || [];
  const prev = matchOfficialPrefillSelect.value;
  matchOfficialPrefillSelect.replaceChildren(new Option(`Scegli gara ufficiale (Giornata ${rNum})`, ''));
  for (const m of official) {
    matchOfficialPrefillSelect.add(new Option(`${m.homeTeamName} – ${m.awayTeamName} (${m.dateText || m.dateLabel || ''})`, m.matchId));
  }
  if ([...matchOfficialPrefillSelect.options].some(opt => opt.value === prev)) {
    matchOfficialPrefillSelect.value = prev;
  }
}
function populateMatchesRoundSelect() {
  if (!matchesRoundSelect) return;
  const phase = state.matchesPhaseFilter || 'all';
  const start = phase === 'Ritorno' ? SERIE_A_ANDATA_ROUNDS + 1 : 1;
  const end = phase === 'Andata' ? SERIE_A_ANDATA_ROUNDS : SERIE_A_TOTAL_ROUNDS;
  const currentNum = Number(state.selectedMatchesRound || serieASnapshot?.currentRound || 13);
  const targetNum = Math.min(end, Math.max(start, Number.isFinite(currentNum) ? currentNum : start));
  matchesRoundSelect.replaceChildren();
  for (let r = start; r <= end; r++) {
    const legLabel = r <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno';
    const isFantasyOpen = state.roundsList.some(fr => Number(fr.id) === r && fr.status === 'open');
    const suffix = isFantasyOpen ? ' · Fantasy aperta' : '';
    matchesRoundSelect.add(new Option(`Giornata ${r} · ${legLabel}${suffix}`, String(r)));
  }
  state.selectedMatchesRound = String(targetNum);
  matchesRoundSelect.value = String(targetNum);
  if (matchesPrevRoundBtn) matchesPrevRoundBtn.disabled = targetNum <= start;
  if (matchesNextRoundBtn) matchesNextRoundBtn.disabled = targetNum >= end;
}
function getOfficialRoundMatches(roundNumber) {
  const key = String(roundNumber);
  return state.serieARounds.get(Number(roundNumber))?.matches || serieASnapshot?.rounds?.[key] || [];
}
function getAdminRoundMatches(roundNumber) {
  const key = String(roundNumber);
  if (String(state.selectedMatchesRound) === key && state.matches.length) return state.matches;
  return state.serieAAllAdminMatches.get(key) || [];
}
function getMergedRoundMatches(roundNumber) {
  return mergeOfficialAndAdminMatches(
    getOfficialRoundMatches(roundNumber),
    getAdminRoundMatches(roundNumber),
    catalogTeamsForLookup()
  );
}
async function loadSerieAOverview({forceRefresh = false} = {}) {
  try {
    const querySuffix = forceRefresh ? '?refresh=1' : '';
    const data = await fetchJsonSafe(`/api/serie-a/overview${querySuffix}`);
    state.serieAOverview = data;
  } catch {
    state.serieAOverview = {
      season: serieASnapshot?.season || '2026-27',
      totalRounds: SERIE_A_TOTAL_ROUNDS,
      currentRound: serieASnapshot?.currentRound || 13,
      standings: (serieASnapshot?.standings || []).map(row => ({...row})),
      fetchedAt: serieASnapshot?.fetchedAt || null,
      sourceStatus: 'snapshot-fallback'
    };
  }
  renderOfficialStandings();
  renderAdminOfficialRoundCard();
  renderParticipantDashboard();
}
async function loadSerieARound(roundNumber, {forceRefresh = false} = {}) {
  const rNum = Number(roundNumber);
  if (!Number.isInteger(rNum) || rNum < 1 || rNum > SERIE_A_TOTAL_ROUNDS) return null;
  state.serieALoading = true;
  let roundData = null;
  try {
    const querySuffix = forceRefresh ? '&refresh=1' : '';
    roundData = await fetchJsonSafe(`/api/serie-a/round?md=${rNum}${querySuffix}`);
  } catch {
    const fallbackMatches = serieASnapshot?.rounds?.[String(rNum)] || [];
    roundData = {
      roundId: String(rNum),
      roundNumber: rNum,
      leg: rNum <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno',
      sourceUrl: OFFICIAL_URLS.roundUrl(rNum),
      totalRounds: SERIE_A_TOTAL_ROUNDS,
      matches: fallbackMatches.map(m => ({...m})),
      fetchedAt: serieASnapshot?.fetchedAt || null,
      sourceStatus: 'snapshot-fallback'
    };
  } finally {
    state.serieALoading = false;
  }
  state.serieARounds.set(rNum, roundData);
  populateOfficialPrefillOptions(rNum);
  renderMatchesSection();
  renderOfficialStandings();
  renderAdminOfficialRoundCard();
  syncLineupHeader();
  updateDashboardCountdown();
  ensureDashboardTimer();
  if (state.selectedLeague?.members) {
    state.selectedLeagueSchedule = generateLeagueH2HSchedule({
      league: state.selectedLeague,
      members: state.selectedLeague.members,
      rounds: state.roundsList,
      scores: state.selectedLeagueScores || [],
      adjustments: state.selectedLeagueAdjustments || [],
      officialRounds: getMergedOfficialRoundsMetadata()
    });
    renderH2HViews();
  }
  return roundData;
}
async function loadAllAdminMatchesForStandings() {
  if (!state.uid || !state.db || !state.roundsList.length) return;
  try {
    await Promise.all(state.roundsList.map(async r => {
      const snap = await getDocs(collection(state.db, 'fantasyRounds', r.id, 'matches'));
      const list = snap.docs.map(item => ({id: item.id, ...item.data()}));
      state.serieAAllAdminMatches.set(String(r.id), list);
    }));
  } catch {
    // Firestore read not critical if offline or empty.
  }
  renderOfficialStandings();
}
function renderOfficialStandings() {
  if (!officialStandingsContainer) return;
  const teams = catalogTeamsForLookup();
  const allMerged = [];
  let hasAdminFinalOverride = false;
  for (let r = 1; r <= SERIE_A_TOTAL_ROUNDS; r++) {
    const merged = getMergedRoundMatches(r);
    for (const m of merged) {
      allMerged.push(m);
      if (m.isAdminOverride && m.status === 'final') hasAdminFinalOverride = true;
    }
  }

  let rows = [];
  if (hasAdminFinalOverride) {
    rows = computeOfficialStandingsFromMatches(allMerged, teams);
  } else if (state.serieAOverview?.standings?.length) {
    rows = state.serieAOverview.standings;
  } else if (serieASnapshot?.standings?.length) {
    rows = serieASnapshot.standings;
  } else {
    rows = computeOfficialStandingsFromMatches(allMerged, teams);
  }

  if (officialStandingsSourceBadge) {
    const st = state.serieAOverview?.sourceStatus || 'snapshot-fallback';
    officialStandingsSourceBadge.textContent = formatSourceStatusLabel(st, hasAdminFinalOverride);
    officialStandingsSourceBadge.className = `serie-a-source-badge${hasAdminFinalOverride ? ' is-admin' : st === 'snapshot-fallback' || st === 'stale-cache' ? ' is-fallback' : ''}`;
  }
  if (officialStandingsTimestamp) {
    const st = state.serieAOverview?.sourceStatus || 'snapshot-fallback';
    const rawTs = state.serieAOverview?.fetchedAt || serieASnapshot?.fetchedAt || null;
    const ts = rawTs ? formatIsoTimestamp(rawTs) : '';
    if (hasAdminFinalOverride) {
      officialStandingsTimestamp.textContent = ts
        ? `Convalida ADMIN · fonte Divisione C5 (${ts})`
        : 'Convalida ADMIN · fonte Divisione C5';
    } else if (st === 'snapshot-fallback') {
      officialStandingsTimestamp.textContent = ts
        ? `Snapshot locale del ${ts}`
        : 'Snapshot locale · data non disponibile';
    } else {
      officialStandingsTimestamp.textContent = ts
        ? `Aggiornata il ${ts}`
        : 'Data aggiornamento non disponibile';
    }
  }

  officialStandingsContainer.replaceChildren();
  if (!rows.length) {
    officialStandingsContainer.append(el('p', 'game-small-inline', 'Classifica ufficiale non disponibile.'));
    return;
  }

  const table = el('table', 'official-table');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['#', 'Squadra', 'PT', 'G', 'V', 'N', 'P', 'GF', 'GS', 'DR']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    const rankTd = document.createElement('td');
    rankTd.className = 'official-rank-cell';
    const zoneClass = row.zone === 'playoff' ? ' is-playoff' : row.zone === 'playout' ? ' is-playout' : row.zone === 'relegation' ? ' is-relegation' : '';
    rankTd.append(el('span', `official-rank-pill${zoneClass}`, String(row.rank)));

    const teamTd = document.createElement('td');
    teamTd.className = 'official-team-td';
    const teamWrap = el('div', 'official-team-cell');
    const logoUrl = row.logo || teamLogoById(row.teamId);
    if (logoUrl) {
      const img = document.createElement('img');
      img.src = logoUrl;
      img.alt = '';
      img.loading = 'lazy';
      teamWrap.append(img);
    }
    teamWrap.append(el('strong', '', row.teamName || row.officialTeamName));
    teamTd.append(teamWrap);

    const statTd = (cls, label, val) => {
      const td = el('td', cls, val);
      td.dataset.label = label;
      return td;
    };
    const ptTd = statTd('official-pt-cell', 'PT', String(row.points));
    const gTd = statTd('official-stat-cell', 'G', String(row.played));
    const vTd = statTd('official-stat-cell', 'V', String(row.wins));
    const nTd = statTd('official-stat-cell', 'N', String(row.draws));
    const pTd = statTd('official-stat-cell', 'P', String(row.losses));
    const gfTd = statTd('official-stat-cell', 'GF', String(row.goalsFor));
    const gsTd = statTd('official-stat-cell', 'GS', String(row.goalsAgainst));
    const drSign = row.goalDiff > 0 ? `+${row.goalDiff}` : String(row.goalDiff);
    const drTd = statTd('official-stat-cell', 'DR', drSign);
    tr.append(rankTd, teamTd, ptTd, gTd, vTd, nTd, pTd, gfTd, gsTd, drTd);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  officialStandingsContainer.append(table);
}
function fillMatchSelectOptions() {
  if (eventMatchSelect) {
    const prev = eventMatchSelect.value;
    eventMatchSelect.replaceChildren(new Option('Evento di giornata (non collegato)', ''));
    for (const m of state.matches) {
      if (currentRoundId() && String(m.roundId) === currentRoundId()) {
        eventMatchSelect.add(new Option(`${m.homeTeamName} – ${m.awayTeamName}`, m.id));
      }
    }
    if ([...eventMatchSelect.options].some(opt => opt.value === prev)) eventMatchSelect.value = prev;
  }
  if (matchEditSelect) {
    const prev = matchEditSelect.value;
    matchEditSelect.replaceChildren(new Option('Nuova partita', ''));
    for (const m of state.matches) {
      matchEditSelect.add(new Option(`Giornata ${m.roundId} · ${m.homeTeamName} – ${m.awayTeamName}`, m.id));
    }
    if ([...matchEditSelect.options].some(opt => opt.value === prev)) matchEditSelect.value = prev;
  }
}
async function loadRoundsAndMatches(preferredRoundId) {
  if (state.uid && state.db) {
    try {
      const roundsSnap = await getDocs(collection(state.db, 'fantasyRounds'));
      state.roundsList = roundsSnap.docs
        .filter(item => /^[1-9]\d?$/.test(item.id))
        .map(item => ({id: item.id, ...item.data()}))
        .sort((a, b) => Number(b.id) - Number(a.id));
    } catch {
      state.roundsList = [];
    }
  } else {
    state.roundsList = [];
  }
  const nextRound = String(
    preferredRoundId
    || state.selectedMatchesRound
    || currentRoundId()
    || state.serieAOverview?.currentRound
    || serieASnapshot?.currentRound
    || 13
  );
  state.selectedMatchesRound = nextRound;
  populateMatchesRoundSelect();
  if (matchRoundInput && !matchRoundInput.value) {
    matchRoundInput.value = currentRoundId() || nextRound;
  }
  populateOfficialPrefillOptions(matchRoundInput?.value || nextRound);
  await Promise.all([
    loadMatchesForRound(nextRound),
    loadAllAdminMatchesForStandings()
  ]);
}
async function loadMatchesForRound(roundId) {
  state.matches = [];
  state.matchEvents = [];
  state.matchCorrections = new Map();
  const rNum = Number(roundId);
  if (roundId && state.uid && state.db) {
    try {
      const [matchesSnap, eventsSnap] = await Promise.all([
        getDocs(collection(state.db, 'fantasyRounds', String(roundId), 'matches')),
        getDocs(collection(state.db, 'fantasyRounds', String(roundId), 'events'))
      ]);
      state.matches = matchesSnap.docs
        .map(item => ({id: item.id, ...item.data()}))
        .sort((a, b) => {
          const ms = m => m.kickoffAt?.toMillis?.() ?? new Date(m.kickoffAt?.toDate?.() || m.kickoffAt || 0).getTime();
          return ms(a) - ms(b);
        });
      state.serieAAllAdminMatches.set(String(roundId), state.matches);
      state.matchEvents = eventsSnap.docs.map(item => ({id: item.id, ...item.data()}));
      await Promise.all(state.matches.map(async m => {
        try {
          const corrSnap = await getDocs(collection(state.db, 'fantasyRounds', String(roundId), 'matches', m.id, 'corrections'));
          if (corrSnap.docs.length) {
            state.matchCorrections.set(m.id, corrSnap.docs.map(c => ({id: c.id, ...c.data()})));
          }
        } catch {
          // Nessuna correzione accessibile.
        }
      }));
    } catch {
      // Continua comunque con la vista ufficiale Serie A.
    }
  }
  fillMatchSelectOptions();
  if (Number.isInteger(rNum) && rNum >= 1 && rNum <= SERIE_A_TOTAL_ROUNDS) {
    await loadSerieARound(rNum);
  } else {
    renderMatchesSection();
  }
}
function statusBadgeClass(match) {
  if (match.isAdminOverride) return ' is-admin';
  switch (match.status) {
    case 'live': return ' is-live';
    case 'final': return ' is-final';
    case 'postponed':
    case 'suspended': return ' is-postponed';
    case 'unverified': return ' is-unverified';
    default: return '';
  }
}
function filterMatchesForDisplay(matches) {
  const filter = state.matchesStatusFilter || 'all';
  if (filter === 'final') return matches.filter(m => m.status === 'final' || m.status === 'live');
  if (filter === 'scheduled') return matches.filter(m => m.status !== 'final' && m.status !== 'live');
  if (filter === 'tabellino') {
    return matches.filter(m => {
      const snapDet = serieASnapshot?.matchDetails?.[m.matchId];
      const cachedDet = state.serieADetails.get(m.matchId);
      const linked = m.firestoreId ? state.matchEvents.filter(ev => ev.matchId === m.firestoreId) : [];
      return (m.eventCount || 0) > 0 || (cachedDet?.events?.length || 0) > 0 || (snapDet?.events?.length || 0) > 0 || linked.length > 0;
    });
  }
  return matches;
}
function renderMatchesSection() {
  if (!matchesGrid) return;
  matchesGrid.replaceChildren();
  if (matchesUnlinkedEvents) matchesUnlinkedEvents.replaceChildren();

  const rNum = Number(state.selectedMatchesRound || serieASnapshot?.currentRound || 13);
  const roundMeta = state.serieARounds.get(rNum);
  const mergedAll = getMergedRoundMatches(rNum);
  const visibleMatches = filterMatchesForDisplay(mergedAll);
  const hasAdminInRound = mergedAll.some(m => m.isAdminOverride);

  if (serieASourceBadge) {
    const st = roundMeta?.sourceStatus || 'snapshot-fallback';
    serieASourceBadge.textContent = formatSourceStatusLabel(st, hasAdminInRound);
    serieASourceBadge.className = `serie-a-source-badge${hasAdminInRound ? ' is-admin' : st === 'snapshot-fallback' || st === 'stale-cache' ? ' is-fallback' : ''}`;
  }
  if (serieASourceTimestamp) {
    const st = roundMeta?.sourceStatus || 'snapshot-fallback';
    const rawTs = roundMeta?.fetchedAt || serieASnapshot?.fetchedAt || null;
    const ts = rawTs ? formatIsoTimestamp(rawTs) : '';
    if (roundMeta?.sourceWarning) {
      serieASourceTimestamp.textContent = ts
        ? `Snapshot locale del ${ts} · ${roundMeta.sourceWarning}`
        : `Snapshot locale · data non disponibile`;
    } else if (st === 'snapshot-fallback') {
      serieASourceTimestamp.textContent = ts
        ? `Snapshot locale del ${ts}`
        : 'Snapshot locale · data non disponibile';
    } else {
      serieASourceTimestamp.textContent = ts
        ? `Aggiornato il ${ts}`
        : 'Data aggiornamento non disponibile';
    }
  }

  const legName = rNum <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno';
  const finalCount = mergedAll.filter(m => m.status === 'final').length;
  if (matchesStatus) {
    matchesStatus.textContent = `Giornata ${rNum} (${legName}) · ${visibleMatches.length}/${mergedAll.length} gare visualizzate · ${finalCount} terminate${state.matchEvents.length ? ` · ${state.matchEvents.length} eventi ADMIN` : ''}.`;
  }

  if (!visibleMatches.length) {
    matchesGrid.append(el('p', 'game-small-inline', mergedAll.length
      ? 'Nessuna partita corrisponde al filtro selezionato in questa giornata.'
      : 'Nessuna partita trovata per questa giornata.'));
  }

  for (const match of visibleMatches) {
    const card = el('article', 'match-card');
    const top = el('div', 'match-card-top');
    const dateLine = [match.dateText || match.dateLabel, match.timeText || match.timeLabel].filter(Boolean).join(' · ') || 'Data da definire';
    const badgeWrap = el('div', '');
    badgeWrap.style.display = 'flex';
    badgeWrap.style.gap = '6px';
    badgeWrap.style.flexWrap = 'wrap';
    badgeWrap.style.alignItems = 'center';
    badgeWrap.append(el('span', `match-leg-pill${legName === 'Ritorno' ? ' is-ritorno' : ''}`, `Giornata ${rNum} · ${legName}`));
    const statusText = match.officialStatusText || matchStatusLabel(match.status);
    badgeWrap.append(el('span', `match-status${statusBadgeClass(match)}`, statusText));
    top.append(el('span', '', dateLine), badgeWrap);
    card.append(top);

    const board = el('div', 'match-scoreboard');
    const home = el('div', 'match-team');
    const homeLogoUrl = match.homeLogo || teamLogoById(match.homeTeamId);
    if (homeLogoUrl) {
      const img = document.createElement('img');
      img.src = homeLogoUrl;
      img.alt = '';
      img.loading = 'lazy';
      home.append(img);
    }
    home.append(el('strong', '', match.homeTeamName));

    // Guard: show score ONLY when verified final/live
    const canShowScore = (match.status === 'final' || match.status === 'live') && match.homeScore != null && match.awayScore != null;
    const scoreText = canShowScore ? `${match.homeScore} - ${match.awayScore}` : 'vs';
    const scoreBox = el('div', 'match-score', scoreText);

    const away = el('div', 'match-team');
    const awayLogoUrl = match.awayLogo || teamLogoById(match.awayTeamId);
    if (awayLogoUrl) {
      const img = document.createElement('img');
      img.src = awayLogoUrl;
      img.alt = '';
      img.loading = 'lazy';
      away.append(img);
    }
    away.append(el('strong', '', match.awayTeamName));
    board.append(home, scoreBox, away);
    card.append(board);

    const meta = el('div', 'match-meta-row');
    if (match.arena) meta.append(el('span', '', match.arena));
    if (match.isAdminOverride) {
      meta.append(el('span', '', `Convalida ADMIN${match.validatedBy ? ` (${match.validatedBy})` : ''}`));
      if (match.validatedAt) meta.append(el('span', '', auditTime(match.validatedAt)));
    } else {
      meta.append(el('span', '', 'Fonte: Divisione Calcio a 5'));
    }
    const snapDet = serieASnapshot?.matchDetails?.[match.matchId];
    const cachedDet = state.serieADetails.get(match.matchId);
    const evCount = cachedDet?.events?.length ?? snapDet?.events?.length ?? match.eventCount ?? 0;
    if (evCount > 0) meta.append(el('span', '', `Tabellino: ${evCount} eventi`));
    card.append(meta);

    const adminCorrKey = match.firestoreId || match.matchId;
    const corrections = state.matchCorrections.get(adminCorrKey) || [];
    if (corrections.length) {
      const corrBox = el('div', 'match-corrections');
      corrBox.append(el('strong', '', `Storico correzioni ADMIN (${corrections.length})`));
      for (const c of corrections) {
        corrBox.append(el('span', '', `${c.before || '—'} → ${c.after || '—'} · ${c.reason} (${c.createdBy || 'admin'}, ${auditTime(c.createdAt)})`));
      }
      card.append(corrBox);
    }

    const footer = el('div', 'match-card-footer');
    const detailBtn = el('button', 'match-detail-btn', 'Dettagli & tabellino');
    detailBtn.type = 'button';
    detailBtn.dataset.openMatchDetail = match.matchId;
    footer.append(detailBtn);
    if (validateOfficialTabellinoUrl(match.sourceUrl)) {
      const link = el('a', 'tiny-link', 'Fonte ufficiale ↗');
      link.href = match.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      footer.append(link);
    }
    card.append(footer);
    matchesGrid.append(card);
  }

  const firestoreIds = new Set(state.matches.map(m => m.id));
  const unlinked = state.matchEvents.filter(ev => !ev.matchId || !firestoreIds.has(ev.matchId));
  if (matchesUnlinkedEvents && unlinked.length) {
    const wrap = el('div', 'match-card');
    wrap.append(el('strong', '', `Eventi ufficiali ADMIN di giornata non collegati a una singola gara (${unlinked.length})`));
    for (const ev of unlinked) {
      const player = state.playersById.get(String(ev.playerId));
      const info = eventMeta(ev.type);
      const row = el('div', 'match-event-item');
      row.append(
        el('span', '', `${player ? `${player.name} (${player.teamName})` : ev.playerId} · ${info.label}`),
        el('span', `match-event-pts${info.neg ? ' is-neg' : ''}`, info.pts)
      );
      wrap.append(row);
    }
    matchesUnlinkedEvents.append(wrap);
  }
}
function closeMatchDetailModal() {
  if (!matchDetailModal) return;
  matchDetailModal.hidden = true;
  state.activeDetailMatchId = null;
}
function renderMatchDetailBody(detail, mergedBase, loading = false) {
  if (!matchDetailBody) return;
  matchDetailBody.replaceChildren();
  const item = detail ? {...mergedBase, ...detail} : mergedBase;
  if (!item) {
    matchDetailBody.append(el('p', 'game-small-inline', 'Dettagli partita non disponibili.'));
    return;
  }
  // Preserve ADMIN override priority for status/score/kickoff if set
  const effective = mergedBase?.isAdminOverride ? {...item, ...mergedBase} : item;
  const rNum = Number(effective.roundNumber || state.selectedMatchesRound || 13);
  const leg = effective.leg || (rNum <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno');
  if (matchDetailKicker) matchDetailKicker.textContent = `Serie A Kinto · Giornata ${rNum} (${leg})`;
  if (matchDetailTitle) matchDetailTitle.textContent = `${effective.homeTeamName} – ${effective.awayTeamName}`;

  const hero = el('div', 'match-detail-hero');
  const teamsRow = el('div', 'match-detail-teams');
  const homeClub = el('div', 'match-detail-club');
  const hLogo = effective.homeLogo || teamLogoById(effective.homeTeamId);
  if (hLogo) {
    const img = document.createElement('img');
    img.src = hLogo;
    img.alt = '';
    homeClub.append(img);
  }
  homeClub.append(el('strong', '', effective.homeTeamName));

  const showScore = (effective.status === 'final' || effective.status === 'live') && effective.homeScore != null && effective.awayScore != null;
  const score = el('div', 'match-detail-score', showScore ? `${effective.homeScore} – ${effective.awayScore}` : 'vs');

  const awayClub = el('div', 'match-detail-club');
  const aLogo = effective.awayLogo || teamLogoById(effective.awayTeamId);
  if (aLogo) {
    const img = document.createElement('img');
    img.src = aLogo;
    img.alt = '';
    awayClub.append(img);
  }
  awayClub.append(el('strong', '', effective.awayTeamName));
  teamsRow.append(homeClub, score, awayClub);
  hero.append(teamsRow);

  const metaRow = el('div', 'match-detail-meta');
  metaRow.append(el('span', '', effective.officialStatusText || matchStatusLabel(effective.status)));
  const dtStr = [effective.dateText || effective.dateLabel, effective.timeText || effective.timeLabel].filter(Boolean).join(' ');
  if (dtStr) metaRow.append(el('span', '', dtStr));
  if (effective.arena) metaRow.append(el('span', '', effective.arena));
  hero.append(metaRow);
  matchDetailBody.append(hero);

  const eventsSec = el('div', 'match-detail-section');
  eventsSec.append(el('h4', '', 'Tabellino e timeline ufficiale'));
  if (loading) {
    eventsSec.append(el('p', 'game-small-inline', 'Verifica live da Divisione Calcio a 5 in corso…'));
  }
  const officialEvents = Array.isArray(detail?.events) ? detail.events : [];
  if (officialEvents.length) {
    const list = el('div', 'match-tl-list');
    for (const ev of officialEvents) {
      const row = el('div', 'match-tl-row');
      const timeTxt = [ev.period, ev.minute].filter(Boolean).join(' ') || '—';
      const meta = eventMeta(ev.type);
      const teamLabel = ev.side === 'home' ? effective.homeTeamName : effective.awayTeamName;
      const pWrap = el('div', 'match-tl-player');
      pWrap.append(
        el('strong', '', ev.playerName || ev.officialPlayerName || 'Giocatore n.d.'),
        el('small', '', teamLabel)
      );
      row.append(
        el('span', 'match-tl-time', timeTxt),
        pWrap,
        el('span', `match-tl-badge ${meta.badgeClass}`, `${meta.label} (${meta.pts})`)
      );
      list.append(row);
    }
    eventsSec.append(list);
  } else if (!loading) {
    const emptyMsg = effective.status === 'scheduled'
      ? 'Partita ancora da giocare: marcatori e sanzioni saranno disponibili dopo la pubblicazione del tabellino ufficiale.'
      : 'Nessun evento (marcatori o cartellini) pubblicato nella timeline ufficiale per questa partita.';
    eventsSec.append(el('p', 'game-small-inline', emptyMsg));
  }
  eventsSec.append(el('span', 'match-rating-note', 'Voto non disponibile (nessuna fonte pubblica documentata per voti, assist o bonus portiere).'));
  matchDetailBody.append(eventsSec);

  const adminLinked = effective.firestoreId
    ? state.matchEvents.filter(ev => ev.matchId === effective.firestoreId)
    : [];
  if (adminLinked.length) {
    const adminSec = el('div', 'match-detail-section');
    adminSec.append(el('h4', '', `Eventi convalidati dall’ADMIN (${adminLinked.length})`));
    const list = el('div', 'match-tl-list');
    for (const ev of adminLinked) {
      const player = state.playersById.get(String(ev.playerId));
      const meta = eventMeta(ev.type);
      const row = el('div', 'match-tl-row');
      row.append(
        el('span', 'match-tl-time', 'ADMIN'),
        el('div', 'match-tl-player', player ? `${player.name} (${player.teamName})` : String(ev.playerId)),
        el('span', `match-tl-badge ${meta.badgeClass}`, `${meta.label} (${meta.pts})`)
      );
      list.append(row);
    }
    adminSec.append(list);
    matchDetailBody.append(adminSec);
  }

  const linksSec = el('div', 'match-detail-section');
  const linksRow = el('div', 'serie-a-source-links');
  if (validateOfficialTabellinoUrl(effective.sourceUrl)) {
    const a1 = el('a', '', 'Apri tabellino su Divisione Calcio a 5 ↗');
    a1.href = effective.sourceUrl;
    a1.target = '_blank';
    a1.rel = 'noopener noreferrer';
    linksRow.append(a1);
  }
  const a2 = el('a', '', 'Calendario ufficiale Serie A PDF ↗');
  a2.href = OFFICIAL_URLS.pdf;
  a2.target = '_blank';
  a2.rel = 'noopener noreferrer';
  linksRow.append(a2);
  linksSec.append(linksRow);
  matchDetailBody.append(linksSec);
}
async function openMatchDetailModal(matchId) {
  if (!matchDetailModal || !matchId) return;
  state.activeDetailMatchId = matchId;
  const rNum = Number(state.selectedMatchesRound || 13);
  const mergedBase = getMergedRoundMatches(rNum).find(m => m.matchId === matchId) || null;
  const cachedOrSnap = state.serieADetails.get(matchId) || serieASnapshot?.matchDetails?.[matchId] || null;
  matchDetailModal.hidden = false;
  renderMatchDetailBody(cachedOrSnap, mergedBase, !cachedOrSnap);
  if (matchDetailClose) matchDetailClose.focus();

  try {
    const liveDetail = await fetchJsonSafe(`/api/serie-a/match?matchId=${encodeURIComponent(matchId)}`);
    state.serieADetails.set(matchId, liveDetail);
    if (state.activeDetailMatchId === matchId) {
      renderMatchDetailBody(liveDetail, mergedBase, false);
    }
  } catch {
    if (state.activeDetailMatchId === matchId) {
      renderMatchDetailBody(cachedOrSnap, mergedBase, false);
    }
  }
}
async function saveMatch(event) {
  event.preventDefault();
  if (!state.isAdmin) throw new Error('Solo l’ADMIN globale verificato può inserire o convalidare partite.');
  const roundId = String(matchRoundInput?.value || '').trim();
  if (!/^[1-9]\d?$/.test(roundId)) throw new Error('Indica una giornata valida (1–40).');
  const editingId = String(matchEditSelect?.value || '').trim();
  const homeTeamId = String(matchHomeTeam?.value || '').trim();
  const awayTeamId = String(matchAwayTeam?.value || '').trim();
  if (!homeTeamId || !awayTeamId || homeTeamId === awayTeamId) throw new Error('Scegli due squadre diverse dal catalogo.');
  const homeTeam = state.teams.find(t => t.id === homeTeamId);
  const awayTeam = state.teams.find(t => t.id === awayTeamId);
  if (!homeTeam || !awayTeam) throw new Error('Squadre non valide.');
  const kickoff = romeDateTimeInputToDate(matchKickoff?.value || '');
  if (!kickoff || !Number.isFinite(kickoff.getTime())) throw new Error('Indica data e ora valide (Europe/Rome) per la partita.');
  const status = String(matchStatusInput?.value || 'scheduled');
  if (!['scheduled', 'live', 'final'].includes(status)) throw new Error('Stato partita non valido.');
  const parseScore = raw => {
    const t = String(raw ?? '').trim();
    if (!t) return null;
    const n = Number(t);
    if (!Number.isInteger(n) || n < 0 || n > 50) throw new Error('I gol devono essere un intero tra 0 e 50.');
    return n;
  };
  const homeScore = parseScore(matchHomeScore?.value);
  const awayScore = parseScore(matchAwayScore?.value);
  if ((status === 'live' || status === 'final') && (homeScore === null || awayScore === null)) {
    throw new Error('Per una partita in corso o finale inserisci entrambi i gol.');
  }
  const sourceUrl = String(matchSourceUrl?.value || '').trim();
  if (status !== 'scheduled' && !validateOfficialTabellinoUrl(sourceUrl)) {
    throw new Error('Per partite in corso o finali la fonte deve essere un URL https://divisionecalcioa5.it/partita/...');
  }
  if (sourceUrl && !validateOfficialTabellinoUrl(sourceUrl)) {
    throw new Error('La fonte deve essere un URL https://divisionecalcioa5.it/partita/...');
  }
  const reason = String(matchCorrectionReason?.value || '').trim();
  const matchRef = editingId
    ? doc(state.db, 'fantasyRounds', roundId, 'matches', editingId)
    : doc(collection(state.db, 'fantasyRounds', roundId, 'matches'));
  const existingSnap = editingId ? await getDoc(matchRef) : null;
  if (existingSnap?.exists() && reason.length < 5) {
    throw new Error('Per correggere una partita già salvata indica una motivazione (almeno 5 caratteri).');
  }
  const payload = {
    roundId,
    homeTeamId: homeTeam.id,
    homeTeamName: homeTeam.name,
    awayTeamId: awayTeam.id,
    awayTeamName: awayTeam.name,
    kickoffAt: Timestamp.fromDate(kickoff),
    status,
    homeScore,
    awayScore,
    sourceUrl,
    manualEntry: true,
    validatedBy: state.email,
    validatedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const batch = writeBatch(state.db);
  batch.set(matchRef, payload);
  if (existingSnap?.exists()) {
    const prev = existingSnap.data();
    const before = `${prev.homeScore ?? '—'}-${prev.awayScore ?? '—'} (${matchStatusLabel(prev.status)})`;
    const after = `${homeScore ?? '—'}-${awayScore ?? '—'} (${matchStatusLabel(status)})`;
    batch.set(doc(collection(state.db, 'fantasyRounds', roundId, 'matches', matchRef.id, 'corrections')), {
      matchId: matchRef.id,
      roundId,
      reason,
      before,
      after,
      sourceUrl,
      createdBy: state.email,
      createdAt: serverTimestamp()
    });
  }
  await batch.commit();
  if (matchCorrectionReason) matchCorrectionReason.value = '';
  if (matchEditSelect) matchEditSelect.value = '';
  await loadRoundsAndMatches(roundId);
  flash(existingSnap?.exists() ? 'Partita aggiornata con correzione salvata nello storico.' : 'Partita salvata per la giornata.');
}
async function loadAdminCorrectionOptions() {
  if (!state.isAdmin) return;
  const leaguesSnap = await getDocs(collection(state.db, 'fantasyLeagues'));
  const options = leaguesSnap.docs.map(item => ({id: item.id, name: item.data().name || item.id}));
  for (const id of ['lineupCorrectionLeague', 'scoreAdjustmentLeague']) {
    const select = $(id);
    const selected = select.value;
    select.replaceChildren(new Option('Scegli una lega', ''));
    for (const league of options) select.add(new Option(league.name, league.id));
    if (options.some(league => league.id === selected)) select.value = selected;
  }
  if (options.length === 1) {
    $('lineupCorrectionLeague').value = options[0].id;
    $('scoreAdjustmentLeague').value = options[0].id;
    await Promise.all([loadCorrectionMembers(), loadAdjustmentMembers()]);
  }
}
async function loadMembersFor(leagueId, select) {
  select.replaceChildren(new Option('Scegli un membro', ''));
  if (!leagueId) return [];
  let members = state.adminMembersByLeague.get(leagueId);
  if (!members) {
    const snap = await getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'members'));
    members = snap.docs.map(item => ({uid: item.id, ...item.data()}));
    state.adminMembersByLeague.set(leagueId, members);
  }
  for (const member of members) select.add(new Option(member.displayName || member.uid, member.uid));
  return members;
}
async function loadCorrectionMembers() {
  await loadMembersFor($('lineupCorrectionLeague').value, $('lineupCorrectionUid'));
  state.adminCorrectionRoster = [];
  $('lineupCorrectionStarters').replaceChildren();
  $('lineupCorrectionCaptain').replaceChildren(new Option('Scegli prima i titolari', ''));
}
async function loadAdjustmentMembers() {
  await loadMembersFor($('scoreAdjustmentLeague').value, $('scoreAdjustmentUid'));
}
async function loadCorrectionSnapshotOptions() {
  const uid = $('lineupCorrectionUid').value;
  const roundId = String($('lineupCorrectionRound').value || '').trim();
  const starters = $('lineupCorrectionStarters');
  starters.replaceChildren();
  $('lineupCorrectionCaptain').replaceChildren(new Option('Scegli prima i titolari', ''));
  state.adminCorrectionRoster = [];
  if (!uid || !/^\d{1,2}$/.test(roundId)) return;
  const snapshot = await getDoc(doc(state.db, 'fantasyRosters', uid, 'roundSnapshots', roundId));
  if (!snapshot.exists()) {
    $('lineupCorrectionFeedback').textContent = 'Snapshot storico assente: non si può ricostruire la formazione in sicurezza.';
    return;
  }
  const roster = (snapshot.data().playerIds || []).map(String);
  const validRosterSnapshot = validateRoster(roster, state.playersById, playerPrice, {requireComplete: true});
  if (!validRosterSnapshot.ok || snapshot.data().uid !== uid || String(snapshot.data().roundId) !== roundId) {
    $('lineupCorrectionFeedback').textContent = 'Snapshot storico non valido o non coerente con il membro; rettifica bloccata.';
    return;
  }
  state.adminCorrectionRoster = roster;
  for (const playerId of roster) {
    const player = state.playersById.get(playerId);
    if (player) starters.add(new Option(playerLabel(player), playerId));
  }
  $('lineupCorrectionFeedback').textContent = 'Seleziona 5 titolari dallo snapshot storico, poi indica capitano, motivo e tabellino.';
  updateCorrectionCaptainOptions();
}
function updateCorrectionCaptainOptions() {
  const selected = [...$('lineupCorrectionStarters').selectedOptions].map(option => option.value);
  const captain = $('lineupCorrectionCaptain');
  const prior = captain.value;
  captain.replaceChildren(new Option('Scegli il capitano', ''));
  for (const id of selected) {
    const player = state.playersById.get(id);
    if (player) captain.add(new Option(player.name, id));
  }
  if (selected.includes(prior)) captain.value = prior;
}
async function recordLineupCorrection(event) {
  event.preventDefault();
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const leagueId = $('lineupCorrectionLeague').value;
  const uid = $('lineupCorrectionUid').value;
  const roundId = String($('lineupCorrectionRound').value || '').trim();
  const starterIds = [...$('lineupCorrectionStarters').selectedOptions].map(option => option.value);
  const captainId = $('lineupCorrectionCaptain').value;
  const reason = $('lineupCorrectionReason').value.trim();
  const sourceUrl = $('lineupCorrectionSource').value.trim();
  if (!leagueId || !uid || !/^\d{1,2}$/.test(roundId)) throw new Error('Seleziona lega, membro e giornata.');
  const validation = validateLineup(starterIds, captainId, state.adminCorrectionRoster, state.playersById);
  if (!validation.ok) throw new Error(validation.message || 'Formazione corretta non valida rispetto allo snapshot storico.');
  if (reason.length < 10 || reason.length > 500 || !validateOfficialTabellinoUrl(sourceUrl)) throw new Error('Motivo (10–500 caratteri) e URL del tabellino ufficiale obbligatori.');
  const round = await getDoc(doc(state.db, 'fantasyRounds', roundId));
  if (!round.exists() || round.data().status !== 'closed') throw new Error('La rettifica è consentita solo per una giornata già chiusa.');
  await addDoc(collection(state.db, 'fantasyLeagues', leagueId, 'lineupCorrections'), {
    uid, roundId, starterIds: validation.starters, captainId: validation.captainId,
    reason, sourceUrl, createdBy: state.email, createdAt: serverTimestamp()
  });
  $('lineupCorrectionFeedback').textContent = 'Rettifica formazione registrata in modo append-only; la formazione e i punteggi originali restano invariati.';
  flash('Rettifica storica registrata.');
  if (state.selectedLeague?.id === leagueId) await openLeague(leagueId);
}
async function recordScoreAdjustment(event) {
  event.preventDefault();
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const leagueId = $('scoreAdjustmentLeague').value;
  const uid = $('scoreAdjustmentUid').value;
  const roundId = String($('scoreAdjustmentRound').value || '').trim();
  const delta = Number($('scoreAdjustmentDelta').value);
  const reason = $('scoreAdjustmentReason').value.trim();
  const sourceUrl = $('scoreAdjustmentSource').value.trim();
  if (!leagueId || !uid || !/^\d{1,2}$/.test(roundId)) throw new Error('Seleziona lega, membro e giornata.');
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100) throw new Error('La rettifica deve essere un intero tra −100 e +100, diverso da zero.');
  if (reason.length < 10 || reason.length > 500 || !validateOfficialTabellinoUrl(sourceUrl)) throw new Error('Motivo (10–500 caratteri) e URL del tabellino ufficiale obbligatori.');
  const round = await getDoc(doc(state.db, 'fantasyRounds', roundId));
  const score = await getDoc(doc(state.db, 'fantasyLeagues', leagueId, 'scores', `${roundId}_${uid}`));
  if (!round.exists() || round.data().status !== 'closed' || !score.exists()) throw new Error('Serve una giornata chiusa e un punteggio originale già esistente.');
  await addDoc(collection(state.db, 'fantasyLeagues', leagueId, 'scoreAdjustments'), {
    uid, roundId, delta, reason, sourceUrl, createdBy: state.email, createdAt: serverTimestamp()
  });
  flash('Rettifica punti registrata separatamente dal punteggio originale.');
  if (state.selectedLeague?.id === leagueId) await openLeague(leagueId);
}
async function refresh() {
  if (!state.uid || !state.db || state.loading) return;
  state.loading = true;
  try {
    await loadCatalog();
    await loadRosterAndLineup();
    await loadActiveRound();
    await loadRoundsAndMatches();
    await loadLeagues();
    await loadAdminEvents();
    await resolvePendingInvite();
    if (state.isAdmin) await loadAdminCorrectionOptions();
    adminPanel.hidden = !state.isAdmin;
    verifyEmailButton.hidden = state.isAdmin || state.email.toLowerCase() !== ADMIN_EMAIL;
    setStatus(`Accesso effettuato come ${state.displayName || state.email || state.uid}${state.isAdmin ? ' · amministratore verificato (solo giornate, partite, eventi e punteggi)' : ''}.`);
  } catch (error) {
    setStatus(`Caricamento non riuscito: ${error?.message || 'verifica Firebase e riprova.'}`, true);
  } finally {
    state.loading = false;
    renderRoster();
    updateRoundForms();
    renderParticipantDashboard();
  }
}
async function saveOfficialRoster() {
  const ids = [...new Set(state.draftRoster.map(String))];
  const validation = validateRoster(ids, state.playersById, playerPrice, {requireComplete: true});
  if (!validation.ok) throw new Error(validation.message);

  if (isLocalTeamActive()) {
    state.roster = [...ids];
    state.rosterComplete = true;
    state.draftRoster = [];
    state.confirmClearDraft = false;
    persistCurrentLocalDraft('Rosa locale completata (10 giocatori).');
    renderRoster();
    updateRoundForms();
    renderParticipantDashboard();
    flash(`Rosa locale "${activeTeamName()}" salvata (10 giocatori).`);
    return;
  }

  const ref = doc(state.db, 'fantasyRosters', state.uid);
  await runTransaction(state.db, async transaction => {
    const current = await transaction.get(ref);
    if (current.exists() && current.data().complete === true) {
      throw new Error('Hai già salvato la rosa di questa squadra. Usa Mercato per eventuali cambi prima del calcio d’inizio.');
    }
    transaction.set(ref, {
      playerIds: ids,
      complete: true,
      updatedAt: serverTimestamp()
    });
  });

  const verifiedSnap = await getDoc(ref);
  if (!verifiedSnap.exists() || verifiedSnap.data()?.complete !== true) {
    throw new Error('Salvataggio rosa non confermato dal server. Verifica la connessione e riprova.');
  }

  state.roster = [...ids];
  state.rosterComplete = true;
  state.draftRoster = [];
  state.confirmClearDraft = false;
  snapshotOfficialTeamState();
  await loadActiveRound();
  renderRoster();
  flash('Rosa ufficiale da 10 giocatori salvata e verificata.');
}
async function performMarketSwap(outgoingId, incomingId) {
  if (!state.rosterComplete) throw new Error('Devi prima completare e salvare la rosa da 10 giocatori.');
  if (!outgoingId || !incomingId || outgoingId === incomingId) throw new Error('Seleziona un giocatore da togliere e uno da inserire.');
  const nextIds = state.roster.filter(id => id !== outgoingId).concat(incomingId);
  const validation = validateRoster(nextIds, state.playersById, playerPrice, {requireComplete: true});
  if (!validation.ok) throw new Error(validation.message);

  if (isLocalTeamActive()) {
    if (state.transferCount >= RULES.maxTransfers) {
      throw new Error('Hai già usato i 3 cambi concessi per questa bozza locale.');
    }
    state.roster = [...nextIds];
    state.transferCount = Number(state.transferCount || 0) + 1;
    if (state.lineup.starterIds.some(id => !state.roster.includes(id))) {
      state.lineup = {starterIds: [], captainId: null};
      state.weekStarters = [];
      state.weekCaptain = null;
      state.selectedLeagueLineupSaved = false;
    }
    const outName = state.playersById.get(outgoingId)?.name || outgoingId;
    const inName = state.playersById.get(incomingId)?.name || incomingId;
    persistCurrentLocalDraft(`Cambio locale: fuori ${outName}, dentro ${inName}.`);
    renderRoster();
    updateRoundForms();
    renderParticipantDashboard();
    return;
  }

  const ref = doc(state.db, 'fantasyRosters', state.uid);
  await runTransaction(state.db, async transaction => {
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().complete !== true) {
      throw new Error('La rosa ufficiale non è ancora salvata.');
    }
    const roundRef = doc(state.db, 'fantasyRounds', 'current');
    const roundSnap = await transaction.get(roundRef);
    if (!roundSnap.exists()) throw new Error('Non c’è una giornata aperta: il mercato è chiuso.');
    const round = roundSnap.data();
    const kickoff = round.kickoffAt?.toDate?.();
    if (round.status !== 'open' || !kickoff || kickoff.getTime() <= Date.now()) {
      throw new Error('Il mercato chiude al primo calcio d’inizio della giornata.');
    }
    const roundId = String(round.roundId);
    const transferRef = doc(state.db, 'fantasyTransfers', state.uid, 'rounds', roundId);
    const transferSnap = await transaction.get(transferRef);
    const snapshotRef = doc(state.db, 'fantasyRosters', state.uid, 'roundSnapshots', roundId);
    const rosterSnapshot = await transaction.get(snapshotRef);
    const currentIds = (current.data().playerIds || []).map(String);
    if (!currentIds.includes(outgoingId)) throw new Error('Il giocatore da togliere non è più nella tua rosa.');
    if (rosterSnapshot.exists() && JSON.stringify(rosterSnapshot.data().playerIds) !== JSON.stringify(currentIds)) {
      throw new Error('Lo snapshot kickoff non coincide con la rosa corrente: aggiorna la formazione prima del cambio.');
    }
    const count = transferSnap.exists() ? Number(transferSnap.data().count || 0) : 0;
    if (count >= RULES.maxTransfers) throw new Error('Hai già usato i 3 cambi concessi per questa giornata.');
    const updatedIds = currentIds.filter(id => id !== outgoingId).concat(incomingId);
    const txValidation = validateRoster(updatedIds, state.playersById, playerPrice, {requireComplete: true});
    if (!txValidation.ok) throw new Error(txValidation.message);
    transaction.set(ref, {playerIds: updatedIds, complete: true, updatedAt: serverTimestamp()});
    transaction.set(transferRef, {count: count + 1, updatedAt: serverTimestamp()});
    transaction.set(snapshotRef, {uid: state.uid, roundId, playerIds: [...updatedIds], updatedAt: serverTimestamp()});
  });

  state.roster = [...nextIds];
  if (state.lineup.starterIds.some(id => !state.roster.includes(id))) {
    state.lineup = {starterIds: [], captainId: null};
    await setDoc(doc(state.db, 'fantasyLineups', state.uid), {starterIds: [], captainId: null, updatedAt: serverTimestamp()});
  }
  snapshotOfficialTeamState();
  await loadActiveRound();
  renderRoster();
}
async function createLeague(event) {
  return createLeagueFlow({
    event,
    state,
    deps: {
      flash,
      generateUniqueInviteCode,
      newLeagueId: () => doc(collection(state.db, 'fantasyLeagues')).id,
      safeDisplayName,
      friendlyLeagueError,
      commitCreateLeague: async ({leagueId, name, code, ownerUid, displayName}) => {
        const leagueRef = doc(state.db, 'fantasyLeagues', leagueId);
        const inviteRef = doc(state.db, 'fantasyInvites', code);
        const memberRef = doc(state.db, 'fantasyLeagues', leagueId, 'members', ownerUid);
        const userLeagueRef = doc(state.db, 'fantasyUserLeagues', ownerUid, 'leagues', leagueId);
        const batch = writeBatch(state.db);
        batch.set(leagueRef, {name, ownerUid, inviteCode: code, createdAt: serverTimestamp()});
        batch.set(inviteRef, {leagueId, leagueName: name, createdBy: ownerUid, createdAt: serverTimestamp()});
        batch.set(memberRef, {uid: ownerUid, displayName, inviteCode: code, role: 'owner', joinedAt: serverTimestamp()});
        batch.set(userLeagueRef, {leagueId, joinedAt: serverTimestamp()});
        await batch.commit();
      },
      verifyLeagueExists: async leagueId => {
        const snap = await getDoc(doc(state.db, 'fantasyLeagues', leagueId));
        return snap.exists();
      },
      onLeagueSaved: showSavedLeagueFallback,
      onRefreshFailed: ({league}) => {
        showSavedLeagueFallback(league);
        setStatus(`Lega privata "${league.name}" creata (codice invito: ${league.inviteCode}). Aggiornamento schermata non riuscito: ricarica la sezione.`, true);
      },
      loadLeagues
    }
  });
}
async function joinLeague(event) {
  return joinLeagueFlow({
    event,
    state,
    deps: {
      flash,
      sanitizeInviteCode,
      safeDisplayName,
      friendlyLeagueError,
      getInvite: async code => {
        const snap = await getDoc(doc(state.db, 'fantasyInvites', code));
        return snap.exists() ? snap.data() : null;
      },
      isUserLeagueMember: async leagueId => {
        const snap = await getDoc(doc(state.db, 'fantasyUserLeagues', state.uid, 'leagues', leagueId));
        return snap.exists();
      },
      commitJoinLeague: async ({leagueId, code, uid, displayName}) => {
        const batch = writeBatch(state.db);
        batch.set(doc(state.db, 'fantasyLeagues', leagueId, 'members', uid), {
          uid,
          displayName,
          inviteCode: code,
          role: 'member',
          joinedAt: serverTimestamp()
        });
        batch.set(doc(state.db, 'fantasyUserLeagues', uid, 'leagues', leagueId), {
          leagueId,
          joinedAt: serverTimestamp()
        });
        await batch.commit();
      },
      getLeagueById: async leagueId => {
        const snap = await getDoc(doc(state.db, 'fantasyLeagues', leagueId));
        return snap.exists() ? {id: leagueId, ...snap.data()} : null;
      },
      onInviteConsumed: () => {
        state.pendingInviteCode = '';
        state.pendingInviteInfo = null;
        clearInviteQueryParam();
        renderInvitePreviewBanner();
      },
      onRefreshFailed: ({league}) => {
        showSavedLeagueFallback(league);
        setStatus(`Ingresso registrato per la lega "${league.name || 'lega privata'}". Aggiornamento schermata non riuscito: ricarica la sezione.`, true);
      },
      loadLeagues
    }
  });
}
async function renameLeague(event) {
  event.preventDefault();
  const league = state.selectedLeague;
  if (!league || myLeagueRole(league) !== 'owner') throw new Error('Solo l’owner della lega può modificarne il nome.');
  if (isLeagueArchived(league)) throw new Error('La lega è archiviata in sola lettura: ripristinala prima di modificarne il nome.');
  const nextName = String(renameLeagueInput?.value || '').trim();
  if (!nextName || nextName.length > 40) throw new Error('Il nome della lega deve contenere da 1 a 40 caratteri.');
  if (nextName === league.name) return flash('Il nome della lega è già questo.');
  const reason = currentOwnerReason('Aggiornamento nome lega da parte dell’owner');
  const batch = writeBatch(state.db);
  batch.update(doc(state.db, 'fantasyLeagues', league.id), {name: nextName, updatedAt: serverTimestamp()});
  if (league.inviteCode) {
    batch.update(doc(state.db, 'fantasyInvites', league.inviteCode), {leagueName: nextName});
  }
  batch.set(doc(collection(state.db, 'fantasyLeagues', league.id, 'adminLogs')), leagueAdminLogPayload(
    'rename_league',
    null,
    reason,
    league.name,
    nextName
  ));
  await batch.commit();
  if (leagueActionReason) leagueActionReason.value = '';
  await loadLeagues();
  flash(`Nome lega aggiornato: ${nextName}`);
}
async function rotateLeagueInvite() {
  const league = state.selectedLeague;
  if (!league || myLeagueRole(league) !== 'owner') throw new Error('Solo l’owner della lega può rigenerare il codice invito.');
  if (isLeagueArchived(league)) throw new Error('La lega è archiviata in sola lettura: ripristinala prima di rigenerare il codice invito.');
  const oldCode = league.inviteCode;
  let newCode = await generateUniqueInviteCode();
  while (newCode === oldCode) newCode = await generateUniqueInviteCode();
  const reason = currentOwnerReason('Rotazione codice invito da parte dell’owner');
  const batch = writeBatch(state.db);
  batch.set(doc(state.db, 'fantasyInvites', newCode), {leagueId: league.id, leagueName: league.name, createdBy: state.uid, createdAt: serverTimestamp()});
  batch.update(doc(state.db, 'fantasyLeagues', league.id), {inviteCode: newCode, updatedAt: serverTimestamp()});
  if (oldCode) batch.delete(doc(state.db, 'fantasyInvites', oldCode));
  batch.set(doc(collection(state.db, 'fantasyLeagues', league.id, 'adminLogs')), leagueAdminLogPayload(
    'rotate_invite',
    null,
    reason,
    oldCode || null,
    newCode
  ));
  await batch.commit();
  state.confirmRotateInvite = false;
  if (leagueActionReason) leagueActionReason.value = '';
  await loadLeagues();
  flash(`Nuovo codice invito attivo: ${newCode}`);
}
async function confirmArchiveAction(targetArchived) {
  const league = state.selectedLeague;
  const reasonInput = String(leagueActionReason?.value || '').trim();
  const result = await archiveLeagueFlow({
    league,
    archived: targetArchived,
    reason: reasonInput,
    confirmed: targetArchived ? state.confirmArchiveLeague : state.confirmRestoreLeague,
    state,
    deps: {
      flash,
      friendlyLeagueError,
      getLeagueById: async leagueId => {
        const snap = await getDoc(doc(state.db, 'fantasyLeagues', leagueId));
        return snap.exists() ? {id: leagueId, ...snap.data()} : null;
      },
      commitArchiveLeague: async ({leagueId, archived, ownerUid, reason}) => {
        const batch = writeBatch(state.db);
        batch.update(doc(state.db, 'fantasyLeagues', leagueId), archived
          ? {archived: true, archivedAt: serverTimestamp(), archivedBy: ownerUid, updatedAt: serverTimestamp()}
          : {archived: false, archivedAt: null, archivedBy: null, updatedAt: serverTimestamp()});
        batch.set(doc(collection(state.db, 'fantasyLeagues', leagueId, 'adminLogs')), leagueAdminLogPayload(
          archived ? 'archive_league' : 'unarchive_league',
          null,
          reason,
          archived ? 'Attiva' : 'Archiviata',
          archived ? 'Archiviata (sola lettura)' : 'Attiva'
        ));
        await batch.commit();
      },
      onArchiveComplete: () => {
        state.confirmArchiveLeague = false;
        state.confirmRestoreLeague = false;
        state.confirmRotateInvite = false;
        state.confirmRemoveMemberUid = null;
        if (leagueActionReason) leagueActionReason.value = '';
      },
      loadLeagues
    }
  });
  return result;
}
async function setLeagueMemberRole(targetUid, nextRole) {
  const league = state.selectedLeague;
  if (!league || myLeagueRole(league) !== 'owner') throw new Error('Solo l’owner può gestire i co-amministratori.');
  if (isLeagueArchived(league)) throw new Error('La lega è archiviata in sola lettura: ripristinala prima di modificare i ruoli.');
  if (!targetUid || targetUid === state.uid || targetUid === league.ownerUid) throw new Error('Non puoi modificare il ruolo dell’owner.');
  if (nextRole !== 'admin' && nextRole !== 'member') throw new Error('Ruolo non valido.');
  const member = league.members?.find(person => person.uid === targetUid);
  if (!member) throw new Error('Partecipante non trovato in questa lega.');
  const prevRole = memberRole(member, league);
  if (prevRole === nextRole) return;
  const action = nextRole === 'admin' ? 'promote_admin' : 'demote_admin';
  const reason = currentOwnerReason(nextRole === 'admin'
    ? 'Nomina a co-amministratore di questa lega'
    : 'Revoca ruolo co-amministratore di questa lega');
  const batch = writeBatch(state.db);
  batch.update(doc(state.db, 'fantasyLeagues', league.id, 'members', targetUid), {
    role: nextRole,
    updatedAt: serverTimestamp()
  });
  batch.set(doc(collection(state.db, 'fantasyLeagues', league.id, 'adminLogs')), leagueAdminLogPayload(
    action,
    targetUid,
    reason,
    roleLabelText(prevRole),
    roleLabelText(nextRole)
  ));
  await batch.commit();
  if (leagueActionReason) leagueActionReason.value = '';
  await openLeague(league.id);
  flash(nextRole === 'admin' ? `${member.displayName || targetUid} promosso a co-admin.` : `${member.displayName || targetUid} riportato a partecipante.`);
}
async function removeLeagueMember(targetUid) {
  const league = state.selectedLeague;
  if (!league || myLeagueRole(league) !== 'owner') throw new Error('Solo l’owner può rimuovere partecipanti.');
  if (isLeagueArchived(league)) throw new Error('La lega è archiviata in sola lettura: ripristinala prima di rimuovere partecipanti.');
  if (!targetUid || targetUid === state.uid || targetUid === league.ownerUid) throw new Error('L’owner non può rimuovere se stesso.');
  const member = league.members?.find(person => person.uid === targetUid);
  if (!member) throw new Error('Partecipante non trovato in questa lega.');
  const prevRole = memberRole(member, league);
  const reason = currentOwnerReason('Rimozione partecipante dalla lega da parte dell’owner');
  const batch = writeBatch(state.db);
  batch.delete(doc(state.db, 'fantasyLeagues', league.id, 'members', targetUid));
  batch.delete(doc(state.db, 'fantasyUserLeagues', targetUid, 'leagues', league.id));
  batch.set(doc(collection(state.db, 'fantasyLeagues', league.id, 'adminLogs')), leagueAdminLogPayload(
    'remove_member',
    targetUid,
    reason,
    `${member.displayName || targetUid} (${roleLabelText(prevRole)})`,
    'Rimosso'
  ));
  await batch.commit();
  state.confirmRemoveMemberUid = null;
  if (leagueActionReason) leagueActionReason.value = '';
  await openLeague(league.id);
  flash(`${member.displayName || targetUid} rimosso dalla lega.`);
}
async function saveWeekLineup(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  if (lineupRetryBtn) lineupRetryBtn.hidden = true;
  if (lineupFeedback) {
    lineupFeedback.dataset.error = 'false';
    lineupFeedback.textContent = 'Salvataggio in corso…';
  }
  const submitBtn = $('gameSubmitLineup');
  if (submitBtn) submitBtn.disabled = true;

  try {
    const starterIds = [...state.weekStarters];
    const captainId = weekCaptain.value || state.weekCaptain;
    const valid = validateLineup(starterIds, captainId, state.roster, state.playersById);
    if (!valid.ok) throw new Error(valid.message);

    if (isLocalTeamActive()) {
      state.lineup = {starterIds: valid.starters, captainId: valid.captainId};
      state.weekStarters = [...valid.starters];
      state.weekCaptain = valid.captainId;
      const savedTeam = persistCurrentLocalDraft('Formazione locale salvata (1+4 e capitano).');
      const reloadedLocal = getActiveLocalTeam(state.teamsState);
      const verified = Boolean(
        savedTeam
        && reloadedLocal
        && reloadedLocal.lineup?.captainId === valid.captainId
        && JSON.stringify([...reloadedLocal.lineup.starterIds].sort()) === JSON.stringify([...valid.starters].sort())
      );
      if (!verified) {
        state.selectedLeagueLineupSaved = false;
        throw new Error('Impossibile verificare il salvataggio locale nel browser. Riprova.');
      }
      state.selectedLeagueLineupSaved = true;
      if (lineupFeedback) {
        lineupFeedback.dataset.error = 'false';
        lineupFeedback.textContent = `Formazione verificata e salvata in locale per "${activeTeamName()}".`;
      }
      renderPitchLineup();
      updateRoundForms();
      renderParticipantDashboard();
      flash(`Formazione locale salvata e verificata per "${activeTeamName()}".`);
      return;
    }

    if (!state.selectedLeague) {
      await setDoc(doc(state.db, 'fantasyLineups', state.uid), {
        starterIds: valid.starters,
        captainId: valid.captainId,
        updatedAt: serverTimestamp()
      });
      state.lineup = {starterIds: valid.starters, captainId: valid.captainId};
      state.weekStarters = [...valid.starters];
      state.weekCaptain = valid.captainId;
      snapshotOfficialTeamState();
      if (lineupFeedback) {
        lineupFeedback.dataset.error = 'false';
        lineupFeedback.textContent = 'Formazione personale salvata! Crea o entra in una lega per schierarla nelle sfide.';
      }
      renderPitchLineup();
      updateRoundForms();
      renderParticipantDashboard();
      flash('Formazione personale salvata.');
      return;
    }
    if (isLeagueArchived(state.selectedLeague)) throw new Error('La lega selezionata è archiviata in sola lettura.');
    if (!marketOpen()) throw new Error('La formazione può essere inviata solo prima del primo calcio d’inizio.');
    const roundId = currentRoundId();
    const id = `${roundId}_${state.uid}`;
    const lineupRef = doc(state.db, 'fantasyLeagues', state.selectedLeague.id, 'lineups', id);
    const batch = writeBatch(state.db);
    batch.set(doc(state.db, 'fantasyRosters', state.uid, 'roundSnapshots', roundId), {
      uid: state.uid, roundId, playerIds: [...state.roster], updatedAt: serverTimestamp()
    });
    batch.set(lineupRef, {
      uid: state.uid, roundId, starterIds: valid.starters, captainId: valid.captainId, updatedAt: serverTimestamp()
    });
    await batch.commit();

    // Rilegge dal backend per confermare che la persistenza sia davvero riuscita.
    const verifySnap = await getDoc(lineupRef);
    const persisted = verifySnap.exists() ? verifySnap.data() : null;
    const ok = Boolean(
      persisted
      && persisted.captainId === valid.captainId
      && Array.isArray(persisted.starterIds)
      && JSON.stringify([...persisted.starterIds].map(String).sort()) === JSON.stringify([...valid.starters].map(String).sort())
    );
    if (!ok) {
      state.selectedLeagueLineupSaved = false;
      throw new Error('Salvataggio non confermato dal server. Controlla la connessione e riprova.');
    }

    state.lineup = {starterIds: valid.starters, captainId: valid.captainId};
    state.weekStarters = [...valid.starters];
    state.weekCaptain = valid.captainId;
    state.selectedLeagueLineupSaved = true;
    snapshotOfficialTeamState();
    if (lineupFeedback) {
      lineupFeedback.dataset.error = 'false';
      lineupFeedback.textContent = 'Formazione salvata e confermata dal server.';
    }
    renderPitchLineup();
    updateRoundForms();
    renderParticipantDashboard();
    flash('Formazione di giornata salvata e confermata.');
  } catch (err) {
    if (lineupFeedback) {
      lineupFeedback.dataset.error = 'true';
      lineupFeedback.textContent = err?.message || 'Errore di rete: salvataggio non riuscito. Riprova.';
    }
    if (lineupRetryBtn) lineupRetryBtn.hidden = false;
    updatePitchReadonlyBanner();
    throw err;
  } finally {
    if (submitBtn) {
      const validNow = validateLineup(state.weekStarters, weekCaptain.value || state.weekCaptain, state.roster, state.playersById);
      submitBtn.disabled = !canEditPitchLineup() || !validNow.ok;
    }
  }
}
async function makeTrade() {
  throw new Error('Gli scambi tra utenti sono stati disattivati.');
}
async function cancelTrade() {
  throw new Error('Gli scambi tra utenti sono stati disattivati.');
}
async function rejectTrade() {
  throw new Error('Gli scambi tra utenti sono stati disattivati.');
}
async function acceptAndSettleTrade() {
  throw new Error('Gli scambi tra utenti sono stati disattivati.');
}
function resolveOfficialTargetRoundSummary() {
  const activeId = state.activeRound?.status === 'open' && currentRoundId()
    ? Number(currentRoundId())
    : null;
  const nowMs = Date.now();
  let targetNum = activeId;
  if (!targetNum) {
    const baseNum = Number(state.serieAOverview?.currentRound || serieASnapshot?.currentRound || 13);
    for (let r = Math.max(1, baseNum); r <= SERIE_A_TOTAL_ROUNDS; r++) {
      const candidate = computeOfficialRoundKickoffSummary(getMergedRoundMatches(r), r);
      if (candidate.firstKickoffMs != null && candidate.firstKickoffMs > nowMs) {
        targetNum = r;
        break;
      }
    }
    if (!targetNum) targetNum = Math.min(SERIE_A_TOTAL_ROUNDS, baseNum + 1);
  }
  const roundMeta = state.serieARounds.get(targetNum);
  const summary = computeOfficialRoundKickoffSummary(getMergedRoundMatches(targetNum), targetNum);
  const leg = targetNum <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno';
  const fetchedAt = roundMeta?.fetchedAt || state.serieAOverview?.fetchedAt || serieASnapshot?.fetchedAt || null;
  const sourceStatus = roundMeta?.sourceStatus || state.serieAOverview?.sourceStatus || 'snapshot-fallback';
  return {roundNumber: targetNum, leg, summary, fetchedAt, sourceStatus};
}
function renderAdminOfficialRoundCard() {
  if (!adminOfficialRoundCard) return;
  const info = resolveOfficialTargetRoundSummary();
  const {roundNumber, leg, summary, fetchedAt, sourceStatus} = info;
  if (adminOfficialSyncBadge) {
    adminOfficialSyncBadge.textContent = formatSourceStatusLabel(sourceStatus);
    adminOfficialSyncBadge.className = `serie-a-source-badge${sourceStatus === 'snapshot-fallback' || sourceStatus === 'stale-cache' ? ' is-fallback' : ''}`;
  }
  if (adminOfficialRoundInfo) {
    adminOfficialRoundInfo.replaceChildren();
    const lines = [
      `Prossimo riferimento: Giornata ${roundNumber} (${leg}) · ${summary.validMatchCount} gare con orario${summary.ignoredCount ? ` · ${summary.ignoredCount} rinviate/sospese escluse` : ''}`,
      summary.firstKickoffMs != null
        ? `Primo calcio d’inizio: ${summary.firstKickoffRomeLabel}${summary.firstMatchTitle ? ` (${summary.firstMatchTitle})` : ''}`
        : 'Primo calcio d’inizio non ancora disponibile nella fonte ufficiale',
      `Verifica fonte: ${formatIsoTimestamp(fetchedAt)}`
    ];
    for (const line of lines) {
      adminOfficialRoundInfo.append(el('span', '', line));
    }
    const link = el('a', '', `Apri Giornata ${roundNumber} su divisionecalcioa5.it ↗`);
    link.href = OFFICIAL_URLS.roundUrl(roundNumber);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    adminOfficialRoundInfo.append(link);
  }
  const canSync = Boolean(state.isAdmin && state.activeRound?.status === 'open' && currentRoundId());
  if (syncActiveRoundKickoffBtn) {
    syncActiveRoundKickoffBtn.hidden = !canSync;
    syncActiveRoundKickoffBtn.disabled = state.loading;
  }
  if (syncKickoffConfirm) {
    if (!canSync || !state.confirmSyncKickoff || !state.pendingSyncKickoffData) {
      syncKickoffConfirm.hidden = true;
    } else {
      syncKickoffConfirm.hidden = false;
      if (syncKickoffConfirmText) {
        const pending = state.pendingSyncKickoffData;
        syncKickoffConfirmText.textContent = `Aggiornare il kickoff della Giornata ${pending.roundId} da ${pending.oldRomeLabel} a ${pending.newRomeLabel}${pending.firstMatchTitle ? ` (${pending.firstMatchTitle})` : ''}?`;
      }
    }
  }
  if (adminWorkflowNote) {
    const kickoff = roundKickoff();
    if (state.activeRound?.status === 'open' && kickoff) {
      const label = formatRomeDateTimeLabel(kickoff);
      if (kickoff.getTime() <= Date.now()) {
        adminWorkflowNote.textContent = `Giornata ${currentRoundId()} in corso · Scelte utenti bloccate dal kickoff (${label}). Puoi continuare a inserire eventi e tabellini ufficiali; chiudi la giornata solo a fine gare.`;
      } else {
        adminWorkflowNote.textContent = `Giornata ${currentRoundId()} aperta · Scelte utenti consentite fino al kickoff ${label}. Dopo il kickoff si bloccheranno automaticamente e potrai inserire gli eventi dei tabellini.`;
      }
    } else if (state.activeRound?.status === 'closed') {
      adminWorkflowNote.textContent = `Giornata ${currentRoundId()} chiusa${state.activeRound?.scoringComplete === true ? ' (punteggi già conteggiati)' : ' (conteggio punteggi ancora da completare)'}. Puoi precompilare e aprire la giornata successiva (${roundNumber}) in orario Europe/Rome.`;
    } else {
      adminWorkflowNote.textContent = `Nessuna giornata attiva: puoi precompilare dalla Divisione Calcio a 5 la Giornata ${roundNumber} (${leg}) con orario Europe/Rome e aprirla con un clic.`;
    }
  }
}
async function prefillOfficialRound() {
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const info = resolveOfficialTargetRoundSummary();
  const roundData = await loadSerieARound(info.roundNumber, {forceRefresh: true});
  const matches = roundData?.matches?.length ? roundData.matches : getMergedRoundMatches(info.roundNumber);
  const summary = computeOfficialRoundKickoffSummary(matches, info.roundNumber);
  if (adminRoundNumberInput) adminRoundNumberInput.value = String(info.roundNumber);
  if (adminRoundKickoffInput) adminRoundKickoffInput.value = summary.firstKickoffRomeInput || '';
  if (!summary.firstKickoffRomeInput) {
    throw new Error(`Nessun orario ufficiale disponibile per la Giornata ${info.roundNumber}. Inserisci l’orario manualmente in Europe/Rome.`);
  }
  const past = summary.firstKickoffMs <= Date.now();
  flash(past
    ? `Precompilata Giornata ${info.roundNumber} (${summary.firstKickoffRomeLabel}): attenzione, l’orario ufficiale risulta già passato.`
    : `Precompilata Giornata ${info.roundNumber}: primo calcio d’inizio ${summary.firstKickoffRomeLabel}. Verifica e premi "Apri giornata".`);
}
async function requestSyncActiveRoundKickoff() {
  if (!state.isAdmin || !currentRoundId() || state.activeRound?.status !== 'open') {
    throw new Error('Serve una giornata aperta per sincronizzare il calcio d’inizio.');
  }
  const oldKickoff = roundKickoff();
  if (!oldKickoff || oldKickoff.getTime() <= Date.now()) {
    state.confirmSyncKickoff = false;
    state.pendingSyncKickoffData = null;
    renderAdminOfficialRoundCard();
    throw new Error('Il vecchio calcio d’inizio è già passato: per sicurezza le regole bloccano ogni spostamento del kickoff.');
  }
  const rId = currentRoundId();
  const rNum = Number(rId);
  const roundData = await loadSerieARound(rNum, {forceRefresh: true});
  const matches = roundData?.matches?.length ? roundData.matches : getOfficialRoundMatches(rNum);
  const summary = computeOfficialRoundKickoffSummary(matches, rNum);
  if (summary.firstKickoffMs == null) {
    throw new Error(`Nessun calcio d’inizio ufficiale valido disponibile per la Giornata ${rNum}.`);
  }
  if (summary.firstKickoffMs <= Date.now()) {
    throw new Error(`Il nuovo orario ufficiale (${summary.firstKickoffRomeLabel}) è già passato: aggiornamento non consentito.`);
  }
  state.pendingSyncKickoffData = {
    roundId: rId,
    oldMs: oldKickoff.getTime(),
    oldRomeLabel: formatRomeDateTimeLabel(oldKickoff),
    newMs: summary.firstKickoffMs,
    newRomeLabel: summary.firstKickoffRomeLabel,
    firstMatchTitle: summary.firstMatchTitle,
    sourceUrl: summary.sourceUrl || OFFICIAL_URLS.roundUrl(rNum)
  };
  state.confirmSyncKickoff = true;
  renderAdminOfficialRoundCard();
}
async function confirmSyncActiveRoundKickoff() {
  if (!state.isAdmin || !state.pendingSyncKickoffData) return;
  const pending = state.pendingSyncKickoffData;
  const nextKickoffAt = Timestamp.fromMillis(pending.newMs);
  const roundRef = doc(state.db, 'fantasyRounds', pending.roundId);
  const currentRef = doc(state.db, 'fantasyRounds', 'current');
  await runTransaction(state.db, async transaction => {
    const [roundSnap, currentSnap] = await Promise.all([
      transaction.get(roundRef),
      transaction.get(currentRef)
    ]);
    if (!roundSnap.exists() || !currentSnap.exists()) {
      throw new Error('Documento giornata mancante.');
    }
    const rData = roundSnap.data();
    const cData = currentSnap.data();
    if (rData.status !== 'open' || cData.status !== 'open' || String(cData.roundId) !== pending.roundId) {
      throw new Error('La giornata non è più aperta su entrambi i documenti.');
    }
    const rOldMs = parseKickoffTimestampMs(rData.kickoffAt);
    const cOldMs = parseKickoffTimestampMs(cData.kickoffAt);
    if (rOldMs == null || cOldMs == null || rOldMs <= Date.now() || cOldMs <= Date.now()) {
      throw new Error('Il vecchio calcio d’inizio è già passato: aggiornamento bloccato.');
    }
    if (pending.newMs <= Date.now()) {
      throw new Error('Il nuovo calcio d’inizio deve essere futuro.');
    }
    const patch = {
      kickoffAt: nextKickoffAt,
      sourceUrl: pending.sourceUrl,
      kickoffSyncedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    transaction.update(roundRef, patch);
    transaction.update(currentRef, patch);
  });
  state.confirmSyncKickoff = false;
  state.pendingSyncKickoffData = null;
  await loadActiveRound();
  await loadRoundsAndMatches(pending.roundId);
  if (state.selectedLeague) await openLeague(state.selectedLeague.id);
  flash(`Kickoff della Giornata ${pending.roundId} sincronizzato a ${pending.newRomeLabel}.`);
}
async function openRound(event) {
  event.preventDefault();
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const form = event.currentTarget;
  const roundId = String(form.elements.round.value).trim();
  const kickoff = romeDateTimeInputToDate(form.elements.kickoff.value);
  if (!/^[1-9]\d?$/.test(roundId) || !kickoff || !Number.isFinite(kickoff.getTime()) || kickoff.getTime() <= Date.now()) {
    throw new Error('Inserisci una giornata valida (1–40) e un primo calcio d’inizio futuro (Europe/Rome).');
  }
  const kickoffAt = Timestamp.fromDate(kickoff);
  const roundRef = doc(state.db, 'fantasyRounds', roundId);
  const currentRef = doc(state.db, 'fantasyRounds', 'current');
  await runTransaction(state.db, async transaction => {
    const currentSnap = await transaction.get(currentRef);
    const roundSnap = await transaction.get(roundRef);
    if (currentSnap.exists() && currentSnap.data().status !== 'closed') {
      throw new Error('Prima di aprire una nuova giornata, chiudi quella precedente.');
    }
    if (roundSnap.exists()) throw new Error(`La giornata ${roundId} esiste già e non può essere sovrascritta.`);
    const data = {roundId, kickoffAt, status: 'open', adminEmail: state.email, scoringComplete: false, updatedAt: serverTimestamp()};
    transaction.set(roundRef, {...data, createdAt: serverTimestamp()});
    transaction.set(currentRef, data);
  });
  state.activeRound = {roundId, kickoffAt, status: 'open', adminEmail: state.email, scoringComplete: false};
  adminStatus.textContent = `Giornata ${roundId} aperta fino al primo calcio d’inizio: ${formatRomeDateTimeLabel(kickoff)}.`;
  form.reset();
  await loadActiveRound();
  await loadRoundsAndMatches(roundId);
  await loadAdminEvents();
  if (state.selectedLeague) await openLeague(state.selectedLeague.id);
}
async function addOfficialEvent(event) {
  event.preventDefault();
  const roundEligible = state.activeRound?.status === 'open'
    || (state.activeRound?.status === 'closed' && state.activeRound?.scoringComplete !== true);
  if (!state.isAdmin || !currentRoundId() || !roundEligible) {
    throw new Error('Apri una giornata (o seleziona una giornata non ancora conteggiata) prima di inserire eventi.');
  }
  const form = event.currentTarget;
  const playerId = form.elements.playerId.value;
  const type = form.elements.type.value;
  const sourceUrl = form.elements.sourceUrl.value.trim();
  const matchId = eventMatchSelect ? String(eventMatchSelect.value || '').trim() : '';
  if (!state.playersById.has(playerId)) throw new Error('Scegli un calciatore presente nel catalogo.');
  if (!['goal', 'ownGoal', 'yellow', 'red'].includes(type)) throw new Error('Evento non previsto dal regolamento.');
  if (!validateOfficialTabellinoUrl(sourceUrl)) throw new Error('La fonte deve essere un tabellino https://divisionecalcioa5.it/partita/.');
  const eventPayload = {
    playerId, type, sourceUrl, createdBy: state.email, createdAt: serverTimestamp()
  };
  if (matchId) eventPayload.matchId = matchId;
  await addDoc(collection(state.db, 'fantasyRounds', currentRoundId(), 'events'), eventPayload);
  form.elements.type.value = 'goal';
  form.elements.sourceUrl.value = '';
  adminStatus.textContent = 'Evento aggiunto: la convalida richiede il controllo manuale del tabellino ufficiale.';
  await loadAdminEvents();
  await loadMatchesForRound(state.selectedMatchesRound || currentRoundId());
}
async function closeRound() {
  if (!state.isAdmin || !currentRoundId()) throw new Error('Non c’è una giornata da convalidare.');
  const kickoff = roundKickoff();
  if (!kickoff || !Number.isFinite(kickoff.getTime()) || kickoff.getTime() > Date.now()) {
    throw new Error('La giornata può essere chiusa solo dopo il primo calcio d’inizio.');
  }
  const roundRef = doc(state.db, 'fantasyRounds', currentRoundId());
  const currentRef = doc(state.db, 'fantasyRounds', 'current');
  const batch = writeBatch(state.db);
  batch.update(roundRef, {status: 'closed', closedBy: state.email, closedAt: serverTimestamp()});
  batch.update(currentRef, {status: 'closed', closedBy: state.email, closedAt: serverTimestamp()});
  await batch.commit();
  state.activeRound.status = 'closed';
  adminStatus.textContent = `Giornata ${currentRoundId()} convalidata e chiusa.`;
  await loadActiveRound();
  await loadAdminEvents();
  if (state.selectedLeague) await openLeague(state.selectedLeague.id);
}
async function calculateAllScores() {
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const roundId = String($('scoreRoundId').value || currentRoundId() || '').trim();
  if (!/^[1-9]\d?$/.test(roundId)) throw new Error('Indica il numero della giornata da conteggiare.');
  const selectedRound = await getDoc(doc(state.db, 'fantasyRounds', roundId));
  if (!selectedRound.exists() || selectedRound.data().status !== 'closed') {
    throw new Error('La giornata selezionata deve essere già convalidata e chiusa.');
  }
  const eventsSnap = await getDocs(collection(state.db, 'fantasyRounds', roundId, 'events'));
  const events = eventsSnap.docs.map(item => item.data()).filter(event => validateOfficialTabellinoUrl(event.sourceUrl));
  const leaguesSnap = await getDocs(collection(state.db, 'fantasyLeagues'));
  let written = 0, invalidLineups = 0, preservedScores = 0;
  for (const leagueDoc of leaguesSnap.docs) {
    const members = await getDocs(collection(state.db, 'fantasyLeagues', leagueDoc.id, 'members'));
    const correctionDocs = await getDocs(collection(state.db, 'fantasyLeagues', leagueDoc.id, 'lineupCorrections'));
    const correctionsByUid = new Map();
    for (const correctionDoc of correctionDocs.docs) {
      const correction = correctionDoc.data();
      if (String(correction.roundId) !== roundId) continue;
      const millis = correction.createdAt?.toMillis?.() ?? new Date(correction.createdAt?.toDate?.() || correction.createdAt || 0).getTime();
      const prior = correctionsByUid.get(correction.uid);
      if (!prior || millis > prior.millis || (millis === prior.millis && correctionDoc.id > prior.id)) {
        correctionsByUid.set(correction.uid, {id: correctionDoc.id, millis, data: correction});
      }
    }
    let batch = writeBatch(state.db);
    let inBatch = 0;
    for (const member of members.docs) {
      const lineupId = `${roundId}_${member.id}`;
      const lineupSnap = await getDoc(doc(state.db, 'fantasyLeagues', leagueDoc.id, 'lineups', lineupId));
      const correction = correctionsByUid.get(member.id)?.data;
      if (!lineupSnap.exists() && !correction) continue;
      const lineup = correction || lineupSnap.data();
      const scoreRef = doc(state.db, 'fantasyLeagues', leagueDoc.id, 'scores', `${roundId}_${member.id}`);
      const existingScore = await getDoc(scoreRef);
      if (existingScore.exists()) { preservedScores++; continue; }
      const snapshotSnap = await getDoc(doc(state.db, 'fantasyRosters', member.id, 'roundSnapshots', roundId));
      if (!snapshotSnap.exists()) { invalidLineups++; continue; }
      const kickoffSnapshot = snapshotSnap.data();
      const exactSnapshotKeys = ['playerIds', 'roundId', 'uid', 'updatedAt'];
      const actualSnapshotKeys = Object.keys(kickoffSnapshot).sort();
      const snapshotRoster = validateRoster(kickoffSnapshot.playerIds, state.playersById, playerPrice, {requireComplete: true});
      if (kickoffSnapshot.uid !== member.id
        || String(kickoffSnapshot.roundId) !== roundId
        || actualSnapshotKeys.length !== exactSnapshotKeys.length
        || actualSnapshotKeys.some((key, index) => key !== exactSnapshotKeys[index])
        || !kickoffSnapshot.updatedAt?.toDate
        || !snapshotRoster.ok
        || lineup.uid !== member.id
        || String(lineup.roundId) !== roundId
        || !validateLineup(lineup.starterIds, lineup.captainId, kickoffSnapshot.playerIds, state.playersById).ok) {
        invalidLineups++;
        continue;
      }
      const scored = scoreLineup(events, lineup.starterIds, lineup.captainId);
      const byPlayer = Object.fromEntries(scored.byPlayer);
      batch.set(scoreRef, {
        uid: member.id, roundId, points: scored.points, byPlayer, eventCount: events.length,
        calculatedBy: state.email, updatedAt: serverTimestamp()
      });
      written++;
      inBatch++;
      if (inBatch === 400) { await batch.commit(); batch = writeBatch(state.db); inBatch = 0; }
    }
    if (inBatch) await batch.commit();
  }
  if (invalidLineups === 0) {
    const roundRef = doc(state.db, 'fantasyRounds', roundId);
    const currentRef = doc(state.db, 'fantasyRounds', 'current');
    await runTransaction(state.db, async transaction => {
      const [roundSnap, currentSnap] = await Promise.all([transaction.get(roundRef), transaction.get(currentRef)]);
      if (!roundSnap.exists() || roundSnap.data().status !== 'closed') {
        throw new Error('La giornata selezionata non è più chiusa; il completamento non è stato registrato.');
      }
      transaction.update(roundRef, {scoringComplete: true, updatedAt: serverTimestamp()});
      if (currentSnap.exists() && currentSnap.data().status === 'closed' && String(currentSnap.data().roundId) === roundId) {
        transaction.update(currentRef, {scoringComplete: true, updatedAt: serverTimestamp()});
      }
    });
  }
  const summaryText = `Giornata ${roundId}. Nuovi punteggi: ${written}. Formazioni non valide saltate: ${invalidLineups}. Punteggi già presenti conservati senza modifiche: ${preservedScores}. Eventi ufficiali convalidati: ${events.length}.${invalidLineups === 0 ? ' Conteggio completato.' : ' Conteggio incompleto: le formazioni non valide richiedono una verifica amministrativa.'}`;
  adminStatus.textContent = summaryText;
  if (adminScoreResultBox) {
    adminScoreResultBox.textContent = summaryText;
    adminScoreResultBox.classList.toggle('is-warn', invalidLineups > 0);
  }
  renderAdminHistorySummary();
  if (state.selectedLeague) await openLeague(state.selectedLeague.id);
}
async function previewRoundScores() {
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const roundId = String($('scoreRoundId')?.value || currentRoundId() || '').trim();
  if (!/^[1-9]\d?$/.test(roundId)) throw new Error('Indica il numero della giornata da controllare in anteprima.');
  const selectedRound = await getDoc(doc(state.db, 'fantasyRounds', roundId));
  if (!selectedRound.exists()) throw new Error(`La giornata ${roundId} non esiste ancora su Firestore.`);
  const roundStatusText = selectedRound.data().status === 'closed' ? 'chiusa' : 'ancora aperta';
  const eventsSnap = await getDocs(collection(state.db, 'fantasyRounds', roundId, 'events'));
  const events = eventsSnap.docs.map(item => item.data()).filter(ev => validateOfficialTabellinoUrl(ev.sourceUrl));
  const leaguesSnap = await getDocs(collection(state.db, 'fantasyLeagues'));
  const rows = [];
  let wouldWrite = 0, preserved = 0, invalid = 0;

  for (const leagueDoc of leaguesSnap.docs) {
    const leagueName = leagueDoc.data()?.name || leagueDoc.id;
    const members = await getDocs(collection(state.db, 'fantasyLeagues', leagueDoc.id, 'members'));
    const correctionDocs = await getDocs(collection(state.db, 'fantasyLeagues', leagueDoc.id, 'lineupCorrections'));
    const correctionsByUid = new Map();
    for (const correctionDoc of correctionDocs.docs) {
      const correction = correctionDoc.data();
      if (String(correction.roundId) !== roundId) continue;
      const millis = correction.createdAt?.toMillis?.() ?? new Date(correction.createdAt?.toDate?.() || correction.createdAt || 0).getTime();
      const prior = correctionsByUid.get(correction.uid);
      if (!prior || millis > prior.millis || (millis === prior.millis && correctionDoc.id > prior.id)) {
        correctionsByUid.set(correction.uid, {id: correctionDoc.id, millis, data: correction});
      }
    }
    for (const member of members.docs) {
      const memberName = member.data()?.displayName || member.id;
      const lineupId = `${roundId}_${member.id}`;
      const lineupSnap = await getDoc(doc(state.db, 'fantasyLeagues', leagueDoc.id, 'lineups', lineupId));
      const correction = correctionsByUid.get(member.id)?.data;
      if (!lineupSnap.exists() && !correction) continue;
      const lineup = correction || lineupSnap.data();
      const existingScore = await getDoc(doc(state.db, 'fantasyLeagues', leagueDoc.id, 'scores', lineupId));
      if (existingScore.exists()) {
        preserved++;
        rows.push({leagueName, memberName, points: existingScore.data().points, status: 'preserved', note: 'Già salvato · invariato'});
        continue;
      }
      const snapshotSnap = await getDoc(doc(state.db, 'fantasyRosters', member.id, 'roundSnapshots', roundId));
      if (!snapshotSnap.exists()) {
        invalid++;
        rows.push({leagueName, memberName, points: '—', status: 'invalid', note: 'Snapshot mancante'});
        continue;
      }
      const kickoffSnapshot = snapshotSnap.data();
      const exactSnapshotKeys = ['playerIds', 'roundId', 'uid', 'updatedAt'];
      const actualSnapshotKeys = Object.keys(kickoffSnapshot).sort();
      const snapshotRoster = validateRoster(kickoffSnapshot.playerIds, state.playersById, playerPrice, {requireComplete: true});
      const validLineup = validateLineup(lineup.starterIds, lineup.captainId, kickoffSnapshot.playerIds, state.playersById);
      if (kickoffSnapshot.uid !== member.id
        || String(kickoffSnapshot.roundId) !== roundId
        || actualSnapshotKeys.length !== exactSnapshotKeys.length
        || actualSnapshotKeys.some((key, index) => key !== exactSnapshotKeys[index])
        || !kickoffSnapshot.updatedAt?.toDate
        || !snapshotRoster.ok
        || lineup.uid !== member.id
        || String(lineup.roundId) !== roundId
        || !validLineup.ok) {
        invalid++;
        rows.push({leagueName, memberName, points: '—', status: 'invalid', note: 'Snapshot o formazione non validi'});
        continue;
      }
      const scored = scoreLineup(events, lineup.starterIds, lineup.captainId);
      wouldWrite++;
      rows.push({leagueName, memberName, points: scored.points, status: 'new', note: correction ? 'Nuovo (da rettifica)' : 'Nuovo punteggio'});
    }
  }

  if (adminScorePreviewPanel) {
    adminScorePreviewPanel.textContent = `Anteprima sola lettura · Giornata ${roundId} (${roundStatusText}) · Eventi validi: ${events.length}. Nuovi punteggi pronti: ${wouldWrite}. Già salvati (immutabili): ${preserved}. Formazioni non valide: ${invalid}. Nessuna scrittura eseguita.`;
    adminScorePreviewPanel.classList.toggle('is-warn', invalid > 0 || roundStatusText !== 'chiusa');
  }
  if (adminScorePreviewTableWrap) {
    adminScorePreviewTableWrap.replaceChildren();
    if (!rows.length) {
      adminScorePreviewTableWrap.hidden = true;
    } else {
      const table = document.createElement('table');
      table.className = 'admin-preview-table';
      const thead = document.createElement('thead');
      const headTr = document.createElement('tr');
      for (const h of ['Lega', 'Partecipante', 'Punti', 'Esito previsto']) headTr.append(el('th', '', h));
      thead.append(headTr);
      const tbody = document.createElement('tbody');
      for (const r of rows) {
        const tr = document.createElement('tr');
        tr.append(
          el('td', '', r.leagueName),
          el('td', '', r.memberName),
          el('td', 'tabular-nums', String(r.points)),
          el('td', `admin-preview-status is-${r.status}`, r.note)
        );
        tbody.append(tr);
      }
      table.append(thead, tbody);
      adminScorePreviewTableWrap.append(table);
      adminScorePreviewTableWrap.hidden = false;
    }
  }
}
function sendVerification() {
  window.dispatchEvent(new CustomEvent('futsal-request-email-verification'));
}
function runAction(promise) {
  promise.catch(error => {
    const message = error?.message || 'Operazione non riuscita. Verifica la connessione e riprova.';
    setStatus(message, true);
    flash(message, true);
  });
}

// --- Event listeners ---
searchBox.addEventListener('input', () => { renderLimit = 30; renderPlayerPicker(); });
teamFilter.addEventListener('change', () => { renderLimit = 30; renderPlayerPicker(); });
if (roleFilter) roleFilter.addEventListener('change', () => { renderLimit = 30; renderPlayerPicker(); });
moreButton.addEventListener('click', () => { renderLimit += 30; renderPlayerPicker(); });

playerGrid.addEventListener('click', event => {
  const button = targetElement(event)?.closest('[data-add-roster-player]');
  if (!button || state.loading) return;
  const id = button.dataset.addRosterPlayer;
  if (state.rosterComplete) {
    swapIn.value = id;
    renderSwapPreview();
    swapBox.scrollIntoView({behavior: 'smooth', block: 'center'});
    return;
  }
  if (state.draftRoster.includes(id)) return;
  const result = validateRoster([...state.draftRoster, id], state.playersById, playerPrice);
  if (!result.ok) return flash(result.message, true);
  state.draftRoster = [...state.draftRoster, id];
  state.confirmClearDraft = false;
  if (isLocalTeamActive()) persistCurrentLocalDraft();
  renderRoster();
});

rosterList.addEventListener('click', event => {
  const button = targetElement(event)?.closest('[data-remove-roster-player]');
  if (!button || state.loading || state.rosterComplete) return;
  state.draftRoster = state.draftRoster.filter(id => id !== button.dataset.removeRosterPlayer);
  state.confirmClearDraft = false;
  if (isLocalTeamActive()) persistCurrentLocalDraft();
  renderRoster();
});

if (commitRosterButton) {
  commitRosterButton.addEventListener('click', () => {
    if (state.loading) return;
    state.loading = true;
    renderRoster();
    runAction(saveOfficialRoster().finally(() => { state.loading = false; renderRoster(); }));
  });
}
if (clearDraftButton) {
  clearDraftButton.addEventListener('click', () => {
    state.confirmClearDraft = true;
    renderDraftReview(rosterSummary(state.draftRoster, state.playersById, playerPrice), validateRoster(state.draftRoster, state.playersById, playerPrice, {requireComplete: true}));
  });
}
if (confirmClearDraftYes) {
  confirmClearDraftYes.addEventListener('click', () => {
    state.draftRoster = [];
    state.confirmClearDraft = false;
    if (isLocalTeamActive()) persistCurrentLocalDraft('Bozza locale svuotata.');
    renderRoster();
    flash('Bozza svuotata.');
  });
}
if (confirmClearDraftNo) {
  confirmClearDraftNo.addEventListener('click', () => {
    state.confirmClearDraft = false;
    renderRoster();
  });
}

swapOut.addEventListener('change', renderSwapPreview);
swapIn.addEventListener('change', renderSwapPreview);
$('gameConfirmSwap').addEventListener('click', () => {
  const outgoing = swapOut.value;
  const incoming = swapIn.value;
  if (!incoming || !outgoing) return;
  state.loading = true;
  runAction(
    performMarketSwap(outgoing, incoming)
      .then(() => {
        swapStatus.textContent = 'Sostituzione salvata.';
        flash('Sostituzione completata.');
        swapIn.value = '';
      })
      .finally(() => { state.loading = false; renderRoster(); })
  );
});

$('createLeagueForm').addEventListener('submit', event => runAction(createLeague(event)));
$('joinLeagueForm').addEventListener('submit', event => runAction(joinLeague(event)));
leagueList.addEventListener('click', event => {
  const button = targetElement(event)?.closest('[data-open-league]');
  if (button) runAction(openLeague(button.dataset.openLeague));
});
if (archivedLeagueList) {
  archivedLeagueList.addEventListener('click', event => {
    const button = targetElement(event)?.closest('[data-open-league]');
    if (button) runAction(openLeague(button.dataset.openLeague));
  });
}
const formationLeagueSelectEl = $('formationLeagueSelect');
if (formationLeagueSelectEl) {
  formationLeagueSelectEl.addEventListener('change', event => {
    const nextId = event.target?.value || '';
    if (!nextId) return;
    setSavedLeagueId(nextId);
    runAction(openLeague(nextId));
  });
}
$('copyLeagueInvite').addEventListener('click', async () => {
  if (!state.selectedLeague) return;
  try {
    await navigator.clipboard.writeText(state.selectedLeague.inviteCode);
    if (inviteShareFeedback) inviteShareFeedback.textContent = 'Codice invito copiato negli appunti.';
    flash('Codice invito copiato.');
  } catch {
    if (inviteShareFeedback) inviteShareFeedback.textContent = `Copia manualmente questo codice: ${state.selectedLeague.inviteCode}`;
    flash(`Codice invito: ${state.selectedLeague.inviteCode}`);
  }
});
if (copyLeagueInviteMessageBtn) {
  copyLeagueInviteMessageBtn.addEventListener('click', async () => {
    if (!state.selectedLeague) return;
    const message = buildInviteMessage(state.selectedLeague);
    try {
      await navigator.clipboard.writeText(message);
      if (inviteShareFeedback) inviteShareFeedback.textContent = 'Messaggio di invito copiato: puoi incollarlo su WhatsApp o altra chat.';
      flash('Messaggio di invito copiato.');
    } catch {
      if (inviteShareFeedback) inviteShareFeedback.textContent = 'Impossibile copiare automaticamente: usa il pulsante WhatsApp o copia il codice.';
      flash('Copia automatica non disponibile.', true);
    }
  });
}
if (shareLeagueWhatsapp) {
  shareLeagueWhatsapp.addEventListener('click', event => {
    if (!state.selectedLeague?.inviteCode) {
      event.preventDefault();
      if (inviteShareFeedback) inviteShareFeedback.textContent = 'Nessun codice invito disponibile da condividere.';
      return;
    }
    if (inviteShareFeedback) {
      inviteShareFeedback.textContent = 'Apertura di WhatsApp… se non è disponibile sul dispositivo, usa "Copia messaggio" o "Copia codice".';
    }
  });
}
if (lineupModePitchBtn) lineupModePitchBtn.addEventListener('click', () => setLineupMode('pitch'));
if (lineupModeListBtn) lineupModeListBtn.addEventListener('click', () => setLineupMode('list'));
if (pitchVisualMode) {
  pitchVisualMode.addEventListener('click', event => {
    if (!canEditPitchLineup()) return;
    const target = targetElement(event);
    if (!target) return;
    const capBtn = target.closest('[data-set-pitch-captain]');
    if (capBtn) {
      state.weekCaptain = capBtn.dataset.setPitchCaptain;
      renderPitchLineup();
      return;
    }
    const remBtn = target.closest('[data-remove-pitch-starter]');
    if (remBtn) {
      const id = remBtn.dataset.removePitchStarter;
      state.weekStarters = state.weekStarters.filter(pid => pid !== id);
      if (state.weekCaptain === id) state.weekCaptain = null;
      renderPitchLineup();
      return;
    }
    const benchBtn = target.closest('[data-bench-player]');
    if (benchBtn) {
      const id = benchBtn.dataset.benchPlayer;
      state.selectedBenchId = state.selectedBenchId === id ? null : id;
      renderPitchLineup();
    }
  });
}
if (pitchAccessibleChecklist) {
  pitchAccessibleChecklist.addEventListener('change', event => {
    if (!canEditPitchLineup()) return;
    const checkbox = targetElement(event)?.closest('[data-check-starter]');
    if (!checkbox) return;
    toggleStarterId(checkbox.dataset.checkStarter);
  });
}
if (weekCaptain) {
  weekCaptain.addEventListener('change', () => {
    if (!canEditPitchLineup()) return;
    state.weekCaptain = weekCaptain.value || null;
    renderPitchLineup();
  });
}
if (matchesRoundSelect) {
  matchesRoundSelect.addEventListener('change', () => {
    state.selectedMatchesRound = matchesRoundSelect.value;
    populateMatchesRoundSelect();
    runAction(loadMatchesForRound(state.selectedMatchesRound));
  });
}
if (matchesPrevRoundBtn) {
  matchesPrevRoundBtn.addEventListener('click', () => {
    const current = Number(state.selectedMatchesRound || 1);
    const min = state.matchesPhaseFilter === 'Ritorno' ? SERIE_A_ANDATA_ROUNDS + 1 : 1;
    if (current > min) {
      state.selectedMatchesRound = String(current - 1);
      populateMatchesRoundSelect();
      runAction(loadMatchesForRound(state.selectedMatchesRound));
    }
  });
}
if (matchesNextRoundBtn) {
  matchesNextRoundBtn.addEventListener('click', () => {
    const current = Number(state.selectedMatchesRound || 1);
    const max = state.matchesPhaseFilter === 'Andata' ? SERIE_A_ANDATA_ROUNDS : SERIE_A_TOTAL_ROUNDS;
    if (current < max) {
      state.selectedMatchesRound = String(current + 1);
      populateMatchesRoundSelect();
      runAction(loadMatchesForRound(state.selectedMatchesRound));
    }
  });
}
if (matchesPhaseFilter) {
  matchesPhaseFilter.addEventListener('change', () => {
    state.matchesPhaseFilter = matchesPhaseFilter.value || 'all';
    const prev = state.selectedMatchesRound;
    populateMatchesRoundSelect();
    if (state.selectedMatchesRound !== prev) {
      runAction(loadMatchesForRound(state.selectedMatchesRound));
    }
  });
}
if (matchesStatusFilter) {
  matchesStatusFilter.addEventListener('change', () => {
    state.matchesStatusFilter = matchesStatusFilter.value || 'all';
    renderMatchesSection();
  });
}
if (matchesRefreshBtn) {
  matchesRefreshBtn.addEventListener('click', () => {
    const rNum = Number(state.selectedMatchesRound || 13);
    runAction(Promise.all([loadSerieARound(rNum, {forceRefresh: true}), loadSerieAOverview({forceRefresh: true})]).then(() => flash('Calendario Serie A aggiornato dalla fonte ufficiale.')));
  });
}
if (officialStandingsRefreshBtn) {
  officialStandingsRefreshBtn.addEventListener('click', () => {
    runAction(loadSerieAOverview({forceRefresh: true}).then(() => flash('Classifica Serie A aggiornata dalla fonte ufficiale.')));
  });
}
if (matchesGrid) {
  matchesGrid.addEventListener('click', event => {
    const btn = targetElement(event)?.closest('[data-open-match-detail]');
    if (btn) runAction(openMatchDetailModal(btn.dataset.openMatchDetail));
  });
}
if (matchDetailClose) {
  matchDetailClose.addEventListener('click', closeMatchDetailModal);
}
if (matchDetailModal) {
  matchDetailModal.addEventListener('click', event => {
    if (event.target === matchDetailModal) closeMatchDetailModal();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !matchDetailModal.hidden) closeMatchDetailModal();
  });
}
window.addEventListener('futsal-matches-preset', event => {
  const preset = event?.detail?.preset;
  if (!preset) return;
  if (preset === 'final') {
    state.matchesStatusFilter = 'final';
    if (matchesStatusFilter) matchesStatusFilter.value = 'final';
  } else {
    state.matchesStatusFilter = 'all';
    if (matchesStatusFilter) matchesStatusFilter.value = 'all';
  }
  renderMatchesSection();
});
if (gameMatchForm) {
  gameMatchForm.addEventListener('submit', event => runAction(saveMatch(event)));
}
if (matchRoundInput) {
  matchRoundInput.addEventListener('change', () => populateOfficialPrefillOptions(matchRoundInput.value));
}
if (matchOfficialPrefillSelect) {
  matchOfficialPrefillSelect.addEventListener('change', () => {
    const rNum = Number(matchRoundInput?.value || state.selectedMatchesRound || 1);
    const official = getOfficialRoundMatches(rNum);
    const picked = official.find(m => m.matchId === matchOfficialPrefillSelect.value);
    if (!picked) return;
    if (matchHomeTeam && picked.homeTeamId) matchHomeTeam.value = picked.homeTeamId;
    if (matchAwayTeam && picked.awayTeamId) matchAwayTeam.value = picked.awayTeamId;
    if (matchSourceUrl && picked.sourceUrl) matchSourceUrl.value = picked.sourceUrl;
    if (matchStatusInput && ['scheduled', 'live', 'final'].includes(picked.status)) {
      matchStatusInput.value = picked.status;
    }
    if (matchHomeScore) matchHomeScore.value = picked.homeScore != null ? String(picked.homeScore) : '';
    if (matchAwayScore) matchAwayScore.value = picked.awayScore != null ? String(picked.awayScore) : '';
    if (matchKickoff && picked.kickoffIso) {
      matchKickoff.value = toRomeDateTimeInputValue(picked.kickoffIso);
    }
  });
}
if (matchEditSelect) {
  matchEditSelect.addEventListener('change', () => {
    const selected = state.matches.find(m => m.id === matchEditSelect.value);
    if (!selected) return;
    if (matchRoundInput) matchRoundInput.value = selected.roundId || '';
    if (matchHomeTeam) matchHomeTeam.value = selected.homeTeamId || '';
    if (matchAwayTeam) matchAwayTeam.value = selected.awayTeamId || '';
    if (matchStatusInput) matchStatusInput.value = selected.status || 'scheduled';
    if (matchHomeScore) matchHomeScore.value = selected.homeScore != null ? String(selected.homeScore) : '';
    if (matchAwayScore) matchAwayScore.value = selected.awayScore != null ? String(selected.awayScore) : '';
    if (matchSourceUrl) matchSourceUrl.value = selected.sourceUrl || '';
    if (matchKickoff && selected.kickoffAt) {
      matchKickoff.value = toRomeDateTimeInputValue(selected.kickoffAt);
    }
  });
}
if (renameLeagueForm) {
  renameLeagueForm.addEventListener('submit', event => runAction(renameLeague(event)));
}
if (rotateLeagueInviteBtn) {
  rotateLeagueInviteBtn.addEventListener('click', () => {
    state.confirmRotateInvite = true;
    renderLeagueManage();
  });
}
if (rotateInviteConfirmNo) {
  rotateInviteConfirmNo.addEventListener('click', () => {
    state.confirmRotateInvite = false;
    renderLeagueManage();
  });
}
if (rotateInviteConfirmYes) {
  rotateInviteConfirmYes.addEventListener('click', () => {
    state.loading = true;
    runAction(rotateLeagueInvite().finally(() => { state.loading = false; renderLeagueManage(); }));
  });
}
if (archiveLeagueBtn) {
  archiveLeagueBtn.addEventListener('click', () => {
    state.confirmArchiveLeague = true;
    state.confirmRestoreLeague = false;
    renderLeagueManage();
  });
}
if (archiveLeagueConfirmNo) {
  archiveLeagueConfirmNo.addEventListener('click', () => {
    state.confirmArchiveLeague = false;
    renderLeagueManage();
  });
}
if (archiveLeagueConfirmYes) {
  archiveLeagueConfirmYes.addEventListener('click', () => {
    renderLeagueManage();
    runAction(confirmArchiveAction(true).finally(() => renderLeagueManage()));
  });
}
if (restoreLeagueBtn) {
  restoreLeagueBtn.addEventListener('click', () => {
    state.confirmRestoreLeague = true;
    state.confirmArchiveLeague = false;
    renderLeagueManage();
  });
}
if (restoreLeagueConfirmNo) {
  restoreLeagueConfirmNo.addEventListener('click', () => {
    state.confirmRestoreLeague = false;
    renderLeagueManage();
  });
}
if (restoreLeagueConfirmYes) {
  restoreLeagueConfirmYes.addEventListener('click', () => {
    renderLeagueManage();
    runAction(confirmArchiveAction(false).finally(() => renderLeagueManage()));
  });
}
if (leagueMembersList) {
  leagueMembersList.addEventListener('click', event => {
    const target = targetElement(event);
    if (!target) return;
    const roleBtn = target.closest('[data-set-member-role]');
    if (roleBtn) {
      state.loading = true;
      runAction(setLeagueMemberRole(roleBtn.dataset.setMemberRole, roleBtn.dataset.nextRole).finally(() => { state.loading = false; renderLeagueManage(); }));
      return;
    }
    const askRemove = target.closest('[data-ask-remove-member]');
    if (askRemove) {
      state.confirmRemoveMemberUid = askRemove.dataset.askRemoveMember;
      renderLeagueManage();
      return;
    }
    const cancelRemove = target.closest('[data-cancel-remove-member]');
    if (cancelRemove) {
      state.confirmRemoveMemberUid = null;
      renderLeagueManage();
      return;
    }
    const confirmRemove = target.closest('[data-confirm-remove-member]');
    if (confirmRemove) {
      state.loading = true;
      runAction(removeLeagueMember(confirmRemove.dataset.confirmRemoveMember).finally(() => { state.loading = false; renderLeagueManage(); }));
    }
  });
}

if (leagueCalPhaseFilter) {
  leagueCalPhaseFilter.addEventListener('change', () => renderLeagueH2HCalendar(state.selectedLeagueSchedule));
}
if (leagueCalRoundFilter) {
  leagueCalRoundFilter.addEventListener('change', () => renderLeagueH2HCalendar(state.selectedLeagueSchedule));
}

lineupForm.addEventListener('submit', event => runAction(saveWeekLineup(event)));
if (lineupRetryBtn) {
  lineupRetryBtn.addEventListener('click', () => runAction(saveWeekLineup()));
}
if (lineupResetBtn) {
  lineupResetBtn.addEventListener('click', () => {
    if (!canEditPitchLineup()) return;
    state.weekStarters = (state.lineup?.starterIds || []).filter(id => state.roster.includes(id));
    state.weekCaptain = state.lineup?.captainId && state.weekStarters.includes(state.lineup.captainId)
      ? state.lineup.captainId
      : null;
    state.selectedBenchId = null;
    if (lineupFeedback) {
      lineupFeedback.dataset.error = 'false';
      lineupFeedback.textContent = 'Formazione ripristinata all’ultimo salvataggio.';
    }
    if (lineupRetryBtn) lineupRetryBtn.hidden = true;
    renderPitchLineup();
    updateRoundForms();
  });
}
if (lineupClearBtn) {
  lineupClearBtn.addEventListener('click', () => {
    if (!canEditPitchLineup()) return;
    state.weekStarters = [];
    state.weekCaptain = null;
    state.slotMovOrder = [null, null, null, null];
    state.selectedBenchId = null;
    if (lineupFeedback) {
      lineupFeedback.dataset.error = 'false';
      lineupFeedback.textContent = 'Selezione svuotata in bozza. Non ancora salvata.';
    }
    if (lineupRetryBtn) lineupRetryBtn.hidden = true;
    renderPitchLineup();
    updateRoundForms();
  });
}
if (teamLogoFileInput) {
  teamLogoFileInput.addEventListener('change', () => {
    const file = teamLogoFileInput.files?.[0];
    if (!file || !state.teamsState) return;
    const check = validateLogoFile(file);
    if (!check.ok) {
      setLogoFeedback(check.message, true);
      teamLogoFileInput.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        state.teamsState = setTeamLogoInState(state.teamsState, state.teamsState.activeTeamId, String(reader.result || ''), {storage: safeLocalStorage()});
        renderMyTeamsBar();
        renderParticipantDashboard();
        setLogoFeedback('Logo aggiornato in anteprima locale (per sync cross-device serve storage cloud).', false);
      } catch (err) {
        setLogoFeedback(err?.message || 'Impossibile salvare il logo.', true);
      } finally {
        teamLogoFileInput.value = '';
      }
    };
    reader.onerror = () => {
      setLogoFeedback('Errore nella lettura del file immagine.', true);
      teamLogoFileInput.value = '';
    };
    reader.readAsDataURL(file);
  });
}
if (removeTeamLogoBtn) {
  removeTeamLogoBtn.addEventListener('click', () => {
    if (!state.teamsState) return;
    state.teamsState = setTeamLogoInState(state.teamsState, state.teamsState.activeTeamId, '', {storage: safeLocalStorage()});
    renderMyTeamsBar();
    renderParticipantDashboard();
    setLogoFeedback('Logo rimosso.', false);
  });
}
// Gli scambi tra utenti sono disattivati: lo storico resta consultabile in sola lettura.
if (myTeamsList) {
  myTeamsList.addEventListener('click', event => {
    const btn = targetElement(event)?.closest('[data-select-team]');
    if (!btn || state.loading) return;
    switchToTeam(btn.dataset.selectTeam);
  });
}
if (newLocalTeamBtn) {
  newLocalTeamBtn.addEventListener('click', () => openTeamNameForm('create'));
}
if (renameActiveTeamBtn) {
  renameActiveTeamBtn.addEventListener('click', () => openTeamNameForm('rename'));
}
if (deleteLocalTeamBtn) {
  deleteLocalTeamBtn.addEventListener('click', () => {
    const local = activeLocalTeam();
    if (!local || !state.teamsState) return;
    const deletedName = local.name;
    state.teamsState = deleteLocalTeam(state.teamsState, local.id, {storage: safeLocalStorage()});
    restoreOfficialTeamState();
    closeTeamNameForm();
    renderRoster();
    updateRoundForms();
    renderParticipantDashboard();
    flash(`Bozza locale "${deletedName}" eliminata. La squadra dell’account non è stata toccata.`);
  });
}
if (teamNameInlineCancel) {
  teamNameInlineCancel.addEventListener('click', closeTeamNameForm);
}
if (teamNameInlineForm) {
  teamNameInlineForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!state.teamsState) return;
    const raw = teamNameInlineInput?.value || '';
    try {
      if (state.teamFormMode === 'rename') {
        state.teamsState = renameTeamInState(state.teamsState, state.teamsState.activeTeamId, raw, {storage: safeLocalStorage()});
        closeTeamNameForm();
        renderMyTeamsBar();
        updatePitchStatusStrip();
        renderParticipantDashboard();
        flash(`Squadra rinominata in "${activeTeamName()}".`);
      } else {
        if (isLocalTeamActive()) {
          persistCurrentLocalDraft();
        } else {
          snapshotOfficialTeamState();
        }
        const created = addLocalTeam(state.teamsState, raw, {storage: safeLocalStorage()});
        state.teamsState = created.state;
        applyLocalTeamToState(created.team);
        closeTeamNameForm();
        renderRoster();
        updateRoundForms();
        renderParticipantDashboard();
        flash(`Nuova squadra locale "${created.team.name}" creata. Non tocca la squadra dell’account.`);
      }
    } catch (err) {
      flash(err?.message || 'Nome squadra non valido.', true);
    }
  });
}

if (prefillOfficialRoundBtn) {
  prefillOfficialRoundBtn.addEventListener('click', () => runAction(prefillOfficialRound()));
}
if (syncActiveRoundKickoffBtn) {
  syncActiveRoundKickoffBtn.addEventListener('click', () => runAction(requestSyncActiveRoundKickoff()));
}
if (syncKickoffConfirmNo) {
  syncKickoffConfirmNo.addEventListener('click', () => {
    state.confirmSyncKickoff = false;
    state.pendingSyncKickoffData = null;
    renderAdminOfficialRoundCard();
  });
}
if (syncKickoffConfirmYes) {
  syncKickoffConfirmYes.addEventListener('click', () => {
    state.loading = true;
    runAction(confirmSyncActiveRoundKickoff().finally(() => { state.loading = false; renderAdminOfficialRoundCard(); }));
  });
}
$('gameRoundAdminForm').addEventListener('submit', event => runAction(openRound(event)));
eventForm.addEventListener('submit', event => runAction(addOfficialEvent(event)));
if (leagueTabsBar) {
  leagueTabsBar.addEventListener('click', event => {
    const btn = targetElement(event)?.closest('[data-league-tab]');
    if (btn) setActiveLeagueTab(btn.dataset.leagueTab);
  });
  leagueTabsBar.addEventListener('keydown', event => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const tabs = [...leagueTabsBar.querySelectorAll('[data-league-tab]')];
    const currentIdx = tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
    if (currentIdx === -1) return;
    event.preventDefault();
    const nextIdx = event.key === 'ArrowRight'
      ? (currentIdx + 1) % tabs.length
      : (currentIdx - 1 + tabs.length) % tabs.length;
    tabs[nextIdx].focus();
    setActiveLeagueTab(tabs[nextIdx].dataset.leagueTab);
  });
}
if (leagueCompOpenStandingsBtn) {
  leagueCompOpenStandingsBtn.addEventListener('click', () => {
    setActiveLeagueTab('classifica');
    leagueTabsBar?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
  });
}
if (previewScoresBtn) {
  previewScoresBtn.addEventListener('click', () => runAction(previewRoundScores()));
}
window.addEventListener('futsal-view-change', event => {
  const view = event?.detail?.view;
  if (view) state.activeAppView = view;
  renderJourneyBreadcrumb();
});
window.addEventListener('futsal-focus-intent', event => {
  const intent = event?.detail?.intent;
  if (intent === 'create-team') {
    if (state.teamsState && state.rosterComplete && !isLocalTeamActive()) {
      openTeamNameForm('create');
    } else if (rosterList) {
      rosterList.scrollIntoView({behavior: 'smooth', block: 'center'});
    }
  } else if (intent === 'create-league' && createLeagueNameInput) {
    const details = $('leagueCreateJoinDetails');
    if (details) details.open = true;
    createLeagueNameInput.scrollIntoView({behavior: 'smooth', block: 'center'});
    createLeagueNameInput.focus();
  } else if (intent === 'join-league' && joinLeagueCodeInput) {
    const details = $('leagueCreateJoinDetails');
    if (details) details.open = true;
    joinLeagueCodeInput.scrollIntoView({behavior: 'smooth', block: 'center'});
    joinLeagueCodeInput.focus();
  }
});
$('finalizeMatchday').addEventListener('click', () => runAction(closeRound()));
$('calculateScores').addEventListener('click', () => runAction(calculateAllScores()));
lineupCorrectionForm.addEventListener('submit', event => runAction(recordLineupCorrection(event)));
scoreAdjustmentForm.addEventListener('submit', event => runAction(recordScoreAdjustment(event)));
$('lineupCorrectionLeague').addEventListener('change', () => runAction(loadCorrectionMembers()));
$('lineupCorrectionUid').addEventListener('change', () => runAction(loadCorrectionSnapshotOptions()));
$('lineupCorrectionRound').addEventListener('change', () => runAction(loadCorrectionSnapshotOptions()));
$('lineupCorrectionStarters').addEventListener('change', updateCorrectionCaptainOptions);
$('scoreAdjustmentLeague').addEventListener('change', () => runAction(loadAdjustmentMembers()));
verifyEmailButton.addEventListener('click', sendVerification);
$('gameLoginLink').addEventListener('click', () => $('loginForm').scrollIntoView({behavior: 'smooth', block: 'center'}));
initInviteFromUrl();

moreButton.hidden = true;
userPanel.hidden = true;
adminPanel.hidden = true;

window.addEventListener('futsal-auth-state', event => {
  const detail = event.detail || {};
  const changed = state.uid !== detail.uid;
  state.uid = detail.uid || null;
  state.db = detail.db || null;
  state.email = detail.email || '';
  state.displayName = detail.displayName || '';
  state.emailVerified = detail.emailVerified === true;
  state.isAdmin = state.email.toLowerCase() === ADMIN_EMAIL && state.emailVerified;
  document.body.dataset.isAdmin = state.isAdmin ? 'true' : 'false';
  userPanel.hidden = !state.uid;
  gameLoginLink.hidden = Boolean(state.uid);
  verifyEmailButton.hidden = state.email.toLowerCase() !== ADMIN_EMAIL || state.emailVerified;
  adminPanel.hidden = !state.isAdmin;
  if (!state.uid) {
    state.teamsState = null;
    state.officialTeamSnapshot = null;
    closeTeamNameForm();
    state.roster = [];
    state.rosterComplete = false;
    state.draftRoster = [];
    state.confirmClearDraft = false;
    state.leaguesLoadSeq += 1;
    state.leaguesLoading = false;
    state.leaguesLoaded = false;
    state.leagues = [];
    state.selectedLeague = null;
    state.selectedLeagueLogs = [];
    state.selectedLeagueLineups = [];
    state.selectedLeagueScores = [];
    state.selectedLeagueAdjustments = [];
    state.selectedLeagueSchedule = null;
    state.confirmRotateInvite = false;
    state.confirmRemoveMemberUid = null;
    state.confirmArchiveLeague = false;
    state.confirmRestoreLeague = false;
    state.confirmSyncKickoff = false;
    state.pendingSyncKickoffData = null;
    state.activeRound = null;
    state.weekStarters = [];
    state.weekCaptain = null;
    state.selectedBenchId = null;
    state.roundsList = [];
    state.selectedMatchesRound = String(state.serieAOverview?.currentRound || serieASnapshot?.currentRound || 13);
    state.matches = [];
    state.matchEvents = [];
    state.matchCorrections = new Map();
    state.serieAAllAdminMatches = new Map();
    state.pendingInviteInfo = null;
    leagueDetail.hidden = true;
    if (leagueArchivedBanner) leagueArchivedBanner.hidden = true;
    if (leagueManage) {
      leagueManage.hidden = true;
      leagueManage.open = false;
    }
    updateFormationLeagueBanner();
    renderH2HViews();
    populateMatchesRoundSelect();
    renderMatchesSection();
    renderOfficialStandings();
    renderInvitePreviewBanner();
    state.selectedLeagueLineupSaved = null;
    renderParticipantDashboard();
    setStatus('Accedi per creare la rosa ufficiale Fanta Futsal e partecipare alle leghe private.');
    return;
  }
  setStatus('Caricamento della rosa ufficiale e delle leghe…');
  if (changed) {
    state.leaguesLoadSeq += 1;
    state.leaguesLoading = true;
    state.leaguesLoaded = false;
    state.catalogLoaded = false;
    state.selectedLeague = null;
    state.selectedLeagueLogs = [];
    state.selectedLeagueLineups = [];
    state.selectedLeagueScores = [];
    state.selectedLeagueAdjustments = [];
    state.selectedLeagueSchedule = null;
    state.confirmRotateInvite = false;
    state.confirmRemoveMemberUid = null;
    state.confirmArchiveLeague = false;
    state.confirmRestoreLeague = false;
    state.confirmSyncKickoff = false;
    state.pendingSyncKickoffData = null;
    state.draftRoster = [];
    state.roster = [];
    state.rosterComplete = false;
    state.officialTeamSnapshot = null;
    state.teamsState = createTeamsState({
      uid: state.uid,
      displayName: state.displayName || state.email.split('@')[0] || '',
      storage: safeLocalStorage()
    });
  }
  runAction(refresh());
});

// Caricamento iniziale pubblico (Calendario 26 giornate e Classifica reale Serie A consultabili anche prima del login)
populateMatchesRoundSelect();
renderMatchesSection();
renderOfficialStandings();
renderParticipantDashboard();
void loadSerieAOverview();
void loadSerieARound(Number(state.selectedMatchesRound || 13));

