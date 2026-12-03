/* Gain compensation calculators (front end) v1.0.2
   (c) 2026 Gain Lawyers Pty Ltd. All rights reserved.
   Spec: "Gain compensation calculator - per-page spec for Joel" (2026-11-18).

   One script serves every calculator in the network.
     Calculator page:  <div id="gain-calc" data-calc="shoulder"></div>  -> that calculator, pre-opened.
     Hub page:         <div id="gain-calc"></div> plus a tile picker <nav id="gch-picker"> whose
                       tiles carry data-open="<slug>". A tile swaps the calculator into the same card
                       without changing the URL; "All calculators" swaps back.
   PAGES holds the per-calculator preset, fields and output options. Maths lives in the Lambda engine. */
(function(){
'use strict';

// ---- Config (single points to swap at deploy) ------------------------------
// ponytail: raw API Gateway URL until the api./calc. subdomain DNS move lands.
var API_URL=window.GAIN_CALC_API_URL||'https://pfa2vi6nsc.execute-api.ap-southeast-2.amazonaws.com/dev';
var EMAIL_GUIDE_ENABLED=window.GAIN_EMAIL_GUIDE_ENABLED===true;      // spec 1.8: OFF at launch
var EMAIL_GUIDE_ENDPOINT=window.GAIN_EMAIL_GUIDE_ENDPOINT||'';        // TBD: Lambda/SES or Webflow form
var PHONE_LABEL='1300 11 GAIN', PHONE_TEL='1300114246';

// ---- Option lists ----------------------------------------------------------
var CLAIM_TYPE_OPTS={CTP:'Motor vehicle accident (CTP)',PIPA:'Public place or medical negligence',WCRA:'Injury at work (WorkCover common law)',Hybrid:'Work injury where someone else is also at fault'};
// Free Claim Check flow slugs (see gain-free-claim-check README).
var CLAIM_CHECK_FLOW={CTP:'motor-vehicle',PIPA:'public-liability',WCRA:'workers-compensation',Hybrid:'workers-compensation'};
var BODY_OPTS=[['neck','Neck (including whiplash)'],['back','Back or spine'],['shoulder','Shoulder'],['upper','Arm, elbow, wrist, hand or fingers'],['hip','Hip or pelvis'],['lower','Leg, knee, ankle or foot'],['brain','Head or brain'],['organs','Internal organs'],['scarring','Scarring or burns'],['psych','Psychological injury']];

function severityOpts(ba){
  if(ba==='back')return[['soft_tissue','Soft tissue injury (no surgery, no nerve damage)'],['disc','Disc injury (with or without surgery)'],['spinal_cord','Spinal cord injury']];
  if(ba==='brain')return[['concussion','Concussion or minor head injury'],['moderate_tbi','Moderate traumatic brain injury'],['severe_tbi','Severe traumatic brain injury']];
  if(ba==='organs')return[['minor_organ','Minor (no surgery)'],['moderate_organ','Moderate (surgical repair)'],['severe_organ','Severe (organ loss)']];
  return[['recovered',"I've mostly recovered"],['ongoing','I still have ongoing pain or restriction'],['severe','It has severely affected my life']];
}

// ---- Field library (spec 1.3 / 1.4) -----------------------------------------
// type: select | number | date | checkbox. v(name) reads the current value (user input, else preset).
// engine: the name the Lambda engine reads, where it differs from the spec's field name.
function num(label,min,max,o){o=o||{};o.type='number';o.label=label;o.min=min;o.max=max;return o;}
function careOngoing(v){return v('careOngoing')===true;}
var FIELDS={
  claimType:{type:'select',label:'What kind of claim is this?',required:true,
    opts:function(v,cfg){return cfg.claimTypes.map(function(k){return[k,CLAIM_TYPE_OPTS[k]];});}},
  bodyArea:{type:'select',label:'Which part of your body is injured?',required:true,opts:function(){return BODY_OPTS;}},
  severity:{type:'select',label:'How badly is it affecting you?',required:true,
    show:function(v){return!!v('bodyArea');},opts:function(v){return severityOpts(v('bodyArea'));}},
  multipleAreas:{type:'select',label:'Any other body parts injured?',placeholder:false,
    help:'Only count injuries that are still affecting you.',
    opts:function(){return[['No','No, just the one'],['1','Yes, 1 other'],['2','Yes, 2 others'],['3+','Yes, 3 or more']];}},
  psychSeverity:{type:'select',label:'Any ongoing psych impact?',placeholder:false,
    help:'For example anxiety, depression, poor sleep, or fear of the activity that caused the injury.',
    show:function(v){return v('bodyArea')!=='psych';},
    opts:function(){return[['','No'],['mild','Yes, mild'],['moderate','Yes, moderate'],['severe','Yes, severe']];}},
  psychLevel:{type:'select',label:'How severe are your psychological symptoms?',required:true,engine:'psychSeverity',
    opts:function(){return[['mild','Mild'],['moderate','Moderate'],['severe','Severe']];}},
  accidentDate:{type:'date',label:'When did it happen?',required:true,maxYears:20},
  age:num('Your age at the accident',16,100,{required:true,integer:true}),
  nwe:num('Your net weekly earnings before the injury ($)',0,50000,{required:true,engine:'weeklyNet',help:'Your usual weekly take-home pay after tax. Enter 0 if you weren’t working.'}),
  weeksOffWork:num('How many weeks you couldn’t work',0,500,{engine:'weeksOff',help:'Include weeks on reduced hours or pay. Leave blank if none.'}),
  weeklyLossOngoing:num('Your weekly drop in income going forward, if any ($)',0,null,{maxField:'nwe',engine:'expectedWeeklyLoss',help:'Roughly what you used to earn each week, minus what you earn now. Leave blank if none.'}),
  careHoursPerWeek:num('Hours per week of unpaid care from family or friends',0,168,{help:'For example help with showering, cooking, cleaning or driving. Leave blank if none.'}),
  careWeeks:num('How many weeks that care has been going for',0,500),
  careOngoing:{type:'checkbox',label:'I still need that care'},
  careHoursOngoing:num('Hours per week of care you’ll still need',0,168,{show:careOngoing}),
  careYearsOngoing:num('How many more years you’ll need it for',0,50,{show:careOngoing}),
  pastSpecials:num('Medical and travel costs paid so far ($)',0,500000,{help:'Only what you paid yourself, not amounts Medicare or an insurer covered.'}),
  futSpecials:num('Expected future medical and travel costs ($)',0,500000),
  contribPercent:num('Any share of fault the other side might argue (%)',0,100,{help:'For example not wearing a seatbelt. Leave blank if none.'}),
  confidence:{type:'select',label:'How certain are you of these numbers?',required:true,
    opts:function(){return[['low','Not very, they’re rough guesses'],['medium','Fairly, I have a general idea'],['high','Very, I have good records']];}},
  dpi:num('Degree of permanent impairment (DPI) %',0,100,{required:true,help:'From a doctor’s assessment.'}),
  binauralPct:num('Binaural hearing loss %',0,100,{required:true,help:'From an ENT or audiologist report.'}),
  injuryDate:{type:'date',label:'When did the injury occur?',required:true,help:'Different thresholds apply to injuries before 2002.'},
  weeksSinceInjury:num('Weeks since your injury',0,520,{required:true,integer:true}),
  hasIndustrialInstrument:{type:'checkbox',label:'I’m covered by an award or enterprise agreement'},
  instrumentAmount:num('Weekly amount under your award or agreement ($)',0,50000,{show:function(v){return v('hasIndustrialInstrument')===true;}}),
  wpDpi:num('Degree of permanent impairment (DPI) %, if assessed',0,100,{help:'Leave blank if you haven’t been assessed yet.'})
};
var DEFAULTS={multipleAreas:'No',psychSeverity:'',careOngoing:false,hasIndustrialInstrument:false};

// ---- Calculators (spec section 2) -------------------------------------------
var INJURY=['claimType','severity','multipleAreas','psychSeverity'];
var FULL=['#Your injury','bodyArea','severity','multipleAreas','psychSeverity','accidentDate','age',
  '#Work and income','nwe','weeksOffWork','weeklyLossOngoing',
  '#Care','careHoursPerWeek','careWeeks','careOngoing','careHoursOngoing','careYearsOngoing',
  '#Expenses and other details','pastSpecials','futSpecials','contribPercent','confidence'];
var NO_CARE=FULL.filter(function(f){return!/^care|^#Care/.test(f);});
var GD_NOTE='This is general damages (pain and suffering) only. Economic loss, care, out-of-pocket expenses and interest are assessed separately and come on top.';
var CLA=['CTP','PIPA','WCRA'];
function extend(c,extra){for(var k in extra)c[k]=extra[k];return c;}
function gd(title,preset,extra){
  return extend({kind:'modules',modules:['gd'],preset:preset,fields:INJURY,claimTypes:CLA,pointEstimate:true,title:title,notes:[GD_NOTE]},extra);
}
function full(title,preset,extra){
  return extend({kind:'modules',modules:['gd','el','care'],preset:preset,fields:FULL,pointEstimate:true,title:title,meta:'About 3 minutes'},extra);
}

var PAGES={
  'personal-injury':full('Estimate your whole claim',{},{fields:['#Your claim','claimType'].concat(FULL.slice(1)),claimTypes:['CTP','PIPA','Hybrid']}),
  'pain-and-suffering':gd('Estimate your pain and suffering',{},{fields:['claimType','bodyArea','severity','multipleAreas','psychSeverity']}),
  'ctp':full('Estimate your car accident claim',{claimType:'CTP'}),
  'medical-negligence':full('Estimate your medical negligence claim',{claimType:'PIPA'},{flow:'medical-negligence'}),
  'psychological-injury':gd('Estimate your psychological injury claim',{bodyArea:'psych',forceRangeOnly:true},
    {fields:['claimType','severity','psychLevel'],pointEstimate:false,
     notes:['Psychological injuries carry inherent valuation uncertainty, so this shows a wider range.',GD_NOTE]}),
  'shoulder':gd('Estimate your shoulder injury claim',{bodyArea:'shoulder'}),
  'knee':gd('Estimate your knee injury claim',{bodyArea:'lower'},
    {notes:['Knee injuries are valued against the lower limb category in Schedule 3 of the Civil Liability Regulation 2025.',GD_NOTE]}),
  'neck':gd('Estimate your neck injury claim',{bodyArea:'neck'},
    {notes:['This calculator includes whiplash and other neck injuries.',GD_NOTE]}),
  'finger':gd('Estimate your finger injury claim',{bodyArea:'upper'},
    {notes:['Finger injuries are valued against the upper limb category in Schedule 3.',GD_NOTE]}),
  'wrist':gd('Estimate your wrist injury claim',{bodyArea:'upper'},
    {notes:['Includes carpal tunnel syndrome, valued against the upper limb category.',GD_NOTE]}),
  // ponytail: engine has no "eye" body area yet (spec 1.12); organs/moderate stands in until it does.
  'eye':gd('Estimate your eye injury claim',{bodyArea:'organs',severity:'moderate_organ'},
    {fields:['claimType','multipleAreas','psychSeverity'],
     notes:['Eye injuries need a specialist assessment. Until a dedicated eye category is added, this uses the internal organ (moderate) range as a guide.',GD_NOTE]}),
  'ankle':gd('Estimate your ankle injury claim',{bodyArea:'lower'},
    {notes:['Ankle injuries are valued against the lower limb category in Schedule 3 of the Civil Liability Regulation 2025.',GD_NOTE]}),
  'nerve-damage':gd('Estimate your nerve damage claim',{forceRangeOnly:true},
    {fields:['claimType','bodyArea','severity'],pointEstimate:false,
     help:{bodyArea:'Nerve damage is valued against the body part affected, under Division 16 of Schedule 3.'}}),
  'brain-injury':gd('Estimate your brain injury claim',{bodyArea:'brain',forceRangeOnly:true},
    {fields:['claimType','severity'],pointEstimate:false,
     notes:[function(i){return i.severity==='severe_tbi'?'Severe brain injury claims usually also involve catastrophic care costs, which aren’t included in this estimate.':'';},GD_NOTE]}),
  'future-economic-loss':{kind:'modules',modules:['el'],preset:{},fields:['age','nwe','weeksOffWork','weeklyLossOngoing','confidence'],pointEstimate:true,
    title:'Estimate your future loss of earnings',
    notes:['This covers loss of earnings and super only. Pain and suffering, care and expenses are assessed separately.']},
  'weekly-payments':{kind:'wp',endpoint:'/calculate/wp',claimType:'WCRA',fields:['nwe','weeksSinceInjury','hasIndustrialInstrument','instrumentAmount','wpDpi'],
    title:'Work out your weekly WorkCover payments'},
  'work-injury-damages':full('Estimate your work injury damages',{claimType:'WCRA'},{modules:['gd','el'],fields:NO_CARE,
    notes:['Gratuitous care (unpaid help from family or friends) isn’t awarded in a WorkCover common law claim.']}),
  'permanent-impairment':{kind:'pi',endpoint:'/calculate/pi',claimType:'WCRA',fields:['dpi'],title:'Work out your permanent impairment lump sum',
    notes:['The statutory lump sum is separate from any common law damages claim.']},
  'hearing-loss':{kind:'hearing',endpoint:'/calculate/pi',claimType:'WCRA',fields:['binauralPct','injuryDate'],title:'Work out your hearing loss lump sum',
    notes:['The binaural percentage to DPI conversion is approximate. Actual DPI must be assessed by an ENT or audiologist.']}
};

// ---- Helpers ----------------------------------------------------------------
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function fmt(n){return '$'+Math.round(n).toLocaleString('en-AU');}
function fmt2(n){return '$'+Number(n).toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2});}
function fmtR(lo,hi){return Math.round(lo)===Math.round(hi)?fmt(lo):fmt(lo)+' – '+fmt(hi);}
function today(){return new Date().toISOString().slice(0,10);}

// Bottom edge of the site's sticky header (whatever fixed/sticky element covers the top centre).
function headerBottom(){
  var els=document.elementsFromPoint(innerWidth/2,1);
  for(var i=0;i<els.length;i++){var p=getComputedStyle(els[i]).position;if(p==='fixed'||p==='sticky')return els[i].getBoundingClientRect().bottom+16;}
  return 16;
}
// Scroll only when el is hidden, and only far enough to show it below the sticky header.
// toTop: jump so el's top is visible (opening/closing a calculator). Otherwise ease el fully into view.
function reveal(el,toTop){
  if(!el)return;
  var r=el.getBoundingClientRect(),top=headerBottom(),y=null;
  if(r.top<top||(toTop&&r.top>innerHeight-120))y=r.top-top;
  else if(!toTop&&r.bottom>innerHeight)y=Math.min(r.top-top,r.bottom-innerHeight+24);
  if(y!==null)window.scrollTo({top:window.scrollY+y,behavior:toTop?'auto':'smooth'});
}

var root,picker,cfg,calcType,state,errors,banner,blocked,loading,started,result,failure;

function track(name,props){
  var p={event:name,page_url:location.href,calculator_type:calcType};
  for(var k in props)p[k]=props[k];
  (window.dataLayer=window.dataLayer||[]).push(p);
}

function v(name){var s=state[name];return s!==''&&s!=null?s:(cfg.preset||{})[name];}
function shown(f){var d=FIELDS[f];return!d.show||d.show(v,cfg);}
function fieldList(){return cfg.fields.filter(function(f){return f.charAt(0)!=='#'&&shown(f);});}

// Typed values the user entered, keyed by spec field name.
function inputs(){
  var o={};
  fieldList().forEach(function(f){
    var d=FIELDS[f],s=state[f];
    if(d.type==='checkbox')o[f]=s===true;
    else if(s!==''&&s!=null)o[f]=d.type==='number'?parseFloat(s):s;
  });
  return o;
}
function merged(){var o={},k,i=inputs();for(k in cfg.preset)o[k]=cfg.preset[k];for(k in i)o[k]=i[k];return o;}

// Spec field names -> the names the deployed engine reads.
function engineInputs(){
  var i=inputs(),o={};
  for(var f in i)o[FIELDS[f].engine||f]=i[f];
  if(cfg.modules.indexOf('el')>-1)o.workSituation=(i.weeklyLossOngoing||0)>0?'reduced_capacity':'recovered';
  return o;
}

function payload(){
  var i=inputs();
  if(cfg.kind==='modules')return{modules:cfg.modules,preset:cfg.preset,inputs:engineInputs()};
  if(cfg.kind==='pi')return{dpi:i.dpi};
  if(cfg.kind==='hearing')return{binauralPct:i.binauralPct,injuryDate:i.injuryDate};
  return{nwe:i.nwe,hasIndustrialInstrument:i.hasIndustrialInstrument,instrumentAmount:i.instrumentAmount||0,dpiLikelyAbove15:(i.wpDpi||0)>15};
}

function validate(){
  var e={};
  fieldList().forEach(function(f){
    var d=FIELDS[f],s=state[f];
    if(d.type==='checkbox')return;
    if(s===''||s==null){if(d.required)e[f]='Please answer this question';return;}
    if(d.type==='number'){
      var n=Number(String(s).replace(/[$,\s%]/g,'')),max=d.maxField?parseFloat(state[d.maxField]):d.max;
      if(isNaN(n))e[f]='Please enter a number';
      else if(d.integer&&n%1)e[f]='Please enter a whole number';
      else if(d.maxField&&!isNaN(max)&&n>max)e[f]='This can’t be more than your weekly earnings';
      else if(n<d.min||(!d.maxField&&n>d.max))e[f]='Please enter a number between '+d.min+' and '+d.max;
      else state[f]=String(n);
    }else if(d.type==='date'){
      var t=new Date(s);
      if(isNaN(t.getTime()))e[f]='Please enter a valid date';
      else if(s>today())e[f]='The date can’t be in the future';
      else if(d.maxYears&&(Date.now()-t)/31557600000>d.maxYears)e[f]='Please enter a date within the last '+d.maxYears+' years';
    }
  });
  return e;
}

// ---- Render: form -----------------------------------------------------------
function fieldHtml(f){
  if(f.charAt(0)==='#')return '<p class="gcp-sec">'+esc(f.slice(1))+'</p>';
  if(!shown(f))return '';
  var d=FIELDS[f],id='gcp-'+f,err=errors[f],help=(cfg.help||{})[f]||d.help,html;
  if(d.type==='checkbox'){
    return '<div class="gcp-fg"><label class="gcp-check"><input type="checkbox" id="'+id+'" data-name="'+f+'"'+(state[f]===true?' checked':'')+'><span>'+esc(d.label)+'</span></label></div>';
  }
  html='<div class="gcp-fg'+(err?' gcp-fg-err':'')+'">'+
    '<label class="gcp-label" for="'+id+'">'+esc(d.label)+(d.required?'':' <span class="gcp-opt">(optional)</span>')+'</label>'+
    (help?'<p class="gcp-help">'+esc(help)+'</p>':'');
  var attrs=' class="gcp-input'+(d.type==='select'?'':' gcp-narrow')+'" id="'+id+'" data-name="'+f+'"'+(err?' aria-invalid="true"':'');
  if(d.type==='select'){
    html+='<select'+attrs+'>';
    if(d.placeholder!==false)html+='<option value="">Select…</option>';
    d.opts(v,cfg).forEach(function(o){html+='<option value="'+esc(o[0])+'"'+(state[f]===o[0]?' selected':'')+'>'+esc(o[1])+'</option>';});
    html+='</select>';
  }else if(d.type==='date'){
    html+='<input type="date"'+attrs+' max="'+today()+'" value="'+esc(state[f])+'">';
  }else{
    html+='<input type="text" inputmode="decimal" autocomplete="off"'+attrs+' value="'+esc(state[f])+'">';
  }
  return html+(err?'<p class="gcp-err">'+esc(err)+'</p>':'')+'</div>';
}

function formHtml(){
  return '<form class="gcp-form" novalidate>'+
    (banner?'<div class="gcp-banner" role="alert">'+esc(banner)+'</div>':'')+
    cfg.fields.map(fieldHtml).join('')+
    '<button type="button" class="gcp-btn" data-act="calc"'+(loading||blocked?' disabled':'')+'>'+(loading?'Calculating…':'Calculate my estimate')+'</button>'+
    '</form>';
}

// ---- Render: results --------------------------------------------------------
function row(label,lo,hi,sub,why){return{label:label,lo:lo,hi:hi==null?lo:hi,sub:sub,why:why};}

function modulesView(r){
  var m=r.modules,i=merged(),rows=[],c=r.combined,lo=0,hi=0;
  if(m.gd)rows.push(row('General damages (pain and suffering)',m.gd.dollars.low,m.gd.dollars.high,
    'Injury scale value '+m.gd.isv.low+'–'+m.gd.isv.high,'Your answers put this injury below the minimum injury scale value, so no general damages are payable.'));
  if(m.el){
    var noWeeks='You didn’t enter any weeks off work.',noLoss='You didn’t enter an ongoing drop in weekly income.';
    rows.push(row('Past loss of earnings',m.el.pastEcon,null,null,noWeeks));
    rows.push(row('Past loss of super',m.el.pastSuper,null,null,noWeeks));
    rows.push(row('Future loss of earning capacity',m.el.fel.low,m.el.fel.high,
      m.el.fel.high?fmt(m.el.ongoingLoss.low)+' a week over '+m.el.yearsToRetirement+' years to retirement':null,noLoss));
    rows.push(row('Future loss of super',m.el.futSuper.low,m.el.futSuper.high,null,noLoss));
  }
  if(m.care){
    var careWhy=m.care.thresholdMet===false&&i.careHoursPerWeek?'Care is only claimable if it’s at least 6 hours a week for at least 6 months.':null;
    rows.push(row('Past care',m.care.pastCare,null,null,careWhy||'You didn’t enter any past care.'));
    rows.push(row('Future care',m.care.futCare,null,null,careWhy||'You didn’t say you still need care.'));
  }
  if(c){
    rows.push(row('Medical and travel expenses',c.pastSpecials+c.futureSpecials,null,null,'You didn’t enter any expenses.'));
    rows.push(row('Interest on past losses',c.interest,null,null,'Interest only applies to past losses once the accident is more than a year old.'));
  }
  rows.forEach(function(x){lo+=x.lo;hi+=x.hi;});
  return{low:c?c.low:lo,high:c?c.high:hi,rows:rows,label:'Estimated total',adjusted:!!c,fy:(m.gd&&m.gd.fy)||(r.rates&&r.rates.fy)};
}

function piView(r){
  var rows=[row('Base lump sum',r.base,null,'216.15 × QOTE ('+fmt2(r.qote)+') × '+r.dpi+'/100'),
    row('Additional lump sum',r.additional,null,r.graduatedMultiplier?r.graduatedMultiplier+' × QOTE (DPI 30% or more)':null,'Only payable when your DPI is 30% or more.')],
    out={low:r.total,high:r.total,rows:rows,label:'Estimated lump sum',single:true};
  if(cfg.kind==='hearing'){
    rows.unshift(row('Estimated DPI from '+r.binauralPct+'% binaural loss',null,null,r.estimatedDpi+'%'));
    if(!r.meetsThreshold)out.below='Your binaural loss is below the '+r.thresholdApplied+'% threshold for '+(r.pre2002?'injuries before 2002':'injuries from 2002')+', so a lump sum may not be payable. Get advice, as hearing assessments can change.';
  }
  return out;
}

function wpView(r){
  var w=parseFloat(state.weeksSinceInjury)||0,ph=w<=26?r.phase1:w<=104?r.phase2:r.phase3,now=ph.weekly,p3=r.phase3.weekly;
  var rows=[row('Weeks 1–26',r.phase1.weekly,null,r.phase1.formula),row('Weeks 27–104',r.phase2.weekly,null,r.phase2.formula),
    p3!=null?row('Weeks 105–260',p3,null,r.phase3.formula):row('Weeks 105–260',null,null,'Statutory single pension rate')];
  var next=w<=26?'From week 27 your payment steps down to '+fmt(r.phase2.weekly)+' a week.':
    w<=104?(p3!=null?'From week 105 it continues at '+fmt(p3)+' a week while your DPI is likely to be over 15%.':'After 2 years it falls to the statutory single pension rate unless your DPI is likely to be over 15%.'):
    'Weekly payments stop at 5 years or when the total reaches '+fmt(r.cumulativeMax)+'.';
  return{low:now||0,high:now||0,rows:rows,label:'Your weekly payment now',single:true,perWeek:true,noRate:now==null,next:next,
    extra:'Projected total weekly payments: '+fmt(r.projectedTotal)+(r.cappedAtMax?' (the statutory maximum)':'')+'.'};
}

function view(r){return cfg.kind==='modules'?modulesView(r):cfg.kind==='wp'?wpView(r):piView(r);}

function bridgeHref(r){
  var i=merged(),ct=r.claimType||cfg.claimType||i.claimType,q=[],m=r.modules||{},flow=cfg.flow||CLAIM_CHECK_FLOW[ct];
  if(i.bodyArea)q.push('injury='+encodeURIComponent(i.bodyArea));
  if(i.severity)q.push('severity='+encodeURIComponent(i.severity));
  q.push('from=calculator');
  if(m.gd&&m.gd.isv){q.push('isv_low='+m.gd.isv.low);q.push('isv_high='+m.gd.isv.high);}
  return '/free-claim-check'+(flow?'/'+flow:'')+'?'+q.join('&');
}

function resultHtml(r){
  var x=view(r),i=merged(),html='<section class="gcp-result" aria-live="polite"><div class="gcp-hero"><p class="gcp-hero-l">'+esc(x.label)+'</p>';
  if(x.below)html+='<p class="gcp-hero-n">Below threshold</p>';
  else if(x.noRate)html+='<p class="gcp-hero-n">Pension rate</p>';
  else if(x.single||Math.round(x.low)===Math.round(x.high))html+='<p class="gcp-hero-n">'+fmt(x.low)+(x.perWeek?'<span class="gcp-hero-u"> a week</span>':'')+'</p>';
  else if(cfg.pointEstimate)html+='<p class="gcp-hero-n">'+fmt((x.low+x.high)/2)+'</p><p class="gcp-hero-r">Range: '+fmtR(x.low,x.high)+'</p>';
  else html+='<p class="gcp-hero-n">'+fmtR(x.low,x.high)+'</p>';
  html+='</div>';
  (cfg.notes||[]).forEach(function(n){var t=typeof n==='function'?n(i):n;if(t)html+='<p class="gcp-note">'+esc(t)+'</p>';});
  if(x.below)html+='<div class="gcp-warn">'+esc(x.below)+'</div>';
  if(x.next)html+='<p class="gcp-note"><strong>What happens next:</strong> '+esc(x.next)+'</p>';
  html+='<ul class="gcp-heads">';
  x.rows.forEach(function(h){
    if(h.lo!=null&&!Math.round(h.hi)&&h.why){html+='<li class="gcp-head-zero"><span>'+esc(h.label)+' <span class="gcp-tip" tabindex="0" title="'+esc(h.why)+'" aria-label="'+esc(h.why)+'">?</span></span><span>Not included</span></li>';return;}
    var val=h.lo==null?h.sub:fmtR(h.lo,h.hi)+(x.perWeek?' a week':''),sub=h.lo==null?'':h.sub;
    html+='<li><span>'+esc(h.label)+(sub?'<small>'+esc(sub)+'</small>':'')+'</span><span>'+esc(val)+'</span></li>';
  });
  html+='</ul>';
  if(x.adjusted)html+='<p class="gcp-method">The total is adjusted for how certain you are of your numbers and any share of fault, so it won’t equal the sum of the lines above.</p>';
  if(x.extra)html+='<p class="gcp-method">'+esc(x.extra)+'</p>';
  var fy=x.fy||'2026-27';  // spec 1.6 wording; the notice year is the first year of the figures used
  html+='<p class="gcp-method">Based on '+esc(fy)+' Queensland figures from the Civil Liability Indexation Notice '+esc(fy.slice(0,4))+' and WorkSafe QLD.</p>';
  (r.warnings||[]).forEach(function(w){html+='<div class="gcp-warn">'+esc(w.message)+'</div>';});
  html+='<div class="gcp-bridge"><p>An estimate assumes your claim succeeds. The Free Claim Check tells you whether it’s likely to.</p>'+
    '<a class="gcp-btn gcp-btn-bridge" data-act="bridge" href="'+esc(bridgeHref(r))+'">Check my claim →</a></div>';
  if(EMAIL_GUIDE_ENABLED){
    var injury=(BODY_OPTS.filter(function(o){return o[0]===i.bodyArea;})[0]||['','injury'])[1].toLowerCase();
    html+='<form class="gcp-email" novalidate><label class="gcp-label" for="gcp-email">Email me a guide to '+esc(injury)+' claims, with this estimate attached</label>'+
      '<div class="gcp-email-row"><input class="gcp-input" id="gcp-email" type="email" required autocomplete="email" placeholder="you@example.com">'+
      '<button type="button" class="gcp-btn" data-act="email">Send me the guide</button></div><p class="gcp-email-msg" aria-live="polite"></p></form>';
  }
  html+='<p class="gcp-disclaimer">This estimate is a general indication only and does not constitute legal advice. The actual value of a claim depends on evidence a calculator cannot see.</p>'+
    '<a class="gcp-phone" href="tel:'+PHONE_TEL+'">Call Gain Lawyers – '+PHONE_LABEL+'</a>';
  return html+'</section>';
}

function failureHtml(){
  return '<section class="gcp-result"><div class="gcp-banner" role="alert">Something went wrong. Please try again, or call us on <a href="tel:'+PHONE_TEL+'">'+PHONE_LABEL+'</a>.</div>'+
    '<button type="button" class="gcp-btn" data-act="retry">Try again</button></section>';
}

function render(){
  root.innerHTML=(picker?'<button type="button" class="gcc-change gcp-back" data-act="back">← All calculators</button>':'')+
    '<div class="gain-calc-page">'+
    '<p class="gcp-meta">'+esc(cfg.meta||'About 30 seconds')+'</p>'+
    '<h2 class="gcp-title">'+esc(cfg.title)+'</h2>'+
    formHtml()+(failure?failureHtml():result?resultHtml(result):'')+'</div>';
}

// ---- Engine call ------------------------------------------------------------
function submit(){
  errors=validate();
  if(Object.keys(errors).length){render();var bad=root.querySelector('[aria-invalid]');if(bad)bad.focus();return;}
  loading=true;banner=null;failure=null;render();
  var status=0;
  fetch(API_URL+(cfg.endpoint||'/calculate/modules'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload())})
    .then(function(res){status=res.status;return res.json().catch(function(){return{};});})
    .then(function(data){
      loading=false;
      if(status===200&&data.success){
        result=data.result;var x=view(result);
        track('calculator_completed',{result_low:Math.round(x.low),result_high:Math.round(x.high),claim_type:result.claimType||cfg.claimType||null});
      }else if(status===400){
        banner=data.error||'Please check your answers.';blocked=true;result=null;
        track('calculator_error',{error_code:400,error_message:banner});
      }else{
        failure=true;result=null;
        track('calculator_error',{error_code:status||500,error_message:data.error||'Server error'});
      }
      render();
      reveal(root.querySelector('.gcp-result .gcp-hero,.gcp-banner'));
    })
    .catch(function(err){
      loading=false;failure=true;result=null;
      track('calculator_error',{error_code:'network',error_message:String(err&&err.message||err)});
      render();
    });
}

function sendEmailGuide(form){
  var input=form.querySelector('input[type=email]'),msg=form.querySelector('.gcp-email-msg');
  if(!input.checkValidity()){msg.textContent='Please enter a valid email address.';return;}
  var x=view(result),i=merged();
  track('email_guide_requested',{injury_type:i.bodyArea||''});
  if(!EMAIL_GUIDE_ENDPOINT){msg.textContent='Thanks, your guide is on its way.';return;}
  fetch(EMAIL_GUIDE_ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    email:input.value,injuryType:i.bodyArea||'',resultLow:Math.round(x.low),resultHigh:Math.round(x.high),calculatorPage:location.pathname
  })}).then(function(res){msg.textContent=res.ok?'Thanks, your guide is on its way.':'Sorry, that didn’t send. Please try again.';})
    .catch(function(){msg.textContent='Sorry, that didn’t send. Please try again.';});
}

