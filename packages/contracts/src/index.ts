/**
 * @upto/contracts — the single source of truth for every shape crossing the
 * network.
 *
 * FROZEN FILE. Edrick owns it; changes are announced in the group chat and
 * merged to main the same hour. If the backend wants to return something
 * different from what is declared here, the fix is to change this file, not
 * to return a different shape and let the client adapt.
 *
 * Rule of thumb: if the frontend renders it, it is declared here. If it is
 * declared here, the backend returns exactly that — same field names, same
 * nesting, same nulls.
 */

// ---------------------------------------------------------------------------
// Envelope — every response has this shape, with no exceptions.
// ---------------------------------------------------------------------------

export type Ok<T> = { ok: true; data: T };
export type Err = {
  ok: false;
  error: { code: ErrorCode; message: string; field?: string };
};
export type ApiResponse<T> = Ok<T> | Err;

/**
 * The verification codes come straight out of Lab 6's control flow graph and
 * must keep those exact spellings — the returns R1 through R13 are named in
 * the lab by these strings.
 */
export type ErrorCode =
  | "invalid_request" // 400
  | "unauthorized" // 401
  | "forbidden" // 403
  | "not_found" // 404
  | "campus_email_in_use" // 409  (Lab 6 R9, R12)
  | "expired" // 410  (Lab 6 R2, R4, R5, R8, R9b, R10, RS)
  | "attempts_exhausted" // 410  (Lab 6 R3)
  | "incorrect" // 422  (Lab 6 N5)
  | "class_of_out_of_range" // 422  (Lab 6 R7)
  | "rules_outdated" // 409  (drops rules agreement)
  | "rate_limited" // 429
  | "server_error"; // 500

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** ISO 8601, always UTC, always a string on the wire. */
export type IsoDateTime = string;
export type Id = string;

export type AttendanceStatus = "GOING" | "INTERESTED" | "NOT_GOING";
export type DropCategory = "FREE_FOOD" | "POP_UP" | "RANDOM";
export type DropVoteKind = "HERE" | "GONE";
export type ReviewStatus = "PENDING" | "APPROVED" | "REJECTED";
export type RoomType = "DIRECT" | "GROUP";
export type ReportReason =
  | "ABOUT_A_PERSON"
  | "THREAT"
  | "HATE"
  | "SEXUAL"
  | "SPAM"
  | "OTHER";

/** The design-system category keys. Drives the pin and chip colour. */
export type CategoryKey =
  | "food"
  | "clubs"
  | "trips"
  | "tabling"
  | "career"
  | "study"
  | "reslife"
  | "sports"
  | "volunteer"
  | "speakers"
  | "invite";

// ---------------------------------------------------------------------------
// Sign-up windows — a cross-client contract.
//
// The SERVER computes `state`. The client renders fixed copy per state and
// never recomputes it from the timestamps, so iOS, web and the admin console
// can never disagree about whether sign-ups are open.
// ---------------------------------------------------------------------------

export type SignupState =
  | "NOT_REQUIRED" // no sign-up at all
  | "OPENS_LATER" // -> "Sign-ups open Fri 9 AM"
  | "OPEN" // -> "Sign up by Nov 9"
  | "CLOSED" // -> "Sign-ups closed"
  | "REQUIRED_UNKNOWN"; // -> "Sign-up needed"

export interface Signup {
  state: SignupState;
  url: string | null;
  opensAt: IsoDateTime | null;
  closesAt: IsoDateTime | null;
  /** Pre-rendered by the server, e.g. "Sign-ups open Fri 9 AM". */
  label: string | null;
}

// ---------------------------------------------------------------------------
// User
// ---------------------------------------------------------------------------

export interface PublicUser {
  id: Id;
  username: string;
  name: string;
  avatarSeed: string | null;
  avatarUrl: string | null;
}

export interface Me extends PublicUser {
  email: string | null;
  phone: string | null;
  isVerifiedStudent: boolean;
  campusEmail: string | null;
  classOf: number | null;
  isAdmin: boolean;
}

export interface SignUpRequest {
  username: string; // 3 to 30
  name: string;
  email?: string; // email OR phone required
  phone?: string;
  password: string; // min 6
  avatarSeed?: string; // max 64
}

export interface SignInRequest {
  identifier: string; // username, email or phone
  password: string;
}

