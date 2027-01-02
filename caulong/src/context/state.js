// ─── STATE ────────────────────────────────────────────────────────
let members = ls("hl_members") || []; // [{id,name}]
// Public mirror of `members`, kept in sync from Firebase (MEMBERS_ROOT) so
// voters on other devices can validate/pick a name from it. See saveMembers()
// (admin → Firebase) and initMembersSync() (Firebase → this device).
let publicMembers = [];
let sessions = ls("hl_sessions") || []; // [{id,date,note,address,costs:[{id,name,emoji,amount,memberIds[]}],members:[{id,name,paid,guestCount}],play?, amounts?}] — play: see utils/playTime.js; amounts: {memberId: VND} typed by hand, used instead of splitting costs
// guestCount: number of extra people this member is bringing/paying for,
// folded into their own row instead of being split into separate members
// (see memberWeight/calcMemberAmount and guestStepperHtml/guestSuffix).
let monthCollapseState = ls("hl_month_collapse") || {}; // { 'YYYY-MM' or 'YYYY': true/false } — remembers user's expand/collapse choice
let hideDoneMonths = !!ls("hl_hide_done_months"); // Sessions tab: hide past months where everyone has paid
let editingSessionId = null;
let tempCosts = []; // cost lines in modal
let tempMembers = []; // members in modal [{id,name,included,guestCount}]
let memberGroupsOpen = { fixed: false, casual: false }; // Participants groups in modal
let tempAmounts = null; // session.amounts of the session in the modal
let tempSessionPollLink = null; // pollId to attach to the NEXT newly-created session (set by createSessionFromPoll)