// ---- Open / close -----------------------------------------------------------
function open(slug){
  cfg=PAGES[slug];
  if(!cfg){console.warn('Gain calculator: unknown calculator "'+slug+'"');return false;}
  calcType=slug;state={};errors={};banner=null;blocked=false;loading=false;started=false;result=null;failure=null;
  cfg.fields.forEach(function(f){if(FIELDS[f])state[f]=DEFAULTS[f]!=null?DEFAULTS[f]:'';});
  render();
  track('calculator_viewed',{});
  return true;
}
function close(){
  cfg=null;root.innerHTML='';
  if(picker){picker.hidden=false;reveal(picker,true);}
}

// ---- Events (delegated once on root) ---------------------------------------
// Selects and checkboxes can show or hide other fields, so they re-render. Text and date
// inputs only update state; re-rendering on blur would swallow a click on the button.
function onInput(e){var t=e.target,n=t.getAttribute('data-name');if(n&&t.type!=='checkbox'&&t.tagName!=='SELECT')state[n]=t.value;}
function onChange(e){
  var t=e.target,name=t.getAttribute('data-name');if(!name)return;
  state[name]=t.type==='checkbox'?t.checked:t.value;
  if(name==='bodyArea')state.severity='';
  delete errors[name];
  var stale=banner||blocked||result||failure;
  banner=null;blocked=false;result=null;failure=null;
  if(t.tagName==='SELECT'||t.type==='checkbox'){
    render();var el=root.querySelector('[data-name="'+name+'"]');if(el)el.focus();return;
  }
  var fg=t.closest('.gcp-fg');
  if(fg){fg.classList.remove('gcp-fg-err');var p=fg.querySelector('.gcp-err');if(p)p.remove();t.removeAttribute('aria-invalid');}
  if(stale){
    var b=root.querySelector('.gcp-form .gcp-banner');if(b)b.remove();
    var r=root.querySelector('.gcp-result');if(r)r.remove();
    var btn=root.querySelector('[data-act="calc"]');if(btn)btn.disabled=false;
  }
}
function onFirstTouch(e){
  if(started||!e.target.getAttribute('data-name'))return;
  started=true;track('calculator_started',{});
}

