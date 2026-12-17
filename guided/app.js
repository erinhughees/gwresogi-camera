'use strict';
const CFG=window.GW_CONFIG||{};const MOCK=/[?&]mock=1/.test(location.search);
const $=id=>document.getElementById(id);const uid=()=>crypto.randomUUID().replace(/-/g,'').slice(0,8);
/* ---------- storage: everything lives on the phone until the office has confirmed receipt ---------- */
const dbp=new Promise((res,rej)=>{const r=indexedDB.open('gw-survey',1);r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('kv');d.createObjectStore('surveys',{keyPath:'id'});d.createObjectStore('photos',{keyPath:'id'}).createIndex('s','survey');};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
const tx=async(st,mode,fn)=>{const d=await dbp;return new Promise((res,rej)=>{const t=d.transaction(st,mode),r=fn(t.objectStore(st));t.oncomplete=()=>res(r&&r.result);t.onerror=()=>rej(t.error);});};
const kvGet=k=>tx('kv','readonly',s=>s.get(k)),kvSet=(k,v)=>tx('kv','readwrite',s=>s.put(v,k));
const putSurvey=s=>tx('surveys','readwrite',x=>x.put(s)),allSurveys=()=>tx('surveys','readonly',x=>x.getAll());
const putPhoto=p=>tx('photos','readwrite',x=>x.put(p)),delPhoto=id=>tx('photos','readwrite',x=>x.delete(id));
const photosOf=id=>tx('photos','readonly',x=>x.index('s').getAll(id));
let S=null,USER=null,CUSTOMERS=[],TIMER=null;
const save=()=>{clearTimeout(TIMER);TIMER=setTimeout(()=>S&&putSurvey(S),250);};
const saveNow=()=>{clearTimeout(TIMER);return S&&putSurvey(S);};
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});

