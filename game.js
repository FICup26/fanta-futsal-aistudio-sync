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
  Timestamp, addDoc, collection, doc, getDoc, getDocs, onSnapshot, query, runTransaction,
  serverTimestamp, setDoc, where, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  RULES, buildOfficialRoundsMetadata, computeStandings, generateCustomBergerSchedule,
  generateLeagueH2HSchedule, isGoalkeeper,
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
// Ruolo Super Admin determinato esclusivamente lato server via /api/me/access (custom claim o SUPER_ADMIN_UIDS).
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
  uid: null, email: '', displayName: '', db: null, isAdmin: false, isSuperAdmin: false, serverAdminLeagueIds: new Set(), serverAccessLoaded: false,
  players: [], playersById: new Map(), teams: [],
  roster: [], rosterComplete: false, draftRoster: [], confirmClearDraft: false,
  pendingReleaseId: null, pendingBuyId: null,
  pendingReleaseConfirmId: null, pendingReleaseFromRoster: false, releasingPlayer: false,
  lineup: {starterIds: [], captainId: null},
  weekStarters: [], weekCaptain: null, slotMovOrder: [null, null, null, null], lineupMode: 'pitch', selectedBenchId: null,
  pendingInviteCode: '', pendingInviteInfo: null,
  leagues: [], leaguesLoadSeq: 0, leaguesLoading: false, leaguesLoaded: false, creatingLeague: false, joiningLeague: false, archivingLeague: false,
  selectedLeague: null, selectedLeagueLogs: [], selectedLeagueLineups: [],
  selectedLeagueScores: [], selectedLeagueAdjustments: [], selectedLeagueSchedule: null,
  selectedLeagueLineupSaved: null, activeLeagueTab: 'classifica',
  leagueMembersUnsub: null, leagueMembersListenerId: null,
  customCalSelectedUids: new Set(), customCalSearchTerm: '', customCalStartRound: 1,
  confirmRotateInvite: false, confirmRemoveMemberUid: null,
  confirmArchiveLeague: false, confirmRestoreLeague: false,
  confirmSyncKickoff: false, pendingSyncKickoffData: null,
  roundsList: [], selectedMatchesRound: String(serieASnapshot?.currentRound || 13), matches: [], matchEvents: [], matchCorrections: new Map(),
  serieAOverview: null, serieARounds: new Map(), serieADetails: new Map(), serieAAllAdminMatches: new Map(),
  matchesPhaseFilter: 'all', matchesStatusFilter: 'all', activeDetailMatchId: null, serieALoading: false,
  activeRound: null, rawFirestoreCurrentRound: null, transferCount: 0, trades: [],
  adminCorrectionRoster: [], adminMembersByLeague: new Map(),
  teamsState: null, officialTeamSnapshot: null, teamFormMode: '', activeAppView: 'home',
  classificaMode: 'generale', classificaRoundId: '',
  leagueCalSelectedRoundByLeague: new Map(),
  automationStatus: null, adminOverview: null, adminCcBusy: false, activeRoundUnsub: null,
  loading: false, catalogLoaded: false
};

const gameStatus = $('gameAccountStatus');
const gameLoginLink = $('gameLoginLink');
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
const openLeagueAdminBtn = $('openLeagueAdminBtn');
const leagueManageTitle = $('leagueManageTitle');
const leagueManageSubtitle = $('leagueManageSubtitle');
const leagueMyRoleBadge = $('gameLeagueMyRoleBadge');
const leagueOwnerControls = $('gameLeagueOwnerControls');
const leagueOwnerOnlyControls = $('leagueOwnerOnlyControls');
const leagueOwnerControlsTitle = $('leagueOwnerControlsTitle');
const leagueCalcRoundId = $('leagueCalcRoundId');
const leagueCalculateScoresBtn = $('leagueCalculateScoresBtn');
const leagueScoreCalcFeedback = $('leagueScoreCalcFeedback');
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
const leagueCalPrevRoundBtn = $('leagueCalendarPrevRoundBtn');
const leagueCalNextRoundBtn = $('leagueCalendarNextRoundBtn');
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
const marketAvailableCredits = $('marketAvailableCredits');
const marketBudgetFill = $('marketBudgetFill');
const marketRoleRatioText = $('marketRoleRatioText');
const marketSlotTicks = $('marketSlotTicks');
const marketTransferBadge = $('marketTransferBadge');
const marketRoundInfo = $('marketRoundInfo');
const marketSquadSection = $('marketSquadSection');
const marketSquadRoleMeta = $('marketSquadRoleMeta');
const marketSquadList = $('marketSquadList');
const marketReleaseBanner = $('marketReleaseBanner');
const marketReleaseTitle = $('marketReleaseTitle');
const marketReleaseSub = $('marketReleaseSub');
const marketFilterRoleBtn = $('marketFilterRoleBtn');
const marketCancelPendingBtn = $('marketCancelPendingBtn');
const marketCatalogCount = $('marketCatalogCount');
const marketRoleTabs = $('marketRoleTabs');
const marketReleaseModal = $('marketReleaseModal');
const marketReleaseModalTitle = $('marketReleaseModalTitle');
const marketReleaseModalAvatar = $('marketReleaseModalAvatar');
const marketReleaseModalName = $('marketReleaseModalName');
const marketReleaseModalMeta = $('marketReleaseModalMeta');
const marketReleaseModalRecovered = $('marketReleaseModalRecovered');
const marketReleaseModalAfterLabel = $('marketReleaseModalAfterLabel');
const marketReleaseModalAfter = $('marketReleaseModalAfter');
const marketReleaseModalNote = $('marketReleaseModalNote');
const marketReleaseModalError = $('marketReleaseModalError');
const marketReleaseConfirmBtn = $('marketReleaseConfirmBtn');
const marketReleaseCancelBtn = $('marketReleaseCancelBtn');
const marketReleaseCloseBtn = $('marketReleaseCloseBtn');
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
const dashOpponentMatchPill = $('dashOpponentMatchPill');
const dashOpponentStats = $('dashOpponentStats');
const dashOpponentRank = $('dashOpponentRank');
const dashOpponentPts = $('dashOpponentPts');
const dashOpponentDelta = $('dashOpponentDelta');
const dashLastMatch = $('dashLastMatch');
const dashLastMatchSub = $('dashLastMatchSub');
const refreshLeagueParticipantsBtn = $('refreshLeagueParticipantsBtn');
const leagueTabCreateCalBtn = $('leagueTabCreateCalBtn');
const leagueCalendarModeBadge = $('leagueCalendarModeBadge');
const leagueCalendarOwnerActions = $('leagueCalendarOwnerActions');
const openCustomCalendarBtn = $('openCustomCalendarBtn');
const resetCustomCalendarBtn = $('resetCustomCalendarBtn');
const customCalendarModal = $('customCalendarModal');
const customCalCloseBtn = $('customCalCloseBtn');
const customCalCancelBtn = $('customCalCancelBtn');
const customCalSelectionCount = $('customCalSelectionCount');
const customCalSelectAllBtn = $('customCalSelectAllBtn');
const customCalClearBtn = $('customCalClearBtn');
const customCalSearchInput = $('customCalSearchInput');
const customCalMemberList = $('customCalMemberList');
const customCalSelectedBadges = $('customCalSelectedBadges');
const customCalStartRoundSelect = $('customCalStartRoundSelect');
const customCalSummaryBox = $('customCalSummaryBox');
const customCalOverwriteWarning = $('customCalOverwriteWarning');
const customCalOverwriteText = $('customCalOverwriteText');
const customCalConfirmCheck = $('customCalConfirmCheck');
const customCalError = $('customCalError');
const customCalConfirmBtn = $('customCalConfirmBtn');
const lineupTeamLogo = $('lineupTeamLogo');
const lineupTeamName = $('lineupTeamName');
const lineupLeagueMeta = $('lineupLeagueMeta');
const lineupRoundLabel = $('lineupRoundLabel');
const lineupCountdownPill = $('lineupCountdownPill');
const lineupOpponentLabel = $('lineupOpponentLabel');
const lineupResetBtn = $('lineupResetBtn');
const lineupClearBtn = $('lineupClearBtn');
const lineupRetryBtn = $('lineupRetryBtn');
const dashMyRank = $('dashMyRank');
const dashMyPoints = $('dashMyPoints');
const dashMyTrend = $('dashMyTrend');
const dashLastMatchOutcome = $('dashLastMatchOutcome');
const classificaLeagueSelect = $('classificaLeagueSelect');
const classificaModeTabs = $('classificaModeTabs');
const classificaRoundWrap = $('classificaRoundWrap');
const classificaRoundSelect = $('classificaRoundSelect');
const classificaListBox = $('classificaListBox');
const classificaH2HBox = $('classificaH2HBox');
const classificaSerieABox = $('classificaSerieABox');
const classificaStatusNote = $('classificaStatusNote');
let dashCountdownTimer = null;
let renderLimit = 30;

