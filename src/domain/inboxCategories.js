// src/domain/inboxCategories.js
// Inbox tabs and message priority.
//
// Messages come from many engines with loose labels (type, tag, sender,
// subject). inboxGroup() files each one under a tab the player recognises:
// Race, Technical, Commercial, Drivers & Staff, Board. inboxPriority() marks
// the messages that ask for a decision ("high"), so the Inbox can pin them and
// "Continue" can stop on them, and the routine reports ("low") that never
// interrupt the calendar.

const text=(value)=>String(value??"");

export const INBOX_GROUPS=Object.freeze([
  {id:"race",label:"Race"},
  {id:"technical",label:"Technical"},
  {id:"commercial",label:"Commercial"},
  {id:"people",label:"Drivers & Staff"},
  {id:"board",label:"Board"},
  {id:"other",label:"Other"},
]);

const TYPE_GROUP={
  GP:"race",RACE:"race",PRACTICE:"race",QUALIFYING:"race",
  DEV:"technical",HQ:"technical",REGULATIONS:"technical",TECHNICAL:"technical",
  FINANCE:"commercial",FINANCES:"commercial",PR:"commercial",SPONSOR:"commercial",SPONSORS:"commercial",
  CONTRACT:"people",STAFF:"people",MEDICAL:"people",SCOUTING:"people",ACADEMY:"people",DRIVER:"people",
  BOARD:"board",CAREER:"board",
};

const TAG_GROUP=[
  [/race|grand prix|gp|weekend|qualifying|practice/i,"race"],
  [/technolog|development|maintenance|workshop|facilit|regulation|technical|r&d/i,"technical"],
  [/financ|sponsor|media|commercial|supplier/i,"commercial"],
  [/contract|transfer|driver|staff|medical|availability|scout|academy|lower series/i,"people"],
  [/board|employment|job market|season|career/i,"board"],
];

const SUBJECT_GROUP=[
  [/race report|qualifying|practice|grand prix/i,"race"],
  [/development|r&d|technology|component|facility|regulations|technical/i,"technical"],
  [/sponsor|cashflow|commercial|prize|budget/i,"commercial"],
  [/contract|offer|transfer|negotiation|driver|reserve|scouting|injur|return|accident|staff/i,"people"],
  [/board|team principal|application|welcome/i,"board"],
];

/** Tab id for a message (see INBOX_GROUPS). */
export function inboxGroup(message){
  const type=text(message?.type||message?.category).toUpperCase();
  if(TYPE_GROUP[type])return TYPE_GROUP[type];
  const tag=text(message?.tag);
  for(const [pattern,group] of TAG_GROUP)if(tag&&pattern.test(tag))return group;
  const from=text(message?.from??message?.sender);
  if(/board/i.test(from))return "board";
  if(/finance|commercial/i.test(from))return "commercial";
  if(/technical|engineer/i.test(from))return "technical";
  if(/driver|staff|scout|medical|agent/i.test(from))return "people";
  const subject=text(message?.subject??message?.title);
  for(const [pattern,group] of SUBJECT_GROUP)if(pattern.test(subject))return group;
  return "other";
}

// Decisions and events that change what the player should do next.
const HIGH_SUBJECT=/counter-offer|offer rejected|offer —|approach rejected|negotiation ended|contract (renewed|terminated|expires)|contracts expiring|team principal offer|application update|development complete|facility complete|requires attention|no emergency replacement|position vacant|ends partnership|fatal accident|expected return|regulations|scouting report completed|race seat|deadline/i;
// Routine reports that never need an answer.
const LOW_SUBJECT=/race report|monthly cashflow|round-up|training completed|driver form|draws paddock attention|begins .* (programme|development)|technical focus shifts|market (heats up|movement)|welcome to/i;

/** "high" (asks for a decision), "normal" or "low" (routine report). */
export function inboxPriority(message){
  if(message?.action_required||message?.actionRequired||message?.requires_response||message?.requiresReply)return "high";
  const explicit=text(message?.priority).toLowerCase();
  if(["high","normal","low"].includes(explicit))return explicit;
  if(message?.deadline||message?.due_date||message?.respond_by)return "high";
  const subject=text(message?.subject??message?.title);
  if(LOW_SUBJECT.test(subject))return "low";
  if(HIGH_SUBJECT.test(subject))return "high";
  const type=text(message?.type).toUpperCase();
  if(type==="BOARD"&&/warning|confidence|dismiss|ultimatum|objective/i.test(`${subject} ${text(message?.body)}`))return "high";
  return "normal";
}

/** Messages still asking for a decision: high priority, unread or with a deadline still ahead. */
export function inboxNeedsAction(message,todayISO=""){
  if(message?.resolved)return false;
  if(inboxPriority(message)!=="high")return false;
  const deadline=text(message?.deadline??message?.due_date??message?.respond_by).slice(0,10);
  if(deadline)return !todayISO||deadline>=text(todayISO).slice(0,10);
  return Boolean(message?.unread??message?.is_unread??(message?.read===false));
}