export interface GoogleSignInRequest {
  token: string; // required
  username?: string; // max 30
  avatarUrl?: string; // must parse as a URL
}

export type AuthResponse = { user: Me };

/**
 * POST /auth/forgot. Always 200 with null data, whether or not an account
 * uses the email, so the endpoint can't reveal who has an account.
 */
export interface ForgotPasswordRequest {
  email: string;
}

/**
 * POST /auth/reset. The token comes from the emailed link; it works once and
 * expires after an hour. Success signs every other session out and returns
 * the user, signed in on this device.
 */
export interface ResetPasswordRequest {
  token: string;
  password: string; // same rules as sign-up: 6 to 128 characters
}

/**
 * PATCH /auth/me. Same limits as sign-up: name trimmed 1 to 80, avatar seed
 * at most 64 (null clears it). At least one field. Usernames are not
 * editable: they are unique and appear in other people's chat history.
 */
export interface UpdateProfileRequest {
  name?: string;
  avatarSeed?: string | null;
}

/**
 * POST /auth/delete. Permanently deletes the signed-in account and everything
 * that belongs to it. The password is asked for again so a borrowed, signed-in
 * laptop cannot delete someone's account in one click.
 */
export interface DeleteAccountRequest {
  password: string;
}

// ---------------------------------------------------------------------------
// Verification (Lab 6)
// ---------------------------------------------------------------------------

export interface SendCodeRequest {
  email: string; // must be an scu.edu address, untagged
}

export interface SendCodeResponse {
  /** How many live codes the account now holds, 1 to MAX_LIVE_CODES (3). */
  liveCodes: number;
  expiresAt: IsoDateTime;
}

export interface ConfirmCodeRequest {
  email: string;
  code: string; // exactly 6 digits
  classOf: number; // range-checked -> 422 class_of_out_of_range
}

export type ConfirmCodeResponse =
  | { verified: true; user: Me }
  /** The 409 path: another account holds the address (Lab 6 N9 -> R9). */
  | { verified: false; switchToken: string; heldBy: PublicUser };

export interface SwitchAccountRequest {
  switchToken: string;
  deleteCurrent?: boolean;
}

// ---------------------------------------------------------------------------
// Campus events
// ---------------------------------------------------------------------------

export interface CampusEvent {
  id: Id;
  title: string;
  description: string | null;
  startsAt: IsoDateTime;
  endsAt: IsoDateTime | null;
  location: string;
  lat: number | null;
  lng: number | null;
  organizer: string | null;
  category: CategoryKey | null;
  goingCount: number;
  reviewStatus: ReviewStatus;
  signup: Signup;
  /** Null for student-posted events; set for anything imported. */
  source: { id: Id; type: string; label: string } | null;
  /** This viewer's RSVP, null if none. */
  myStatus: AttendanceStatus | null;
  /**
   * Server-rendered, because Home and Discover show the same phrasing and
   * neither client should be computing it: "2 hrs left", "Until 5:00 p.m.",
   * "Ends around 2:00 p.m.", "NOW", "Tomorrow".
   */
  timeLabel: string;
  isLiveNow: boolean;
  /**
   * The event's flyer, a path the web app serves (e.g. "/flyers/<id>.jpg").
   * Absent or null means no flyer: the server leaves the key out, so events
   * without one keep exactly the shape of fixtures/events.ts. Clients must
   * still cope with the file itself being missing.
   */
  imageUrl?: string | null;
}

/** The windows behind Home's sections and Discover's WHEN rail. */
export type EventWindow = "now" | "today" | "week" | "quarter" | "past";

export interface ListEventsQuery {
  /** Optional search across event title, location, and organizer. */
  q?: string;
  when?: EventWindow;
  category?: CategoryKey;
  /** Discover's SHOW ME rail. */
  filter?: "all" | "free_food" | "clubs" | "active" | "career";
  limit?: number;
  cursor?: string;
}

export interface ListEventsResponse {
  events: CampusEvent[];
  /** Powers the counts beside each Discover filter. */
  counts: Record<string, number>;
  nextCursor: string | null;
}

export interface RsvpRequest {
  status: AttendanceStatus; // case-insensitive, trimmed
}

/** Max 200 ids, deduplicated, each id at most 191 characters. */
export interface RsvpSyncRequest {
  eventIds: string[];
  status: AttendanceStatus;
}