function safeLocalStorage() {
  try {
    return window.localStorage || null;
  } catch {
    return null;
  }
}
const safeStorage = safeLocalStorage;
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
let trendSvgSeq = 0;
function createTrend3DSvg(direction) {
  // Stile 3D lucido: cerchio bianco con anello colorato e freccia centrale (riferimento shared_image_c654eeea.jpg)
  const ns = 'http://www.w3.org/2000/svg';
  const uid = `tr_${++trendSvgSeq}`;
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `trend-arrow-3d is-${direction}`);

  const defs = document.createElementNS(ns, 'defs');
  const ringGrad = document.createElementNS(ns, 'linearGradient');
  ringGrad.setAttribute('id', `${uid}_ring`);
  ringGrad.setAttribute('x1', '0%');
  ringGrad.setAttribute('y1', '0%');
  ringGrad.setAttribute('x2', '100%');
  ringGrad.setAttribute('y2', '100%');

  const arrowGrad = document.createElementNS(ns, 'linearGradient');
  arrowGrad.setAttribute('id', `${uid}_arr`);
  arrowGrad.setAttribute('x1', '0%');
  arrowGrad.setAttribute('y1', '0%');
  arrowGrad.setAttribute('x2', '100%');
  arrowGrad.setAttribute('y2', '100%');

  const faceGrad = document.createElementNS(ns, 'linearGradient');
  faceGrad.setAttribute('id', `${uid}_face`);
  faceGrad.setAttribute('x1', '0%');
  faceGrad.setAttribute('y1', '0%');
  faceGrad.setAttribute('x2', '0%');
  faceGrad.setAttribute('y2', '100%');
  const faceStop1 = document.createElementNS(ns, 'stop');
  faceStop1.setAttribute('offset', '0%');
  faceStop1.setAttribute('stop-color', '#ffffff');
  const faceStop2 = document.createElementNS(ns, 'stop');
  faceStop2.setAttribute('offset', '100%');
  faceStop2.setAttribute('stop-color', '#f1f5f9');
  faceGrad.append(faceStop1, faceStop2);

  const stops = direction === 'up'
    ? [['0%', '#7ee04a'], ['55%', '#4ec12b'], ['100%', '#2d8e1a']]
    : direction === 'down'
    ? [['0%', '#ff5a4e'], ['55%', '#e8231f'], ['100%', '#b31217']]
    : [['0%', '#cbd5e1'], ['100%', '#64748b']];

  for (const [offset, color] of stops) {
    const s1 = document.createElementNS(ns, 'stop');
    s1.setAttribute('offset', offset);
    s1.setAttribute('stop-color', color);
    ringGrad.append(s1);
    const s2 = document.createElementNS(ns, 'stop');
    s2.setAttribute('offset', offset);
    s2.setAttribute('stop-color', color);
    arrowGrad.append(s2);
  }
  defs.append(ringGrad, arrowGrad, faceGrad);
  svg.append(defs);

  // Soft elliptical drop shadow beneath button
  const shadow = document.createElementNS(ns, 'ellipse');
  shadow.setAttribute('cx', '16');
  shadow.setAttribute('cy', '29.2');
  shadow.setAttribute('rx', '9.5');
  shadow.setAttribute('ry', '1.8');
  shadow.setAttribute('fill', 'rgba(11,21,40,0.18)');
  svg.append(shadow);

  // Outer glossy colored ring
  const outer = document.createElementNS(ns, 'circle');
  outer.setAttribute('cx', '16');
  outer.setAttribute('cy', '14.5');
  outer.setAttribute('r', '12.5');
  outer.setAttribute('fill', `url(#${uid}_ring)`);
  svg.append(outer);

  // Glossy white inner face
  const inner = document.createElementNS(ns, 'circle');
  inner.setAttribute('cx', '16');
  inner.setAttribute('cy', '14.5');
  inner.setAttribute('r', '9.2');
  inner.setAttribute('fill', `url(#${uid}_face)`);
  svg.append(inner);

  // Directional glyph
  if (direction === 'up') {
    const arrow = document.createElementNS(ns, 'path');
    arrow.setAttribute('d', 'M16 7.8 L22.2 14.5 H18.7 V21 H13.3 V14.5 H9.8 Z');
    arrow.setAttribute('fill', `url(#${uid}_arr)`);
    arrow.setAttribute('stroke', `url(#${uid}_arr)`);
    arrow.setAttribute('stroke-width', '0.6');
    arrow.setAttribute('stroke-linejoin', 'round');
    svg.append(arrow);
  } else if (direction === 'down') {
    const arrow = document.createElementNS(ns, 'path');
    arrow.setAttribute('d', 'M16 21.2 L9.8 14.5 H13.3 V8 H18.7 V14.5 H22.2 Z');
    arrow.setAttribute('fill', `url(#${uid}_arr)`);
    arrow.setAttribute('stroke', `url(#${uid}_arr)`);
    arrow.setAttribute('stroke-width', '0.6');
    arrow.setAttribute('stroke-linejoin', 'round');
    svg.append(arrow);
  } else {
    const bar = document.createElementNS(ns, 'rect');
    bar.setAttribute('x', '10.8');
    bar.setAttribute('y', '12.7');
    bar.setAttribute('width', '10.4');
    bar.setAttribute('height', '3.6');
    bar.setAttribute('rx', '1.8');
    bar.setAttribute('fill', `url(#${uid}_arr)`);
    svg.append(bar);
  }
  return svg;
}
function createTrendPill(delta) {
  if (delta == null || !Number.isFinite(Number(delta))) {
    return el('span', 'trend-pill is-empty', '—');
  }
  const n = Number(delta);
  const dir = n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
  const label = n > 0 ? `+${n}` : n < 0 ? String(n) : '=';
  const pill = el('span', `trend-pill is-${dir}`);
  pill.append(createTrend3DSvg(dir), el('span', '', label));
  return pill;
}
function triggerSwapAnim(node) {
  if (!node) return;
  node.classList.remove('round-swap-anim');
  void node.offsetWidth;
  node.classList.add('round-swap-anim');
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
  state.pendingReleaseId = null;
  state.pendingBuyId = null;
  if (typeof closeMarketReleaseModal === 'function') closeMarketReleaseModal(true);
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
  state.pendingReleaseId = null;
  state.pendingBuyId = null;
  if (typeof closeMarketReleaseModal === 'function') closeMarketReleaseModal(true);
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
  const logoUrl = loggedIn ? activeTeamLogoUrl() : '/ficup-logo.jpg';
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
  flash.timer = window.setTimeout(() => toast.classList.remove('show'), 4400);
}
function makeCheckPill(label, value, ok, warn = false) {
  const item = el('div', `game-check-pill${ok ? ' is-ok' : warn ? ' is-warn' : ''}`);
  item.append(el('small', '', label), el('strong', '', value));
  return item;
}
function makeMarketIconSvg(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.append(node);
  };
  if (kind === 'coin') {
    add('circle', {cx: '12', cy: '12', r: '9'});
    add('path', {d: 'M14.5 9.5a3 3 0 1 0 0 5'});
  } else if (kind === 'ball') {
    add('circle', {cx: '12', cy: '12', r: '9'});
    add('polygon', {points: '12 7.5 15.6 10.2 14.2 14.5 9.8 14.5 8.4 10.2'});
  } else if (kind === 'release') {
    add('path', {d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4'});
    add('polyline', {points: '16 17 21 12 16 7'});
    add('line', {x1: '21', y1: '12', x2: '9', y2: '12'});
  } else if (kind === 'undo') {
    add('polyline', {points: '9 14 4 9 9 4'});
    add('path', {d: 'M20 20v-7a4 4 0 0 0-4-4H4'});
  } else {
    add('circle', {cx: '12', cy: '12', r: '9'});
    add('line', {x1: '12', y1: '8', x2: '12', y2: '16'});
    add('line', {x1: '8', y1: '12', x2: '16', y2: '12'});
  }
  return svg;
}
function activeReleasedPlayer() {
  if (!state.rosterComplete || !state.pendingReleaseId) return null;
  if (!state.roster.includes(state.pendingReleaseId)) return null;
  return state.playersById.get(state.pendingReleaseId) || null;
}
function canReleaseOfficialPlayer() {
  if (!state.rosterComplete) return true;
  if (isLocalTeamActive()) return state.transferCount < RULES.maxTransfers;
  return marketOpen() && state.transferCount < RULES.maxTransfers;
}
function describeRoster(ids = activeDraftIds()) {
  if (state.pendingReleaseId && (!state.rosterComplete || !state.roster.includes(state.pendingReleaseId))) {
    state.pendingReleaseId = null;
  }
  if (state.pendingBuyId && (!state.rosterComplete || state.roster.includes(state.pendingBuyId))) {
    state.pendingBuyId = null;
  }
  const validation = validateRoster(ids, state.playersById, playerPrice, {requireComplete: false});
  const completeValidation = validateRoster(ids, state.playersById, playerPrice, {requireComplete: true});
  const summary = rosterSummary(ids, state.playersById, playerPrice);
  const releasedPlayer = activeReleasedPlayer();
  const releasedCredit = releasedPlayer ? playerPrice(releasedPlayer) : 0;
  const effectiveSpent = Math.max(0, summary.spent - releasedCredit);
  const effectiveRemaining = RULES.budget - effectiveSpent;
  const progress = releasedPlayer ? `${ids.length - 1} / ${RULES.rosterSize}` : `${ids.length} / ${RULES.rosterSize}`;
  budgetLabel.textContent = `${summary.spent} / ${RULES.budget} cr`;
  if (marketBudgetLabel) marketBudgetLabel.textContent = `${effectiveSpent} / ${RULES.budget} cr spesi`;
  if (marketAvailableCredits) {
    marketAvailableCredits.textContent = `${effectiveRemaining} cr`;
  }
  if (marketBudgetFill) {
    const pct = Math.min(100, Math.max(0, Math.round((effectiveSpent / RULES.budget) * 100)));
    marketBudgetFill.style.width = `${pct}%`;
    marketBudgetFill.classList.toggle('is-over', effectiveRemaining < 0);
  }
  if (marketCreditsHint) {
    if (releasedPlayer) {
      marketCreditsHint.textContent = `Include +${releasedCredit} cr liberati da ${releasedPlayer.name} · max ${RULES.maxPerClub} per club`;
    } else {
      const residuiLabel = effectiveRemaining >= 0
        ? `Budget residuo: ${effectiveRemaining} cr`
        : `Oltre budget di ${Math.abs(effectiveRemaining)} cr`;
      marketCreditsHint.textContent = `${residuiLabel} · ${summary.goalkeepers}/${RULES.goalkeepers} POR · ${summary.fieldPlayers}/${RULES.fieldPlayers} MOV · max ${RULES.maxPerClub} per club`;
    }
  }
  const effectiveGk = summary.goalkeepers - (releasedPlayer && isGoalkeeper(releasedPlayer) ? 1 : 0);
  const effectiveMov = summary.fieldPlayers - (releasedPlayer && !isGoalkeeper(releasedPlayer) ? 1 : 0);
  if (marketRoleRatioText) {
    marketRoleRatioText.textContent = `${Math.max(0, effectiveGk)}/${RULES.goalkeepers} POR · ${Math.max(0, effectiveMov)}/${RULES.fieldPlayers} MOV`;
  }
  if (marketSlotTicks) {
    marketSlotTicks.replaceChildren();
    const relGk = releasedPlayer && isGoalkeeper(releasedPlayer);
    const relMov = releasedPlayer && !isGoalkeeper(releasedPlayer);
    for (let i = 0; i < RULES.goalkeepers; i += 1) {
      const isRelSlot = relGk && i === Math.max(0, effectiveGk);
      const isFilled = i < Math.max(0, effectiveGk);
      marketSlotTicks.append(el('span', `market-slot-tick is-gk${isFilled ? ' is-filled' : ''}${isRelSlot ? ' is-released' : ''}`));
    }
    marketSlotTicks.append(el('span', 'market-slot-sep'));
    for (let i = 0; i < RULES.fieldPlayers; i += 1) {
      const isRelSlot = relMov && i === Math.max(0, effectiveMov);
      const isFilled = i < Math.max(0, effectiveMov);
      marketSlotTicks.append(el('span', `market-slot-tick is-mov${isFilled ? ' is-filled' : ''}${isRelSlot ? ' is-released' : ''}`));
    }
  }
  if (marketTransferBadge && marketRoundInfo) {
    const remainingTransfers = Math.max(0, RULES.maxTransfers - Number(state.transferCount || 0));
    marketTransferBadge.classList.remove('is-open', 'is-closed');
    if (!state.rosterComplete) {
      marketTransferBadge.textContent = 'Bozza aperta';
      marketTransferBadge.classList.add('is-open');
      marketRoundInfo.textContent = 'Acquista 2 portieri e 8 di movimento entro 100 crediti.';
    } else if (isLocalTeamActive()) {
      marketTransferBadge.textContent = `${remainingTransfers}/${RULES.maxTransfers} cambi`;
      marketTransferBadge.classList.toggle('is-open', remainingTransfers > 0);
      marketTransferBadge.classList.toggle('is-closed', remainingTransfers === 0);
      marketRoundInfo.textContent = `Bozza locale (${activeTeamName()}) · nessuna scrittura server.`;
    } else if (marketOpen()) {
      marketTransferBadge.textContent = `${remainingTransfers}/${RULES.maxTransfers} cambi`;
      marketTransferBadge.classList.toggle('is-open', remainingTransfers > 0);
      marketTransferBadge.classList.toggle('is-closed', remainingTransfers === 0);
      marketRoundInfo.textContent = `Giornata ${currentRoundId()} aperta fino al calcio d’inizio.`;
    } else {
      marketTransferBadge.textContent = 'Mercato chiuso';
      marketTransferBadge.classList.add('is-closed');
      marketRoundInfo.textContent = 'Riapre automaticamente al termine della giornata.';
    }
  }
  const progressEl = $('gameRosterProgress');
  if (progressEl) progressEl.textContent = progress;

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
    const isOpenForRelease = !state.rosterComplete || canReleaseOfficialPlayer();
    const button = el('button', '', state.rosterComplete ? (isOpenForRelease ? 'Svincola' : 'Bloccato') : 'Svincola');
    button.type = 'button';
    button.dataset.removeRosterPlayer = player.id;
    button.disabled = state.loading || !isOpenForRelease;
    row.append(main, button);
    rosterList.append(row);
  }
  if (!players.length) {
    rosterList.append(el('p', 'catalog-empty', state.rosterComplete
      ? 'Rosa ufficiale non disponibile.'
      : 'La bozza è vuota. Vai nella sezione Mercato per acquistare 2 portieri e 8 giocatori di movimento. I preferiti del catalogo non vengono importati automaticamente.'));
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
  renderMarketSquad();
  renderMarketReleaseBanner();
  renderPlayerPicker();
  renderMyTeamsBar();
  updatePitchStatusStrip();
  renderJourneyBreadcrumb();
}
function renderMarketSquad() {
  if (!marketSquadList) return;
  const ids = activeDraftIds();
  const players = ids.map(id => state.playersById.get(id)).filter(Boolean);
  players.sort((a, b) => Number(isGoalkeeper(b)) - Number(isGoalkeeper(a)) || a.name.localeCompare(b.name, 'it'));
  const canRelease = canReleaseOfficialPlayer();
  const pendingBuyPlayer = state.pendingBuyId ? state.playersById.get(state.pendingBuyId) : null;

  if (marketSquadRoleMeta) {
    const gk = players.filter(isGoalkeeper).length;
    const mov = players.length - gk;
    marketSquadRoleMeta.textContent = `${players.length}/${RULES.rosterSize} in rosa · ${gk} POR · ${mov} MOV`;
  }

  marketSquadList.replaceChildren();
  if (!players.length) {
    marketSquadList.append(el('p', 'catalog-empty', 'La tua rosa è vuota: seleziona Acquista sui giocatori qui sotto per costruire la squadra (2 POR, 8 MOV).'));
    return;
  }

  for (const player of players) {
    const isReleased = state.rosterComplete && state.pendingReleaseId === player.id;
    const item = el('div', `market-squad-item${isReleased ? ' is-released' : ''}`);
    const info = el('div', 'market-squad-info');
    info.append(el('strong', '', player.name));
    const meta = el('div', 'market-squad-meta');
    meta.append(
      el('span', `market-role-tag${isGoalkeeper(player) ? ' is-gk' : ''}`, roleLabel(player)),
      el('span', '', '·'),
      el('span', '', `${player.teamName} · ${playerPrice(player)} cr`)
    );
    info.append(meta);

    let btn;
    if (isReleased) {
      btn = el('button', 'market-btn-undo', '');
      btn.type = 'button';
      btn.dataset.marketCancelRelease = player.id;
      btn.append(makeMarketIconSvg('undo'), el('span', '', 'Annulla'));
      btn.disabled = state.loading;
    } else if (state.rosterComplete && pendingBuyPlayer) {
      const candidateIds = state.roster.filter(id => id !== player.id).concat(pendingBuyPlayer.id);
      const valid = validateRoster(candidateIds, state.playersById, playerPrice, {requireComplete: true});
      btn = el('button', 'market-btn-release', '');
      btn.type = 'button';
      btn.dataset.marketRelease = player.id;
      btn.append(makeMarketIconSvg('release'), el('span', '', valid.ok ? 'Svincola' : 'Incompat.'));
      btn.disabled = state.loading || !canRelease || !valid.ok;
      if (!valid.ok) btn.title = valid.message;
    } else {
      btn = el('button', 'market-btn-release', '');
      btn.type = 'button';
      btn.dataset.marketRelease = player.id;
      btn.append(makeMarketIconSvg('release'), el('span', '', 'Svincola'));
      btn.disabled = state.loading || (state.rosterComplete && !canRelease);
      if (state.rosterComplete && !canRelease) {
        btn.title = state.transferCount >= RULES.maxTransfers
          ? 'Hai già usato i 3 cambi di giornata.'
          : 'Il mercato chiude dopo il calcio d’inizio della giornata.';
      }
    }

    item.append(createPlayerAvatarElement(player, 'list'), info, btn);
    marketSquadList.append(item);
  }
}
function renderMarketReleaseBanner() {
  if (!marketReleaseBanner) return;
  const released = activeReleasedPlayer();
  const pendingBuy = state.rosterComplete && !released && state.pendingBuyId ? state.playersById.get(state.pendingBuyId) : null;
  if (released) {
    const summary = rosterSummary(state.roster, state.playersById, playerPrice);
    const available = summary.remaining + playerPrice(released);
    const neededRole = roleLabel(released);
    marketReleaseBanner.hidden = false;
    if (marketReleaseTitle) {
      marketReleaseTitle.textContent = `${released.name} svincolato (+${playerPrice(released)} cr liberati)`;
    }
    if (marketReleaseSub) {
      marketReleaseSub.textContent = `Budget disponibile: ${available} cr · Scegli ora un ${roleLongLabel(released)} sotto e premi Acquista.`;
    }
    if (marketFilterRoleBtn) {
      marketFilterRoleBtn.hidden = false;
      marketFilterRoleBtn.textContent = `Mostra solo ${neededRole}`;
      marketFilterRoleBtn.dataset.filterRoleTarget = neededRole;
    }
    return;
  }
  if (pendingBuy) {
    marketReleaseBanner.hidden = false;
    if (marketReleaseTitle) {
      marketReleaseTitle.textContent = `Acquisto pronto: ${pendingBuy.name} (${playerPrice(pendingBuy)} cr)`;
    }
    if (marketReleaseSub) {
      marketReleaseSub.textContent = `Premi Svincola su un ${roleLongLabel(pendingBuy)} nella tua rosa qui sopra per completare subito.`;
    }
    if (marketFilterRoleBtn) marketFilterRoleBtn.hidden = true;
    return;
  }
  marketReleaseBanner.hidden = true;
}
function syncMarketRoleTabsUi() {
  if (!marketRoleTabs) return;
  const activeRole = roleFilter ? roleFilter.value : '';
  for (const tab of marketRoleTabs.querySelectorAll('[data-market-role]')) {
    const selected = tab.dataset.marketRole === activeRole;
    tab.classList.toggle('is-active', selected);
    tab.setAttribute('aria-selected', selected ? 'true' : 'false');
  }
}
function renderPlayerPicker() {
  syncMarketRoleTabsUi();
  const queryText = normalize(searchBox.value);
  const club = teamFilter.value;
  const role = roleFilter ? roleFilter.value : '';
  const ids = activeDraftIds();
  const releasedPlayer = activeReleasedPlayer();
  const canMoveOfficial = canReleaseOfficialPlayer();
  const visible = state.players.filter(player => {
    if (club && player.teamId !== club) return false;
    if (role === 'POR' && !isGoalkeeper(player)) return false;
    if (role === 'MOV' && isGoalkeeper(player)) return false;
    if (queryText && !normalize(`${player.name} ${player.teamName}`).includes(queryText)) return false;
    return true;
  });

  if (marketCatalogCount) {
    marketCatalogCount.textContent = `${visible.length} giocatori`;
  }

  playerGrid.replaceChildren();
  if (!visible.length) {
    playerGrid.append(el('p', 'catalog-empty', 'Nessun calciatore corrisponde ai filtri selezionati.'));
  }
  for (const player of visible.slice(0, renderLimit)) {
    const inSelected = ids.includes(player.id);
    const isReleasedSelf = Boolean(releasedPlayer && releasedPlayer.id === player.id);
    const card = el('article', `market-player-card${inSelected ? ' is-selected' : ''}${isReleasedSelf ? ' is-released-pick' : ''}`);
    card.append(createPlayerAvatarElement(player, 'list'));

    const info = el('div', 'market-player-info');
    info.append(
      el('b', '', player.name),
      el('span', 'market-player-club', player.teamName)
    );
    const stats = el('div', 'market-player-stats');
    const goalsStat = el('span', 'market-stat-item');
    goalsStat.append(makeMarketIconSvg('ball'), el('span', '', playerGoalsText(player)));
    const priceStat = el('span', 'market-stat-item market-stat-price');
    priceStat.append(makeMarketIconSvg('coin'), el('span', '', `${playerPrice(player)} cr`));
    stats.append(
      el('span', `market-role-tag${isGoalkeeper(player) ? ' is-gk' : ''}`, roleLabel(player)),
      el('span', '', '·'),
      goalsStat,
      el('span', '', '·'),
      priceStat
    );
    info.append(stats);

    let button;
    if (inSelected) {
      if (isReleasedSelf) {
        button = el('button', 'market-btn-undo market-action-btn', '');
        button.type = 'button';
        button.dataset.marketCancelRelease = player.id;
        button.append(makeMarketIconSvg('undo'), el('span', '', 'Annulla'));
        button.disabled = state.loading;
      } else {
        button = el('button', 'market-btn-release market-action-btn', '');
        button.type = 'button';
        button.dataset.marketRelease = player.id;
        button.append(makeMarketIconSvg('release'), el('span', '', 'Svincola'));
        button.disabled = state.loading || (state.rosterComplete && !canMoveOfficial);
        if (state.rosterComplete && !canMoveOfficial) {
          button.title = state.transferCount >= RULES.maxTransfers
            ? 'Hai già usato i 3 cambi di giornata.'
            : 'Il mercato è chiuso o non è stata aperta una giornata.';
        }
      }
    } else if (state.rosterComplete) {
      button = el('button', 'market-btn-buy market-action-btn', '');
      button.type = 'button';
      button.dataset.addRosterPlayer = player.id;
      if (!canMoveOfficial) {
        button.disabled = true;
        const msg = state.transferCount >= RULES.maxTransfers
          ? 'Cambi esauriti'
          : 'Mercato chiuso';
        button.append(el('span', '', msg));
        button.title = 'Il mercato è chiuso o hai già usato i 3 cambi di giornata.';
      } else if (releasedPlayer) {
        const candidate = validateRoster(
          state.roster.filter(id => id !== releasedPlayer.id).concat(player.id),
          state.playersById,
          playerPrice,
          {requireComplete: true}
        );
        if (candidate.ok) {
          button.disabled = state.loading;
          button.append(makeMarketIconSvg('buy'), el('span', '', 'Acquista'));
        } else {
          button.disabled = true;
          const shortReason = candidate.code === 'over-budget' ? 'Budget'
            : candidate.code === 'club-limit' ? 'Max 3 club'
            : isGoalkeeper(releasedPlayer) && !isGoalkeeper(player) ? 'Serve POR'
            : !isGoalkeeper(releasedPlayer) && isGoalkeeper(player) ? 'Serve MOV'
            : 'Bloccato';
          button.append(el('span', '', shortReason));
          button.title = candidate.message;
        }
      } else {
        button.disabled = state.loading;
        button.append(makeMarketIconSvg('buy'), el('span', '', 'Acquista'));
      }
    } else {
      button = el('button', 'market-btn-buy market-action-btn', '');
      button.type = 'button';
      button.dataset.addRosterPlayer = player.id;
      const candidate = validateRoster([...state.draftRoster, player.id], state.playersById, playerPrice);
      button.disabled = state.loading || !candidate.ok;
      if (candidate.ok) {
        button.append(makeMarketIconSvg('buy'), el('span', '', 'Acquista'));
      } else {
        const shortReason = candidate.code === 'over-budget' ? 'Budget'
          : candidate.code === 'club-limit' ? 'Max 3 club'
          : candidate.code === 'too-many-goalkeepers' ? 'Max 2 POR'
          : candidate.code === 'too-many-field-players' ? 'Max 8 MOV'
          : 'Bloccato';
        button.append(el('span', '', shortReason));
        button.title = candidate.message;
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
function renderSwapControls() {
  renderMarketSquad();
  renderMarketReleaseBanner();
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
  const fetchWithTimeout = async (targetUrl, timeoutMs) => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(targetUrl, {
        method: 'GET',
        headers: {Accept: 'application/json'},
        signal: controller.signal
      });
    } finally {
      window.clearTimeout(timeoutId);
    }
  };
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetchWithTimeout(url, 15000);
      if (response.status === 403) {
        const err = new Error('Firestore ha negato la lettura del catalogo.');
        err.code = 'permission-denied';
        throw err;
      }
      if (!response.ok) {
        const err = new Error(`Risposta Firestore non valida (HTTP ${response.status}).`);
        err.code = response.status >= 500 ? 'unavailable' : '';
        throw err;
      }
      const json = await response.json();
      const payload = json?.fields?.payload?.stringValue;
      if (typeof payload !== 'string') throw new Error('Il catalogo Serie A 2026/27 manca in Firestore.');
      return payload;
    } catch (error) {
      lastError = error;
      if (error?.code === 'permission-denied') throw error;
      const retryable = error?.name === 'AbortError' || error?.name === 'TypeError' || error?.code === 'unavailable';
      if (!retryable || attempt >= 1) break;
      await new Promise(resolve => window.setTimeout(resolve, 400));
    }
  }
  const fallbackResponse = await fetchWithTimeout('./catalogo-serie-a-2026-27.json', 10000);
  if (!fallbackResponse.ok) {
    throw lastError || new Error('Impossibile caricare il catalogo da Firestore.');
  }
  const fallbackCatalog = await fallbackResponse.json();
  return JSON.stringify(fallbackCatalog);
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
function resolveSparkCalendarRound(nowMs = Date.now(), {firestoreCurrent = state.rawFirestoreCurrentRound} = {}) {
  if (firestoreCurrent && firestoreCurrent.status === 'open') {
    return firestoreCurrent;
  }
  const closedCurrentId = firestoreCurrent?.status === 'closed' && firestoreCurrent?.roundId
    ? String(firestoreCurrent.roundId)
    : null;
  const closedIds = new Set(
    (state.roundsList || [])
      .filter(item => item && item.status === 'closed' && (item.roundId || item.id))
      .map(item => String(item.roundId || item.id))
  );
  if (closedCurrentId) closedIds.add(closedCurrentId);
  for (let r = 14; r <= SERIE_A_TOTAL_ROUNDS; r++) {
    const rStr = String(r);
    if (closedIds.has(rStr)) continue;
    const officialMatches = typeof getOfficialRoundMatches === 'function'
      ? getOfficialRoundMatches(r)
      : (serieASnapshot?.rounds?.[rStr] || []);
    const summary = computeOfficialRoundKickoffSummary(officialMatches, r);
    const ms = summary?.firstKickoffMs;
    if (ms != null && ms > nowMs) {
      return {
        roundId: rStr,
        kickoffAt: new Date(ms),
        status: 'open',
        scoringComplete: false,
        source: 'serie-a-auto-calendar'
      };
    }
  }
  return firestoreCurrent || null;
}
function applyActiveRoundData(data) {
  state.rawFirestoreCurrentRound = data || null;
  state.activeRound = resolveSparkCalendarRound(Date.now(), {firestoreCurrent: state.rawFirestoreCurrentRound});
  if (!state.activeRound) {
    state.transferCount = 0;
    const nextTarget = resolveCountdownTarget();
    roundStatus.textContent = nextTarget
      ? `${nextTarget.label} · ${nextTarget.sub}.`
      : 'Prossimo incontro in aggiornamento dal calendario ufficiale Serie A.';
    updateRoundForms();
    syncLineupMainStatus();
    renderParticipantDashboard();
    return;
  }
  const kickoff = roundKickoff();
  const kickoffLabel = kickoff ? formatRomeDateTimeLabel(kickoff) : 'non indicato';
  if (state.activeRound.status === 'open' && kickoff && kickoff.getTime() <= Date.now()) {
    roundStatus.textContent = `Giornata ${currentRoundId()} · in corso (scelte bloccate dal kickoff ${kickoffLabel}; tabellini in inserimento).`;
  } else {
    roundStatus.textContent = `Giornata ${currentRoundId()} · ${state.activeRound.status === 'open' ? 'aperta' : 'chiusa'} · primo calcio d’inizio ${kickoffLabel}.`;
  }
  updateRoundForms();
  syncLineupMainStatus();
  renderParticipantDashboard();
}
function detachActiveRoundListener() {
  if (typeof state.activeRoundUnsub === 'function') {
    state.activeRoundUnsub();
  }
  state.activeRoundUnsub = null;
}
function attachActiveRoundListener() {
  if (!state.db || !state.uid) return;
  detachActiveRoundListener();
  const ref = doc(state.db, 'fantasyRounds', 'current');
  state.activeRoundUnsub = onSnapshot(ref, snap => {
    const prevId = currentRoundId();
    const prevStatus = state.activeRound?.status || null;
    applyActiveRoundData(snap.exists() ? snap.data() : null);
    if (state.selectedLeague && currentRoundId() && currentRoundId() !== prevId) {
      void loadLeagueLineup(state.selectedLeague.id);
    }
    if (state.rosterComplete && currentRoundId() && (currentRoundId() !== prevId || prevStatus !== state.activeRound?.status)) {
      getDoc(doc(state.db, 'fantasyTransfers', state.uid, 'rounds', currentRoundId()))
        .then(transferDoc => {
          state.transferCount = transferDoc.exists() ? Number(transferDoc.data().count || 0) : 0;
          updateRoundForms();
        })
        .catch(() => {});
    }
  }, () => {
    // Fallback silenzioso in caso di interruzione temporanea del canale real-time
  });
}
async function loadActiveRound() {
  state.activeRound = null;
  state.transferCount = 0;
  const snap = await getDoc(doc(state.db, 'fantasyRounds', 'current'));
  applyActiveRoundData(snap.exists() ? snap.data() : null);
  if (state.rosterComplete && currentRoundId()) {
    const transferDoc = await getDoc(doc(state.db, 'fantasyTransfers', state.uid, 'rounds', currentRoundId()));
    state.transferCount = transferDoc.exists() ? Number(transferDoc.data().count || 0) : 0;
  }
  attachActiveRoundListener();
  updateRoundForms();
}
function evaluateLineupSaveState(nowMs = Date.now()) {
  const valid = validateLineup(state.weekStarters, state.weekCaptain, state.roster, state.playersById);
  const rId = currentRoundId();
  const kickoff = roundKickoff();
  const kickoffMs = kickoff ? kickoff.getTime() : null;
  const isLocal = isLocalTeamActive();
  const hasLeague = Boolean(state.selectedLeague);
  const lineupSaved = Boolean(
    state.selectedLeagueLineupSaved
    && (isLocal || (hasLeague && rId))
  );

  if (!state.uid) {
    return {
      tone: 'gray',
      label: 'ACCEDI PER INVIARE LA FORMAZIONE',
      reason: 'Effettua l’accesso dal menu Account per salvare e inviare la formazione.',
      canEdit: false,
      canSave: false,
      lineupSaved: false,
      valid
    };
  }
  if (isLocal) {
    if (!state.rosterComplete) {
      return {
        tone: 'gold',
        label: 'COMPLETA PRIMA LA ROSA LOCALE (10/10)',
        reason: `Bozza locale "${activeTeamName()}": salva 10 giocatori nella rosa prima di schierare i titolari.`,
        canEdit: false,
        canSave: false,
        lineupSaved: false,
        valid
      };
    }
    return {
      tone: 'lime',
      label: valid.ok ? 'INVIO BOZZA LOCALE DISPONIBILE' : 'BOZZA LOCALE MODIFICABILE',
      reason: valid.ok ? 'Bozza salvata solo nel browser (non collegata a una lega).' : (valid.message || 'Seleziona 1 portiere, 4 giocatori di movimento e il capitano.'),
      canEdit: true,
      canSave: valid.ok,
      lineupSaved,
      valid
    };
  }
  if (!state.rosterComplete) {
    return {
      tone: 'gold',
      label: 'COMPLETA PRIMA LA ROSA (10 GIOCATORI)',
      reason: 'Vai in La mia rosa e salva 10 giocatori per sbloccare campo e pulsante Salva.',
      canEdit: false,
      canSave: false,
      lineupSaved: false,
      valid
    };
  }
  if (hasLeague && isLeagueArchived(state.selectedLeague)) {
    return {
      tone: 'gray',
      label: 'LEGA ARCHIVIATA: SOLA LETTURA',
      reason: 'Questa lega è archiviata: non è possibile modificare o inviare la formazione.',
      canEdit: false,
      canSave: false,
      lineupSaved,
      valid
    };
  }
  if (!hasLeague) {
    return {
      tone: 'lime',
      label: 'INVIO FORMAZIONE DISPONIBILE',
      reason: valid.ok
        ? 'Puoi salvare la formazione personale; poi scegli o crea una lega per schierarla nella giornata.'
        : (valid.message || 'Seleziona 1 portiere, 4 giocatori di movimento e il capitano per abilitare Salva.'),
      canEdit: true,
      canSave: valid.ok,
      lineupSaved: false,
      valid
    };
  }
  // Lega attiva selezionata: fa fede ESCLUSIVAMENTE lo stato reale su Firestore (fantasyRounds/current)
  if (!rId || !state.activeRound) {
    const isPreview = state.automationStatus?.mode === 'preview-local';
    const nextNum = state.automationStatus?.nextOfficialRound || resolveCountdownTarget()?.roundNumber || null;
    return {
      tone: 'gold',
      label: 'PROSSIMA GIORNATA IN ATTESA DI APERTURA',
      reason: isPreview
        ? `Su Firebase non risulta ancora una giornata aperta${nextNum ? ` (la G${nextNum} vista dal server locale è solo in anteprima)` : ''}. L’invio si sbloccherà appena la giornata sarà aperta su Firebase.`
        : 'Su Firebase non risulta ancora una giornata aperta. L’invio si sbloccherà automaticamente all’apertura.',
      canEdit: false,
      canSave: false,
      lineupSaved: false,
      valid
    };
  }
  if (state.activeRound.status !== 'open') {
    return {
      tone: 'gray',
      label: 'GIORNATA CHIUSA',
      reason: `La giornata ${rId} è chiusa: in attesa dell’apertura della prossima giornata su Firebase.`,
      canEdit: false,
      canSave: false,
      lineupSaved,
      valid
    };
  }
  if (kickoffMs == null || kickoffMs <= nowMs) {
    return {
      tone: 'red',
      label: 'TERMINE INVIO SCADUTO',
      reason: kickoffMs != null
        ? `Il termine della giornata ${rId} è scaduto (${formatRomeDateTimeLabel(kickoffMs)}).`
        : `Scadenza della giornata ${rId} non disponibile.`,
      canEdit: false,
      canSave: false,
      lineupSaved,
      valid
    };
  }
  return {
    tone: 'lime',
    label: 'INVIO FORMAZIONE DISPONIBILE',
    reason: valid.ok
      ? `Termine invio G${rId}: ${formatRomeDateTimeLabel(kickoffMs)}. Premi «Salva formazione» per confermare.`
      : (valid.message || 'Seleziona 1 portiere, 4 giocatori di movimento e il capitano per abilitare Salva.'),
    canEdit: true,
    canSave: valid.ok,
    lineupSaved,
    valid
  };
}
function canEditPitchLineup() {
  return evaluateLineupSaveState().canEdit;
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
    const nextTarget = resolveCountdownTarget();
    pitchReadonlyBanner.hidden = false;
    pitchReadonlyBanner.textContent = state.isAdmin
      ? `Apertura automatica attiva${nextTarget?.roundNumber ? ` per G${nextTarget.roundNumber}` : ''}: puoi verificarla o forzarla dal Centro Controllo Admin.`
      : 'La prossima giornata fantasy verrà aperta automaticamente secondo il calendario ufficiale Serie A.';
  } else if (!marketOpen()) {
    pitchReadonlyBanner.hidden = false;
    const isClosed = state.activeRound?.status !== 'open';
    const rId = currentRoundId();
    pitchReadonlyBanner.textContent = isClosed
      ? (state.isAdmin
          ? `Giornata ${rId} chiusa: controlla lo stato o apri la prossima dal Centro Controllo Admin.`
          : `Giornata ${rId} chiusa: in attesa dell’apertura automatica della prossima giornata.`)
      : `Giornata ${rId}: orario di chiusura superato (${formatRomeDateTimeLabel(roundKickoff())}).`;
  } else if (saved) {
    const kickoff = roundKickoff();
    const label = kickoff ? ` entro ${formatRomeDateTimeLabel(kickoff)}` : '';
    pitchReadonlyBanner.hidden = false;
    pitchReadonlyBanner.textContent = `Salvata · Giornata ${currentRoundId()}${label}`;
  } else {
    pitchReadonlyBanner.hidden = true;
    pitchReadonlyBanner.textContent = '';
  }
  syncLineupMainStatus();
}
function updateRoundForms() {
  const saveState = evaluateLineupSaveState();
  const editable = saveState.canEdit;
  const canRecordEvents = Boolean(
    state.isAdmin
    && currentRoundId()
    && (state.activeRound?.status === 'open'
      || (state.activeRound?.status === 'closed' && state.activeRound?.scoringComplete !== true))
  );
  if (lineupForm) lineupForm.hidden = false;
  eventForm.hidden = !canRecordEvents;
  const submitBtn = $('gameSubmitLineup');
  if (submitBtn) {
    submitBtn.disabled = !saveState.canSave;
    submitBtn.title = saveState.canSave ? '' : (saveState.reason || saveState.label);
    submitBtn.setAttribute('aria-describedby', 'lineupSaveReason');
    submitBtn.textContent = isLocalTeamActive() ? 'Salva bozza locale' : 'Salva formazione';
  }
  if (lineupResetBtn) lineupResetBtn.disabled = !editable;
  if (lineupClearBtn) lineupClearBtn.disabled = !editable;
  syncLineupHeader();
  updatePitchReadonlyBanner();
  updatePitchStatusStrip();
  syncLineupMainStatus();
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
  if (role === 'owner') return 'Proprietario lega';
  if (role === 'admin') return 'Admin di lega';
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
function canUserAdministerLeague(league) {
  if (!league || !state.uid) return false;
  const role = myLeagueRole(league);
  if (role === 'owner' || role === 'admin' || state.isSuperAdmin) return true;
  return state.serverAdminLeagueIds instanceof Set && state.serverAdminLeagueIds.has(String(league.id));
}
function renderLeagueManage() {
  const league = state.selectedLeague;
  const role = myLeagueRole(league);
  const isOwner = role === 'owner';
  const canManageAdmins = isOwner || state.isSuperAdmin;
  const canView = canUserAdministerLeague(league);
  const archived = isLeagueArchived(league);

  if (openLeagueAdminBtn) {
    openLeagueAdminBtn.hidden = !league || !canView;
    if (league && canView) {
      openLeagueAdminBtn.textContent = `AMMINISTRA LEGA · ${league.name}`;
    }
  }
  if (!leagueManage) return;
  if (!league) {
    leagueManage.hidden = true;
    return;
  }
  leagueManage.hidden = !canView;
  if (!canView) return;

  if (leagueManageTitle) {
    leagueManageTitle.textContent = `Amministrazione lega: ${league.name || 'Lega privata'}`;
  }
  if (leagueManageSubtitle) {
    leagueManageSubtitle.textContent = isOwner
      ? 'Proprietario di questa lega · gestione partecipanti, ruoli admin, calendario e punteggi'
      : role === 'admin'
        ? 'Admin di questa lega · gestione formazioni, calendario, classifica e calcolo punteggi'
        : 'Super Admin · gestione isolata della lega selezionata';
  }
  if (leagueMyRoleBadge) {
    const label = isOwner ? 'Proprietario lega' : role === 'admin' ? 'Admin di lega' : 'Super Admin';
    leagueMyRoleBadge.textContent = label;
    leagueMyRoleBadge.dataset.role = isOwner ? 'owner' : role === 'admin' ? 'admin' : 'global';
  }
  if (leagueCalcRoundId && !leagueCalcRoundId.value) {
    leagueCalcRoundId.value = currentRoundId() || '';
  }
  if (leagueCalculateScoresBtn) {
    leagueCalculateScoresBtn.disabled = state.loading || state.archivingLeague || archived;
    leagueCalculateScoresBtn.title = archived ? 'Lega archiviata in sola lettura: impossibile calcolare i punteggi.' : '';
  }

  if (leagueOwnerControls) leagueOwnerControls.hidden = !canManageAdmins;
  if (leagueOwnerOnlyControls) leagueOwnerOnlyControls.hidden = !isOwner;
  if (leagueOwnerControlsTitle) {
    leagueOwnerControlsTitle.textContent = isOwner
      ? 'Impostazioni proprietario e nomina Admin di lega'
      : 'Gestione nome lega e ruoli Admin (Super Admin)';
  }
  if (canManageAdmins) {
    const busy = state.loading || state.archivingLeague;
    if (renameLeagueInput) {
      renameLeagueInput.value = league.name || '';
      renameLeagueInput.disabled = archived || busy;
    }
    if (renameLeagueSubmitBtn) renameLeagueSubmitBtn.disabled = archived || busy;
    if (isOwner) {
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
    }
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
        role === 'admin' ? 'Revoca Admin lega' : 'Nomina Admin lega'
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
  const storage = safeLocalStorage();
  if (!key || !storage) return '';
  try {
    return String(storage.getItem(key) || '').trim();
  } catch {
    return '';
  }
}
function setSavedLeagueId(leagueId) {
  const key = lastLeagueStorageKey();
  const storage = safeLocalStorage();
  if (!key || !storage) return;
  try {
    if (leagueId) storage.setItem(key, String(leagueId));
    else storage.removeItem(key);
  } catch {
    // Non critico se localStorage non è disponibile.
  }
}
function customCalendarStorageKey(leagueId) {
  return leagueId ? `ficup_custom_league_schedule_v1_${leagueId}` : '';
}
function loadCustomCalendarConfig(leagueId) {
  const key = customCalendarStorageKey(leagueId);
  const storage = safeLocalStorage();
  if (!key || !storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.selectedUids) || parsed.selectedUids.length < 2) return null;
    return {
      leagueId: String(leagueId),
      selectedUids: [...new Set(parsed.selectedUids.map(String))],
      startRound: Number.isInteger(Number(parsed.startRound)) && Number(parsed.startRound) >= 1 ? Number(parsed.startRound) : 1,
      createdAt: parsed.createdAt || null
    };
  } catch {
    return null;
  }
}
function saveCustomCalendarConfig(leagueId, config) {
  const key = customCalendarStorageKey(leagueId);
  const storage = safeLocalStorage();
  if (!key || !storage) throw new Error('Archiviazione locale non disponibile su questo browser.');
  storage.setItem(key, JSON.stringify({
    leagueId: String(leagueId),
    selectedUids: [...new Set((config?.selectedUids || []).map(String))],
    startRound: Number(config?.startRound || 1),
    createdAt: Date.now()
  }));
}
function clearCustomCalendarConfig(leagueId) {
  const key = customCalendarStorageKey(leagueId);
  const storage = safeLocalStorage();
  if (!key || !storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Non critico.
  }
}
function buildActiveLeagueSchedule(league, members, scores, adjustments) {
  const officialRounds = getMergedOfficialRoundsMetadata();
  const customCfg = loadCustomCalendarConfig(league?.id);
  if (customCfg && Array.isArray(members) && members.length >= 2) {
    const memberByUid = new Map(members.map(m => [String(m.uid), m]));
    const selectedMembers = customCfg.selectedUids.map(uid => memberByUid.get(uid)).filter(Boolean);
    if (selectedMembers.length >= 2) {
      return generateCustomBergerSchedule({
        league,
        selectedMembers,
        rounds: state.roundsList,
        scores,
        adjustments,
        officialRounds,
        startRound: customCfg.startRound
      });
    }
  }
  return generateLeagueH2HSchedule({
    league,
    members: members || [],
    rounds: state.roundsList,
    scores,
    adjustments,
    officialRounds
  });
}
function canManageLeagueCalendar(league) {
  if (!league || isLeagueArchived(league)) return false;
  const role = myLeagueRole(league);
  return role === 'owner' || role === 'admin' || state.isAdmin;
}
function renderCustomCalendarActionButtons() {
  const league = state.selectedLeague;
  const canCreate = canManageLeagueCalendar(league);
  const customCfg = league ? loadCustomCalendarConfig(league.id) : null;
  if (leagueCalendarOwnerActions) {
    leagueCalendarOwnerActions.hidden = !canCreate;
  }
  if (leagueTabCreateCalBtn) {
    leagueTabCreateCalBtn.hidden = !canCreate;
  }
  if (resetCustomCalendarBtn) {
    resetCustomCalendarBtn.hidden = !canCreate || !customCfg;
  }
  if (leagueCalendarModeBadge) {
    leagueCalendarModeBadge.textContent = customCfg
      ? `Calendario personalizzato (${customCfg.selectedUids.length} squadre)`
      : 'Stabile per tutta la stagione';
    leagueCalendarModeBadge.className = customCfg ? 'custom-cal-source-pill' : 'h2h-notice-pill';
  }
}
function setCustomCalError(msg) {
  if (!customCalError) return;
  customCalError.textContent = msg || '';
  customCalError.hidden = !msg;
}
function populateCustomCalStartRounds(defaultRound) {
  if (!customCalStartRoundSelect) return;
  customCalStartRoundSelect.replaceChildren();
  const baseDefault = Math.max(1, Math.min(SERIE_A_TOTAL_ROUNDS, Number(defaultRound || 1)));
  for (let r = 1; r <= SERIE_A_TOTAL_ROUNDS; r++) {
    const leg = r <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno';
    const opt = new Option(`Giornata ${r} (${leg} Serie A)`, String(r));
    if (r === baseDefault) opt.selected = true;
    customCalStartRoundSelect.add(opt);
  }
  customCalStartRoundSelect.value = String(baseDefault);
}
function renderCustomCalendarModalBody() {
  const league = state.selectedLeague;
  const members = [...(league?.members || [])].sort((a, b) =>
    String(a.displayName || a.uid).localeCompare(String(b.displayName || b.uid), 'it')
  );
  const selectedList = members.filter(m => state.customCalSelectedUids.has(String(m.uid)));
  const count = selectedList.length;

  if (customCalSelectionCount) {
    customCalSelectionCount.textContent = `${count} ${count === 1 ? 'squadra selezionata' : 'squadre selezionate'} su ${members.length}`;
  }
  if (customCalMemberList) {
    customCalMemberList.replaceChildren();
    const q = normalize(state.customCalSearchTerm);
    const filtered = q
      ? members.filter(m => normalize(m.displayName || m.uid).includes(q))
      : members;
    if (!filtered.length) {
      customCalMemberList.append(el('p', 'game-small-inline', 'Nessun partecipante corrisponde alla ricerca.'));
    } else {
      for (const member of filtered) {
        const uid = String(member.uid);
        const checked = state.customCalSelectedUids.has(uid);
        const row = el('label', `cc-member-option${checked ? ' is-checked' : ''}`);
        const left = el('span', 'cc-member-option-left');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        cb.dataset.customCalMember = uid;
        left.append(cb, el('span', '', member.displayName || uid));
        const role = memberRole(member, league);
        const roleBadge = el('span', 'game-role-badge', roleLabelText(role));
        roleBadge.dataset.role = role;
        row.append(left, roleBadge);
        customCalMemberList.append(row);
      }
    }
  }
  if (customCalSelectedBadges) {
    customCalSelectedBadges.replaceChildren();
    for (const member of selectedList) {
      const badge = el('span', 'cc-selected-badge');
      badge.append(el('span', '', member.displayName || member.uid));
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.setAttribute('aria-label', `Rimuovi ${member.displayName || member.uid}`);
      rm.dataset.removeCustomCalBadge = String(member.uid);
      badge.append(rm);
      customCalSelectedBadges.append(badge);
    }
  }
  const hasExisting = Boolean(loadCustomCalendarConfig(league?.id) || (state.selectedLeagueSchedule?.rounds?.length || 0) > 0);
  if (customCalOverwriteWarning) {
    customCalOverwriteWarning.hidden = !hasExisting || count < 2;
    if (customCalOverwriteText) {
      customCalOverwriteText.textContent = loadCustomCalendarConfig(league?.id)
        ? 'Esiste già un calendario personalizzato salvato per questa lega: confermando verrà sostituito.'
        : 'Esiste già un calendario attivo per questa lega: confermando lo sostituirai con quello nuovo.';
    }
  }
  if (customCalSummaryBox) {
    customCalSummaryBox.replaceChildren();
    if (count < 2) {
      customCalSummaryBox.append(
        el('strong', '', 'Selezione incompleta'),
        el('span', '', 'Seleziona almeno 2 squadre iscritte per generare il calendario A/R.')
      );
    } else {
      const perLeg = count % 2 === 0 ? count - 1 : count;
      const totalRounds = perLeg * 2;
      const startR = Number(state.customCalStartRound || 1);
      const endR = startR + totalRounds - 1;
      const byeNote = count % 2 === 1 ? 'Sì (numero dispari · 1 riposo a turno)' : 'No (numero pari)';
      customCalSummaryBox.append(
        el('strong', '', `Riepilogo Berger A/R · ${count} squadre`),
        el('span', '', `Giornate totali: ${totalRounds} (${perLeg} Andata + ${perLeg} Ritorno, da G${startR} a G${endR})`),
        el('span', '', `Riposi automatici (BYE): ${byeNote}`)
      );
    }
  }
  if (customCalConfirmBtn) {
    customCalConfirmBtn.disabled = count < 2;
  }
}
function openCustomCalendarModal() {
  const league = state.selectedLeague;
  if (!customCalendarModal || !league) return;
  if (!canManageLeagueCalendar(league)) {
    return flash('Solo gli amministratori della lega possono creare o rigenerare il calendario.', true);
  }
  const members = league.members || [];
  if (members.length < 2) {
    return flash('Servono almeno 2 partecipanti confermati nella lega per creare il calendario.', true);
  }
  const existing = loadCustomCalendarConfig(league.id);
  const validMemberUids = new Set(members.map(m => String(m.uid)));
  const initialUids = existing
    ? existing.selectedUids.filter(uid => validMemberUids.has(uid))
    : members.map(m => String(m.uid));
  state.customCalSelectedUids = new Set(initialUids.length >= 2 ? initialUids : members.map(m => String(m.uid)));
  state.customCalSearchTerm = '';
  state.customCalStartRound = existing?.startRound || state.selectedLeagueSchedule?.startRound || Number(currentRoundId() || 1) || 1;
  if (customCalSearchInput) customCalSearchInput.value = '';
  if (customCalConfirmCheck) customCalConfirmCheck.checked = false;
  setCustomCalError('');
  populateCustomCalStartRounds(state.customCalStartRound);
  renderCustomCalendarModalBody();
  customCalendarModal.hidden = false;
  customCalSearchInput?.focus();
}
function closeCustomCalendarModal() {
  if (!customCalendarModal || customCalendarModal.hidden) return;
  customCalendarModal.hidden = true;
  setCustomCalError('');
}
function confirmCreateCustomCalendar() {
  const league = state.selectedLeague;
  if (!league || !canManageLeagueCalendar(league)) return;
  const members = league.members || [];
  const memberByUid = new Map(members.map(m => [String(m.uid), m]));
  const selectedUids = [...state.customCalSelectedUids].filter(uid => memberByUid.has(uid));
  if (selectedUids.length < 2) {
    setCustomCalError('Seleziona almeno 2 squadre iscritte per generare il calendario.');
    return;
  }
  const hasExisting = Boolean(loadCustomCalendarConfig(league.id) || (state.selectedLeagueSchedule?.rounds?.length || 0) > 0);
  if (hasExisting && customCalConfirmCheck && !customCalConfirmCheck.checked) {
    setCustomCalError('Spunta la casella di conferma per sostituire il calendario attuale della lega.');
    customCalConfirmCheck.focus();
    return;
  }
  const startRound = Number(customCalStartRoundSelect?.value || state.customCalStartRound || 1);
  saveCustomCalendarConfig(league.id, {selectedUids, startRound});
  state.selectedLeagueSchedule = buildActiveLeagueSchedule(
    league,
    league.members,
    state.selectedLeagueScores,
    state.selectedLeagueAdjustments
  );
  renderH2HViews();
  renderLeagueCompetitionTab(league, state.selectedLeagueSchedule);
  renderLeagueCalendarTabSummary(state.selectedLeagueSchedule);
  renderParticipantDashboard();
  closeCustomCalendarModal();
  flash(`Nuovo calendario A/R generato per ${selectedUids.length} squadre.`);
}
function resetCustomCalendarToAuto() {
  const league = state.selectedLeague;
  if (!league || !canManageLeagueCalendar(league)) return;
  clearCustomCalendarConfig(league.id);
  state.selectedLeagueSchedule = buildActiveLeagueSchedule(
    league,
    league.members,
    state.selectedLeagueScores,
    state.selectedLeagueAdjustments
  );
  renderH2HViews();
  renderLeagueCompetitionTab(league, state.selectedLeagueSchedule);
  renderLeagueCalendarTabSummary(state.selectedLeagueSchedule);
  renderParticipantDashboard();
  flash('Ripristinato il calendario H2H automatico della lega.');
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
        opponentUid: isHome ? match.awayUid : match.homeUid,
        opponentName: isHome ? match.awayName : match.homeName,
        myPoints: isHome ? match.homePoints : match.awayPoints,
        oppPoints: isHome ? match.awayPoints : match.homePoints
      };
    }
  }
  return null;
}
function computeMemberRankTrend(league, members, scores, adjustments, schedule, targetUid) {
  if (!targetUid || !schedule?.standings?.length) return null;
  const idx = schedule.standings.findIndex(item => item.uid === targetUid);
  if (idx === -1) return null;
  const row = schedule.standings[idx];
  const scoredRounds = (schedule.rounds || []).filter(r => r && r.status === 'scored');
  let delta = null;
  if (scoredRounds.length >= 2) {
    const prevMaxRound = Number(scoredRounds[scoredRounds.length - 2].roundNumber);
    const prevRounds = (state.roundsList || []).filter(r => Number(r?.id ?? r?.roundId) <= prevMaxRound);
    const prevScores = (scores || []).filter(s => Number(s?.roundId) <= prevMaxRound);
    const prevAdjustments = (adjustments || []).filter(a => Number(a?.roundId) <= prevMaxRound);
    const customCfg = loadCustomCalendarConfig(league?.id);
    const officialRounds = getMergedOfficialRoundsMetadata();
    let prevSchedule = null;
    if (customCfg && Array.isArray(members) && members.length >= 2) {
      const memberByUid = new Map(members.map(m => [String(m.uid), m]));
      const selectedMembers = customCfg.selectedUids.map(uid => memberByUid.get(uid)).filter(Boolean);
      if (selectedMembers.length >= 2) {
        prevSchedule = generateCustomBergerSchedule({
          league,
          selectedMembers,
          rounds: prevRounds,
          scores: prevScores,
          adjustments: prevAdjustments,
          officialRounds,
          startRound: customCfg.startRound
        });
      }
    }
    if (!prevSchedule) {
      prevSchedule = generateLeagueH2HSchedule({
        league,
        members: members || [],
        rounds: prevRounds,
        scores: prevScores,
        adjustments: prevAdjustments,
        officialRounds
      });
    }
    const prevIdx = (prevSchedule?.standings || []).findIndex(item => item.uid === targetUid);
    if (prevIdx !== -1) {
      delta = (prevIdx + 1) - (idx + 1);
    }
  }
  const played = Number(row.played || 0);
  const fantasyFor = Number(row.fantasyFor || 0);
  const fantasyAgainst = Number(row.fantasyAgainst || 0);
  const wins = Number(row.wins || 0);
  const draws = Number(row.draws || 0);
  const losses = Number(row.losses || 0);
  const recentForm = [];
  for (const r of scoredRounds) {
    if (r.byeUid === targetUid) continue;
    const match = (r.matches || []).find(m => m.homeUid === targetUid || m.awayUid === targetUid);
    if (!match) continue;
    const isHome = match.homeUid === targetUid;
    const myPts = isHome ? match.homePoints : match.awayPoints;
    const oppPts = isHome ? match.awayPoints : match.homePoints;
    if (myPts == null || oppPts == null) continue;
    recentForm.push(myPts > oppPts ? 'V' : myPts < oppPts ? 'S' : 'P');
  }
  return {
    rank: idx + 1,
    h2hPoints: Number(row.h2hPoints || 0),
    fantasyFor,
    fantasyAgainst,
    avgFantasy: played > 0 ? Number((fantasyFor / played).toFixed(1)) : null,
    wins,
    draws,
    losses,
    played,
    recentForm: recentForm.slice(-5),
    delta
  };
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
      sub: `Scadenza futsal: ${formatRomeDateTimeLabel(kickoff)}`
    };
  }
  const autoKickoffMs = parseKickoffTimestampMs(state.automationStatus?.nextKickoffUtcIso);
  if (state.automationStatus?.nextOfficialRound && autoKickoffMs != null && autoKickoffMs > Date.now() - 2 * 60 * 60 * 1000) {
    return {
      source: 'auto-round-preview',
      roundNumber: Number(state.automationStatus.nextOfficialRound),
      ms: autoKickoffMs,
      label: `Giornata ${state.automationStatus.nextOfficialRound} · Prossima ufficiale`,
      sub: `Scadenza prevista (Europe/Rome): ${formatRomeDateTimeLabel(autoKickoffMs)}`
    };
  }
  const nextReal = resolveNextRealSerieAMatch();
  if (nextReal && Number.isFinite(nextReal.ms)) {
    return {
      source: 'serie-a-calendar',
      roundNumber: nextReal.roundNumber,
      ms: nextReal.ms,
      label: `Giornata ${nextReal.roundNumber} · ${nextReal.match.homeTeamName} – ${nextReal.match.awayTeamName}`,
      sub: `Prossima gara Serie A · ${formatRomeDateTimeLabel(nextReal.ms)}`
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
  const admCd = $('admKpiCountdown');
  if (admCd) {
    const admDeadlineMs = parseKickoffTimestampMs(
      state.adminOverview?.currentRound?.kickoffAt || state.adminOverview?.precompiledRound?.firstKickoffUtcIso
    );
    admCd.textContent = admDeadlineMs != null
      ? (admDeadlineMs > Date.now() ? formatCountdownCompact(admDeadlineMs - Date.now()) : 'Scaduto')
      : compactText;
  }
  if (dashNextFantasyRound && target && target.source !== 'admin-round' && !currentRoundId()) {
    dashNextFantasyRound.textContent = target.label;
  }
  if (dashDeadline && target && target.source !== 'admin-round' && !(currentRoundId() && roundKickoff())) {
    dashDeadline.textContent = target.sub;
  }
  const roundStatusEl = $('gameRoundStatus');
  if (roundStatusEl && target && !(currentRoundId() && roundKickoff())) {
    roundStatusEl.textContent = target.sub;
  }
  if (diff <= 0 && state.activeRound?.status === 'open') {
    const prevId = currentRoundId();
    if (state.activeRound.source === 'serie-a-auto-calendar') {
      applyActiveRoundData(state.rawFirestoreCurrentRound);
      if (state.selectedLeague && currentRoundId() && currentRoundId() !== prevId) {
        void loadLeagueLineup(state.selectedLeague.id);
      }
    } else if (futsalPitch && !futsalPitch.classList.contains('is-readonly') && !canEditPitchLineup()) {
      updateRoundForms();
    }
  }
  syncLineupMainStatus();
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
    renderTeamLogoInto(dashTeamLogo, '/ficup-logo.jpg', 'La mia squadra');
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
    if (dashOpponentMatchPill) dashOpponentMatchPill.hidden = true;
    if (dashOpponentStats) dashOpponentStats.hidden = true;
    const dashOppAnalysisReset = $('dashOpponentAnalysis');
    if (dashOppAnalysisReset) {
      dashOppAnalysisReset.hidden = true;
      dashOppAnalysisReset.replaceChildren();
    }
    if (dashMyRank) dashMyRank.textContent = '—';
    if (dashMyPoints) dashMyPoints.textContent = '—';
    if (dashMyTrend) dashMyTrend.replaceChildren(document.createTextNode('—'));
    if (dashLastMatchOutcome) {
      dashLastMatchOutcome.hidden = true;
      dashLastMatchOutcome.className = 'outcome-badge is-empty';
      dashLastMatchOutcome.textContent = '—';
    }
    if (dashOpponent) dashOpponent.textContent = 'Da calendario ufficiale';
    if (dashOpponentSub) dashOpponentSub.textContent = '';
    if (dashLastMatch) dashLastMatch.textContent = 'Dati ufficiali';
    if (dashLastMatchSub) dashLastMatchSub.textContent = '';
    if (dashMiniTeamsLogos) {
      dashMiniTeamsLogos.replaceChildren();
      const m1 = el('span', 'team-logo-badge is-sm is-active-mini');
      renderTeamLogoInto(m1, '/ficup-logo.jpg', 'La mia squadra');
      dashMiniTeamsLogos.append(m1);
    }
    if (dashPrimaryCta) {
      dashPrimaryCta.textContent = 'Entra in formazione';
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
  renderTeamLogoInto(dashTeamLogo, activeTeamLogoUrl() || '/ficup-logo.jpg', teamLabel);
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
      dashDeadline.textContent = `Scadenza futsal: ${formatRomeDateTimeLabel(kickoff)}`;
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
      renderTeamLogoInto(mini, team.logoDataUrl || '/ficup-logo.jpg', team.name);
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
      dashLineupStatus.textContent = countdownTarget ? `G${countdownTarget.roundNumber}` : 'In attesa';
      if (dashLineupSub) {
        dashLineupSub.textContent = countdownTarget
          ? countdownTarget.sub
          : 'Data prossimo incontro in aggiornamento dal calendario ufficiale Serie A.';
      }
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

  const myLeagueStandings = selected
    ? computeStandings(selected.members || [], state.selectedLeagueScores || [], state.selectedLeagueAdjustments || [], currentRoundId())
    : [];
  const myGeneralIdx = myLeagueStandings.findIndex(item => item.uid === state.uid);
  const myGeneralRow = myGeneralIdx !== -1 ? myLeagueStandings[myGeneralIdx] : null;
  const myTrend = selected
    ? computeMemberRankTrend(
      selected,
      selected.members,
      state.selectedLeagueScores,
      state.selectedLeagueAdjustments,
      state.selectedLeagueSchedule,
      state.uid
    )
    : null;
  if (dashMyRank) {
    dashMyRank.textContent = myTrend
      ? `${myTrend.rank}°`
      : myGeneralIdx !== -1
        ? `${myGeneralIdx + 1}°`
        : '—';
  }
  if (dashMyPoints) {
    dashMyPoints.textContent = myGeneralRow
      ? `${myGeneralRow.totalPoints} pt`
      : myTrend
        ? `${myTrend.fantasyFor} pt`
        : '—';
  }
  if (dashMyTrend) {
    dashMyTrend.replaceChildren(createTrendPill(myTrend?.delta ?? null));
  }

  const matchup = findMyUpcomingH2HMatch(state.selectedLeagueSchedule);
  const dashOppAnalysis = $('dashOpponentAnalysis');
  if (dashOpponent && dashOpponentSub) {
    if (dashOpponentMatchPill) dashOpponentMatchPill.hidden = true;
    if (dashOpponentStats) dashOpponentStats.hidden = true;
    if (dashOpponentRank) dashOpponentRank.hidden = true;
    if (dashOpponentPts) dashOpponentPts.hidden = true;
    if (dashOpponentDelta) dashOpponentDelta.hidden = true;
    if (dashOppAnalysis) {
      dashOppAnalysis.hidden = true;
      dashOppAnalysis.replaceChildren();
    }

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
      if (dashOpponentMatchPill) {
        dashOpponentMatchPill.hidden = false;
        dashOpponentMatchPill.textContent = `G${matchup.roundId} · Riposo`;
      }
      dashOpponent.textContent = 'Turno di riposo';
      dashOpponentSub.textContent = `Giornata ${matchup.roundId} · riposo automatico (0 pt H2H)`;
    } else if (matchup?.opponentName) {
      if (dashOpponentBadge) {
        dashOpponentBadge.hidden = false;
        dashOpponentBadge.textContent = teamInitials(matchup.opponentName);
      }
      if (dashOpponentMatchPill) {
        dashOpponentMatchPill.hidden = false;
        dashOpponentMatchPill.textContent = `Giornata ${matchup.roundId} · ${matchup.isHome ? 'Casa' : 'Trasferta'}`;
      }
      dashOpponent.textContent = matchup.opponentName;
      const trend = computeMemberRankTrend(
        selected,
        selected.members,
        state.selectedLeagueScores,
        state.selectedLeagueAdjustments,
        state.selectedLeagueSchedule,
        matchup.opponentUid
      );
      if (trend && dashOppAnalysis) {
        dashOppAnalysis.hidden = false;
        const head = el('div', 'dash-opp-analysis-head');
        head.append(el('span', 'dash-opp-analysis-title', 'Analisi avversario'));
        const dir = trend.delta == null ? 'flat' : trend.delta > 0 ? 'up' : trend.delta < 0 ? 'down' : 'flat';
        const trendWrap = el('span', 'opp-trend-badge');
        const trendLabel = trend.delta == null
          ? 'Andamento N/D'
          : trend.delta > 0
            ? `+${trend.delta} pos.`
            : trend.delta < 0
              ? `${trend.delta} pos.`
              : 'Stabile';
        trendWrap.append(createTrend3DSvg(dir), el('span', '', trendLabel));
        head.append(trendWrap);

        const kpiGrid = el('div', 'opp-kpi-grid');
        const kpis = [
          ['Pos.', `${trend.rank}°`],
          ['Pt H2H', String(trend.h2hPoints)],
          ['PF', String(trend.fantasyFor)],
          ['Media', trend.avgFantasy != null ? String(trend.avgFantasy) : '—']
        ];
        for (const [lbl, val] of kpis) {
          const box = el('div', 'opp-kpi');
          box.append(el('span', 'opp-kpi-lbl', lbl), el('strong', 'opp-kpi-val', val));
          kpiGrid.append(box);
        }

        const formRow = el('div', 'opp-form-row');
        if (trend.played > 0) {
          formRow.append(el('span', '', `Bilancio: ${trend.wins}V · ${trend.draws}N · ${trend.losses}S`));
          if (trend.recentForm.length) {
            const strip = el('span', 'opp-form-strip');
            for (const code of trend.recentForm) {
              const cls = code === 'V' ? 'is-v' : code === 'S' ? 'is-s' : 'is-p';
              strip.append(el('span', `opp-form-dot ${cls}`, code));
            }
            formRow.append(strip);
          }
        } else {
          formRow.append(el('span', '', 'Prima sfida · statistiche attive dopo la 1ª giornata convalidata'));
        }
        dashOppAnalysis.append(head, kpiGrid, formRow);
      }
      dashOpponentSub.textContent = selected.name ? `Lega ${selected.name} · tocca per aprire il calendario` : 'Tocca per aprire il calendario H2H';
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
  if (dashLastMatchOutcome) {
    if (!selected || !lastPlayed) {
      dashLastMatchOutcome.hidden = true;
      dashLastMatchOutcome.className = 'outcome-badge is-empty';
      dashLastMatchOutcome.textContent = '—';
    } else if (lastPlayed.isBye) {
      dashLastMatchOutcome.hidden = false;
      dashLastMatchOutcome.className = 'outcome-badge is-empty';
      dashLastMatchOutcome.textContent = 'Riposo';
    } else if (lastPlayed.myPoints != null && lastPlayed.oppPoints != null) {
      dashLastMatchOutcome.hidden = false;
      if (lastPlayed.myPoints > lastPlayed.oppPoints) {
        dashLastMatchOutcome.className = 'outcome-badge is-win';
        dashLastMatchOutcome.textContent = 'Vittoria';
      } else if (lastPlayed.myPoints < lastPlayed.oppPoints) {
        dashLastMatchOutcome.className = 'outcome-badge is-loss';
        dashLastMatchOutcome.textContent = 'Sconfitta';
      } else {
        dashLastMatchOutcome.className = 'outcome-badge is-draw';
        dashLastMatchOutcome.textContent = 'Pareggio';
      }
    } else {
      dashLastMatchOutcome.hidden = true;
    }
  }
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
      dashNextRealMatchSub.textContent = `Giornata ${nextReal.roundNumber} · ${formatRomeDateTimeLabel(nextReal.ms)}`;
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
    dashPrimaryCta.textContent = state.selectedLeagueLineupSaved ? 'Modifica formazione' : 'Entra in formazione';
    dashPrimaryCta.dataset.appTab = 'formazione';
  }

  // Sincronizza stato lega attiva per facilitare accesso al calendario H2H dal tab principale
  if (selected) {
    document.body.dataset.hasSelectedLeague = 'true';
    window.__ficupHasLeague = true;
  } else {
    delete document.body.dataset.hasSelectedLeague;
    window.__ficupHasLeague = false;
  }

  // Gestione visibilità e stato del blocco rapido Calcolo Giornata per il Super Admin
  const dashAdminQuickCard = $('dashAdminQuickCard');
  if (dashAdminQuickCard) {
    if (state.isSuperAdmin === true) {
      dashAdminQuickCard.hidden = false;
      const rId = currentRoundId();
      const isOpen = state.activeRound?.status === 'open';
      const badge = $('dashAdminRoundBadge');
      if (badge) {
        badge.textContent = rId ? `G${rId} · ${isOpen ? 'Aperta' : 'Da convalidare'}` : 'Super Admin';
      }
      const desc = $('dashAdminQuickDesc');
      if (desc) {
        desc.textContent = !rId
          ? 'Apri la prossima giornata o vai allo Step 6 per calcolare i punteggi ufficiali delle leghe.'
          : isOpen
            ? `Giornata ${rId} in corso: controlla i tabellini delle gare ufficiali Serie A prima di chiudere.`
            : `Giornata ${rId}: convalida gli eventi e premi «Calcola i punteggi» per chiudere la giornata e aggiornare le classifiche.`;
      }
      const btn = $('dashGoToCalculateBtn');
      if (btn) {
        btn.textContent = 'Centro Controllo Generale ›';
        btn.dataset.action = 'calculate';
      }
    } else {
      dashAdminQuickCard.hidden = true;
    }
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
          detachLeagueMembersListener();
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
          renderCustomCalendarActionButtons();
          updateFormationLeagueBanner();
          renderH2HViews();
          renderParticipantDashboard();
          renderClassificaHub();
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
    renderClassificaHub();
  }
}
function detachLeagueMembersListener() {
  if (typeof state.leagueMembersUnsub === 'function') {
    try {
      state.leagueMembersUnsub();
    } catch {
      // Ignora errori cleanup listener.
    }
  }
  state.leagueMembersUnsub = null;
  state.leagueMembersListenerId = null;
}
function subscribeLeagueMembers(leagueId) {
  if (!state.db || !leagueId) return;
  if (state.leagueMembersListenerId === leagueId && typeof state.leagueMembersUnsub === 'function') {
    return;
  }
  detachLeagueMembersListener();
  state.leagueMembersListenerId = leagueId;
  state.leagueMembersUnsub = onSnapshot(
    collection(state.db, 'fantasyLeagues', leagueId, 'members'),
    snapshot => {
      if (!state.selectedLeague || state.selectedLeague.id !== leagueId) return;
      const byUid = new Map();
      for (const item of snapshot.docs) {
        const uid = String(item.id || '');
        if (!uid || byUid.has(uid)) continue;
        byUid.set(uid, {uid, ...item.data()});
      }
      const nextMembers = [...byUid.values()];
      const prevMembers = state.selectedLeague.members || [];
      const prevSig = prevMembers.map(m => `${m.uid}:${m.role || ''}:${m.displayName || ''}`).sort().join('|');
      const nextSig = nextMembers.map(m => `${m.uid}:${m.role || ''}:${m.displayName || ''}`).sort().join('|');
      if (prevSig === nextSig) return;
      state.selectedLeague.members = nextMembers;
      const listIdx = state.leagues.findIndex(l => l.id === leagueId);
      if (listIdx !== -1) state.leagues[listIdx].members = nextMembers;
      state.selectedLeagueSchedule = buildActiveLeagueSchedule(
        state.selectedLeague,
        nextMembers,
        state.selectedLeagueScores,
        state.selectedLeagueAdjustments
      );
      updateLeagueSummaryMeta(state.selectedLeague);
      renderStandings(nextMembers, state.selectedLeagueScores, state.selectedLeagueAdjustments);
      renderH2HViews();
      renderLeagueParticipantsTab(state.selectedLeague);
      renderLeagueCompetitionTab(state.selectedLeague, state.selectedLeagueSchedule);
      renderLeagueCalendarTabSummary(state.selectedLeagueSchedule);
      renderLeagueManage();
      renderParticipantDashboard();
      renderClassificaHub();
    },
    () => {
      // Mantiene i dati gia caricati se il listener real-time incontra un errore di rete.
    }
  );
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
  renderCustomCalendarActionButtons();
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
  const memberByUid = new Map();
  for (const item of membersSnap.docs) {
    const uid = String(item.id || '');
    if (!uid || memberByUid.has(uid)) continue;
    memberByUid.set(uid, {uid, ...item.data()});
  }
  state.selectedLeague.members = [...memberByUid.values()];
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
  state.selectedLeagueSchedule = buildActiveLeagueSchedule(
    state.selectedLeague,
    state.selectedLeague.members,
    scores,
    adjustments
  );
  renderStandings(state.selectedLeague.members, scores, adjustments);
  renderH2HViews();
  renderLeagueParticipantsTab(state.selectedLeague);
  renderLeagueCompetitionTab(state.selectedLeague, state.selectedLeagueSchedule);
  renderLeagueCalendarTabSummary(state.selectedLeagueSchedule);
  setActiveLeagueTab(state.activeLeagueTab);
  renderCorrectionAudit(lineupCorrectionsSnap.docs, adjustmentsSnap.docs);
  renderLeagueManage();
  subscribeLeagueMembers(leagueId);
  await loadLeagueLineup(leagueId);
  await loadTrades();
  updateRoundForms();
  renderParticipantDashboard();
  renderClassificaHub();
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
    if (leagueCalPrevRoundBtn) leagueCalPrevRoundBtn.disabled = true;
    if (leagueCalNextRoundBtn) leagueCalNextRoundBtn.disabled = true;
    if (leagueCalStatus) leagueCalStatus.textContent = 'Seleziona una lega privata nella sezione Leghe.';
    return;
  }
  const rounds = schedule?.rounds || [];
  const phaseFilter = leagueCalPhaseFilter?.value || 'all';
  const phaseRounds = rounds.filter(r => phaseFilter === 'all' || r.leg === phaseFilter);
  const leagueKey = String(state.selectedLeague.id || '');
  let selectedRound = state.leagueCalSelectedRoundByLeague.get(leagueKey);
  const hasStoredRound = selectedRound === 'all' || phaseRounds.some(r => String(r.roundId) === String(selectedRound));
  if (!hasStoredRound) {
    const defaultRound = phaseRounds.find(r => r.status !== 'scored') || phaseRounds[phaseRounds.length - 1] || null;
    selectedRound = defaultRound ? String(defaultRound.roundId) : 'all';
    if (leagueKey) state.leagueCalSelectedRoundByLeague.set(leagueKey, selectedRound);
  }
  if (leagueCalRoundFilter) {
    leagueCalRoundFilter.replaceChildren(new Option('Tutte le giornate', 'all'));
    for (const r of phaseRounds) {
      leagueCalRoundFilter.add(new Option(`G${r.roundId} · H2H ${r.leg} (${r.officialLeg || r.leg})`, String(r.roundId)));
    }
    leagueCalRoundFilter.value = [...leagueCalRoundFilter.options].some(opt => opt.value === selectedRound)
      ? selectedRound
      : 'all';
  }
  const roundIdx = selectedRound === 'all'
    ? -1
    : phaseRounds.findIndex(r => String(r.roundId) === String(selectedRound));
  if (leagueCalPrevRoundBtn) {
    leagueCalPrevRoundBtn.disabled = !phaseRounds.length || selectedRound === 'all' || roundIdx <= 0;
  }
  if (leagueCalNextRoundBtn) {
    leagueCalNextRoundBtn.disabled = !phaseRounds.length || (selectedRound !== 'all' && (roundIdx === -1 || roundIdx >= phaseRounds.length - 1));
  }
  if ((schedule?.totalMembers || 0) < 2 || !rounds.length) {
    if (leagueCalPrevRoundBtn) leagueCalPrevRoundBtn.disabled = true;
    if (leagueCalNextRoundBtn) leagueCalNextRoundBtn.disabled = true;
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

  const roundFilter = leagueCalRoundFilter?.value || selectedRound || 'all';
  const visibleRounds = phaseRounds.filter(r => roundFilter === 'all' || String(r.roundId) === String(roundFilter));

  if (leagueCalStatus) {
    const cycleInfo = schedule.cycleLength ? `Ciclo A/R: ${schedule.cycleLength} giornate` : '';
    const activeLabel = visibleRounds.length === 1
      ? `Giornata ${visibleRounds[0].roundId} (${visibleRounds[0].leg}) · ${visibleRounds[0].matches.length} sfide`
      : `${visibleRounds.length} / ${rounds.length} giornate mostrate`;
    const cohortInfo = schedule.cohortsChanged ? ' · Nuovi ingressi attivi dalle giornate successive' : '';
    const capInfo = schedule.truncatedAtOfficialEnd ? ` · ${schedule.unscheduledCycleRounds} giornate oltre G26 non programmate` : '';
    leagueCalStatus.textContent = `${activeLabel}${cycleInfo ? ` · ${cycleInfo}` : ''}${cohortInfo}${capInfo}.`;
  }

  if (!visibleRounds.length) {
    leagueCalGrid.append(el('p', 'game-small-inline', 'Nessuna giornata corrisponde ai filtri selezionati.'));
    return;
  }

  for (const round of visibleRounds) {
    const group = el('section', 'h2h-round-group');
    const groupHead = el('div', 'h2h-round-group-head');
    const leftMeta = el('div', 'h2h-round-group-meta');
    const officialLeg = round.officialLeg || (round.officialRoundNumber && round.officialRoundNumber <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno');
    const skewedRoundTag = el('span', 'ed-skew-tag is-gold');
    skewedRoundTag.append(el('span', '', `Giornata ${round.roundId}`));
    leftMeta.append(skewedRoundTag);
    const subParts = [];
    if (round.officialRoundNumber) subParts.push(`Serie A (${officialLeg})`);
    if (round.cycleNumber > 1) subParts.push(`${round.cycleNumber}° Ciclo H2H`);
    subParts.push(`${round.cohortSize} squadre`);
    const kickoffRome = round.kickoffAt ? formatRomeDateTimeLabel(round.kickoffAt) : (round.officialKickoffRomeLabel || '');
    const cleanKickoff = kickoffRome ? kickoffRome.replace(/\s*\(Europe\/Rome\)/i, '') : '';
    if (cleanKickoff) subParts.push(`Kickoff ${cleanKickoff}`);
    leftMeta.append(el('span', 'h2h-round-group-sub', subParts.join(' · ')));

    const rightBadges = el('div', '');
    rightBadges.style.display = 'flex';
    rightBadges.style.gap = '6px';
    rightBadges.style.flexWrap = 'wrap';
    rightBadges.style.alignItems = 'center';
    rightBadges.append(el('span', `match-leg-pill${round.leg === 'Ritorno' ? ' is-ritorno' : ''}`, `H2H ${round.leg}`));
    const statusCls = round.status === 'scored' ? ' is-final' : round.status === 'pending_score' ? ' is-postponed' : '';
    rightBadges.append(el('span', `match-status${statusCls}`, h2hRoundStatusLabel(round.status)));
    groupHead.append(leftMeta, rightBadges);
    group.append(groupHead);

    if (round.isNewJoinEpoch) {
      group.append(el('div', 'h2h-epoch-note', `Nuovo ciclo A/R avviato dalla Giornata ${round.roundId} per includere i nuovi iscritti senza modificare le giornate precedenti.`));
    }

    const cardsGrid = el('div', 'matches-grid');
    for (const match of round.matches) {
      const involvesMe = match.homeUid === state.uid || match.awayUid === state.uid;
      const card = el('article', `match-card${involvesMe ? ' is-me' : ''}`);
      const top = el('div', 'match-card-top');
      const topLeft = cleanKickoff || `G${round.roundId} · Lega H2H`;
      const topBadges = el('div', '');
      topBadges.style.display = 'flex';
      topBadges.style.gap = '6px';
      topBadges.style.flexWrap = 'wrap';
      topBadges.style.alignItems = 'center';
      topBadges.append(el('span', `match-leg-pill${round.leg === 'Ritorno' ? ' is-ritorno' : ''}`, `G${round.roundId} · ${round.leg}`));
      topBadges.append(el('span', `match-status${statusCls}`, h2hRoundStatusLabel(round.status)));
      top.append(el('span', '', topLeft), topBadges);
      card.append(top);

      const board = el('div', 'match-scoreboard');
      const home = el('div', `match-team${match.winner === 'home' ? ' is-winner' : ''}`);
      const homeCrest = el('div', 'match-team-crest');
      if (match.homeUid === state.uid && activeTeamLogoUrl()) {
        renderTeamLogoInto(homeCrest, activeTeamLogoUrl(), match.homeName);
      } else {
        homeCrest.textContent = teamInitials(match.homeName);
      }
      home.append(homeCrest, el('strong', '', match.homeName));

      const scored = match.homePoints != null && match.awayPoints != null;
      const scoreBox = el('div', 'match-score', scored ? `${match.homePoints} - ${match.awayPoints}` : 'vs');

      const away = el('div', `match-team${match.winner === 'away' ? ' is-winner' : ''}`);
      const awayCrest = el('div', 'match-team-crest');
      if (match.awayUid === state.uid && activeTeamLogoUrl()) {
        renderTeamLogoInto(awayCrest, activeTeamLogoUrl(), match.awayName);
      } else {
        awayCrest.textContent = teamInitials(match.awayName);
      }
      away.append(awayCrest, el('strong', '', match.awayName));
      board.append(home, scoreBox, away);
      card.append(board);

      const meta = el('div', 'match-meta-row');
      meta.append(
        el('span', '', match.homeH2H != null ? `Casa: +${match.homeH2H} pt H2H` : 'Casa'),
        el('span', '', match.awayH2H != null ? `Trasferta: +${match.awayH2H} pt H2H` : 'Trasferta')
      );
      if (round.officialMatchTitle) meta.append(el('span', '', round.officialMatchTitle));
      card.append(meta);

      const footer = el('div', 'match-card-footer');
      footer.append(el('span', 'game-small-inline', scored ? 'Calcolo ufficiale confermato' : 'Scontro diretto H2H'));
      if (involvesMe && scored) {
        const myWinner = (match.homeUid === state.uid && match.winner === 'home') || (match.awayUid === state.uid && match.winner === 'away');
        const isDraw = match.winner === 'draw';
        const outcomeCls = myWinner ? 'is-win' : isDraw ? 'is-draw' : 'is-loss';
        const outcomeTxt = myWinner ? 'Vittoria' : isDraw ? 'Pareggio' : 'Sconfitta';
        footer.append(el('span', `outcome-badge ${outcomeCls}`, outcomeTxt));
      } else if (involvesMe) {
        footer.append(el('span', 'outcome-badge is-draw', 'La tua sfida'));
      }
      card.append(footer);
      cardsGrid.append(card);
    }

    if (round.byeName) {
      const byeCard = el('article', 'match-card is-bye');
      const top = el('div', 'match-card-top');
      top.append(el('span', '', `Giornata ${round.roundId}`), el('span', 'match-status', 'Turno di riposo'));
      const meta = el('div', 'match-meta-row');
      meta.append(
        el('strong', '', `Riposo automatico: ${round.byeName}`),
        el('span', '', round.status === 'scored' ? '0 pt H2H' : 'Numero dispari di squadre')
      );
      byeCard.append(top, meta);
      cardsGrid.append(byeCard);
    }
    group.append(cardsGrid);
    leagueCalGrid.append(group);
  }
}
function renderH2HViews() {
  const schedule = state.selectedLeagueSchedule;
  renderCustomCalendarActionButtons();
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
function resolveScoredRoundIds(schedule, roundsList, scores) {
  const nums = new Set();
  for (const r of schedule?.rounds || []) {
    if (r && r.status === 'scored' && r.roundNumber != null) nums.add(Number(r.roundNumber));
  }
  for (const r of roundsList || []) {
    if (r && r.scoringComplete === true && (r.id ?? r.roundId) != null) nums.add(Number(r.id ?? r.roundId));
  }
  for (const s of scores || []) {
    if (s && s.roundId != null) nums.add(Number(s.roundId));
  }
  return [...nums].filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
}
function buildClassificaRowCard({rank, uid, name, subText, scoreValue, scoreUnit, delta}) {
  const rankCls = rank === 1 ? ' is-rank-1' : rank === 2 ? ' is-rank-2' : rank === 3 ? ' is-rank-3' : '';
  const meCls = uid && uid === state.uid ? ' is-me' : '';
  const card = el('article', `classifica-row${rankCls}${meCls}`);
  const badge = el('div', 'classifica-rank-badge', String(rank));
  const avatar = el('div', 'classifica-avatar');
  if (uid && uid === state.uid && activeTeamLogoUrl()) {
    renderTeamLogoInto(avatar, activeTeamLogoUrl(), name);
  } else {
    avatar.textContent = teamInitials(name);
  }
  const info = el('div', 'classifica-info');
  info.append(el('strong', '', name || uid || 'Squadra'), el('span', '', subText || ''));
  const trendWrap = el('div', 'classifica-trend');
  trendWrap.append(createTrendPill(delta));
  const scoreBox = el('div', 'classifica-score-big');
  scoreBox.append(document.createTextNode(String(scoreValue)), el('small', '', scoreUnit || 'pt'));
  card.append(badge, avatar, info, trendWrap, scoreBox);
  return card;
}
function renderClassificaHub() {
  if (!classificaListBox || !classificaH2HBox || !classificaSerieABox) return;
  const activeLeagues = getActiveLeaguesList();
  const allLeagues = activeLeagues.length ? activeLeagues : (Array.isArray(state.leagues) ? state.leagues : []);
  if (classificaLeagueSelect) {
    classificaLeagueSelect.replaceChildren();
    if (allLeagues.length > 0) {
      for (const l of allLeagues) {
        const opt = new Option(
          isLeagueArchived(l) ? `${l.name || 'Lega'} (Archiviata)` : (l.name || 'Lega privata'),
          l.id
        );
        if (state.selectedLeague?.id === l.id) opt.selected = true;
        classificaLeagueSelect.add(opt);
      }
      classificaLeagueSelect.hidden = false;
      if (state.selectedLeague?.id) classificaLeagueSelect.value = state.selectedLeague.id;
    } else {
      classificaLeagueSelect.hidden = true;
    }
  }

  const allowedModes = new Set(['generale', 'h2h', 'giornata', 'serie-a']);
  const mode = allowedModes.has(state.classificaMode) ? state.classificaMode : 'generale';
  state.classificaMode = mode;

  if (classificaModeTabs) {
    classificaModeTabs.querySelectorAll('[data-classifica-mode]').forEach(btn => {
      const active = btn.dataset.classificaMode === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  if (classificaRoundWrap) classificaRoundWrap.hidden = mode !== 'giornata';
  classificaListBox.hidden = mode !== 'generale' && mode !== 'giornata';
  classificaH2HBox.hidden = mode !== 'h2h';
  classificaSerieABox.hidden = mode !== 'serie-a';
  if (mode !== 'serie-a') {
    classificaSerieABox.replaceChildren();
  }

  if (mode === 'serie-a') {
    const rows = resolveOfficialStandingsRows();
    classificaSerieABox.replaceChildren(buildOfficialStandingsElement(rows));
    if (classificaStatusNote) {
      classificaStatusNote.textContent = 'Classifica ufficiale Serie A Kinto 2026/27 (Divisione Calcio a 5, con priorità alle convalide ADMIN).';
    }
    return;
  }

  const selected = state.selectedLeague;
  const scores = state.selectedLeagueScores || [];
  const adjustments = state.selectedLeagueAdjustments || [];
  const schedule = state.selectedLeagueSchedule;
  const scoredRoundIds = resolveScoredRoundIds(schedule, state.roundsList, scores);

  if (mode === 'generale') {
    classificaListBox.replaceChildren();
    if (!state.uid) {
      classificaListBox.append(el('div', 'classifica-empty', 'Accedi al tuo account per consultare la classifica generale delle tue leghe, oppure seleziona Serie A sopra.'));
      if (classificaStatusNote) classificaStatusNote.textContent = 'La classifica Serie A reale è consultabile liberamente anche senza accesso.';
      return;
    }
    if (!selected) {
      classificaListBox.append(el('div', 'classifica-empty', 'Nessuna lega selezionata: crea o unisciti a una lega nella scheda Leghe.'));
      if (classificaStatusNote) classificaStatusNote.textContent = 'Le classifiche della lega compaiono appena sei iscritto almeno a una lega.';
      return;
    }
    const members = selected.members || [];
    const table = computeStandings(members, scores, adjustments, currentRoundId());
    if (!table.length) {
      classificaListBox.append(el('div', 'classifica-empty', 'Nessun partecipante caricato nella lega selezionata.'));
      return;
    }
    const prevRankMap = new Map();
    if (scoredRoundIds.length >= 2) {
      const prevMax = scoredRoundIds[scoredRoundIds.length - 2];
      const prevTable = computeStandings(
        members,
        scores.filter(s => Number(s?.roundId) <= prevMax),
        adjustments.filter(a => Number(a?.roundId) <= prevMax),
        String(prevMax)
      );
      prevTable.forEach((m, idx) => prevRankMap.set(m.uid, idx + 1));
    }
    table.forEach((member, idx) => {
      const rank = idx + 1;
      const prevRank = prevRankMap.get(member.uid);
      const delta = prevRank != null ? prevRank - rank : null;
      const subText = scoredRoundIds.length
        ? `${scoredRoundIds.length} ${scoredRoundIds.length === 1 ? 'giornata convalidata' : 'giornate convalidate'}`
        : 'In attesa del primo calcolo ufficiale';
      classificaListBox.append(buildClassificaRowCard({
        rank,
        uid: member.uid,
        name: member.displayName || member.uid,
        subText,
        scoreValue: member.totalPoints,
        scoreUnit: 'pt',
        delta
      }));
    });
    if (classificaStatusNote) {
      classificaStatusNote.textContent = `${selected.name || 'Lega privata'} · Classifica generale fantasy (punteggi cumulativi e rettifiche convalidate).`;
    }
    return;
  }

  if (mode === 'h2h') {
    classificaH2HBox.replaceChildren();
    if (!state.uid) {
      classificaH2HBox.append(el('div', 'classifica-empty', 'Accedi per consultare la classifica scontri diretti (H2H) della tua lega.'));
      if (classificaStatusNote) classificaStatusNote.textContent = 'Scontri diretti H2H: 3 punti vittoria, 1 pareggio, 0 sconfitta.';
      return;
    }
    if (!selected || (schedule?.totalMembers || 0) < 2 || !(schedule?.standings?.length)) {
      classificaH2HBox.append(el('div', 'classifica-empty', 'Servono almeno 2 partecipanti nella lega selezionata per calcolare la classifica H2H.'));
      if (classificaStatusNote) classificaStatusNote.textContent = 'Invita almeno un partecipante in Leghe per attivare gli scontri diretti A/R.';
      return;
    }
    const prevRankMap = new Map();
    const h2hScoredRounds = (schedule.rounds || []).filter(r => r && r.status === 'scored');
    if (h2hScoredRounds.length >= 2) {
      const prevMaxRound = Number(h2hScoredRounds[h2hScoredRounds.length - 2].roundNumber);
      const members = selected.members || [];
      const prevRounds = (state.roundsList || []).filter(r => Number(r?.id ?? r?.roundId) <= prevMaxRound);
      const prevScores = scores.filter(s => Number(s?.roundId) <= prevMaxRound);
      const prevAdjustments = adjustments.filter(a => Number(a?.roundId) <= prevMaxRound);
      const customCfg = loadCustomCalendarConfig(selected.id);
      const officialRounds = getMergedOfficialRoundsMetadata();
      let prevSchedule = null;
      if (customCfg && members.length >= 2) {
        const memberByUid = new Map(members.map(m => [String(m.uid), m]));
        const selectedMembers = customCfg.selectedUids.map(uid => memberByUid.get(uid)).filter(Boolean);
        if (selectedMembers.length >= 2) {
          prevSchedule = generateCustomBergerSchedule({
            league: selected,
            selectedMembers,
            rounds: prevRounds,
            scores: prevScores,
            adjustments: prevAdjustments,
            officialRounds,
            startRound: customCfg.startRound
          });
        }
      }
      if (!prevSchedule) {
        prevSchedule = generateLeagueH2HSchedule({
          league: selected,
          members,
          rounds: prevRounds,
          scores: prevScores,
          adjustments: prevAdjustments,
          officialRounds
        });
      }
      (prevSchedule?.standings || []).forEach((m, idx) => prevRankMap.set(m.uid, idx + 1));
    }
    schedule.standings.forEach((row, idx) => {
      const rank = idx + 1;
      const prevRank = prevRankMap.get(row.uid);
      const delta = prevRank != null ? prevRank - rank : null;
      const subText = `${row.played}G · ${row.wins}V ${row.draws}P ${row.losses}S · PF ${row.fantasyFor} · PS ${row.fantasyAgainst}`;
      classificaH2HBox.append(buildClassificaRowCard({
        rank,
        uid: row.uid,
        name: row.displayName || row.uid,
        subText,
        scoreValue: row.h2hPoints,
        scoreUnit: 'PT',
        delta
      }));
    });
    if (classificaStatusNote) {
      classificaStatusNote.textContent = `${selected.name || 'Lega privata'} · Classifica H2H (3 vittoria · 1 pareggio · 0 sconfitta).`;
    }
    return;
  }

  // mode === 'giornata'
  classificaListBox.replaceChildren();
  if (classificaRoundSelect) {
    classificaRoundSelect.replaceChildren();
    if (!scoredRoundIds.length) {
      classificaRoundSelect.add(new Option('Nessuna giornata convalidata', ''));
      classificaRoundSelect.disabled = true;
    } else {
      classificaRoundSelect.disabled = false;
      for (let i = scoredRoundIds.length - 1; i >= 0; i--) {
        const rn = scoredRoundIds[i];
        classificaRoundSelect.add(new Option(`Giornata ${rn}`, String(rn)));
      }
      const chosenValid = scoredRoundIds.some(n => String(n) === String(state.classificaRoundId));
      const targetId = chosenValid ? String(state.classificaRoundId) : String(scoredRoundIds[scoredRoundIds.length - 1]);
      state.classificaRoundId = targetId;
      classificaRoundSelect.value = targetId;
    }
  }
  if (!state.uid || !selected) {
    classificaListBox.append(el('div', 'classifica-empty', 'Accedi e seleziona una lega per consultare i punteggi parziali di ogni giornata.'));
    if (classificaStatusNote) classificaStatusNote.textContent = 'Punteggi per giornata basati esclusivamente sulle giornate convalidate.';
    return;
  }
  if (!scoredRoundIds.length) {
    classificaListBox.append(el('div', 'classifica-empty', 'Nessuna giornata convalidata ancora disponibile per questa lega.'));
    if (classificaStatusNote) classificaStatusNote.textContent = 'Appena la prima giornata sarà calcolata dall’ADMIN compariranno qui tutti i punteggi.';
    return;
  }
  const rId = String(state.classificaRoundId || scoredRoundIds[scoredRoundIds.length - 1]);
  const roundPtsByUid = new Map();
  for (const s of scores) {
    if (s && String(s.roundId) === rId && s.uid) {
      roundPtsByUid.set(s.uid, (roundPtsByUid.get(s.uid) || 0) + Number(s.points || 0));
    }
  }
  for (const a of adjustments) {
    if (a && String(a.roundId) === rId && a.uid) {
      roundPtsByUid.set(a.uid, (roundPtsByUid.get(a.uid) || 0) + Number(a.delta || 0));
    }
  }
  const roundRows = (selected.members || []).map(member => ({
    uid: member.uid,
    displayName: member.displayName || member.uid,
    points: roundPtsByUid.has(member.uid) ? roundPtsByUid.get(member.uid) : 0,
    hasEntry: roundPtsByUid.has(member.uid)
  })).sort((a, b) => (b.points - a.points) || String(a.displayName).localeCompare(String(b.displayName), 'it'));
  roundRows.forEach((row, idx) => {
    classificaListBox.append(buildClassificaRowCard({
      rank: idx + 1,
      uid: row.uid,
      name: row.displayName,
      subText: `Giornata ${rId}${row.hasEntry ? ' · Convalidata' : ' · Nessuna formazione conteggiata'}`,
      scoreValue: row.points,
      scoreUnit: 'pt',
      delta: null
    }));
  });
  if (classificaStatusNote) {
    classificaStatusNote.textContent = `${selected.name || 'Lega privata'} · Punteggi ufficiali della Giornata ${rId}.`;
  }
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
  const saveState = evaluateLineupSaveState();
  const editable = saveState.canEdit;
  weekCaptain.disabled = !editable || starters.length !== RULES.starters;
  if ($('gameSubmitLineup')) {
    $('gameSubmitLineup').disabled = !saveState.canSave;
    $('gameSubmitLineup').title = saveState.canSave ? '' : (saveState.reason || saveState.label);
  }
  updatePitchReadonlyBanner();
  syncLineupMainStatus();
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
function resolveWeeklyPitchSurface(nowMs = Date.now()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(nowMs));
    const year = Number(parts.find(p => p.type === 'year')?.value || 2026);
    const month = Number(parts.find(p => p.type === 'month')?.value || 1);
    const day = Number(parts.find(p => p.type === 'day')?.value || 1);
    const dayUtcMs = Date.UTC(year, month - 1, day);
    const refMondayMs = Date.UTC(2026, 0, 5);
    const weekIndex = Math.floor((dayUtcMs - refMondayMs) / 604800000);
    return Math.abs(weekIndex) % 2 === 1 ? 'parquet' : 'navy';
  } catch {
    const weekIndex = Math.floor(nowMs / 604800000);
    return Math.abs(weekIndex) % 2 === 1 ? 'parquet' : 'navy';
  }
}
function renderPitchLineup() {
  if (futsalPitch) {
    const surface = resolveWeeklyPitchSurface();
    futsalPitch.classList.toggle('is-parquet', surface === 'parquet');
    futsalPitch.dataset.pitchSurface = surface;
  }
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
    const nextTarget = resolveCountdownTarget();
    state.selectedLeagueLineupSaved = null;
    $('gameRoundStatus').textContent = nextTarget
      ? nextTarget.sub
      : 'Prossimo incontro in aggiornamento dal calendario ufficiale Serie A.';
    state.weekStarters = state.lineup.starterIds.filter(pid => state.roster.includes(pid));
    state.weekCaptain = state.lineup.captainId;
    state.selectedBenchId = null;
    if (lineupForm) lineupForm.hidden = false;
    lineupFeedback.textContent = !state.rosterComplete
      ? 'Completa e salva prima la rosa da 10 giocatori.'
      : nextTarget
        ? `${nextTarget.label} · ${nextTarget.sub}.`
        : 'Prossimo incontro in aggiornamento dal calendario ufficiale Serie A.';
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
function resolveOfficialStandingsRows() {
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
  if (hasAdminFinalOverride) return computeOfficialStandingsFromMatches(allMerged, teams);
  if (state.serieAOverview?.standings?.length) return state.serieAOverview.standings;
  if (serieASnapshot?.standings?.length) return serieASnapshot.standings;
  return computeOfficialStandingsFromMatches(allMerged, teams);
}
function buildOfficialStandingsElement(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return el('p', 'game-small-inline', 'Classifica ufficiale non disponibile.');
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
  return table;
}
function renderOfficialStandings() {
  let hasAdminFinalOverride = false;
  for (let r = 1; r <= SERIE_A_TOTAL_ROUNDS; r++) {
    for (const m of getMergedRoundMatches(r)) {
      if (m.isAdminOverride && m.status === 'final') {
        hasAdminFinalOverride = true;
        break;
      }
    }
    if (hasAdminFinalOverride) break;
  }
  const rows = resolveOfficialStandingsRows();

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

  if (officialStandingsContainer) {
    officialStandingsContainer.replaceChildren(buildOfficialStandingsElement(rows));
  }
  renderClassificaHub();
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
  if (state.activeRound?.source === 'serie-a-auto-calendar' || !state.rawFirestoreCurrentRound || state.rawFirestoreCurrentRound.status !== 'open') {
    applyActiveRoundData(state.rawFirestoreCurrentRound);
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
  if (!state.isAdmin) throw new Error('Solo il Super Admin della piattaforma può inserire o convalidare partite ufficiali.');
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
  if (!state.isAdmin) throw new Error('Operazione riservata al Super Admin della piattaforma.');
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
    reason, sourceUrl, createdBy: state.email || state.uid, createdAt: serverTimestamp()
  });
  $('lineupCorrectionFeedback').textContent = 'Rettifica formazione registrata in modo append-only; la formazione e i punteggi originali restano invariati.';
  flash('Rettifica storica registrata.');
  if (state.selectedLeague?.id === leagueId) await openLeague(leagueId);
}
async function recordScoreAdjustment(event) {
  event.preventDefault();
  if (!state.isAdmin) throw new Error('Operazione riservata al Super Admin della piattaforma.');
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
    uid, roundId, delta, reason, sourceUrl, createdBy: state.email || state.uid, createdAt: serverTimestamp()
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
    await loadServerAccess();
    if (state.isAdmin) {
      await loadAdminCorrectionOptions();
      void loadAdminOverview();
    }
    syncAdminAccessVisibility();
    setStatus(`Accesso effettuato come ${state.displayName || state.email || state.uid}${state.isSuperAdmin ? ' · Super Admin piattaforma' : ''}.`);
  } catch (error) {
    setStatus(`Caricamento non riuscito: ${error?.message || 'verifica Firebase e riprova.'}`, true);
  } finally {
    state.loading = false;
    renderRoster();
    updateRoundForms();
    renderParticipantDashboard();
    syncAdminAccessVisibility();
    window.dispatchEvent(new CustomEvent('futsal-boot-ready'));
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
    const round = resolveSparkCalendarRound(Date.now(), {
      firestoreCurrent: roundSnap.exists() ? roundSnap.data() : null
    });
    if (!round || round.status !== 'open') throw new Error('Non c’è una giornata aperta: il mercato è chiuso.');
    const kickoffMs = parseKickoffTimestampMs(round.kickoffAt);
    if (kickoffMs == null || kickoffMs <= Date.now()) {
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
  const isOwner = league && myLeagueRole(league) === 'owner';
  if (!league || (!isOwner && !state.isSuperAdmin)) throw new Error('Solo il proprietario della lega o il Super Admin può modificarne il nome.');
  if (isLeagueArchived(league)) throw new Error('La lega è archiviata in sola lettura: ripristinala prima di modificarne il nome.');
  const nextName = String(renameLeagueInput?.value || '').trim();
  if (!nextName || nextName.length > 40) throw new Error('Il nome della lega deve contenere da 1 a 40 caratteri.');
  if (nextName === league.name) return flash('Il nome della lega è già questo.');
  const reason = currentOwnerReason('Aggiornamento nome lega');
  if (!isOwner) throw new Error('Solo il proprietario della lega può rinominarla.');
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
  const isOwner = league && myLeagueRole(league) === 'owner';
  if (!league || (!isOwner && !state.isSuperAdmin)) throw new Error('Solo il proprietario della lega o il Super Admin può nominare o revocare gli Admin di lega.');
  if (isLeagueArchived(league)) throw new Error('La lega è archiviata in sola lettura: ripristinala prima di modificare i ruoli.');
  if (!targetUid || targetUid === state.uid || targetUid === league.ownerUid) throw new Error('Non puoi modificare il ruolo del proprietario.');
  if (nextRole !== 'admin' && nextRole !== 'member') throw new Error('Ruolo non valido.');
  const member = league.members?.find(person => person.uid === targetUid);
  if (!member) throw new Error('Partecipante non trovato in questa lega.');
  const prevRole = memberRole(member, league);
  if (prevRole === nextRole) return;
  const action = nextRole === 'admin' ? 'promote_admin' : 'demote_admin';
  const reason = currentOwnerReason(nextRole === 'admin'
    ? 'Nomina ad Admin di questa lega'
    : 'Revoca ruolo Admin di questa lega');
  if (!isOwner) throw new Error('Solo il proprietario della lega può modificare i ruoli dei partecipanti.');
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
  flash(nextRole === 'admin' ? `${member.displayName || targetUid} nominato Admin di lega.` : `${member.displayName || targetUid} riportato a partecipante.`);
}
async function removeLeagueMember(targetUid) {
  const league = state.selectedLeague;
  const isOwner = league && myLeagueRole(league) === 'owner';
  if (!league || !isOwner) throw new Error('Solo il proprietario della lega può rimuovere partecipanti.');
  if (isLeagueArchived(league)) throw new Error('La lega è archiviata in sola lettura: ripristinala prima di rimuovere partecipanti.');
  if (!targetUid || targetUid === state.uid || targetUid === league.ownerUid) throw new Error('Il proprietario non può rimuovere se stesso.');
  const member = league.members?.find(person => person.uid === targetUid);
  if (!member) throw new Error('Partecipante non trovato in questa lega.');
  const prevRole = memberRole(member, league);
  const reason = currentOwnerReason('Rimozione partecipante dalla lega');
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
    if (!currentRoundId()) {
      throw new Error('Nessuna giornata fantasy aperta su Firebase: la prossima giornata verrà aperta automaticamente dal sistema.');
    }
    if (!marketOpen()) {
      const reason = state.activeRound?.status !== 'open'
        ? `La giornata ${currentRoundId()} è chiusa: in attesa dell’apertura automatica della prossima giornata.`
        : `Il termine della giornata ${currentRoundId()} è già scaduto (${formatRomeDateTimeLabel(roundKickoff())}).`;
      throw new Error(reason);
    }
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
    syncLineupMainStatus();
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
  if (!state.isAdmin) throw new Error('Operazione riservata al Super Admin della piattaforma.');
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
  if (!state.isAdmin) throw new Error('Operazione riservata al Super Admin della piattaforma.');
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
    const data = {roundId, kickoffAt, status: 'open', adminEmail: state.email || state.uid, scoringComplete: false, updatedAt: serverTimestamp()};
    transaction.set(roundRef, {...data, createdAt: serverTimestamp()});
    transaction.set(currentRef, data);
  });
  state.activeRound = {roundId, kickoffAt, status: 'open', adminEmail: state.email || state.uid, scoringComplete: false};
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
    playerId, type, sourceUrl, createdBy: state.email || state.uid, createdAt: serverTimestamp()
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
  batch.update(roundRef, {status: 'closed', closedBy: state.email || state.uid, closedAt: serverTimestamp()});
  batch.update(currentRef, {status: 'closed', closedBy: state.email || state.uid, closedAt: serverTimestamp()});
  await batch.commit();
  state.activeRound.status = 'closed';
  adminStatus.textContent = `Giornata ${currentRoundId()} convalidata e chiusa.`;
  await loadActiveRound();
  await loadAdminEvents();
  if (state.selectedLeague) await openLeague(state.selectedLeague.id);
}
async function calculateAllScores() {
  if (!state.isAdmin) throw new Error('Operazione riservata al Super Admin della piattaforma.');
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
        calculatedBy: state.email || state.uid, updatedAt: serverTimestamp()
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
  if (!state.isAdmin) throw new Error('Operazione riservata al Super Admin della piattaforma.');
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
// Nessun flusso di verifica email richiesto per i privilegi amministrativi.
function runAction(promise) {
  promise.catch(error => {
    const message = error?.message || 'Operazione non riuscita. Verifica la connessione e riprova.';
    setStatus(message, true);
    flash(message, true);
  });
}

function setReleaseModalError(message = '') {
  if (!marketReleaseModalError) return;
  marketReleaseModalError.textContent = message;
  marketReleaseModalError.hidden = !message;
}
function closeMarketReleaseModal(force = false) {
  if (state.releasingPlayer && !force) return;
  state.pendingReleaseConfirmId = null;
  state.pendingReleaseFromRoster = false;
  setReleaseModalError('');
  if (marketReleaseConfirmBtn) {
    marketReleaseConfirmBtn.disabled = false;
    marketReleaseConfirmBtn.textContent = 'Conferma svincolo';
  }
  if (marketReleaseCancelBtn) marketReleaseCancelBtn.disabled = false;
  if (marketReleaseCloseBtn) marketReleaseCloseBtn.disabled = false;
  if (marketReleaseModal) marketReleaseModal.hidden = true;
}
function openMarketReleaseModal(playerId, options = {}) {
  if (!playerId || state.loading || state.releasingPlayer) return;
  const player = state.playersById.get(playerId);
  if (!player) return;
  const ids = state.rosterComplete ? state.roster : state.draftRoster;
  if (!ids.includes(playerId)) return;
  if (state.rosterComplete && !canReleaseOfficialPlayer()) {
    return flash('Il mercato è chiuso o hai già usato i 3 cambi di giornata.', true);
  }
  if (!marketReleaseModal) {
    return;
  }

  const priceOut = playerPrice(player);
  const summary = rosterSummary(ids, state.playersById, playerPrice);
  const pendingBuy = state.rosterComplete && state.pendingBuyId ? state.playersById.get(state.pendingBuyId) : null;
  const afterCredits = pendingBuy
    ? summary.remaining + priceOut - playerPrice(pendingBuy)
    : summary.remaining + priceOut;

  state.pendingReleaseConfirmId = playerId;
  state.pendingReleaseFromRoster = Boolean(options.fromRoster);
  setReleaseModalError('');

  if (marketReleaseModalTitle) {
    marketReleaseModalTitle.textContent = `Vuoi davvero svincolare ${player.name}?`;
  }
  if (marketReleaseModalAvatar) {
    marketReleaseModalAvatar.replaceChildren(createPlayerAvatarElement(player, 'list'));
  }
  if (marketReleaseModalName) marketReleaseModalName.textContent = player.name;
  if (marketReleaseModalMeta) {
    marketReleaseModalMeta.textContent = `${player.teamName} · ${roleLongLabel(player)} (${roleLabel(player)})`;
  }
  if (marketReleaseModalRecovered) {
    marketReleaseModalRecovered.textContent = `+${priceOut} cr`;
  }
  if (marketReleaseModalAfterLabel) {
    marketReleaseModalAfterLabel.textContent = pendingBuy
      ? `Dopo cambio con ${pendingBuy.name}`
      : 'Disponibili dopo svincolo';
  }
  if (marketReleaseModalAfter) {
    marketReleaseModalAfter.textContent = `${afterCredits} cr`;
  }
  if (marketReleaseModalNote) {
    if (!state.rosterComplete) {
      marketReleaseModalNote.className = 'release-modal-note is-neutral';
      marketReleaseModalNote.textContent = 'Il giocatore verrà rimosso dalla tua bozza e i crediti saranno subito disponibili per un nuovo acquisto.';
    } else if (pendingBuy) {
      const candidateIds = state.roster.filter(id => id !== playerId).concat(pendingBuy.id);
      const valid = validateRoster(candidateIds, state.playersById, playerPrice, {requireComplete: true});
      marketReleaseModalNote.className = valid.ok ? 'release-modal-note is-neutral' : 'release-modal-note';
      marketReleaseModalNote.textContent = valid.ok
        ? `Confermando completi subito la sostituzione: dentro ${pendingBuy.name} (-${playerPrice(pendingBuy)} cr), usando 1 dei ${RULES.maxTransfers} cambi di giornata.`
        : valid.message;
      if (!valid.ok) {
        setReleaseModalError(valid.message);
      }
    } else {
      const used = Math.min(state.transferCount, RULES.maxTransfers);
      marketReleaseModalNote.className = 'release-modal-note';
      marketReleaseModalNote.textContent = `Lo slot e i ${priceOut} cr verranno liberati per scegliere un sostituto ${roleLongLabel(player)}. Il cambio (${used}/${RULES.maxTransfers} usati) sarà scalato alla conferma del nuovo acquisto.`;
    }
  }
  if (marketReleaseConfirmBtn) {
    const blockedByValidation = Boolean(
      state.rosterComplete &&
      pendingBuy &&
      !validateRoster(state.roster.filter(id => id !== playerId).concat(pendingBuy.id), state.playersById, playerPrice, {requireComplete: true}).ok
    );
    marketReleaseConfirmBtn.disabled = blockedByValidation;
    marketReleaseConfirmBtn.textContent = 'Conferma svincolo';
  }
  if (marketReleaseCancelBtn) marketReleaseCancelBtn.disabled = false;
  if (marketReleaseCloseBtn) marketReleaseCloseBtn.disabled = false;

  marketReleaseModal.hidden = false;
  marketReleaseCancelBtn?.focus?.();
}
function executeMarketTransfer(outgoingId, incomingId) {
  if (!outgoingId || !incomingId || state.loading || state.releasingPlayer) return Promise.resolve(false);
  const outPlayer = state.playersById.get(outgoingId);
  const inPlayer = state.playersById.get(incomingId);
  state.loading = true;
  state.releasingPlayer = true;
  renderRoster();
  return performMarketSwap(outgoingId, incomingId)
    .then(() => {
      state.pendingReleaseId = null;
      state.pendingBuyId = null;
      flash(`Acquisto completato: dentro ${inPlayer?.name || incomingId} al posto di ${outPlayer?.name || outgoingId}.`);
      return true;
    })
    .catch(error => {
      const message = error?.message || 'Operazione non riuscita. Verifica la connessione e riprova.';
      setStatus(message, true);
      flash(message, true);
      return false;
    })
    .finally(() => {
      state.releasingPlayer = false;
      state.loading = false;
      renderRoster();
    });
}
function confirmMarketRelease() {
  if (state.releasingPlayer || state.loading) return;
  const playerId = state.pendingReleaseConfirmId;
  if (!playerId) return closeMarketReleaseModal(true);
  const player = state.playersById.get(playerId);
  const fromRoster = state.pendingReleaseFromRoster;

  if (!state.rosterComplete) {
    if (!state.draftRoster.includes(playerId)) {
      closeMarketReleaseModal(true);
      return;
    }
    state.releasingPlayer = true;
    if (marketReleaseConfirmBtn) {
      marketReleaseConfirmBtn.disabled = true;
      marketReleaseConfirmBtn.textContent = 'Svincolo…';
    }
    if (marketReleaseCancelBtn) marketReleaseCancelBtn.disabled = true;
    if (marketReleaseCloseBtn) marketReleaseCloseBtn.disabled = true;
    try {
      const recovered = player ? playerPrice(player) : 0;
      state.draftRoster = state.draftRoster.filter(id => id !== playerId);
      state.confirmClearDraft = false;
      if (isLocalTeamActive()) persistCurrentLocalDraft();
      const afterSummary = rosterSummary(state.draftRoster, state.playersById, playerPrice);
      state.releasingPlayer = false;
      closeMarketReleaseModal(true);
      renderRoster();
      flash(`${player?.name || 'Giocatore'} svincolato (+${recovered} cr · disponibili ${afterSummary.remaining} cr).`);
    } catch (error) {
      state.releasingPlayer = false;
      setReleaseModalError(error?.message || 'Errore durante lo svincolo.');
      if (marketReleaseConfirmBtn) {
        marketReleaseConfirmBtn.disabled = false;
        marketReleaseConfirmBtn.textContent = 'Conferma svincolo';
      }
      if (marketReleaseCancelBtn) marketReleaseCancelBtn.disabled = false;
      if (marketReleaseCloseBtn) marketReleaseCloseBtn.disabled = false;
    }
    return;
  }

  if (!state.roster.includes(playerId)) {
    closeMarketReleaseModal(true);
    return;
  }
  if (!canReleaseOfficialPlayer()) {
    closeMarketReleaseModal(true);
    return flash('Il mercato è chiuso o hai già usato i 3 cambi di giornata.', true);
  }
  if (state.pendingBuyId) {
    const incomingId = state.pendingBuyId;
    if (marketReleaseConfirmBtn) {
      marketReleaseConfirmBtn.disabled = true;
      marketReleaseConfirmBtn.textContent = 'Operazione in corso…';
    }
    if (marketReleaseCancelBtn) marketReleaseCancelBtn.disabled = true;
    if (marketReleaseCloseBtn) marketReleaseCloseBtn.disabled = true;
    executeMarketTransfer(playerId, incomingId).then(ok => {
      if (ok) {
        closeMarketReleaseModal(true);
      } else {
        setReleaseModalError('Impossibile completare lo svincolo con sostituzione. Riprova.');
        if (marketReleaseConfirmBtn) {
          marketReleaseConfirmBtn.disabled = false;
          marketReleaseConfirmBtn.textContent = 'Conferma svincolo';
        }
        if (marketReleaseCancelBtn) marketReleaseCancelBtn.disabled = false;
        if (marketReleaseCloseBtn) marketReleaseCloseBtn.disabled = false;
      }
    });
    return;
  }

  const recovered = player ? playerPrice(player) : 0;
  const afterSummary = rosterSummary(state.roster, state.playersById, playerPrice);
  const available = afterSummary.remaining + recovered;
  state.pendingReleaseId = playerId;
  state.pendingBuyId = null;
  closeMarketReleaseModal(true);
  if (fromRoster) {
    document.querySelector('[data-app-tab="mercato"]')?.click();
  }
  renderRoster();
  flash(`${player?.name || 'Giocatore'} svincolato (+${recovered} cr · disponibili ${available} cr): ora premi Acquista sul nuovo giocatore.`);
}
function handleMarketReleaseAction(playerId, options = {}) {
  openMarketReleaseModal(playerId, options);
}
function handleMarketBuyAction(playerId) {
  if (!playerId || state.loading || state.releasingPlayer) return;
  if (!state.rosterComplete) {
    if (state.draftRoster.includes(playerId)) return;
    const result = validateRoster([...state.draftRoster, playerId], state.playersById, playerPrice);
    if (!result.ok) return flash(result.message, true);
    state.draftRoster = [...state.draftRoster, playerId];
    state.confirmClearDraft = false;
    if (isLocalTeamActive()) persistCurrentLocalDraft();
    renderRoster();
    return;
  }
  if (!canReleaseOfficialPlayer()) {
    return flash('Il mercato è chiuso o hai già usato i 3 cambi di giornata.', true);
  }
  if (state.pendingReleaseId) {
    executeMarketTransfer(state.pendingReleaseId, playerId);
    return;
  }
  const player = state.playersById.get(playerId);
  state.pendingBuyId = playerId;
  renderRoster();
  if (marketSquadSection) {
    marketSquadSection.scrollIntoView({behavior: 'smooth', block: 'nearest'});
  }
  flash(`Hai scelto ${player?.name || 'il giocatore'}: clicca Svincola su chi vuoi cedere dalla tua rosa.`);
}

// --- Event listeners ---
if (marketReleaseConfirmBtn) marketReleaseConfirmBtn.addEventListener('click', confirmMarketRelease);
if (marketReleaseCancelBtn) marketReleaseCancelBtn.addEventListener('click', () => closeMarketReleaseModal());
if (marketReleaseCloseBtn) marketReleaseCloseBtn.addEventListener('click', () => closeMarketReleaseModal());
if (marketReleaseModal) {
  marketReleaseModal.addEventListener('click', event => {
    if (event.target === marketReleaseModal) closeMarketReleaseModal();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !marketReleaseModal.hidden) closeMarketReleaseModal();
  });
}

searchBox.addEventListener('input', () => { renderLimit = 30; renderPlayerPicker(); });
teamFilter.addEventListener('change', () => { renderLimit = 30; renderPlayerPicker(); });
if (roleFilter) roleFilter.addEventListener('change', () => { renderLimit = 30; renderPlayerPicker(); });
if (marketRoleTabs) {
  marketRoleTabs.addEventListener('click', event => {
    const tab = targetElement(event)?.closest('[data-market-role]');
    if (!tab || !roleFilter) return;
    roleFilter.value = tab.dataset.marketRole || '';
    renderLimit = 30;
    renderPlayerPicker();
  });
}
moreButton.addEventListener('click', () => { renderLimit += 30; renderPlayerPicker(); });

if (marketSquadList) {
  marketSquadList.addEventListener('click', event => {
    const elNode = targetElement(event);
    const cancelBtn = elNode?.closest('[data-market-cancel-release]');
    if (cancelBtn && !state.loading && !state.releasingPlayer) {
      state.pendingReleaseId = null;
      renderRoster();
      return;
    }
    const releaseBtn = elNode?.closest('[data-market-release]');
    if (releaseBtn) handleMarketReleaseAction(releaseBtn.dataset.marketRelease);
  });
}
if (marketFilterRoleBtn) {
  marketFilterRoleBtn.addEventListener('click', () => {
    const roleTarget = marketFilterRoleBtn.dataset.filterRoleTarget || '';
    if (roleFilter) {
      roleFilter.value = roleTarget;
      renderLimit = 30;
      renderPlayerPicker();
      playerGrid.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  });
}
if (marketCancelPendingBtn) {
  marketCancelPendingBtn.addEventListener('click', () => {
    if (state.releasingPlayer || state.loading) return;
    state.pendingReleaseId = null;
    state.pendingBuyId = null;
    renderRoster();
  });
}

playerGrid.addEventListener('click', event => {
  const elNode = targetElement(event);
  if (!elNode || state.loading || state.releasingPlayer) return;
  const cancelBtn = elNode.closest('[data-market-cancel-release]');
  if (cancelBtn) {
    state.pendingReleaseId = null;
    renderRoster();
    return;
  }
  const releaseBtn = elNode.closest('[data-market-release]');
  if (releaseBtn) {
    handleMarketReleaseAction(releaseBtn.dataset.marketRelease);
    return;
  }
  const buyBtn = elNode.closest('[data-add-roster-player]');
  if (buyBtn) handleMarketBuyAction(buyBtn.dataset.addRosterPlayer);
});

rosterList.addEventListener('click', event => {
  const button = targetElement(event)?.closest('[data-remove-roster-player]');
  if (!button || state.loading || state.releasingPlayer) return;
  const playerId = button.dataset.removeRosterPlayer;
  handleMarketReleaseAction(playerId, {fromRoster: true});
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
    triggerSwapAnim(matchesGrid);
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
      triggerSwapAnim(matchesGrid);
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
      triggerSwapAnim(matchesGrid);
      runAction(loadMatchesForRound(state.selectedMatchesRound));
    }
  });
}
if (matchesPhaseFilter) {
  matchesPhaseFilter.addEventListener('change', () => {
    state.matchesPhaseFilter = matchesPhaseFilter.value || 'all';
    const prev = state.selectedMatchesRound;
    populateMatchesRoundSelect();
    triggerSwapAnim(matchesGrid);
    if (state.selectedMatchesRound !== prev) {
      runAction(loadMatchesForRound(state.selectedMatchesRound));
    }
  });
}
if (matchesStatusFilter) {
  matchesStatusFilter.addEventListener('change', () => {
    state.matchesStatusFilter = matchesStatusFilter.value || 'all';
    renderMatchesSection();
    triggerSwapAnim(matchesGrid);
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

function stepLeagueCalendarRound(delta) {
  const rounds = state.selectedLeagueSchedule?.rounds || [];
  const phaseFilter = leagueCalPhaseFilter?.value || 'all';
  const phaseRounds = rounds.filter(r => phaseFilter === 'all' || r.leg === phaseFilter);
  if (!phaseRounds.length || !state.selectedLeague) return;
  const leagueKey = String(state.selectedLeague.id || '');
  const current = leagueCalRoundFilter?.value || 'all';
  let nextIdx = 0;
  if (current === 'all') {
    nextIdx = delta > 0 ? 0 : phaseRounds.length - 1;
  } else {
    const curIdx = phaseRounds.findIndex(r => String(r.roundId) === String(current));
    if (curIdx === -1) nextIdx = 0;
    else nextIdx = Math.min(phaseRounds.length - 1, Math.max(0, curIdx + delta));
  }
  const nextId = String(phaseRounds[nextIdx].roundId);
  if (leagueKey) state.leagueCalSelectedRoundByLeague.set(leagueKey, nextId);
  if (leagueCalRoundFilter) leagueCalRoundFilter.value = nextId;
  renderLeagueH2HCalendar(state.selectedLeagueSchedule);
  triggerSwapAnim(leagueCalGrid);
}
if (leagueCalPrevRoundBtn) {
  leagueCalPrevRoundBtn.addEventListener('click', () => stepLeagueCalendarRound(-1));
}
if (leagueCalNextRoundBtn) {
  leagueCalNextRoundBtn.addEventListener('click', () => stepLeagueCalendarRound(1));
}
if (leagueCalPhaseFilter) {
  leagueCalPhaseFilter.addEventListener('change', () => {
    const rounds = state.selectedLeagueSchedule?.rounds || [];
    const phaseFilter = leagueCalPhaseFilter.value || 'all';
    const phaseRounds = rounds.filter(r => phaseFilter === 'all' || r.leg === phaseFilter);
    const leagueKey = String(state.selectedLeague?.id || '');
    if (leagueKey && phaseRounds.length) {
      const current = state.leagueCalSelectedRoundByLeague.get(leagueKey);
      if (current !== 'all' && !phaseRounds.some(r => String(r.roundId) === String(current))) {
        const defaultRound = phaseRounds.find(r => r.status !== 'scored') || phaseRounds[0];
        state.leagueCalSelectedRoundByLeague.set(leagueKey, String(defaultRound.roundId));
      }
    }
    renderLeagueH2HCalendar(state.selectedLeagueSchedule);
    triggerSwapAnim(leagueCalGrid);
  });
}
if (leagueCalRoundFilter) {
  leagueCalRoundFilter.addEventListener('change', () => {
    const leagueKey = String(state.selectedLeague?.id || '');
    if (leagueKey) state.leagueCalSelectedRoundByLeague.set(leagueKey, leagueCalRoundFilter.value || 'all');
    renderLeagueH2HCalendar(state.selectedLeagueSchedule);
    triggerSwapAnim(leagueCalGrid);
  });
}
if (classificaLeagueSelect) {
  classificaLeagueSelect.addEventListener('change', () => {
    const nextId = classificaLeagueSelect.value;
    if (nextId && nextId !== state.selectedLeague?.id) {
      setSavedLeagueId(nextId);
      runAction(openLeague(nextId));
    }
  });
}
if (classificaModeTabs) {
  classificaModeTabs.addEventListener('click', event => {
    const btn = targetElement(event)?.closest('[data-classifica-mode]');
    if (!btn) return;
    state.classificaMode = btn.dataset.classificaMode || 'generale';
    renderClassificaHub();
  });
}
if (classificaRoundSelect) {
  classificaRoundSelect.addEventListener('change', () => {
    state.classificaRoundId = classificaRoundSelect.value || '';
    renderClassificaHub();
    triggerSwapAnim(classificaListBox);
  });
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
if (refreshLeagueParticipantsBtn) {
  refreshLeagueParticipantsBtn.addEventListener('click', () => {
    if (!state.selectedLeague?.id) return;
    runAction(openLeague(state.selectedLeague.id).then(() => flash('Elenco partecipanti aggiornato.')));
  });
}
if (openCustomCalendarBtn) {
  openCustomCalendarBtn.addEventListener('click', openCustomCalendarModal);
}
if (leagueTabCreateCalBtn) {
  leagueTabCreateCalBtn.addEventListener('click', openCustomCalendarModal);
}
if (resetCustomCalendarBtn) {
  resetCustomCalendarBtn.addEventListener('click', resetCustomCalendarToAuto);
}
if (customCalCloseBtn) customCalCloseBtn.addEventListener('click', closeCustomCalendarModal);
if (customCalCancelBtn) customCalCancelBtn.addEventListener('click', closeCustomCalendarModal);
if (customCalendarModal) {
  customCalendarModal.addEventListener('click', event => {
    if (event.target === customCalendarModal) closeCustomCalendarModal();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !customCalendarModal.hidden) closeCustomCalendarModal();
  });
}
if (customCalSearchInput) {
  customCalSearchInput.addEventListener('input', () => {
    state.customCalSearchTerm = customCalSearchInput.value || '';
    renderCustomCalendarModalBody();
  });
}
if (customCalSelectAllBtn) {
  customCalSelectAllBtn.addEventListener('click', () => {
    const members = state.selectedLeague?.members || [];
    state.customCalSelectedUids = new Set(members.map(m => String(m.uid)));
    setCustomCalError('');
    renderCustomCalendarModalBody();
  });
}
if (customCalClearBtn) {
  customCalClearBtn.addEventListener('click', () => {
    state.customCalSelectedUids = new Set();
    setCustomCalError('');
    renderCustomCalendarModalBody();
  });
}
if (customCalMemberList) {
  customCalMemberList.addEventListener('change', event => {
    const cb = targetElement(event)?.closest('[data-custom-cal-member]');
    if (!cb) return;
    const uid = String(cb.dataset.customCalMember || '');
    if (!uid) return;
    if (cb.checked) state.customCalSelectedUids.add(uid);
    else state.customCalSelectedUids.delete(uid);
    setCustomCalError('');
    renderCustomCalendarModalBody();
  });
}
if (customCalSelectedBadges) {
  customCalSelectedBadges.addEventListener('click', event => {
    const btn = targetElement(event)?.closest('[data-remove-custom-cal-badge]');
    if (!btn) return;
    state.customCalSelectedUids.delete(String(btn.dataset.removeCustomCalBadge || ''));
    setCustomCalError('');
    renderCustomCalendarModalBody();
  });
}
if (customCalStartRoundSelect) {
  customCalStartRoundSelect.addEventListener('change', () => {
    state.customCalStartRound = Number(customCalStartRoundSelect.value || 1);
    renderCustomCalendarModalBody();
  });
}
if (customCalConfirmBtn) {
  customCalConfirmBtn.addEventListener('click', confirmCreateCustomCalendar);
}
if (previewScoresBtn) {
  previewScoresBtn.addEventListener('click', () => runAction(previewRoundScores()));
}
window.addEventListener('futsal-view-change', event => {
  const view = event?.detail?.view;
  if (view) state.activeAppView = view;
  if (view === 'classifica') renderClassificaHub();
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
  // Nessun fallback basato su email né blocco legato a emailVerified: ruolo autoritativo ricevuto solo da /api/me/access (UID/claim server-side).
  if (changed) {
    state.isSuperAdmin = false;
    state.isAdmin = false;
    state.serverAdminLeagueIds = new Set();
    state.serverAccessLoaded = false;
  } else if (!state.serverAccessLoaded) {
    state.isSuperAdmin = false;
    state.isAdmin = false;
  }
  document.body.dataset.isAdmin = state.isSuperAdmin ? 'true' : 'false';
  userPanel.hidden = !state.uid;
  gameLoginLink.hidden = Boolean(state.uid);
  syncAdminAccessVisibility();
  if (!state.uid) {
    detachActiveRoundListener();
    detachLeagueMembersListener();
    closeCustomCalendarModal();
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
    state.rawFirestoreCurrentRound = null;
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
    renderCustomCalendarActionButtons();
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
    state.adminOverview = null;
    state.classificaRoundId = '';
    syncLineupMainStatus();
    renderParticipantDashboard();
    renderClassificaHub();
    setStatus('Accedi per creare la rosa ufficiale Fanta Futsal e partecipare alle leghe private.');
    return;
  }
  setStatus('Caricamento della rosa ufficiale e delle leghe…');
  if (changed) {
    detachActiveRoundListener();
    detachLeagueMembersListener();
    closeCustomCalendarModal();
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
    state.classificaRoundId = '';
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

const ADMIN_ACTION_LABELS = {
  auto_open_round: 'Apertura automatica',
  manual_open_round: 'Apertura manuale',
  manual_close_round: 'Chiusura manuale',
  manual_reopen_round: 'Riapertura manuale',
  automation_enabled: 'Automazione attivata',
  automation_disabled: 'Automazione disattivata',
  deadline_passed: 'Scadenza raggiunta',
  idempotent_skip: 'Saltata (già esistente)',
  skip_postponed: 'Saltata (rinviata)',
  skip_expired: 'Saltata (scaduta)',
  automation_error: 'Errore automazione'
};

function computePrimaryLineupIndicator() {
  const s = evaluateLineupSaveState();
  return {tone: s.tone, label: s.label, reason: s.reason, lineupSaved: s.lineupSaved, canSave: s.canSave};
}

function syncLineupMainStatus() {
  const mainEl = $('lineupMainStatus');
  const sentEl = $('lineupSentBadge');
  const reasonEl = $('lineupSaveReason');
  const s = evaluateLineupSaveState();
  if (mainEl) {
    mainEl.className = `lineup-main-status is-${s.tone}`;
    mainEl.textContent = s.label;
  }
  if (sentEl) {
    sentEl.hidden = !s.lineupSaved;
  }
  if (reasonEl) {
    reasonEl.textContent = s.reason || '';
    reasonEl.hidden = !s.reason;
  }
  const submitBtn = $('gameSubmitLineup');
  if (submitBtn) {
    submitBtn.disabled = !s.canSave;
    submitBtn.title = s.canSave ? '' : (s.reason || s.label);
  }
}

function syncAdminAccessVisibility() {
  if (adminPanel) adminPanel.hidden = !state.isSuperAdmin;
  const deniedPanel = $('adminAccessDeniedPanel');
  const deniedText = $('adminAccessDeniedText');
  if (deniedPanel) deniedPanel.hidden = Boolean(state.isSuperAdmin);
  if (deniedText) {
    if (!state.uid) {
      deniedText.textContent = 'Accedi per aprire il Centro Controllo Generale (riservato al Super Admin) oppure per amministrare la tua lega.';
    } else {
      deniedText.textContent = 'Il Centro Controllo Generale è riservato esclusivamente al Super Admin della piattaforma. Per gestire la tua lega usa il pulsante AMMINISTRA LEGA all’interno della lega.';
    }
  }
}

async function loadServerAccess() {
  if (!state.uid) return;
  const isSuperAdminUid = state.uid === 'vH4pGHRyJeNdhhM3EYoR9OyJXU63';
  try {
    const data = await adminApiFetch('/api/me/access');
    if (data && typeof data === 'object' && data.uid === state.uid) {
      state.isSuperAdmin = data.isSuperAdmin === true || isSuperAdminUid;
      state.isAdmin = state.isSuperAdmin;
      state.serverAdminLeagueIds = new Set(
        Array.isArray(data.adminLeagueIds) ? data.adminLeagueIds.map(String) : []
      );
      state.serverAccessLoaded = true;
      document.body.dataset.isAdmin = state.isSuperAdmin ? 'true' : 'false';
      syncAdminAccessVisibility();
      renderLeagueManage();
      renderParticipantDashboard();
      return;
    }
  } catch {
    // Spark fallback: se /api/me/access non è raggiungibile, riconosce il Super Admin solo se l'UID corrisponde esattamente all'allowlist
  }
  state.isSuperAdmin = isSuperAdminUid;
  state.isAdmin = isSuperAdminUid;
  state.serverAdminLeagueIds = new Set();
  state.serverAccessLoaded = true;
  document.body.dataset.isAdmin = isSuperAdminUid ? 'true' : 'false';
  syncAdminAccessVisibility();
  renderLeagueManage();
  renderParticipantDashboard();
}

function openLeagueAdminPanel() {
  const league = state.selectedLeague;
  if (!league || !canUserAdministerLeague(league)) return;
  if (leagueManage) {
    leagueManage.hidden = false;
    leagueManage.open = true;
    leagueManage.scrollIntoView({behavior: 'smooth', block: 'start'});
  }
}

async function calculateSelectedLeagueScores() {
  const league = state.selectedLeague;
  if (!league || !canUserAdministerLeague(league)) {
    throw new Error('Non hai i permessi di amministratore per questa lega.');
  }
  if (isLeagueArchived(league)) {
    throw new Error('La lega è archiviata in sola lettura: impossibile calcolare i punteggi.');
  }
  const roundId = String(leagueCalcRoundId?.value || currentRoundId() || '').trim();
  if (!/^[1-9][0-9]?$/.test(roundId)) {
    throw new Error('Indica il numero della giornata chiusa da calcolare (1–26).');
  }
  if (leagueCalculateScoresBtn) leagueCalculateScoresBtn.disabled = true;
  if (leagueScoreCalcFeedback) {
    leagueScoreCalcFeedback.hidden = false;
    leagueScoreCalcFeedback.textContent = `Calcolo punteggi per "${league.name}" (G${roundId}) in corso…`;
  }
  try {
    const selectedRound = await getDoc(doc(state.db, 'fantasyRounds', roundId));
    if (!selectedRound.exists() || selectedRound.data().status !== 'closed') {
      throw new Error(`La giornata ${roundId} deve essere chiusa e convalidata prima del calcolo dei punteggi.`);
    }

    const eventsSnap = await getDocs(collection(state.db, 'fantasyRounds', roundId, 'events'));
    const events = eventsSnap.docs
      .map(item => item.data())
      .filter(event => validateOfficialTabellinoUrl(event.sourceUrl));

    const membersSnap = await getDocs(collection(state.db, 'fantasyLeagues', league.id, 'members'));

    const correctionDocs = await getDocs(collection(state.db, 'fantasyLeagues', league.id, 'lineupCorrections'));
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
    let written = 0, invalidLineups = 0, preservedScores = 0;

    for (const member of membersSnap.docs) {
      const memberUid = member.id;
      const scoreRef = doc(state.db, 'fantasyLeagues', league.id, 'scores', `${roundId}_${memberUid}`);
      const existingScore = await getDoc(scoreRef);
      if (existingScore.exists()) {
        preservedScores++;
        continue;
      }

      const lineupId = `${roundId}_${memberUid}`;
      const lineupSnap = await getDoc(doc(state.db, 'fantasyLeagues', league.id, 'lineups', lineupId));
      const correction = correctionsByUid.get(memberUid)?.data;
      if (!lineupSnap.exists() && !correction) {
        continue;
      }

      const lineup = correction || lineupSnap.data();
      if (!lineup || lineup.uid !== memberUid || String(lineup.roundId) !== roundId
        || !Array.isArray(lineup.starterIds) || lineup.starterIds.length !== 5
        || !lineup.captainId || !lineup.starterIds.includes(lineup.captainId)) {
        invalidLineups++;
        continue;
      }

      const scored = scoreLineup(events, lineup.starterIds, lineup.captainId);
      const byPlayer = Object.fromEntries(scored.byPlayer);

      batch.set(scoreRef, {
        uid: memberUid,
        roundId,
        points: scored.points,
        byPlayer,
        eventCount: events.length,
        calculatedBy: state.uid,
        updatedAt: serverTimestamp()
      });
      written++;
      inBatch++;

      if (inBatch === 400) {
        await batch.commit();
        batch = writeBatch(state.db);
        inBatch = 0;
      }
    }

    if (inBatch > 0) {
      await batch.commit();
    }

    const msg = `Lega "${league.name}" · G${roundId}: ${written} nuovi punteggi, ${preservedScores} già presenti conservati, ${invalidLineups} formazioni non valide (eventi validi: ${events.length}).`;
    if (leagueScoreCalcFeedback) leagueScoreCalcFeedback.textContent = msg;
    flash(msg);
    await openLeague(league.id);
  } catch (err) {
    const msg = err?.message || 'Impossibile calcolare i punteggi di questa lega.';
    if (leagueScoreCalcFeedback) leagueScoreCalcFeedback.textContent = msg;
    flash(msg, true);
  } finally {
    if (leagueCalculateScoresBtn) leagueCalculateScoresBtn.disabled = false;
  }
}

function setAdminCcFeedback(message, isError = false) {
  const box = $('admCcFeedback');
  if (!box) return;
  if (!message) {
    box.hidden = true;
    box.textContent = '';
    box.classList.remove('is-err');
    return;
  }
  box.hidden = false;
  box.classList.toggle('is-err', Boolean(isError));
  box.textContent = message;
}

async function fetchPublicAutomationStatus() {
  try {
    const res = await fetch('/api/automation/status', {headers: {Accept: 'application/json'}});
    if (!res.ok) return;
    const data = await res.json();
    if (data && typeof data === 'object') {
      state.automationStatus = data;
      syncLineupMainStatus();
      updateDashboardCountdown();
    }
  } catch {
    // Modalità statica o server momentaneamente non raggiungibile: fallback silenzioso al calendario locale
  }
}

async function adminApiFetch(path, {method = 'GET', body = null} = {}) {
  const getToken = typeof window.__ficupGetIdToken === 'function' ? window.__ficupGetIdToken : null;
  const idToken = getToken ? await getToken() : null;
  if (!idToken) {
    throw new Error('Sessione non disponibile. Effettua nuovamente l’accesso.');
  }
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${idToken}`
  };
  const opts = {method, headers};
  if (body != null) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || `Errore server (${res.status}).`);
  }
  return payload;
}

function renderAdminControlCenter(data) {
  if (!data || typeof data !== 'object') return;
  state.adminOverview = data;
  const modeBadge = $('adminCcModeBadge');
  if (modeBadge) {
    const isCloud = data.mode === 'firebase-admin';
    const isSpark = data.mode === 'spark-firestore-direct';
    modeBadge.className = `admin-cc-mode-pill ${isCloud ? 'is-cloud' : 'is-preview'}`;
    modeBadge.textContent = isCloud ? 'Cloud Admin collegato' : (isSpark ? 'Piano Spark · Firestore Diretto' : 'Modalità locale sicura');
  }
  const officialNum = data.currentRound?.officialRoundNumber || data.precompiledRound?.roundNumber || null;
  const fantasyId = data.currentRound?.roundId || data.precompiledRound?.roundId || null;
  const isOpen = data.currentRound?.status === 'open';
  const isClosed = data.currentRound?.status === 'closed';
  const deadlineIso = data.currentRound?.kickoffAt || data.precompiledRound?.firstKickoffUtcIso || null;
  const deadlineMs = parseKickoffTimestampMs(deadlineIso);
  const deadlineExpired = deadlineMs != null && deadlineMs <= Date.now();

  const kpiOff = $('admKpiOfficialRound');
  if (kpiOff) kpiOff.textContent = officialNum ? `Giornata ${officialNum}` : '—';
  const kpiFan = $('admKpiFantasyRound');
  if (kpiFan) kpiFan.textContent = fantasyId ? `G${fantasyId}` : '—';
  const kpiOpen = $('admKpiOpenState');
  if (kpiOpen) {
    if (isOpen && !deadlineExpired) {
      kpiOpen.className = 'is-lime';
      kpiOpen.textContent = 'Aperta';
    } else if (isOpen && deadlineExpired) {
      kpiOpen.className = 'is-red';
      kpiOpen.textContent = 'Scaduta';
    } else if (isClosed) {
      kpiOpen.className = 'is-muted';
      kpiOpen.textContent = 'Chiusa';
    } else {
      kpiOpen.className = 'is-gold';
      kpiOpen.textContent = 'In attesa';
    }
  }
  const kpiDead = $('admKpiDeadline');
  if (kpiDead) kpiDead.textContent = deadlineMs != null ? formatRomeDateTimeLabel(deadlineMs) : '—';
  const kpiCd = $('admKpiCountdown');
  if (kpiCd) {
    kpiCd.textContent = deadlineMs != null
      ? (deadlineMs > Date.now() ? formatCountdownCompact(deadlineMs - Date.now()) : 'Scaduto')
      : '—';
  }
  const kpiAuto = $('admKpiAutoState');
  if (kpiAuto) {
    kpiAuto.className = data.enabled ? 'is-lime' : 'is-red';
    kpiAuto.textContent = data.enabled ? 'Attiva' : 'Disattiva';
  }

  const metaLast = $('admMetaLastRun');
  if (metaLast) metaLast.textContent = data.lastRunAt ? formatRomeDateTimeLabel(data.lastRunAt) : 'Mai';
  const metaNext = $('admMetaNextRun');
  if (metaNext) metaNext.textContent = data.nextRunAt ? formatRomeDateTimeLabel(data.nextRunAt) : 'In pausa';
  const metaUnsync = $('admMetaUnsynced');
  const metaUnsyncWrap = $('admMetaUnsyncedWrap');
  const unsyncCount = Number(data.unsyncedCount || 0);
  if (metaUnsync) metaUnsync.textContent = String(unsyncCount);
  if (metaUnsyncWrap) metaUnsyncWrap.classList.toggle('is-warn', unsyncCount > 0);
  const metaErr = $('admMetaError');
  const metaErrWrap = $('admMetaErrorWrap');
  if (metaErr) metaErr.textContent = data.lastError || 'Nessun errore';
  if (metaErrWrap) metaErrWrap.classList.toggle('is-err', Boolean(data.lastError));

  const toggleBtn = $('admToggleAutoBtn');
  if (toggleBtn) {
    toggleBtn.textContent = data.enabled ? 'Disattiva automazione' : 'Attiva automazione';
    toggleBtn.classList.toggle('is-lime', !data.enabled);
    toggleBtn.disabled = state.adminCcBusy;
  }
  const runNowBtn = $('admRunNowBtn');
  if (runNowBtn) runNowBtn.disabled = state.adminCcBusy;
  const openBtn = $('admManualOpenBtn');
  if (openBtn) openBtn.disabled = state.adminCcBusy || isOpen || !data.precompiledRound?.roundNumber;
  const closeBtn = $('admManualCloseBtn');
  if (closeBtn) closeBtn.disabled = state.adminCcBusy || !isOpen;
  const isCloudMode = data.mode === 'firebase-admin';
  const reopenBtn = $('admManualReopenBtn');
  if (reopenBtn) {
    const canReopen = isCloudMode && isClosed && data.currentRound?.scoringComplete !== true && !deadlineExpired;
    reopenBtn.disabled = state.adminCcBusy || !canReopen;
    const reopenNote = reopenBtn.parentElement?.querySelector('small');
    if (!isCloudMode) {
      reopenBtn.title = 'Riapertura non autorizzata in modalità Spark dalle Firestore Rules.';
      if (reopenNote) {
        reopenNote.textContent = 'Non disponibile in modalità Spark: le Firestore Rules non consentono di riaprire dal client una giornata già chiusa.';
      }
    } else {
      reopenBtn.title = '';
      if (reopenNote) {
        reopenNote.textContent = 'Riapre una giornata chiusa solo se non è già conteggiata e la scadenza è ancora futura.';
      }
    }
  }

  const preBadge = $('admPrecompiledBadge');
  const preBody = $('admPrecompiledBody');
  if (preBadge) {
    preBadge.textContent = data.precompiledRound
      ? `G${data.precompiledRound.roundNumber} · ${data.precompiledRound.leg || ''}`
      : 'Nessuna giornata pronta';
    preBadge.className = `admin-cc-pill ${data.precompiledRound ? 'is-lime' : 'is-gold'}`;
  }
  if (preBody) {
    preBody.replaceChildren();
    const matches = Array.isArray(data.precompiledRound?.matches) ? data.precompiledRound.matches : [];
    if (!matches.length) {
      const tr = el('tr');
      const td = el('td', 'admin-cc-empty', 'Nessuna partita precompilata disponibile.');
      td.colSpan = 4;
      tr.append(td);
      preBody.append(tr);
    } else {
      for (const m of matches) {
        const tr = el('tr');
        const home = m.homeTeamName || m.homeOfficialName || '—';
        const away = m.awayTeamName || m.awayOfficialName || '—';
        const ms = parseKickoffTimestampMs(m.kickoffIso || m.kickoffAt);
        const dtLabel = ms != null ? formatRomeDateTimeLabel(ms) : 'Data da definire';
        const stLabel = officialStatusLabel(m.status);
        const syncOk = ms != null && String(m.status || '').toLowerCase() !== 'unverified';
        const tdSync = el('td');
        tdSync.append(el('span', `admin-cc-pill ${syncOk ? 'is-lime' : 'is-gold'}`, syncOk ? 'OK' : 'Verifica'));
        tr.append(
          el('td', '', `${home} – ${away}`),
          el('td', '', dtLabel),
          el('td', '', stLabel),
          tdSync
        );
        preBody.append(tr);
      }
    }
  }

  const auditBody = $('admAuditBody');
  if (auditBody) {
    auditBody.replaceChildren();
    const logs = Array.isArray(data.auditLog) ? data.auditLog : [];
    if (!logs.length) {
      const tr = el('tr');
      const td = el('td', 'admin-cc-empty', 'Nessuna operazione registrata in questa sessione.');
      td.colSpan = 5;
      tr.append(td);
      auditBody.append(tr);
    } else {
      for (const item of logs) {
        const tr = el('tr');
        const actionLabel = ADMIN_ACTION_LABELS[item.action] || item.action || '—';
        const sourceLabel = item.source === 'scheduler' ? 'Scheduler' : 'Manuale';
        const tdState = el('td');
        tdState.append(el('span', `admin-cc-pill ${item.ok ? 'is-lime' : 'is-red'}`, item.ok ? 'OK' : 'Errore'));
        tr.append(
          el('td', '', item.timestampRome || formatRomeDateTimeLabel(item.timestamp) || '—'),
          el('td', '', sourceLabel),
          el('td', '', actionLabel),
          tdState,
          el('td', '', item.detail || '—')
        );
        auditBody.append(tr);
      }
    }
  }
}

function buildLocalAdminOverview() {
  const current = state.activeRound;
  const currentNum = current ? Number(current.roundId) : null;
  const nextNum = currentNum ? currentNum + 1 : 14;
  const nextRoundMatches = serieASnapshot?.rounds?.[String(nextNum)] || [];
  const kickoffMs = parseKickoffTimestampMs(current?.kickoffAt);
  return {
    mode: 'spark-firestore-direct',
    enabled: false,
    currentRound: current ? {
      roundId: String(current.roundId),
      status: current.status,
      kickoffAt: kickoffMs ? new Date(kickoffMs).toISOString() : null,
      scoringComplete: current.scoringComplete === true
    } : null,
    precompiledRound: {
      roundNumber: nextNum,
      leg: nextNum <= 13 ? 'Andata' : 'Ritorno',
      matches: nextRoundMatches
    },
    lastRunAt: null,
    nextRunAt: null,
    unsyncedCount: 0,
    lastError: null,
    auditLog: []
  };
}

async function loadAdminOverview({silent = false} = {}) {
  if (!state.isAdmin) return;
  try {
    const data = await adminApiFetch('/api/admin/overview');
    renderAdminControlCenter(data);
    state.automationStatus = data;
    syncLineupMainStatus();
    if (!silent) setAdminCcFeedback('');
  } catch {
    const localData = buildLocalAdminOverview();
    renderAdminControlCenter(localData);
    state.automationStatus = localData;
    syncLineupMainStatus();
    if (!silent) setAdminCcFeedback('');
  }
}

async function runAdminCcAction(fn, successMessage) {
  if (!state.isAdmin || state.adminCcBusy) return;
  state.adminCcBusy = true;
  renderAdminControlCenter(state.adminOverview);
  try {
    const data = await fn();
    renderAdminControlCenter(data);
    state.automationStatus = data;
    syncLineupMainStatus();
    updateDashboardCountdown();
    setAdminCcFeedback(successMessage || 'Operazione completata.');
  } catch (err) {
    setAdminCcFeedback(err?.message || 'Operazione non riuscita.', true);
  } finally {
    state.adminCcBusy = false;
    if (state.adminOverview) renderAdminControlCenter(state.adminOverview);
  }
}

function wireAdminControlCenter() {
  const jumpBtn = $('adminCcJumpScoringBtn');
  if (jumpBtn) jumpBtn.addEventListener('click', jumpToAdminStep6);
  const refreshBtn = $('adminCcRefreshBtn');
  if (refreshBtn) refreshBtn.addEventListener('click', () => void loadAdminOverview());
  const toggleBtn = $('admToggleAutoBtn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const nextEnabled = !(state.adminOverview?.enabled !== false);
      void runAdminCcAction(
        async () => {
          try {
            return await adminApiFetch('/api/admin/automation/toggle', {method: 'POST', body: {enabled: nextEnabled}});
          } catch {
            return buildLocalAdminOverview();
          }
        },
        'Piano Spark: automazione continua in background non disponibile senza Blaze. Gestione manuale attiva al 100%.'
      );
    });
  }
  const runNowBtn = $('admRunNowBtn');
  if (runNowBtn) {
    runNowBtn.addEventListener('click', () => {
      void runAdminCcAction(
        async () => {
          try {
            return await adminApiFetch('/api/admin/automation/run', {method: 'POST', body: {forceEvaluate: true}});
          } catch {
            await loadSerieAOverview({forceRefresh: true});
            return buildLocalAdminOverview();
          }
        },
        'Controllo calendario Serie A completato sui dati ufficiali.'
      );
    });
  }
  const openBtn = $('admManualOpenBtn');
  if (openBtn) {
    openBtn.addEventListener('click', () => {
      const roundNumber = state.adminOverview?.precompiledRound?.roundNumber;
      if (!roundNumber) return;
      void runAdminCcAction(
        async () => {
          try {
            return await adminApiFetch('/api/admin/rounds/open', {method: 'POST', body: {roundNumber}});
          } catch {
            await prefillOfficialRound();
            const form = $('gameRoundAdminForm');
            if (form) form.scrollIntoView({behavior: 'smooth', block: 'center'});
            return buildLocalAdminOverview();
          }
        },
        `Dati G${roundNumber} precompilati nel modulo di apertura giornata. Premi Apri giornata per confermare.`
      );
    });
  }
  const closeBtn = $('admManualCloseBtn');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      const roundId = state.adminOverview?.currentRound?.roundId;
      void runAdminCcAction(
        async () => {
          try {
            return await adminApiFetch('/api/admin/rounds/close', {method: 'POST', body: {roundId}});
          } catch {
            await closeRound();
            return buildLocalAdminOverview();
          }
        },
        'Giornata chiusa manualmente.'
      );
    });
  }
  const reopenBtn = $('admManualReopenBtn');
  if (reopenBtn) {
    reopenBtn.addEventListener('click', () => {
      const roundId = state.adminOverview?.currentRound?.roundId;
      void runAdminCcAction(
        async () => {
          if (state.adminOverview?.mode !== 'firebase-admin') {
            throw new Error('Operazione non autorizzata in modalità Spark: le Firestore Rules non consentono di riaprire dal client una giornata già chiusa.');
          }
          try {
            return await adminApiFetch('/api/admin/rounds/reopen', {method: 'POST', body: {roundId}});
          } catch (err) {
            if (!err?.message || /failed to fetch|networkerror|errore server \(404\)|errore server \(405\)/i.test(String(err.message))) {
              throw new Error('Operazione non autorizzata in modalità Spark: il backend Admin SDK non è disponibile per riaprire una giornata chiusa.');
            }
            throw err;
          }
        },
        'Giornata riaperta correttamente.'
      );
    });
  }
  const prefillBtn = $('admPrefillOfficialBtn');
  if (prefillBtn) {
    prefillBtn.addEventListener('click', () => {
      if (!state.isAdmin) return;
      runAction(prefillOfficialRound().then(() => {
        const form = $('gameRoundAdminForm');
        if (form) form.scrollIntoView({behavior: 'smooth', block: 'center'});
        setAdminCcFeedback('Dati ufficiali Serie A precompilati nel modulo di apertura giornata qui sotto.');
      }));
    });
  }
  if (openLeagueAdminBtn) {
    openLeagueAdminBtn.addEventListener('click', openLeagueAdminPanel);
  }
  if (leagueCalculateScoresBtn) {
    leagueCalculateScoresBtn.addEventListener('click', () => {
      void calculateSelectedLeagueScores();
    });
  }
}

function jumpToAdminStep6() {
  const adminTab = document.querySelector('[data-app-tab="admin"]') || document.querySelector('a[href="#view-admin"]');
  if (adminTab) {
    adminTab.click();
  } else {
    window.location.hash = '#view-admin';
  }
  window.setTimeout(() => {
    const step6 = $('adminStep6Title') || $('calculateScores');
    if (step6) {
      const block = step6.closest('.admin-step-block') || step6;
      block.scrollIntoView({behavior: 'smooth', block: 'center'});
      block.classList.remove('is-flash-highlight');
      void block.offsetWidth;
      block.classList.add('is-flash-highlight');
    }
  }, 120);
}

function openAdminControlCenter() {
  const adminTab = document.querySelector('[data-app-tab="admin"]') || document.querySelector('a[href="#view-admin"]');
  if (adminTab) {
    adminTab.click();
  } else {
    window.location.hash = '#view-admin';
  }
  window.setTimeout(() => {
    const cc = $('adminControlCenter');
    if (cc) {
      cc.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  }, 80);
  if (state.isAdmin) {
    void loadAdminOverview({silent: true});
  }
}

window.addEventListener('futsal-view-change', event => {
  if (event?.detail?.view === 'admin' && state.isAdmin) {
    void loadAdminOverview({silent: true});
  }
});

const dashGoToCalculateBtn = $('dashGoToCalculateBtn');
if (dashGoToCalculateBtn) {
  dashGoToCalculateBtn.addEventListener('click', () => {
    openAdminControlCenter();
  });
}
const headerAdminCalcBtn = $('headerAdminCalcBtn');
if (headerAdminCalcBtn) {
  headerAdminCalcBtn.addEventListener('click', openAdminControlCenter);
}
const adminQuickJumpStep6 = $('adminQuickJumpStep6');
if (adminQuickJumpStep6) {
  adminQuickJumpStep6.addEventListener('click', jumpToAdminStep6);
}

wireAdminControlCenter();
syncAdminAccessVisibility();
syncLineupMainStatus();

// Caricamento iniziale pubblico (Calendario 26 giornate e Classifica reale Serie A consultabili anche prima del login)
populateMatchesRoundSelect();
renderMatchesSection();
renderOfficialStandings();
renderParticipantDashboard();
void fetchPublicAutomationStatus();
void loadSerieAOverview();
void loadSerieARound(Number(state.selectedMatchesRound || 13));