/* ---------- the questions ---------- */
const YN=['Yes','No'],YNS=['Yes','No','Not sure'];
const CANT=['Unable to Access','Unable to Confirm','Further Investigation Required'];
const has=(t,s=S)=>!!(s&&s.A.types&&s.A.types.includes(t));
const F=(k,q,t,o,x)=>Object.assign({k,q,t,o},x||{});
const propertyQs=[
 F('Property Type','What type of property is it?','choice',['Detached','Semi-detached','Terraced','Bungalow','Flat','Commercial','Other']),
 F('BuildingStoreys','How many storeys?','choice',['1','2','3','4+']),
 F('Bedrooms','How many bedrooms?','choice',['1','2','3','4','5+']),
 F('Occupants','How many people live there?','choice',['1','2','3','4','5+']),
 F('Wall Construction','What are the walls made of?','choice',['Solid brick/stone','Cavity - insulated','Cavity - not insulated','Timber frame','Other','Not sure']),
 F('Listed or Conservation Area','Is it listed or in a conservation area?','choice',YNS),
 F('Suspected Asbestos','Any suspected asbestos?','choice',YNS),
 F('AccessIssues','Any access problems for the installers?','multi',['None','Narrow access','Steep/long drive','Parking difficult','Pets or children','Other'],{note:1}),
 F('Site Wi-Fi Available','Is there Wi-Fi where the equipment will go?','choice',YNS),
 F('Customer Requirements','What does the customer want? (tap all that apply)','multi',['Lower bills','Backup power','Go green','Charge an EV','Replace boiler','Government grant','Other'],{note:1}),
];
const roofQs=[
 F('RoofLabel','Which roof is this?','choice',['Front','Rear','Left side','Right side','Garage/outbuilding','Other']),
 F('RoofType','What is the roof covering?','choice',['Slate','Concrete tile','Clay tile','Metal sheet','Flat roof','Other']),
 F('Orientation','Which way does it face?','compass'),
 F('PitchDegrees','How steep is the roof?','choice',['Flat (0°)','Low (about 15°)','Medium (about 30°)','Steep (about 40°)','Very steep (45°+)']),
 F('Usable Width (m)','Usable width for panels','num',null,{unit:'metres, side to side'}),
 F('Usable Height (m)','Usable height for panels','num',null,{unit:'metres, eaves to ridge'}),
 F('Shading','Any shading?','choice',['None','Light','Moderate','Heavy']),
 F('Roof Condition','Roof condition','choice',['Good','Fair','Poor']),
 F('Scaffold Needed','Is scaffold needed?','choice',YN),
 F('ScaffoldLengthM','Scaffold length','num',null,{unit:'metres',show:r=>r['Scaffold Needed']==='Yes'}),
 F('ScaffoldHeightM','Eaves height','num',null,{unit:'metres, ground to gutter',show:r=>r['Scaffold Needed']==='Yes'}),
 F('HighPointM','Height to the ridge','num',null,{unit:'metres, ground to ridge',optional:1,show:r=>r['Scaffold Needed']==='Yes'}),
];
const groundQs=[
 F('Orientation','Which way does the space face?','compass'),
 F('Ground Space Length (m)','Available space, length','num',null,{unit:'metres'}),
 F('Ground Space Width (m)','Available space, width','num',null,{unit:'metres'}),
 F('Ground Conditions','Ground conditions','choice',['Flat grass','Sloping','Rocky','Wet / boggy','Hardstanding','Other']),
 F('Shading','Any shading?','choice',['None','Light','Moderate','Heavy']),
 F('Ground Access','Access for a digger or delivery','choice',['Easy - vehicle access','Narrow - small digger only','Hand-carry only']),
 F('Ground Cable Route Length (m)','Cable route to the house or consumer unit','num',null,{unit:'metres'}),
];
const elecQs=[
 F('Supply Phase','Electricity supply','choice',['Single phase','Three phase','Not sure']),
 F('Main Fuse Rating','Main fuse rating','choice',['60A','80A','100A','Other','Not sure']),
 F('Looped Supply','Does the supply cable feed a neighbour as well?','choice',YNS),
 F('Earthing Arrangement','Earthing type','choice',['TN-C-S (PME)','TN-S','TT','Not sure']),
 F('Consumer Unit Spare Ways','Spare ways in the consumer unit','choice',['0','1','2','3','4+','Not sure']),
 F('AnnualElectricityKWh','Yearly electricity use, if known','num',null,{unit:'kWh per year',optional:1}),
 F('Cable Route and Length','Cable run from equipment to consumer unit','located',['Short (under 10 m)','Medium (10-20 m)','Long (over 20 m)'],{length:'Cable run length (m)'}),
];
const batteryQs=[
 F('Existing Battery','Is there already a battery?','choice',YN),
 F('Existing Battery Details','Make and size','text',null,{show:a=>a['Existing Battery']==='Yes'}),
];
const evQs=[F('EV Parking','Where is the car parked?','choice',['Driveway','Garage','On the street','Other'])];
const battOptQs=[F('Battery Location','Where could the battery go?','located',['Garage','Utility room','Loft','Outside wall','Next to consumer unit','Other'])];
const evOptQs=[
 F('EV Charger Location','Where could the charger go?','located',['Front wall','Side wall','Garage','Pole/post','Other']),
 F('EV Cable Route','Cable route','located',['Through the wall','Via garage','Underground','Surface-run along wall','Other'],{length:'Cable run length (m)'}),
];
const hpQs=[
 F('Existing Heating Fuel','What heats the house now?','choice',['Mains gas','Oil','LPG','Electric','Solid fuel','Other']),
 F('Existing heating and hot water','Current system','choice',['Combi boiler','System boiler + cylinder','Regular boiler + tank','Electric storage','Other']),
 F('Secondary heating and fireplaces','Other heating','multi',['None','Open fire','Stove','Electric heaters'],{}),
 F('Loft and insulation','Loft insulation','located',['Well insulated (270mm+)','Some insulation','None','No loft']),
 F('Proposed outdoor unit position','Where will the outdoor unit go?','located',['Rear wall','Side wall','Ground beside house','Other']),
 F('Nearby openings and boundaries','Near the outdoor unit','multi',['Nothing close','Window within 1 m','Neighbour boundary within 1 m','Neighbour window near','Gas flue near'],{}),
 F('Heating pipe route and drainage','Pipe route and drainage','located',['Under floor','Through loft','Outside wall','Other']),
 F('Cylinder location and delivery access','Where will the cylinder go?','located',['Airing cupboard','Utility room','Garage','Loft','Other']),
 F('Existing pipe size','Existing pipe size','multi',['15mm','22mm','28mm','Not sure'],{}),
];
const HOUSING='Social housing';
const hv=(k,q,o,x)=>F(k,q,'located',o,Object.assign({detail:1},x||{}));
const housingOutQs=[
 hv('Access, Scaffold and Waste Notes','Access, scaffold and waste','Scaffold needed|Ladder access only|Skip space available|No space for a skip|Nothing special'.split('|')),
 hv('Heat Pump Location, Clearances and Noise Notes','Where will the heat pump go? Clearances and neighbours','Rear wall|Side wall|Ground beside house|Clearances OK|Close to neighbour window|Other'.split('|'),{plain:1}),
 hv('Roof Structure, Measurements and Shading','Roof structure, size and shading','Pitched tile|Pitched slate|Flat|No shading|Some shading|Heavy shading'.split('|'),{plain:1,show:()=>has('Solar PV')}),
 hv('Solar Design, Bird Protection and DNO Notes','Solar design, bird protection and DNO','Design matches survey|Bird protection needed|DNO notification needed|Design needs changing'.split('|'),{plain:1,show:()=>has('Solar PV')}),
];
const housingCuQs=[hv('Meter, Supply, Consumer Unit and Cable Route','Meter, supply, consumer unit and cable route','Single phase|Three phase|Spare ways available|Consumer unit needs replacing|Cable route clear|Cable route difficult'.split('|'))];
const housingPlantQs=[
 hv('Existing Heating and Storage Heater Removal Notes','Existing heating and storage heaters to remove','Gas boiler|Storage heaters|Electric panel heaters|Oil|No heating|Other'.split('|')),
 hv('Cylinder Location and Water Supply Notes','Cylinder location and water supply','Airing cupboard|Utility|Under stairs|Loft|Other'.split('|'),{plain:1}),
];
const housingLoftQs=[F('Loft Insulation Depth (mm)','Loft insulation depth','num',null,{unit:'mm, enter 0 if none'}),F('Loft Hatch Size (mm)','Loft hatch size','num',null,{unit:'mm, longest side'}),hv('Loft Insulation, Hatch and Boarding Notes','Loft hatch and boarding','Hatch boarded|Hatch not boarded|No loft|Loft not accessible'.split('|'))];
const housingAdminQs=[
 F('Tenant Access and Appointment Notes','Tenant access','multi',['Tenant present','Key from landlord','Pets','Needs follow-up visit'],{}),
 hv('Asbestos Survey and Pre-Start Hold Points','Asbestos survey and pre-start hold points','Survey seen - clear|Survey not seen|Suspected asbestos - hold|No hold points'.split('|')),
 hv('Work Order and Agreed Measures','Work order and agreed measures','Matches work order|Differs from work order|No work order seen'.split('|')),
 F('Document References and Design Reconciliation','Documents used (design, work order, drawings)','text',null,{req:1}),
 F('Ventilation Strategy','Ventilation strategy','choice',['Existing fans retained','New fans needed','Trickle vents only','Not sure']),
 F('Aico Monitoring','Aico smoke alarm monitoring','choice',['Aico fitted and monitored','Aico not fitted','Not sure']),
];
const SERVICE='Annual heat pump service';
const nid=()=>uid();
const roomBaseQs=[
 F('Room Name','Which room?','choice',['Living room','Kitchen','Hall','Bathroom','Bedroom 1','Bedroom 2','Bedroom 3','Bedroom 4','Landing','Other']),
 F('Room Length (m)','Room length','num',null,{unit:'metres'}),
 F('Room Width (m)','Room width','num',null,{unit:'metres'}),
 F('Ceiling Height (m)','Ceiling height','num',null,{unit:'metres'}),
 F('Heating Emitter','What heats the room now?','choice',['Radiator','Underfloor','Storage heater','Electric heater','Nothing']),
];
const radQs=[
 F('Radiator Type','Type','choice',['Single panel','Double panel','Double with fins','Towel rail','Other']),
 F('Radiator Length (mm)','Length','num',null,{unit:'mm'}),
 F('Radiator Height (mm)','Height','num',null,{unit:'mm'}),
 F('Radiator Pipe Size (mm)','Pipework size','choice',['15mm','22mm','28mm','Not visible']),
 F('Pipework Route','Pipework route','choice',['Under floor','Surface-run','Boxed in','Not visible']),
];
const winQs=[F('Window Type','What is it?','choice',['Window','French / patio door','Other glazed door']),F('Glazing','Glazing','choice',['Single','Double','Triple'])];
const winHousingQs=[F('Trickle Vent','Trickle vent fitted?','choice',YN),F('Trickle Vent Size (mm²)','Trickle vent size','num',null,{unit:'mm²',optional:1,show:w=>w['Trickle Vent']==='Yes'})];
const roomHousingQs=[
 F('Extract Fan','Extract fan','choice',['None','Fitted']),
 F('Extract Fan Flow Rate (l/s)','Extract fan flow rate','num',null,{unit:'litres per second',show:r=>r['Extract Fan']==='Fitted',optional:1}),
 F('Alarm Fitted','Alarm fitted','choice',['None','Smoke','Heat','Smoke and heat','CO']),
 F('Undercut Needed','Internal door undercut needed?','choice',YN),
 F('Existing Undercut mm','Existing undercut','num',null,{unit:'mm',show:r=>r['Undercut Needed']==='Yes',optional:1}),
];
const winAll=()=>has(HOUSING)?winQs.concat(winHousingQs):winQs;
const hpOptQs=[hpQs[4],hpQs[5]];
const svcQ=(k,q,x)=>hv(k,q,['Checked - OK','Needs attention'],x);
const svcUnitQs=[
 F('Heat Pump Make','Heat pump make','text',null,{req:1}),F('Heat Pump Model','Heat pump model','text',null,{req:1}),F('Serial Number','Serial number','text',null,{req:1}),
 F('Installation Date','Installation date','date',null,{optional:1}),F('Internet Connected','Connected to the internet?','choice',YNS),
 F('Customer Reported Issues','Anything the customer has noticed or reported?','text',null,{}),
];
const svcOutQs=[svcQ('Outdoor Unit and Drainage','Outdoor unit, fan, coil and condensate drainage')];
const svcHeatQs=[
 svcQ('Heating Circuit and Water Quality','Heating circuit, filters and water quality'),
 F('Cold System Pressure (bar)','System pressure, cold','num',null,{unit:'bar'}),
 F('Pressure Topped Up','Pressure topped up?','choice',['Yes','No','Not needed']),
 F('Radiators Inspected and Bled','Radiators inspected and bled?','choice',['Yes','No','No radiators']),
 F('UFH Manifolds and Flow Meters','Underfloor manifolds and flow meters','choice',['Checked - OK','Needs attention','No underfloor heating']),
 F('Heating Expansion Vessel Pressure (bar)','Heating expansion vessel pressure','num',null,{unit:'bar',optional:1}),
 F('Buffer Tank Size (L)','Buffer tank size, if fitted','num',null,{unit:'litres',optional:1}),
 F('Heating System and Zones','Zones or anything unusual','text',null,{}),
];
const svcCylQs=[
 svcQ('Hot Water Cylinder','Hot water cylinder, immersion and pipework'),
 F('Cylinder Size and Serial Number','Cylinder size and serial number','text',null,{}),
 F('DHW Expansion Vessel Pressure (bar)','Hot water expansion vessel pressure','num',null,{unit:'bar',optional:1}),
 F('DHW Settings, Schedule and Purge Cycle','Hot water settings and schedule','text',null,{}),
];
const svcCtlQs=[
 svcQ('Electrical and Controls','Electrical connections, isolator and controls'),
 F('Software Version and Update','Software version, and was it updated?','text',null,{}),
 F('Weather Compensation and Setting','Weather compensation setting','text',null,{}),
];
const svcTestQs=[
 hv('Operational Test and Fault Codes','Test run result',['Ran OK - no faults','Fault codes present','Would not run']),
 F('Outdoor Temperature (°C)','Outdoor temperature','num',null,{unit:'°C'}),
 F('Flow Temperature (°C)','Flow temperature','num',null,{unit:'°C'}),
 F('Return Temperature (°C)','Return temperature','num',null,{unit:'°C'}),
 F('Primary Circuit Flow Rate (L/s)','Primary flow rate','num',null,{unit:'litres per second',optional:1}),
 F('Compressor Starts, Run Time and Hot Water','Compressor starts and run time','text',null,{}),
 F('Heat Pump and Immersion Energy (kWh)','Energy used, heat pump and immersion','text',null,{}),
];
const svcFinQs=[
 F('Work Carried Out','What did you do on this visit?','text',null,{req:1}),
 F('Service Outcome','Outcome','choice',['No issues','Follow-up needed','Unable to complete']),
 F('Follow-up Actions','What needs doing, and why?','text',null,{req:1,show:a=>a['Service Outcome']&&a['Service Outcome']!=='No issues'}),
 F('Next Service Due','Next service due','date',null,{}),
];
const SVC_PLACES=[
 {id:'s_unit',icon:'🔧',title:'Heat pump details',qs:()=>svcUnitQs,photo:['Service','Photo of the data plate','Data Plate Photo']},
 {id:'s_out',icon:'🌀',title:'Outdoor unit',qs:()=>svcOutQs,photo:['Service','Photos of the outdoor unit','Outdoor Unit Photo']},
 {id:'s_heat',icon:'🔥',title:'Heating circuit and radiators',qs:()=>svcHeatQs},
 {id:'s_cyl',icon:'🚿',title:'Hot water cylinder',qs:()=>svcCylQs},
 {id:'s_ctl',icon:'⚡',title:'Controls and electrical',qs:()=>svcCtlQs},
 {id:'s_test',icon:'📈',title:'Test run and readings',qs:()=>svcTestQs},
];
const roomsOn=()=>has('Heat pump')||has(HOUSING);
const roomHeadQs=()=>has(HOUSING)?roomBaseQs.concat(roomHousingQs):roomBaseQs;
function places(){
 if(has(SERVICE))return SVC_PLACES.map(p=>({id:p.id,icon:p.icon,title:p.title})).concat([{id:'fin',icon:'📝',title:'Finish off'}]);
 const P=[];
 const out=has('Solar PV')||has('Heat pump')||has(HOUSING);
 if(out)P.push({id:'out',icon:'🏠',title:'Outside the property'});
 if(has('EV charger'))P.push({id:'ev',icon:'🚗',title:'Where the EV charger will go'});
 if(has('Battery'))P.push({id:'batt',icon:'🔋',title:'Where the battery will go'});
 P.push({id:'cu',icon:'⚡',title:'Consumer unit and meter'});
 if(has('Heat pump')||has(HOUSING))P.push({id:'plant',icon:'🔥',title:'Boiler, cylinder and pipework'},{id:'loft',icon:'🪜',title:'Loft'});
 if(roomsOn())P.push({id:'rooms',icon:'🚪',title:'Rooms'});
 P.push({id:'fin',icon:'📝',title:'Finish off'});
 return P;
}
const placeDone=id=>!!(S.done&&S.done[id]);
const placeNA=id=>!!(S.na&&S.na[id]);
const NA_REASONS=['Not part of this job','Does not exist at this property','No access','Other'];
const placeState=id=>placeNA(id)?'na':placeDone(id)?'done':(S.vis&&S.vis[id])?'prog':'new';
const propQs=()=>propertyQs.filter(f=>!(f.k==='Site Wi-Fi Available'&&!(has('Battery')||has('Heat pump')))&&!(['Bedrooms','Occupants','Wall Construction'].includes(f.k)&&!(has('Heat pump')||has(HOUSING))));
/* named items: every photo belongs to a specific room, roof or equipment option */
function nameOf(sv,ref){
 const rooms=sv.rooms||[],ri=rooms.findIndex(r=>r.id===ref);
 if(ri>=0){const r=rooms[ri],base=r['Room Name']||'Room '+(ri+1);const same=rooms.filter(x=>(x['Room Name']||'')===(r['Room Name']||''));return same.length>1&&r['Room Name']?base+' ('+(same.indexOf(r)+1)+')':base;}
 const roofs=sv.roofs||[],fi=roofs.findIndex(r=>r.id===ref);
 if(fi>=0){const r=roofs[fi];return r.ground?'Ground mount':'Roof '+(roofs.filter(x=>!x.ground).indexOf(r)+1)+(r.RoofLabel?' ('+r.RoofLabel+')':'');}
 for(const[k,l]of [['batt','Battery'],['ev','EV charger'],['hp','Heat pump outdoor unit']]){const a=(sv.opts||{})[k]||[],i=a.findIndex(o=>o.id===ref);if(i>=0)return l+' - option '+(i+1);}
 return 'Photo';
}
const capOf=(sv,p)=>p.ref?nameOf(sv,p.ref)+' - '+p.suffix:(p.caption||'');
const lastOf=(arr,fn)=>{for(let i=arr.length-1;i>=0;i--)if(fn(arr[i]))return arr[i];};
/* ---------- helpers ---------- */
const E=(t,a,...k)=>{const e=document.createElement(t);for(const[n,v]of Object.entries(a||{})){if(n==='on')for(const[ev,f]of Object.entries(v))e.addEventListener(ev,f);else if(n==='cls')e.className=v;else if(n==='html')e.innerHTML=v;else e.setAttribute(n,v);}k.flat().forEach(c=>e.append(c&&c.nodeType?c:document.createTextNode(c==null?'':c)));return e;};
const val=(o,k)=>o[k];
function shown(f,o){return !f.show||f.show(o);}
function answered(f,o){
 if(o._auto&&o._auto[f.k])return false;
 if(f.optional)return true;const v=o[f.k];
 if(f.t==='located'){const st=o[f.k+' Status'];if(st&&st!=='Recorded')return !!o['_why_'+f.k];return !!v;}
 if(f.t==='multi'||f.t==='choice'||f.t==='compass')return Array.isArray(v)?v.length>0:!!v;
 if(f.t==='num')return v!==undefined&&v!=='';
 if(f.req)return !!v;
 return true;
}
function qEl(f,o,rerender){
 const miss=S._check&&!answered(f,o);const box=E('div',{cls:'q'+(miss?' miss':'')});
 box.append(E('label',{},f.q,f.unit?E('span',{cls:'unit'},' ('+f.unit+')'):''));
 const set=(v)=>{o[f.k]=v;save();rerender();};
 if(f.t==='choice'||f.t==='compass'){
  const opts=f.t==='compass'?['N','NE','E','SE','S','SW','W','NW']:f.o;
  const mk=x=>E('button',{type:'button',cls:o[f.k]===x?'on':'',on:{click:()=>set(x)}},x);
  if(f.t==='compass'){const g=E('div',{cls:'compass'});['NW','N','NE','W','*','E','SW','S','SE'].forEach(x=>g.append(x==='*'?E('button',{cls:'c',disabled:'1'},'🧭'):mk(x)));box.append(g);}
  else box.append(E('div',{cls:'chips'},opts.map(mk)));
 }else if(f.t==='multi'){
  const cur=o[f.k]||[];box.append(E('div',{cls:'chips'},f.o.map(x=>E('button',{type:'button',cls:cur.includes(x)?'on':'',on:{click:()=>{let n=cur.includes(x)?cur.filter(y=>y!==x):cur.concat(x);if(f.fix)n=f.fix(n,x);set(n);}}},x))));
  if(f.note&&cur.includes('Other'))box.append(E('input',{type:'text',placeholder:'Tell us more',value:o[f.k+' note']||'',on:{input:e=>{o[f.k+' note']=e.target.value;save();}}}));
 }else if(f.t==='num'){
  box.append(E('input',{type:'number',inputmode:'decimal',step:'any',value:o[f.k]??'',on:{input:e=>{o[f.k]=e.target.value;save();}}}));
 }else if(f.t==='date'){
  box.append(E('input',{type:'date',value:o[f.k]||'',on:{input:e=>{o[f.k]=e.target.value;save();}}}));
 }else if(f.t==='text'){
  box.append(E('input',{type:'text',value:o[f.k]||'',on:{input:e=>{o[f.k]=e.target.value;save();}}}));
 }else if(f.t==='located'){
  const st=o[f.k+' Status'];const cant=st&&st!=='Recorded';
  box.append(E('div',{cls:'chips'},f.o.map(x=>E('button',{type:'button',cls:(!cant&&o[f.k]===x)?'on':'',on:{click:()=>{o[f.k]=x;o[f.k+' Status']='Recorded';save();rerender();}}},x)),
   E('button',{type:'button',cls:cant?'on':'',on:{click:()=>{o[f.k+' Status']=CANT[1];o[f.k]='';save();rerender();}}},"Can't check this")));
  if(cant){box.append(E('div',{cls:'chips',style:'margin-top:8px'},CANT.map(x=>E('button',{type:'button',cls:st===x?'on':'',on:{click:()=>{o[f.k+' Status']=x;save();rerender();}}},x))),
   E('input',{type:'text',placeholder:'Why? (the office will see this)',value:o['_why_'+f.k]||'',style:'margin-top:8px',on:{input:e=>{o['_why_'+f.k]=e.target.value;o[f.k]=e.target.value;save();}}}));}
  else if(f.detail&&o[f.k])box.append(E('input',{type:'text',placeholder:'Add detail (optional)',value:o[f.k+' detail']||'',style:'margin-top:8px',on:{input:e=>{o[f.k+' detail']=e.target.value;save();}}}));
  else if(f.length&&o[f.k])box.append(E('div',{style:'margin-top:8px'},E('label',{},f.length),E('input',{type:'number',inputmode:'decimal',step:'any',value:o[f.k+' Length (m)']??'',on:{input:e=>{o[f.k+' Length (m)']=e.target.value;save();}}})));
 }
 if(o._auto&&o._auto[f.k]){const clr=()=>{delete o._auto[f.k];save();};
  const note=E('div',{cls:'auto'},E('span',{},'Filled in for you - is this right?'),E('button',{type:'button',cls:'p',on:{click:()=>{clr();rerender();}}},'Yes, correct'));
  box.prepend(note);box.addEventListener('click',e=>{if(e.target.tagName==='BUTTON'&&!note.contains(e.target))clr();},true);box.addEventListener('input',()=>{clr();note.remove();});}
 return box;
}
function fieldsEl(fs,o,rerender){const w=E('div');fs.filter(f=>shown(f,o)).forEach(f=>w.append(qEl(f,o,rerender)));return w;}
/* ---------- photos and the live camera ---------- */
async function counts(){const ps=await photosOf(S.id);const c={};ps.forEach(p=>{const k=p.area+'|'+(p.caption||'');c[k]=(c[k]||0)+1;});return{ps,c};}
const phMatch=(p,c)=>c.ref?(p.ref===c.ref&&p.suffix===c.suffix):(p.area===c.area&&(p.caption||'')===c.caption);
function photoRow(area,label,caption,ref,suffix){
 const cap=caption||label,C={area,caption:cap,ref,suffix};
 const row=E('div',{cls:'ph'});const th=E('div',{cls:'thumbs'});const cnt=E('span',{cls:'pill'},'0 photos');
 const btn=E('button',{type:'button',cls:'p',style:'flex:none',on:{click:()=>openCam(area,ref?nameOf(S,ref)+' - '+suffix:cap,refresh,ref,suffix)}},'📷 '+label);
 async function refresh(){const ps=(await photosOf(S.id)).filter(p=>phMatch(p,C));cnt.textContent=ps.length+(ps.length===1?' photo':' photos');cnt.className='pill '+(ps.length?'ok':'warn');th.textContent='';ps.slice(-6).forEach(p=>th.append(E('img',{src:URL.createObjectURL(p.blob)})));}
 row.append(btn,cnt,th);refresh();return row;
}
let stream=null,camPhotos=[],camCtx=null;
async function openCam(area,caption,done,ref,suffix){
 camCtx={area,caption,done,ref,suffix};$('shutter').disabled=true;$('camlabel').textContent=caption;$('cam').style.display='flex';camPhotos=[];renderCam();
 try{stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:4032},height:{ideal:3024}}});$('vid').srcObject=stream;const ready=()=>{if($('vid').videoWidth)$('shutter').disabled=false;};$('vid').onloadedmetadata=ready;$('vid').onplaying=ready;ready();}
 catch(e){$('camlabel').textContent='The live camera could not start. Open this page in Safari, allow the camera and try again.';$('shutter').disabled=true;}
}
async function renderCam(){const ps=(await photosOf(S.id)).filter(p=>phMatch(p,camCtx));const st=$('strip');st.textContent='';
 ps.forEach(p=>{const f=E('figure',{},E('img',{src:URL.createObjectURL(p.blob)}),E('button',{'aria-label':'Delete photo',on:{click:async()=>{await delPhoto(p.id);renderCam();}}},'×'));st.append(f);});
 $('camcount').textContent=ps.length+' taken';st.scrollLeft=st.scrollWidth;}
