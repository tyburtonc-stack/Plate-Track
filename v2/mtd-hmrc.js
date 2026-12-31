// PlateTrack v2 — HMRC Making Tax Digital connection (sandbox by default).
// Talks to workers/hmrc. Tokens stay on the server. Fraud-prevention data is collected here
// and completed by the worker (public IP, port, vendor hops).
(function(){
  var WORKER=(function(){
    try{return localStorage.getItem('pt_hmrc_worker')||'https://platetrack-hmrc.tyburtonc.workers.dev';}catch(e){
      return 'https://platetrack-hmrc.tyburtonc.workers.dev';
    }
  })();
  window.MTD_HMRC=window.MTD_HMRC||{connected:false};
  var skipRefresh=false;

  function signedIn(){return typeof SUPA_SESSION!=='undefined'&&SUPA_SESSION&&SUPA_SESSION.access_token;}
  function money2(n){return (Math.round(Number(n||0)*100)/100).toFixed(2);}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}

  function deviceId(){
    try{
      var id=localStorage.getItem('pt_mtd_device_id');
      if(id&&/^[0-9a-f-]{36}$/i.test(id))return id;
      id=(crypto.randomUUID&&crypto.randomUUID())||'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){
        var r=Math.random()*16|0;return (c==='x'?r:(r&3|8)).toString(16);
      });
      localStorage.setItem('pt_mtd_device_id',id);
      return id;
    }catch(e){return '';}
  }

  function fraudPayload(){
    var screens=[];
    try{
      screens=[{
        width:screen.width,height:screen.height,
        scalingFactor:window.devicePixelRatio||1,
        colourDepth:screen.colorDepth||24
      }];
    }catch(e){}
    return {
      deviceId:deviceId(),
      userAgent:navigator.userAgent||'',
      timezoneOffsetMinutes:-(new Date().getTimezoneOffset()),
      screens:screens,
      window:{width:window.innerWidth||document.documentElement.clientWidth,height:window.innerHeight||document.documentElement.clientHeight}
    };
  }

  function api(path,body){
    if(!signedIn())return Promise.reject(new Error('Sign in to PlateTrack first.'));
    return fetch(WORKER.replace(/\/$/,'')+path,{
      method:'POST',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+SUPA_SESSION.access_token},
      body:JSON.stringify(Object.assign({fraud:fraudPayload()},body||{}))
    }).then(function(r){
      return r.json().catch(function(){return {};}).then(function(d){
        if(!r.ok){var err=new Error(d.error||('HMRC request failed ('+r.status+')'));err.status=r.status;err.detail=d;throw err;}
        return d;
      });
    }).catch(function(e){
      if(e&&e.status)throw e;
      throw new Error('Could not reach the HMRC server. It may not be deployed yet.');
    });
  }

  function setCard(html){
    var box=document.getElementById('mtdHmrc');
    if(box)box.innerHTML='<div class="mtd-h">HMRC connection</div>'+html;
  }
  function setYearEnd(html){
    var box=document.getElementById('mtdYearEnd');
    if(box)box.innerHTML='<div class="mtd-h">End of year</div>'+html;
  }

  function renderDisconnected(msg){
    var html='';
    if(!signedIn())html='<div class="mtd-note">Sign in to PlateTrack, then connect your HMRC account. Quarterly figures still work offline, with the Sent tick.</div>';
    else html='<div class="mtd-note">Connect to HMRC to send quarterly updates from these figures. This build talks to HMRC\'s sandbox (test accounts only) until production access is granted.</div>'
      +'<div class="mtd-hmrc-row"><button type="button" class="mtd-hmrc-btn" data-hmrc="connect">Connect to HMRC</button></div>';
    if(msg)html+='<div class="mtd-warn">'+esc(msg)+'</div>';
    setCard(html);
    setYearEnd('<div class="mtd-note">Connect to HMRC to work out the tax calculation and send the tax return for this year.</div>');
  }

  function renderNeedNino(){
    setCard('<div class="mtd-note">HMRC is connected. Enter the National Insurance number for this account so PlateTrack can load the business and obligations.</div>'
      +'<input class="mtd-hmrc-in" id="mtdNino" maxlength="13" placeholder="National Insurance number" autocomplete="off">'
      +'<div class="mtd-hmrc-row"><button type="button" class="mtd-hmrc-btn" data-hmrc="nino">Save</button>'
      +'<button type="button" class="mtd-hmrc-btn sec" data-hmrc="disconnect">Disconnect</button></div>');
  }

  function lastReceipt(kind,taxYear){
    var list=(window.MTD_HMRC.submissions||[]);
    for(var i=0;i<list.length;i++){
      if(list[i].kind===kind&&(!taxYear||list[i].tax_year===taxYear)&&list[i].hmrc_status>=200&&list[i].hmrc_status<300)return list[i];
    }
    return null;
  }

  function renderConnected(ty){
    var s=window.MTD_HMRC;
    var rec=lastReceipt('quarterly',window.mtdHmrcYear(ty));
    var html='<div class="mtd-note">Connected to HMRC'+(s.env==='sandbox'?' sandbox':'')+'. Updates send the year-to-date figures shown on each quarter.</div>'
      +'<div class="mtd-fig"><span>National Insurance number</span><b>'+esc(s.nino)+'</b></div>'
      +(s.businessId?'<div class="mtd-fig"><span>Business</span><b>'+esc(s.businessName||s.businessId)+'</b></div>':'')
      +(s.itsaStatus?'<div class="mtd-fig"><span>MTD status</span><b>'+esc(s.itsaStatus)+'</b></div>':'')
      +'<div class="mtd-hmrc-row">'
      +'<button type="button" class="mtd-hmrc-btn sec" data-hmrc="refresh">Refresh from HMRC</button>'
      +'<button type="button" class="mtd-hmrc-btn sec" data-hmrc="disconnect">Disconnect</button>'
      +'</div>';
    if(s.loadError)html+='<div class="mtd-warn">'+esc(s.loadError)+'</div>';
    if(rec)html+='<div class="mtd-receipt">Last quarterly update accepted by HMRC'
      +(rec.correlation_id?' · reference '+esc(rec.correlation_id):'')
      +(rec.created_at?' · '+esc(new Date(rec.created_at).toLocaleString('en-GB')):'')
      +'</div>';
    setCard(html);

    var yearRec=lastReceipt('tax-return',window.mtdHmrcYear(ty));
    var calc=s.calculation;
    var yhtml='<div class="mtd-note">HMRC works out the tax from the updates you have sent. Check the figures, then send the tax return. This is not a substitute for telling HMRC about other income such as bank interest.</div>'
      +'<div class="mtd-hmrc-row">'
      +'<button type="button" class="mtd-hmrc-btn sec" data-hmrc="calc-inyear">View in-year estimate</button>'
      +'<button type="button" class="mtd-hmrc-btn" data-hmrc="calc-final">Prepare tax return</button>'
      +'</div>';
    if(calc){
      var due=calc.total;
      yhtml+='<div class="mtd-receipt">HMRC calculation'
        +(calc.calculationId?' · '+esc(calc.calculationId):'')
        +(due!=null?' · tax and National Insurance £'+money2(due):'')
        +'<div class="mtd-note">This estimate is HMRC\'s figure from the information submitted so far. It can change if other income is added.</div></div>';
      if(calc.readyForReturn)yhtml+='<div class="mtd-hmrc-row"><button type="button" class="mtd-hmrc-btn" data-hmrc="tax-return">Send tax return</button></div>';
    }
    if(yearRec)yhtml+='<div class="mtd-receipt">Tax return accepted by HMRC'
      +(yearRec.correlation_id?' · reference '+esc(yearRec.correlation_id):'')+'</div>';
    if(s.yearError)yhtml+='<div class="mtd-warn">'+esc(s.yearError)+'</div>';
    setYearEnd(yhtml);
  }

  function refreshStatus(ty){
    if(!signedIn()){window.MTD_HMRC={connected:false};renderDisconnected();return Promise.resolve();}
    return api('/status').then(function(s){
      window.MTD_HMRC=Object.assign({connected:false},s,{connected:!!s.connected});
      if(!s.connected){renderDisconnected();return;}
      if(!s.nino){renderNeedNino();return;}
      return loadHmrc(ty);
    }).catch(function(e){
      window.MTD_HMRC={connected:false};
      renderDisconnected(e.message);
    });
  }

  function loadHmrc(ty){
    var taxYear=window.mtdHmrcYear(ty);
    var qs=window.mtdQuarters(ty,window.mtdUseCalendar());
    return api('/businesses').then(function(b){
      window.MTD_HMRC.businessId=b.businessId||window.MTD_HMRC.businessId;
      var se=(b.businesses||[]).filter(function(x){return x.typeOfBusiness==='self-employment';})[0];
      if(se)window.MTD_HMRC.businessName=se.tradingName||se.businessId;
      return api('/obligations',{fromDate:qs[0].from,toDate:qs[3].to});
    }).then(function(o){
      window.MTD_HMRC.obligations=o.obligations||[];
      window.MTD_HMRC.loadError='';
      return api('/itsa-status',{taxYear:taxYear}).catch(function(){return null;});
    }).then(function(st){
      if(st&&st.status&&st.status.itsaStatuses&&st.status.itsaStatuses[0]){
        var d=(st.status.itsaStatuses[0].itsaStatusDetails||[])[0];
        window.MTD_HMRC.itsaStatus=d&&d.status;
      }
      renderConnected(ty);
      skipRefresh=true;
      if(window.openMTD)openMTD(ty);
    }).catch(function(e){
      window.MTD_HMRC.loadError=e.message;
      renderConnected(ty);
      skipRefresh=true;
      if(window.openMTD)openMTD(ty);
    });
  }

  function confirmBox(title,rows,okLabel){
    return new Promise(function(resolve){
      var old=document.getElementById('mtdConfirm');if(old)old.remove();
      var ov=document.createElement('div');
      ov.id='mtdConfirm';ov.className='mtd-confirm';
      ov.innerHTML='<div class="mtd-confirm-box"><h2>'+esc(title)+'</h2>'
        +rows.map(function(r){return '<div class="mtd-fig"><span>'+esc(r[0])+'</span><b>'+esc(r[1])+'</b></div>';}).join('')
        +'<div class="mtd-note">These are the figures PlateTrack will send. Check them before you continue.</div>'
        +'<div class="mtd-hmrc-row"><button type="button" class="mtd-hmrc-btn" data-ok="1">'+esc(okLabel)+'</button>'
        +'<button type="button" class="mtd-hmrc-btn sec" data-ok="0">Cancel</button></div></div>';
      ov.addEventListener('click',function(e){
        var b=e.target.closest('[data-ok]');
        if(!b&&e.target!==ov)return;
        ov.remove();
        resolve(!!(b&&b.getAttribute('data-ok')==='1'));
      });
      document.body.appendChild(ov);
    });
  }

  function submitQuarter(ty,n){
    var pack=window.mtdCumulative(ty,n);
    if(!pack)return;
    var f=pack.figures;
    confirmBox('Send Q'+n+' update to HMRC',[
      ['Tax year',ty],
      ['Period',pack.from+' to '+pack.to],
      ['Turnover (year to date)','£'+money2(f.turnover)],
      ['Car, van and travel (year to date)','£'+money2(f.carVanTravel)],
      ['Other business expenses (year to date)','£'+money2(f.other)],
      ['Total expenses (year to date)','£'+money2(f.expenses)]
    ],'Send to HMRC').then(function(ok){
      if(!ok)return;
      showToast('Sending to HMRC…');
      return api('/submit',{
        taxYear:window.mtdHmrcYear(ty),quarter:n,
        periodStartDate:pack.from,periodEndDate:pack.to,
        turnover:Number(money2(f.turnover)),carVanTravel:Number(money2(f.carVanTravel)),other:Number(money2(f.other))
      }).then(function(r){
        showToast('HMRC accepted the Q'+n+' update');
        window.MTD_HMRC.lastSubmit=r.receipt;
        return refreshStatus(ty);
      });
    }).catch(function(e){showToast(e.message);});
  }

  function calcAmount(calc){
    try{
      var t=calc.calculation.taxCalculation;
      if(t.totalTaxAndNicsDue!=null)return t.totalTaxAndNicsDue;
      if(t.totalIncomeTaxAndNicsDue!=null)return t.totalIncomeTaxAndNicsDue;
    }catch(e){}
    return null;
  }

  function retrieveCalc(taxYear,calculationId,tries){
    return api('/calculation',{taxYear:taxYear,calculationId:calculationId}).catch(function(e){
      if(tries<=1)throw e;
      return new Promise(function(resolve){setTimeout(resolve,1500);}).then(function(){
        return retrieveCalc(taxYear,calculationId,tries-1);
      });
    });
  }

  function runCalc(ty,kind){
    var taxYear=window.mtdHmrcYear(ty);
    showToast('Asking HMRC to work out the tax…');
    api('/calculate',{taxYear:taxYear,calculationType:kind}).then(function(r){
      // HMRC's calculation is asynchronous. Try straight away, then a few more times.
      return retrieveCalc(taxYear,r.calculationId,5).then(function(c){
        window.MTD_HMRC.calculation={calculationId:r.calculationId,total:calcAmount(c.calculation),readyForReturn:kind==='intent-to-finalise',raw:c.calculation};
        window.MTD_HMRC.yearError='';
        renderConnected(ty);
      });
    }).catch(function(e){
      window.MTD_HMRC.yearError=e.message;
      renderConnected(ty);
    });
  }

  function sendReturn(ty){
    var calc=window.MTD_HMRC.calculation;
    if(!calc||!calc.calculationId){showToast('Prepare the tax return first.');return;}
    confirmBox('Send the tax return to HMRC',[
      ['Tax year',ty],
      ['Calculation',calc.calculationId],
      ['Tax and National Insurance',calc.total!=null?'£'+money2(calc.total):'See HMRC calculation']
    ],'Send tax return').then(function(ok){
      if(!ok)return;
      return api('/tax-return',{taxYear:window.mtdHmrcYear(ty),calculationId:calc.calculationId,confirm:true}).then(function(){
        showToast('HMRC accepted the tax return');
        return refreshStatus(ty);
      });
    }).catch(function(e){showToast(e.message);});
  }

  window.mtdHmrcAfterRender=function(ty){
    if(skipRefresh){
      skipRefresh=false;
      if(window.MTD_HMRC.connected&&window.MTD_HMRC.nino)renderConnected(ty);
      else if(window.MTD_HMRC.connected)renderNeedNino();
      else renderDisconnected();
      return;
    }
    var params=new URLSearchParams(location.search);
    if(params.get('hmrc')==='connected')showToast('HMRC connected');
    if(params.get('hmrc')==='denied')showToast('HMRC sign-in was cancelled');
    refreshStatus(ty);
  };

  window.mtdHmrcClick=function(e,ty){
    var sub=e.target.closest('[data-submit]');
    if(sub){submitQuarter(ty,Number(sub.getAttribute('data-submit')));return true;}
    var b=e.target.closest('[data-hmrc]');
    if(!b)return false;
    var act=b.getAttribute('data-hmrc');
    if(act==='connect'){
      api('/oauth/start').then(function(d){location.href=d.url;}).catch(function(err){showToast(err.message);});
      return true;
    }
    if(act==='disconnect'){
      api('/disconnect').then(function(){window.MTD_HMRC={connected:false};showToast('Disconnected from HMRC');openMTD(ty);}).catch(function(err){showToast(err.message);});
      return true;
    }
    if(act==='nino'){
      var nino=(document.getElementById('mtdNino')||{}).value||'';
      api('/nino',{nino:nino}).then(function(){return refreshStatus(ty);}).catch(function(err){showToast(err.message);});
      return true;
    }
    if(act==='refresh'){loadHmrc(ty);return true;}
    if(act==='calc-inyear'){runCalc(ty,'in-year');return true;}
    if(act==='calc-final'){runCalc(ty,'intent-to-finalise');return true;}
    if(act==='tax-return'){sendReturn(ty);return true;}
    return true;
  };
})();
