// Database in de bestaande, gekoppelde spreadsheet. Er wordt geen nieuw Google-bestand gemaakt.
const ROOM_TTL_MS=24*60*60*1000;
const ROOM_HEADERS=['Kamercode','Bijgewerkt','Spelstatus (JSON)'];
const TEST_HEADERS=['Tijd','Versie','Scenario','Resultaat','Verwachting','Werkelijkheid'];

// Eenmalig uitvoeren vanuit de Apps Script-editor, niet vanuit de webapp.
function setupDatabase() {
  const ss=SpreadsheetApp.getActiveSpreadsheet();
  if(!ss)throw new Error('Open Apps Script vanuit de gekoppelde spreadsheet en voer setupDatabase daar uit.');
  const properties=PropertiesService.getScriptProperties();
  const existing=properties.getProperty('DB_ID');
  if(existing && existing!==ss.getId())throw new Error('Dit project is al gekoppeld aan een andere spreadsheet.');
  ensureSheet_(ss,'Kamers',ROOM_HEADERS);
  ensureSheet_(ss,'Testresultaten',TEST_HEADERS);
  properties.setProperty('DB_ID',ss.getId());
  console.log('Database klaar in bestaande spreadsheet: '+ss.getName());
}
function ensureSheet_(ss,name,headers) {
  let sheet=ss.getSheetByName(name);
  if(!sheet)sheet=ss.insertSheet(name);
  if(sheet.getLastRow()===0){sheet.getRange(1,1,1,headers.length).setValues([headers]);sheet.setFrozenRows(1);}
  const actual=sheet.getRange(1,1,1,headers.length).getValues()[0];
  if(headers.some((h,i)=>actual[i]!==h))throw new Error('Onverwachte kolommen in tabblad '+name+'.');
  return sheet;
}
function database_() {
  const id=PropertiesService.getScriptProperties().getProperty('DB_ID');
  if(!id)fail_('De database is nog niet ingericht. Voer setupDatabase uit in de editor.');
  return SpreadsheetApp.openById(id);
}
function roomsSheet_() {
  const sheet=database_().getSheetByName('Kamers');
  if(!sheet)fail_('Tabblad Kamers ontbreekt. Voer setupDatabase uit.');
  return sheet;
}
function roomRow_(sheet,code) {
  const last=sheet.getLastRow();
  if(last<2)return 0;
  const hit=sheet.getRange(2,1,last-1,1).createTextFinder(code).matchEntireCell(true).matchCase(true).findNext();
  return hit?hit.getRow():0;
}
function loadRoom_(code) {
  const sheet=roomsSheet_(),row=roomRow_(sheet,code);
  return row?JSON.parse(sheet.getRange(row,3).getValue()):null;
}
function saveRoom_(room) {
  room.revision=(room.revision||0)+1;room.updatedAt=Date.now();
  const json=JSON.stringify(room);
  if(json.length>45000)fail_('De spelstatus is te groot. Start een nieuw potje.');
  const sheet=roomsSheet_(),row=roomRow_(sheet,room.code)||sheet.getLastRow()+1;
  sheet.getRange(row,1,1,3).setValues([[room.code,new Date(room.updatedAt),json]]);
  SpreadsheetApp.flush();
}
function deleteRoom_(code) {
  const sheet=roomsSheet_(),row=roomRow_(sheet,code);
  if(row){sheet.deleteRow(row);SpreadsheetApp.flush();}
}
function logTest_(scenario,passed,expected,actual) {
  const sheet=database_().getSheetByName('Testresultaten');
  if(!sheet)fail_('Tabblad Testresultaten ontbreekt. Voer setupDatabase uit.');
  sheet.appendRow([new Date(),BUILD_VERSION,scenario,passed?'GESLAAGD':'MISLUKT',JSON.stringify(expected),JSON.stringify(actual)]);
  SpreadsheetApp.flush();
}
// Optioneel: uitsluitend vanuit de editor uitvoeren. Verwijdert verlopen kamers, geen testresultaten.
function cleanupExpiredRooms() {
  if(!SpreadsheetApp.getActiveSpreadsheet())throw new Error('Voer dit uit vanuit de editor.');
  const lock=LockService.getScriptLock();lock.waitLock(10000);
  try{
    const sheet=roomsSheet_(),last=sheet.getLastRow();
    if(last<2)return;
    const values=sheet.getRange(2,2,last-1,1).getValues();
    for(let i=values.length-1;i>=0;i--)if(Date.now()-new Date(values[i][0]).getTime()>ROOM_TTL_MS)sheet.deleteRow(i+2);
    SpreadsheetApp.flush();
  }finally{lock.releaseLock();}
}