export interface RsvpSyncResponse {
  updated: number;
  skipped: string[];
}

// ---------------------------------------------------------------------------
// UpTo and Poll
// ---------------------------------------------------------------------------

export interface UpTo {
  id: Id;
  creator: PublicUser;
  title: string;
  description: string | null; // cleaned, max 2000
  scheduledAt: IsoDateTime;
  location: string;
  lat: number | null;
  lng: number | null;
  shareSlug: string;
  shareUrl: string; // the full UpTo.shareLink()
  published: boolean;
  goingCount: number;
  myRsvp: { going: true; anonymous: boolean } | null;
  poll: Poll | null;
  timeLabel: string;
}

export interface CreateUpToRequest {
  title: string;
  description?: string | null;
  scheduledAt: IsoDateTime;
  /** Free text. With placeId, the server rebuilds it from the place and room. */
  location: string;
  /** One of CAMPUS_PLACES. The server sets location, lat and lng from it. */
  placeId?: string;
  /** Room or spot inside the place, e.g. "Room 204". Max 40. */
  room?: string;
  lat?: number;
  lng?: number;
  publish?: boolean;
}

// ---------------------------------------------------------------------------
// Campus places: the Create form's location dropdown, and where its map pins go.
//
// Coordinates are building centres from OpenStreetMap (buildings) and SCU's own
// events feed (outdoor spots). The server trusts only this list: a placeId
// that is not here is a 400, and the pin always comes from here.
// ---------------------------------------------------------------------------

export type CampusPlaceGroup = "Academic" | "Student life" | "Residence halls" | "Athletics" | "Arts" | "Outdoors";

export interface CampusPlace {
  id: string;
  name: string;
  group: CampusPlaceGroup;
  lat: number;
  lng: number;
}

/** Not a place: the Create form's "Somewhere else", which takes free text and gets no pin. */
export const OTHER_PLACE_ID = "other";

