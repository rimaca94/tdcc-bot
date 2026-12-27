import 'dotenv/config';
import sharp from 'sharp';
import Database from 'better-sqlite3';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, EmbedBuilder,
  Events, GatewayIntentBits, REST, Routes, StringSelectMenuBuilder, LabelBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits, ChannelType
} from 'discord.js';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';

const { DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !DISCORD_CLIENT_ID || !DISCORD_GUILD_ID) throw new Error('Missing DISCORD_TOKEN, DISCORD_CLIENT_ID or DISCORD_GUILD_ID');
const PORT = Number(process.env.PORT || 3000);
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD || '';
const DASHBOARD_URL = process.env.DASHBOARD_URL || '';
const LEADER_ROLE = process.env.LEADER_ROLE_NAME || 'Líder';
const OFFICER_ROLE = process.env.OFFICER_ROLE_NAME || 'Officer';
const CAPACITY = 50;
const DEFAULT_DURATION_DAYS = 7;

const countries = ['Portugal', 'Espanha', 'França', 'Polónia', 'Suíça', 'Suécia'];
const applicationCountries = [
  { label: 'Portugal', value: 'Portugal', emoji: '🇵🇹' },
  { label: 'Spain', value: 'Espanha', emoji: '🇪🇸' },
  { label: 'France', value: 'França', emoji: '🇫🇷' },
  { label: 'Poland', value: 'Polónia', emoji: '🇵🇱' },
  { label: 'Switzerland', value: 'Suíça', emoji: '🇨🇭' },
  { label: 'Sweden', value: 'Suécia', emoji: '🇸🇪' },
  { label: 'Other', value: 'Other', emoji: '🌍' }
];
const districts = [
  { name: 'Rustvale', tier: 1 }, { name: 'Fairfield', tier: 1 },
  { name: 'Dustbowl', tier: 1 }, { name: 'Redstone', tier: 1 },
  { name: 'Loneford', tier: 1 }, { name: 'Cascadas', tier: 1 },
  { name: 'Fallrock', tier: 2 }, { name: 'Rivertown', tier: 2 },
  { name: 'El Peso', tier: 2 }, { name: 'Highlands', tier: 3 }
];
function normalizeSettlement(input) {
  const match = String(input || '').trim().match(/^(.+?)\s*(?:#|-)?\s*(\d{1,2})$/);
  if (!match) throw new Error('Indica o distrito e o número, por exemplo: Highlands 45.');
  const district = districts.find(x => x.name.toLowerCase() === match[1].trim().toLowerCase());
  const number = Number(match[2]);
  if (!district) throw new Error('Distrito inválido. Escolhe um dos 10 distritos do mapa.');
  if (!Number.isInteger(number) || number < 1 || number > 51) throw new Error('O número do settlement tem de estar entre 1 e 51.');
  return { district: district.name, number, tier: district.tier, label: district.name + ' ' + number };
}
const ranks = ['👑 Líder', '🛡️ Officer', '🏆 TDCC origin', '⚔️ Fighter', '🐣 Recruta'];
const clanMemberRoleName = 'TDCC';
const rankAliases = {
  '👑 Líder': ['👑 Líder', 'Líder'],
  '🛡️ Officer': ['🛡️ Officer', 'Officer'],
  '🏆 TDCC origin': ['TDCC origin'],
  '⚔️ Fighter': ['⚔️ Fighter', 'Fighter'],
  '🐣 Recruta': ['🐣 Recruta', 'Recruta']
};
const countryRoleAliases = {
  Portugal: ['Portugal PT', '🇵🇹 Portugal', 'Portugal'],
  Polónia: ['🇵🇱 Polónia', 'Polónia'],
  Suíça: ['🇨🇭 Suíça', 'Suíça'],
  Suécia: ['🇸🇪 Suécia', 'Suécia'],
  Espanha: ['España ES', '🇪🇸 Espanha', 'Espanha', '🇪🇸 Spain'],
  França: ['France FR', '🇫🇷 France', 'France', 'França']
};
const rankRoleSpecs = [
  { name: '👑 Líder', aliases: ['Líder'], color: 0xF1C40F },
  { name: '🛡️ Officer', aliases: ['Officer'], color: 0xE67E22 },
  { name: '⚔️ Fighter', aliases: ['Fighter'], color: 0xE74C3C },
  { name: '🐣 Recruta', aliases: ['Recruta'], color: 0x2ECC71 }
];
const countryRoleSpecs = [
  { name: 'Portugal PT', aliases: ['Portugal PT', '🇵🇹 Portugal', 'Portugal'], color: 0x2ECC71 },
  { name: 'España ES', aliases: ['España ES', '🇪🇸 Espanha', 'Espanha', '🇪🇸 Spain'], color: 0xE74C3C },
  { name: 'France FR', aliases: ['France FR', '🇫🇷 France', 'France', 'França'], color: 0x3498DB },
  { name: '🇵🇱 Polónia', aliases: ['Polónia'], color: 0xE74C3C },
  { name: '🇨🇭 Suíça', aliases: ['Suíça'], color: 0xFFFFFF },
  { name: '🇸🇪 Suécia', aliases: ['Suécia'], color: 0x3498DB }
];

fs.mkdirSync('/app/data', { recursive: true });
const db = new Database('/app/data/tdcc.sqlite');
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec([
  'CREATE TABLE IF NOT EXISTS wipes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, capacity INTEGER NOT NULL DEFAULT 50, status TEXT NOT NULL DEFAULT "open", created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)',
  'CREATE TABLE IF NOT EXISTS votes (wipe_id INTEGER NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, vote TEXT NOT NULL CHECK(vote IN ("yes","maybe","no")), country TEXT, server TEXT, joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(wipe_id,user_id), FOREIGN KEY(wipe_id) REFERENCES wipes(id))',
  'CREATE TABLE IF NOT EXISTS servers (wipe_id INTEGER NOT NULL, user_id TEXT NOT NULL, server TEXT NOT NULL, PRIMARY KEY(wipe_id,user_id))'
].join(';\n'));
function ensureColumn(table, column, definition) {
  const columns = db.prepare('PRAGMA table_info(' + table + ')').all();
  if (!columns.some(x => x.name === column)) db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + definition);
}
ensureColumn('votes', 'settlement', 'TEXT');
ensureColumn('votes', 'coord_x', 'TEXT');
ensureColumn('votes', 'coord_y', 'TEXT');
ensureColumn('votes', 'yes_since', 'TEXT');
ensureColumn('votes', 'updated_at', 'TEXT');
db.exec([
  'CREATE TABLE IF NOT EXISTS profiles (user_id TEXT PRIMARY KEY, username TEXT NOT NULL, country TEXT, rank TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)',
  'CREATE TABLE IF NOT EXISTS panel_messages (wipe_id INTEGER PRIMARY KEY, channel_id TEXT NOT NULL, message_id TEXT NOT NULL, FOREIGN KEY(wipe_id) REFERENCES wipes(id))',
  'CREATE TABLE IF NOT EXISTS game_details (wipe_id INTEGER NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, server TEXT, settlement TEXT, coord_x TEXT, coord_y TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(wipe_id,user_id), FOREIGN KEY(wipe_id) REFERENCES wipes(id))',
  'CREATE TABLE IF NOT EXISTS settlement_history (id INTEGER PRIMARY KEY AUTOINCREMENT, wipe_id INTEGER NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, from_district TEXT, from_number INTEGER, from_tier INTEGER, to_district TEXT NOT NULL, to_number INTEGER NOT NULL, to_tier INTEGER NOT NULL, changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, source TEXT NOT NULL DEFAULT "discord", FOREIGN KEY(wipe_id) REFERENCES wipes(id))',
  'CREATE TABLE IF NOT EXISTS bot_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)',
  "CREATE TABLE IF NOT EXISTS raids (id INTEGER PRIMARY KEY AUTOINCREMENT, wipe_id INTEGER NOT NULL, requester_id TEXT NOT NULL, requester_username TEXT NOT NULL, urgency TEXT NOT NULL DEFAULT 'urgent', server TEXT, district TEXT NOT NULL, settlement_no INTEGER NOT NULL, tier INTEGER NOT NULL, coord_x TEXT, coord_y TEXT, voice_channel_id TEXT, voice_channel_name TEXT, details TEXT, channel_id TEXT, message_id TEXT, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, resolved_at TEXT, resolved_by TEXT, FOREIGN KEY(wipe_id) REFERENCES wipes(id))",
  'CREATE TABLE IF NOT EXISTS raid_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, server TEXT NOT NULL, started_by TEXT NOT NULL, started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, ended_at TEXT, status TEXT NOT NULL DEFAULT "active")',
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_raid_sessions_single_active ON raid_sessions(status) WHERE status='active'",
  'CREATE TABLE IF NOT EXISTS raid_session_members (session_id INTEGER NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, district TEXT, settlement_no INTEGER, tier INTEGER, coord_x TEXT, coord_y TEXT, joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(session_id,user_id), FOREIGN KEY(session_id) REFERENCES raid_sessions(id) ON DELETE CASCADE)',
  'CREATE INDEX IF NOT EXISTS idx_raid_session_members_user ON raid_session_members(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_raids_wipe_status ON raids(wipe_id,status)',
  'CREATE INDEX IF NOT EXISTS idx_raids_requester_status ON raids(requester_id,status)',
  "CREATE TABLE IF NOT EXISTS raid_responses (raid_id INTEGER NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, response TEXT NOT NULL CHECK(response IN ('helping','unavailable')), updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(raid_id,user_id), FOREIGN KEY(raid_id) REFERENCES raids(id) ON DELETE CASCADE)",
  'CREATE TABLE IF NOT EXISTS raid_preferences (user_id TEXT PRIMARY KEY, opted_out INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)',
  "CREATE TABLE IF NOT EXISTS clan_applications (user_id TEXT PRIMARY KEY, discord_username TEXT NOT NULL, game_username TEXT, experience TEXT, motivation TEXT, availability TEXT, country TEXT, language TEXT, status TEXT NOT NULL DEFAULT 'awaiting_form', joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, submitted_at TEXT, reviewed_at TEXT, reviewed_by TEXT, arrival_message_id TEXT, application_message_id TEXT)",
  "CREATE TABLE IF NOT EXISTS member_entry_history (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, discord_username TEXT NOT NULL, joined_at TEXT NOT NULL, arrival_message_id TEXT, guild_id TEXT NOT NULL)",
  'CREATE INDEX IF NOT EXISTS idx_member_entry_history_user ON member_entry_history(user_id, joined_at)',
  "CREATE TABLE IF NOT EXISTS country_role_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, country_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, reviewed_at TEXT, reviewed_by TEXT, role_id TEXT, message_id TEXT)",
  'INSERT OR IGNORE INTO profiles(user_id,username,country) SELECT v.user_id,v.username,v.country FROM votes v WHERE v.rowid IN (SELECT MAX(rowid) FROM votes GROUP BY user_id)',
  'INSERT OR IGNORE INTO game_details(wipe_id,user_id,username,server,settlement,coord_x,coord_y,updated_at) SELECT wipe_id,user_id,username,server,settlement,coord_x,coord_y,COALESCE(updated_at,joined_at) FROM votes WHERE server IS NOT NULL OR settlement IS NOT NULL OR coord_x IS NOT NULL OR coord_y IS NOT NULL',
  "UPDATE votes SET yes_since=COALESCE(yes_since,joined_at),updated_at=COALESCE(updated_at,joined_at) WHERE vote='yes'",
  'UPDATE votes SET updated_at=COALESCE(updated_at,joined_at) WHERE updated_at IS NULL',
  'UPDATE votes SET server=(SELECT s.server FROM servers s WHERE s.wipe_id=votes.wipe_id AND s.user_id=votes.user_id) WHERE server IS NULL AND EXISTS(SELECT 1 FROM servers s WHERE s.wipe_id=votes.wipe_id AND s.user_id=votes.user_id)'
].join(';\n'));
ensureColumn('game_details', 'district', 'TEXT');
ensureColumn('game_details', 'settlement_no', 'INTEGER');
ensureColumn('game_details', 'tier', 'INTEGER');
ensureColumn('raids', 'session_id', 'INTEGER');
ensureColumn('raid_sessions', 'wipe_id', 'INTEGER');
ensureColumn('raid_sessions', 'planned_end_at', 'TEXT');
ensureColumn('clan_applications', 'country', 'TEXT');
ensureColumn('clan_applications', 'language', 'TEXT');
ensureColumn('clan_applications', 'rob_run_id', 'TEXT');
ensureColumn('clan_applications', 'left_at', 'TEXT');
ensureColumn('clan_applications', 'leave_message_id', 'TEXT');
db.prepare("SELECT * FROM game_details WHERE settlement IS NOT NULL AND district IS NULL").all().forEach(row => {
  try {
    const parsed = normalizeSettlement(row.settlement);
    db.prepare('UPDATE game_details SET district=?,settlement_no=?,tier=?,settlement=? WHERE wipe_id=? AND user_id=?')
      .run(parsed.district, parsed.number, parsed.tier, parsed.label, row.wipe_id, row.user_id);
  } catch { /* legacy free-text values remain visible, but are not treated as verified map locations */ }
});


const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildInvites, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMembers, GatewayIntentBits.MessageContent] });
const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
const commands = [
  { name: 'wipe-start', description: 'Criar um wipe de 7 dias por defeito (apenas Líder)', options: [
    { name: 'titulo', description: 'Nome do wipe', type: 3, required: true },
    { name: 'inicio', description: 'Data/hora ISO; por defeito começa agora', type: 3, required: false },
    { name: 'duracao', description: 'Duração em dias (por defeito 7)', type: 4, required: false, min_value: 1, max_value: 30 }
  ]},
  { name: 'wipe-vote', description: 'Registar ou alterar disponibilidade', options: [
    { name: 'voto', description: 'Disponibilidade', type: 3, required: true, choices: [{ name: 'Sim', value: 'yes' }, { name: 'Talvez', value: 'maybe' }, { name: 'Não', value: 'no' }] },
    { name: 'pais', description: 'País', type: 3, required: false, choices: countries.map(x => ({ name: x, value: x })) }
  ]},
  { name: 'wipe-server', description: 'Indicar o servidor onde vais jogar', options: [
    { name: 'servidor', description: 'Nome/número do servidor', type: 3, required: true }
  ]},
  { name: 'wipe-settlement', description: 'Atualizar distrito, número e localização da tua casa', options: [
    { name: 'distrito', description: 'Distrito onde tens casa', type: 3, required: true,
      choices: districts.map(x => ({ name: x.name + ' · Tier ' + x.tier, value: x.name })) },
    { name: 'numero', description: 'Número do settlement (1 a 51)', type: 4, required: true, min_value: 1, max_value: 51 },
    { name: 'x', description: 'Coordenada X (opcional)', type: 10, required: false },
    { name: 'y', description: 'Coordenada Y (opcional)', type: 10, required: false }
  ]},
  { name: 'wipe-status', description: 'Ver vagas, lista de espera e disponibilidade' },
  { name: 'wipe-list', description: 'Ver confirmados e lista de espera' },
  { name: 'wipe-close', description: 'Fechar inscrições (Líder/Officer)' },
  { name: 'wipe-reopen', description: 'Reabrir inscrições (Líder/Officer)' },
  { name: 'tdcc-painel', description: 'Publicar ou atualizar painel de inscrição' },
  { name: 'tdcc-dashboard', description: 'Ver o link do dashboard privado' },
  { name: 'tdcc-revoke', description: 'Revoke a TDCC member approval; they must apply again', options: [
    { name: 'member', description: 'Member whose TDCC approval should be revoked', type: 6, required: true }
  ]},
  { name: 'server-next', description: 'Set the next TDCC game server (Leader/Officer)', options: [
    { name: 'servidor', description: 'Number or name of the next server', type: 3, required: true, max_length: 100 }
  ]},
  { name: 'server-next-clear', description: 'Clear the next planned game server (Leader/Officer)' },
  { name: 'raid', description: 'Request reinforcements because your base is being raided', options: [
    { name: 'urgency', description: 'Priority of the request', type: 3, required: false, choices: [
      { name: '🚨 Urgent', value: 'urgent' }, { name: 'Normal', value: 'normal' }
    ]},
    { name: 'details', description: 'Additional information for the responders', type: 3, required: false, max_length: 200 }
  ]},
  { name: 'raid-status', description: 'View open raid alerts for the current game session' },
  { name: 'raid-optin', description: 'Re-enable Raid Response notifications for this game session' },
  { name: 'raid-optout', description: 'Stop receiving Raid Response notifications' },
  { name: 'raid-history', description: 'View recent raid requests (staff only)' },
  { name: 'raid-session-start', description: 'Start a current game session (Leader/Officer)', options: [
    { name: 'server', description: 'Current game server number or name', type: 3, required: true, max_length: 100 },
    { name: 'wipe', description: 'Wipe ID or exact title currently being played', type: 3, required: true, max_length: 100 },
    { name: 'inicio', description: 'Optional start date/time in ISO 8601 with timezone (e.g. 2026-12-21T00:00:00Z)', type: 3, required: false, max_length: 40 },
    { name: 'fim', description: 'Optional planned end date/time in ISO 8601 with timezone (e.g. 2026-12-27T23:59:00Z)', type: 3, required: false, max_length: 40 }
  ]},
  { name: 'raid-session-end', description: 'End the current game session (Leader/Officer)' },
  { name: 'raid-session-location', description: 'Set your base location for the current game session', options: [
    { name: 'district', description: 'Current district', type: 3, required: true, choices: districts.map(x => ({ name: x.name + ' · Tier ' + x.tier, value: x.name })) },
    { name: 'settlement', description: 'Settlement number (1–51)', type: 4, required: true, min_value: 1, max_value: 51 },
    { name: 'x', description: 'Coordinate X (optional)', type: 10, required: false },
    { name: 'y', description: 'Coordinate Y (optional)', type: 10, required: false }
  ]},
  { name: 'tdcc-help', description: 'Ajuda do TDCC Bot' }
];

const latestWipe = () => db.prepare("SELECT * FROM wipes WHERE status='open' ORDER BY id DESC LIMIT 1").get();
const latestAnyWipe = () => db.prepare('SELECT * FROM wipes ORDER BY id DESC LIMIT 1').get();
const getWipe = id => db.prepare('SELECT * FROM wipes WHERE id=?').get(id);

