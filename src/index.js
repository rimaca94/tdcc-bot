import 'dotenv/config';
import Database from 'better-sqlite3';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, EmbedBuilder,
  Events, GatewayIntentBits, REST, Routes, StringSelectMenuBuilder,
  PermissionFlagsBits
} from 'discord.js';
import fs from 'node:fs';

const { DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !DISCORD_CLIENT_ID || !DISCORD_GUILD_ID) {
  throw new Error('Missing DISCORD_TOKEN, DISCORD_CLIENT_ID or DISCORD_GUILD_ID');
}
const LEADER_ROLE = process.env.LEADER_ROLE_NAME || 'Líder';
const OFFICER_ROLE = process.env.OFFICER_ROLE_NAME || 'Officer';
fs.mkdirSync('/app/data', { recursive: true });
const db = new Database('/app/data/tdcc.sqlite');
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS wipes (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, starts_at TEXT NOT NULL,
 ends_at TEXT NOT NULL, capacity INTEGER NOT NULL DEFAULT 50, status TEXT NOT NULL DEFAULT 'open',
 created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS votes (
 wipe_id INTEGER NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL,
 vote TEXT NOT NULL CHECK(vote IN ('yes','maybe','no')), country TEXT, server TEXT,
 joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(wipe_id,user_id), FOREIGN KEY(wipe_id) REFERENCES wipes(id)
);
CREATE TABLE IF NOT EXISTS servers (
 wipe_id INTEGER NOT NULL, user_id TEXT NOT NULL, server TEXT NOT NULL,
 PRIMARY KEY(wipe_id,user_id)
);
`);
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const countries = ['Portugal','Polónia','Suíça','Suécia','Espanha'];
const commands = [
 { name:'wipe-start', description:'Criar um novo wipe (apenas Líder)', options:[
  {name:'titulo',description:'Nome do wipe',type:3,required:true},
  {name:'inicio',description:'Data/hora ISO (ex.: 2026-12-27T18:00)',type:3,required:true},
  {name:'fim',description:'Data/hora ISO (ex.: 2027-01-03T18:00)',type:3,required:true}
 ]},
 {name:'wipe-vote',description:'Registar ou alterar disponibilidade',options:[
  {name:'voto',description:'Disponibilidade',type:3,required:true,choices:[{name:'Sim',value:'yes'},{name:'Talvez',value:'maybe'},{name:'Não',value:'no'}]},
  {name:'pais',description:'País',type:3,required:true,choices:countries.map(x=>({name:x,value:x}))}
 ]},
 {name:'wipe-server',description:'Indicar o servidor onde vais jogar',options:[{name:'servidor',description:'Nome/número do servidor',type:3,required:true}]},
 {name:'wipe-status',description:'Ver vagas e lista de espera'},
 {name:'wipe-list',description:'Lista de inscritos do wipe atual'},
 {name:'tdcc-painel',description:'Publicar painel de inscrição'},
 {name:'tdcc-help',description:'Ajuda do TDCC Bot'}
];
const rest = new REST({version:'10'}).setToken(DISCORD_TOKEN);
await rest.put(Routes.applicationGuildCommands(DISCORD_CLIENT_ID,DISCORD_GUILD_ID),{body:commands});
const latestWipe = () => db.prepare("SELECT * FROM wipes WHERE status='open' ORDER BY id DESC LIMIT 1").get();
const rows = id => db.prepare("SELECT * FROM votes WHERE wipe_id=? ORDER BY CASE vote WHEN 'yes' THEN 0 WHEN 'maybe' THEN 1 ELSE 2 END, joined_at").all(id);
const yesCount = id => db.prepare("SELECT COUNT(*) n FROM votes WHERE wipe_id=? AND vote='yes'").get(id).n;
const isStaff = i => i.member.roles?.cache?.some(r => [LEADER_ROLE,OFFICER_ROLE].includes(r.name));
const isLeader = i => i.member.roles?.cache?.some(r => r.name===LEADER_ROLE);
function statusEmbed(wipe) {
 const all=rows(wipe.id), yes=all.filter(x=>x.vote==='yes'), maybe=all.filter(x=>x.vote==='maybe'), no=all.filter(x=>x.vote==='no');
 const waiting=Math.max(0,yes.length-wipe.capacity);
 return new EmbedBuilder().setColor(0x16A6B8).setTitle('🐢 TDCC — '+wipe.title)
  .setDescription('**Período:** '+wipe.starts_at+' → '+wipe.ends_at+'\n**Vagas confirmadas:** '+Math.min(yes.length,wipe.capacity)+'/'+wipe.capacity+'\n**Lista de espera:** '+waiting+'\n\n**Sim:** '+yes.length+' · **Talvez:** '+maybe.length+' · **Não:** '+no.length)
  .setFooter({text:'TDCC | Turma do Casco'});
}
function panelRows() {
 return [
  new ActionRowBuilder().addComponents(
   new ButtonBuilder().setCustomId('vote_yes').setLabel('Sim').setStyle(ButtonStyle.Success),
   new ButtonBuilder().setCustomId('vote_maybe').setLabel('Talvez').setStyle(ButtonStyle.Secondary),
   new ButtonBuilder().setCustomId('vote_no').setLabel('Não').setStyle(ButtonStyle.Danger)),
  new ActionRowBuilder().addComponents(
   new StringSelectMenuBuilder().setCustomId('country').setPlaceholder('Seleciona o teu país').addOptions(countries.map(x=>({label:x,value:x}))))
 ];
}
client.on(Events.InteractionCreate, async i => {
 try {
  if (i.isChatInputCommand()) {
   const cmd=i.commandName, wipe=latestWipe();
   if (cmd==='tdcc-help') return i.reply({ephemeral:true,content:'/wipe-start cria wipe (Líder). /tdcc-painel publica inscrição. Usa os botões para votar e o menu para escolher país. /wipe-server define servidor. /wipe-status e /wipe-list mostram inscrições.'});
   if (cmd==='wipe-start') {
    if (!isLeader(i)) return i.reply({ephemeral:true,content:'Só o cargo Líder pode criar wipes.'});
    const title=i.options.getString('titulo'), start=i.options.getString('inicio'), end=i.options.getString('fim');
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(end)<=Date.parse(start)) return i.reply({ephemeral:true,content:'Datas inválidas. Usa formato ISO e garante que o fim é posterior ao início.'});
    db.prepare("UPDATE wipes SET status='closed' WHERE status='open'").run();
    const res=db.prepare('INSERT INTO wipes(title,starts_at,ends_at,created_by) VALUES(?,?,?,?)').run(title,start,end,i.user.id);
    return i.reply({content:'Novo wipe criado: **'+title+'** (ID '+res.lastInsertRowid+'). Usa /tdcc-painel para abrir inscrições.'});
   }
   if (!wipe && cmd!=='tdcc-painel') return i.reply({ephemeral:true,content:'Não existe um wipe aberto neste momento.'});
   if (cmd==='wipe-vote') {
    const vote=i.options.getString('voto'), country=i.options.getString('pais');
    db.prepare(`INSERT INTO votes(wipe_id,user_id,username,vote,country) VALUES(?,?,?,?,?)
      ON CONFLICT(wipe_id,user_id) DO UPDATE SET username=excluded.username,vote=excluded.vote,country=excluded.country`).run(wipe.id,i.user.id,i.user.username,vote,country);
    return i.reply({ephemeral:true,content:vote==='yes' && yesCount(wipe.id)>50?'Inscrição registada. Neste momento estás na lista de espera.':'Voto registado.'});
   }
   if (cmd==='wipe-server') {
    db.prepare('INSERT INTO servers(wipe_id,user_id,server) VALUES(?,?,?) ON CONFLICT(wipe_id,user_id) DO UPDATE SET server=excluded.server').run(wipe.id,i.user.id,i.options.getString('servidor'));
    return i.reply({ephemeral:true,content:'Servidor registado.'});
   }
   if (cmd==='wipe-status') return i.reply({embeds:[statusEmbed(wipe)]});
   if (cmd==='wipe-list') {
    const list=rows(wipe.id), yes=list.filter(x=>x.vote==='yes'), maybe=list.filter(x=>x.vote==='maybe');
    const fmt=(a,offset=0)=>a.map((x,n)=>(offset+n+1)+'. '+x.username+(x.country?' ('+x.country+')':'')+(x.server?' — '+x.server:'')).join('\n')||'—';
    return i.reply({ephemeral:true,content:'**Confirmados (50 vagas; restantes em espera)**\n'+fmt(yes)+'\n\n**Talvez**\n'+fmt(maybe)});
   }
   if (cmd==='tdcc-painel') {
    if (!isStaff(i)) return i.reply({ephemeral:true,content:'Apenas Líder/Officer podem publicar o painel.'});
    return i.reply({embeds:[statusEmbed(wipe)],components:panelRows()});
   }
  }
  if (i.isButton()) {
   const wipe=latestWipe(); if (!wipe) return i.reply({ephemeral:true,content:'Não há wipe aberto.'});
   if (!['vote_yes','vote_maybe','vote_no'].includes(i.customId)) return;
   const vote=i.customId.replace('vote_','');
   db.prepare(`INSERT INTO votes(wipe_id,user_id,username,vote) VALUES(?,?,?,?)
     ON CONFLICT(wipe_id,user_id) DO UPDATE SET username=excluded.username,vote=excluded.vote`).run(wipe.id,i.user.id,i.user.username,vote);
   const count=yesCount(wipe.id);
   return i.reply({ephemeral:true,content:vote==='yes'?(count<=50?'Inscrição confirmada.':'Capacidade atingida — ficaste na lista de espera.'):'Disponibilidade atualizada.'});
  }
  if (i.isStringSelectMenu() && i.customId==='country') {
   const wipe=latestWipe(); if (!wipe) return i.reply({ephemeral:true,content:'Não há wipe aberto.'});
   const old=db.prepare('SELECT * FROM votes WHERE wipe_id=? AND user_id=?').get(wipe.id,i.user.id);
   if (!old) return i.reply({ephemeral:true,content:'Vota primeiro num dos botões do painel.'});
   db.prepare('UPDATE votes SET country=? WHERE wipe_id=? AND user_id=?').run(i.values[0],wipe.id,i.user.id);
   return i.reply({ephemeral:true,content:'País atualizado: '+i.values[0]});
  }
 } catch(e) { console.error(e); if (i.isRepliable()&&!i.replied&&!i.deferred) await i.reply({ephemeral:true,content:'Ocorreu um erro. Contacta um Officer.'}).catch(()=>{}); }
});
client.once(Events.ClientReady, async c => {
 console.log('TDCC Bot online como '+c.user.tag);
 try {
  const guild = await c.guilds.fetch(DISCORD_GUILD_ID);
  const roleSpecs = [
   {name:'Líder', color:0xF1C40F, hoist:true},
   {name:'Officer', color:0xE67E22, hoist:true},
   {name:'OG', color:0x9B59B6, hoist:true},
   {name:'Fighter', color:0xE74C3C, hoist:true},
   {name:'Recruta', color:0x2ECC71, hoist:true},
   {name:'🇵🇹 Portugal', color:0x2ECC71, hoist:false},
   {name:'🇵🇱 Polónia', color:0xE74C3C, hoist:false},
   {name:'🇨🇭 Suíça', color:0xFFFFFF, hoist:false},
   {name:'🇸🇪 Suécia', color:0x3498DB, hoist:false},
   {name:'🇪🇸 Espanha', color:0xF1C40F, hoist:false}
  ];
  if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) {
   console.error('Não foi possível criar cargos: falta a permissão Manage Roles no servidor.');
   return;
  }
  // Remove country roles that duplicated the server's existing country tags.
  for (const duplicateName of ['🇵🇹 Portugal', '🇪🇸 Espanha']) {
   const duplicate = guild.roles.cache.find(role => role.name === duplicateName);
   if (duplicate) {
    await duplicate.delete('Remover cargo de país duplicado; já existe tag equivalente no servidor');
    console.log('Cargo duplicado removido: '+duplicateName);
   }
  }
  for (const spec of roleSpecs.filter(x => !['🇵🇹 Portugal', '🇪🇸 Espanha'].includes(x.name))) {
   if (!guild.roles.cache.some(role => role.name === spec.name)) {
    await guild.roles.create({
     name:spec.name, color:spec.color, hoist:spec.hoist,
     mentionable:false, reason:'Configuração inicial de cargos TDCC'
    });
    console.log('Cargo criado: '+spec.name);
   }
  }
  console.log('Configuração de cargos TDCC concluída.');
 } catch (e) {
  console.error('Erro ao criar cargos TDCC:', e);
 }
});
await client.login(DISCORD_TOKEN);