export const CAMPUS_PLACES: readonly CampusPlace[] = [
  { id: "admissions", name: "Admission & Enrollment Services", group: "Academic", lat: 37.34988, lng: -121.93882 },
  { id: "alameda-hall", name: "Alameda Hall", group: "Academic", lat: 37.34666, lng: -121.93681 },
  { id: "alumni-science", name: "Alumni Science Hall", group: "Academic", lat: 37.35077, lng: -121.9411 },
  { id: "bergin-hall", name: "Bergin Hall", group: "Academic", lat: 37.34866, lng: -121.93937 },
  { id: "charney-hall", name: "Charney Hall", group: "Academic", lat: 37.35125, lng: -121.9386 },
  { id: "daly-science", name: "Daly Science Center", group: "Academic", lat: 37.35043, lng: -121.94087 },
  { id: "dowd-art", name: "Edward M. Dowd Art and Art History", group: "Academic", lat: 37.3512, lng: -121.9413 },
  { id: "guadalupe-hall", name: "Guadalupe Hall", group: "Academic", lat: 37.35063, lng: -121.93418 },
  { id: "heafey-hall", name: "Heafey Hall", group: "Academic", lat: 37.3491, lng: -121.93965 },
  { id: "kenna-hall", name: "Kenna Hall", group: "Academic", lat: 37.34843, lng: -121.93998 },
  { id: "learning-commons", name: "Learning Commons and Library", group: "Academic", lat: 37.34836, lng: -121.93795 },
  { id: "loyola-hall", name: "Loyola Hall", group: "Academic", lat: 37.34591, lng: -121.9331 },
  { id: "lucas-hall", name: "Lucas Hall", group: "Academic", lat: 37.3511, lng: -121.93969 },
  { id: "oconnor-hall", name: "O'Connor Hall", group: "Academic", lat: 37.34994, lng: -121.94162 },
  { id: "ricard-observatory", name: "Ricard Memorial Observatory", group: "Academic", lat: 37.34784, lng: -121.94111 },
  { id: "st-josephs-hall", name: "Saint Joseph's Hall", group: "Academic", lat: 37.34881, lng: -121.94098 },
  { id: "scdi", name: "Sobrato Campus for Discovery and Innovation (SCDI)", group: "Academic", lat: 37.34915, lng: -121.93851 },
  { id: "vari-hall", name: "Vari Hall", group: "Academic", lat: 37.35053, lng: -121.93934 },
  { id: "varsi-hall", name: "Varsi Hall", group: "Academic", lat: 37.34817, lng: -121.94157 },
  { id: "walsh-admin", name: "Walsh Administration Building", group: "Academic", lat: 37.34937, lng: -121.9403 },

  { id: "adobe-lodge", name: "Adobe Lodge", group: "Student life", lat: 37.34861, lng: -121.94188 },
  { id: "benson", name: "Benson Memorial Center", group: "Student life", lat: 37.34767, lng: -121.93945 },
  { id: "bookstore", name: "Bronco Corner Bookstore", group: "Student life", lat: 37.34774, lng: -121.93885 },
  { id: "cowell-center", name: "Cowell Center", group: "Student life", lat: 37.3482, lng: -121.93565 },
  { id: "donohoe-alumni", name: "Donohoe Alumni House", group: "Student life", lat: 37.34815, lng: -121.9406 },
  { id: "locatelli", name: "Locatelli Center", group: "Student life", lat: 37.34985, lng: -121.93524 },
  { id: "mission-church", name: "Mission Santa Clara de Asís", group: "Student life", lat: 37.34935, lng: -121.94161 },
  { id: "shapell-lounge", name: "Shapell Lounge", group: "Student life", lat: 37.34813, lng: -121.93906 },
  { id: "the-garage", name: "The Garage", group: "Student life", lat: 37.35228, lng: -121.9415 },

  { id: "campisi-hall", name: "Campisi Residence Hall", group: "Residence halls", lat: 37.34784, lng: -121.93666 },
  { id: "casa-italiana", name: "Casa Italiana Residence Hall", group: "Residence halls", lat: 37.34692, lng: -121.93518 },
  { id: "dunne-hall", name: "Dunne Residence Hall", group: "Residence halls", lat: 37.34688, lng: -121.94106 },
  { id: "finn-hall", name: "Finn Residence Hall", group: "Residence halls", lat: 37.34607, lng: -121.93576 },
  { id: "graham-hall", name: "Graham Residence Hall", group: "Residence halls", lat: 37.34742, lng: -121.93739 },
  { id: "mclaughlin-walsh", name: "McLaughlin-Walsh Residence Hall", group: "Residence halls", lat: 37.34749, lng: -121.94095 },
  { id: "nobili-hall", name: "Nobili Residence Hall", group: "Residence halls", lat: 37.34895, lng: -121.94241 },
  { id: "st-clare-hall", name: "Saint Clare Hall", group: "Residence halls", lat: 37.35255, lng: -121.9418 },
  { id: "sanfilippo-hall", name: "Sanfilippo Residence Hall", group: "Residence halls", lat: 37.34766, lng: -121.93614 },
  { id: "sobrato-hall", name: "Sobrato Residence Hall", group: "Residence halls", lat: 37.34678, lng: -121.93607 },
  { id: "swig-hall", name: "Swig Residence Hall", group: "Residence halls", lat: 37.34707, lng: -121.94032 },
  { id: "university-square", name: "University Square", group: "Residence halls", lat: 37.35068, lng: -121.94304 },

  { id: "athletic-excellence", name: "Athletic Excellence Center", group: "Athletics", lat: 37.3487, lng: -121.93448 },
  { id: "leavey-center", name: "Leavey Event Center", group: "Athletics", lat: 37.34917, lng: -121.93523 },
  { id: "malley-center", name: "Malley Center", group: "Athletics", lat: 37.3486, lng: -121.93674 },
  { id: "stevens-soccer", name: "Stevens Soccer Training Center", group: "Athletics", lat: 37.35013, lng: -121.9356 },

  { id: "de-saisset", name: "de Saisset Museum", group: "Arts", lat: 37.34995, lng: -121.94062 },
  { id: "mayer-theatre", name: "Louis B. Mayer Theatre", group: "Arts", lat: 37.34963, lng: -121.94259 },
  { id: "music-dance", name: "Music and Dance Facility", group: "Arts", lat: 37.3502, lng: -121.9426 },

  { id: "bellomy-field", name: "Bellomy Field", group: "Outdoors", lat: 37.3515, lng: -121.9365 },
  { id: "forge-garden", name: "The Forge Garden", group: "Outdoors", lat: 37.35245, lng: -121.93936 },
];