$('shutter').onclick=async()=>{const v=$('vid');if(!v.videoWidth)return;const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;c.getContext('2d').drawImage(v,0,0);
 const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));if(!blob)return;
 const pv=document.createElement('canvas'),sc=Math.min(1,1000/Math.max(v.videoWidth,v.videoHeight));pv.width=Math.round(v.videoWidth*sc);pv.height=Math.round(v.videoHeight*sc);pv.getContext('2d').drawImage(v,0,0,pv.width,pv.height);const preview=await new Promise(r=>pv.toBlob(r,'image/jpeg',0.7));
 await putPhoto({id:uid()+uid(),survey:S.id,area:camCtx.area,caption:camCtx.caption,ref:camCtx.ref,suffix:camCtx.suffix,blob,preview,sent:false,t:Date.now()});v.animate([{opacity:.3},{opacity:1}],150);renderCam();};
$('camdone').onclick=()=>{if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}$('cam').style.display='none';const d=camCtx.done;camCtx=null;d&&d();kick();};
/* ---------- sync engine: retries by itself, tells the truth about what the office has ---------- */
const api=async(body)=>{
 if(MOCK&&window.__mock)return window.__mock(body);
 if(!CFG.endpoint)throw new Error('not-configured');
 const tok=await getToken();const r=await fetch(CFG.endpoint,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(Object.assign({token:tok},body))});
 const j=await r.json();if(!j.ok)throw new Error(j.error||'failed');return j;};
