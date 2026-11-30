/* Timebox: inloggning, lagring och kalender via Google.
   Allt körs i webbläsaren. Ingen egen server.
   - Inloggning: OAuth 2.0 med omdirigering. Fungerar även som hemskärmsapp.
   - Lagring: varje dokument sparas direkt på enheten (localStorage). När man är inloggad sparas det också som en JSON-fil i en dold appmapp i användarens egen Google Drive.
   - Kalender: Google Calendar API, med samma anrop som appen använde i Claude. */
(function(){
  'use strict';

  /* ---------- 1. Inställningar ---------- */
  // OAuth-klient-ID från Google Cloud Console (se README). Tomt betyder att appen bara sparar på enheten.
  var CLIENT_ID = '822640477349-2s16t7qqh93ulsfd87n1alqf3fs4bmk9.apps.googleusercontent.com';
  var SCOPES = [
    'openid', 'email',
    'https://www.googleapis.com/auth/drive.appdata',
    'https://www.googleapis.com/auth/calendar.readonly',
    'https://www.googleapis.com/auth/calendar.events'
  ].join(' ');
  var PFX = 'timebox:';

  /* ---------- 2. Lokal lagring ---------- */
  function lsGet(k){ try{ return localStorage.getItem(PFX+k); }catch(e){ return null; } }
  function lsSet(k,v){ try{ if(v==null) localStorage.removeItem(PFX+k); else localStorage.setItem(PFX+k,String(v)); }catch(e){} }
  function lsJson(k){ var v=lsGet(k); if(!v) return null; try{ return JSON.parse(v); }catch(e){ return null; } }
  function lsKeys(prefix){
    var out=[];
    try{ for(var i=0;i<localStorage.length;i++){ var k=localStorage.key(i); if(k&&k.indexOf(PFX+prefix)===0) out.push(k.slice(PFX.length+prefix.length)); } }catch(e){}
    return out;
  }
  function lsClear(){ lsKeys('').forEach(function(k){ lsSet(k,null); }); }

  /* ---------- 3. Inloggning ---------- */
  var token=null, expires=0, authError=null, returnDate=null;
  var email=lsGet('email')||'';
  function configured(){ return !!CLIENT_ID; }
  function mode(){ return lsGet('mode'); }
  function wantsGoogle(){ return configured()&&mode()==='google'; }
  function valid(){ return !!token&&Date.now()<expires; }
  function cloudOn(){ return wantsGoogle()&&valid(); }
  function redirectUri(){ return location.origin+location.pathname.replace(/index\.html$/,''); }

  // Tillbaka från Google: token eller fel ligger i adressens #-del
  (function readReturn(){
    var h=location.hash;
    if(h&&h.length>1){
      var p=new URLSearchParams(h.slice(1));
      if(p.has('access_token')||p.has('error')){
        history.replaceState(null,'',location.pathname+location.search);
        var nonce=lsGet('nonce'); lsSet('nonce',null);
        if(nonce&&p.get('state')===nonce){
          returnDate=lsGet('retDate'); lsSet('retDate',null);
          if(p.get('access_token')){
            token=p.get('access_token');
            expires=Date.now()+(Number(p.get('expires_in'))||3600)*1000-120000;
            lsSet('token',token); lsSet('expires',expires); lsSet('silentAt',null);
          } else authError=p.get('error')||'error';
        }
        return;
      }
    }
    var t=lsGet('token'), e=Number(lsGet('expires'))||0;
    if(t&&Date.now()<e){ token=t; expires=e; }
  })();

  function signIn(opts){
    opts=opts||{};
    if(!configured()) return;
    var nonce=Math.random().toString(36).slice(2)+Date.now().toString(36);
    if(mode()!=='google'&&!opts.silent){
      // Det som sparats på enheten utan konto följer med upp till Drive
      lsKeys('doc:').forEach(function(n){ lsSet('dirty:'+n,'1'); });
    }
    lsSet('nonce',nonce); lsSet('mode','google');
    lsSet('retDate',opts.date||null);
    if(opts.silent) lsSet('silentAt',Date.now());
    var q={client_id:CLIENT_ID,redirect_uri:redirectUri(),response_type:'token',scope:SCOPES,include_granted_scopes:'true',state:nonce};
    if(opts.silent) q.prompt='none';
    else if(!email) q.prompt='select_account';
    if(email) q.login_hint=email;
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams(q).toString());
  }
  // Förnya tyst om det går. Blockeras i en minut efter ett försök så att sidan aldrig hamnar i en slinga.
  function canSilent(){
    return wantsGoogle()&&!valid()&&!authError&&(Date.now()-(Number(lsGet('silentAt'))||0)>60000);
  }
  function renew(date){ if(!canSilent()) return false; signIn({silent:true,date:date}); return true; }
  function signOut(){
    var t=token;
    lsClear(); token=null; expires=0; email='';
    var done=function(){ location.replace(redirectUri()); };
    if(!t){ done(); return; }
    fetch('https://oauth2.googleapis.com/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'token='+encodeURIComponent(t)})
      .then(done,done);
  }
  function setMode(m){ lsSet('mode',m); }

  /* ---------- 4. Anrop till Google ---------- */
  function fail(code,status){ var e=new Error(code); e.code=code; e.status=status; return e; }
  function api(url,opts){
    opts=opts||{};
    if(!valid()) return Promise.reject(fail('needs_auth'));
    var init={method:opts.method||'GET',headers:{'Authorization':'Bearer '+token}};
    if(opts.json!==undefined){ init.headers['Content-Type']='application/json'; init.body=JSON.stringify(opts.json); }
    else if(opts.body!==undefined){ init.body=opts.body; if(opts.type) init.headers['Content-Type']=opts.type; }
    return fetch(url,init).then(function(r){
      if(r.status===401){ token=null; expires=0; lsSet('token',null); throw fail('needs_auth',401); }
      if(r.status===403) throw fail('forbidden',403);
      if(r.status===404) throw fail('not_found',404);
      if(r.status===410) throw fail('gone',410);
      if(r.status===429||r.status>=500) throw fail('server_unavailable',r.status);
      if(!r.ok) throw fail('tool_error',r.status);
      if(r.status===204) return null;
      return r.text().then(function(t){ if(!t) return null; try{ return JSON.parse(t); }catch(e){ return t; } });
    },function(){ throw fail('server_unavailable'); });
  }

  /* ---------- 5. Lagring: enheten först, Drive när man är inloggad ---------- */
  var DRIVE='https://www.googleapis.com/drive/v3/files', UP='https://www.googleapis.com/upload/drive/v3/files';
  var chains={};
  function serial(name,fn){ var p=(chains[name]||Promise.resolve()).then(fn,fn); chains[name]=p.catch(function(){}); return p; }
  function findFile(name,fresh){
    var cached=!fresh&&lsGet('fid:'+name);
    if(cached) return Promise.resolve(cached);
    var q="name='"+name.replace(/'/g,"\\'")+"' and trashed=false";
    return api(DRIVE+'?spaces=appDataFolder&orderBy=modifiedTime%20desc&pageSize=10&fields=files(id)&q='+encodeURIComponent(q))
      .then(function(r){ var f=r&&r.files&&r.files[0]; if(f){ lsSet('fid:'+name,f.id); return f.id; } return null; });
  }
  function driveRead(name){
    function read(fresh){
      return findFile(name,fresh).then(function(id){ return id?api(DRIVE+'/'+id+'?alt=media'):null; });
    }
    return read(false).catch(function(e){ if(e.code==='not_found'){ lsSet('fid:'+name,null); return read(true); } throw e; });
  }
  function driveWrite(name,obj){
    var body=JSON.stringify(obj);
    function create(){
      var b='tb'+Date.now().toString(36);
      var meta=JSON.stringify({name:name,parents:['appDataFolder'],mimeType:'application/json'});
      var multi='--'+b+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+meta+'\r\n--'+b+'\r\nContent-Type: application/json\r\n\r\n'+body+'\r\n--'+b+'--';
      return api(UP+'?uploadType=multipart&fields=id',{method:'POST',body:multi,type:'multipart/related; boundary='+b})
        .then(function(r){ if(r&&r.id) lsSet('fid:'+name,r.id); });
    }
    function update(id){ return api(UP+'/'+id+'?uploadType=media&fields=id',{method:'PATCH',body:body,type:'application/json'}); }
    return findFile(name,false).then(function(id){
      if(!id) return findFile(name,true).then(function(id2){ return id2?update(id2):create(); });
      return update(id).catch(function(e){
        if(e.code!=='not_found') throw e;
        lsSet('fid:'+name,null);
        return findFile(name,true).then(function(id2){ return id2?update(id2):create(); });
      });
    });
  }
  var lastError=null;
  function push(name){
    return serial(name,function(){
      var obj=lsJson('doc:'+name); if(!obj) return true;
      return driveWrite(name,obj).then(function(){
        var now=lsJson('doc:'+name);
        if(now&&now._t===obj._t) lsSet('dirty:'+name,null);
        lastError=null; return true;
      });
    }).catch(function(e){ lastError=e; return false; });
  }
  function doc(name){
    return {
      get:function(){
        var local=lsJson('doc:'+name);
        if(!cloudOn()) return Promise.resolve(local);
        return serial(name,function(){ return driveRead(name); }).then(function(remote){
          if(remote&&typeof remote!=='object') remote=null;
          var lt=(local&&local._t)||0, rt=(remote&&remote._t)||0;
          if(remote&&(rt>lt||(rt===lt&&!lsGet('dirty:'+name)))){
            lsSet('doc:'+name,JSON.stringify(remote)); lsSet('dirty:'+name,null);
            return remote;
          }
          if(local&&lsGet('dirty:'+name)) push(name);
          return local;
        },function(e){ lastError=e; return local; });
      },
      set:function(obj){
        var o=JSON.parse(JSON.stringify(obj)); o._t=Date.now();
        lsSet('doc:'+name,JSON.stringify(o)); lsSet('dirty:'+name,'1');
        if(!wantsGoogle()) return Promise.resolve({cloud:null});
        if(!valid()) return Promise.resolve({cloud:false});
        return push(name).then(function(ok){ return {cloud:ok}; });
      }
    };
  }
  function syncPending(){
    return Promise.all(lsKeys('dirty:').map(function(n){ return doc(n).get(); }));
  }

  /* ---------- 6. Kalender ---------- */
  var CAL='https://www.googleapis.com/calendar/v3';
  var TYPES={DEFAULT:'default',OUT_OF_OFFICE:'outOfOffice',FROM_GMAIL:'fromGmail'};
  // "2026-11-30T09:00:00" i enhetens tidszon till RFC 3339
  function rfc(s){
    var m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
    return new Date(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+(m[6]||0)).toISOString();
  }
  function calUrl(id){ return CAL+'/calendars/'+encodeURIComponent(id); }
  function wrap(p){ return p.then(function(r){ return {payload:r}; }); }
  function gcal(tool,i){
    i=i||{};
    if(tool==='list_calendars'){
      return wrap(api(CAL+'/users/me/calendarList?minAccessRole=freeBusyReader&maxResults=250').then(function(r){ return {calendars:(r&&r.items)||[]}; }));
    }
    // Kalendrar som bara delar ledig/upptagen, t.ex. ett jobbkonto utanför organisationen
    if(tool==='free_busy'){
      return wrap(api(CAL+'/freeBusy',{method:'POST',json:{timeMin:rfc(i.startTime),timeMax:rfc(i.endTime),items:[{id:i.calendarId}]}})
        .then(function(r){
          var c=r&&r.calendars&&r.calendars[i.calendarId];
          if(c&&c.errors&&c.errors.length) throw fail('forbidden');
          return {busy:(c&&c.busy)||[]};
        }));
    }
    if(tool==='list_events'){
      var q=new URLSearchParams({timeMin:rfc(i.startTime),timeMax:rfc(i.endTime),singleEvents:'true',maxResults:String(i.pageSize||50)});
      if(i.orderBy==='startTime') q.set('orderBy','startTime');
      if(i.fullText) q.set('q',i.fullText);
      (i.eventType||[]).forEach(function(t){ if(TYPES[t]) q.append('eventTypes',TYPES[t]); });
      return wrap(api(calUrl(i.calendarId)+'/events?'+q.toString()).then(function(r){ return {events:(r&&r.items)||[]}; }));
    }
    if(tool==='create_event'){
      var tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
      var b={
        summary:i.summary, description:i.description,
        start:{dateTime:rfc(i.startTime),timeZone:tz}, end:{dateTime:rfc(i.endTime),timeZone:tz},
        visibility:i.visibility||'default',
        transparency:i.availability==='AVAILABILITY_FREE'?'transparent':'opaque',
        reminders:{useDefault:i.useDefaultReminders!==false,overrides:[]}
      };
      if(i.colorId) b.colorId=i.colorId;
      return wrap(api(calUrl(i.calendarId)+'/events?sendUpdates=none',{method:'POST',json:b}));
    }
    if(tool==='update_event'){
      var u={};
      if(i.summary!=null) u.summary=i.summary;
      if(i.colorId!=null) u.colorId=i.colorId;
      return wrap(api(calUrl(i.calendarId)+'/events/'+encodeURIComponent(i.eventId)+'?sendUpdates=none',{method:'PATCH',json:u}));
    }
    if(tool==='delete_event'){
      return wrap(api(calUrl(i.calendarId)+'/events/'+encodeURIComponent(i.eventId)+'?sendUpdates=none',{method:'DELETE'})
        .catch(function(e){ if(e.code==='gone') return null; throw e; }));
    }
    return Promise.reject(fail('tool_error'));
  }

  /* ---------- 7. Start ---------- */
  // Om inloggningen har gått ut skickas sidan till Google för att förnya den tyst. Då löses löftet aldrig.
  function init(){
    if(canSilent()){ signIn({silent:true}); return new Promise(function(){}); }
    if(!cloudOn()) return Promise.resolve();
    var who=email?Promise.resolve():api('https://openidconnect.googleapis.com/v1/userinfo')
      .then(function(r){ if(r&&r.email){ email=r.email; lsSet('email',email); } }).catch(function(){});
    return who.then(syncPending).catch(function(){});
  }

  window.TB={
    init:init, configured:configured, mode:mode, setMode:setMode,
    signIn:signIn, signOut:signOut, renew:renew,
    signedIn:cloudOn, wantsGoogle:wantsGoogle,
    needsLogin:function(){ return wantsGoogle()&&!valid(); },
    email:function(){ return email; },
    authError:function(){ return authError; },
    returnDate:function(){ return returnDate; },
    lastError:function(){ return lastError; },
    store:{doc:doc},
    gcal:gcal
  };
})();
