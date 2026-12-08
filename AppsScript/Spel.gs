const DAY_MS=45000, NIGHT_STEP_MS=15000, EMERGENCY_MS=30000, HUNTER_MS=15000;
const MAX_CHAT=60, MAX_EVENTS=8;
const pick_ = array => array[Math.floor(Math.random()*array.length)] ?? null;
const stamp_ = () => Date.now();
const randomId_ = () => Utilities.getUuid();
const roleOf_ = (g,id) => PLAYER_BY_ID[g.characters[id]]?.role;
const nameOf_ = (g,id) => g.names[id] || 'Onbekend';
const describe_ = (g,id) => `${nameOf_(g,id)} (${PLAYER_BY_ID[g.characters[id]]?.title}, ${roleOf_(g,id)})`;
const alive_ = g => g.active.filter(id => !g.dead.includes(id));
const isAlive_ = (g,id) => g.active.includes(id) && !g.dead.includes(id);
const voteWeight_ = (g,id) => roleOf_(g,id)==='Burgemeester' ? 2 : 1;

// Spelregels, gebaseerd op de oorspronkelijke versie van 4 december.
  function event_(g, icon, text, type='info') {
    g.events.unshift({id:randomId_(),icon,text,type});
    g.events=g.events.slice(0,MAX_EVENTS);
  }
  function message_(g,sender,text,type='normal') {
    g.messages.push({id:randomId_(),sender,text,type});
    g.messages=g.messages.slice(-MAX_CHAT);
  }
  function announce_(g,title,text,type='info') { g.announcement={id:randomId_(),title,text,type}; }
  function privateEvent_(g,id,icon,text) {
    const list=g.privateEvents[id] || [];
    g.privateEvents[id]=[{id:randomId_(),icon,text,type:'night'},...list].slice(0,MAX_EVENTS);
  }
  function shuffle_(list) {
    const result = [...list];
    for (let i=result.length-1;i>0;i--) {
      const j=Math.floor(Math.random()*(i+1));
      [result[i],result[j]]=[result[j],result[i]];
    }
    return result;
  }
  function newGame_(participants, fillAI, now=stamp_(), fixedCharacters=null) {
    const humans=participants.map(p=>p.slotId);
    const active=fillAI ? PLAYERS.map(p=>p.id) : [...humans];
    const wolf=PLAYERS.find(p=>p.role==='Weerwolven').id;
    const chosen=fillAI ? shuffle_(PLAYERS.map(p=>p.id)) : shuffle_([wolf,...shuffle_(PLAYERS.filter(p=>p.id!==wolf).map(p=>p.id)).slice(0,active.length-1)]);
    const characters=fixedCharacters || Object.fromEntries(active.map((id,i)=>[id,chosen[i]]));
    const g={phase:'NACHT',day:0,deadline:0,round:0,winner:null,characters,
      names:Object.fromEntries(active.map(id=>[id,PLAYER_BY_ID[id].name])),humans,active,dead:[],ballots:{},
      wolfTarget:null,protected:null,witchAction:null,witchSaveUsed:false,witchPoisonUsed:false,
      acted:{},revealed:{},lovers:[],hunterPending:null,resumeMs:0,privateEvents:{},events:[],messages:[],announcement:null,nightStep:0};
    participants.forEach(p=>{g.names[p.slotId]=p.name});
    message_(g,'Martijn Geritsen','Welkom in Wakkerdam! Het spel begint met nacht 1.','system');
    startNight_(g,now);
    return g;
  }
  function tally_(g,ballots=g.ballots) {
    const votes={};
    for (const [voter,target] of Object.entries(ballots)) {
      if (isAlive_(g,voter) && isAlive_(g,target) && voter!==target) votes[target]=(votes[target]||0)+voteWeight_(g,voter);
    }
    return votes;
  }
  function finish_(g,team,reason) {
    g.phase='GAMEOVER'; g.winner=team; g.deadline=0;
    announce_(g,WIN_TEXT[team],reason,team==='WEERWOLVEN'?'danger':'info');
    event_(g,team==='WEERWOLVEN'?'🐺':'🏆',reason,team==='WEERWOLVEN'?'danger':'info');
  }
  function checkWin_(g) {
    if(g.hunterPending || g.phase==='GAMEOVER') return false;
    const living=alive_(g), wolves=living.filter(id=>roleOf_(g,id)==='Weerwolven');
    if(!wolves.length){finish_(g,'BURGERS','Alle weerwolven zijn uitgeschakeld. Wakkerdam is veilig.');return true;}
    if(wolves.length>=living.length-wolves.length){finish_(g,'WEERWOLVEN','De weerwolven nemen Wakkerdam over.');return true;}
    return false;
  }
  function eliminate_(g,id,reason) {
    if(!isAlive_(g,id)) return;
    g.dead.push(id);
    event_(g,reason==='geliefde'?'💔':reason==='jager'?'🎯':'💀',`${describe_(g,id)} is uitgeschakeld (${reason}).`,'danger');
    if(g.lovers.includes(id)) {
      const other=g.lovers.find(x=>x!==id);
      if(other) eliminate_(g,other,'geliefde');
    }
    if(roleOf_(g,id)==='Jager') {
      if(g.humans.includes(id) && alive_(g).length) g.hunterPending=id;
      else {const target=pick_(alive_(g));if(target)eliminate_(g,target,'jager');}
    }
  }
  function setPhase_(g,phase,now) {
    g.phase=phase; g.round++; g.ballots={};
    const length=phase==='NACHT'?NIGHT_STEP_MS:DAY_MS;
    g.resumeMs=g.hunterPending?length:0;
    g.deadline=now+(g.hunterPending?HUNTER_MS:length);
  }
  function nightStages_(g) {
    const stages=[['Weerwolven','De weerwolven zijn bezig','De weerwolven kiezen een slachtoffer.'],
      ['Beschermengel','De beschermengel is bezig','De beschermengel kiest wie beschermd wordt.'],
      ['Ziener','De ziener is bezig','De ziener mag een geheime rol bekijken.'],
      ['De heks','De heks is bezig','De heks kan een drankje gebruiken.']];
    if(g.day===0)stages.push(['Cupido','Cupido is bezig','Cupido kan twee geliefden koppelen.']);
    return stages;
  }
  function beginNightStep_(g,index,now) {
    g.nightStep=index;
    const stage=nightStages_(g)[index];
    g.deadline=now+NIGHT_STEP_MS;
    if(index>0)g.round++;
    announce_(g,stage[1],stage[2],'night');
    message_(g,'Systeem',stage[1]+'.','system');
    if(stage[0]==='Weerwolven') {
      const wolves=alive_(g).filter(id=>roleOf_(g,id)==='Weerwolven');
      if(wolves.some(id=>!g.humans.includes(id)))g.wolfTarget=pick_(alive_(g).filter(id=>roleOf_(g,id)!=='Weerwolven'));
      const spy=alive_(g).find(id=>roleOf_(g,id)==='Spiekende meisje' && g.humans.includes(id));
      if(spy && wolves.length){reveal_(g,spy,wolves[0]);privateEvent_(g,spy,'👁️',`Je zag dat ${nameOf_(g,wolves[0])} de weerwolf is.`);}
    }
    if(stage[0]==='Beschermengel' && alive_(g).some(id=>roleOf_(g,id)==='Beschermengel' && !g.humans.includes(id)))g.protected=pick_(alive_(g));
  }
  function startNight_(g,now) {
    setPhase_(g,'NACHT',now);
    g.acted={};g.protected=null;g.witchAction=null;g.wolfTarget=null;
    // Wanneer de Jager nog aan zet is, blijft zijn deadline leidend.
    if(g.hunterPending){g.nightStep=0;g.resumeMs=NIGHT_STEP_MS;return;}
    beginNightStep_(g,0,now);
  }
  function resolveDay_(g,now) {
    const ballots={...g.ballots};
    for(const bot of alive_(g).filter(id=>!g.humans.includes(id))) {
      const targets=alive_(g).filter(id=>id!==bot && !(roleOf_(g,bot)==='Weerwolven' && roleOf_(g,id)==='Weerwolven'));
      const target=pick_(targets);
      if(target){ballots[bot]=target;message_(g,'Stemming',`${nameOf_(g,bot)} (AI) stemt op ${nameOf_(g,target)}.`,'system');}
    }
    const ranked=Object.entries(tally_(g,ballots)).sort((a,b)=>b[1]-a[1]);
    if(ranked.length && (ranked.length===1 || ranked[0][1]>ranked[1][1])){
      const [id,count]=ranked[0];
      if(roleOf_(g,id)==='Dorpsgek'){
        eliminate_(g,id,'stemming');finish_(g,'DORPSGEK',`${nameOf_(g,id)} wilde weggestemd worden en wint het spel.`);return;
      }
      eliminate_(g,id,'stemming');
      const text=`${describe_(g,id)} is verbannen met ${count} ${count===1?'stem':'stemmen'}.`;
      message_(g,'Martijn Geritsen',text,'system');announce_(g,'HET DORP HEEFT GESTEMD',text,'danger');
    }else{
      const text=ranked.length?'Gelijkspel. Niemand is weggestemd.':'Geen geldige stemmen. Niemand is weggestemd.';
      event_(g,'⚖️',text);message_(g,'Stemming',text,'system');announce_(g,'DE NACHT VALT',text,'night');
    }
    if(!checkWin_(g)){const resultNotice=g.announcement;startNight_(g,now);if(!g.hunterPending)g.announcement=resultNotice;}
  }
  function resolveNight_(g,now) {
    const report=[];
    const victim=g.wolfTarget;
    if(victim && isAlive_(g,victim)){
      if(g.protected===victim)report.push(`De Beschermengel heeft ${nameOf_(g,victim)} gered.`);
      else if(g.witchAction?.type==='SAVE' && g.witchAction.target===victim)report.push(`De Heks heeft ${nameOf_(g,victim)} gered.`);
      else{eliminate_(g,victim,'weerwolven');report.push(`De weerwolven hebben ${describe_(g,victim)} verslonden.`);}
    }
    if(g.witchAction?.type==='POISON' && isAlive_(g,g.witchAction.target)){
      const target=g.witchAction.target;eliminate_(g,target,'gifdrank');report.push(`De Heks heeft ${describe_(g,target)} vergiftigd.`);
    }
    g.wolfTarget=null;g.protected=null;g.witchAction=null;g.day++;
    if(!checkWin_(g)){
      setPhase_(g,'DAG',now);
      const text=report.join(' ') || 'Het was een rustige nacht in Wakkerdam.';
      event_(g,'🌅',text);message_(g,`Dag ${g.day} verslag`,text,'system');announce_(g,`DAG ${g.day}: OCHTENDNIEUWS`,text);
    }
  }
  function hunterShoot_(g,target,now) {
    if(!g.hunterPending || !isAlive_(g,target))return false;
    const hunter=g.hunterPending;g.hunterPending=null;
    eliminate_(g,target,'jager');
    announce_(g,'DE JAGER SCHIET',`${nameOf_(g,hunter)} neemt ${describe_(g,target)} mee.`, 'danger');
    if(!checkWin_(g)){
      if(g.phase==='NACHT')beginNightStep_(g,g.nightStep||0,now);
      else g.deadline=now+(g.resumeMs || DAY_MS);
      g.resumeMs=0;
    }
    return true;
  }
  function advance_(g,now) {
    if(g.phase==='GAMEOVER')return false;
    if(g.hunterPending){const target=pick_(alive_(g));if(target)hunterShoot_(g,target,now);else{g.hunterPending=null;checkWin_(g);}return true;}
    if(g.phase==='DAG')resolveDay_(g,now);
    else if(g.nightStep+1<nightStages_(g).length)beginNightStep_(g,g.nightStep+1,now);
    else resolveNight_(g,now);
    return true;
  }
  function reveal_(g,viewer,target) {
    const list=g.revealed[viewer] || [];
    if(!list.includes(target))g.revealed[viewer]=[...list,target];
  }
  function canPower_(g,actor,target) {
    if(g.phase==='GAMEOVER' || !isAlive_(g,target))return false;
    if(g.hunterPending)return g.hunterPending===actor;
    if(!isAlive_(g,actor))return false;
    const role=roleOf_(g,actor);
    if(g.phase!=='NACHT' || nightStages_(g)[g.nightStep]?.[0]!==role || g.acted[actor])return false;
    if(role==='Cupido')return g.lovers.length<2 && !g.lovers.includes(target);
    if(role==='Weerwolven')return roleOf_(g,target)!=='Weerwolven';
    if(role==='Ziener')return actor!==target;
    if(role==='Beschermengel')return true;
    return role==='De heks' && !g.witchPoisonUsed && actor!==target;
  }
  function power_(g,actor,target,now) {
    if(!canPower_(g,actor,target))return false;
    if(g.hunterPending===actor)return hunterShoot_(g,target,now);
    const role=roleOf_(g,actor),name=nameOf_(g,target);
    if(role==='Cupido'){
      g.lovers.push(target);
      privateEvent_(g,actor,'💘',`${name} is gekoppeld als geliefde (${g.lovers.length}/2).`);
      return true;
    }
    g.acted[actor]=true;
    if(role==='Weerwolven'){g.wolfTarget=target;privateEvent_(g,actor,'🐺',`Je kiest ${name} als prooi.`);}
    if(role==='Ziener'){reveal_(g,actor,target);privateEvent_(g,actor,'🔮',`Visioen: ${describe_(g,target)}.`);}
    if(role==='Beschermengel'){g.protected=target;privateEvent_(g,actor,'🛡️',`Je beschermt ${name} tegen de weerwolven.`);}
    if(role==='De heks'){g.witchAction={type:'POISON',target};g.witchPoisonUsed=true;privateEvent_(g,actor,'🧪',`Je gebruikt je gifdrankje op ${name}.`);}
    return true;
  }
  function canSave_(g,actor) {
    return g.phase==='NACHT' && nightStages_(g)[g.nightStep]?.[0]==='De heks' && !g.hunterPending && roleOf_(g,actor)==='De heks' && isAlive_(g,actor) && Boolean(g.wolfTarget) && !g.witchSaveUsed && !g.acted[actor];
  }
  function applyAction_(g,actor,action,target,now) {
    if(g.phase==='GAMEOVER')return false;
    if(action==='chat'){
      const text=String(target).trim().slice(0,300);if(!text)return false;
      message_(g,nameOf_(g,actor),text);return true;
    }
    if(action==='power')return power_(g,actor,target,now);
    if(action==='save' && canSave_(g,actor)){
      g.witchAction={type:'SAVE',target:g.wolfTarget};g.witchSaveUsed=true;g.acted[actor]=true;
      privateEvent_(g,actor,'🧪',`Je redt ${nameOf_(g,g.wolfTarget)} met je levensdrankje.`);return true;
    }
    if(action==='vote' && g.phase==='DAG' && !g.hunterPending && isAlive_(g,actor) && isAlive_(g,target) && actor!==target){
      if(g.ballots[actor]===target)return false;
      const changed=Boolean(g.ballots[actor]);
      g.ballots[actor]=target;
      const text=`${nameOf_(g,actor)} ${changed?'verandert de stem naar':'stemt op'} ${nameOf_(g,target)}${voteWeight_(g,actor)===2?' (dubbele stem)':''}.`;
      event_(g,'🗳️',text);message_(g,'Stemming',text,'system');return true;
    }
    if(action==='emergency' && g.phase==='DAG' && !g.hunterPending && isAlive_(g,actor)){
      g.phase='DAG';g.round++;g.deadline=now+EMERGENCY_MS;g.wolfTarget=null;g.protected=null;g.witchAction=null;
      const text=`${nameOf_(g,actor)} roept een noodvergadering uit. Stem binnen 30 seconden.`;
      event_(g,'🚨',text,'danger');message_(g,'Noodvergadering',text,'danger');announce_(g,'NOODVERGADERING',text,'danger');return true;
    }
    return false;
  }