function init(){
  root=document.getElementById('gain-calc');
  if(!root)return;
  picker=document.getElementById('gch-picker');
  root.addEventListener('input',onInput);
  root.addEventListener('change',onChange);
  root.addEventListener('focusin',onFirstTouch);
  // Click handlers, not form submit: Webflow's Designer preview iframe blocks form submission.
  root.addEventListener('submit',function(e){e.preventDefault();});
  root.addEventListener('click',function(e){
    var a=e.target.closest&&e.target.closest('[data-act]');if(!a)return;
    var act=a.getAttribute('data-act');
    if(act==='calc'){if(!loading&&!blocked)submit();}
    else if(act==='email')sendEmailGuide(a.closest('form'));
    else if(act==='retry')submit();
    else if(act==='back')close();
    else if(act==='bridge')track('claim_check_started_from_calculator',{claim_type:(result&&result.claimType)||cfg.claimType||null,injury_type:merged().bodyArea||''});
  });
  if(picker){
    picker.addEventListener('click',function(e){
      var t=e.target.closest&&e.target.closest('[data-open]');if(!t)return;
      e.preventDefault();
      if(open(t.getAttribute('data-open'))){picker.hidden=true;reveal(root,true);}
    });
  }
  var slug=root.getAttribute('data-calc');
  if(slug)open(slug);
}

if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