const b64=b=>new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(b);});
let busy=false,fails=0,retry=null;
async function kick(){
 if(busy)return;busy=true;let more=false;
 try{
  const pend=(await allSurveys()).filter(x=>x.submitted&&!x.acked);
  for(const sv of pend){
   try{
    const ps=await photosOf(sv.id);
    for(const p of ps.filter(p=>!p.sent)){await api({action:'photo',survey:sv.id,kind:surveyKind(sv),id:p.id,area:p.area,ref:p.ref||'',refKind:p.ref?refKindOf(sv,p.ref):'',caption:capOf(sv,p),mime:'image/jpeg',data:await b64(p.blob),preview:p.preview?await b64(p.preview):''});p.sent=true;await putPhoto(p);render_status();}
    const res=await api({action:'submit',survey:sv.id,kind:surveyKind(sv),payload:payload(sv,outstandingList(sv,ps)),photoCount:ps.length,signature:String(sv.A._sig||'').split(',')[1]||''});
    sv.acked=res.received||{photos:ps.length};sv.ackedAt=Date.now();sv._err='';await putSurvey(sv);if(S&&S.id===sv.id){S.acked=sv.acked;S.ackedAt=sv.ackedAt;}fails=0;
   }catch(e){if(/^photos-missing/.test(String(e.message))){for(const p of await photosOf(sv.id)){p.sent=false;await putPhoto(p);}}more=true;fails++;if(S&&S.id===sv.id)S._err=String(e.message||e);}
  }
 }finally{busy=false;if(more){clearTimeout(retry);retry=setTimeout(kick,Math.min(60000,3000*2**Math.min(fails,4)));}render_status();}
}
addEventListener('online',()=>{fails=0;kick();});setInterval(()=>{if(navigator.onLine)kick();},20000);
function outstandingList(sv,ps){
 const prev=S;S=sv;try{initS();const out=[];
  todoList().forEach(t=>out.push(t.text?t.text:t.notVisited?t.name+': not visited':t.n?t.name+': '+t.n+' question'+(t.n>1?'s':'')+' not answered':t.name+': not marked done'));
  photoGaps(ps).forEach(x=>out.push(x));
  places().forEach(p=>{if(placeNA(p.id)){const r=S.na[p.id];if(!(p.id==='loft'&&/does not exist/i.test(r)))out.push(p.title+': marked not applicable - '+r);}});
  return out;}finally{S=prev;}
}
const surveyKind=sv=>has(SERVICE,sv)?'service':has(HOUSING,sv)?'housing':'survey';
function refKindOf(sv,ref){if((sv.roofs||[]).some(r=>r.id===ref))return 'roof';if(['batt','ev','hp'].some(k=>((sv.opts||{})[k]||[]).some(o=>o.id===ref)))return 'equipment';return 'room';}
function lv(o,k){const v=o[k]||'';const d=o[k+' detail'];return d?(v?v+' - '+d:d):v;}
function roomOut(r,i,all,housing){
 const o={'Room ID':r.id,'Room Name':nameOf({rooms:all},r.id)};
 ['Room Length (m)','Room Width (m)','Ceiling Height (m)','Heating Emitter','Extract Fan','Extract Fan Flow Rate (l/s)','Alarm Fitted','Undercut Needed','Existing Undercut mm'].forEach(k=>{if(r[k]!==undefined)o[k]=r[k];});
 const rads=r.rads||[],wins=r.wins||[],notes=[];
 const rl=rads.map(x=>[x['Radiator Type'],(x['Radiator Length (mm)']&&x['Radiator Height (mm)'])?x['Radiator Length (mm)']+' x '+x['Radiator Height (mm)']:''].filter(Boolean).join(' '));
 if(rads.length){o['Radiator Size and Type (mm)']=rl.join('; ');o['Radiator Pipe Size (mm)']=[...new Set(rads.map(x=>x['Radiator Pipe Size (mm)']).filter(Boolean))].join(', ');notes.push(rads.length+' radiator'+(rads.length>1?'s':'')+': '+rads.map((x,k)=>(k+1)+') '+rl[k]+(x['Radiator Pipe Size (mm)']?', '+x['Radiator Pipe Size (mm)']+' pipe':'')+(x['Pipework Route']?', '+x['Pipework Route'].toLowerCase():'')).join('; '));}
 if(wins.length){notes.push(wins.length+' window'+(wins.length>1?'s':'')+'/door'+(wins.length>1?'s':'')+': '+wins.map((x,k)=>(k+1)+') '+[x['Window Type'],x.Glazing&&x.Glazing.toLowerCase()+' glazed',x['Trickle Vent']==='Yes'?'trickle vent'+(x['Trickle Vent Size (mm²)']?' '+x['Trickle Vent Size (mm²)']+' mm²':''):''].filter(Boolean).join(', ')).join('; '));
  const tv=wins.filter(x=>x['Trickle Vent']==='Yes');if(housing){o['Trickle Vent Count']=String(tv.length);const sz=tv.map(x=>x['Trickle Vent Size (mm²)']).filter(Boolean)[0];if(sz)o['Trickle Vent Size (mm²)']=sz;}}
 o['Room Notes']=notes.join('\n');return o;
}
function payload(sv,out){const prev=S;S=sv;try{return payload_(sv,out);}finally{S=prev;}}
function payload_(S,out){
 out=out||[];
 const A=S.A,housing=has('Social housing',S),svc=has(SERVICE,S);
 const base={SurveyID:S.id,CustomerID:S.customerId,SurveyDate:new Date(S.created).toISOString().slice(0,10),SurveyorEmail:USER&&USER.email,'Surveyor Name':USER&&USER.name,SurveyType:(A.types||[]).join(', '),LatitudeLongitude:A.gps||''};
 const c=custRec(),addr=[c.AddressLine1,c.Town,c.Postcode].filter(Boolean).join(', ');
 const join=k=>[].concat(A[k]||[]).concat(A[k+' note']?['Other: '+A[k+' note']]:[]).join(', ');
 const located=(sv,fs,o)=>fs.filter(f=>f.t==='located').forEach(f=>{const k=f.k;if(f.plain){const st=o[k+' Status'];sv[k]=(st&&st!=='Recorded')?st+(o['_why_'+k]?' - '+o['_why_'+k]:''):lv(o,k);return;}if(o[k]!==undefined||o[k+' Status']){sv[k]=lv(o,k);sv[k+' Status']=o[k+' Status']||'';if(o[k+' Length (m)'])sv[k]=(sv[k]?sv[k]+' - ':'')+o[k+' Length (m)']+' m';}});
 const cantList=(fs,o)=>fs.filter(f=>f.t==='located'&&o[f.k+' Status']&&o[f.k+' Status']!=='Recorded').map(f=>f.k+': '+o[f.k+' Status']+(o['_why_'+f.k]?' - '+o['_why_'+f.k]:'')).join('\n');
 const rooms=S.rooms.map((r,i,all)=>roomOut(r,i,all,housing));
 if(svc){
  const sv={'Service ID':S.id,'Customer Name':c.CustomerName||'','Property Address':addr,'Service Date':base.SurveyDate,Engineer:base['Surveyor Name'],'Customer Record':S.customerId||''};
  const fs=[].concat(svcUnitQs,svcOutQs,svcHeatQs,svcCylQs,svcCtlQs,svcTestQs,svcFinQs);
  fs.forEach(f=>{if(f.t==='located'){located(sv,[f],A);}else if(A[f.k]!==undefined)sv[f.k]=A[f.k];});
  const cant=cantList(fs,A);const reason=[cant].concat(out).filter(Boolean).join('\n');sv['Checks Not Completed Status']=reason?'Not completed':'';sv['Reason Checks Not Completed']=reason;sv['Service Complete']='Yes';
  return{kind:'service',survey:sv,roofs:[],rooms:[],equipment:[],heating:null,newCustomer:null};
 }
 if(housing){
  const sv=Object.assign({},base,{'Housing Survey ID':S.id,'Scheme or Landlord':A['Scheme or Landlord'],'Property Reference':A['Property Reference'],'Survey Date':base.SurveyDate,Surveyor:base['Surveyor Name'],'Property Address':addr,Status:'Submitted'});
  const fs=[].concat(housingOutQs,housingCuQs,housingPlantQs,housingLoftQs,housingAdminQs);located(sv,fs,A);
  ['Loft Insulation Depth (mm)','Loft Hatch Size (mm)'].forEach(k=>{if(A[k]!==undefined)sv[k]=A[k];});
  sv['Tenant Access and Appointment Notes']=[].concat(A['Tenant Access and Appointment Notes']||[]).join(', ');
  sv['Missing Evidence and Follow-up Actions']=[cantList(fs,A)].concat(out).filter(Boolean).join('\n');
  const L=f=>rooms.map(r=>f(r)).filter(Boolean).join('\n');
  sv['Property Condition and Floorplan Notes']=A.SurveyorNotes||'';
  sv['Room Heat Loss, Radiators and Pipe Routes']=L(r=>r['Room Name']+': '+[[r['Room Length (m)'],r['Room Width (m)'],r['Ceiling Height (m)']].filter(Boolean).join(' x ')].filter(Boolean).map(x=>x+' m').concat(r['Heating Emitter']||[]).join(', ')+(r['Room Notes']?'\n'+r['Room Notes']:''));
  sv['Extract Fans and Ventilation Strategy Notes']=[A['Ventilation Strategy']].concat(rooms.map(r=>r['Extract Fan']?r['Room Name']+': extract fan '+r['Extract Fan'].toLowerCase()+(r['Extract Fan Flow Rate (l/s)']?' '+r['Extract Fan Flow Rate (l/s)']+' l/s':''):'')).filter(Boolean).join('\n');
  sv['Window and French Door Trickle Vent Notes']=L(r=>r['Trickle Vent Count']!==undefined?r['Room Name']+': '+r['Trickle Vent Count']+' trickle vent(s)'+(r['Trickle Vent Size (mm²)']?', '+r['Trickle Vent Size (mm²)']+' mm²':''):'');
  sv['Internal Door Undercut Notes']=L(r=>r['Undercut Needed']?r['Room Name']+': undercut '+(r['Undercut Needed']==='Yes'?'needed'+(r['Existing Undercut mm']?' (existing '+r['Existing Undercut mm']+' mm)':''):'not needed'):'');
  sv['Smoke Alarms and Aico Monitoring Notes']=[A['Aico Monitoring']].concat(rooms.map(r=>r['Alarm Fitted']?r['Room Name']+': '+r['Alarm Fitted']:'')).filter(Boolean).join('\n');
  sv['Document References and Design Reconciliation']=A['Document References and Design Reconciliation']||'';
  return{kind:'housing',survey:sv,roofs:[],rooms,equipment:[],heating:null,newCustomer:S.newCustomer||null};
 }
 const sv=Object.assign({},base);
 ['Property Type','BuildingStoreys','Bedrooms','Occupants','Wall Construction','Listed or Conservation Area','Suspected Asbestos','Site Wi-Fi Available','Supply Phase','Main Fuse Rating','Looped Supply','Earthing Arrangement','Consumer Unit Spare Ways','AnnualElectricityKWh','Existing Battery','Existing Battery Details','Existing Solar System','Existing Inverter Details','EV Parking','Existing Heating Fuel','SurveyorNotes'].forEach(k=>{if(A[k]!==undefined)sv[k]=A[k];});
 sv.AccessIssues=join('AccessIssues');sv['Customer Requirements']=join('Customer Requirements');
 located(sv,elecQs,A);
 if(!sv['Cable Route and Length']&&S.roofs.some(r=>r.ground&&r['Ground Cable Route Length (m)']))sv['Cable Route and Length']=S.roofs.find(r=>r.ground)['Ground Cable Route Length (m)']+' m (ground-mount cable route)';
 const equipment=[],unable=[cantList(elecQs,A)];
 const addOpts=(key,type,qs,locK,clr)=>S.opts[key].forEach((o,i,arr)=>{
  if((S.na||{})[{batt:'batt',ev:'ev',hp:'out'}[key]])return;if(key==='hp'&&!has('Heat pump',S))return;if(key==='batt'&&!has('Battery',S))return;if(key==='ev'&&!has('EV charger',S))return;
  unable.push(cantList(qs,o));
  equipment.push({EquipmentID:o.id,EquipmentType:type,Quantity:1,InstallLocation:lv(o,locK)+(o[locK+' Length (m)']?'':''),'InternalExternal':'',ClearanceNotes:clr(o),DimensionsNotes:'Option '+(i+1)+' of '+arr.length});});
 addOpts('batt','Battery',battOptQs,'Battery Location',o=>'');
 addOpts('ev','EV charger',evOptQs,'EV Charger Location',o=>[o['EV Cable Route']&&'Cable route: '+lv(o,'EV Cable Route'),o['EV Cable Route Length (m)']&&o['EV Cable Route Length (m)']+' m'].filter(Boolean).join(', '));
 addOpts('hp','Heat pump outdoor unit',hpOptQs,'Proposed outdoor unit position',o=>[].concat(o['Nearby openings and boundaries']||[]).join(', '));
 const optSv=(key,k)=>{const arr=S.opts[key];if(!arr.length)return;const f=arr[0];sv[k]=arr.map((o,i)=>(arr.length>1?'Option '+(i+1)+': ':'')+lv(o,k)).join(' | ');sv[k+' Status']=f[k+' Status']||(f[k]?'Recorded':'');};
 if(has('Battery',S))optSv('batt','Battery Location');
 if(has('EV charger',S)){optSv('ev','EV Charger Location');const arr=S.opts.ev;if(arr.length){sv['EV Cable Route']=arr.map((o,i)=>(arr.length>1?'Option '+(i+1)+': ':'')+lv(o,'EV Cable Route')+(o['EV Cable Route Length (m)']?' - '+o['EV Cable Route Length (m)']+' m':'')).join(' | ');sv['EV Cable Route Status']=arr[0]['EV Cable Route Status']||(arr[0]['EV Cable Route']?'Recorded':'');}}
 sv.ScaffoldingRequired=S.roofs.some(r=>r['Scaffold Needed']==='Yes')?'Yes':(S.roofs.length?'No':'');
 sv['Unable to Confirm']=unable.concat(out).filter(Boolean).join('\n');sv.Status='Submitted';
 if(A.BMGSurveyRequired)sv.BMGSurveyRequired=A.BMGSurveyRequired;if(A.G99Required)sv.G99Required=A.G99Required;if(A.AdditionalCostsRequired){sv.AdditionalCostsRequired=A.AdditionalCostsRequired;sv.AdditionalCostNotes=A.AdditionalCostNotes||'';}
 let heating=null;
 if(has('Heat pump',S)){heating={};hpQs.forEach(f=>{if(f.k==='Existing Heating Fuel')return;const v=A[f.k];
   if(f.k==='Proposed outdoor unit position'){const arr=S.opts.hp;heating[f.k]=arr.map((o,i)=>(arr.length>1?'Option '+(i+1)+': ':'')+lv(o,f.k)).join(' | ');heating[f.k+' Status']=(arr[0]&&arr[0][f.k+' Status'])||(heating[f.k]?'Recorded':'');return;}
   if(f.k==='Nearby openings and boundaries'){heating[f.k]=S.opts.hp.map(o=>[].concat(o[f.k]||[]).join(', ')).filter(Boolean).join(' | ');return;}
   heating[f.k]=Array.isArray(v)?v.join(', '):(f.t==='located'?lv(A,f.k):(v||''));if(f.t==='located')heating[f.k+' Status']=A[f.k+' Status']||(heating[f.k]?'Recorded':'');});}
 return{kind:'survey',survey:sv,roofs:S.roofs.map(r=>Object.assign({},r,{GroundMounted:r.ground?'Yes':'',RoofLabel:r.ground?'Ground mount':r.RoofLabel,RoofID:r.id})),rooms,equipment,heating,newCustomer:S.newCustomer||null};
}
function signInAgain(){const o=E('div',{style:'position:fixed;inset:0;background:rgba(13,37,24,.92);z-index:99;display:flex;align-items:center;justify-content:center;padding:20px'},E('div',{cls:'card',style:'max-width:360px;width:100%'},E('h3',{},'Sign in again'),E('p',{},'Your surveys are safe on this phone. Sign in to send them.'),E('div',{id:'gbtn2'}),E('button',{style:'margin-top:12px',on:{click:()=>o.remove()}},'Close')));document.body.append(o);
 if(window.google&&google.accounts){google.accounts.id.initialize({client_id:CFG.clientId,hd:CFG.domain,callback:x=>{const p=parse(x.credential);if(!p||p.hd!==CFG.domain)return alert('Please use your Gwresogi account.');tokenInfo={raw:x.credential,exp:p.exp};AUTH_NEEDED=false;o.remove();render_status();kick();}});google.accounts.id.renderButton($('gbtn2'),{theme:'filled_blue',size:'large',text:'signin_with'});}}
