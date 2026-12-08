// Kwaliteit: vaste beginstanden, echte API-acties, echte opslag, geen live spel wijzigen.
// De test gebruikt dezelfde roomRequest_ als de webapp. De tijdelijke kamer wordt daarna verwijderd.
function qualityScenario_(scenario) {
  if(!['gewoon','lastig'].includes(scenario))fail_('Kies de gewone of lastige test.');
  const now=Date.now(),code=roomCode_(),players=['A','B','C','D'].map((name,i)=>participant_(name,String(i+1)));
  const room={code,status:'PLAYING',hostSlot:'1',participants:players,createdAt:now,updatedAt:now,revision:0,solo:false,
    game:newGame_(players,false,now,{'1':'14','2':'6','3':'12','4':'5'})};
  // Zelfde beginstand voor elke test: dag 1, vier levende spelers, geen bots of dubbele stemmen.
  const g=room.game;g.day=1;g.phase='DAG';g.round=1;g.deadline=now+600000;g.ballots={};g.dead=[];g.lovers=[];g.hunterPending=null;g.wolfTarget=null;g.messages=[];g.events=[];g.announcement=null;
  const steps=scenario==='gewoon'?['2','1','1','1']:['2','1','1','2'];
  const expected={stemmen:scenario==='gewoon'?{A:3,B:1}:{A:2,B:2},uitgeschakeld:scenario==='gewoon'?['A']:[],levend:scenario==='gewoon'?3:4};
  const before={fase:g.phase,levend:alive_(g).length,uitgeschakeld:[],stemmen:{},bots:0,dubbeleStemmen:0,rollen:Object.fromEntries(players.map(p=>[p.name,roleOf_(g,p.slotId)]))};
  const calls=[];
  saveRoom_(room);
  try {
    for(let i=0;i<players.length;i++){
      const p=players[i],target=steps[i];
      const result=roomRequest_({op:'action',code,token:p.token,round:1,action:'vote',target});
      calls.push({speler:p.name,doel:players[Number(target)-1].name,request:{op:'action',code:'[testkamer]',token:'[afgeschermd]',round:1,action:'vote',target},responseSamenvatting:{ok:true,stemmen:result.game.voteTotals}});
    }
    const persistedBefore=loadRoom_(code).game;
    const votes=tally_(persistedBefore);
    const received=roomRequest_({op:'action',code,token:players[0].token,round:1,action:'next'});
    calls.push({speler:'A (host)',request:{op:'action',code:'[testkamer]',token:'[afgeschermd]',round:1,action:'next'},responseSamenvatting:{ok:true,phase:received.game.phase,dead:received.game.dead}});
    const persistedAfter=loadRoom_(code).game;
    const actual={stemmen:{A:votes['1']||0,B:votes['2']||0},uitgeschakeld:persistedAfter.dead.map(id=>persistedAfter.names[id]),levend:alive_(persistedAfter).length};
    const votesCorrect=actual.stemmen.A===expected.stemmen.A && actual.stemmen.B===expected.stemmen.B && Object.keys(votes).length===2;
    const passed=votesCorrect && JSON.stringify(actual.uitgeschakeld)===JSON.stringify(expected.uitgeschakeld) && actual.levend===expected.levend;
    logTest_(scenario,passed,expected,actual);
    return {versie:BUILD_VERSION,scenario,beginstand:before,expected,actual,passed,storage:'Stemmen en eindstand opnieuw gelezen uit tabblad Kamers.',calls,chat:persistedAfter.messages.filter(m=>m.sender==='Stemming').map(m=>m.text)};
  } finally {deleteRoom_(code);}
}

// Ook rechtstreeks in de editor uit te voeren, zonder webpagina of spelscherm.
function testGewoon() {
  const result=api({op:'quality',scenario:'gewoon'});
  console.log(JSON.stringify(result,null,2));
  return result;
}
function testLastig() {
  const result=api({op:'quality',scenario:'lastig'});
  console.log(JSON.stringify(result,null,2));
  return result;
}