/** The place for an id, or undefined. */
export function campusPlace(id: string): CampusPlace | undefined {
  return CAMPUS_PLACES.find((place) => place.id === id);
}

/** "Benson Memorial Center, Room 105", or the name alone. One rule, used by the form and the server. */
export function placeLabel(place: CampusPlace, room?: string | null): string {
  const spot = room?.trim();
  return spot ? `${place.name}, ${spot}` : place.name;
}

/** Lab 5: "GOING with anonymity accepted; MAYBE or a string 'true' rejected". */
export interface UpToRsvpRequest {
  status: "GOING";
  anonymous?: boolean;
}

export interface Poll {
  id: Id;
  question: string; // max 280, trimmed
  slots: PollSlot[];
}

export interface PollSlot {
  id: Id;
  label: string; // max 120
  order: number; // integer >= 0
  availableCount: number;
  myResponse: boolean | null;
}

/** Lab 5: 2 to 20 slots. */
export interface CreatePollRequest {
  question: string;
  slots: Array<{ label: string; order?: number }>;
}

/** Lab 5: at least one, at most 20. */
export interface RespondPollRequest {
  responses: Array<{ slotId: Id; available: boolean }>;
}

// ---------------------------------------------------------------------------
// Drops
// ---------------------------------------------------------------------------

export interface Drop {
  id: Id;
  author: PublicUser;
  category: DropCategory;
  text: string; // 3 to 80 graphemes
  lat: number;
  lng: number;
  expiresAt: IsoDateTime;
  isActive: boolean;
  hereCount: number;
  goneCount: number;
  myVote: DropVoteKind | null;
}

/**
 * Lab 5: this schema is `.strict()`. A body carrying `authorId`, `createdAt`
 * or `expiresAt` is a 400, not a silently ignored key — a client sending
 * those is not the app.
 */
export interface CreateDropRequest {
  category: DropCategory;
  text: string;
  lat: number; // -90 to 90, finite
  lng: number; // -180 to 180, finite
  clientRef?: string; // 8 to 64 of [A-Za-z0-9_-]
}

/** null withdraws the vote. */
export interface VoteDropRequest {
  vote: DropVoteKind | null;
}

/** Lab 5: integer, 1 to DROPS_RULES_VERSION (2). */
export interface RulesAgreementRequest {
  rulesVersion: number;
}

// ---------------------------------------------------------------------------
// Reports — the Lab 4 abstract Report, narrowed back into its two subclasses.
//
// The database stores one row; these types are what the class diagram means.
// ---------------------------------------------------------------------------

interface ReportBase {
  id: Id;
  reporter: PublicUser;
  reason: ReportReason;
  details: string | null; // max 500
  createdAt: IsoDateTime;
  resolvedAt: IsoDateTime | null;
}

export interface DropReport extends ReportBase {
  targetType: "DROP";
  drop: Drop;
}

export interface UpToReport extends ReportBase {
  targetType: "UPTO";
  upTo: UpTo;
}

export interface MessageReport extends ReportBase {
  targetType: "MESSAGE";
  message: Message;
}

export type Report = DropReport | UpToReport | MessageReport;

