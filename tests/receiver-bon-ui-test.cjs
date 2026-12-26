// The native picker is replaced only in the fixture. TS goes through the real
// same-bitness host, selected-service adapter, browser worker and Studio player.
'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {chromium}=require('playwright');
const bda=process.argv.includes('--bda');
const japanese=process.argv.includes('--ja');
const out=process.env.YURI_PROOF ? path.resolve(process.env.YURI_PROOF) :
  path.join(__dirname,'proof','bon',bda?'bda':'');
fs.mkdirSync(out,{recursive:true});
(async()=>{
  let browser,p;
  const fixture=spawn('python',['-B','-X','utf8','receiver-bon-test.py','--serve',...(bda?['--bda']:[])],
    {cwd:__dirname,stdio:['pipe','pipe','inherit']});
  const ready=new Promise((resolve,reject)=>{
    require('node:readline').createInterface({input:fixture.stdout}).on('line',s=>{
      if(s.startsWith('READY '))resolve(s.split(' ')[1]);
      else if(/^(BS|Terrestrial) /.test(s))console.log(s);
    });
    fixture.once('exit',()=>reject(Error('Fixture exited')));
  });
  const results=[],errors=[];
  try{
    const port=await ready;
    browser=await chromium.launch({channel:'msedge',chromiumSandbox:true});
    p=await browser.newPage({locale:japanese?'ja-JP':'en-US',viewport:{width:1366,height:768}});
    p.setDefaultTimeout(9000);
    const site='http://127.0.0.1:'+port+'/';
    await p.route('**/*',r=>r.request().url().startsWith(site)?r.continue():r.abort());
    p.on('pageerror',err=>{errors.push(err.message);console.error(err.stack)});
    const page=id=>p.waitForSelector('#channelSetup[open][data-page="'+id+'"]');
    const click=id=>p.locator('#channelSetup #'+id).click();
    const key=k=>p.keyboard.press(k);
    const snap=async label=>{
      await p.waitForTimeout(480); await p.screenshot({path:path.join(out,label+'.png')});
    };
    const close=()=>p.waitForSelector('#channelSetup',{state:'hidden'});
    const frame=async sid=>{
      await p.waitForFunction(id=>s.playing?.sid===id&&!s.pending&&player?.wave?.frames>=12&&
        player?.wave?.audio>0&&player.videoWidth>0,sid,{timeout:15000});
      const stats=await p.evaluate(()=>({sid:s.playing.sid,frames:player.wave.frames,audio:player.wave.audio,
        width:player.videoWidth, height:player.videoHeight, input:studioReceiver.state.telemetry.status.backend}));
      console.log(stats);results.push(stats);
      assert.equal(stats.input,bda?'BDA':'BonDriver');
      assert.deepEqual([stats.width,stats.height],[1048,151].includes(sid)?[352,240]:[256,144]);
    };
    await p.goto(site+'#home');
    await p.waitForFunction(()=>document.title==='Yuri TV — Home');
    assert.equal(await p.title(),'Yuri TV — Home');
    await page('tuners');
    if(japanese){
      await p.waitForSelector('#receiverSetupTitle:has-text("チューナー")');
      await p.waitForTimeout(900);
    }
    await snap('01-setup');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'pickTerrestrial');
    if(bda){
      await key('ArrowDown');await key('ArrowDown');
      assert.equal(await p.evaluate(()=>document.activeElement.id),'findBDA');
      await key('Enter');await page('bda');await snap('02-profiles');
      await key('Escape');await page('tuners');
      for(const [band,i,profile] of [['Terrestrial',0,0],['BS',1,2]]){
        if(i){
          await p.locator('#home [data-go=device]').click();await page('device');
          await click('tuners');
        }
        await click('findBDA');await page('bda');
        await click('profile'+profile);
        await click('bdaIndex'+i);await page('bdaOutput');
        if(i)await snap('02-output');
        await click('output'+i);await page('tuners');
        assert.match(await p.innerText('#pick'+band),/Windows BDA/);
        assert.doesNotMatch(await p.evaluate(()=>JSON.stringify(studioReceiver.state)),/test-ts|test-bs|test-capture/);
        await click('setup');await page('setup');
        await click('set'+band);await page('confirm');
        await click('scan');await page('review');
        assert.equal(await p.locator('#results li').count(),2);
        await snap('03-scan-'+band);
        await click('save');await close();
      }
    }else{
    await key('Enter');
    await p.waitForSelector('#pickTerrestrial:has-text("x86")');
    await key('ArrowDown');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'pickBS');
    await key('Enter');
    await p.waitForSelector('#pickBS:has-text("x64")');
    await snap('02-selected');
    await click('setup');await page('setup');
    await click('setTerrestrial');await page('saved');
    assert.equal(await p.locator('#results li').count(),2);
    assert.doesNotMatch(await p.innerText('#results'),/MHz/);
    await click('scanDriver');await page('confirm');
    await click('scan');await page('review');await snap('03-scan');
    await click('discard');await page('saved');
    await click('receiverSetupBack');await close();
    }
    for(const [band,sid] of [['terrestrial',1048],['bs',151]]){
      await p.locator('#broadcast [data-go='+band+']').click();
      if(japanese){await p.waitForTimeout(1200);await snap('home-'+band);}
      await p.locator('#actions [data-go=live]').click();await frame(sid);
      await snap('04-'+band);
      await key('i');await p.waitForSelector('#ldTab0');await snap('05-'+band);
      assert.equal(await p.locator('.ldEyebrow').textContent(),'Yuri TV');
      await key('Escape');await p.waitForSelector('#ldTab0',{state:'hidden'});
      await key('ArrowDown');await key('ArrowRight');await key('Enter');await frame(sid+1);
      await key('Home');await p.waitForSelector('#home:not([hidden])');
      await p.waitForFunction(()=>studioReceiver.state.phase==='ready'&&!s.pending);
    }
    await p.addInitScript(()=>localStorage.setItem('yuri-ui-language','ja'));
    await p.setViewportSize({width:910,height:740});
    await p.goto(site+'#living');await p.reload();
    await p.waitForSelector('#home [data-status=Connected]');
    await p.locator('#home [data-go=device]').click();await page('device');
    await click('tuners');await page('tuners');await snap('06-tv-ja');
    assert.match(await p.innerText('#receiverSetupTitle'),/チューナー/);
    if(bda){
      await click('findBDA');await page('bda');await snap('07-profiles-ja');
      assert.match(await p.innerText('#receiverSetupTitle'),/チューナー/);
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,'render.json'),JSON.stringify(results,null,2));
  }catch(error){
    if(p&&!p.isClosed()){
      await p.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
      console.log(await p.evaluate(()=>({phase:studioReceiver.state.phase,error:studioReceiver.state.error,
        active:document.activeElement.id,ui:document.body.innerText.slice(0,360)})).catch(()=>{}));
    }
    throw error;
  }finally{
    await browser?.close();
    if(fixture.exitCode==null){
      const exit=once(fixture,'exit');
      fixture.stdin.end('done\n');await exit;
    }
  }
})().catch(e=>{console.error(e);process.exitCode=1});