function render_status(){const n=$('net');n.onclick=null;n.textContent=navigator.onLine?'online':'no signal - saved on this phone';if(AUTH_NEEDED&&navigator.onLine&&!MOCK){n.textContent='Tap to sign in - surveys waiting';n.style.textDecoration='underline';n.onclick=signInAgain;}else n.style.textDecoration='';if(S&&S.id&&$('main').dataset.step==='review')drawReview();}
/* ---------- auth (Google, Gwresogi accounts only) ---------- */
let tokenInfo=null,AUTH_NEEDED=false;
function parse(t){try{return JSON.parse(atob(t.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));}catch(e){return null;}}
async function getToken(){
 if(tokenInfo&&tokenInfo.exp*1000>Date.now()+60000)return tokenInfo.raw;
 return new Promise((res0,rej0)=>{let done=false;const to=setTimeout(()=>{if(!done){done=true;AUTH_NEEDED=true;render_status();rej0(new Error('Sign in needed'));}},15000);const res=v=>{if(done)return;done=true;clearTimeout(to);AUTH_NEEDED=false;res0(v);};const rej=e=>{if(done)return;done=true;clearTimeout(to);AUTH_NEEDED=true;render_status();rej0(e);};
  if(!window.google||!google.accounts)return rej(new Error('Sign in needed'));
  google.accounts.id.initialize({client_id:CFG.clientId,hd:CFG.domain,auto_select:true,callback:r=>{const p=parse(r.credential);if(!p||p.hd!==CFG.domain)return rej(new Error('Use your Gwresogi account'));tokenInfo={raw:r.credential,exp:p.exp};res(r.credential);}});
  google.accounts.id.prompt(n=>{if(n.isNotDisplayed&&n.isNotDisplayed()||n.isSkippedMoment&&n.isSkippedMoment())rej(new Error('Sign in needed'));});});
}
async function ensureUser(){
 USER=await kvGet('user');if(USER||MOCK){if(MOCK&&!USER){USER={email:'erin@gwresogi.com',name:'Erin Hughes'};await kvSet('user',USER);}return;}
 await new Promise(r=>{const m=$('main');m.textContent='';m.append(E('div',{cls:'card'},E('h3',{},'Sign in'),E('p',{},'Use your Gwresogi Google account.'),E('div',{id:'gbtn'})));
  const t=setInterval(()=>{if(window.google&&google.accounts&&CFG.clientId){clearInterval(t);google.accounts.id.initialize({client_id:CFG.clientId,hd:CFG.domain,callback:async x=>{const p=parse(x.credential);if(!p||p.hd!==CFG.domain)return alert('Please use your Gwresogi account.');tokenInfo={raw:x.credential,exp:p.exp};USER={email:p.email,name:p.name};await kvSet('user',USER);r();}});google.accounts.id.renderButton($('gbtn'),{theme:'filled_blue',size:'large',text:'signin_with'});}},300);});
}
/* ---------- screens: grouped by where the surveyor is standing ---------- */
function nav(step){S.step=step;S.place=null;saveNow();draw();$('main').scrollTop=0;}
const initS=()=>{S.done=S.done||{};S.na=S.na||{};S.vis=S.vis||{};S.opts=S.opts||{batt:[],ev:[],hp:[]};S.rooms.forEach(r=>{r.id=r.id||nid();r.rads=r.rads||[];r.wins=r.wins||[];});S.roofs.forEach(r=>{r.id=r.id||nid();});};
const newRoom=()=>({id:nid(),rads:[],wins:[]});
function openPlace(id){S.place=id;S.vis[id]=true;if(id==='rooms'){if(!S.rooms.length)S.rooms.push(newRoom());S.place='room:'+Math.max(0,S.rooms.length-1);}saveNow();draw();$('main').scrollTop=0;}
function foot(){const f=$('foot');f.textContent='';
 if(S.step==='walk'&&S.place){
  const rm=S.place.startsWith('room:');
  f.append(E('button',{cls:'s',on:{click:()=>{S.place=null;saveNow();draw();}}},'Back'));
  if(rm){f.append(E('button',{cls:'p',on:{click:()=>{S.done.rooms=true;S.rooms.push(newRoom());S.place='room:'+(S.rooms.length-1);saveNow();draw();$('main').scrollTop=0;}}},'Add next room'),E('button',{cls:'p',on:{click:()=>{S.done.rooms=true;S.place=null;saveNow();draw();}}},'All rooms done'));}
  else if(S.naAsk===S.place)f.append(E('button',{cls:'s',on:{click:()=>{S.naAsk=null;draw();}}},'Cancel'));
  else f.append(E('button',{cls:'s',on:{click:()=>{S.naAsk=S.place;draw();}}},'Not applicable'),E('button',{cls:'p',on:{click:()=>{S.done[S.place]=true;delete S.na[S.place];S.place=null;saveNow();draw();$('main').scrollTop=0;}}},'Done here'));return;}
 if(S.step==='start'){f.append(E('button',{cls:'p',on:{click:()=>{if(!startOK())return;prefill();nav(has(SERVICE)?'walk':'prop');}}},'Next'));return;}
 if(S.step==='prop'){f.append(E('button',{cls:'s',on:{click:()=>nav('start')}},'Back'),E('button',{cls:'p',on:{click:()=>nav('walk')}},'Start walking round'));return;}
 if(S.step==='walk'){f.append(E('button',{cls:'s',on:{click:()=>nav(has(SERVICE)?'start':'prop')}},'Back'),E('button',{cls:'p',on:{click:()=>nav('review')}},'Finished - check and send'));return;}
 if(S.step==='review')f.append(E('button',{cls:'s',on:{click:()=>nav('walk')}},'Back'));
}
function startOK(){if(!S.customerId&&!S.newCustomer){S._check=1;draw();return false;}if(!(S.A.types||[]).length){S._check=1;draw();return false;}return true;}
const custRec=()=>S.newCustomer||CUSTOMERS.find(c=>c.CustomerID===S.customerId)||{};
const custAddr=()=>{const c=custRec();return [c.AddressLine1,c.Town,c.Postcode].filter(Boolean).join(', ');};
function prefill(){/* anything we already know is filled in, never asked again */
 const c=custRec(),A=S.A;
 if(has(SERVICE)){[['Heat Pump Make','Installed Heat Pump Make'],['Heat Pump Model','Installed Heat Pump Model'],['Serial Number','Installed Heat Pump Serial Number'],['Installation Date','Heat Pump Installation Date']].forEach(([k,ck])=>{if(!A[k]&&c[ck]){A[k]=String(c[ck]).slice(0,10);markAuto(A,k);}});
  if(!A['Next Service Due']){const d=new Date();d.setFullYear(d.getFullYear()+1);A['Next Service Due']=d.toISOString().slice(0,10);markAuto(A,'Next Service Due');}}
 saveNow();}