function upsertProfile(userId, username, country) {
  db.prepare('INSERT INTO profiles(user_id,username,country) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username,country=COALESCE(excluded.country,profiles.country),updated_at=CURRENT_TIMESTAMP')
    .run(userId, username, country || null);
}
function rawRows(wipeId) {
  return db.prepare("SELECT v.wipe_id,v.user_id,v.username,v.vote,v.country,v.joined_at,v.yes_since,v.updated_at,g.server,g.settlement,g.district,g.settlement_no,g.tier,g.coord_x,g.coord_y,p.rank AS rank FROM votes v LEFT JOIN profiles p ON p.user_id=v.user_id LEFT JOIN game_details g ON g.wipe_id=v.wipe_id AND g.user_id=v.user_id WHERE v.wipe_id=? ORDER BY CASE v.vote WHEN 'yes' THEN 0 WHEN 'maybe' THEN 1 ELSE 2 END,CASE WHEN v.vote='yes' THEN COALESCE(v.yes_since,v.joined_at) ELSE v.joined_at END,v.joined_at").all(wipeId);
}
function roster(wipeId) {
  const list = rawRows(wipeId);
  const yes = list.filter(x => x.vote === 'yes');
  const confirmedIds = new Set(yes.slice(0, CAPACITY).map(x => x.user_id));
  let seat = 0, queue = 0;
  return list.map(x => {
    let state = x.vote, position = null;
    if (x.vote === 'yes' && confirmedIds.has(x.user_id)) { seat += 1; position = seat; state = 'confirmed'; }
    else if (x.vote === 'yes') { queue += 1; position = queue; state = 'waiting'; }
    return { ...x, state, seatPosition: state === 'confirmed' ? position : null, waitPosition: state === 'waiting' ? position : null };
  });
}
function statsFor(wipeId) {
  const list = roster(wipeId);
  return {
    confirmed: list.filter(x => x.state === 'confirmed').length,
    waiting: list.filter(x => x.state === 'waiting').length,
    maybe: list.filter(x => x.vote === 'maybe').length,
    no: list.filter(x => x.vote === 'no').length,
    yesTotal: list.filter(x => x.vote === 'yes').length,
    total: list.length
  };
}
function setVote(wipeId, userId, username, vote, country) {
  if (!['yes', 'maybe', 'no'].includes(vote)) throw new Error('Voto inválido.');
  db.transaction(() => {
    const previous = db.prepare('SELECT * FROM votes WHERE wipe_id=? AND user_id=?').get(wipeId, userId);
    const yesSince = vote === 'yes'
      ? (previous && previous.vote === 'yes' ? (previous.yes_since || previous.joined_at) : new Date().toISOString())
      : null;
    db.prepare('INSERT INTO votes(wipe_id,user_id,username,vote,country,yes_since,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(wipe_id,user_id) DO UPDATE SET username=excluded.username,vote=excluded.vote,country=COALESCE(excluded.country,votes.country),yes_since=excluded.yes_since,updated_at=excluded.updated_at')
      .run(wipeId, userId, username, vote, country || null, yesSince, new Date().toISOString());
    upsertProfile(userId, username, country || null);
  })();
}
function updateGameDetails(wipeId, userId, username, values, source = 'discord') {
  const now = new Date().toISOString();
  const previous = db.prepare('SELECT * FROM game_details WHERE wipe_id=? AND user_id=?').get(wipeId, userId);
  let district = previous?.district || null;
  let number = previous?.settlement_no || null;
  let tier = previous?.tier || null;
  if (values.settlement !== undefined && values.settlement !== null && String(values.settlement).trim()) {
    const parsed = normalizeSettlement(values.settlement);
    district = parsed.district; number = parsed.number; tier = parsed.tier;
  }
  if (values.district !== undefined || values.settlementNo !== undefined) {
    const candidateDistrict = values.district !== undefined ? values.district : district;
    const candidateNumber = values.settlementNo !== undefined ? Number(values.settlementNo) : number;
    const def = districts.find(x => x.name === candidateDistrict);
    if (!def) throw new Error('Distrito inválido.');
    if (!Number.isInteger(candidateNumber) || candidateNumber < 1 || candidateNumber > 51) {
      throw new Error('O número do settlement tem de estar entre 1 e 51.');
    }
    district = def.name; number = candidateNumber; tier = def.tier;
  }
  const settlement = district && number ? district + ' ' + number : (previous?.settlement || null);
  const locationChanged = district && number &&
    (!previous || previous.district !== district || Number(previous.settlement_no) !== number);
  const tx = db.transaction(() => {
    if (locationChanged) {
      db.prepare(`INSERT INTO settlement_history(
        wipe_id,user_id,username,from_district,from_number,from_tier,to_district,to_number,to_tier,changed_at,source
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(
        wipeId, userId, username, previous?.district || null, previous?.settlement_no || null,
        previous?.tier || null, district, number, tier, now, source
      );
    }
    db.prepare(`INSERT INTO game_details(wipe_id,user_id,username,server,settlement,district,settlement_no,tier,coord_x,coord_y,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(wipe_id,user_id) DO UPDATE SET username=excluded.username,
      server=COALESCE(excluded.server,game_details.server),settlement=COALESCE(excluded.settlement,game_details.settlement),
      district=COALESCE(excluded.district,game_details.district),settlement_no=COALESCE(excluded.settlement_no,game_details.settlement_no),
      tier=COALESCE(excluded.tier,game_details.tier),coord_x=COALESCE(excluded.coord_x,game_details.coord_x),
      coord_y=COALESCE(excluded.coord_y,game_details.coord_y),updated_at=excluded.updated_at`)
      .run(wipeId, userId, username, values.server || null, settlement,
        district, number, tier, values.x || null, values.y || null, now);
  });
  tx();
  upsertProfile(userId, username, null);
}
function updateCountry(wipeId, userId, username, country) {
  if (country && !countries.includes(country)) throw new Error('País inválido.');
  if (!db.prepare('SELECT 1 FROM votes WHERE wipe_id=? AND user_id=?').get(wipeId, userId)) throw new Error('Regista primeiro a tua disponibilidade.');
  db.prepare('UPDATE votes SET country=?,updated_at=? WHERE wipe_id=? AND user_id=?').run(country || null, new Date().toISOString(), wipeId, userId);
  if (country) upsertProfile(userId, username, country);
  else db.prepare('UPDATE profiles SET country=NULL,updated_at=CURRENT_TIMESTAMP WHERE user_id=?').run(userId);
}

function getActiveRaidSession() {
  return db.prepare("SELECT s.*,w.title AS wipe_title FROM raid_sessions s LEFT JOIN wipes w ON w.id=s.wipe_id WHERE s.status='active' ORDER BY s.id DESC LIMIT 1").get() || null;
}
function getRaidSessionMember(sessionId, userId) {
  if (!sessionId || !userId) return null;
  return db.prepare('SELECT * FROM raid_session_members WHERE session_id=? AND user_id=?').get(sessionId, userId) || null;
}
function isRaidSessionParticipant(sessionId, userId) {
  return Boolean(getRaidSessionMember(sessionId, userId));
}
function getRaid(raidId) {
  return db.prepare('SELECT r.*,w.title AS wipe_title,s.server AS session_server FROM raids r LEFT JOIN wipes w ON w.id=r.wipe_id LEFT JOIN raid_sessions s ON s.id=r.session_id WHERE r.id=?').get(raidId);
}
function getRaidResponses(raidId) {
  return db.prepare("SELECT * FROM raid_responses WHERE raid_id=? ORDER BY CASE response WHEN 'helping' THEN 0 ELSE 1 END,updated_at").all(raidId);
}
function raidEmbed(raidId) {
  const raid = getRaid(raidId);
  if (!raid) throw new Error('Raid request not found.');
  const responses = getRaidResponses(raidId);
  const helpers = responses.filter(x => x.response === 'helping');
  const unavailable = responses.filter(x => x.response === 'unavailable');
  const names = rows => rows.length ? rows.slice(0, 15).map(x => '<@' + x.user_id + '>').join(', ') : '—';
  const base = raid.district + ' ' + raid.settlement_no + ' · Tier ' + raid.tier;
  const voice = raid.voice_channel_id ? '<#' + raid.voice_channel_id + '>' : (raid.voice_channel_name || 'Voice channel not identified');
  const coords = raid.coord_x || raid.coord_y ? String(raid.coord_x || '?') + ', ' + String(raid.coord_y || '?') : 'Not provided';
  const sessionLine = raid.session_id ? '**Current session:** ' + (raid.session_server || raid.server || 'Not set') : '**Legacy wipe:** ' + (raid.wipe_title || 'Unknown');
  return new EmbedBuilder()
    .setColor(raid.status === 'open' ? (raid.urgency === 'urgent' ? 0xD94B55 : 0xD99B43) : 0x65727C)
    .setTitle((raid.status === 'open' ? '🚨 RAID ALERT' : '🏁 RAID RESOLVED') + ' · ' + raid.requester_username)
    .setDescription(
      sessionLine +
      '\n**Request:** My base is being raided' +
      '\n**Server:** ' + (raid.session_server || raid.server || 'Not registered') +
      '\n**Base:** **' + base + '**' +
      '\n**Coordinates:** ' + coords +
      '\n**Voice call:** ' + voice +
      '\n**Urgency:** ' + (raid.urgency === 'urgent' ? '🚨 Urgent' : 'Normal') +
      (raid.details ? '\n**Additional information:** ' + raid.details : '') +
      '\n**Created:** ' + formatRaidDate(raid.created_at) +
      (raid.status === 'open' ? '' : '\n**Resolved:** ' + formatRaidDate(raid.resolved_at))
    )
    .addFields(
      { name: '🏃 Responding (' + helpers.length + ')', value: names(helpers), inline: false },
      { name: '⛔ Unavailable (' + unavailable.length + ')', value: names(unavailable), inline: false }
    )
    .setFooter({ text: 'TDCC · Raid Response · Request #' + raid.id });
}
function raidComponents(raidId, disabled = false) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('raid_help_' + raidId).setLabel('I can help').setEmoji('🏃').setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId('raid_unavailable_' + raidId).setLabel("Can't help").setEmoji('⛔').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId('raid_resolve_' + raidId).setLabel('Resolved').setEmoji('🏁').setStyle(ButtonStyle.Danger).setDisabled(disabled)
  )];
}
function raidRequestComponents(session) {
  const active = Boolean(session);
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('raid_request_help').setLabel('I AM BEING RAIDED').setEmoji('🚨').setStyle(ButtonStyle.Danger).setDisabled(!active)
  )];
}
function raidPanelEmbed(session, participantCount) {
  const description = session
    ? '**Current game session is active.**\n**Server:** ' + session.server +
      '\n**Selected wipe:** ' + (session.wipe_title || ('#' + session.wipe_id)) +
      (session.started_at ? '\n**Started:** ' + formatRaidDate(session.started_at) : '') +
      (session.planned_end_at ? '\n**Planned end:** ' + formatRaidDate(session.planned_end_at) : '') +
      '\n**Confirmed players with Conflict access:** ' + participantCount +
      '\n\nAll confirmed participants in this selected wipe are added automatically. The next wipe registration list does not change this session.'
    : '**No current game session is active.**\nA Leader or Officer must start one with /raid-session-start, selecting the wipe currently being played and entering its server.';
  return new EmbedBuilder()
    .setColor(session ? 0x16A6B8 : 0x65727C)
    .setTitle('🎮 TDCC · CURRENT GAME SESSION')
    .setDescription(description)
    .addFields(
      { name: 'Conflict category access', value: 'All confirmed participants (Yes, within the wipe capacity) in the selected wipe automatically receive the Wipe Participant role and access to every channel in Conflict. Waiting list, Maybe and No are not included.', inline: false },
      { name: 'Set your current base', value: 'Use /raid-session-location to set your current base for raid alerts. This is separate from the next wipe registration.', inline: false },
      { name: 'Emergency alerts', value: 'Confirmed participants receive @Raid Response automatically unless they use /raid-optout. Use /raid-optin to re-enable alerts.', inline: false }
    )
    .setFooter({ text: 'TDCC · Current wipe access · Independent from future wipe registrations' });
}
async function ensureRaidPanel(guild) {
  const channel = guild.channels.cache.find(ch => ch.name === '🚨・raid-alertas' && ch.type === ChannelType.GuildText);
  if (!channel) { console.error('Raid alerts channel not found; persistent session panel was not published.'); return; }
  const session = getActiveRaidSession();
  const participantCount = session ? db.prepare('SELECT COUNT(*) AS count FROM raid_session_members WHERE session_id=?').get(session.id).count : 0;
  const savedId = db.prepare("SELECT value FROM bot_settings WHERE key='raid_panel_message_id'").get()?.value;
  let message = null;
  if (savedId) message = await channel.messages.fetch(savedId).catch(() => null);
  const payload = { embeds: [raidPanelEmbed(session, participantCount)], components: raidRequestComponents(session) };
  if (message) { await message.edit(payload); console.log('Persistent current game session panel updated.'); }
  else {
    message = await channel.send(payload);
    db.prepare("INSERT INTO bot_settings(key,value) VALUES('raid_panel_message_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").run(message.id);
    console.log('Persistent current game session panel published.');
  }
  if (message && !message.pinned) await message.pin('Keep the TDCC current game session panel visible');
}
async function refreshRaidMessage(raidId) {
  const raid = getRaid(raidId);
  if (!raid || !raid.channel_id || !raid.message_id) return;
  try {
    const channel = await client.channels.fetch(raid.channel_id);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(raid.message_id);
    await message.edit({ embeds: [raidEmbed(raidId)], components: raidComponents(raidId, raid.status !== 'open') });
  } catch (error) { console.warn('Could not update raid alert #' + raidId + ': ' + error.message); }
}
function isTdccMember(member) {
  return Boolean(member && member.roles.cache.some(role => tdccRoomMembershipAliases.includes(role.name)));
}
async function invalidateFormerDiscordMembers(guild) {
  let members;
  try {
    members = await guild.members.fetch();
  } catch (error) {
    console.error('Could not verify existing Discord membership before access sync; fresh-entry enforcement remains active for future joins: ' + error.message);
    return null;
  }
  const former = db.prepare("SELECT user_id FROM clan_applications WHERE status!='left_server'").all()
    .filter(row => !members.has(row.user_id));
  if (!former.length) {
    console.log('Former-member approval reconciliation complete: no departed applicants found.');
    return members;
  }
  const activeSession = getActiveRaidSession();
  const update = db.prepare("UPDATE clan_applications SET status='left_server',application_message_id=NULL WHERE user_id=?");
  const removeSessionMember = activeSession
    ? db.prepare('DELETE FROM raid_session_members WHERE session_id=? AND user_id=?')
    : null;
  db.transaction(() => {
    for (const row of former) {
      update.run(row.user_id);
      if (removeSessionMember) removeSessionMember.run(activeSession.id, row.user_id);
    }
  })();
  console.log('Former-member approval reconciliation complete: ' + former.length + ' absent user(s) now require a fresh TDCC application.');
  return members;
}
function hasApprovedClanAccess(member) {
  if (!member || member.user?.bot) return false;
  const application = db.prepare('SELECT status FROM clan_applications WHERE user_id=?').get(member.id);
  return application ? application.status === 'approved' : isTdccMember(member);
}
function hasRaidOptedOut(userId) {
  return db.prepare('SELECT opted_out FROM raid_preferences WHERE user_id=?').get(userId)?.opted_out === 1;
}
function syncRaidSessionMembersFromWipe(sessionId, wipeId) {
  const wipe = getWipe(wipeId);
  if (!wipe) throw new Error('The selected wipe does not exist.');
  const confirmed = roster(wipeId).filter(person => {
    if (person.state !== 'confirmed') return false;
    const application = db.prepare('SELECT status FROM clan_applications WHERE user_id=?').get(person.user_id);
    return !application || application.status === 'approved';
  });
  const upsert = db.prepare(`INSERT INTO raid_session_members(session_id,user_id,username,district,settlement_no,tier,coord_x,coord_y)
    VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(session_id,user_id) DO UPDATE SET username=excluded.username,
      district=COALESCE(excluded.district,raid_session_members.district),
      settlement_no=COALESCE(excluded.settlement_no,raid_session_members.settlement_no),
      tier=COALESCE(excluded.tier,raid_session_members.tier),
      coord_x=COALESCE(excluded.coord_x,raid_session_members.coord_x),
      coord_y=COALESCE(excluded.coord_y,raid_session_members.coord_y)`);
  db.transaction(() => {
    const keep = new Set(confirmed.map(person => person.user_id));
    for (const person of confirmed) {
      upsert.run(sessionId, person.user_id, person.username, person.district || null,
        person.settlement_no || null, person.tier || null, person.coord_x || null, person.coord_y || null);
    }
    for (const existing of db.prepare('SELECT user_id FROM raid_session_members WHERE session_id=?').all(sessionId)) {
      if (!keep.has(existing.user_id)) db.prepare('DELETE FROM raid_session_members WHERE session_id=? AND user_id=?').run(sessionId, existing.user_id);
    }
  })();
  return confirmed.length;
}
async function syncWipeMembershipToSession(guild, wipeId) {
  const session = getActiveRaidSession();
  if (!session || Number(session.wipe_id) !== Number(wipeId)) return false;
  syncRaidSessionMembersFromWipe(session.id, wipeId);
  await syncRaidResponseMembers(guild);
  await ensureRaidPanel(guild);
  return true;
}
async function syncWipeParticipantForMember(member, role = null, sessionId = getActiveRaidSession()?.id || null) {
  if (!member || member.user?.bot) return;
  const participantRole = role || member.guild.roles.cache.find(x => x.name === 'Wipe Participant');
  if (!participantRole) return;
  const shouldHaveRole = Boolean(hasApprovedClanAccess(member) && sessionId && isRaidSessionParticipant(sessionId, member.id));
  const hasRole = member.roles.cache.has(participantRole.id);
  if (shouldHaveRole && !hasRole) {
    await member.roles.add(participantRole, 'Confirmed participant in the wipe selected for the current game session');
    return 'added';
  }
  if (!shouldHaveRole && hasRole) {
    await member.roles.remove(participantRole, 'No longer a confirmed participant in the current game session wipe');
    return 'removed';
  }
  return 'unchanged';
}
async function syncRaidResponseForMember(member, raidRole = null, sessionId = getActiveRaidSession()?.id || null) {
  if (!member || member.user?.bot) return;
  const role = raidRole || member.guild.roles.cache.find(x => x.name === 'Raid Response');
  if (!role) return;
  const shouldSubscribe = Boolean(hasApprovedClanAccess(member) && sessionId && isRaidSessionParticipant(sessionId, member.id) && !hasRaidOptedOut(member.id));
  const hasRole = member.roles.cache.has(role.id);
  if (shouldSubscribe && !hasRole) {
    await member.roles.add(role, 'Automatic Raid Response subscription for the current game session');
    return 'added';
  }
  if (!shouldSubscribe && hasRole) {
    await member.roles.remove(role, 'Remove Raid Response outside the current game session or after opt-out');
    return 'removed';
  }
  return 'unchanged';
}
async function syncRaidResponseUser(userId, guild = null) {
  const targetGuild = guild || await client.guilds.fetch(DISCORD_GUILD_ID);
  const member = await targetGuild.members.fetch(userId);
  const sessionId = getActiveRaidSession()?.id || null;
  await syncWipeParticipantForMember(member, null, sessionId);
  await syncRaidResponseForMember(member, null, sessionId);
}
async function syncRaidResponseMembers(guild, providedMembers = undefined) {
  let members = providedMembers;
  if (providedMembers === undefined) {
    try { members = await guild.members.fetch(); }
    catch (error) { console.error('Could not fetch guild members for current wipe access sync: ' + error.message); return; }
  } else if (!providedMembers) {
    console.warn('Current wipe access sync skipped because the startup member list could not be fetched.');
    return;
  }
  const participantRole = guild.roles.cache.find(x => x.name === 'Wipe Participant');
  const raidRole = guild.roles.cache.find(x => x.name === 'Raid Response');
  if (!participantRole || !raidRole) { console.error('Wipe Participant or Raid Response role not found; current wipe sync skipped.'); return; }
  const session = getActiveRaidSession();
  let eligible = 0, accessAdded = 0, accessRemoved = 0, alertsAdded = 0, alertsRemoved = 0, failed = 0;
  for (const member of members.values()) {
    if (member.user?.bot) continue;
    const participant = Boolean(session && isRaidSessionParticipant(session.id, member.id));
    if (participant) eligible++;
    try {
      const accessResult = await syncWipeParticipantForMember(member, participantRole, session?.id || null);
      const alertResult = await syncRaidResponseForMember(member, raidRole, session?.id || null);
      if (accessResult === 'added') accessAdded++;
      if (accessResult === 'removed') accessRemoved++;
      if (alertResult === 'added') alertsAdded++;
      if (alertResult === 'removed') alertsRemoved++;
    } catch (error) { failed++; console.warn('Could not sync current wipe roles for ' + member.user.tag + ': ' + error.message); }
  }
  console.log('Current wipe access sync complete. Session: ' + (session ? '#' + session.id + ' / wipe #' + session.wipe_id + ' / server ' + session.server : 'none') +
    '; confirmed participants: ' + eligible + '; Wipe Participant added/removed: ' + accessAdded + '/' + accessRemoved +
    '; Raid Response added/removed: ' + alertsAdded + '/' + alertsRemoved + '; failed: ' + failed + '.');
}
client.on(Events.GuildMemberAdd, async member => {
  try {
    await logNewGuildMember(member);
    await syncRaidResponseUser(member.id, member.guild).catch(error =>
      console.warn('Current session notification role sync for new member failed: ' + error.message)
    );
  } catch (error) {
    console.error('Could not process new TDCC Discord member ' + member.user.tag + ': ' + error.message);
  }
});
client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
  try {
    const tdccRole = newMember.guild.roles.cache.find(role => role.name === clanMemberRoleName || role.name === '🐢 TDCC');
    if (!tdccRole || !oldMember.roles.cache.has(tdccRole.id) || newMember.roles.cache.has(tdccRole.id)) return;
    const application = db.prepare('SELECT status FROM clan_applications WHERE user_id=?').get(newMember.id);
    if (application?.status !== 'approved') return;
    await revokeClanMembership(newMember.guild, newMember.id, 'system: TDCC role removed', 'TDCC membership revoked because the core TDCC role was removed');
  } catch (error) {
    console.error('Automatic TDCC membership revocation after core role removal failed: ' + error.message);
  }
});
client.on(Events.GuildMemberRemove, async member => {
  try {
    await logDepartingGuildMember(member);
  } catch (error) {
    console.error('Could not log departing TDCC Discord member ' + (member.user?.tag || member.id) + ': ' + error.message);
  }
});
async function createRaidAlert(interaction, session, details, urgency, note) {
  const activeSession = getActiveRaidSession();
  if (!session || !activeSession || activeSession.id !== session.id) throw new Error('There is no active game session. Ask a Leader or Officer to start one first.');
  const member = await interaction.guild.members.fetch(interaction.user.id);
  if (!isRaidSessionParticipant(session.id, interaction.user.id)) throw new Error('You must be a Confirmed participant in the wipe selected for the current game session before requesting reinforcements.');
  if (!details || !details.district || !details.settlement_no) {
    throw new Error('Your current-session base is not registered. Use /raid-session-location to set your district and settlement first.');
  }
  const active = db.prepare("SELECT id,channel_id,message_id FROM raids WHERE session_id=? AND requester_id=? AND status='open' ORDER BY id DESC LIMIT 1")
    .get(session.id, interaction.user.id);
  if (active) {
    const link = active.channel_id && active.message_id ? ' https://discord.com/channels/' + interaction.guildId + '/' + active.channel_id + '/' + active.message_id : '';
    throw new Error('You already have an open reinforcements request (#' + active.id + ') in this session. Resolve it before creating another.' + link);
  }
  const alertChannel = interaction.guild.channels.cache.find(ch => ch.name === '🚨・raid-alertas' && ch.type === ChannelType.GuildText);
  if (!alertChannel) throw new Error('The #🚨-raid-alertas channel does not exist. Please ask an Officer to check the channel setup.');
  const sessionWipe = getWipe(session.wipe_id);
  if (!sessionWipe) throw new Error('The active game session is not linked to a valid wipe. Ask a Leader or Officer to restart the session and select the correct wipe.');
  const voiceChannel = member.voice?.channel || null;
  const raidId = Number(db.prepare(`INSERT INTO raids(
    wipe_id,session_id,requester_id,requester_username,urgency,server,district,settlement_no,tier,
    coord_x,coord_y,voice_channel_id,voice_channel_name,details,status,created_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?)`)
    .run(
      sessionWipe.id, session.id, interaction.user.id, interaction.user.username, urgency,
      session.server, details.district, details.settlement_no, details.tier,
      details.coord_x || null, details.coord_y || null,
      voiceChannel?.id || null, voiceChannel?.name || null,
      note || null, new Date().toISOString()
    ).lastInsertRowid);
  try {
    const responseRole = interaction.guild.roles.cache.find(role => role.name === 'Raid Response');
    const content = (urgency === 'urgent' ? '🚨 **URGENT REINFORCEMENTS NEEDED** ' : '🆘 **REINFORCEMENTS NEEDED** ') +
      (responseRole ? '<@&' + responseRole.id + '> ' : '') + '— <@' + interaction.user.id + '>';
    const message = await alertChannel.send({
      content, embeds: [raidEmbed(raidId)], components: raidComponents(raidId),
      allowedMentions: { roles: responseRole ? [responseRole.id] : [], users: [interaction.user.id] }
    });
    db.prepare('UPDATE raids SET channel_id=?,message_id=? WHERE id=?').run(alertChannel.id, message.id, raidId);
    return { raidId, messageUrl: message.url, voiceChannel };
  } catch (error) {
    db.prepare('DELETE FROM raids WHERE id=?').run(raidId);
    throw new Error('Could not publish the raid alert: ' + error.message);
  }
}

function createWipe(title, startInput, durationDays, creatorId) {
  const start = startInput ? new Date(startInput) : new Date();
  const days = Number(durationDays || DEFAULT_DURATION_DAYS);
  if (!title || !Number.isFinite(start.getTime()) || !Number.isInteger(days) || days < 1 || days > 30) {
    throw new Error('Título, data de início ou duração inválida. A duração deve ser entre 1 e 30 dias.');
  }
  const end = new Date(start.getTime() + days * 86400000);
  return db.transaction(() => {
    db.prepare("UPDATE wipes SET status='closed' WHERE status='open'").run();
    const result = db.prepare("INSERT INTO wipes(title,starts_at,ends_at,capacity,status,created_by) VALUES(?,?,?,?, 'open', ?)")
      .run(title.trim().slice(0, 100), start.toISOString(), end.toISOString(), CAPACITY, creatorId);
    return Number(result.lastInsertRowid);
  })();
}
function formatDate(value) {
  try { return new Date(value).toLocaleString('pt-PT', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon' }); }
  catch { return value; }
}
function formatRaidDate(value) {
  try { return new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon' }); }
  catch { return value; }
}
function statusEmbed(wipe) {
  const entries = roster(wipe.id), stats = statsFor(wipe.id);
  const detailsOnly = db.prepare(`SELECT g.*,p.country FROM game_details g
    LEFT JOIN votes v ON v.wipe_id=g.wipe_id AND v.user_id=g.user_id
    LEFT JOIN profiles p ON p.user_id=g.user_id
    WHERE g.wipe_id=? AND v.user_id IS NULL ORDER BY g.updated_at DESC`).all(wipe.id);
  const shortCountry = value => ({ Portugal: 'PT', Polónia: 'PL', Suíça: 'CH', Suécia: 'SE', Espanha: 'ES' }[value] || '—');
  const compact = person => {
    const name = String(person.username || 'Jogador').slice(0, 18);
    const server = String(person.server || '—').slice(0, 12);
    const settlement = String(person.settlement || '—').slice(0, 18);
    const tier = person.tier ? ' · T' + person.tier : '';
    const coords = person.coord_x || person.coord_y
      ? ' (' + String(person.coord_x || '?').slice(0, 6) + ',' + String(person.coord_y || '?').slice(0, 6) + ')'
      : '';
    return name + ' · ' + shortCountry(person.country) + ' · S:' + server + ' · ' + settlement + tier + coords;
  };
  const fields = [];
  const appendGroups = (title, items, formatter, maxFieldLength = 1000) => {
    if (!items.length) { fields.push({ name: title, value: '—', inline: false }); return; }
    let group = [], groupLength = 0, groupStart = 0;
    const flushGroup = () => {
      if (!group.length) return;
      const end = groupStart + group.length;
      const suffix = groupStart === 0
        ? (end < items.length ? ' (' + (groupStart + 1) + '–' + end + ')' : '')
        : ' (continuação ' + (groupStart + 1) + '–' + end + ')';
      fields.push({ name: title + suffix, value: group.join('\n'), inline: false });
      groupStart = end;
      group = [];
      groupLength = 0;
    };
    items.forEach((item, index) => {
      const line = (index + 1) + '. ' + formatter(item);
      const extraLength = line.length + (group.length ? 1 : 0);
      if (group.length && groupLength + extraLength > maxFieldLength) flushGroup();
      group.push(line.slice(0, 1024));
      groupLength += line.length + (group.length > 1 ? 1 : 0);
    });
    flushGroup();
  };
  appendGroups('✅ Confirmados (' + stats.confirmed + '/' + CAPACITY + ')',
    entries.filter(x => x.state === 'confirmed'), compact);
  appendGroups('⏳ Lista de espera (' + stats.waiting + ')',
    entries.filter(x => x.state === 'waiting'), compact);
  const maybe = entries.filter(x => x.vote === 'maybe');
  if (maybe.length) appendGroups('🤔 Talvez (' + stats.maybe + ')', maybe.slice(0, 8),
    x => String(x.username).slice(0, 24) + (x.country ? ' · ' + shortCountry(x.country) : ''));
  if (detailsOnly.length) appendGroups('📍 Dados de jogo sem disponibilidade (' + detailsOnly.length + ')',
    detailsOnly, compact);
  const recentMoves = db.prepare('SELECT * FROM settlement_history WHERE wipe_id=? ORDER BY id DESC LIMIT 6').all(wipe.id).reverse();
  if (recentMoves.length) {
    fields.push({
      name: '📈 Progressão de settlements',
      value: recentMoves.map(move => {
        const from = move.from_district ? move.from_district + ' ' + move.from_number + ' (T' + move.from_tier + ')' : 'Não registado';
        const to = move.to_district + ' ' + move.to_number + ' (T' + move.to_tier + ')';
        return move.username + ': ' + from + ' → ' + to;
      }).join('\n').slice(0, 1024),
      inline: false
    });
  }
  return new EmbedBuilder().setColor(wipe.status === 'open' ? 0x16A6B8 : 0x7F8C8D)
    .setTitle('🐢 TDCC — ' + wipe.title)
    .setDescription('**Wipe ID:** #' + wipe.id + '\n**Período:** ' + formatDate(wipe.starts_at) + ' → ' + formatDate(wipe.ends_at) +
      '\n**Estado:** ' + (wipe.status === 'open' ? '🟢 Inscrições abertas' : '🔒 Inscrições fechadas') +
      '\n**Confirmados:** ' + stats.confirmed + '/' + CAPACITY +
      ' · **Espera:** ' + stats.waiting +
      '\n**Talvez:** ' + stats.maybe + ' · **Não:** ' + stats.no +
      '\n*Srv = servidor · Settlement e coordenadas são indicativos de localização.*')
    .addFields(fields.slice(0, 25))
    .setFooter({ text: 'TDCC | Quadro do wipe · Atualiza automaticamente quando alguém responde ou atualiza os dados' });
}
function panelComponents(wipe) {
  const active = wipe.status === 'open';
  const suffix = String(wipe.id);
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('tdcc_vote_yes_' + suffix).setLabel('Sim').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(!active),
      new ButtonBuilder().setCustomId('tdcc_vote_maybe_' + suffix).setLabel('Talvez').setEmoji('🤔').setStyle(ButtonStyle.Secondary).setDisabled(!active),
      new ButtonBuilder().setCustomId('tdcc_vote_no_' + suffix).setLabel('Não').setEmoji('❌').setStyle(ButtonStyle.Danger).setDisabled(!active)
    ),
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('tdcc_country_' + suffix).setPlaceholder('Seleciona o teu país').setDisabled(!active)
        .addOptions(countries.map(x => ({ label: x, value: x })))
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('tdcc_details_' + suffix).setLabel('Servidor e settlement').setEmoji('📍').setStyle(ButtonStyle.Primary).setDisabled(!active)
    )
  ];
}
async function refreshPanel(wipeId) {
  const panel = db.prepare('SELECT * FROM panel_messages WHERE wipe_id=?').get(wipeId);
  const wipe = getWipe(wipeId);
  if (!panel || !wipe) return;
  try {
    const channel = await client.channels.fetch(panel.channel_id);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(panel.message_id);
    await message.edit({ embeds: [statusEmbed(wipe)], components: panelComponents(wipe) });
  } catch (error) {
    console.warn('Painel do wipe ' + wipeId + ' não atualizado: ' + error.message);
  }
}
async function refreshAllPanels() {
  for (const w of db.prepare("SELECT id FROM wipes WHERE status='open'").all()) await refreshPanel(w.id);
}
async function hasAnyRole(i, allowed) {
  if (!i.guild) return false;
  try {
    const member = await i.guild.members.fetch(i.user.id);
    return member.roles.cache.some(role => allowed.includes(role.name));
  } catch { return false; }
}
const leaderNames = Array.from(new Set([LEADER_ROLE, 'Líder', '👑 Líder']));
const officerNames = Array.from(new Set([OFFICER_ROLE, 'Officer', '🛡️ Officer']));
const staffNames = [...leaderNames, ...officerNames];

async function findRoleByNames(guild, aliases) {
  await guild.roles.fetch();
  return guild.roles.cache.find(role => aliases.includes(role.name)) || null;
}
async function ensureApplicationCountryRole(guild, country) {
  const knownAliases = countryRoleAliases[country];
  if (knownAliases) {
    const existing = await findRoleByNames(guild, knownAliases);
    if (existing) return existing;
  }
  const spec = countryRoleSpecs.find(item => item.aliases.includes(country) || item.name === country);
  const roleName = spec?.name || ('🌍 ' + String(country).trim().slice(0, 80));
  const existing = await findRoleByNames(guild, [roleName]);
  if (existing) return existing;
  return guild.roles.create({ name: roleName, color: spec?.color || 0x95A5A6, hoist: false, mentionable: false, reason: 'Country tag selected by an approved TDCC clan applicant' });
}
async function setCountryDiscordRole(userId, country) {
  const guild = await client.guilds.fetch(DISCORD_GUILD_ID);
  const member = await guild.members.fetch(userId);
  const roleObjects = [];
  for (const name of countries) {
    const role = await findRoleByNames(guild, countryRoleAliases[name]);
    if (role) roleObjects.push(role);
  }
  const target = country ? await findRoleByNames(guild, countryRoleAliases[country]) : null;
  const remove = roleObjects.filter(role => member.roles.cache.has(role.id) && (!target || target.id !== role.id));
  if (remove.length) await member.roles.remove(remove, 'Atualização da tag de país TDCC');
  if (target && !member.roles.cache.has(target.id)) await member.roles.add(target, 'Atualização da tag de país TDCC');
}
async function setRankDiscordRole(userId, rank) {
  if (rank && !ranks.includes(rank)) throw new Error('Cargo hierárquico inválido.');
  const guild = await client.guilds.fetch(DISCORD_GUILD_ID);
  const member = await guild.members.fetch(userId);
  const roleObjects = [];
  for (const name of ranks) {
    const role = await findRoleByNames(guild, rankAliases[name]);
    if (role) roleObjects.push(role);
  }
  let target = rank ? await findRoleByNames(guild, rankAliases[rank]) : null;
  if (rank === '🏆 TDCC origin' && !target) target = guild.roles.cache.find(role => role.name.toLowerCase().includes('tdcc origin')) || null;
  if (rank && !target) throw new Error('O cargo ' + rank + ' não foi encontrado no Discord.');
  const remove = roleObjects.filter(role => member.roles.cache.has(role.id) && (!target || role.id !== target.id));
  if (remove.length) await member.roles.remove(remove, 'Atualização do cargo hierárquico TDCC');
  if (target && !member.roles.cache.has(target.id)) await member.roles.add(target, 'Atualização do cargo hierárquico TDCC');
  db.prepare('UPDATE profiles SET rank=?,updated_at=CURRENT_TIMESTAMP WHERE user_id=?').run(rank || null, userId);
}
async function ensureGuildRoles() {
  const guild = await client.guilds.fetch(DISCORD_GUILD_ID);
  await guild.roles.fetch();
  if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    console.error('Falta a permissão Manage Roles. Não foi possível sincronizar os cargos.');
    return;
  }
  for (const spec of rankRoleSpecs) {
    let role = await findRoleByNames(guild, [spec.name, ...spec.aliases]);
    if (!role) {
      await guild.roles.create({
        name: spec.name, color: spec.color, hoist: true, mentionable: false,
        reason: 'Configuração de cargos hierárquicos TDCC'
      });
      console.log('Cargo criado: ' + spec.name);
    } else if (role.name !== spec.name) {
      const previousName = role.name;
      await role.setName(spec.name, 'Adicionar emoji ao cargo hierárquico TDCC');
      console.log('Cargo atualizado: ' + previousName + ' → ' + spec.name);
    }
  }
  let tdccMemberRole = await findRoleByNames(guild, [clanMemberRoleName, '🐢 TDCC']);
  if (!tdccMemberRole) {
    tdccMemberRole = await guild.roles.create({
      name: clanMemberRoleName, color: 0x16A6B8, hoist: false, mentionable: false,
      reason: 'Identificar membros aceites oficialmente na Turma do Casco'
    });
    console.log('Cargo geral TDCC criado.');
  }
  const originRole = guild.roles.cache.find(role => role.name.toLowerCase().includes('tdcc origin')) || null;
  const mistakenOgRole = await findRoleByNames(guild, ['OG']);
  if (mistakenOgRole) {
    await mistakenOgRole.delete('Remover cargo OG duplicado criado pelo bot; a hierarquia usa TDCC origin');
    console.log('Cargo OG criado pelo bot removido.');
  } else {
    console.log('Cargo OG duplicado não existe; TDCC origin mantido como nível original.');
  }
  if (!originRole) console.warn('TDCC origin ainda não encontrado pelo nome; verificar nome exato do cargo original.');
  for (const spec of countryRoleSpecs) {
    const role = await findRoleByNames(guild, [spec.name, ...spec.aliases]);
    if (!role) {
      await guild.roles.create({
        name: spec.name, color: spec.color, hoist: false, mentionable: false,
        reason: 'Configuração de tags de país TDCC'
      });
      console.log('Tag de país criada: ' + spec.name);
    }
  }
  let raidRole = await findRoleByNames(guild, ['Raid Response']);
  if (!raidRole) {
    raidRole = await guild.roles.create({
      name: 'Raid Response', color: 0xE74C3C, hoist: false, mentionable: true,
      reason: 'Cargo opcional para receber alertas de raid TDCC'
    });
    console.log('Cargo Raid Response criado.');
  } else if (!raidRole.mentionable) {
    await raidRole.setMentionable(true, 'Permitir menção do grupo de resposta a raids TDCC');
  }
  let wipeParticipantRole = await findRoleByNames(guild, ['Wipe Participant']);
  if (!wipeParticipantRole) {
    wipeParticipantRole = await guild.roles.create({
      name: 'Wipe Participant', color: 0x16A6B8, hoist: false, mentionable: false,
      reason: 'Permitir acesso à categoria Conflict apenas aos confirmados no wipe atual'
    });
    console.log('Cargo Wipe Participant criado.');
  }
  let pendingRole = await findRoleByNames(guild, ['TDCC Pending']);
  if (!pendingRole) {
    pendingRole = await guild.roles.create({
      name: 'TDCC Pending', color: 0x7F8C8D, hoist: false, mentionable: false,
      reason: 'Restringir novos membros ao formulário de candidatura até aprovação'
    });
    console.log('Cargo TDCC Pending criado.');
  }
  const obsoleteLanguageRoles = [
    '🗣️ English', '🗣️ Português', '🗣️ Español', '🗣️ Français',
    '🗣️ Polski', '🗣️ Deutsch', '🗣️ Svenska', '🗣️ Italiano'
  ];
  for (const roleName of obsoleteLanguageRoles) {
    const obsoleteRole = guild.roles.cache.find(role => role.name === roleName);
    if (obsoleteRole) {
      await obsoleteRole.delete('Remove unnecessary language-selection roles from TDCC');
      console.log('Removed unnecessary language role: ' + roleName);
    }
  }
  console.log('Cargos TDCC sincronizados. Portugal PT, España ES, France FR e TDCC origin preservados.');
}


const invitePermission = PermissionFlagsBits.CreateInstantInvite;
const invitePolicyReason = 'Política TDCC: apenas Officer, Líder e administradores podem criar convites';
function isInviteAllowedMember(member) {
  if (!member) return false;
  if (member.id === member.guild.ownerId) return true;
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  return member.roles.cache.some(role => leaderNames.includes(role.name) || officerNames.includes(role.name));
}

const tdccRoomMembershipAliases = [
  ...Object.values(rankAliases).flat(),
  clanMemberRoleName,
  'Portugal PT', 'Portugal', 'España ES', 'Espanha', 'France FR',
  '🇵🇱 Polónia', 'Polónia', '🇨🇭 Suíça', 'Suíça', '🇸🇪 Suécia', 'Suécia'
];
const tdccRoomPlan = [
  {
    category: 'conflict',
    kind: 'operations',
    channels: [
      { name: '🟩・conflict-claim', type: ChannelType.GuildText },
      { name: '🚨・raid-alertas', type: ChannelType.GuildText, raidAlerts: true },
      { name: '🔥・district-fight', type: ChannelType.GuildVoice, userLimit: 12 },
      { name: '🏦・looty-bay-bank', type: ChannelType.GuildVoice, userLimit: 12 },
      { name: '🎨・art-gallery', type: ChannelType.GuildVoice, userLimit: 12 },
      { name: '👠・stripclub', type: ChannelType.GuildVoice, userLimit: 6 },
      { name: '⛽・gas-station', type: ChannelType.GuildVoice, userLimit: 6 },
      { name: '🌊・ocean-breeze-cafe', type: ChannelType.GuildVoice, userLimit: 3 },
      { name: '🍹・conv-store-east', type: ChannelType.GuildVoice, userLimit: 3 },
      { name: '🍹・conv-store-bridge', type: ChannelType.GuildVoice, userLimit: 3 },
      { name: '🏨・season-hotel', type: ChannelType.GuildVoice, userLimit: 3 },
      { name: '🏨・reef-hotel', type: ChannelType.GuildVoice, userLimit: 3 },
      { name: '🏨・grand-hotel', type: ChannelType.GuildVoice, userLimit: 12 },
      { name: '🍔・rusty-burgers-cafe', type: ChannelType.GuildVoice, userLimit: 3 },
      { name: '💊・pharmacy-east', type: ChannelType.GuildVoice, userLimit: 3 }
    ]
  }
];
async function ensureTdccRooms(guild) {
  const me = await guild.members.fetchMe();
  if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) {
    console.error('Falta Manage Channels para criar/configurar as salas TDCC.');
    return;
  }
  await guild.roles.fetch();
  await guild.channels.fetch();

  for (const obsolete of guild.channels.cache.filter(ch => ch.name === '🏅・promoções').values()) {
    await obsolete.delete('Remove the obsolete promotions channel from TDCC');
    console.log('Removed obsolete channel 🏅・promoções.');
  }

  const everyone = guild.roles.everyone;
  const wipeParticipantRole = guild.roles.cache.find(role => role.name === 'Wipe Participant') || null;
  const ogRoleNames = ['🏆 TDCC origin', ...(rankAliases['🏆 TDCC origin'] || ['TDCC origin']), 'OG', 'OGs', 'TDCC OG', 'OG TDCC'];
  const normalizeOgRoleName = value => String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
  const ogRoleAliases = new Set(ogRoleNames.map(normalizeOgRoleName));
  const ogRole = guild.roles.cache.find(role => {
    const normalized = normalizeOgRoleName(role.name);
    return ogRoleAliases.has(normalized) || normalized === 'tdccorigin' || normalized === 'originalgangster';
  }) || null;
  const botRoles = me.roles.cache.filter(role => role.id !== everyone.id);
  const botRoleIds = new Set(botRoles.map(role => role.id));
  const memberRoles = [];
  const seenRoleIds = new Set();
  for (const alias of tdccRoomMembershipAliases) {
    const role = guild.roles.cache.find(r => r.name === alias);
    if (role && !seenRoleIds.has(role.id)) {
      memberRoles.push(role);
      seenRoleIds.add(role.id);
    }
  }
  if (!memberRoles.length && !wipeParticipantRole) {
    console.error('Nenhuma função de acesso TDCC encontrada; salas não configuradas para evitar exposição pública.');
    return;
  }

  const staffRoles = guild.roles.cache.filter(role =>
    leaderNames.includes(role.name) || officerNames.includes(role.name)
  );
  const staffRoleIds = new Set(staffRoles.map(role => role.id));
  const internalCategory = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildCategory && ch.name.toLowerCase() === 'gestão interna'
  );
  const ogCategory = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildCategory && /(^|[^a-z])ogs?([^a-z]|$)/i.test(ch.name)
  );

  if (internalCategory && ogCategory) {
    const oldChildren = guild.channels.cache.filter(ch => ch.parentId === internalCategory.id);
    for (const channel of oldChildren.values()) {
      await channel.setParent(ogCategory.id, {
        lockPermissions: true,
        reason: 'Mover canais antigos de GESTÃO INTERNA para a categoria OG'
      });
    }
    await internalCategory.delete('Replace GESTÃO INTERNA with the existing OG category');
    console.log('Removed GESTÃO INTERNA and moved ' + oldChildren.size + ' channel(s) into the existing OG category.');
  } else if (internalCategory && internalCategory.children.cache.size === 0) {
    await internalCategory.delete('Remove the obsolete GESTÃO INTERNA category');
    console.log('Removed empty GESTÃO INTERNA category.');
  } else if (internalCategory) {
    console.error('OG category not found; GESTÃO INTERNA was kept temporarily because it still contains channels.');
  }

  if (ogCategory && ogRole) {
    await ogCategory.permissionOverwrites.set([], 'Restrict the existing OG category exclusively to TDCC origin members');
    await ogCategory.permissionOverwrites.edit(everyone, { ViewChannel: false, Connect: false },
      'Hide OG category from non-OG members');
    await ogCategory.permissionOverwrites.edit(ogRole, {
      ViewChannel: true, ReadMessageHistory: true, SendMessages: true,
      AttachFiles: true, EmbedLinks: true, Connect: true, Speak: true,
      UseVAD: true, Stream: true
    }, 'Allow access to OG members only');
    for (const role of botRoles.values()) {
      await ogCategory.permissionOverwrites.edit(role, {
        ViewChannel: true, ReadMessageHistory: true, SendMessages: true,
        AttachFiles: true, EmbedLinks: true, ManageMessages: true,
        Connect: true, Speak: true, UseVAD: true, Stream: true
      }, 'Allow TDCC bot to manage the OG category');
    }
    const ogChildren = guild.channels.cache.filter(ch => ch.parentId === ogCategory.id);
    for (const channel of ogChildren.values()) await channel.lockPermissions();
    console.log('Existing OG category secured for role ' + ogRole.name + '; synchronized ' + ogChildren.size + ' channel(s).');
  } else {
    console.error('Existing OG category or TDCC origin role not found; OG category permissions were not changed.');
  }

  let createdCategories = 0, createdChannels = 0, movedChannels = 0, syncedChannels = 0;

  for (const group of tdccRoomPlan) {
    let category = guild.channels.cache.find(ch =>
      ch.type === ChannelType.GuildCategory && ch.name.toLowerCase() === group.category.toLowerCase()
    );
    if (!category) {
      category = await guild.channels.create({
        name: group.category,
        type: ChannelType.GuildCategory,
        reason: 'Criar áreas privadas da comunidade TDCC'
      });
      createdCategories += 1;
    }

    // Reset stale overrides first so only the explicit TDCC grants below remain.
    await category.permissionOverwrites.set([], 'Reconfigurar acesso privado das salas TDCC');
    await category.permissionOverwrites.edit(everyone, {
      ViewChannel: false,
      ...(group.kind === 'operations' ? { Connect: false } : {})
    }, 'Bloquear visibilidade e ligação de membros sem tag TDCC');

    const isConflictGroup = group.category.toLowerCase() === 'conflict';
    const categoryAccessRoles = new Map([
      ...(isConflictGroup ? (wipeParticipantRole ? [wipeParticipantRole] : []) : memberRoles),
      ...staffRoles.values()
    ].map(role => [role.id, role]));
    for (const role of categoryAccessRoles.values()) {
      const isStaff = staffRoleIds.has(role.id);
      const permissions = { ViewChannel: true, ReadMessageHistory: true };
      if (group.kind === 'operations') {
        permissions.Connect = true;
        permissions.Speak = true;
        permissions.UseVAD = true;
        permissions.Stream = true;
        permissions.SendMessages = true;
        permissions.AttachFiles = true;
        permissions.EmbedLinks = true;
      } else if (isStaff) {
        permissions.SendMessages = true;
        permissions.AttachFiles = true;
        permissions.EmbedLinks = true;
        permissions.ManageMessages = true;
      }
      await category.permissionOverwrites.edit(role, permissions,
        'Permitir acesso reservado a membros TDCC');
    }
    for (const role of botRoles.values()) {
      const botPermissions = {
        ViewChannel: true, ReadMessageHistory: true, SendMessages: true,
        AttachFiles: true, EmbedLinks: true, ManageMessages: true
      };
      if (group.kind === 'operations') {
        botPermissions.Connect = true;
        botPermissions.Speak = true;
        botPermissions.UseVAD = true;
        botPermissions.Stream = true;
      }
      await category.permissionOverwrites.edit(role, botPermissions,
        'Permitir ao bot TDCC gerir as suas salas privadas');
    }

    for (const spec of group.channels) {
      let channel = guild.channels.cache.find(ch => ch.name === spec.name && ch.type === spec.type);
      if (!channel) {
        channel = await guild.channels.create({
          name: spec.name,
          type: spec.type,
          parent: category.id,
          ...(spec.userLimit ? { userLimit: spec.userLimit } : {}),
          reason: 'Criar sala da comunidade TDCC'
        });
        createdChannels += 1;
      } else if (channel.parentId !== category.id) {
        await channel.setParent(category.id, {
          lockPermissions: true,
          reason: 'Organizar sala na categoria TDCC privada'
        });
        movedChannels += 1;
      }

      // Keep existing voice rooms aligned with the configured capacity.
      if (spec.type === ChannelType.GuildVoice && spec.userLimit && channel.userLimit !== spec.userLimit) {
        await channel.setUserLimit(spec.userLimit, 'Atualizar limite de participantes da sala TDCC');
      }
      // Sync explicitly with the parent category, clearing any stale per-channel grants.
      await channel.lockPermissions();
      if (spec.raidAlerts) {
        // Alerts are readable by TDCC members, but only staff can write in the alert channel.
        await channel.permissionOverwrites.set([], 'Configurar canal de alertas TDCC como leitura');
        await channel.permissionOverwrites.edit(everyone, { ViewChannel: false },
          'Ocultar alertas de raid a membros sem tag TDCC');
        const accessRoles = new Map([...categoryAccessRoles.values(), ...botRoles.values()].map(role => [role.id, role]));
        for (const role of accessRoles.values()) {
          const isStaff = staffRoleIds.has(role.id);
          const isBot = botRoleIds.has(role.id);
          const permissions = { ViewChannel: true, ReadMessageHistory: true, SendMessages: isStaff || isBot };
          if (isStaff || isBot) permissions.ManageMessages = true;
          await channel.permissionOverwrites.edit(role, permissions,
            'Permissões específicas do canal de alertas TDCC');
        }
      }
      syncedChannels += 1;
    }
    console.log('Categoria TDCC "' + group.category + '" configurada com ' + group.channels.length + ' salas.');
  }

  const tdccMemberRole = guild.roles.cache.find(role => role.name === clanMemberRoleName || role.name === '🐢 TDCC');
  const sharedAccessRoles = [...new Map([
    ...(tdccMemberRole ? [tdccMemberRole] : []),
    ...staffRoles.values()
  ].map(role => [role.id, role])).values()];
  await ensureServerInfoChannels(guild, sharedAccessRoles, botRoles);
  const communityAccessChanges = await configureCommunityChannelAccess(guild, sharedAccessRoles, botRoles);

  console.log('Salas TDCC configuradas. Categorias criadas: ' + createdCategories +
    '; canais criados: ' + createdChannels + '; canais reorganizados: ' + movedChannels +
    '; canais sincronizados com a categoria: ' + syncedChannels +
    '; tags gerais: ' + memberRoles.length + '; acesso Conflict: ' + (wipeParticipantRole ? 'Wipe Participant' : 'indisponível') +
    '; categoria OG: ' + (ogCategory && ogRole ? 'secured for ' + ogRole.name : 'not found') +
    '; canais gerais abertos a membros TDCC: ' + communityAccessChanges + '.');
}
function getBotSetting(key) {
  return db.prepare('SELECT value FROM bot_settings WHERE key=?').get(key)?.value || null;
}
function setBotSetting(key, value) {
  db.prepare("INSERT INTO bot_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP")
    .run(key, String(value));
}
function serverInfoEmbed(kind) {
  if (kind === 'current') {
    const session = getActiveRaidSession();
    if (!session) {
      return new EmbedBuilder().setColor(0x65727C).setTitle('🟢 SERVER ATUAL')
        .setDescription('**Não existe um server atual ativo.**\nA Líder/Officer deve iniciar a sessão com `/raid-session-start`.')
        .setFooter({ text: 'TDCC · Informação atualizada automaticamente' });
    }
    return new EmbedBuilder().setColor(0x16A6B8).setTitle('🟢 SERVER ATUAL')
      .setDescription('**Server:** `' + session.server + '`\n**Wipe:** ' + (session.wipe_title || ('#' + session.wipe_id)) +
        '\n**Iniciado em:** ' + formatRaidDate(session.started_at) +
        (session.planned_end_at ? '\n**Termina em:** ' + formatRaidDate(session.planned_end_at) : '') +
        '\n**Definido por:** <@' + session.started_by + '>')
      .setFooter({ text: 'TDCC · Atualizado automaticamente quando a sessão atual é iniciada ou terminada' });
  }
  const nextServer = getBotSetting('next_game_server');
  const nextDetailsRaw = getBotSetting('next_game_server_details');
  let nextDetails = null;
  try { nextDetails = nextDetailsRaw ? JSON.parse(nextDetailsRaw) : null; } catch {}

  const updatedAt = getBotSetting('next_game_server_updated_at');
  const updatedBy = getBotSetting('next_game_server_updated_by');
  return new EmbedBuilder().setColor(nextServer ? 0xD99B43 : 0x65727C).setTitle('⏭️ PRÓXIMO SERVER')
    .setDescription(nextServer
      ? '**Próximo server previsto:** `' + nextServer + '`' +
        (nextDetails ? '\n**Região:** ' + (nextDetails.region || '—') + '\n**Tipo:** ' + (nextDetails.type || '—') +
          (nextDetails.onlineUntil ? '\n**Online até:** ' + nextDetails.onlineUntil : '') +
          (nextDetails.opened ? '\n**Aberto:** ' + nextDetails.opened : '') : '') +
        '\n**Atualizado em:** ' + (updatedAt ? formatRaidDate(updatedAt) : '—') +
        (updatedBy ? '\n**Definido por:** <@' + updatedBy + '>' : '')
      : '**Ainda não foi definido um próximo server.**\nUm Líder/Officer pode atualizá-lo com `/server-next`.')
    .setFooter({ text: 'TDCC · Informação atualizada automaticamente' });
}
async function upsertServerInfoMessage(channel, messageSettingKey, embed) {
  let message = null;
  const savedId = getBotSetting(messageSettingKey);

  // Bypass discord.js cache so a deleted panel is not mistaken for a live message.
  if (savedId) {
    message = await channel.messages.fetch(savedId, { cache: false, force: true }).catch(() => null);
  }
  if (!message) {
    const recent = await channel.messages.fetch({ limit: 30, cache: false }).catch(() => null);
    message = recent?.find(item => item.author.id === client.user.id &&
      item.embeds.some(existing => ['🟢 SERVER ATUAL', '⏭️ PRÓXIMO SERVER'].includes(existing.title))) || null;
  }

  if (message) {
    try {
      await message.edit({ embeds: [embed], components: [] });
    } catch (error) {
      // A stale saved message ID must not break RobVault selection or panel refresh.
      if (Number(error?.code) !== 10008) throw error;
      console.warn('Server info panel message no longer exists in #' + channel.name + '; creating a replacement.');
      message = await channel.send({ embeds: [embed] });
    }
  } else {
    message = await channel.send({ embeds: [embed] });
  }

  setBotSetting(messageSettingKey, message.id);
  if (!message.pinned) await message.pin('Keep TDCC server information visible and up to date').catch(() => {});
  return message;
}
async function ensureServerInfoChannels(guild, accessRoles, botRoles) {
  const clean = value => normalizeChannelName(value).replace(/[^a-z0-9]/g, '');
  const categories = guild.channels.cache.filter(ch => ch.type === ChannelType.GuildCategory);
  let category = categories.find(ch => ['servidores', 'servers', 'serveratual'].includes(clean(ch.name)));
  if (!category) {
    category = await guild.channels.create({ name: '🎮・SERVIDORES', type: ChannelType.GuildCategory, reason: 'Separar a informação do server atual e do próximo server' });
  } else if (clean(category.name) !== 'servidores') {
    await category.setName('🎮・SERVIDORES', 'Organizar os canais de server atual e próximo server');
  }
  await category.permissionOverwrites.set([], 'Configurar acesso aos canais informativos de servidores TDCC');
  await category.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: false, SendMessages: false },
    'Ocultar informação dos servidores a utilizadores sem tag TDCC');
  for (const role of accessRoles) {
    await category.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: false },
      'Permitir leitura da informação de servidores a membros TDCC');
  }
  for (const role of botRoles.values()) {
    await category.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: true, ManageMessages: true },
      'Permitir ao bot publicar e atualizar a informação de servidores');
  }
  const findTextChannel = aliases => guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildText && aliases.includes(clean(ch.name))
  );
  let current = findTextChannel(['serveratual', 'servidoratual', 'currentserver']);
  let next = findTextChannel(['proximoserver', 'proximoservidor', 'serverproximo', 'nextserver']);
  if (!current) current = await guild.channels.create({
    name: '🟢・server-atual', type: ChannelType.GuildText, parent: category.id,
    reason: 'Canal persistente com a informação do server atual'
  });
  if (!next) next = await guild.channels.create({
    name: '⏭️・proximo-server', type: ChannelType.GuildText, parent: category.id,
    reason: 'Canal persistente com a informação do próximo server'
  });
  for (const [channel, kind, key] of [
    [current, 'current', 'server_current_panel_message_id'],
    [next, 'next', 'server_next_panel_message_id']
  ]) {
    if (channel.parentId !== category.id) await channel.setParent(category.id, {
      lockPermissions: false, reason: 'Separar o painel do server atual do painel do próximo server'
    });
    await channel.permissionOverwrites.set([], 'Aplicar permissões específicas aos painéis de servidores');
    await channel.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: false, SendMessages: false },
      'Ocultar canais de servidores a utilizadores sem tag TDCC');
    for (const role of accessRoles) {
      await channel.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: false },
        'Permitir aos membros TDCC consultar a informação dos servidores');
    }
    for (const role of botRoles.values()) {
      await channel.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: true, ManageMessages: true },
        'Permitir ao bot publicar/atualizar os painéis de servidores');
    }
    await upsertServerInfoMessage(channel, key, serverInfoEmbed(kind));
  }
  console.log('Server info channels ready: current=' + current.name + ', next=' + next.name + '.');
}

async function publishTdccMetaForgeGuides(guild) {
  const clean = value => normalizeChannelName(value).replace(/[^a-z0-9]/g, '');
  // Publish the visual MetaForge collections and decoder guides once.
  // Item images are linked directly from MetaForge's original static asset host.
  const collectionRoom = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildText && clean(ch.name) === 'itensdacolecao'
  );
  const decoderRoom = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildText && clean(ch.name) === 'decoders'
  );
  const metaForgeItemBase = 'https://static.metaforge.app/rob-run/items/';
  const metaForgeDecoderBase = 'https://static.metaforge.app/rob-run/guides/icons/';
  const collectionRecipes = [
    {t:'unique',v:'$68,830',c:'$500,000',g:'+$431,170',i:[['Nightfall Collectible Knife','×1','blade_5'],['SkyDragon Lighter','×1','lighter_5'],['DUCHEE Perfume','×1','perfume_5']]},
    {t:'unique',v:'$75,460',c:'$500,000',g:'+$424,540',i:[['High-precision Stove','×1','burner_3'],['Joker’s Choice Deck','×1','poker_cards_5'],['Refined Gunpowder Kit','×1','gunpowder_3']]},
    {t:'unique',v:'$77,390',c:'$500,000',g:'+$422,610',i:[['MASK Comic Book','×1','comics_5'],['PENARAI Necklace','×1','necklace_6'],['Royal Motors Emblem','×1','car_parts_1']]},
    {t:'unique',v:'$77,660',c:'$500,000',g:'+$422,340',i:[['Premium Car Compressor','×1','car_parts_8'],['Tuver Phone','×1','phone_5'],['Modern Tactical Binoculars','×1','equipment_7']]},
    {t:'unique',v:'$77,732',c:'$500,000',g:'+$422,268',i:[['CollectiToy x TA','×1','toy_5'],['Premium Dashcam','×1','car_device_5'],['Eason McKinley Card','×1','baseball_card_1']]},
    {t:'unique',v:'$79,762',c:'$500,000',g:'+$420,238',i:[['Krystal Authority Bottle','×1','alcohol_12'],['POLEX Watch','×1','watch_5'],['Playgirl Condoms','×1','condoms_5']]},
    {t:'unique',v:'$82,806',c:'$500,000',g:'+$417,194',i:[['Beat Head Headphones','×1','headphones_5'],['Tactical Carabiner','×1','equip_carbine_4'],['Drone Controller','×1','weapon_trinket_3']]},
    {t:'unique',v:'$84,592',c:'$500,000',g:'+$415,408',i:[['PD STATION Laptop','×1','laptop_4'],['Pit Bull Bobblehead','×1','car_trinket_5'],['PRIDE Ring','×1','ring_6']]},
    {t:'unique',v:'$87,464',c:'$500,000',g:'+$412,536',i:[['Dental Loupes','×1','pharma_tools_5'],['Synthetic Gun Grease','×1','gun_grease_3'],['Collectible Multitool','×1','equipment_11']]},
    {t:'unique',v:'$91,282',c:'$500,000',g:'+$408,718',i:[['OPALINE Magazine','×1','journal_5'],['AMINA Earrings','×1','earrings_2'],['Cosmetic Ampule','×1','vial_5']]},

    {t:'rare',v:'$9,060',c:'$150,000',g:'+$140,940',i:[['Deity Statue','×1','antique_1'],['Car Perfume','×1','car_trinket_3'],['Racer Keychain','×1','car_trinket_4']]},
    {t:'rare',v:'$10,104',c:'$150,000',g:'+$139,896',i:[['Professional Gun Cleaning Kit','×1','weapon_cleaning_2'],['Professional Gun Grease','×1','gun_grease_2'],['Ballistic Chronograph','×1','weapon_trinket_2']]},
    {t:'rare',v:'$11,282',c:'$150,000',g:'+$138,718',i:[['DIGITAL SOUL Comic Book','×1','comics_3'],['LACROCAS Perfume','×1','perfume_4'],['Zipit Condoms','×1','condoms_3']]},
    {t:'rare',v:'$11,406',c:'$150,000',g:'+$138,594',i:[['Deity Statue','×1','antique_1'],['Vial With Liquid','×1','vial_2'],['Glucometer','×1','pharma_tools_3']]},
    {t:'rare',v:'$13,228',c:'$150,000',g:'+$136,772',i:[['Cyber Collectible Knife','×1','blade_4'],['Standard Gunpowder Kit','×1','gunpowder_2'],['Reinforced Carabiner','×1','equip_carbine_3']]},
    {t:'rare',v:'$13,326',c:'$150,000',g:'+$136,674',i:[['CollectiToy #3 Figure','×1','toy_3'],['Old Huba Cigars','×1','cigar_2'],['Mystic Card Chronicles Deck','×1','poker_cards_2']]},
    {t:'rare',v:'$15,316',c:'$150,000',g:'+$134,684',i:[['Steering Wheel','×1','car_parts_5'],['Dashcam','×1','car_device_3'],['HUBRID Laptop','×1','laptop_3']]},
    {t:'rare',v:'$15,528',c:'$150,000',g:'+$134,472',i:[['Eclipse Bottle','×1','alcohol_6'],['PENARAI Watch','×1','watch_6'],['REFIER Necklace','×1','necklace_4']]},
    {t:'rare',v:'$17,974',c:'$150,000',g:'+$132,026',i:[['ZTX Console','×1','console_3'],['DS MAX Headphones','×1','headphones_3'],['MAFFI Ring','×1','ring_5']]},
    {t:'rare',v:'$27,632',c:'$150,000',g:'+$122,368',i:[['Old Pocket Bottle','×4','alcohol_10'],['Premium Multitool','×1','equipment_10'],['RedOlive Lighter','×2','lighter_3']]},

    {t:'standard',v:'$1,126',c:'$50,000',g:'+$48,874',i:[['Vial With Supplements','×1','vial_1'],['Vial With Vaccine','×1','vial_3'],['Ophthalmoscope','×1','pharma_tools_6'],['Medications','×10','pharma_pack_1']]},
    {t:'standard',v:'$1,230',c:'$50,000',g:'+$48,770',i:[['Thermometer','×1','pharma_tools_1'],['Vial With Illegal Drug','×1','vial_7'],['Burex Condoms','×1','condoms_1'],['Medications','×10','pharma_pack_1']]},
    {t:'standard',v:'$1,266',c:'$50,000',g:'+$48,734',i:[['Electronics','×10','electronics_box_1'],['AIR-P Laptop','×1','laptop_1'],['G-FLOW Smartphone','×1','phone_1'],['AIRHEADS Headphones','×1','headphones_1']]},
    {t:'standard',v:'$1,356',c:'$50,000',g:'+$48,644',i:[['Spark Plugs','×1','car_parts_6'],['Car Headlight','×1','car_parts_2'],['DW-04','×1','car_parts_4'],['Car Parts','×10','car_spare_parts_1']]},
    {t:'standard',v:'$1,380',c:'$50,000',g:'+$48,620',i:[['Cheap Car Stereo','×1','car_device_2'],['Affordable Dashcam','×1','car_device_1'],['Hanging Dice','×1','car_trinket_1'],['Car Parts','×10','car_spare_parts_1']]},
    {t:'standard',v:'$1,440',c:'$50,000',g:'+$48,560',i:[['Black Pirate Bottle','×1','alcohol_1'],['Severka Bottle','×1','alcohol_8'],['Happy Forester Bottle','×1','alcohol_4'],['Alcohol','×10','alcohol_box_1']]},
    {t:'standard',v:'$1,458',c:'$50,000',g:'+$48,542',i:[['Fine Wine Bottle','×1','alcohol_7'],['Diamond Breeze Bottle','×1','alcohol_3'],['Omega Bottle','×1','alcohol_9'],['Alcohol','×10','alcohol_box_1']]},
    {t:'standard',v:'$1,494',c:'$50,000',g:'+$48,506',i:[['Carabiner Set','×10','equip_carbine_1'],['Camping Stove','×1','burner_1'],['Snap-Snap Lighter','×1','lighter_1'],['Steel Carabiner','×1','equip_carbine_2']]},
    {t:'standard',v:'$1,506',c:'$50,000',g:'+$48,494',i:[['Electronics','×10','electronics_box_1'],['Key-Ten-Do Console','×1','console_1'],['MS MIC Headphones','×1','headphones_2'],['D-MAX Smartphone','×1','phone_2']]},
    {t:'standard',v:'$1,570',c:'$50,000',g:'+$48,430',i:[['Gun Cleaning Kit','×1','weapon_cleaning_1'],['Gun Grease','×1','gun_grease_1'],['Basic Gunpowder Kit','×1','gunpowder_1'],['Weapon Parts','×10','weaponparts_box_1']]},
    {t:'standard',v:'$1,840',c:'$50,000',g:'+$48,160',i:[['Gyroscope','×1','weapon_trinket_1'],['Modern Compass','×1','weapon_trinket_4'],['Imperial Collectible Knife','×1','blade_1'],['Weapon Parts','×10','weaponparts_box_1']]},
    {t:'standard',v:'$2,116',c:'$50,000',g:'+$47,884',i:[['Field Ration','×1','equipment_4'],['Laser Rangefinder','×1','equipment_1'],['Binoculars','×1','equipment_2'],['Carabiner Set','×10','equip_carbine_1']]},
    {t:'standard',v:'$2,548',c:'$50,000',g:'+$47,452',i:[['SUGI Earrings','×1','earrings_3'],['PEGIUET Watch','×1','watch_1'],['CHIPARDI Necklace','×1','necklace_5'],['Costume Jewelry','×10','jewelry_pouch_1']]},
    {t:'standard',v:'$2,578',c:'$50,000',g:'+$47,422',i:[['MAFFI Earrings','×1','earrings_4'],['ALON GIA Ring','×1','ring_1'],['ALON GIA Necklace','×1','necklace_1'],['Costume Jewelry','×10','jewelry_pouch_1']]}
  ];

  const recipeColor = { unique: 0xE4B45C, rare: 0xB7A0FF, standard: 0x39AEB9 };
  const recipeTierLabel = { unique: 'UNIQUE', rare: 'RARE', standard: 'COLLECTION' };
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));


  const visualVersion = '4';
  const visualAssetCache = new Map();
  const xmlEscape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

  const slugifyMetaForgeItem = value => String(value).normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  async function fetchMetaForgeImage(url) {
    const cached = visualAssetCache.get(url);
    if (cached) return cached;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'TDCC Bot/1.0 (Discord community guide; source: metaforge.app)' }
    });
    if (!response.ok) throw new Error('MetaForge image returned HTTP ' + response.status + ': ' + url);
    const buffer = Buffer.from(await response.arrayBuffer());
    const metadata = await sharp(buffer).metadata();
    if (!metadata.width || !metadata.height) throw new Error('Invalid image returned by MetaForge: ' + url);
    visualAssetCache.set(url, buffer);
    return buffer;
  }

  async function fetchCollectionItemImage(itemName, fileId) {
    const cachePath = '/app/data/tdcc-meta-item-' + fileId + '.webp';
    if (fs.existsSync(cachePath)) {
      const cached = fs.readFileSync(cachePath);
      visualAssetCache.set('item:' + fileId, cached);
      return cached;
    }
    const directUrl = metaForgeItemBase + fileId + '.webp';
    try {
      const buffer = await fetchMetaForgeImage(directUrl);
      fs.writeFileSync(cachePath, buffer);
      visualAssetCache.set('item:' + fileId, buffer);
      return buffer;
    } catch (directError) {
      // If an item filename changed after a patch, resolve the image from its MetaForge item page.
      const detailUrl = 'https://metaforge.app/rob-run/database/' + slugifyMetaForgeItem(itemName);
      const pageResponse = await fetch(detailUrl, {
        headers: { 'User-Agent': 'TDCC Bot/1.0 (Discord community guide; source: metaforge.app)' }
      });
      if (!pageResponse.ok) throw directError;
      const html = await pageResponse.text();
      const itemLinks = Array.from(html.matchAll(/<a\b[^>]*href=["'](https:\/\/static\.metaforge\.app\/rob-run\/items\/[^"']+\.webp)["'][^>]*>([\s\S]*?)<\/a>/gi));
      const target = itemLinks.find(match =>
        match[2].toLowerCase().includes(String(itemName).toLowerCase())
      ) || itemLinks[0];
      const imageUrl = target && target[1];
      if (!imageUrl) throw directError;
      const buffer = await fetchMetaForgeImage(imageUrl);
      fs.writeFileSync(cachePath, buffer);
      visualAssetCache.set('item:' + fileId, buffer);
      console.warn('MetaForge item image resolved via item page: ' + itemName + ' -> ' + imageUrl);
      return buffer;
    }
  }

  async function mapWithLimit(items, limit, fn) {
    const output = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        output[index] = await fn(items[index], index);
      }
    });
    await Promise.all(workers);
    return output;
  }

  function wrapSvgText(value, maxChars) {
    const words = String(value).split(/\s+/);
    const lines = [];
    let line = '';
    for (const word of words) {
      const candidate = line ? line + ' ' + word : word;
      if (candidate.length > maxChars && line) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    if (line) lines.push(line);
    return lines;
  }

  function svgTextLines(value, x, y, maxChars, fontSize, color, weight, anchor) {
    const lines = wrapSvgText(value, maxChars).slice(0, 3);
    return lines.map((line, index) =>
      '<text x="' + x + '" y="' + (y + index * (fontSize + 4)) +
      '" text-anchor="' + (anchor || 'middle') + '" font-family="Arial, Helvetica, sans-serif" font-size="' +
      fontSize + '" font-weight="' + (weight || 500) + '" fill="' + color + '">' +
      xmlEscape(line) + '</text>'
    ).join('');
  }

  async function createCollectionImage(recipes, category) {
    const width = 1800;
    const margin = 44;
    const gapX = 28;
    const gapY = 22;
    const headerHeight = 220;
    const cardHeight = 440;
    const cardWidth = (width - margin * 2 - gapX) / 2;
    const rowCount = Math.ceil(recipes.length / 2);
    const height = headerHeight + rowCount * cardHeight + (rowCount - 1) * gapY + 64;
    const svg = [];
    const overlays = [];
    svg.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '">');
    svg.push('<defs><linearGradient id="top" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#181c25"/><stop offset="1" stop-color="#101319"/></linearGradient></defs>');
    svg.push('<rect width="100%" height="100%" fill="#0b0d12"/>');
    svg.push('<rect x="28" y="24" width="' + (width - 56) + '" height="170" rx="26" fill="url(#top)" stroke="' + category.accent + '" stroke-width="3"/>');
    svg.push('<text x="66" y="86" font-family="Arial, Helvetica, sans-serif" font-size="54" font-weight="800" fill="#f4f6fb">TDCC · ' + xmlEscape(category.title) + '</text>');
    svg.push('<text x="68" y="137" font-family="Arial, Helvetica, sans-serif" font-size="27" font-weight="700" fill="' + category.accent + '">' +
      recipes.length + ' COLEÇÕES  ·  ' + xmlEscape(category.crateLabel) + '  ·  ' + xmlEscape(category.crateValue) + '</text>');
    svg.push('<text x="68" y="175" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#c6ced9">Todos os itens e quantidades · valores por conjunto</text>');

    for (let index = 0; index < recipes.length; index += 1) {
      const recipe = recipes[index];
      const column = index % 2;
      const row = Math.floor(index / 2);
      const x = margin + column * (cardWidth + gapX);
      const y = headerHeight + row * (cardHeight + gapY);
      svg.push('<rect x="' + x + '" y="' + y + '" width="' + cardWidth + '" height="' + cardHeight + '" rx="22" fill="#151922" stroke="#394252" stroke-width="2"/>');
      svg.push('<rect x="' + x + '" y="' + y + '" width="9" height="' + cardHeight + '" rx="4" fill="' + category.accent + '"/>');
      svg.push('<text x="' + (x + 30) + '" y="' + (y + 43) + '" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="800" fill="' + category.accent + '">COLEÇÃO ' + String(index + 1).padStart(2, '0') + '</text>');

      const innerX = x + 24;
      const innerWidth = cardWidth - 48;
      const cellWidth = innerWidth / recipe.i.length;
      const imageSize = recipe.i.length === 4 ? 112 : 132;
      const iconY = y + 64;
      for (let itemIndex = 0; itemIndex < recipe.i.length; itemIndex += 1) {
        const item = recipe.i[itemIndex];
        const cellX = innerX + itemIndex * cellWidth;
        const iconX = cellX + (cellWidth - imageSize) / 2;
        svg.push('<rect x="' + iconX + '" y="' + iconY + '" width="' + imageSize + '" height="' + imageSize + '" rx="15" fill="#222936" stroke="#596579" stroke-width="2"/>');
        const buffer = visualAssetCache.get('item:' + item[2]);
        if (!buffer) throw new Error('Missing cached image for ' + item[0]);
        const resizedIcon = await sharp(buffer).resize(imageSize - 12, imageSize - 12, {
          fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }
        }).png().toBuffer();
        overlays.push({
          input: resizedIcon,
          left: Math.round(iconX + 6),
          top: Math.round(iconY + 6)
        });
        const label = item[0] + (item[1] !== '×1' ? ' ' + item[1] : '');
        svg.push(svgTextLines(label, cellX + cellWidth / 2, y + 220, recipe.i.length === 4 ? 15 : 23, 19, '#f1f4f9', 700, 'middle'));
      }

      svg.push('<line x1="' + (x + 24) + '" y1="' + (y + 282) + '" x2="' + (x + cardWidth - 24) + '" y2="' + (y + 282) + '" stroke="#394252" stroke-width="2"/>');
      const stats = [
        { label: 'VALOR DOS ITENS', value: recipe.v, color: '#e5e9f1' },
        { label: 'VALOR DA CRATE', value: recipe.c, color: '#e5e9f1' },
        { label: 'GANHO', value: recipe.g, color: '#ff9b50' }
      ];
      const statWidth = (cardWidth - 48) / 3;
      stats.forEach((stat, statIndex) => {
        const sx = x + 24 + statIndex * statWidth + statWidth / 2;
        svg.push('<text x="' + sx + '" y="' + (y + 337) + '" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="18" font-weight="700" fill="#aeb8c8">' + stat.label + '</text>');
        svg.push('<text x="' + sx + '" y="' + (y + 385) + '" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="29" font-weight="900" fill="' + stat.color + '">' + xmlEscape(stat.value) + '</text>');
      });
    }
    svg.push('<text x="' + (width / 2) + '" y="' + (height - 20) + '" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#aeb6c4">TDCC · Imagens originais e dados: MetaForge.app</text>');
    svg.push('</svg>');
    const cacheFile = '/app/data/tdcc-' + category.key + '-collections-' + visualVersion + '.png';
    if (fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile);
    const base = Buffer.from(svg.join(''));
    const image = await sharp(base).composite(overlays).png({ compressionLevel: 9 }).toBuffer();
    fs.writeFileSync(cacheFile, image);
    return image;
  }

  async function createDecoderCheatSheet() {
    const width = 1800;
    const margin = 44;
    const gapX = 28;
    const gapY = 22;
    const headerHeight = 360;
    const cardHeight = 286;
    const cardWidth = (width - margin * 2 - gapX) / 2;
    const decoderIcons = await Promise.all(['decoder_1.webp','decoder_2.webp','decoder_3.webp'].map(file =>
      fetchMetaForgeImage(metaForgeDecoderBase + file)
    ));
    const decoders = [
      { name: 'GREEN DECODER', desc: 'Standard / Basic', color: '#27c45b', image: decoderIcons[0] },
      { name: 'PURPLE DECODER', desc: 'Advanced / Medium', color: '#b04be8', image: decoderIcons[1] },
      { name: 'GOLD DECODER', desc: 'Legendary / High', color: '#f4bd38', image: decoderIcons[2] }
    ];
    const buildings = [
      { name:'TRAILER', rows:[[5,2,1],[14,5,3],[32,11,7],[50,17,10]] },
      { name:'PLANTATION', rows:[[5,2,1],[14,5,3],[32,11,7],[50,17,10]] },
      { name:'METAL FENCE', rows:[[5,2,1],[11,4,3],[23,8,5],[35,12,7]] },
      { name:'WAREHOUSE', rows:[[10,4,2],[25,9,5],[55,19,11],[85,29,17]] },
      { name:'SMALL HOUSE', rows:[[15,5,3],[42,14,9],[96,32,20],[150,50,30]] },
      { name:'CHAIN-LINK FENCE', rows:[[2,1,1],[5,2,1],[11,4,3],[17,6,4]] },
      { name:'LABORATORY', rows:[[3,1,1],[9,3,2],[21,7,5],[33,11,7]] },
      { name:'CONCRETE FENCE', rows:[[6,2,2],[18,6,4],[42,13,9],[55,22,11]] },
      { name:'WORKSHOP', rows:[[5,2,1],[14,5,3],[32,11,7],[50,17,10]] },
      { name:'GARAGE', rows:[[4,2,1],[10,4,2],[22,8,5],[34,12,7]] }
    ];
    const levelLabels = [
      { name:'SEM PROTEÇÃO', color:'#a7afbb' },
      { name:'GREEN FUSE', color:'#27c45b' },
      { name:'PURPLE FUSE', color:'#b04be8' },
      { name:'GOLD FUSE', color:'#f4bd38' }
    ];
    const overlays = [];
    const height = headerHeight + 5 * cardHeight + 4 * gapY + 58;
    const svg = [];
    svg.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '">');
    svg.push('<rect width="100%" height="100%" fill="#0b0d12"/>');
    svg.push('<rect x="28" y="24" width="' + (width - 56) + '" height="308" rx="26" fill="#151922" stroke="#394252" stroke-width="2"/>');
    svg.push('<text x="65" y="90" font-family="Arial, Helvetica, sans-serif" font-size="56" font-weight="900" font-style="italic" fill="#f4f6fb">TDCC · DECODER CHEAT SHEET</text>');
    svg.push('<text x="68" y="143" font-family="Arial, Helvetica, sans-serif" font-size="27" font-weight="700" fill="#f05a61">QUANTOS DECODERS PRECISAS?</text>');
    svg.push('<text x="68" y="184" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#aeb6c4">Quantidade por edifício e nível de proteção</text>');
    decoders.forEach((decoder, index) => {
      const x = 70 + index * 560;
      svg.push('<rect x="' + x + '" y="218" width="510" height="90" rx="18" fill="#202631" stroke="' + decoder.color + '" stroke-width="2"/>');
      overlays.push({
        input: sharp(decoder.image).resize(74, 74, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(),
        left: x + 18,
        top: 226
      });
      svg.push('<text x="' + (x + 112) + '" y="254" font-family="Arial, Helvetica, sans-serif" font-size="23" font-weight="800" fill="' + decoder.color + '">' + decoder.name + '</text>');
      svg.push('<text x="' + (x + 112) + '" y="284" font-family="Arial, Helvetica, sans-serif" font-size="17" fill="#c6ced9">' + decoder.desc + '</text>');
    });

    buildings.forEach((building, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const x = margin + column * (cardWidth + gapX);
      const y = headerHeight + row * (cardHeight + gapY);
      svg.push('<rect x="' + x + '" y="' + y + '" width="' + cardWidth + '" height="' + cardHeight + '" rx="20" fill="#151922" stroke="#303846" stroke-width="2"/>');
      svg.push('<text x="' + (x + 28) + '" y="' + (y + 48) + '" font-family="Arial, Helvetica, sans-serif" font-size="27" font-weight="900" fill="#f4f6fb">' + building.name + '</text>');
      svg.push('<line x1="' + (x + 26) + '" y1="' + (y + 63) + '" x2="' + (x + cardWidth - 26) + '" y2="' + (y + 63) + '" stroke="#303846" stroke-width="2"/>');
      const labelW = 220;
      const valueW = (cardWidth - labelW - 54) / 3;
      const rowY = y + 80;
      building.rows.forEach((values, rowIndex) => {
        const ry = rowY + rowIndex * 48;
        svg.push('<rect x="' + (x + 25) + '" y="' + (ry - 24) + '" width="5" height="34" rx="2" fill="' + levelLabels[rowIndex].color + '"/>');
        svg.push('<text x="' + (x + 42) + '" y="' + (ry + 1) + '" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" fill="' + levelLabels[rowIndex].color + '">' + levelLabels[rowIndex].name + '</text>');
        values.forEach((value, decoderIndex) => {
          const bx = x + labelW + decoderIndex * valueW + 9;
          const by = ry - 22;
          const color = decoders[decoderIndex].color;
          svg.push('<rect x="' + bx + '" y="' + by + '" width="' + (valueW - 16) + '" height="34" rx="9" fill="' + color + '" fill-opacity="0.18" stroke="' + color + '" stroke-width="1.5"/>');
          svg.push('<text x="' + (bx + (valueW - 16) / 2) + '" y="' + (by + 24) + '" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="900" fill="' + color + '">' + value + '</text>');
        });
      });
    });
    svg.push('<text x="' + (width / 2) + '" y="' + (height - 18) + '" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="18" fill="#8f99a9">TDCC · Guia visual para raids</text>');
    svg.push('</svg>');
    const cacheFile = '/app/data/tdcc-decoders-cheatsheet-' + visualVersion + '.png';
    if (fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile);
    const decoderOverlays = await Promise.all(overlays.map(async item => ({
      ...item, input: await item.input
    })));
    const image = await sharp(Buffer.from(svg.join(''))).composite(decoderOverlays).png({ compressionLevel: 9 }).toBuffer();
    fs.writeFileSync(cacheFile, image);
    return image;
  }


  if (getBotSetting('tdcc_visual_guides_version') !== visualVersion) {
    try {
      const allItems = Array.from(new Map(collectionRecipes.flatMap(recipe =>
        recipe.i.map(item => [item[2], item[0]])
      )).entries());
      await mapWithLimit(allItems, 8, async ([fileId, itemName]) => {
        await fetchCollectionItemImage(itemName, fileId);
        return fileId;
      });

      const categories = [
        { key:'purple', type:'rare', title:'COLEÇÕES ROXAS', crateLabel:'RARE COLLECTION CRATE', crateValue:'$150,000', accent:'#b65cff' },
        { key:'legendary', type:'unique', title:'COLEÇÕES LENDÁRIAS', crateLabel:'UNIQUE COLLECTION CRATE', crateValue:'$500,000', accent:'#edb83f' },
        { key:'green', type:'standard', title:'COLEÇÕES VERDES', crateLabel:'COLLECTION CRATE', crateValue:'$50,000', accent:'#32c86a' }
      ];
      const collectionImages = new Map();
      for (const category of categories) {
        const recipes = collectionRecipes.filter(recipe => recipe.t === category.type);
        if (!recipes.length) throw new Error('No recipes found for category ' + category.key);
        const image = await createCollectionImage(recipes, category);
        collectionImages.set(category.key, { category, image, count: recipes.length });
      }
      const decoderImage = await createDecoderCheatSheet();

      if (collectionRoom) {
        for (const key of ['purple','legendary','green']) {
          const settingKey = 'tdcc_visual_collections_' + key + '_message_id_v' + visualVersion;
          if (getBotSetting(settingKey)) continue;
          const item = collectionImages.get(key);
          const filename = 'TDCC-Collections-' + key + '.png';
          const message = await collectionRoom.send({
            content: '**' + item.category.title + '** · ' + item.count + ' conjuntos\n' +
              'Imagens dos itens lado a lado · quantidades e valores incluídos.\n' +
              'Fonte: https://metaforge.app/rob-run/collections',
            files: [{ attachment: item.image, name: filename }],
            allowedMentions: { parse: [] }
          });
          setBotSetting(settingKey, message.id);
          await message.pin('Guia visual TDCC ' + item.category.title).catch(() => {});
          console.log('Published TDCC visual collection sheet ' + key + ': ' + item.count + ' recipes · ' + message.url);
        }
      } else {
        console.warn('TDCC visual Collections skipped: #itens-da-colecao not found.');
      }

      if (decoderRoom && !getBotSetting('tdcc_visual_decoders_message_id_v' + visualVersion)) {
        const message = await decoderRoom.send({
          content: '**🔓 TDCC — DECODER CHEAT SHEET**\n' +
            'Uma imagem para abrir e consultar as quantidades por edifício e nível de proteção.\n' +
            'Fonte das imagens dos Decoders: MetaForge.',
          files: [{ attachment: decoderImage, name: 'TDCC-Decoder-Cheat-Sheet.png' }],
          allowedMentions: { parse: [] }
        });
        setBotSetting('tdcc_visual_decoders_message_id_v' + visualVersion, message.id);
        await message.pin('Guia visual TDCC Decoders').catch(() => {});
        console.log('Published TDCC decoder cheat sheet: ' + message.url);
      }

      // Remove previous visual-sheet posts only after all v4 replacements exist.
      const previousVisualMessages = [
        [collectionRoom, getBotSetting('tdcc_visual_collections_purple_message_id')],
        [collectionRoom, getBotSetting('tdcc_visual_collections_legendary_message_id')],
        [collectionRoom, getBotSetting('tdcc_visual_collections_green_message_id')],
        [decoderRoom, getBotSetting('tdcc_visual_decoders_message_id')]
      ].filter(([room, messageId]) => room && messageId);
      for (const [room, messageId] of previousVisualMessages) {
        const previousMessage = await room.messages.fetch(messageId).catch(() => null);
        if (previousMessage && previousMessage.author.id === client.user.id) {
          await previousMessage.delete().catch(error =>
            console.warn('Could not remove previous visual sheet ' + messageId + ': ' + error.message)
          );
        }
      }
      
      const botUserId = client.user.id;
      const oldCollectionIds = [
        getBotSetting('tdcc_collections_index_message_id'),
        ...Array.from({ length: 34 }, (_, index) =>
          getBotSetting('tdcc_collection_recipe_' + String(index + 1).padStart(2, '0') + '_message_id')
        )
      ].filter(Boolean);
      if (collectionRoom && oldCollectionIds.length) {
        const fetchedOldMessages = await Promise.all(oldCollectionIds.map(messageId =>
          collectionRoom.messages.fetch(messageId).catch(() => null)
        ));
        const ownedOldMessages = fetchedOldMessages.filter(message =>
          message && message.author.id === botUserId
        );
        if (ownedOldMessages.length) {
          try {
            const deleted = await collectionRoom.bulkDelete(ownedOldMessages, true);
            console.log('Removed ' + deleted.size + ' previous long-form collection messages.');
          } catch (cleanupError) {
            console.warn('Could not bulk-remove old collection messages: ' + cleanupError.message);
          }
        }
      }
      const oldDecoderId = getBotSetting('tdcc_decoders_guide_message_id');
      if (decoderRoom && oldDecoderId) {
        const oldDecoderMessage = await decoderRoom.messages.fetch(oldDecoderId).catch(() => null);
        if (oldDecoderMessage && oldDecoderMessage.author.id === botUserId) {
          await oldDecoderMessage.delete().catch(error => console.warn('Could not remove old decoder post: ' + error.message));
        }
      }
      setBotSetting('tdcc_visual_guides_version', visualVersion);
      console.log('TDCC visual guides v' + visualVersion + ' published and old long-form messages removed.');
    } catch (visualError) {
      console.error('Could not publish TDCC visual guides: ' + (visualError.stack || visualError.message));
    }
  }


  // Keep only the three current visual collection sheets; clear all older bot posts.
  // The Collections and Decoders FAQ channels are dedicated guide channels.
  try {
    const currentCollectionIds = new Set([
      getBotSetting('tdcc_visual_collections_purple_message_id_v4'),
      getBotSetting('tdcc_visual_collections_legendary_message_id_v4'),
      getBotSetting('tdcc_visual_collections_green_message_id_v4')
    ].filter(Boolean));

    if (collectionRoom) {
      const history = await collectionRoom.messages.fetch({ limit: 100 });
      const obsolete = history.filter(message =>
        message.author.id === client.user.id && !currentCollectionIds.has(message.id)
      );
      let deletedCount = 0;
      for (const message of obsolete.values()) {
        await message.delete().then(() => { deletedCount += 1; })
          .catch(error => console.warn('Could not remove obsolete Collections post ' + message.id + ': ' + error.message));
      }
      console.log('Collections cleanup complete: removed ' + deletedCount +
        ' previous bot messages; preserved ' + currentCollectionIds.size + ' current sheets.');
    }

    if (decoderRoom) {
      const history = await decoderRoom.messages.fetch({ limit: 100 });
      const obsolete = history.filter(message => message.author.id === client.user.id);
      let deletedCount = 0;
      for (const message of obsolete.values()) {
        await message.delete().then(() => { deletedCount += 1; })
          .catch(error => console.warn('Could not remove obsolete Decoder post ' + message.id + ': ' + error.message));
      }
      console.log('Decoder cleanup complete: removed ' + deletedCount + ' previous bot messages; awaiting the supplied original image URL.');
    }
  } catch (cleanupError) {
    console.error('TDCC old-guide cleanup failed: ' + cleanupError.message);
  }

  // Publish the community rules as a single visual Discord embed, idempotently.
  console.log('Starting TDCC visual rules embed stage.');
  const rulesRoom = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildText && clean(ch.name) === 'regras'
  );
  const conflictClaimRoom = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildText && clean(ch.name) === 'conflictclaim'
  );
  const rulesEmbedSetting = 'tdcc_faq_rules_embed_message_id_v2';
  if (!rulesRoom || !conflictClaimRoom) {
    console.warn('TDCC rules embed skipped: missing #regras or #conflict-claim channel.');
  } else {
    const oldRulesMessageId = getBotSetting('tdcc_faq_rules_message_id');
    const recentRulesMessages = await rulesRoom.messages.fetch({ limit: 30 });
    let rulesMessage = recentRulesMessages.find(message =>
      message.author.id === client.user.id &&
      message.embeds.some(embed => embed.title === '📜 REGRAS DA COMUNIDADE TDCC')
    );
    if (!rulesMessage) {
      const rulesEmbed = new EmbedBuilder()
        .setColor(0x16A6B8)
        .setTitle('📜 REGRAS DA COMUNIDADE TDCC')
        .setDescription(
          '**Para garantir uma comunidade organizada, respeitosa e funcional, todos os membros devem cumprir estas regras.**\n' +
          'A participação na TDCC implica respeito pela hierarquia, organização e espírito de equipa.'
        )
        .addFields(
          {
            name: '01 · RESPEITO PELA HIERARQUIA',
            value:
              '• Respeitar a hierarquia e as funções de cada membro.\n' +
              '• As decisões e orientações de quem manda devem ser acatadas.',
            inline: false
          },
          {
            name: '02 · ORGANIZAÇÃO DAS CLAIMS',
            value:
              '• Consultar regularmente a sala <#' + conflictClaimRoom.id + '>.\n' +
              '• Respeitar a distribuição de membros pelas diferentes claims.\n' +
              '• Cada membro deve permanecer na claim que lhe foi atribuída, salvo indicação ou autorização de quem coordena.',
            inline: false
          },
          {
            name: '03 · RESPEITO ENTRE MEMBROS',
            value:
              '• Manter sempre uma postura respeitosa para com todos os membros.\n' +
              '• Não serão toleradas atitudes provocatórias, insultos ou conflitos desnecessários.',
            inline: false
          },
          {
            name: 'TDCC · ESPÍRITO DE EQUIPA',
            value: '**O respeito, a organização e o espírito de equipa são fundamentais para o bom funcionamento da TDCC.**',
            inline: false
          }
        )
        .setFooter({ text: 'TDCC · Regras da Comunidade' });

      rulesMessage = await rulesRoom.send({
        embeds: [rulesEmbed],
        allowedMentions: { parse: [] }
      });
    }
    setBotSetting(rulesEmbedSetting, rulesMessage.id);
    setBotSetting('tdcc_faq_rules_message_id', rulesMessage.id);
    console.log('TDCC rules embed confirmed in #regras: ' + rulesMessage.url);
    await rulesMessage.pin('Regras da Comunidade TDCC').catch(error =>
      console.warn('Could not pin TDCC rules embed: ' + error.message)
    );
    if (oldRulesMessageId && oldRulesMessageId !== rulesMessage.id) {
      const oldRulesMessage = await rulesRoom.messages.fetch(oldRulesMessageId).catch(() => null);
      if (oldRulesMessage && oldRulesMessage.author.id === client.user.id) {
        await oldRulesMessage.delete().catch(error =>
          console.warn('Could not remove previous plain-text TDCC rules: ' + error.message)
        );
      }
    }
  }

}

async function ensureTdccFaq(guild) {
  const clean = value => normalizeChannelName(value).replace(/[^a-z0-9]/g, '');
  await guild.roles.fetch();
  await guild.channels.fetch();

  // FAQs is a CATEGORY containing four separate, initially empty text rooms.
  let category = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildCategory && ['faqs', 'faq', 'perguntasfrequentes'].includes(clean(ch.name))
  );
  if (!category) {
    category = await guild.channels.create({
      name: '📚・FAQs',
      type: ChannelType.GuildCategory,
      reason: 'Criar categoria FAQs TDCC com quatro salas temáticas'
    });
  }

  const me = await guild.members.fetchMe();
  const everyone = guild.roles.everyone;
  const accessRoles = new Map();
  for (const alias of tdccRoomMembershipAliases) {
    const role = guild.roles.cache.find(role => role.name === alias);
    if (role) accessRoles.set(role.id, role);
  }
  for (const alias of [...leaderNames, ...officerNames, 'Administrator', 'Admin']) {
    const role = guild.roles.cache.find(role => role.name === alias);
    if (role) accessRoles.set(role.id, role);
  }

  await category.permissionOverwrites.edit(everyone, {
    ViewChannel: false, SendMessages: false
  }, 'FAQs reservadas a membros TDCC');
  for (const role of accessRoles.values()) {
    await category.permissionOverwrites.edit(role, {
      ViewChannel: true, ReadMessageHistory: true, SendMessages: false
    }, 'Permitir consulta das FAQs aos membros TDCC');
  }
  for (const role of me.roles.cache.values()) {
    if (role.id === everyone.id) continue;
    await category.permissionOverwrites.edit(role, {
      ViewChannel: true, ReadMessageHistory: true, SendMessages: true,
      EmbedLinks: true, ManageMessages: true
    }, 'Permitir ao TDCC Bot gerir as salas FAQ');
  }

  const rooms = [
    { name: '🧩・itens-da-colecao', aliases: ['itensd coleção','itensd acolecao','itensd acolecao','itensdacolecao','colecao','collection-items'] },
    { name: '🔓・decoders', aliases: ['decoders'] },
    { name: '📜・regras', aliases: ['regras','rules'] },
    { name: '💬・know-how-discord', aliases: ['knowhowdiscord','knowhow','discord-how-to'] }
  ];
  for (const spec of rooms) {
    let room = guild.channels.cache.find(ch =>
      ch.type === ChannelType.GuildText &&
      (clean(ch.name) === clean(spec.name) || spec.aliases.includes(clean(ch.name)))
    );
    if (!room) {
      room = await guild.channels.create({
        name: spec.name,
        type: ChannelType.GuildText,
        parent: category.id,
        reason: 'Criar sala FAQ TDCC: ' + spec.name
      });
    } else if (room.parentId !== category.id) {
      await room.setParent(category.id, {
        lockPermissions: false,
        reason: 'Organizar sala FAQ na categoria FAQs'
      });
    }
    await room.permissionOverwrites.edit(everyone, {
      ViewChannel: false, SendMessages: false
    }, 'FAQs reservadas a membros TDCC');
    for (const role of accessRoles.values()) {
      await room.permissionOverwrites.edit(role, {
        ViewChannel: true, ReadMessageHistory: true, SendMessages: false
      }, 'Permitir consulta das FAQs aos membros TDCC');
    }
    for (const role of me.roles.cache.values()) {
      if (role.id === everyone.id) continue;
      await room.permissionOverwrites.edit(role, {
        ViewChannel: true, ReadMessageHistory: true, SendMessages: true,
        EmbedLinks: true, ManageMessages: true
      }, 'Permitir ao TDCC Bot gerir as salas FAQ');
    }
  }




  // Remove the obsolete overview post created by the previous incorrect FAQ layout,
  // but leave its text channel untouched to avoid deleting or repurposing user channels.
  const legacyChannel = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildText && clean(ch.name) === 'faqs'
  );
  const legacyMessageId = getBotSetting('tdcc_faq_message_id');
  if (legacyChannel && legacyMessageId) {
    const legacyMessage = await legacyChannel.messages.fetch(legacyMessageId).catch(() => null);
    if (legacyMessage && legacyMessage.author.id === me.id) {
      await legacyMessage.delete().catch(() => {});
    }
  }
  // Publish the requested TDCC-specific know-how guide in its dedicated room.
  const knowHowRoom = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildText && clean(ch.name) === 'knowhowdiscord'
  );
  if (knowHowRoom && !getBotSetting('tdcc_faq_knowhow_message_id')) {
    const guideEmbeds = [
      new EmbedBuilder().setColor(0x16A6B8).setTitle('🎮 TDCC — KNOW-HOW')
        .setDescription('**Conhece as funcionalidades especiais do nosso servidor.**\nEste guia explica para que servem as salas e como participar nas funcionalidades próprias do TDCC.')
        .addFields(
          { name: '01 · SERVIDORES', value: '**#🎮・servers / RobVault**\nCatálogo automático de servidores disponíveis, atualizado pelo RobVault. Consulta as opções e as respetivas informações.\n\n**#🟢・server-atual**\nMostra o servidor em que o TDCC está atualmente a jogar, incluindo o wipe e as datas de início e fim.\n\n**#⏭️・proximo-server**\nApresenta o servidor escolhido para o próximo wipe. Consulta aqui o destino seguinte.', inline: false },
          { name: '02 · CONFLICT', value: 'A categoria **Conflict** reúne as salas operacionais e de voz utilizadas durante o wipe. O acesso é atribuído aos participantes confirmados quando a sessão de jogo é iniciada.\n\n**#🟩・conflict-claim**\nSala dedicada à componente operacional de Conflict.', inline: false }
        )
        .setFooter({ text: 'TDCC · Manual das funcionalidades da comunidade' }),
      new EmbedBuilder().setColor(0xD6A83B).setTitle('03 · RAID RESPONSE')
        .setDescription('**#🚨・raid-alertas**\nSe a tua base estiver a ser atacada, podes abrir um alerta para notificar os restantes membros.\n\nOs membros podem responder: **I can help** para indicar disponibilidade ou **Can’t help** para indicar que não conseguem ajudar. Quando a situação terminar, o alerta pode ser marcado como resolvido.\n\nOs alertas estão associados à sessão de jogo. Os membros podem gerir a receção de notificações através das opções de Raid Response do bot.')
        .addFields(
          { name: '04 · INSCRIÇÕES E PARTICIPAÇÃO', value: '**Painel de inscrições**\nPermite indicar disponibilidade para o wipe: Sim, Talvez ou Não.\n\n**Lista de participantes**\nPermite consultar os membros confirmados e a respetiva disponibilidade.\n\n**Wipe Participant**\nCargo atribuído aos participantes confirmados na sessão ativa, utilizado para controlar o acesso à categoria Conflict.', inline: false },
          { name: '05 · ENTRADA NA COMUNIDADE', value: '**#📝・candidatura**\nCanal onde os novos membros preenchem o formulário de entrada no TDCC.\n\n**#🛬・chegadas**\nÁrea de análise das candidaturas e aprovação de novos membros pela administração. Após aprovação, são atribuídos os cargos e acessos correspondentes.', inline: false }
        )
        .setFooter({ text: 'TDCC · Play together. Fight together.' })
    ];
    const guideMessage = await knowHowRoom.send({ embeds: guideEmbeds, allowedMentions: { parse: [] } });
    setBotSetting('tdcc_faq_knowhow_message_id', guideMessage.id);
    await guideMessage.pin('Guia Know-how TDCC');
  }
  console.log('TDCC FAQ category ready: ' + category.name + ' (' + rooms.length + ' empty rooms).');
}

async function refreshServerInfoPanels(guild) {
  const clean = value => normalizeChannelName(value).replace(/[^a-z0-9]/g, '');
  const current = guild.channels.cache.find(ch => ch.type === ChannelType.GuildText && ['serveratual', 'servidoratual', 'currentserver'].includes(clean(ch.name)));
  const next = guild.channels.cache.find(ch => ch.type === ChannelType.GuildText && ['proximoserver', 'proximoservidor', 'serverproximo', 'nextserver'].includes(clean(ch.name)));
  if (current) await upsertServerInfoMessage(current, 'server_current_panel_message_id', serverInfoEmbed('current'));
  if (next) await upsertServerInfoMessage(next, 'server_next_panel_message_id', serverInfoEmbed('next'));
}
let sessionExpiryCheckRunning = false;
async function expireDueRaidSession(guild) {
  if (sessionExpiryCheckRunning) return false;
  sessionExpiryCheckRunning = true;
  try {
    const session = getActiveRaidSession();
    if (!session?.planned_end_at || new Date(session.planned_end_at).getTime() > Date.now()) return false;
    const now = new Date().toISOString();
    const openRaids = db.prepare("SELECT id FROM raids WHERE session_id=? AND status='open'").all(session.id);
    const nextServer = getBotSetting('next_game_server');
    let nextDetails = null;
    try { nextDetails = JSON.parse(getBotSetting('next_game_server_details') || 'null'); } catch {}

    // If a next server has been selected and its RobVault listing has a validity window,
    // rotate the active session at the current wipe's planned end. The previous session
    // remains in raid_sessions as history; participants are carried into the new session.
    if (nextServer && nextDetails?.onlineUntil) {
      const newWipeTitle = [nextServer, nextDetails.region, nextDetails.type].filter(Boolean).join(' · ').slice(0, 100);
      const newWipeId = createWipe(newWipeTitle, now, 7, 'system:auto-rotation');
      const newWipe = getWipe(newWipeId);
      db.prepare("UPDATE raid_sessions SET status='ended',ended_at=? WHERE id=? AND status='active'").run(now, session.id);
      db.prepare("UPDATE raids SET status='resolved',resolved_at=?,resolved_by='system:scheduled-rotation' WHERE session_id=? AND status='open'").run(now, session.id);
      const newEnd = new Date(Date.now() + 7 * 86400000).toISOString();
      const inserted = db.prepare("INSERT INTO raid_sessions(server,wipe_id,started_by,started_at,planned_end_at,status) VALUES(?,?,?,?,?,'active')")
        .run(nextServer, newWipeId, 'system:auto-rotation', now, newEnd);
      const newSessionId = Number(inserted.lastInsertRowid);
      db.prepare("INSERT OR IGNORE INTO raid_session_members(session_id,user_id,username,district,settlement_no,tier,coord_x,coord_y,joined_at) SELECT ?,user_id,username,district,settlement_no,tier,coord_x,coord_y,? FROM raid_session_members WHERE session_id=?")
        .run(newSessionId, now, session.id);
      db.prepare("DELETE FROM bot_settings WHERE key IN ('next_game_server','next_game_server_updated_by','next_game_server_updated_at','next_game_server_details','robvault_last_selection_undo','robvault_last_selection_undo_by','robvault_last_selection_undo_message')").run();
      for (const raid of openRaids) await refreshRaidMessage(raid.id);
      await syncRaidResponseMembers(guild);
      await ensureTdccRooms(guild);
      await ensureRaidPanel(guild);
      await refreshServerInfoPanels(guild);
      console.log('Automatic server rotation: ' + session.server + ' -> ' + nextServer + '; new wipe #' + newWipeId + ', session #' + newSessionId + '.');
      return true;
    }

    db.prepare("UPDATE raid_sessions SET status='ended',ended_at=? WHERE id=? AND status='active'").run(now, session.id);
    db.prepare("UPDATE raids SET status='resolved',resolved_at=?,resolved_by='system:scheduled-end' WHERE session_id=? AND status='open'").run(now, session.id);
    for (const raid of openRaids) await refreshRaidMessage(raid.id);
    await syncRaidResponseMembers(guild);
    await ensureRaidPanel(guild);
    await refreshServerInfoPanels(guild);
    console.log('Current game session #' + session.id + ' on server ' + session.server + ' ended automatically at its planned end time. No valid next server was selected; admin action required.');
    return true;
  } finally {
    sessionExpiryCheckRunning = false;
  }
}
async function configureCommunityChannelAccess(guild, accessRoles, botRoles) {
  const clean = value => normalizeChannelName(value).replace(/[^a-z0-9]/g, '');
  const directAliases = new Set([
    'chatgeral', 'chatgeneral', 'generalchat', 'geral',
    'instagram', 'fights', 'fight'
  ]);
  const categoryAliases = new Set(['chatgeral', 'chatgeneral', 'geral', 'instagram', 'fights']);
  const targets = new Set();
  for (const ch of guild.channels.cache.values()) {
    if (ch.type === ChannelType.GuildCategory && categoryAliases.has(clean(ch.name))) {
      targets.add(ch.id);
      for (const child of guild.channels.cache.filter(item => item.parentId === ch.id).values()) targets.add(child.id);
    } else if (ch.type !== ChannelType.GuildCategory && directAliases.has(clean(ch.name))) {
      targets.add(ch.id);
    }
  }
  let changed = 0;
  for (const id of targets) {
    const channel = guild.channels.cache.get(id);
    if (!channel || !channel.permissionOverwrites) continue;
    await channel.permissionOverwrites.set([], 'Abrir canais gerais a todos os membros com tag TDCC');
    await channel.permissionOverwrites.edit(guild.roles.everyone, {
      ViewChannel: false, SendMessages: false, Connect: false
    }, 'Ocultar canais gerais a quem não tenha tag TDCC');
    for (const role of accessRoles) {
      const permissions = { ViewChannel: true, ReadMessageHistory: true };
      if (channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice) {
        permissions.Connect = true; permissions.Speak = true; permissions.UseVAD = true; permissions.Stream = true;
      } else {
        permissions.SendMessages = true; permissions.AttachFiles = true; permissions.EmbedLinks = true;
      }
      await channel.permissionOverwrites.edit(role, permissions,
        'Permitir a todos os membros com tag TDCC participar neste canal');
    }
    for (const role of botRoles.values()) {
      await channel.permissionOverwrites.edit(role, {
        ViewChannel: true, ReadMessageHistory: true, SendMessages: true,
        ManageMessages: true, Connect: true, Speak: true, UseVAD: true, Stream: true
      }, 'Permitir ao bot gerir canais gerais TDCC');
    }
    changed++;
  }
  return changed;
}
function normalizeChannelName(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function isCrownAdmin(member) {
  if (!member) return false;
  if (member.id === member.guild.ownerId || member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  return member.roles.cache.some(role => leaderNames.includes(role.name) || role.name.includes('👑'));
}
function hasClanMembershipRole(member) {
  if (!member) return false;
  const acceptedRoles = new Set([clanMemberRoleName, ...Object.values(rankAliases).flat()]);
  return member.roles.cache.some(role => acceptedRoles.has(role.name));
}
function canApplyToClan(member, application) {
  return Boolean(member && application?.status !== 'approved' && !hasClanMembershipRole(member));
}
async function revokeClanMembership(guild, userId, reviewerId, reason = 'TDCC membership revoked by crown admin') {
  const application = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(userId);
  if (!application || application.status !== 'approved') {
    throw new Error('This member does not have an active approved TDCC application.');
  }
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member && isCrownAdmin(member)) {
    throw new Error('For safety, a crown admin or server Administrator cannot be revoked through this action.');
  }
  const now = new Date().toISOString();
  db.prepare("UPDATE clan_applications SET status='revoked',reviewed_at=?,reviewed_by=? WHERE user_id=?")
    .run(now, reviewerId, userId);

  const raidSessionIds = db.prepare('SELECT session_id FROM raid_session_members WHERE user_id=?').all(userId).map(row => row.session_id);
  db.prepare('DELETE FROM raid_session_members WHERE user_id=?').run(userId);
  const openRaids = db.prepare("SELECT id FROM raids WHERE requester_id=? AND status='open'").all(userId);
  db.prepare("UPDATE raids SET status='resolved',resolved_at=?,resolved_by=? WHERE requester_id=? AND status='open'")
    .run(now, reviewerId, userId);
  for (const raid of openRaids) await refreshRaidMessage(raid.id);

  if (member) {
    const roleNames = new Set([
      clanMemberRoleName, '🐢 TDCC', 'Wipe Participant', 'Raid Response',
      ...Object.keys(rankAliases),
      ...Object.values(rankAliases).flat(),
      ...countryRoleSpecs.flatMap(spec => [spec.name, ...spec.aliases]),
      ...Object.values(countryRoleAliases).flat()
    ]);
    const rolesToRemove = member.roles.cache.filter(role =>
      roleNames.has(role.name) || role.name.startsWith('🌍 ')
    );
    for (const request of db.prepare("SELECT role_id FROM country_role_requests WHERE user_id=? AND status='approved' AND role_id IS NOT NULL").all(userId)) {
      if (request.role_id) {
        const requestedRole = guild.roles.cache.get(request.role_id);
        if (requestedRole && member.roles.cache.has(requestedRole.id)) rolesToRemove.set(requestedRole.id, requestedRole);
      }
    }
    if (rolesToRemove.size) await member.roles.remove([...rolesToRemove.values()], reason);
    const pendingRole = guild.roles.cache.find(role => role.name === 'TDCC Pending');
    if (pendingRole && !member.roles.cache.has(pendingRole.id)) await member.roles.add(pendingRole, 'Require a fresh TDCC application after membership revocation');
    await member.send('Your TDCC membership approval has been revoked. You no longer have clan access. To request readmission, return to #📝・candidatura and submit a new application; a crown admin must approve it again.').catch(() => {});
  }

  const { arrivals } = getClanApplicationChannels(guild);
  if (arrivals && application.arrival_message_id) {
    const message = await arrivals.messages.fetch(application.arrival_message_id).catch(() => null);
    if (message) {
      const embed = new EmbedBuilder().setColor(0xE74C3C).setTitle('🚫 TDCC membership revoked')
        .setDescription('**Member:** <@' + userId + '>\\n**Revoked by:** ' + reviewerId + '\\n**Date:** ' + formatRaidDate(now) + '\\n**Next step:** A new clan application and fresh approval are required.')
        .setFooter({ text: 'TDCC · Membership history' });
      await message.edit({ embeds: [embed], components: [] });
    }
  }
  console.log('TDCC membership revoked for ' + userId + '; active raid sessions removed: ' + raidSessionIds.length + '; open raid requests closed: ' + openRaids.length + '.');
  return { member, application };
}
function getClanApplicationChannels(guild) {
  const savedArrivals = db.prepare("SELECT value FROM bot_settings WHERE key='clan_arrivals_channel_id'").get()?.value;
  const savedApplication = db.prepare("SELECT value FROM bot_settings WHERE key='clan_application_channel_id'").get()?.value;
  const arrivals = (savedArrivals && guild.channels.cache.get(savedArrivals)) ||
    guild.channels.cache.find(ch => ch.type === ChannelType.GuildText && normalizeChannelName(ch.name).includes('chegada')) || null;
  const application = (savedApplication && guild.channels.cache.get(savedApplication)) ||
    guild.channels.cache.find(ch => ch.type === ChannelType.GuildText && (normalizeChannelName(ch.name).includes('candidatura') || normalizeChannelName(ch.name).includes('apply'))) || null;
  return { arrivals, application };
}
function clanApplicationPanelEmbed() {
  return new EmbedBuilder()
    .setColor(0x16A6B8)
    .setTitle('🐢 Join Turma do Casco (TDCC)')
    .setDescription('Welcome to the TDCC Discord! To request access to the clan, complete the application form below.\\n\\nChoose your country using its flag. If your country is not listed, choose Other and enter its name; a crown admin will review the request to create a new country tag.\\n\\nUntil your application is approved, this is the only channel available to you.')
    .addFields(
      { name: 'Before you apply', value: 'Enter your RoB Run player ID (not your Discord ID) and tell us a little about yourself.', inline: false },
      { name: 'What happens next?', value: 'A crown admin reviews your application. If accepted, you receive the TDCC and Recruit roles and access to the clan server.', inline: false }
    )
    .setFooter({ text: 'TDCC · Clan recruitment' });
}
function countryLabel(country) {
  const option = applicationCountries.find(item => item.value === country);
  if (option) return option.emoji + ' ' + option.label;
  return country ? '🌍 ' + country : 'Not provided';
}
function clanApplicationReviewEmbed(application, status = 'pending', reviewer = null) {
  const title = status === 'approved' ? '✅ TDCC application approved'
    : status === 'rejected' ? '❌ TDCC application declined'
    : '📨 New TDCC clan application';
  const color = status === 'approved' ? 0x2ECC71 : status === 'rejected' ? 0xE74C3C : 0xD99B43;
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription('**Applicant:** <@' + application.user_id + '> (' + application.discord_username + ')\\n**Discord ID:** `' + application.user_id + '`')
    .addFields(
      { name: 'RoB Run player ID', value: application.rob_run_id || application.game_username || '—', inline: true },
      { name: 'Country', value: countryLabel(application.country), inline: true },
      { name: 'About the applicant', value: application.experience || '—', inline: false }
    )
    .setFooter({ text: status === 'pending' ? 'TDCC · Waiting for a crown admin decision' : 'TDCC · Reviewed by ' + (reviewer || 'admin') });
}
function countryRoleRequestEmbed(request, status = 'pending', reviewer = null, roleName = null) {
  const title = status === 'approved' ? '✅ New country tag approved'
    : status === 'rejected' ? '❌ New country tag declined'
    : '🌍 New country tag request';
  const embed = new EmbedBuilder()
    .setColor(status === 'approved' ? 0x2ECC71 : status === 'rejected' ? 0xE74C3C : 0xD99B43)
    .setTitle(title)
    .setDescription('**Country:** ' + request.country_name + '\\n**Applicant:** <@' + request.user_id + '> (' + request.user_id + ')\\n**Requested role:** ' + (roleName || ('🌍 ' + request.country_name)))
    .setFooter({ text: status === 'pending' ? 'TDCC · Crown admin approval required' : 'TDCC · Reviewed by ' + (reviewer || 'admin') });
  return embed;
}

async function ensureClanApplicationInfrastructure(guild) {
  await guild.roles.fetch();
  await guild.channels.fetch();
  const me = await guild.members.fetchMe();
  if (!me.permissions.has(PermissionFlagsBits.ManageChannels) || !me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    console.error('Clan applications: TDCC Bot needs Manage Channels and Manage Roles.');
    return;
  }
  const pendingRole = guild.roles.cache.find(role => role.name === 'TDCC Pending');
  if (!pendingRole) { console.error('Clan applications: TDCC Pending role not found.'); return; }
  let { arrivals, application } = getClanApplicationChannels(guild);
  if (!arrivals) {
    arrivals = await guild.channels.create({ name: '🛬・chegadas', type: ChannelType.GuildText, reason: 'Canal privado de registo de novas entradas TDCC' });
    console.log('Created private arrivals channel.');
  }
  if (!application) {
    application = await guild.channels.create({ name: '📝・candidatura', type: ChannelType.GuildText, reason: 'Canal exclusivo para candidaturas de novos membros TDCC' });
    console.log('Created private clan application channel.');
  }
  let airportCategory = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildCategory && normalizeChannelName(ch.name) === 'aeroporto'
  );
  if (!airportCategory) {
    airportCategory = await guild.channels.create({
      name: 'Aeroporto',
      type: ChannelType.GuildCategory,
      reason: 'Organizar as salas de chegada e candidatura na categoria Aeroporto'
    });
  }
  if (arrivals.parentId !== airportCategory.id) {
    await arrivals.setParent(airportCategory.id, {
      lockPermissions: false,
      reason: 'Mover chegadas para a categoria Aeroporto sem alterar permissões'
    });
  }
  if (application.parentId !== airportCategory.id) {
    await application.setParent(airportCategory.id, {
      lockPermissions: false,
      reason: 'Mover candidatura para a categoria Aeroporto sem alterar permissões'
    });
  }
  db.prepare("INSERT INTO bot_settings(key,value) VALUES('clan_arrivals_channel_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").run(arrivals.id);
  db.prepare("INSERT INTO bot_settings(key,value) VALUES('clan_application_channel_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").run(application.id);
  const staffRoles = guild.roles.cache.filter(role => leaderNames.includes(role.name) || role.name.includes('👑') || role.permissions.has(PermissionFlagsBits.Administrator));
  const botRoles = me.roles.cache.filter(role => role.id !== guild.roles.everyone.id);
  // Pending members are denied in every existing category/channel. The application room is the single exception.
  for (const channel of guild.channels.cache.values()) {
    if (channel.id === application.id) continue;
    if (!channel.permissionOverwrites) continue;
    await channel.permissionOverwrites.edit(pendingRole, { ViewChannel: false, Connect: false, SendMessages: false },
      'Hide all server areas from unapproved TDCC applicants');
  }
  await application.permissionOverwrites.set([], 'Configure the single channel visible to unapproved applicants');
  await application.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: false, SendMessages: false }, 'Hide application room from regular members');
  await application.permissionOverwrites.edit(pendingRole, { ViewChannel: true, ReadMessageHistory: true, SendMessages: false, AddReactions: false }, 'Allow pending applicants to view and use the application button only');
  for (const role of staffRoles.values()) await application.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: true, ManageMessages: true }, 'Allow crown admins to inspect the application panel');
  for (const role of botRoles.values()) await application.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: true, EmbedLinks: true, ManageMessages: true }, 'Allow TDCC Bot to manage applications');
  await arrivals.permissionOverwrites.set([], 'Configure arrivals as a private crown-admin review channel');
  await arrivals.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: false, SendMessages: false }, 'Hide new-member arrivals from regular members');
  await arrivals.permissionOverwrites.edit(pendingRole, { ViewChannel: false, SendMessages: false }, 'Keep arrivals private from applicants');
  for (const role of staffRoles.values()) await arrivals.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: true, EmbedLinks: true, AttachFiles: true, ManageMessages: true }, 'Allow crown admins to review new members');
  for (const role of botRoles.values()) await arrivals.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: true, EmbedLinks: true, AttachFiles: true, ManageMessages: true }, 'Allow TDCC Bot to log arrivals and applications');
  const savedPanelId = db.prepare("SELECT value FROM bot_settings WHERE key='clan_application_panel_message_id'").get()?.value;
  let panel = savedPanelId ? await application.messages.fetch(savedPanelId).catch(() => null) : null;
  const payload = { embeds: [clanApplicationPanelEmbed()], components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tdcc_apply_open').setLabel('Apply to join TDCC').setEmoji('📝').setStyle(ButtonStyle.Primary)
  )] };
  if (panel) await panel.edit(payload);
  else {
    panel = await application.send(payload);
    db.prepare("INSERT INTO bot_settings(key,value) VALUES('clan_application_panel_message_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").run(panel.id);
  }
  if (!panel.pinned) await panel.pin('Keep the TDCC clan application form available to new members');
  console.log('Clan application access configured. Applicants can view only #' + application.name + '; arrivals are logged privately in #' + arrivals.name + '.');
}
async function logNewGuildMember(member) {
  if (member.user?.bot) return;
  const pendingRole = member.guild.roles.cache.find(role => role.name === 'TDCC Pending');
  const existing = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(member.id);

  // Every GuildMemberAdd is treated as a fresh entry. No previous approval restores access.
  if (pendingRole && !member.roles.cache.has(pendingRole.id)) {
    await member.roles.add(pendingRole, 'Require a fresh TDCC application and approval after joining the Discord server');
  }
  const { arrivals } = getClanApplicationChannels(member.guild);
  const now = new Date().toISOString();
  const statusText = existing?.status === 'left_server'
    ? 'Returned after leaving Discord · a new application and approval are required'
    : existing?.status === 'approved' || existing?.status === 'revoked'
      ? 'Returning member · a new application and approval are required'
      : 'Waiting for clan application';
  if (!arrivals) { console.error('New member joined but the private arrivals channel was not found.'); }
  let message = null;
  if (arrivals) {
    const embed = new EmbedBuilder().setColor(0xD99B43)
      .setTitle('👋 New Discord member joined')
      .setDescription('**Member:** ' + member.user.tag + ' (' + member + ')\\n**User ID:** `' + member.id + '`\\n**Joined:** ' + formatRaidDate(now) + '\\n**Status:** ' + statusText)
      .setFooter({ text: 'TDCC · Arrivals' });
    message = await arrivals.send({ embeds: [embed] });
  }
  db.prepare('INSERT INTO member_entry_history(user_id,discord_username,joined_at,arrival_message_id,guild_id) VALUES(?,?,?,?,?)')
    .run(member.id, member.user.tag, now, message?.id || null, member.guild.id);
  db.prepare(`INSERT INTO clan_applications(user_id,discord_username,status,joined_at,arrival_message_id)
    VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET discord_username=excluded.discord_username,
    status=CASE WHEN clan_applications.status='revoked' THEN 'revoked' ELSE 'awaiting_form' END,
    joined_at=excluded.joined_at,arrival_message_id=excluded.arrival_message_id,application_message_id=NULL,left_at=NULL,leave_message_id=NULL`)
    .run(member.id, member.user.tag, 'awaiting_form', now, message?.id || null);
  console.log('New member logged in arrivals: ' + member.user.tag + '; fresh application required on every entry.');
}
async function logDepartingGuildMember(member) {
  if (member.user?.bot) return;
  const application = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(member.id);
  const statusLabels = {
    approved: 'Approved member · approval invalidated on departure',
    pending: 'Pending application · application invalidated on departure',
    rejected: 'Previously declined · a fresh application will be required',
    revoked: 'Previously revoked · a fresh application will be required',
    awaiting_form: 'Had not yet applied · a fresh application will be required',
    left_server: 'Had already left previously'
  };
  const status = application ? (statusLabels[application.status] || application.status) : 'No application record · a fresh application will be required';
  const leftAt = new Date().toISOString();

  // Leaving the Discord server always invalidates any previous approval/application.
  db.prepare(`INSERT INTO clan_applications(user_id,discord_username,status,left_at,application_message_id)
    VALUES(?,?,'left_server',?,NULL)
    ON CONFLICT(user_id) DO UPDATE SET discord_username=excluded.discord_username,
      status='left_server',left_at=excluded.left_at,application_message_id=NULL,leave_message_id=NULL`)
    .run(member.id, member.user?.tag || member.id, leftAt);

  const activeSession = getActiveRaidSession();
  if (activeSession) {
    db.prepare('DELETE FROM raid_session_members WHERE session_id=? AND user_id=?').run(activeSession.id, member.id);
  }

  const { arrivals } = getClanApplicationChannels(member.guild);
  if (!arrivals) {
    console.error('Departing member left; approval was invalidated, but the private arrivals channel was not found.');
    return;
  }
  const embed = new EmbedBuilder()
    .setColor(0xE74C3C)
    .setTitle('🚪 Discord member left · approval invalidated')
    .setDescription('**Member:** ' + (member.user?.tag || member.id) + '\\n**User ID:** `' + member.id + '`\\n**Left:** ' + formatRaidDate(leftAt) + '\\n**Previous status:** ' + status + '\\n**On return:** A new application and fresh crown-admin approval are mandatory.')
    .setFooter({ text: 'TDCC · Arrivals · Departure log' });
  if (application?.application_message_id) {
    const oldApplicationMessage = await arrivals.messages.fetch(application.application_message_id).catch(() => null);
    if (oldApplicationMessage) {
      const voidedEmbed = new EmbedBuilder().setColor(0x7F8C8D)
        .setTitle('Application voided · applicant left Discord')
        .setDescription('**Member:** <@' + member.id + '>\\nThe member left the TDCC Discord server. This application is no longer valid; a new form and fresh crown-admin approval are required on return.');
      await oldApplicationMessage.edit({ embeds: [voidedEmbed], components: [] }).catch(() => {});
    }
  }
  const message = await arrivals.send({ embeds: [embed] });
  db.prepare('UPDATE clan_applications SET leave_message_id=? WHERE user_id=?').run(message.id, member.id);
  console.log('Member departure logged and TDCC approval invalidated: ' + (member.user?.tag || member.id) + '; previous status: ' + status + '.');
}
async function applyPendingGateToNewChannel(channel) {
  if (!channel.guild || !channel.permissionOverwrites) return;
  if (channel.type === ChannelType.GuildText && normalizeChannelName(channel.name).includes('candidatura')) return;
  const pendingRole = channel.guild.roles.cache.find(role => role.name === 'TDCC Pending');
  if (!pendingRole) return;
  try { await channel.permissionOverwrites.edit(pendingRole, { ViewChannel: false, Connect: false, SendMessages: false }, 'Hide newly created channels from unapproved TDCC applicants'); }
  catch (error) { console.warn('Could not apply TDCC Pending gate to new channel ' + channel.name + ': ' + error.message); }
}
client.on(Events.ChannelCreate, applyPendingGateToNewChannel);
async function enforceInvitePolicy(guild) {
  const me = await guild.members.fetchMe();
  const canManageRoles = me.permissions.has(PermissionFlagsBits.ManageRoles);
  const canManageChannels = me.permissions.has(PermissionFlagsBits.ManageChannels);
  const canManageGuild = me.permissions.has(PermissionFlagsBits.ManageGuild);
  console.log('Permissões para convites: ManageRoles=' + canManageRoles +
    ', ManageChannels=' + canManageChannels + ', ManageServer=' + canManageGuild + '.');

  if (canManageRoles) {
    await guild.roles.fetch();
    const botRoleIds = new Set(me.roles.cache.map(role => role.id));
    let roleChanges = 0, roleErrors = 0;
    for (const role of guild.roles.cache.values()) {
      if (botRoleIds.has(role.id)) continue;
      const allowed = leaderNames.includes(role.name) || officerNames.includes(role.name) ||
        role.permissions.has(PermissionFlagsBits.Administrator);
      const next = allowed ? role.permissions.add(invitePermission) : role.permissions.remove(invitePermission);
      if (next.equals(role.permissions)) continue;
      try {
        await role.setPermissions(next, invitePolicyReason);
        roleChanges += 1;
      } catch (error) {
        roleErrors += 1;
        console.warn('Não foi possível ajustar o cargo ' + role.name + ': ' + error.message);
      }
    }
    console.log('Permissão base de convites processada: ' + roleChanges + ' cargos atualizados; ' + roleErrors + ' falhas.');
  } else {
    console.error('Falta Manage Roles para aplicar a regra de convites aos cargos.');
  }

  if (canManageChannels) {
    await guild.channels.fetch();
    let cleaned = 0, overwriteErrors = 0;
    for (const channel of guild.channels.cache.values()) {
      if (!channel.permissionOverwrites) continue;
      for (const overwrite of channel.permissionOverwrites.cache.values()) {
        if (!overwrite.allow.has(invitePermission) && !overwrite.deny.has(invitePermission)) continue;
        try {
          await channel.permissionOverwrites.edit(overwrite.id, { CreateInstantInvite: null }, invitePolicyReason);
          cleaned += 1;
        } catch (error) {
          overwriteErrors += 1;
          console.warn('Não foi possível limpar a permissão de convite em ' + channel.name + ': ' + error.message);
        }
      }
    }
    console.log('Overrides de convite removidos: ' + cleaned + '; falhas: ' + overwriteErrors + '.');
  } else {
    console.error('Falta Manage Channels para neutralizar exceções de convites nos canais.');
  }

  const cleanup = db.prepare("SELECT value FROM bot_settings WHERE key='legacy_invites_removed'").get();
  console.log('Estado da limpeza de convites antigos: ' + (cleanup?.value || 'pendente') + '.');
  if (!cleanup || cleanup.value !== '1') {
    if (!canManageGuild) {
      console.error('Falta Manage Server para apagar os convites que já existiam. A limpeza será repetida no próximo arranque.');
    } else {
      try {
        const invites = await guild.invites.fetch();
        let deleted = 0, deleteErrors = 0;
        for (const invite of invites.values()) {
          try {
            await invite.delete('Limpeza inicial de convites antigos TDCC');
            deleted += 1;
          } catch (error) {
            deleteErrors += 1;
            console.warn('Não foi possível apagar o convite ' + invite.code + ': ' + error.message);
          }
        }
        if (deleteErrors === 0) {
          db.prepare("INSERT INTO bot_settings(key,value) VALUES('legacy_invites_removed','1') ON CONFLICT(key) DO UPDATE SET value='1',updated_at=CURRENT_TIMESTAMP").run();
          console.log('Limpeza inicial concluída: ' + deleted + ' convites antigos apagados.');
        } else {
          console.error('Limpeza parcial de convites: ' + deleted + ' apagados; ' + deleteErrors + ' falhas. Será repetida no próximo arranque.');
        }
      } catch (error) {
        console.error('Não foi possível listar/apagar os convites antigos:', error.message);
      }
    }
  } else {
    console.log('Limpeza inicial de convites já concluída anteriormente.');
  }
}
client.on(Events.InviteCreate, async invite => {
  try {
    const guild = invite.guild;
    if (!guild) return;
    const inviterId = invite.inviter?.id || invite.inviterId;
    const inviter = inviterId ? await guild.members.fetch(inviterId).catch(() => null) : null;
    if (isInviteAllowedMember(inviter)) {
      console.log('Convite autorizado criado por ' + inviter.user.tag + '.');
      return;
    }
    await invite.delete('Convites TDCC: criação reservada a Officer/Líder e administradores');
    console.warn('Convite não autorizado removido. Criador: ' + (inviter?.user.tag || inviterId || 'desconhecido'));
  } catch (error) {
    console.error('Falha ao validar/apagar convite novo:', error.message);
  }
});

function json(res, status, value, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(value));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 100000) { reject(new Error('Pedido demasiado grande.')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error('JSON inválido.')); }
    });
    req.on('error', reject);
  });
}
function parseCookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map(x => x.trim()).filter(Boolean).map(x => {
    const index = x.indexOf('=');
    return index < 0 ? [x, ''] : [x.slice(0, index), decodeURIComponent(x.slice(index + 1))];
  }));
}
function secureEqual(a, b) {
  const aa = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function makeSessionToken() {
  const expires = Date.now() + 12 * 60 * 60 * 1000;
  const signature = crypto.createHmac('sha256', DASHBOARD_PASSWORD)
    .update('tdcc-dashboard:' + expires).digest('hex');
  return expires + '.' + signature;
}
function isValidSessionToken(token) {
  if (!DASHBOARD_PASSWORD || !token) return false;
  const parts = String(token).split('.');
  if (parts.length !== 2 || !/^\d+$/.test(parts[0])) return false;
  const expires = Number(parts[0]);
  if (!Number.isSafeInteger(expires) || expires <= Date.now()) return false;
  const expected = crypto.createHmac('sha256', DASHBOARD_PASSWORD)
    .update('tdcc-dashboard:' + expires).digest('hex');
  return secureEqual(parts[1], expected);
}
const loginAttempts = new Map();
function statePayload() {
  const wipe = latestWipe() || latestAnyWipe();
  const history = db.prepare('SELECT id,title,starts_at,ends_at,status,created_at FROM wipes ORDER BY id DESC LIMIT 12').all();
  if (!wipe) {
    return { wipe: null, participants: [], stats: { confirmed: 0, waiting: 0, maybe: 0, no: 0, total: 0 },
      history, countries, ranks, districts, settlementCounts: {}, locationHistory: [] };
  }
  const voted = roster(wipe.id).map(x => ({
    userId: x.user_id, username: x.username, vote: x.vote, state: x.state,
    seatPosition: x.seatPosition, waitPosition: x.waitPosition, country: x.country || '',
    server: x.server || '', settlement: x.settlement || '', district: x.district || '',
    settlementNo: x.settlement_no || '', tier: x.tier || '', coordX: x.coord_x || '',
    coordY: x.coord_y || '', rank: x.rank || ''
  }));
  const votedIds = new Set(voted.map(x => x.userId));
  const detailsOnly = db.prepare(`SELECT g.*,p.country,p.rank FROM game_details g
    LEFT JOIN votes v ON v.wipe_id=g.wipe_id AND v.user_id=g.user_id
    LEFT JOIN profiles p ON p.user_id=g.user_id
    WHERE g.wipe_id=? AND v.user_id IS NULL ORDER BY g.updated_at DESC`).all(wipe.id)
    .map(x => ({
      userId: x.user_id, username: x.username, vote: null, state: 'details',
      seatPosition: null, waitPosition: null, country: x.country || '',
      server: x.server || '', settlement: x.settlement || '', district: x.district || '',
      settlementNo: x.settlement_no || '', tier: x.tier || '', coordX: x.coord_x || '',
      coordY: x.coord_y || '', rank: x.rank || ''
    }));
  const participants = [...voted, ...detailsOnly];
  const settlementCounts = {};
  for (const person of participants) {
    if (person.settlement) settlementCounts[person.settlement] = (settlementCounts[person.settlement] || 0) + 1;
  }
  const locationHistory = db.prepare('SELECT * FROM settlement_history WHERE wipe_id=? ORDER BY id DESC LIMIT 50').all(wipe.id)
    .map(x => ({
      id: x.id, userId: x.user_id, username: x.username,
      fromLocation: x.from_district ? x.from_district + ' ' + x.from_number : 'Não registado',
      fromTier: x.from_tier || null,
      toLocation: x.to_district + ' ' + x.to_number,
      toTier: x.to_tier, changedAt: x.changed_at, source: x.source
    }));
  return { wipe, participants, stats: statsFor(wipe.id), history, countries, ranks, districts, settlementCounts, locationHistory };
}

const dashboardServer = http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://' + (req.headers.host || 'localhost')).pathname;
  if (path === '/health') return json(res, 200, { ok: true, service: 'TDCC Bot' });
  if (path === '/' || path === '/dashboard') {
    try {
      const html = fs.readFileSync('/app/public/index.html', 'utf8');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      return res.end(html);
    } catch (error) {
      console.error('Dashboard HTML indisponível:', error);
      return json(res, 500, { error: 'Dashboard HTML não encontrado.' });
    }
  }
  if (path === '/api/login' && req.method === 'POST') {
    if (!DASHBOARD_PASSWORD) return json(res, 503, { error: 'Dashboard ainda sem palavra-passe configurada no Railway.' });
    const ip = req.socket.remoteAddress || 'unknown';
    const attempts = loginAttempts.get(ip) || { count: 0, until: Date.now() + 60000 };
    if (attempts.until < Date.now()) { attempts.count = 0; attempts.until = Date.now() + 60000; }
    if (attempts.count >= 8) return json(res, 429, { error: 'Demasiadas tentativas. Tenta novamente dentro de um minuto.' });
    try {
      const body = await readBody(req);
      if (!secureEqual(body.password || '', DASHBOARD_PASSWORD)) {
        attempts.count += 1;
        loginAttempts.set(ip, attempts);
        return json(res, 401, { error: 'Palavra-passe incorreta.' });
      }
      loginAttempts.delete(ip);
      const token = makeSessionToken();
      return json(res, 200, { ok: true }, { 'set-cookie': 'tdcc_session=' + token + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200' });
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
  }
  if (path === '/api/logout' && req.method === 'POST') {
    return json(res, 200, { ok: true }, { 'set-cookie': 'tdcc_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0' });
  }

  const token = parseCookies(req).tdcc_session;
  if (!isValidSessionToken(token)) {
    return json(res, 401, { error: 'Sessão terminada. Volta a iniciar sessão.' });
  }
  try {
    if (path === '/api/state' && req.method === 'GET') return json(res, 200, statePayload());

    if (path === '/api/wipes' && req.method === 'POST') {
      const body = await readBody(req);
      const previous = latestWipe();
      const id = createWipe(body.title, body.start || null, body.days || DEFAULT_DURATION_DAYS, 'dashboard');
      if (previous) await refreshPanel(previous.id);
      return json(res, 201, { ok: true, id });
    }
    const wipeAction = path.match(/^\/api\/wipes\/(\d+)\/(close|reopen)$/);
    if (wipeAction && req.method === 'POST') {
      const id = Number(wipeAction[1]);
      const wipe = getWipe(id);
      if (!wipe) return json(res, 404, { error: 'Wipe não encontrado.' });
      if (wipeAction[2] === 'close') {
        db.prepare("UPDATE wipes SET status='closed' WHERE id=?").run(id);
      } else {
        db.prepare("UPDATE wipes SET status='closed' WHERE status='open'").run();
        db.prepare("UPDATE wipes SET status='open' WHERE id=?").run(id);
      }
      await refreshPanel(id);
      return json(res, 200, { ok: true });
    }
    if (path === '/api/members' && req.method === 'POST') {
      const body = await readBody(req);
      const userId = String(body.userId || '');
      const wipe = latestWipe();
      if (!wipe) return json(res, 409, { error: 'Não existe um wipe aberto.' });
      const existing = db.prepare('SELECT * FROM votes WHERE wipe_id=? AND user_id=?').get(wipe.id, userId);
      const existingDetails = db.prepare('SELECT * FROM game_details WHERE wipe_id=? AND user_id=?').get(wipe.id, userId);
      const profile = db.prepare('SELECT * FROM profiles WHERE user_id=?').get(userId);
      if (!existing && !existingDetails) return json(res, 404, { error: 'Participante não encontrado no wipe atual.' });
      const username = existing?.username || existingDetails?.username || userId;
      const country = body.country === undefined ? (existing?.country || profile?.country || null) : (body.country || null);
      if (country && !countries.includes(country)) return json(res, 400, { error: 'País inválido.' });
      const vote = body.vote === '' ? undefined : body.vote;
      if (vote !== undefined) {
        if (!['yes', 'maybe', 'no'].includes(vote)) return json(res, 400, { error: 'Estado de inscrição inválido.' });
        setVote(wipe.id, userId, username, vote, country);
      }
      if (body.country !== undefined) {
        if (existing) updateCountry(wipe.id, userId, username, country);
        else if (country) upsertProfile(userId, username, country);
        else db.prepare('UPDATE profiles SET country=NULL,updated_at=CURRENT_TIMESTAMP WHERE user_id=?').run(userId);
      }
      const server = body.server === undefined ? existingDetails?.server : String(body.server).slice(0, 100);
      const x = body.coordX === undefined ? existingDetails?.coord_x : String(body.coordX).slice(0, 30);
      const y = body.coordY === undefined ? existingDetails?.coord_y : String(body.coordY).slice(0, 30);
      const locationValues = {};
      if (body.district && body.settlementNo !== undefined && body.settlementNo !== '') {
        locationValues.district = body.district;
        locationValues.settlementNo = Number(body.settlementNo);
      } else if (body.district || (body.settlementNo !== undefined && body.settlementNo !== '')) {
        return json(res, 400, { error: 'Seleciona um distrito e um número entre 1 e 51.' });
      } else if (body.settlement !== undefined && String(body.settlement).trim()) {
        locationValues.settlement = String(body.settlement).slice(0, 100);
      }
      updateGameDetails(wipe.id, userId, username, { server, x, y, ...locationValues }, 'dashboard');
      if (body.country !== undefined) {
        try { await setCountryDiscordRole(userId, country); }
        catch (error) { console.warn('Tag de país não sincronizada:', error.message); }
      }
      if (body.rank !== undefined) await setRankDiscordRole(userId, body.rank || null);
      try { await syncWipeMembershipToSession(await client.guilds.fetch(DISCORD_GUILD_ID), wipe.id); }
      catch (error) { console.warn('Current wipe dashboard membership sync failed:', error.message); }
      await refreshPanel(wipe.id);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Endpoint não encontrado.' });
  } catch (error) {
    console.error('Erro no dashboard:', error);
    return json(res, 400, { error: error.message || 'Erro inesperado.' });
  }
});
dashboardServer.listen(PORT, '0.0.0.0', () => console.log('Dashboard privado ativo na porta ' + PORT));

async function handleCommand(i) {
  const cmd = i.commandName;
  if (!i.guild) return i.reply({ ephemeral: true, content: 'TDCC commands are only available inside the clan server.' });
  const commandMember = await i.guild.members.fetch(i.user.id).catch(() => null);
  if (!commandMember || (!isTdccMember(commandMember) && !isCrownAdmin(commandMember))) {
    return i.reply({ ephemeral: true, content: 'Your TDCC application has not been approved yet. Please complete the form in #📝・candidatura; clan commands unlock after acceptance.' });
  }
  if (cmd === 'tdcc-help') {
    return i.reply({ ephemeral: true, content:
      '**🐢 TDCC — Ajuda**\n' +
      '• /wipe-start — cria um wipe; por defeito dura 7 dias (só Líder).\n' +
      '• /tdcc-painel — publica o painel interativo (Líder/Officer).\n' +
      '• Botões Sim/Talvez/Não — registam a disponibilidade.\n' +
      '• Menu de país — atualiza a tag independente do cargo hierárquico.\n' +
      '• /wipe-server e /wipe-settlement — atualizam os teus dados de jogo.\n' +
      '• /wipe-status e /wipe-list — mostram vagas e lista de espera.\n' +
      '• /tdcc-dashboard — apresenta o link do painel privado.\n' +
      '• /raid-session-start — define o server atual, o wipe e as datas opcionais de início/fim; atualiza #server-atual automaticamente.\n' +
      '• /server-next — define o próximo server; atualiza #proximo-server.\n' +
      '• /server-next-clear — limpa a informação do próximo server.\n' +
      '• All Confirmed players (Yes, within the 50-player capacity) in that wipe automatically receive Conflict access. Waiting list, Maybe and No are not included.\n' +
      '• /raid-session-end — closes the current session and removes its access roles.\n' +
      '• /raid-session-location — save your current base for the active game session.\n' +
      '• /raid — request reinforcements using your current-session server and base.\n' +
      '• /raid-optout and /raid-optin — mute or re-enable current-session emergency notifications.\n' +
      '• /raid-status and /raid-history — view current-session requests and raid history.\n' +
      '• /tdcc-revoke @member — crown admins revoke membership; the person must submit a new application to return.\n' +
      '**Capacidade fixa: 50 confirmados; inscrições seguintes entram na lista de espera.**'
    });
  }
  if (cmd === 'tdcc-dashboard') {
    return i.reply({ ephemeral: true, content: DASHBOARD_URL
      ? 'Dashboard privado: ' + DASHBOARD_URL
      : 'O dashboard ainda está a ser configurado. Usa o link que a staff partilhou quando estiver disponível.' });
  }
  if (cmd === 'tdcc-revoke') {
    if (!isCrownAdmin(commandMember)) return i.reply({ ephemeral: true, content: 'Only a crown admin or server Administrator can revoke TDCC membership.' });
    const target = i.options.getUser('member', true);
    try {
      const result = await revokeClanMembership(i.guild, target.id, i.user.id);
      return i.reply({ ephemeral: true, content: '🚫 TDCC membership revoked for **' + target.tag + '**. Their clan roles and category access have been removed. If they return, they must submit a new application and receive fresh approval.' });
    } catch (error) {
      return i.reply({ ephemeral: true, content: error.message });
    }
  }
  if (cmd === 'server-next') {
    if (!(await hasAnyRole(i, staffNames)) && !isCrownAdmin(commandMember)) return i.reply({ ephemeral: true, content: 'Só a coroa, administradores, Líderes ou Officers podem definir o próximo server.' });
    const server = i.options.getString('servidor', true).trim().slice(0, 100);
    if (!server) return i.reply({ ephemeral: true, content: 'Indica o número ou nome do próximo server.' });
    const now = new Date().toISOString();
    setBotSetting('next_game_server', server);
    setBotSetting('next_game_server_updated_by', i.user.id);
    setBotSetting('next_game_server_updated_at', now);
    await refreshServerInfoPanels(i.guild);
    return i.reply({ ephemeral: true, content: '⏭️ Próximo server atualizado para **' + server + '**. O painel em #proximo-server já foi atualizado.' });
  }
  if (cmd === 'server-next-clear') {
    if (!(await hasAnyRole(i, staffNames)) && !isCrownAdmin(commandMember)) return i.reply({ ephemeral: true, content: 'Só a coroa, administradores, Líderes ou Officers podem limpar o próximo server.' });
    db.prepare("DELETE FROM bot_settings WHERE key IN ('next_game_server','next_game_server_updated_by','next_game_server_updated_at','next_game_server_details')").run();
    await refreshServerInfoPanels(i.guild);
    return i.reply({ ephemeral: true, content: 'O próximo server foi limpo e o painel em #proximo-server foi atualizado.' });
  }

  if (cmd === 'raid-session-start') {
    if (!(await hasAnyRole(i, staffNames)) && !isCrownAdmin(commandMember)) return i.reply({ ephemeral: true, content: 'Only crown admins, server Administrators, Leaders or Officers can start a game session.' });
    await expireDueRaidSession(i.guild);
    const existing = getActiveRaidSession();
    if (existing) return i.reply({ ephemeral: true, content: 'A game session is already active on server ' + existing.server + '. End it with /raid-session-end before starting another.' });
    const server = i.options.getString('server').trim();
    const wipeInput = i.options.getString('wipe').trim();
    const startInput = i.options.getString('inicio');
    const endInput = i.options.getString('fim');
    const parseIsoDate = (value, label) => {
      if (!value) return null;
      if (!/(Z|[+-]\d{2}:\d{2})$/i.test(value)) throw new Error(label + ' must include a timezone, e.g. 2026-12-27T23:59:00Z.');
      const parsed = new Date(value);
      if (!Number.isFinite(parsed.getTime())) throw new Error(label + ' is not a valid date/time.');
      return parsed;
    };
    let startedAt;
    let plannedEndAt;
    try {
      startedAt = parseIsoDate(startInput, 'Start date') || new Date();
      plannedEndAt = parseIsoDate(endInput, 'Planned end date');
      if (plannedEndAt && plannedEndAt <= startedAt) throw new Error('The planned end must be after the start date.');
    } catch (error) {
      return i.reply({ ephemeral: true, content: error.message });
    }
    const selectedWipe = /^\d+$/.test(wipeInput)
      ? getWipe(Number(wipeInput))
      : db.prepare('SELECT * FROM wipes WHERE title=? ORDER BY id DESC LIMIT 1').get(wipeInput);
    if (!selectedWipe) {
      const available = db.prepare('SELECT id,title,status FROM wipes ORDER BY id DESC LIMIT 10').all();
      const list = available.length ? available.map(w => '#' + w.id + ' — ' + w.title + ' (' + w.status + ')').join('\n') : 'No wipes found.';
      return i.reply({ ephemeral: true, content: 'Wipe not found. Enter its exact title or ID. Available wipes:\n' + list });
    }
    const result = db.prepare("INSERT INTO raid_sessions(server,wipe_id,started_by,started_at,planned_end_at,status) VALUES(?,?,?,?,?,'active')")
      .run(server, selectedWipe.id, i.user.id, startedAt.toISOString(), plannedEndAt ? plannedEndAt.toISOString() : null);
    const scheduledNextServer = getBotSetting('next_game_server');
    if (scheduledNextServer && scheduledNextServer.toLowerCase() === server.toLowerCase()) {
      db.prepare("DELETE FROM bot_settings WHERE key IN ('next_game_server','next_game_server_updated_by','next_game_server_updated_at')").run();
    }
    const sessionId = Number(result.lastInsertRowid);
    const imported = syncRaidSessionMembersFromWipe(sessionId, selectedWipe.id);
    await syncRaidResponseMembers(i.guild);
    await ensureTdccRooms(i.guild);
    await ensureRaidPanel(i.guild);
    await refreshServerInfoPanels(i.guild);
    return i.reply({ content: '🎮 **Current game session started.** Server: **' + server + '**\nSelected wipe: **' + selectedWipe.title + '**\n**Início:** ' + formatRaidDate(startedAt.toISOString()) +
      (plannedEndAt ? '\n**Fim previsto:** ' + formatRaidDate(plannedEndAt.toISOString()) : '') +
      '\n**' + imported + ' confirmed participants** automatically received Conflict access and Raid Response notifications (unless opted out). #server-atual was updated automatically; the next server remains separate.' });
  }

  if (cmd === 'raid-session-end') {
    if (!(await hasAnyRole(i, staffNames)) && !isCrownAdmin(commandMember)) return i.reply({ ephemeral: true, content: 'Only crown admins, server Administrators, Leaders or Officers can end the current game session.' });
    const session = getActiveRaidSession();
    if (!session) return i.reply({ ephemeral: true, content: 'There is no active game session.' });
    const now = new Date().toISOString();
    const openRaids = db.prepare("SELECT id FROM raids WHERE session_id=? AND status='open'").all(session.id);
    db.prepare("UPDATE raid_sessions SET status='ended',ended_at=? WHERE id=? AND status='active'").run(now, session.id);
    db.prepare("UPDATE raids SET status='resolved',resolved_at=?,resolved_by=? WHERE session_id=? AND status='open'").run(now, i.user.id, session.id);
    for (const raid of openRaids) await refreshRaidMessage(raid.id);
    await syncRaidResponseMembers(i.guild);
    await ensureTdccRooms(i.guild);
    await ensureRaidPanel(i.guild);
    await refreshServerInfoPanels(i.guild);
    return i.reply({ content: '🏁 **Game session ended.** Server **' + session.server + '** is now closed. Wipe Participant and Raid Response roles have been removed from its participants, and any open alerts were closed. #server-atual now shows that no session is active.' });
  }

  if (cmd === 'raid-session-location') {
    if (!i.guild) return i.reply({ ephemeral: true, content: 'This command only works in the TDCC server.' });
    const session = getActiveRaidSession();
    if (!session) return i.reply({ ephemeral: true, content: 'There is no active game session. Ask a Leader or Officer to start one.' });
    const current = getRaidSessionMember(session.id, i.user.id);
    if (!current) return i.reply({ ephemeral: true, content: 'Only Confirmed participants in the wipe selected for the current game session can set a current-session base.' });
    const district = i.options.getString('district');
    const settlementNo = i.options.getInteger('settlement');
    const definition = districts.find(x => x.name === district);
    if (!definition || !Number.isInteger(settlementNo) || settlementNo < 1 || settlementNo > 51) return i.reply({ ephemeral: true, content: 'Choose a valid district and a settlement number from 1 to 51.' });
    db.prepare('UPDATE raid_session_members SET district=?,settlement_no=?,tier=?,coord_x=?,coord_y=? WHERE session_id=? AND user_id=?')
      .run(district, settlementNo, definition.tier, i.options.getNumber('x') === null ? null : String(i.options.getNumber('x')), i.options.getNumber('y') === null ? null : String(i.options.getNumber('y')), session.id, i.user.id);
    await ensureRaidPanel(i.guild);
    return i.reply({ ephemeral: true, content: '📍 Current-session base saved: **' + district + ' ' + settlementNo + ' · Tier ' + definition.tier + '** on server **' + session.server + '**. This does not change your next wipe registration.' });
  }

  if (cmd === 'raid-optin' || cmd === 'raid-optout') {
    if (!i.guild) return i.reply({ ephemeral: true, content: 'This command only works in the TDCC server.' });
    await i.deferReply({ ephemeral: true });
    const member = await i.guild.members.fetch(i.user.id);
    const role = i.guild.roles.cache.find(x => x.name === 'Raid Response');
    if (!role) return i.editReply({ content: 'The Raid Response role is missing. Please contact an Officer.' });
    const session = getActiveRaidSession();
    if (cmd === 'raid-optin') {
      if (!session || !isRaidSessionParticipant(session.id, i.user.id)) return i.editReply({ content: 'You must be a Confirmed participant in the wipe selected for the current game session to enable notifications.' });
      db.prepare("INSERT INTO raid_preferences(user_id,opted_out) VALUES(?,0) ON CONFLICT(user_id) DO UPDATE SET opted_out=0,updated_at=CURRENT_TIMESTAMP").run(i.user.id);
      if (!member.roles.cache.has(role.id)) await member.roles.add(role, 'Member re-enabled current-session raid alert notifications');
      return i.editReply({ content: '✅ You are subscribed to raid alerts for the current game session on server **' + session.server + '**.' });
    }
    db.prepare("INSERT INTO raid_preferences(user_id,opted_out) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET opted_out=1,updated_at=CURRENT_TIMESTAMP").run(i.user.id);
    if (member.roles.cache.has(role.id)) await member.roles.remove(role, 'Member opted out of current-session raid alert notifications');
    return i.editReply({ content: '🔕 You will no longer receive Raid Response mentions. Your current-session registration is unchanged, and you can still respond to requests.' });
  }

  if (cmd === 'raid') {
    if (!i.guild) return i.reply({ ephemeral: true, content: 'This command only works in the TDCC server.' });
    const session = getActiveRaidSession();
    if (!session) return i.reply({ ephemeral: true, content: 'There is no active game session right now. A Leader or Officer must start one first.' });
    const details = getRaidSessionMember(session.id, i.user.id);
    const urgency = i.options.getString('urgency') || 'urgent';
    const note = i.options.getString('details') || '';
    await i.deferReply({ ephemeral: true });
    try {
      const result = await createRaidAlert(i, session, details, urgency, note);
      return i.editReply({ content: '🚨 **Your reinforcements request has been posted!**\nServer: **' + session.server + '**\nBase: **' + details.district + ' ' + details.settlement_no + ' · Tier ' + details.tier + '**\n' +
        (result.voiceChannel ? 'Voice call detected: <#' + result.voiceChannel.id + '>\n' : 'You were not in a voice channel when you requested help.\n') +
        'Follow the responses here: ' + result.messageUrl });
    } catch (error) { return i.editReply({ content: error.message }); }
  }

  if (cmd === 'raid-status') {
    if (!i.guild) return i.reply({ ephemeral: true, content: 'This command only works in the TDCC server.' });
    const session = getActiveRaidSession();
    if (!session) return i.reply({ ephemeral: true, content: 'There is no active game session.' });
    if (!isRaidSessionParticipant(session.id, i.user.id)) return i.reply({ ephemeral: true, content: 'Join the current game session to view its raid requests.' });
    const openRaids = db.prepare("SELECT * FROM raids WHERE session_id=? AND status='open' ORDER BY created_at DESC LIMIT 15").all(session.id);
    if (!openRaids.length) return i.reply({ ephemeral: true, content: '✅ There are no open reinforcements requests for the current session on server **' + session.server + '**.' });
    const lines = openRaids.map(raid => {
      const link = raid.channel_id && raid.message_id ? 'https://discord.com/channels/' + i.guildId + '/' + raid.channel_id + '/' + raid.message_id : '';
      const location = raid.district + ' ' + raid.settlement_no + ' · T' + raid.tier;
      return '• **' + raid.requester_username + '** — ' + location + ' — ' + (raid.urgency === 'urgent' ? '🚨 Urgent' : 'Normal') + (link ? ' · [Open alert](' + link + ')' : '');
    });
    return i.reply({ ephemeral: true, content: '**🚨 Open raid requests — current session / server ' + session.server + '**\n' + lines.join('\n') });
  }

  if (cmd === 'raid-history') {
    if (!(await hasAnyRole(i, staffNames))) return i.reply({ ephemeral: true, content: 'Only Leaders and Officers can view raid history.' });
    const history = db.prepare(`SELECT r.*,s.server AS session_server,
      (SELECT COUNT(*) FROM raid_responses rr WHERE rr.raid_id=r.id AND rr.response='helping') AS helpers
      FROM raids r LEFT JOIN raid_sessions s ON s.id=r.session_id ORDER BY r.id DESC LIMIT 12`).all();
    if (!history.length) return i.reply({ ephemeral: true, content: 'There are no raid requests recorded yet.' });
    const lines = history.map(r => {
      const link = r.channel_id && r.message_id ? 'https://discord.com/channels/' + i.guildId + '/' + r.channel_id + '/' + r.message_id : '';
      return '• #' + r.id + ' **' + r.requester_username + '** — server ' + (r.session_server || r.server || 'legacy') + ' — ' + r.district + ' ' + r.settlement_no +
        ' (T' + r.tier + ') — ' + (r.status === 'open' ? '🟠 Open' : '✅ Resolved') + ' — ' + r.helpers + ' responders' + (link ? ' · [View](' + link + ')' : '');
    });
    return i.reply({ ephemeral: true, content: '**Raid history — last 12 requests**\n' + lines.join('\n') });
  }

  if (cmd === 'wipe-start') {
    if (!(await hasAnyRole(i, leaderNames))) return i.reply({ ephemeral: true, content: 'Só o cargo 👑 Líder pode criar wipes.' });
    try {
      const duration = i.options.getInteger('duracao') || DEFAULT_DURATION_DAYS;
      const previous = latestWipe();
      const id = createWipe(i.options.getString('titulo'), i.options.getString('inicio'), duration, i.user.id);
      if (previous) await refreshPanel(previous.id);
      return i.reply({ content: '✅ Wipe criado (ID ' + id + '). Duração: ' + duration + ' dias. Usa /tdcc-painel para publicar as inscrições.' });
    } catch (error) {
      return i.reply({ ephemeral: true, content: error.message });
    }
  }
  if (cmd === 'wipe-close' || cmd === 'wipe-reopen') {
    if (!(await hasAnyRole(i, staffNames))) return i.reply({ ephemeral: true, content: 'Só Líder/Officer podem gerir o estado das inscrições.' });
    const wipe = cmd === 'wipe-close' ? latestWipe() : latestAnyWipe();
    if (!wipe) return i.reply({ ephemeral: true, content: 'Não existe nenhum wipe.' });
    if (cmd === 'wipe-close') {
      if (wipe.status !== 'open') return i.reply({ ephemeral: true, content: 'As inscrições já estão fechadas.' });
      db.prepare("UPDATE wipes SET status='closed' WHERE id=?").run(wipe.id);
    } else {
      db.prepare("UPDATE wipes SET status='closed' WHERE status='open'").run();
      db.prepare("UPDATE wipes SET status='open' WHERE id=?").run(wipe.id);
    }
    await refreshPanel(wipe.id);
    return i.reply({ ephemeral: true, content: cmd === 'wipe-close' ? '🔒 Inscrições fechadas.' : '🟢 Inscrições reabertas para ' + wipe.title + '.' });
  }

  const wipe = latestWipe();
  if (!wipe) return i.reply({ ephemeral: true, content: 'Não existe um wipe aberto neste momento.' });

  if (cmd === 'wipe-vote') {
    const vote = i.options.getString('voto'), country = i.options.getString('pais');
    setVote(wipe.id, i.user.id, i.user.username, vote, country);
    try { await syncWipeMembershipToSession(i.guild, wipe.id); }
    catch (error) { console.warn('Current wipe membership sync after vote failed:', error.message); }
    if (country) {
      try { await setCountryDiscordRole(i.user.id, country); }
      catch (error) { console.warn('Tag de país não atualizada:', error.message); }
    }
    await refreshPanel(wipe.id);
    const person = roster(wipe.id).find(x => x.user_id === i.user.id);
    const response = person && person.state === 'waiting'
      ? '⏳ Voto registado. Estás na lista de espera na posição #' + person.waitPosition + '.'
      : vote === 'yes' ? '✅ Inscrição confirmada. Tens uma das 50 vagas.'
      : vote === 'maybe' ? 'Disponibilidade registada como Talvez.' : 'Disponibilidade registada como Não.';
    return i.reply({ ephemeral: true, content: response });
  }
  if (cmd === 'wipe-server') {
    updateGameDetails(wipe.id, i.user.id, i.user.username, { server: i.options.getString('servidor') });
    await refreshPanel(wipe.id);
    return i.reply({ ephemeral: true, content: 'Servidor atualizado.' });
  }
  if (cmd === 'wipe-settlement') {
    const x = i.options.getNumber('x'), y = i.options.getNumber('y');
    const district = i.options.getString('distrito');
    const number = i.options.getInteger('numero');
    updateGameDetails(wipe.id, i.user.id, i.user.username, {
      district, settlementNo: number,
      x: x === null ? null : String(x), y: y === null ? null : String(y)
    });
    try { await syncWipeMembershipToSession(i.guild, wipe.id); }
    catch (error) { console.warn('Current wipe location sync failed:', error.message); }
    await refreshPanel(wipe.id);
    const tier = districts.find(d => d.name === district)?.tier;
    return i.reply({ ephemeral: true, content: '📍 Localização atualizada para **' + district + ' ' + number + '** · Tier ' + tier + '. O histórico de progressão foi guardado.' });
  }
  if (cmd === 'wipe-status') return i.reply({ embeds: [statusEmbed(wipe)] });
  if (cmd === 'wipe-list') {
    return i.reply({ embeds: [statusEmbed(wipe)], ephemeral: false });
  }
  if (cmd === 'tdcc-painel') {
    if (!(await hasAnyRole(i, staffNames))) return i.reply({ ephemeral: true, content: 'Apenas Líder/Officer podem publicar o painel.' });
    const previous = db.prepare('SELECT * FROM panel_messages WHERE wipe_id=?').get(wipe.id);
    let message = null;
    if (previous && previous.channel_id === i.channelId) {
      try {
        const channel = await client.channels.fetch(previous.channel_id);
        message = await channel.messages.fetch(previous.message_id);
        await message.edit({ embeds: [statusEmbed(wipe)], components: panelComponents(wipe) });
      } catch { message = null; }
    }
    if (!message) message = await i.channel.send({ embeds: [statusEmbed(wipe)], components: panelComponents(wipe) });
    db.prepare('INSERT INTO panel_messages(wipe_id,channel_id,message_id) VALUES(?,?,?) ON CONFLICT(wipe_id) DO UPDATE SET channel_id=excluded.channel_id,message_id=excluded.message_id')
      .run(wipe.id, i.channelId, message.id);
    return i.reply({ ephemeral: true, content: 'Painel de inscrições publicado/atualizado e ligado ao wipe ' + wipe.title + '.' });
  }
}

// RobVault server announcements are read from the #servers catalogue. Original posts are never edited.
async function processRobVaultAnnouncement(message) {
  try {
    if (!message.guild || !message.author || message.author.id === client.user?.id) return;
    const channelKey = normalizeChannelName(message.channel?.name || '').replace(/[^a-z0-9]/g, '');
    if (!['servers', 'server'].includes(channelKey)) return;
    const embeds = message.embeds || [];
    const sourceEmbed = embeds.find(e => /new server online/i.test([e.title, e.description, e.author?.name].filter(Boolean).join(' ')));
    if (!sourceEmbed) return;
    const rawTextContent = [sourceEmbed.title, sourceEmbed.description, ...(sourceEmbed.fields || []).map(f => f.name + ' ' + f.value)].filter(Boolean).join('\n');
    // RobVault formats labels in bold (e.g. **Server:**); remove markdown before parsing.
    const textContent = rawTextContent.replace(/\*\*/g, '').replace(/`/g, '');
    const serverMatch = textContent.match(/Server:\s*([^\n]+)/i);
    const titleMatch = textContent.match(/New server online:\s*([^\n]+)/i);
    const untilMatch = textContent.match(/Online until:\s*([^\n]+)/i);
    const openedMatch = textContent.match(/Opened:\s*([^\n]+)/i);
    if (!serverMatch || !titleMatch) return;
    const serverName = serverMatch[1].trim().replace(/^\*+|\*+$/g, '').trim();
    if (!serverName || serverName === '**') return;
    const [region, ...typeParts] = titleMatch[1].split(/[·•]/).map(x => x.trim());
    const details = {
      server: serverName,
      region: region || '',
      type: typeParts.join(' · '),
      onlineUntil: untilMatch?.[1]?.trim() || '',
      opened: openedMatch?.[1]?.trim() || '',
      sourceMessageId: message.id,
      sourceChannelId: message.channelId,
      sourceBotId: message.author.id
    };
    const seenKey = 'robvault_seen_' + message.id;
    const seenStatus = getBotSetting(seenKey);
    const previousDetailsRaw = getBotSetting('robvault_server_' + message.id);
    let previousDetails = null;
    try { previousDetails = previousDetailsRaw ? JSON.parse(previousDetailsRaw) : null; } catch {}
    const previousParseWasBroken = !previousDetails?.server || previousDetails.server === '**';
    if ((seenStatus === '1' && !previousParseWasBroken) || seenStatus === 'processing') return;

    // Claim this RobVault post synchronously before any network await. This prevents
    // MessageCreate and startup catch-up from publishing duplicate buttons concurrently.
    setBotSetting(seenKey, 'processing');
    setBotSetting('robvault_server_' + message.id, JSON.stringify(details));
    try {
      // Recover safely if a previous attempt sent the reply but failed before marking it.
      const recentReplies = await message.channel.messages.fetch({ limit: 10 });
      const alreadyReplied = recentReplies.some(candidate =>
        candidate.author?.id === client.user?.id &&
        candidate.components?.some(actionRow =>
          actionRow.components?.some(component => component.customId === 'tdcc_robvault_select_' + message.id)
        )
      );
      if (!alreadyReplied) {
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('tdcc_robvault_select_' + message.id)
            .setLabel('Selecionar este wipe').setEmoji('⏭️').setStyle(ButtonStyle.Primary)
        );
        await message.channel.send({
          content: '🤖 **TDCC · Gestão de servidores**\nAdministração: seleciona este servidor para o próximo wipe.',
          components: [row],
          allowedMentions: { parse: [] }
        });
      }
      setBotSetting(seenKey, '1');
    } catch (sendError) {
      setBotSetting(seenKey, 'error');
      throw sendError;
    }
    console.log('RobVault server announcement detected: ' + serverName);
  } catch (error) {
    console.error('RobVault announcement handler failed:', error);
  }
}
client.on(Events.MessageCreate, processRobVaultAnnouncement);

client.on(Events.InteractionCreate, async i => {
  try {
    if (i.isChatInputCommand()) return await handleCommand(i);

    if (i.isButton() && i.customId.startsWith('tdcc_robvault_select_')) {
      if (!i.guild) return i.reply({ ephemeral: true, content: 'Esta ação só está disponível no servidor TDCC.' });
      const member = await i.guild.members.fetch({ user: i.user.id, force: true });
      if (!(await hasAnyRole({ guild: i.guild, user: i.user }, staffNames)) && !isCrownAdmin(member)) {
        return i.reply({ ephemeral: true, content: 'Só a coroa, administradores, Líderes ou Officers podem selecionar o próximo servidor.' });
      }
      await i.deferReply({ ephemeral: true });
      const sourceId = i.customId.slice('tdcc_robvault_select_'.length);
      let details = null;
      try { details = JSON.parse(getBotSetting('robvault_server_' + sourceId) || 'null'); } catch {}
      if (!details) return i.editReply('Não encontrei os dados desta publicação do RobVault. Pede a um admin para verificar.');
      const previous = {
        server: getBotSetting('next_game_server'),
        details: getBotSetting('next_game_server_details'),
        updatedBy: getBotSetting('next_game_server_updated_by'),
        updatedAt: getBotSetting('next_game_server_updated_at')
      };
      const now = new Date().toISOString();
      setBotSetting('robvault_last_selection_undo', JSON.stringify(previous));
      setBotSetting('robvault_last_selection_undo_by', i.user.id);
      setBotSetting('robvault_last_selection_undo_message', i.message.id);
      setBotSetting('next_game_server', details.server);
      setBotSetting('next_game_server_details', JSON.stringify(details));
      setBotSetting('next_game_server_updated_by', i.user.id);
      setBotSetting('next_game_server_updated_at', now);
      const selectionRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('tdcc_robvault_select_' + sourceId)
          .setLabel('Selecionar este wipe').setEmoji('⏭️').setStyle(ButtonStyle.Primary).setDisabled(true),
        new ButtonBuilder().setCustomId('tdcc_robvault_revert')
          .setLabel('Reverter última seleção').setEmoji('↩️').setStyle(ButtonStyle.Secondary)
      );
      await i.message.edit({ components: [selectionRow] }).catch(error =>
        console.error('Could not add RobVault revert button:', error)
      );
      await refreshServerInfoPanels(i.guild);
      return i.editReply('⏭️ Próximo servidor atualizado para **' + details.server + '** (' + details.region + ' · ' + details.type + ').' +
        (previous.server && previous.server !== details.server ? '\\nServidor anterior guardado: **' + previous.server + '**.' : '\\nPodes reverter esta seleção se foi um engano.') +
        '\\nO servidor atual não foi alterado.');
    }

    if (i.isButton() && i.customId === 'tdcc_robvault_revert') {
      if (!i.guild) return i.reply({ ephemeral: true, content: 'Esta ação só está disponível no servidor TDCC.' });
      const member = await i.guild.members.fetch({ user: i.user.id, force: true });
      if (!(await hasAnyRole({ guild: i.guild, user: i.user }, staffNames)) && !isCrownAdmin(member)) {
        return i.reply({ ephemeral: true, content: 'Só a coroa, administradores, Líderes ou Officers podem reverter a seleção.' });
      }
      const expectedMessageId = getBotSetting('robvault_last_selection_undo_message');
      if (!expectedMessageId || expectedMessageId !== i.message.id) {
        return i.reply({ ephemeral: true, content: 'Este botão já não corresponde à última seleção. Usa o botão de reversão da publicação mais recente.' });
      }
      let previous = null;
      try { previous = JSON.parse(getBotSetting('robvault_last_selection_undo') || 'null'); } catch {}
      if (!previous) return i.reply({ ephemeral: true, content: 'Não existe uma seleção anterior disponível para reverter.' });
      if (previous.server) setBotSetting('next_game_server', previous.server);
      else db.prepare("DELETE FROM bot_settings WHERE key='next_game_server'").run();
      if (previous.details) setBotSetting('next_game_server_details', previous.details);
      else db.prepare("DELETE FROM bot_settings WHERE key='next_game_server_details'").run();
      if (previous.updatedBy) setBotSetting('next_game_server_updated_by', previous.updatedBy);
      else db.prepare("DELETE FROM bot_settings WHERE key='next_game_server_updated_by'").run();
      if (previous.updatedAt) setBotSetting('next_game_server_updated_at', previous.updatedAt);
      else db.prepare("DELETE FROM bot_settings WHERE key='next_game_server_updated_at'").run();
      db.prepare("DELETE FROM bot_settings WHERE key IN ('robvault_last_selection_undo','robvault_last_selection_undo_by','robvault_last_selection_undo_message')").run();
      await refreshServerInfoPanels(i.guild);
      const sourceId = i.message.components?.[0]?.components?.find(component =>
        component.customId?.startsWith('tdcc_robvault_select_')
      )?.customId?.slice('tdcc_robvault_select_'.length);
      // Reverting a selection must make the original RobVault option selectable again.
      if (sourceId) {
        const reselectRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('tdcc_robvault_select_' + sourceId)
            .setLabel('Selecionar este wipe').setEmoji('⏭️').setStyle(ButtonStyle.Primary)
        );
        await i.message.edit({ components: [reselectRow] }).catch(error =>
          console.error('Could not restore RobVault selection button after revert:', error)
        );
      } else {
        await i.message.edit({ components: [] }).catch(() => {});
      }
      return i.reply({ ephemeral: true, content: previous.server
        ? '↩️ Seleção revertida. O próximo servidor voltou a ser **' + previous.server + '**. O servidor atual não foi alterado.'
        : '↩️ Seleção revertida. Não havia próximo servidor antes desta escolha, por isso o painel foi limpo. O servidor atual não foi alterado.'
      });
    }

    if (i.isButton() && i.customId === 'tdcc_apply_open') {
      if (!i.guild) return i.reply({ ephemeral: true, content: 'This form is only available in the TDCC server.' });
      const member = await i.guild.members.fetch({ user: i.user.id, force: true });
      const existing = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(i.user.id);
      if (!canApplyToClan(member, existing)) {
        return i.reply({ ephemeral: true, content: 'Your Discord account is already approved as a TDCC member. You do not need to submit another application.' });
      }
      if (existing?.status === 'pending') {
        return i.reply({ ephemeral: true, content: 'Your application is already waiting for review. A Leader/admin will contact you after a decision.' });
      }
      const pendingRole = i.guild.roles.cache.find(role => role.name === 'TDCC Pending');
      if (!pendingRole) return i.reply({ ephemeral: true, content: 'The application access role is missing. Please contact a crown admin.' });
      if (!member.roles.cache.has(pendingRole.id) && !isCrownAdmin(member)) {
        await member.roles.add(pendingRole, 'Restrict applicant to TDCC application area until approval');
      }
      const modal = new ModalBuilder().setCustomId('tdcc_clan_application').setTitle('TDCC clan application');
      const robRunId = new TextInputBuilder().setCustomId('rob_run_id').setStyle(TextInputStyle.Short).setRequired(true).setMinLength(3).setMaxLength(40).setPlaceholder('Your RoB Run player ID (not your Discord ID)');
      const countryMenu = new StringSelectMenuBuilder().setCustomId('country').setPlaceholder('Choose your country flag').setRequired(true)
        .addOptions(applicationCountries.map(item => ({ label: item.label, value: item.value, emoji: { name: item.emoji } })));
      const otherCountry = new TextInputBuilder().setCustomId('other_country').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(80).setPlaceholder('Only if you selected Other');
      const aboutYou = new TextInputBuilder().setCustomId('about_you').setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(20).setMaxLength(900).setPlaceholder('Tell us about your experience and why you want to join TDCC.');
      modal.addLabelComponents(
        new LabelBuilder().setLabel('RoB Run player ID').setDescription('Enter your in-game player ID, not your Discord ID or display name.').setTextInputComponent(robRunId),
        new LabelBuilder().setLabel('Country').setDescription('Select your country flag. Choose Other if it is not listed.').setStringSelectMenuComponent(countryMenu),
        new LabelBuilder().setLabel('Other country').setDescription('Fill this only when you selected Other; a crown admin will review the new country tag.').setTextInputComponent(otherCountry),
        new LabelBuilder().setLabel('About you').setDescription('Briefly explain your experience and motivation.').setTextInputComponent(aboutYou)
      );
      return i.showModal(modal);
    }

    if (i.isModalSubmit() && i.customId === 'tdcc_clan_application') {
      if (!i.guild) return i.reply({ ephemeral: true, content: 'This form is only available in the TDCC server.' });
      await i.deferReply({ ephemeral: true });
      const member = await i.guild.members.fetch({ user: i.user.id, force: true });
      const existing = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(i.user.id);
      if (!canApplyToClan(member, existing)) {
        return i.editReply({ content: 'Your Discord account is already approved as a TDCC member. You do not need to submit another application.' });
      }
      if (existing?.status === 'pending') return i.editReply({ content: 'Your application is already waiting for review.' });
      const pendingRole = i.guild.roles.cache.find(role => role.name === 'TDCC Pending');
      if (!pendingRole) return i.editReply({ content: 'The application access role is missing. Please contact a crown admin.' });
      if (!member.roles.cache.has(pendingRole.id) && !isCrownAdmin(member)) {
        await member.roles.add(pendingRole, 'Restrict applicant to TDCC application area until approval');
      }
      const value = id => i.fields.getTextInputValue(id).trim();
      const robRunId = value('rob_run_id').replace(/[\r\n]+/g, '').trim();
      const selectedCountry = i.fields.getStringSelectValues('country')[0];
      const otherCountryName = value('other_country').replace(/[\\r\\n]+/g, ' ').trim().slice(0, 80);
      const aboutYou = value('about_you');
      if (robRunId.length < 3) return i.editReply({ content: 'Please enter a valid RoB Run player ID.' });
      if (!applicationCountries.some(item => item.value === selectedCountry)) return i.editReply({ content: 'Please select a valid country.' });
      if (selectedCountry === 'Other' && otherCountryName.length < 2) return i.editReply({ content: 'You selected Other. Please enter your country name in the Other country field.' });
      const country = selectedCountry === 'Other' ? otherCountryName : selectedCountry;
      const { arrivals } = getClanApplicationChannels(i.guild);
      if (!arrivals) return i.editReply({ content: 'The arrivals channel is unavailable. Please contact a Leader.' });
      if (existing?.application_message_id) {
        const oldMessage = await arrivals.messages.fetch(existing.application_message_id).catch(() => null);
        if (oldMessage) await oldMessage.edit({ components: [] }).catch(() => {});
      }
      const submittedAt = new Date().toISOString();
      db.prepare(`INSERT INTO clan_applications(user_id,discord_username,game_username,rob_run_id,experience,motivation,availability,country,language,status,submitted_at)
        VALUES(?,?,NULL,?,?,NULL,NULL,?,NULL,'pending',?)
        ON CONFLICT(user_id) DO UPDATE SET discord_username=excluded.discord_username,game_username=NULL,rob_run_id=excluded.rob_run_id,
        experience=excluded.experience,motivation=NULL,availability=NULL,country=excluded.country,language=NULL,
        status='pending',submitted_at=excluded.submitted_at,reviewed_at=NULL,reviewed_by=NULL,application_message_id=NULL`)
        .run(i.user.id, i.user.tag, robRunId, aboutYou, country, submittedAt);
      const application = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(i.user.id);
      const reviewButtons = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('tdcc_application_approve_' + i.user.id).setLabel('Accept applicant').setEmoji('✅').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('tdcc_application_reject_' + i.user.id).setLabel('Decline').setEmoji('❌').setStyle(ButtonStyle.Danger)
      );
      const reviewMessage = await arrivals.send({ embeds: [clanApplicationReviewEmbed(application)], components: [reviewButtons] });
      db.prepare('UPDATE clan_applications SET application_message_id=? WHERE user_id=?').run(reviewMessage.id, i.user.id);
      if (selectedCountry === 'Other') {
        let request = db.prepare("SELECT * FROM country_role_requests WHERE user_id=? AND country_name=? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1").get(i.user.id, country);
        if (!request) {
          const inserted = db.prepare("INSERT INTO country_role_requests(user_id,country_name,status) VALUES(?,?,'pending')").run(i.user.id, country);
          request = db.prepare('SELECT * FROM country_role_requests WHERE id=?').get(Number(inserted.lastInsertRowid));
          const countryButtons = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('tdcc_country_approve_' + request.id).setLabel('Create country role').setEmoji('✅').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('tdcc_country_reject_' + request.id).setLabel('Decline request').setEmoji('❌').setStyle(ButtonStyle.Danger)
          );
          const countryMessage = await arrivals.send({ embeds: [countryRoleRequestEmbed(request)], components: [countryButtons] });
          db.prepare('UPDATE country_role_requests SET message_id=? WHERE id=?').run(countryMessage.id, request.id);
        }
      }
      return i.editReply({ content: '✅ Your TDCC application has been submitted. A crown admin will review it in #chegadas.' + (selectedCountry === 'Other' ? ' Your request for a new country role is also waiting for admin approval.' : '') });
    }

    if (i.isButton() && /^tdcc_application_(approve|reject)_\d+$/.test(i.customId)) {
      if (!i.guild) return i.reply({ ephemeral: true, content: 'This action is only available in the TDCC server.' });
      const reviewer = await i.guild.members.fetch(i.user.id);
      if (!isCrownAdmin(reviewer)) return i.reply({ ephemeral: true, content: 'Only a crown admin or server Administrator can review applications.' });
      const { arrivals } = getClanApplicationChannels(i.guild);
      if (!arrivals || i.channelId !== arrivals.id) return i.reply({ ephemeral: true, content: 'Applications can only be reviewed in the private arrivals channel.' });
      await i.deferReply({ ephemeral: true });
      const match = i.customId.match(/^tdcc_application_(approve|reject)_(\d+)$/);
      const action = match[1];
      const applicantId = match[2];
      const application = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(applicantId);
      if (!application || application.status !== 'pending') return i.editReply({ content: 'This application is no longer waiting for a decision.' });
      const applicant = await i.guild.members.fetch(applicantId).catch(() => null);
      if (action === 'approve') {
        if (!applicant) return i.editReply({ content: 'The applicant is no longer in the Discord server.' });
        const recruitRole = await findRoleByNames(i.guild, rankAliases['🐣 Recruta'] || ['🐣 Recruta', 'Recruta']);
        const tdccRole = await findRoleByNames(i.guild, [clanMemberRoleName, '🐢 TDCC']);
        if (!recruitRole || !tdccRole) return i.editReply({ content: 'The TDCC or Recruit role could not be found. Ask an Officer to check role setup.' });
        await applicant.roles.add([tdccRole, recruitRole], 'TDCC clan application approved by ' + reviewer.user.tag);
        const pending = i.guild.roles.cache.find(role => role.name === 'TDCC Pending');
        if (pending && applicant.roles.cache.has(pending.id)) await applicant.roles.remove(pending, 'TDCC clan application approved');
        const predefinedCountry = applicationCountries.some(item => item.value === application.country && item.value !== 'Other');
        let countryRole = null;
        if (predefinedCountry) countryRole = await ensureApplicationCountryRole(i.guild, application.country);
        else {
          const approvedRequest = db.prepare("SELECT * FROM country_role_requests WHERE user_id=? AND country_name=? AND status='approved' ORDER BY id DESC LIMIT 1").get(applicantId, application.country);
          if (approvedRequest?.role_id) countryRole = i.guild.roles.cache.get(approvedRequest.role_id) || null;
        }
        if (countryRole) await applicant.roles.add(countryRole, 'Country tag selected in approved TDCC application');
        db.prepare(`INSERT INTO profiles(user_id,username,country,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP)
          ON CONFLICT(user_id) DO UPDATE SET username=excluded.username,country=excluded.country,updated_at=CURRENT_TIMESTAMP`)
          .run(applicantId, application.rob_run_id || application.game_username, application.country);
        db.prepare("UPDATE clan_applications SET status='approved',reviewed_at=?,reviewed_by=? WHERE user_id=?")
          .run(new Date().toISOString(), i.user.id, applicantId);
        const updated = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(applicantId);
        const reviewMessage = await arrivals.messages.fetch(application.application_message_id).catch(() => null);
        if (reviewMessage) await reviewMessage.edit({ embeds: [clanApplicationReviewEmbed(updated, 'approved', reviewer.user.tag)], components: [] });
        const arrival = application.arrival_message_id ? await arrivals.messages.fetch(application.arrival_message_id).catch(() => null) : null;
        if (arrival) await arrival.edit({ embeds: [new EmbedBuilder().setColor(0x2ECC71).setTitle('✅ New member approved').setDescription('**Member:** <@' + applicantId + '>\\n**Approved by:** ' + reviewer.user.tag + '\\n**RoB Run ID:** ' + (application.rob_run_id || application.game_username || 'Not provided') + '\\n**Country:** ' + countryLabel(application.country))] });
        await applicant.send({ embeds: [new EmbedBuilder().setColor(0x2ECC71).setTitle('Welcome to Turma do Casco! 🐢').setDescription('Your application has been accepted. You have received the **TDCC** and **🐣 Recruta** roles, plus your country tag where approved. You now have access to the TDCC member areas.')] }).catch(() => {});
        return i.editReply({ content: '✅ ' + applicant.user.tag + ' has been accepted. TDCC, Recruit and country tags have been assigned where approved.' });
      }
      db.prepare("UPDATE clan_applications SET status='rejected',reviewed_at=?,reviewed_by=? WHERE user_id=?")
        .run(new Date().toISOString(), i.user.id, applicantId);
      const updated = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(applicantId);
      const reviewMessage = await arrivals.messages.fetch(application.application_message_id).catch(() => null);
      if (reviewMessage) await reviewMessage.edit({ embeds: [clanApplicationReviewEmbed(updated, 'rejected', reviewer.user.tag)], components: [] });
      if (applicant) await applicant.send({ embeds: [new EmbedBuilder().setColor(0xE74C3C).setTitle('TDCC application update').setDescription('Your application has not been accepted at this time. You remain in the application area. You may contact a Leader if you have questions.')] }).catch(() => {});
      return i.editReply({ content: '❌ Application declined. The applicant remains restricted to the application channel.' });
    }

    if (i.isButton() && /^tdcc_country_(approve|reject)_\d+$/.test(i.customId)) {
      if (!i.guild) return i.reply({ ephemeral: true, content: 'This action is only available in the TDCC server.' });
      const reviewer = await i.guild.members.fetch(i.user.id);
      if (!isCrownAdmin(reviewer)) return i.reply({ ephemeral: true, content: 'Only a crown admin or server Administrator can review country-role requests.' });
      const { arrivals } = getClanApplicationChannels(i.guild);
      if (!arrivals || i.channelId !== arrivals.id) return i.reply({ ephemeral: true, content: 'Country roles can only be reviewed in the private arrivals channel.' });
      await i.deferReply({ ephemeral: true });
      const match = i.customId.match(/^tdcc_country_(approve|reject)_(\d+)$/);
      const action = match[1];
      const requestId = Number(match[2]);
      const request = db.prepare('SELECT * FROM country_role_requests WHERE id=?').get(requestId);
      if (!request || request.status !== 'pending') return i.editReply({ content: 'This country-role request has already been reviewed.' });
      let role = null;
      if (action === 'approve') {
        const cleanCountry = request.country_name.replace(/[@\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70);
        if (cleanCountry.length < 2) return i.editReply({ content: 'The country name is not valid.' });
        const roleName = '🌍 ' + cleanCountry;
        role = i.guild.roles.cache.find(item => item.name.toLowerCase() === roleName.toLowerCase()) ||
          await i.guild.roles.create({ name: roleName, color: 0x95A5A6, hoist: false, mentionable: false, reason: 'New country tag approved by ' + reviewer.user.tag });
        db.prepare("UPDATE country_role_requests SET status='approved',reviewed_at=?,reviewed_by=?,role_id=? WHERE id=?")
          .run(new Date().toISOString(), i.user.id, role.id, requestId);
        const application = db.prepare('SELECT * FROM clan_applications WHERE user_id=?').get(request.user_id);
        if (application?.status === 'approved') {
          const applicant = await i.guild.members.fetch(request.user_id).catch(() => null);
          if (applicant && !applicant.roles.cache.has(role.id)) await applicant.roles.add(role, 'Approved custom country tag');
          db.prepare('UPDATE profiles SET country=?,updated_at=CURRENT_TIMESTAMP WHERE user_id=?').run(cleanCountry, request.user_id);
        }
      } else {
        db.prepare("UPDATE country_role_requests SET status='rejected',reviewed_at=?,reviewed_by=? WHERE id=?")
          .run(new Date().toISOString(), i.user.id, requestId);
      }
      const updatedRequest = db.prepare('SELECT * FROM country_role_requests WHERE id=?').get(requestId);
      const countryMessage = request.message_id ? await arrivals.messages.fetch(request.message_id).catch(() => null) : null;
      if (countryMessage) await countryMessage.edit({ embeds: [countryRoleRequestEmbed(updatedRequest, action === 'approve' ? 'approved' : 'rejected', reviewer.user.tag, role?.name)], components: [] });
      const applicant = await i.guild.members.fetch(request.user_id).catch(() => null);
      if (applicant) await applicant.send({ content: action === 'approve'
        ? '✅ Your country tag **' + (role?.name || request.country_name) + '** was approved by the TDCC admins. It will be assigned when your clan application is accepted.'
        : 'Your request to add a new country tag was declined. Your TDCC application can still be reviewed normally.' }).catch(() => {});
      return i.editReply({ content: action === 'approve' ? '✅ Country role created: **' + (role?.name || request.country_name) + '**.' : '❌ Country-role request declined.' });
    }


    if (i.guild && (i.isButton() || i.isStringSelectMenu() || i.isModalSubmit())) {
      const interactionMember = await i.guild.members.fetch(i.user.id).catch(() => null);
      if (!interactionMember || (!isTdccMember(interactionMember) && !isCrownAdmin(interactionMember))) {
        return i.reply({ ephemeral: true, content: 'Your TDCC application has not been approved yet. Complete the form in #📝・candidatura to unlock clan interactions.' });
      }
    }

    if (i.isButton() && i.customId === 'raid_request_help') {
      if (!i.guild) return i.reply({ ephemeral: true, content: 'This button only works in the TDCC server.' });
      await i.deferReply({ ephemeral: true });
      const session = getActiveRaidSession();
      if (!session) return i.editReply({ content: 'There is no active game session. Ask a Leader or Officer to start one first.' });
      if (!isRaidSessionParticipant(session.id, i.user.id)) return i.editReply({ content: 'You must be a Confirmed participant in the wipe selected for this current game session before requesting reinforcements.' });
      const details = getRaidSessionMember(session.id, i.user.id);
      try {
        const result = await createRaidAlert(i, session, details, 'urgent', '');
        const base = details.district + ' ' + details.settlement_no + ' · Tier ' + details.tier;
        return i.editReply({ content: '🚨 **Your emergency alert has been posted!**\nServer: **' + session.server + '**\nBase: **' + base + '**\n' +
          (result.voiceChannel ? 'Voice call: <#' + result.voiceChannel.id + '>\n' : 'No voice channel detected.\n') +
          'Track the responses here: ' + result.messageUrl });
      } catch (error) {
        return i.editReply({ content: error.message || 'Could not publish your raid alert.' });
      }
    }

    if (i.isButton()) {
      const raidMatch = i.customId.match(/^raid_(help|unavailable|resolve)_(\d+)$/);
      if (raidMatch) {
        const action = raidMatch[1];
        const raidId = Number(raidMatch[2]);
        const raid = getRaid(raidId);
        if (!raid) return i.reply({ ephemeral: true, content: 'This raid request no longer exists.' });
        if (raid.status !== 'open') return i.reply({ ephemeral: true, content: 'This raid request has already been resolved.' });
        await i.deferReply({ ephemeral: true });

        if (action === 'resolve') {
          const canResolve = raid.requester_id === i.user.id || await hasAnyRole(i, staffNames);
          if (!canResolve) {
            return i.editReply({ content: 'Only the requester or TDCC staff can resolve this alert.' });
          }
          db.prepare("UPDATE raids SET status='resolved',resolved_at=?,resolved_by=? WHERE id=? AND status='open'")
            .run(new Date().toISOString(), i.user.id, raidId);
          await refreshRaidMessage(raidId);
          return i.editReply({ content: '🏁 Alert resolved. Thank you to everyone who responded.' });
        }

        const member = await i.guild.members.fetch(i.user.id);
        const activeSession = getActiveRaidSession();
        if (!activeSession || activeSession.id !== raid.session_id || !isRaidSessionParticipant(raid.session_id, i.user.id)) {
          return i.editReply({ content: 'Only players registered in the same active game session can respond to this request.' });
        }
        const response = action === 'help' ? 'helping' : 'unavailable';
        db.prepare(`INSERT INTO raid_responses(raid_id,user_id,username,response,updated_at)
          VALUES(?,?,?,?,?)
          ON CONFLICT(raid_id,user_id) DO UPDATE SET username=excluded.username,
          response=excluded.response,updated_at=excluded.updated_at`)
          .run(raidId, i.user.id, i.user.username, response, new Date().toISOString());
        await refreshRaidMessage(raidId);
        return i.editReply({
          content: response === 'helping'
            ? '🏃 You are registered as a responder for ' + raid.requester_username + '.'
            : 'Your response has been recorded. You are unavailable for this request.'
        });
      }
    }

    if (i.isButton()) {
      const detailMatch = i.customId.match(/^tdcc_details_(\d+)$/);
      if (detailMatch) {
        const wipe = getWipe(Number(detailMatch[1]));
        if (!wipe || wipe.status !== 'open' || !latestWipe() || latestWipe().id !== wipe.id) {
          return i.reply({ ephemeral: true, content: 'Este painel pertence a um wipe que já não está aberto.' });
        }
        const modal = new ModalBuilder().setCustomId('tdcc_details_modal_' + wipe.id).setTitle('Os teus dados de jogo');
        const saved = db.prepare('SELECT * FROM game_details WHERE wipe_id=? AND user_id=?').get(wipe.id, i.user.id);
        const server = new TextInputBuilder().setCustomId('server').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(100).setPlaceholder('Ex.: 53070');
        const settlementNumber = new TextInputBuilder().setCustomId('settlement_number').setStyle(TextInputStyle.Short).setRequired(false).setMinLength(1).setMaxLength(2).setPlaceholder('1–51');
        const x = new TextInputBuilder().setCustomId('coord_x').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(30);
        const y = new TextInputBuilder().setCustomId('coord_y').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(30);
        const districtMenu = new StringSelectMenuBuilder()
          .setCustomId('district')
          .setPlaceholder('Seleciona um dos 10 distritos')
          .setRequired(false)
          .addOptions(districts.map(district => ({
            label: district.name,
            value: district.name,
            description: 'Tier ' + district.tier,
            default: saved?.district === district.name
          })));
        if (saved?.server) server.setValue(saved.server);
        if (saved?.settlement_no) settlementNumber.setValue(String(saved.settlement_no));
        if (saved?.coord_x) x.setValue(saved.coord_x);
        if (saved?.coord_y) y.setValue(saved.coord_y);
        modal.addLabelComponents(
          new LabelBuilder().setLabel('Servidor').setTextInputComponent(server),
          new LabelBuilder().setLabel('Distrito').setDescription('Escolhe diretamente no menu; não precisas de escrever o nome.').setStringSelectMenuComponent(districtMenu),
          new LabelBuilder().setLabel('Número do settlement (1–51)').setTextInputComponent(settlementNumber),
          new LabelBuilder().setLabel('Coordenada X (opcional)').setTextInputComponent(x),
          new LabelBuilder().setLabel('Coordenada Y (opcional)').setTextInputComponent(y)
        );
        return i.showModal(modal);
      }
    }

    if (i.isButton()) {
      const match = i.customId.match(/^tdcc_vote_(yes|maybe|no)_(\d+)$/);
      if (!match) return;
      const wipe = getWipe(Number(match[2]));
      const activeWipe = latestWipe();
      if (!wipe || wipe.status !== 'open' || !activeWipe || activeWipe.id !== wipe.id) {
        return i.reply({ ephemeral: true, content: 'Este painel pertence a um wipe que já não está aberto.' });
      }
      const vote = match[1];
      setVote(wipe.id, i.user.id, i.user.username, vote, null);
      await refreshPanel(wipe.id);
      const person = roster(wipe.id).find(x => x.user_id === i.user.id);
      const response = vote === 'yes'
        ? (person.state === 'waiting'
          ? 'Ficaste na lista de espera, posição #' + person.waitPosition + '. A promoção é automática quando surgir uma vaga.'
          : 'Inscrição confirmada. Tens uma das 50 vagas.')
        : vote === 'maybe' ? 'Disponibilidade atualizada para Talvez.' : 'Disponibilidade atualizada para Não.';
      return i.reply({ ephemeral: true, content: response });
    }

    if (i.isStringSelectMenu() && /^tdcc_country_\d+$/.test(i.customId)) {
      const wipeId = Number(i.customId.split('_').at(-1));
      const wipe = getWipe(wipeId);
      const activeWipe = latestWipe();
      if (!wipe || wipe.status !== 'open' || !activeWipe || activeWipe.id !== wipe.id) {
        return i.reply({ ephemeral: true, content: 'Este painel pertence a um wipe que já não está aberto.' });
      }
      updateCountry(wipe.id, i.user.id, i.user.username, i.values[0]);
      try { await setCountryDiscordRole(i.user.id, i.values[0]); }
      catch (error) { console.warn('Tag de país não atualizada:', error.message); }
      await refreshPanel(wipe.id);
      return i.reply({ ephemeral: true, content: 'País atualizado: ' + i.values[0] + '. A tag correspondente também foi sincronizada.' });
    }

    if (i.isModalSubmit() && /^tdcc_details_modal_\d+$/.test(i.customId)) {
      const wipeId = Number(i.customId.split('_').at(-1));
      const wipe = getWipe(wipeId);
      const activeWipe = latestWipe();
      if (!wipe || wipe.status !== 'open' || !activeWipe || activeWipe.id !== wipe.id) {
        return i.reply({ ephemeral: true, content: 'Este wipe já não está aberto.' });
      }
      const value = id => i.fields.getTextInputValue(id).trim();
      const saved = db.prepare('SELECT * FROM game_details WHERE wipe_id=? AND user_id=?').get(wipe.id, i.user.id);
      const selectedDistrict = i.fields.getStringSelectValues('district')[0] || saved?.district || '';
      const numberInput = value('settlement_number');
      const updateValues = {
        server: value('server'),
        x: value('coord_x'),
        y: value('coord_y')
      };
      if (i.fields.getStringSelectValues('district')[0] || numberInput) {
        const settlementNumber = numberInput ? Number(numberInput) : Number(saved?.settlement_no);
        if (!selectedDistrict) throw new Error('Seleciona primeiro um distrito no menu.');
        if (!Number.isInteger(settlementNumber) || settlementNumber < 1 || settlementNumber > 51) {
          throw new Error('Introduz um número de settlement entre 1 e 51.');
        }
        updateValues.district = selectedDistrict;
        updateValues.settlementNo = settlementNumber;
      }
      updateGameDetails(wipe.id, i.user.id, i.user.username, updateValues);
      await refreshPanel(wipe.id);
      const current = db.prepare('SELECT * FROM game_details WHERE wipe_id=? AND user_id=?').get(wipe.id, i.user.id);
      return i.reply({ ephemeral: true, content: 'Dados atualizados. ' +
        (current?.settlement ? 'Localização atual: **' + current.settlement + '** · Tier ' + current.tier + '. O histórico de mudanças foi guardado.' : 'Podes atualizar a localização quando tiveres um settlement.') });
    }
  } catch (error) {
    console.error('Erro de interação:', error);
    if (i.isRepliable()) {
      if (i.deferred) {
        await i.editReply({ content: error.message || 'Ocorreu um erro. Contacta um Officer.' }).catch(() => {});
      } else if (!i.replied) {
        await i.reply({ ephemeral: true, content: error.message || 'Ocorreu um erro. Contacta um Officer.' }).catch(() => {});
      }
    }
  }
});