export interface SubmitReportRequest {
  reason: ReportReason;
  details?: string;
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export interface Room {
  id: Id;
  type: RoomType;
  name: string | null; // 1 to 80, no line breaks
  members: PublicUser[];
  lastMessage: Message | null;
  unreadCount: number;
  mutedUntil: IsoDateTime | null;
}

/**
 * GET /chat/socket-token: a short-lived token for the live chat socket, which
 * connects straight to the API at NEXT_PUBLIC_API_URL (no cookie crosses
 * hosts). Pass it as `auth: { token }` when connecting. Expires after a
 * minute; fetch a fresh one for each connection.
 */
export interface ChatSocketToken {
  token: string;
}

/** Socket event sent to every member of a room when a message is posted. */
export const CHAT_MESSAGE_EVENT = "message:new";

export interface Message {
  id: Id;
  roomId: Id;
  sender: PublicUser;
  content: string;
  revision: number; // integer 0 to 50
  createdAt: IsoDateTime;
}

export interface CreateRoomRequest {
  type: RoomType;
  name?: string;
  memberIds: Id[]; // 1 to 20
}

export interface RenameRoomRequest {
  name: string; // 1 to 80, trimmed, no line breaks
}

/**
 * Lab 5: "adding people needs exactly one list: both or neither is rejected".
 * Supply userIds OR usernames, never both and never neither. Each list is
 * 1 to 20 entries.
 */
export interface AddMembersRequest {
  userIds?: Id[];
  usernames?: string[];
}

export interface SendMessageRequest {
  content: string;
}

/** Lab 5: null unmutes, an ISO time mutes, plain words are rejected. */
export interface MuteRoomRequest {
  mutedUntil: IsoDateTime | null;
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export interface PendingEventsResponse {
  events: CampusEvent[];
  total: number;
}

export interface FlyerUploadResponse {
  /** A draft the admin edits before approving. Not yet persisted as an event. */
  draft: Pick<
    CampusEvent,
    "title" | "description" | "startsAt" | "endsAt" | "location" | "category"
  >;
  confidence: number;
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export interface Notification {
  id: Id;
  kind: string;
  title: string;
  body: string | null;
  href: string | null;
  readAt: IsoDateTime | null;
  createdAt: IsoDateTime;
}

export interface ListNotificationsResponse {
  notifications: Notification[];
  unreadCount: number;
}

/**
 * GET /notifications/push/key. The VAPID public key a browser needs to
 * subscribe. Null when the server has no keys configured, in which case the
 * client hides the "turn on" control rather than offering something broken.
 */
export interface PushKeyResponse {
  publicKey: string | null;
}

/** The browser's PushSubscription.toJSON(), narrowed to what the server stores. */
export interface PushSubscribeRequest {
  endpoint: string; // https URL, max 2048
  keys: { p256dh: string; auth: string };
}

export interface PushUnsubscribeRequest {
  endpoint: string;
}

// ---------------------------------------------------------------------------
// The route table, as types. Import this in both the client and the server so
// a path typo is a compile error rather than a 404 found on integration day.
// ---------------------------------------------------------------------------

export const ROUTES = {
  signUp: "POST /auth/signup",
  signIn: "POST /auth/signin",
  googleSignIn: "POST /auth/google",
  me: "GET /auth/me",
  updateMe: "PATCH /auth/me",
  deleteAccount: "POST /auth/delete",
  signOut: "POST /auth/signout",
  forgotPassword: "POST /auth/forgot",
  resetPassword: "POST /auth/reset",

  sendCode: "POST /verify/send",
  confirmCode: "POST /verify/confirm",
  switchAccount: "POST /verify/switch",

  listEvents: "GET /events",
  getEvent: "GET /events/:id",
  rsvp: "POST /events/:id/rsvp",
  rsvpSync: "POST /events/rsvp/sync",
  listSources: "GET /sources",

  createUpTo: "POST /uptos",
  getUpTo: "GET /uptos/:id",
  getSharedUpTo: "GET /u/:slug",
  rsvpUpTo: "POST /uptos/:id/rsvp",
  reportUpTo: "POST /uptos/:id/report",
  createPoll: "POST /uptos/:id/poll",
  respondPoll: "POST /uptos/:id/poll/respond",

  listDrops: "GET /drops",
  createDrop: "POST /drops",
  voteDrop: "POST /drops/:id/vote",
  reportDrop: "POST /drops/:id/report",
  rulesAgreement: "POST /drops/rules-agreement",

  listRooms: "GET /chat/rooms",
  createRoom: "POST /chat/rooms",
  renameRoom: "PATCH /chat/rooms/:id",
  addMembers: "POST /chat/rooms/:id/members",
  listMessages: "GET /chat/rooms/:id/messages",
  sendMessage: "POST /chat/rooms/:id/messages",
  muteRoom: "POST /chat/rooms/:id/mute",
  reportMessage: "POST /chat/messages/:id/report",
  chatSocketToken: "GET /chat/socket-token",

  pendingEvents: "GET /admin/events/pending",
  approveEvent: "POST /admin/events/:id/approve",
  rejectEvent: "POST /admin/events/:id/reject",
  uploadFlyer: "POST /admin/flyer",
  listReports: "GET /admin/reports",

  listNotifications: "GET /notifications",
  markNotificationsRead: "POST /notifications/read",
  pushKey: "GET /notifications/push/key",
  pushSubscribe: "POST /notifications/push/subscribe",
  pushUnsubscribe: "POST /notifications/push/unsubscribe",
} as const;

export type RouteKey = keyof typeof ROUTES;