async function home(){
 const list=(await allSurveys()).filter(s=>!s.acked);const m=$('main');m.textContent='';$('title').textContent='Gwresogi survey';$('bar').firstChild.style.width='0';$('foot').textContent='';
 m.append(E('button',{cls:'p',style:'width:100%;font-size:20px',on:{click:newSurvey}},'Start a new survey'));
 if(list.length){m.append(E('h3',{},'Unfinished surveys'));list.forEach(s=>m.append(E('div',{cls:'card'},E('b',{},s.cust||'Survey '+s.id),E('div',{},(s.A.types||[]).join(', ')+(s.submitted?' - waiting to send':' - in progress')),E('button',{cls:'p',style:'margin-top:8px;width:100%',on:{click:()=>{S=s;draw();kick();}}},s.submitted?'See sending progress':'Carry on'))));}
 render_status();
}
async function newSurvey(){S={id:uid()+uid(),created:Date.now(),step:'start',place:null,done:{},na:{},vis:{},opts:{batt:[],ev:[],hp:[]},A:{types:[]},roofs:[],rooms:[],submitted:false};
 if(navigator.geolocation)navigator.geolocation.getCurrentPosition(p=>{S.A.gps=p.coords.latitude.toFixed(6)+', '+p.coords.longitude.toFixed(6);save();},()=>{},{timeout:10000,maximumAge:60000});
 await saveNow();draw();}
function progress(){if(S.step==='start')return 5;if(S.step==='prop')return 15;if(S.step==='review')return 100;const P=places();return 20+Math.round(80*P.filter(p=>placeState(p.id)==='done'||placeState(p.id)==='na').length/P.length);}
function draw(){initS();const m=$('main');m.textContent='';m.dataset.step=S.step;
 const rr=()=>{const y=$('main').scrollTop;draw();$('main').scrollTop=y;};
 $('bar').firstChild.style.width=progress()+'%';
 if(S.step==='start'){$('title').textContent='Customer and survey type';startScreen(m,rr);}
 else if(S.step==='prop'){$('title').textContent='At the front door';m.append(fieldsEl(propQs(),S.A,rr),E('div',{cls:'q'},E('p',{},'Next you will walk round. You choose the order and can do everything in each place in one go.')));}
 else if(S.step==='walk'&&!S.place){$('title').textContent='Where are you now?';walkScreen(m,rr);}
 else if(S.step==='walk'){const P=places();$('title').textContent=S.place.startsWith('room:')?nameOf(S,(S.rooms[+S.place.slice(5)]||{}).id)||'Room':(P.find(p=>p.id===S.place)||{}).title;placeScreen(m,rr);}
 else if(S.step==='review'){$('title').textContent='Check and send';drawReview();}
 foot();render_status();}
