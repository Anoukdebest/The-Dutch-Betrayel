// Webapp en API. Dit is de enige publieke ingang voor spelacties.
const BUILD_VERSION='2026-12-08-as1';
function doGet(e) {
  const params=(e && e.parameter) || {};
  const page=params.pagina==='spel'?'Spel':params.pagina==='kwaliteit'?'Kwaliteit':'Index';
  const template=HtmlService.createTemplateFromFile(page);
  template.appUrl=ScriptApp.getService().getUrl();
  template.initialMode=params.modus==='vrienden'?'vrienden':'ai';
  if(page==='Spel') {
    // De catalogus is openbaar, maar de toewijzing aan spelers blijft op de server.
    template.catalogJson=JSON.stringify({players:PLAYERS,hints:ROLE_HINTS,wins:WIN_TEXT}).replace(/</g,'\\u003c');
  }
  return template.evaluate().setTitle('The Dutch Betrayal').addMetaTag('viewport','width=device-width, initial-scale=1');
}
function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}
// optioneel: dezelfde JSON-API via een geauthenticeerd HTTP POST-verzoek.
function doPost(e) {
  let result;
  try { result=api(JSON.parse(e.postData.contents)); }
  catch(err) { result={ok:false,error:'Ongeldig JSON-verzoek.'}; }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
function api(request) {
  let lock;
  try {
    if(!request || typeof request!=='object' || Array.isArray(request))fail_('Ongeldig verzoek.');
    lock=LockService.getScriptLock();
    if(!lock.tryLock(10000))fail_('De server is druk. Probeer opnieuw.');
    return {ok:true,data:apiCore_(request)};
  } catch(err) {
    // Geen stacktraces, sheet-ID of tokens teruggeven aan de browser.
    if(err && err.publicMessage)return {ok:false,error:err.publicMessage};
    console.error(String(err && err.message || err));
    return {ok:false,error:'Serverfout. Controleer of de database is ingesteld en probeer opnieuw.'};
  } finally {
    if(lock && lock.hasLock())lock.releaseLock();
  }
}
function fail_(message) {
  const err=new Error(message);err.publicMessage=message;throw err;
}
function apiCore_(request) {
  switch(request.op) {
    case 'create':return createRoom_(request);
    case 'join':return joinRoom_(request);
    case 'get':case 'start':case 'leave':case 'action':return roomRequest_(request);
    case 'quality':return qualityScenario_(request.scenario);
    default:fail_('Onbekende API-actie.');
  }
}
function cleanName_(name) {
  const value=typeof name==='string'?name.trim():'';
  if(!value || value.length>18 || /[\u0000-\u001f]/.test(value))fail_('Kies een fictieve spelersnaam van 1 tot 18 tekens.');
  return value;
}
function roomCode_() {
  for(let i=0;i<10;i++) {
    const code=Utilities.getUuid().replace(/-/g,'').slice(0,6).toUpperCase().replace(/0/g,'G').replace(/1/g,'H');
    if(!loadRoom_(code))return code;
  }
  fail_('Geen vrije kamercode gevonden. Probeer opnieuw.');
}
function participant_(name,slotId) {
  // Een token is het geheime toegangsbewijs van een speler. Nooit delen met de andere spelers.
  return {token:Utilities.getUuid()+Utilities.getUuid(),name,slotId};
}
function createRoom_(request) {
  const name=cleanName_(request.name),now=Date.now(),code=roomCode_();
  const host=participant_(name,'1');
  const room={code,status:'LOBBY',hostSlot:host.slotId,participants:[host],createdAt:now,updatedAt:now,revision:0,game:null,solo:request.solo===true};
  if(room.solo){room.status='PLAYING';room.game=newGame_(room.participants,true,now);}
  saveRoom_(room);
  return roomView_(room,host,host.token);
}
function validatedCode_(code) {
  if(typeof code!=='string' || !/^[A-Z2-9]{6}$/.test(code))fail_('Vul een geldige kamercode van zes tekens in.');
  return code;
}
function requireRoom_(code) {
  const room=loadRoom_(validatedCode_(code));
  if(!room || Date.now()-room.updatedAt>ROOM_TTL_MS)fail_('Deze kamer bestaat niet meer of is verlopen.');
  return room;
}
function joinRoom_(request) {
  const room=requireRoom_(request.code),name=cleanName_(request.name);
  if(room.solo || room.status!=='LOBBY')fail_('Dit spel is al gestart of is een solospel.');
  if(room.participants.length>=PLAYERS.length)fail_('Deze kamer is vol.');
  if(room.participants.some(p=>p.name.toLowerCase()===name.toLowerCase()))fail_('Deze spelersnaam is al in gebruik. Kies een andere naam.');
  const slot=PLAYERS.find(p=>!room.participants.some(q=>q.slotId===p.id));
  const player=participant_(name,slot.id);
  room.participants.push(player);saveRoom_(room);
  return roomView_(room,player,player.token);
}
function requirePlayer_(room,token) {
  if(typeof token!=='string' || token.length!==72)fail_('Ongeldig toegangsbewijs. Maak een nieuwe kamer of neem opnieuw deel.');
  const player=room.participants.find(p=>p.token===token);
  if(!player)fail_('Je neemt niet deel aan deze kamer.');
  return player;
}
function roomRequest_(request) {
  const room=requireRoom_(request.code),player=requirePlayer_(room,request.token),now=Date.now();
  const host=room.hostSlot===player.slotId;
  // Ook als de host wegvalt, kan de volgende API-aanroep de timer verwerken.
  if(room.status==='PLAYING' && room.game.phase!=='GAMEOVER' && now>=room.game.deadline) {
    advance_(room.game,now);saveRoom_(room);
  }
  if(request.op==='get')return roomView_(room,player);
  if(request.op==='leave') {
    if(room.status!=='LOBBY')fail_('Je kunt alleen de wachtkamer verlaten.');
    room.participants=room.participants.filter(p=>p.slotId!==player.slotId);
    if(!room.participants.length)deleteRoom_(room.code);
    else {if(host)room.hostSlot=room.participants[0].slotId;saveRoom_(room);}
    return {left:true};
  }
  if(request.op==='start') {
    if(!host || room.status!=='LOBBY')fail_('Alleen de host kan de wachtkamer starten.');
    const fillAI=request.fillAI===true;
    if(!fillAI && room.participants.length<4)fail_('Speel met minimaal vier spelers of vul de kamer aan met AI-spelers.');
    if(room.participants.length<2 && !room.solo)fail_('Wacht op minstens één vriend of speel solo.');
    room.game=newGame_(room.participants,fillAI,now);room.status='PLAYING';saveRoom_(room);
    return roomView_(room,player);
  }
  if(room.status!=='PLAYING')fail_('Het spel is nog niet gestart.');
  const g=room.game;
  if(g.phase==='GAMEOVER')fail_('Het spel is afgelopen.');
  if(request.action==='next') {
    if(!host)fail_('Alleen de host kan een fase handmatig afronden.');
    if(request.round!==g.round)fail_('De fase is al veranderd. Probeer het opnieuw.');
    if(g.hunterPending)fail_('Wacht tot de Jager klaar is.');
    advance_(g,now);
  } else {
    const allowed=['vote','power','save','chat','emergency'];
    if(!allowed.includes(request.action))fail_('Onbekende spelactie.');
    if(request.action!=='chat' && request.round!==g.round)fail_('De fase is veranderd. Probeer het opnieuw.');
    const target=request.target;
    if(request.action==='chat' && typeof target!=='string')fail_('Vul een bericht in.');
    if(['vote','power'].includes(request.action) && (typeof target!=='string' || !g.active.includes(target)))fail_('Ongeldige speler.');
    if(!applyAction_(g,player.slotId,request.action,target,now))fail_('Deze actie is nu niet toegestaan of al uitgevoerd.');
  }
  saveRoom_(room);
  return roomView_(room,player);
}
function roomView_(room,player,token) {
  const data={room:{code:room.code,status:room.status,isHost:room.hostSlot===player.slotId,
    participants:room.participants.map(p=>({name:p.name,slotId:p.slotId,isMe:p.slotId===player.slotId,isHost:p.slotId===room.hostSlot}))},
    me:player.slotId,game:null,revision:room.revision,now:Date.now()};
  if(token)data.token=token;
  if(room.game)data.game=gameView_(room.game,player.slotId);
  return data;
}
function gameView_(g,me) {
  // Geef geen volledige kamer of geheime rolverdeling aan de browser.
  const role=roleOf_(g,me),characters={};
  g.active.forEach(id=>{
    const known=id===me || g.dead.includes(id) || g.phase==='GAMEOVER' || (g.revealed[me]||[]).includes(id) || (role==='Weerwolven' && roleOf_(g,id)==='Weerwolven');
    if(known)characters[id]=g.characters[id];
  });
  const stage=g.phase==='NACHT'?nightStages_(g)[g.nightStep]:null;
  const nightStatus=g.hunterPending?{title:'De Jager is aan de beurt',text:'Wacht tot de Jager zijn laatste actie heeft uitgevoerd.'}:stage?{title:stage[1],text:stage[2]}:null;
  return {phase:g.phase,day:g.day,round:g.round,deadline:g.deadline,winner:g.winner,active:g.active,humans:g.humans,dead:g.dead,names:g.names,characters,
    ballots:g.ballots,voteTotals:tally_(g),hunterPending:g.hunterPending,
    allowedTargets:g.active.filter(id=>canPower_(g,me,id)),canSave:canSave_(g,me),
    lovers:g.lovers.filter(id=>g.lovers.includes(me) || role==='Cupido' || g.dead.includes(id)),
    wolfTarget:(role==='Weerwolven' || (role==='De heks' && stage?.[0]==='De heks'))?g.wolfTarget:null,
    witchSaveUsed:role==='De heks'?g.witchSaveUsed:false,witchPoisonUsed:role==='De heks'?g.witchPoisonUsed:false,
    acted:{[me]:Boolean(g.acted[me])},privateEvents:{[me]:g.privateEvents[me]||[]},events:g.events,messages:g.messages,announcement:g.announcement,nightStatus};
}