client.once(Events.ClientReady, async c => {
  console.log('TDCC Bot online como ' + c.user.tag);
  try {
    await rest.put(Routes.applicationGuildCommands(DISCORD_CLIENT_ID, DISCORD_GUILD_ID), { body: commands });
    console.log('Comandos slash TDCC registados.');
    await ensureGuildRoles();
    const guild = await client.guilds.fetch(DISCORD_GUILD_ID);
    await enforceInvitePolicy(guild);

    // One-time session initialization explicitly requested by the user:
    // current server EU 5370, linked to the latest open wipe, ending 2026-12-27 23:59 UTC.
    const manualCurrentSessionKey = 'tdcc_manual_current_session_5370_initialized';
    if (getBotSetting(manualCurrentSessionKey) !== '1' && !getActiveRaidSession()) {
      const currentWipe = latestWipe();
      const plannedEnd = new Date('2026-12-27T23:59:00Z');
      if (currentWipe && plannedEnd.getTime() > Date.now()) {
        const startedAt = new Date().toISOString();
        const inserted = db.prepare(
          "INSERT INTO raid_sessions(server,wipe_id,started_by,started_at,planned_end_at,status) VALUES(?,?,?,?,?,'active')"
        ).run('5370', currentWipe.id, 'system:user-request', startedAt, plannedEnd.toISOString());
        const sessionId = Number(inserted.lastInsertRowid);
        try {
          const imported = syncRaidSessionMembersFromWipe(sessionId, currentWipe.id);
          setBotSetting(manualCurrentSessionKey, '1');
          console.log('User-requested current session initialized: server 5370; wipe #' +
            currentWipe.id + ' (' + currentWipe.title + '); imported confirmed participants: ' +
            imported + '; planned end: ' + plannedEnd.toISOString() + '.');
        } catch (sessionSyncError) {
          db.prepare("UPDATE raid_sessions SET status='ended',ended_at=? WHERE id=? AND status='active'")
            .run(new Date().toISOString(), sessionId);
          console.error('Could not initialize requested server 5370 session; partial session was closed: ' +
            sessionSyncError.message);
        }
      } else {
        console.warn('Requested server 5370 session was not initialized: no open wipe was found or the requested end time has passed.');
      }
    }

    // Refresh the current/next server embeds immediately after startup session recovery.
    // This keeps the visible Discord panel in sync before slower member/FAQ reconciliation.
    try {
      if (getActiveRaidSession()?.server === '5370') {
        await refreshServerInfoPanels(guild);
        console.log('Server info panels refreshed early after initializing current server 5370.');
      }
    } catch (panelRefreshError) {
      console.error('Early server info panel refresh failed:', panelRefreshError.message);
    }

    const legacyOpenRaids = db.prepare("SELECT id FROM raids WHERE status='open' AND session_id IS NULL").all();
    if (legacyOpenRaids.length) {
      const now = new Date().toISOString();
      db.prepare("UPDATE raids SET status='resolved',resolved_at=?,resolved_by='system' WHERE status='open' AND session_id IS NULL").run(now);
      for (const raid of legacyOpenRaids) await refreshRaidMessage(raid.id);
      console.log('Closed legacy raid alerts not linked to a current game session: ' + legacyOpenRaids.length + '.');
    }
    const guildMembers = await invalidateFormerDiscordMembers(guild);
    const currentSession = getActiveRaidSession();
    if (currentSession && !currentSession.wipe_id) {
      db.prepare("UPDATE raid_sessions SET status='ended',ended_at=? WHERE id=? AND status='active'")
        .run(new Date().toISOString(), currentSession.id);
      console.warn('Closed legacy current game session without a selected wipe.');
    } else if (currentSession?.wipe_id) {
      syncRaidSessionMembersFromWipe(currentSession.id, currentSession.wipe_id);
    }
    await syncRaidResponseMembers(guild, guildMembers);
    await ensureTdccRooms(guild);
    await guild.channels.fetch();

    // Apply the explicit EU 6030 request early, before optional MetaForge guide publishing.
    try {
      const selectionChannel = guild.channels.cache.find(ch =>
        ch.type === ChannelType.GuildText &&
        ['servers', 'server'].includes(normalizeChannelName(ch.name).replace(/[^a-z0-9]/g, ''))
      );
      const selectionMessages = selectionChannel
        ? await selectionChannel.messages.fetch({ limit: 100 })
        : null;
      let targetOption = null;
      let targetDetails = null;
      let targetSourceId = null;
      if (selectionMessages) {
        for (const candidate of selectionMessages.values()) {
          if (candidate.author?.id !== client.user.id) continue;
          const component = candidate.components?.flatMap(row => row.components || [])
            .find(item => item.customId?.startsWith('tdcc_robvault_select_'));
          if (!component) continue;
          const candidateSourceId = component.customId.slice('tdcc_robvault_select_'.length);
          let details = null;
          try { details = JSON.parse(getBotSetting('robvault_server_' + candidateSourceId) || 'null'); } catch {}
          if (details?.server === 'EU 6030 Los Rocas') {
            targetOption = candidate;
            targetDetails = details;
            targetSourceId = candidateSourceId;
            break;
          }
        }
      }
      if (targetOption && targetDetails && targetSourceId &&
          getBotSetting('next_game_server') !== targetDetails.server) {
        const previous = {
          server: getBotSetting('next_game_server'),
          details: getBotSetting('next_game_server_details'),
          updatedBy: getBotSetting('next_game_server_updated_by'),
          updatedAt: getBotSetting('next_game_server_updated_at')
        };
        const now = new Date().toISOString();
        setBotSetting('robvault_last_selection_undo', JSON.stringify(previous));
        setBotSetting('robvault_last_selection_undo_message', targetOption.id);
        setBotSetting('next_game_server', targetDetails.server);
        setBotSetting('next_game_server_details', JSON.stringify(targetDetails));
        db.prepare("DELETE FROM bot_settings WHERE key='next_game_server_updated_by'").run();
        setBotSetting('next_game_server_updated_at', now);
        const selectedRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('tdcc_robvault_select_' + targetSourceId)
            .setLabel('Selecionar este wipe').setEmoji('⏭️').setStyle(ButtonStyle.Primary).setDisabled(true),
          new ButtonBuilder().setCustomId('tdcc_robvault_revert')
            .setLabel('Reverter última seleção').setEmoji('↩️').setStyle(ButtonStyle.Secondary)
        );
        await targetOption.edit({ components: [selectedRow] });
        await refreshServerInfoPanels(guild);
        setBotSetting('robvault_6030_auto_selection_done', '1');
        console.log('Explicit user request applied early: next server set to ' + targetDetails.server + '; current server unchanged.');
      } else if (getBotSetting('next_game_server') === 'EU 6030 Los Rocas') {
        setBotSetting('robvault_6030_auto_selection_done', '1');
        console.log('Explicit EU 6030 next-server selection was already applied.');
      } else {
        console.warn('Could not apply explicit EU 6030 selection early: matching RobVault option was not found.');
      }
    } catch (selectionError) {
      console.error('Could not apply explicit EU 6030 selection during startup:', selectionError);
    }

    await publishTdccMetaForgeGuides(guild);
    await ensureTdccFaq(guild);
    // Catch up on the latest RobVault post(s), including posts made before this deploy.
    const robVaultChannel = guild.channels.cache.find(ch =>
      ch.type === ChannelType.GuildText &&
      ['servers', 'server'].includes(normalizeChannelName(ch.name).replace(/[^a-z0-9]/g, ''))
    );
    if (robVaultChannel) {
      const recentRobVaultMessages = await robVaultChannel.messages.fetch({ limit: 50 }).catch(() => null);
      if (recentRobVaultMessages) {
        for (const oldMessage of [...recentRobVaultMessages.values()].reverse()) {
          await processRobVaultAnnouncement(oldMessage);
        }

        // Recover the latest option disabled by an already-completed undo.
        const latestRevertedOption = [...recentRobVaultMessages.values()]
          .filter(message => message.author.id === client.user.id &&
            message.components?.some(row => row.components?.some(component =>
              component.customId?.startsWith('tdcc_robvault_select_') &&
              component.label === 'Seleção revertida'
            )))
          .sort((a, b) => b.createdTimestamp - a.createdTimestamp)[0];
        if (latestRevertedOption) {
          const selectComponent = latestRevertedOption.components
            .flatMap(row => row.components || [])
            .find(component => component.customId?.startsWith('tdcc_robvault_select_'));
          const sourceId = selectComponent?.customId?.slice('tdcc_robvault_select_'.length);
          let revertedDetails = null;
          try { revertedDetails = JSON.parse(getBotSetting('robvault_server_' + sourceId) || 'null'); } catch {}
          const currentNextServer = getBotSetting('next_game_server');
          if (sourceId && revertedDetails && currentNextServer !== revertedDetails.server) {
            const restoredRow = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId('tdcc_robvault_select_' + sourceId)
                .setLabel('Selecionar este wipe').setEmoji('⏭️').setStyle(ButtonStyle.Primary)
            );
            await latestRevertedOption.edit({ components: [restoredRow] }).catch(error =>
              console.error('Could not restore latest reverted RobVault option at startup:', error)
            );
            console.log('Restored the latest reverted RobVault selection button for ' + revertedDetails.server + '.');
          }
        }

        // Apply the user's explicit request to make EU 6030 Los Rocas the next server.
        // This is a one-time update and does not alter the active/current server.
        const requestedServer = 'EU 6030 Los Rocas';
        if (getBotSetting('robvault_6030_auto_selection_done') !== '1' &&
            getBotSetting('next_game_server') !== requestedServer) {
          let targetOption = null;
          let targetDetails = null;
          let targetSourceId = null;
          for (const candidate of recentRobVaultMessages.values()) {
            if (candidate.author?.id !== client.user.id) continue;
            const component = candidate.components?.flatMap(row => row.components || [])
              .find(item => item.customId?.startsWith('tdcc_robvault_select_'));
            if (!component) continue;
            const candidateSourceId = component.customId.slice('tdcc_robvault_select_'.length);
            let details = null;
            try { details = JSON.parse(getBotSetting('robvault_server_' + candidateSourceId) || 'null'); } catch {}
            if (details?.server === requestedServer) {
              targetOption = candidate;
              targetDetails = details;
              targetSourceId = candidateSourceId;
              break;
            }
          }
          if (targetOption && targetDetails && targetSourceId) {
            const previous = {
              server: getBotSetting('next_game_server'),
              details: getBotSetting('next_game_server_details'),
              updatedBy: getBotSetting('next_game_server_updated_by'),
              updatedAt: getBotSetting('next_game_server_updated_at')
            };
            const now = new Date().toISOString();
            setBotSetting('robvault_last_selection_undo', JSON.stringify(previous));
            setBotSetting('robvault_last_selection_undo_message', targetOption.id);
            setBotSetting('next_game_server', targetDetails.server);
            setBotSetting('next_game_server_details', JSON.stringify(targetDetails));
            db.prepare("DELETE FROM bot_settings WHERE key='next_game_server_updated_by'").run();
            setBotSetting('next_game_server_updated_at', now);
            const selectedRow = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId('tdcc_robvault_select_' + targetSourceId)
                .setLabel('Selecionar este wipe').setEmoji('⏭️').setStyle(ButtonStyle.Primary).setDisabled(true),
              new ButtonBuilder().setCustomId('tdcc_robvault_revert')
                .setLabel('Reverter última seleção').setEmoji('↩️').setStyle(ButtonStyle.Secondary)
            );
            await targetOption.edit({ components: [selectedRow] });
            await refreshServerInfoPanels(guild);
            setBotSetting('robvault_6030_auto_selection_done', '1');
            console.log('Explicit user request applied: next server set to ' + targetDetails.server + '; current server unchanged.');
          } else {
            console.warn('Requested EU 6030 Los Rocas selection could not be applied: matching RobVault option not found in recent messages.');
          }
        }
      }
    } else {
      console.warn('RobVault catch-up skipped: #servers channel not found.');
    }
    // Poll RobVault as a fallback to the Discord MessageCreate gateway event.
    // This guarantees newly posted servers are handled even if Discord drops an event.
    if (robVaultChannel) {
      let robVaultPollRunning = false;
      const robVaultPollTimer = setInterval(async () => {
        if (robVaultPollRunning) return;
        robVaultPollRunning = true;
        try {
          const recentMessages = await robVaultChannel.messages.fetch({ limit: 50 });
          for (const candidate of [...recentMessages.values()].reverse()) {
            await processRobVaultAnnouncement(candidate);
          }
        } catch (pollError) {
          console.error('RobVault polling failed: ' + pollError.message);
        } finally {
          robVaultPollRunning = false;
        }
      }, 15_000);
      robVaultPollTimer.unref?.();
      console.log('RobVault live polling enabled (15-second fallback).');
    }
    await ensureClanApplicationInfrastructure(guild);
    await ensureRaidPanel(guild);
    await refreshAllPanels();
    await expireDueRaidSession(guild);
    const expiryTimer = setInterval(() => {
      expireDueRaidSession(guild).catch(error =>
        console.error('Scheduled current-server expiration failed: ' + error.message)
      );
    }, 30_000);
    expiryTimer.unref?.();
  } catch (error) {
    console.error('Erro na configuração inicial TDCC:', error);
  }
});
await client.login(DISCORD_TOKEN);