const STATE_TXT={new:'',prog:'in progress',done:'✓ done',na:'not applicable'};
function walkScreen(m,rr){
 m.append(E('p',{},'Tap where you are standing. Answer everything there, take the photos, press Done here. Go in any order, and tap a finished place any time to add more.'));
 places().forEach(p=>{
  const st=placeState(p.id),extra=p.id==='rooms'&&S.rooms.length?' ('+S.rooms.length+' added)':'';
  m.append(E('button',{cls:'place '+st,style:'display:flex;width:100%;justify-content:space-between;align-items:center;margin-bottom:10px;text-align:left'+(st==='done'?';background:#eef6e5;border-color:#74b731':st==='na'?';opacity:.6':st==='prog'?';border-color:#d9962b':''),on:{click:()=>openPlace(p.id)}},E('span',{},p.icon+'  '+p.title+extra),E('span',{cls:'pill '+(st==='done'?'ok':st==='prog'?'warn':'')},STATE_TXT[st])));
  if(p.id==='rooms'&&S.rooms.length>1)S.rooms.forEach((r,i)=>m.append(E('button',{style:'margin:-4px 0 8px 24px;padding:8px 14px;min-height:40px',on:{click:()=>{S.place='room:'+i;saveNow();draw();}}},nameOf(S,r.id))));
 });
}
/* repeatable cards: several radiators, windows, roofs or possible equipment locations */
const markAuto=(o,k)=>{o._auto=o._auto||{};o._auto[k]=true;};
function copyFrom(src,keys){const n={id:nid()};if(src)keys.forEach(k=>{if(src[k]!==undefined&&src[k]!==''){n[k]=src[k];markAuto(n,k);}});return n;}
function optBlock(m,rr,key,title,qs,area,photoLabel){
 const arr=S.opts[key];if(!arr.length)arr.push({id:nid()});
 arr.forEach((o,i)=>{const c=E('div',{cls:'card'},E('h3',{},arr.length>1?title+' - option '+(i+1):title));c.append(fieldsEl(qs,o,rr),photoRow(area,photoLabel,'',o.id,'position'));
  if(arr.length>1)c.append(E('button',{on:{click:async()=>{await dropPhotos(o.id);arr.splice(i,1);save();rr();}}},'Remove this option'));m.append(c);});
 m.append(E('button',{cls:'p',style:'width:100%;margin-bottom:14px',on:{click:()=>{arr.push({id:nid()});save();rr();}}},'+ Add another possible location (office will choose)'));
}
async function dropPhotos(ref){(await photosOf(S.id)).filter(p=>p.ref===ref).forEach(p=>delPhoto(p.id));}
function roomScreen(m,rr,i){
 const r=S.rooms[i];const nm=nameOf(S,r.id);
 m.append(E('p',{},'Do everything in this room, then add the next one. Add as many radiators and windows as the room has.'));
 m.append(fieldsEl(roomHeadQs(),r,rr));
 m.append(photoRow('Other','Room photos','',r.id,'room'));
 if(r['Heating Emitter']==='Radiator'){
  if(!r.rads.length){const last=lastOf(S.rooms.flatMap(x=>x.rads),()=>true);const n=copyFrom(last,['Radiator Pipe Size (mm)','Pipework Route']);const ep=[].concat(S.A['Existing pipe size']||[]);if(!n['Radiator Pipe Size (mm)']&&ep.length===1&&ep[0]!=='Not sure'){n['Radiator Pipe Size (mm)']=ep[0];markAuto(n,'Radiator Pipe Size (mm)');}r.rads.push(n);}
  r.rads.forEach((x,k)=>{const c=E('div',{cls:'card'},E('h3',{},'Radiator '+(k+1)));c.append(fieldsEl(radQs,x,rr),photoRow('Radiators','Radiator '+(k+1)+' photos','',r.id,'radiator '+(k+1)));
   if(r.rads.length>1)c.append(E('button',{on:{click:()=>{r.rads.splice(k,1);save();rr();}}},'Remove this radiator'));m.append(c);});
  m.append(E('button',{cls:'p',style:'width:100%;margin-bottom:14px',on:{click:()=>{r.rads.push(copyFrom(lastOf(r.rads,()=>true),['Radiator Pipe Size (mm)','Pipework Route']));save();rr();}}},'+ Add another radiator (copies pipe size)'));
 }
 const lastW=()=>lastOf(S.rooms.flatMap(x=>x.wins),()=>true);
 r.wins.forEach((x,k)=>{const c=E('div',{cls:'card'},E('h3',{},'Window or glazed door '+(k+1)));c.append(fieldsEl(winAll(),x,rr));
  if(has(HOUSING)&&x['Trickle Vent']==='Yes')c.append(photoRow('Other','Trickle vent photos','',r.id,'window '+(k+1)+' trickle vent'));
  c.append(E('button',{on:{click:()=>{r.wins.splice(k,1);save();rr();}}},'Remove this one'));m.append(c);});
 m.append(E('button',{cls:'p',style:'width:100%;margin-bottom:14px',on:{click:()=>{r.wins.push(copyFrom(lastW(),['Glazing','Window Type']));save();rr();}}},'+ Add a window or glazed door (copies glazing)'));
 if(has(HOUSING)&&r['Undercut Needed']==='Yes')m.append(photoRow('Other','Door undercut photos','',r.id,'undercut'));
 if(S.rooms.length>1)m.append(E('button',{style:'margin-top:12px',on:{click:async()=>{await dropPhotos(r.id);S.rooms.splice(i,1);S.place='room:'+Math.max(0,i-1);save();draw();}}},'Remove this room'));
}
function naForm(m,rr,id){
 const t=(places().find(p=>p.id===id)||{}).title;let why='';
 const card=E('div',{cls:'card'},E('h3',{},'Why is this not applicable?'),E('p',{},'The office sees your reason, so say what you found.'));
 const inp=E('input',{type:'text',placeholder:'Reason (required)',on:{input:e=>{why=e.target.value;btn.disabled=why.trim().length<3;}}});
 const btn=E('button',{cls:'p',style:'width:100%;margin-top:10px',disabled:'1',on:{click:()=>{S.na[id]=why.trim();S.done[id]=false;S.naAsk=null;S.place=null;saveNow();draw();}}},'Confirm not applicable');
 card.append(E('div',{cls:'chips'},NA_REASONS.map(x=>E('button',{type:'button',on:{click:()=>{inp.value=x==='Other'?'':x;why=inp.value;btn.disabled=why.trim().length<3;inp.focus();}}},x))),inp,btn);
 m.append(card);
}
function placeScreen(m,rr){
 const id=S.place;const ph=(area,label,cap)=>photoRow(area,label,cap);
 if(S.naAsk===id&&!id.startsWith('room:'))return naForm(m,rr,id);
 const st=placeState(id);if(st==='done')m.append(E('div',{cls:'pill ok',style:'margin-bottom:10px'},'✓ Finished - add or change anything and press Done here again'));if(st==='na')m.append(E('div',{cls:'pill',style:'margin-bottom:10px'},'Marked not applicable: '+S.na[id]+' (press Done here if it is needed after all)'));
 if(id.startsWith('room:'))return roomScreen(m,rr,+id.slice(5));
 const sp=SVC_PLACES.find(p=>p.id===id);
 if(sp){m.append(fieldsEl(sp.qs(),S.A,rr));if(sp.photo)m.append(ph(sp.photo[0],sp.photo[1],sp.photo[2]));if(id==='s_cyl'||id==='s_heat'||id==='s_ctl'||id==='s_test')m.append(ph('Service','Extra photos (optional)','Additional Evidence Photo'));return;}
 if(id==='out'){
  if(has('Solar PV'))solarBlock(m,rr);
  if(has('Heat pump')){m.append(E('h3',{},'Heat pump outdoor unit'));optBlock(m,rr,'hp','Outdoor unit',hpOptQs,'Proposed Equipment Locations','Photos of this position');}
  if(has(HOUSING)){m.append(fieldsEl(housingOutQs,S.A,rr));['Front','Rear','Left','Right'].forEach(x=>m.append(ph('Roof','Photos: '+x+' elevation',x+' elevation')));}
  else m.append(ph('Other','Photos of the front and any access problems','Front of property'));
 }else if(id==='ev'){m.append(fieldsEl(evQs,S.A,rr));optBlock(m,rr,'ev','EV charger',evOptQs,'Proposed Equipment Locations','Photos of this charger position and cable route');}
 else if(id==='batt'){m.append(fieldsEl(batteryQs,S.A,rr));optBlock(m,rr,'batt','Battery',battOptQs,'Proposed Equipment Locations','Photos of this battery position');}
 else if(id==='cu'){m.append(fieldsEl(has(HOUSING)?housingCuQs:elecQs,S.A,rr),ph('Electrical','Photos: consumer unit, meter, main fuse and labels','Consumer unit and meter'));}
 else if(id==='plant'){m.append(fieldsEl(plantQs(),S.A,rr),ph('Existing Heating','Photos: boiler, cylinder, existing pipework','Boiler and cylinder'));}
 else if(id==='loft'){m.append(fieldsEl(loftQs(),S.A,rr),ph('Other','Loft photos','Loft'));}
 else if(id==='fin'){m.append(fieldsEl(finQs(),S.A,rr));if(!has(SERVICE))m.append(E('div',{cls:'q'},E('label',{},'Anything else the office should know?'),E('textarea',{rows:3,on:{input:e=>{S.A.SurveyorNotes=e.target.value;save();}}},S.A.SurveyorNotes||'')),ph('Other','Measured floor plan and any extra photos','Measured floor plan'));else m.append(ph('Service','Extra photos (optional)','Additional Evidence Photo'));
  if(has(SERVICE)||has(HOUSING))sigBlock(m);}
}
function sigBlock(m){
 const c=E('div',{cls:'card'},E('h3',{},(has(SERVICE)?'Engineer: ':'Surveyor: ')+((USER&&USER.name)||'')),E('p',{},'Sign here with your finger'));
 const cv=E('canvas',{cls:'sig',width:600,height:300});const ctx=cv.getContext('2d');ctx.lineWidth=5;ctx.lineCap='round';ctx.strokeStyle='#0d2518';
 if(S.A._sig){const im=new Image();im.onload=()=>ctx.drawImage(im,0,0,600,300);im.src=S.A._sig;}
 let down=false;const pos=e=>{const r=cv.getBoundingClientRect();return[(e.clientX-r.left)*600/r.width,(e.clientY-r.top)*300/r.height];};
 cv.onpointerdown=e=>{down=true;cv.setPointerCapture(e.pointerId);const[x,y]=pos(e);ctx.beginPath();ctx.moveTo(x,y);};
 cv.onpointermove=e=>{if(!down)return;const[x,y]=pos(e);ctx.lineTo(x,y);ctx.stroke();};
 cv.onpointerup=()=>{if(!down)return;down=false;S.A._sig=cv.toDataURL('image/png');save();};
 c.append(cv,E('button',{on:{click:()=>{ctx.clearRect(0,0,600,300);delete S.A._sig;save();}}},'Clear'));m.append(c);
}
const plantQs=()=>has(HOUSING)?housingPlantQs:hpQs.filter(f=>['Existing Heating Fuel','Existing heating and hot water','Secondary heating and fireplaces','Existing pipe size','Heating pipe route and drainage','Cylinder location and delivery access'].includes(f.k));
const loftQs=()=>has(HOUSING)?housingLoftQs:hpQs.filter(f=>f.k==='Loft and insulation');
const stdFinQs=()=>[F('BMGSurveyRequired','Does this need a BMG survey?','choice',YN,{optional:1}),F('G99Required','Is a G99 application needed?','choice',YNS,{optional:1,show:()=>has('Solar PV')||has('Battery')}),F('AdditionalCostsRequired','Any extra costs expected?','choice',YN,{optional:1}),F('AdditionalCostNotes','What extra costs?','text',null,{show:a=>a.AdditionalCostsRequired==='Yes',req:1})];
const finQs=()=>has(SERVICE)?svcFinQs:(has(HOUSING)?housingAdminQs:stdFinQs());
function solarBlock(m,rr){
 const A=S.A;m.append(E('h3',{},'Solar'),qEl(F('Mount','Where will the panels go?','choice',['On the roof','On the ground','Both']),A,rr));
 const roofOn=A.Mount==='On the roof'||A.Mount==='Both',groundOn=A.Mount==='On the ground'||A.Mount==='Both';
 if(roofOn){S.roofs.filter(r=>!r.ground).forEach((r,i)=>{const c=E('div',{cls:'card'},E('h3',{},nameOf(S,r.id)));c.append(fieldsEl(roofQs,r,rr));c.append(photoRow('Roof','Photos of this roof','',r.id,'roof'));
  c.append(E('button',{on:{click:async()=>{await dropPhotos(r.id);S.roofs.splice(S.roofs.indexOf(r),1);save();rr();}}},'Remove this roof'));m.append(c);});
  m.append(E('button',{cls:'p',style:'width:100%;margin-bottom:14px',on:{click:()=>{const last=S.roofs.filter(r=>!r.ground).pop();const n=copyFrom(last,['RoofType','PitchDegrees','Shading','Roof Condition']);if(!last&&S.A.BuildingStoreys){n['Scaffold Needed']=S.A.BuildingStoreys==='1'?'No':'Yes';markAuto(n,'Scaffold Needed');}else if(last&&last['Scaffold Needed']){n['Scaffold Needed']=last['Scaffold Needed'];markAuto(n,'Scaffold Needed');}S.roofs.push(n);save();rr();}}},S.roofs.some(r=>!r.ground)?'+ Add another roof (copies roof type, pitch, shading)':'+ Add a roof'));}
 if(groundOn){let g=S.roofs.find(r=>r.ground);if(!g){g={id:nid(),ground:1,RoofLabel:'Ground mount'};S.roofs.push(g);save();}const c=E('div',{cls:'card'},E('h3',{},'Ground-mounted system'));c.append(fieldsEl(groundQs,g,rr));c.append(photoRow('Roof','Photos of the ground area','',g.id,'ground area'));m.append(c);}
 if(A.Mount==='On the roof')S.roofs=S.roofs.filter(r=>!r.ground);if(A.Mount==='On the ground')S.roofs=S.roofs.filter(r=>r.ground);
 m.append(fieldsEl([F('Existing Solar System','Are there already solar panels?','choice',YN),F('Existing Inverter Details','Inverter make and size','text',null,{show:a=>a['Existing Solar System']==='Yes'})],A,rr));
}
function startScreen(m,rr){
 const box=E('div',{cls:'q'+(S._check&&!S.customerId&&!S.newCustomer?' miss':'')});box.append(E('label',{},'Who is the survey for?'));
 const sel=S.customerId?CUSTOMERS.find(c=>c.CustomerID===S.customerId):null;
 if(S.newCustomer){const nc=S.newCustomer;box.append(...['CustomerName:Name','AddressLine1:House number and street','Town:Town','Postcode:Postcode','Phone:Phone','Email:Email'].map(x=>{const[k,l]=x.split(':');return E('input',{type:'text',placeholder:l,value:nc[k]||'',style:'margin-bottom:8px',on:{input:e=>{nc[k]=e.target.value;S.cust=nc.CustomerName;save();}}});}),E('button',{on:{click:()=>{S.newCustomer=null;rr();}}},'Choose an existing customer instead'));}
 else if(sel){box.append(E('div',{cls:'card'},E('b',{},sel.CustomerName),E('div',{},[sel.AddressLine1,sel.Town,sel.Postcode].filter(Boolean).join(', ')),E('button',{on:{click:()=>{S.customerId=null;rr();}}},'Change')));}
 else{const inp=E('input',{type:'search',placeholder:'Search name or postcode'});const res=E('div');
  const upd=()=>{res.textContent='';const q=inp.value.toLowerCase();CUSTOMERS.filter(c=>!q||(c.CustomerName+' '+c.Postcode+' '+c.AddressLine1).toLowerCase().includes(q)).slice(0,8).forEach(c=>res.append(E('button',{style:'display:block;width:100%;text-align:left;margin-top:6px',on:{click:()=>{S.customerId=c.CustomerID;S.cust=c.CustomerName;save();rr();}}},c.CustomerName+' - '+[c.AddressLine1,c.Postcode].filter(Boolean).join(', '))));};
  inp.oninput=upd;box.append(inp,res,E('button',{cls:'p',style:'margin-top:10px;width:100%',on:{click:()=>{S.newCustomer={};rr();}}},'+ New customer'));upd();}
 m.append(box);
 m.append(qEl(F('types','What is being surveyed? (tap all that apply)','multi',['Solar PV','Battery','EV charger','Heat pump','Social housing',SERVICE],{fix:(n,x)=>x===SERVICE&&n.includes(SERVICE)?[SERVICE]:n.filter(y=>y!==SERVICE)}),S.A,rr));
 if(has(HOUSING))m.append(fieldsEl([F('Scheme or Landlord','Scheme or landlord','text'),F('Property Reference','Property reference','text')],S.A,rr));
}
function placeQs(id){
 const sp=SVC_PLACES.find(p=>p.id===id);if(sp)return [[sp.title,sp.qs(),S.A]];
 switch(id){
  case 'out':return has(HOUSING)?[['Outside',housingOutQs.filter(f=>!f.optional),S.A]]:[];
  case 'ev':return [['EV charger',evQs,S.A]].concat(S.opts.ev.map((o,i)=>['EV charger option '+(i+1),evOptQs,o]));
  case 'batt':return [['Battery',batteryQs,S.A]].concat(S.opts.batt.map((o,i)=>['Battery option '+(i+1),battOptQs,o]));
  case 'cu':return [['Consumer unit',has(HOUSING)?housingCuQs:elecQs,S.A]];
  case 'plant':return [['Boiler and cylinder',plantQs(),S.A]];
  case 'loft':return [['Loft',loftQs(),S.A]];
  case 'fin':return [['Finish off',finQs(),S.A]];
 }return [];
}
function todoList(){
 const todo=[];const chk=(name,fs,o)=>{const n=fs.filter(f=>shown(f,o)&&!answered(f,o)).length;if(n)todo.push({name,n});};
 if(!has(SERVICE))chk('At the front door',propQs(),S.A);
 places().forEach(p=>{
  if(placeNA(p.id))return;
  if(p.id==='rooms'){if(!S.rooms.length)todo.push({name:'Rooms - none added',n:1});S.rooms.forEach(r=>{const nm=nameOf(S,r.id);chk(nm,roomHeadQs(),r);if(r['Heating Emitter']==='Radiator'&&!r.rads.length)todo.push({name:nm+' - radiator details',n:1});r.rads.forEach((x,k)=>chk(nm+' - radiator '+(k+1),radQs,x));r.wins.forEach((x,k)=>chk(nm+' - window '+(k+1),winAll(),x));});return;}
  if(placeState(p.id)==='new'||placeState(p.id)==='prog')todo.push({name:p.title,n:0,notVisited:placeState(p.id)==='new'});
  placeQs(p.id).forEach(([n,fs,o])=>chk(n,fs,o));
  if(p.id==='out'&&has('Solar PV')){if(!S.A.Mount)todo.push({name:'Solar - roof or ground not chosen',n:1});S.roofs.forEach(r=>chk(nameOf(S,r.id),r.ground?groundQs:roofQs,r));}
  if(p.id==='out'&&has('Heat pump'))S.opts.hp.forEach((o,i)=>chk('Outdoor unit option '+(i+1),hpOptQs,o));
 });
 if((has(SERVICE)||has(HOUSING))&&!S.A._sig)todo.push({name:'Signature',n:0,text:'Signature not given'});
 return todo;
}
function photoGaps(ps){const g=[];const need=(area,label)=>{if(!ps.some(p=>p.area===area))g.push(label+': no photos yet');};
 if(has(SERVICE)){if(!ps.some(p=>p.caption==='Data Plate Photo'))g.push('Data plate: no photo yet');if(!ps.some(p=>p.caption==='Outdoor Unit Photo'))g.push('Outdoor unit: no photo yet');return g;}
 if(!placeNA('cu'))need('Electrical','Consumer unit and meter');if((has('Heat pump')||has(HOUSING))&&!placeNA('plant'))need('Existing Heating','Boiler and cylinder');
 S.roofs.forEach(r=>{if(!ps.some(p=>p.ref===r.id))g.push(nameOf(S,r.id)+': no photos yet');});
 S.rooms.forEach(r=>{if(!ps.some(p=>p.ref===r.id))g.push(nameOf(S,r.id)+': no photos yet');});
 ['batt','ev','hp'].forEach(k=>S.opts[k].forEach(o=>{if(!ps.some(p=>p.ref===o.id)&&(k!=='hp'||has('Heat pump'))&&!placeNA({batt:'batt',ev:'ev',hp:'out'}[k]))g.push(nameOf(S,o.id)+': no photos yet');}));
 return g;}
async function drawReview(){
 const m=$('main');if(S.step!=='review')return;m.textContent='';const{ps}=await counts();const sent=ps.filter(p=>p.sent).length;
 const todo=todoList(),photoNeed=photoGaps(ps);const open=todo.length||photoNeed.length;const naRows=places().filter(p=>placeNA(p.id)).map(p=>p.title+': '+S.na[p.id]);
 m.append(E('div',{cls:'card'},E('h3',{},'Before you send'),...(open?[...todo.map(t=>E('div',{cls:'row'},E('span',{},t.text?t.text:t.notVisited?t.name+' - not visited':t.n?t.name+' - '+t.n+' question'+(t.n>1?'s':'')+' not answered':t.name+' - not marked done'),E('span',{cls:'pill warn'},'to do'))),...photoNeed.map(t=>E('div',{cls:'row'},t,E('span',{cls:'pill warn'},'to do')))]:[E('div',{cls:'row'},'Everything is filled in',E('span',{cls:'pill ok'},'✓'))]),...naRows.map(t=>E('div',{cls:'row'},'Not applicable - '+t,E('span',{cls:'pill'},'office will see this')))));
 if(!S.submitted){m.append(E('p',{},ps.length+' photos saved on this phone.'),E('button',{cls:'p',style:'width:100%;font-size:20px',on:{click:async()=>{S.submitted=true;S.submittedAt=Date.now();await saveNow();kick();drawReview();}}},open?'Send anyway':'Send to the office'),open?E('p',{style:'opacity:.7'},'If you send with gaps, the office will see exactly what is missing.'):'');}
 else if(S.acked){m.append(E('div',{cls:'card ok',style:'background:#dff1cc'},E('h3',{},'✓ The office has it'),E('p',{},'All answers and '+ps.length+' photos have arrived.'),E('button',{cls:'p',on:{click:async()=>{S=null;home();}}},'Done')));}
 else{m.append(E('div',{cls:'card'},E('h3',{},'Sending...'),E('div',{},sent+' of '+ps.length+' photos sent'),E('p',{},navigator.onLine?(S._err&&S._err!=='not-configured'?'Trying again automatically.':''):'No signal. Everything is safe on this phone and will send by itself when you are back in signal. You can close the app.'),E('div',{},E('b',{},'Not finished yet - do not delete the app or clear Safari data.'))));}
}
/* ---------- start ---------- */
(async()=>{
 if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
 await ensureUser();
 CUSTOMERS=(await kvGet('customers'))||[];
 const cur=(await allSurveys()).filter(s=>!s.acked).sort((a,b)=>b.created-a.created)[0];
 if(cur){S=cur;draw();}else home();
 kick();
 api({action:'customers'}).then(async r=>{CUSTOMERS=r.customers;await kvSet('customers',CUSTOMERS);}).catch(()=>{});
 window.__gw={get S(){return S;},draw,home};
})();
