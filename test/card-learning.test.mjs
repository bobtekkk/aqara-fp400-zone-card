import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FP400ZoneCard} from '../dist/fp400-zone-card.js';

const before='2026-10-29T10:00:00.000Z', after='2026-10-29T10:00:10.000Z';
function learner(){
    const c=Object.create(FP400ZoneCard.prototype);
    c.config={device:'fp'}; c.loaded=new Set(); c.saved={}; c.drafts={}; c.dirty=new Set(); c.pendingAreas=[]; c.pendingClears=new Set(); c.modeChosen=true;
    c.shadowRoot={querySelector:()=>({contains:()=>false})};
    for(const key of ['renderList','renderInspector','renderMap','renderLive','renderButtons','renderSettings'])c[key]=()=>{};
    c._hass={states:{},callService:async()=>{}};c.notice=(text,type)=>{c.message=text;c.messageType=type;};
    c.learnBefore=before;
    c.result=(time,state='result_received',code='0')=>{
        for(const [key,value] of Object.entries({learning_result_time:time,learning_state:state,learning_result_code:code}))c._hass.states[`sensor.fp_${key}`]={state:value};
        c.sync();
    };
    return c;
}
test('clearing the prior result and old timestamps cannot finish learning',()=>{
    const c=learner();
    for(const time of [undefined,null,'','unknown','unavailable','not a date',before]){
        c.result(time,'accepted');assert.equal(c.learnBefore,before);assert.notEqual(c.messageType,'success');
    }
    c.result(after,'accepted');assert.equal(c.learnBefore,before,'time alone is not a result event');
    c.result('2026-10-28T10:00:00.000Z');assert.equal(c.learnBefore,before,'older retained results are ignored');
    c.result(after);assert.equal(c.learnBefore,undefined);assert.equal(c.message,'Room learning finished.');
});
test('timeout is not success, and late results do not complete a discarded attempt',async(t)=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const c=learner();c.learnBefore=undefined;c.learnArmed=true;
    await c.learn();assert.notEqual(c.learnBefore,undefined,'a first-ever learning can be pending');
    t.mock.timers.tick(30000);assert.equal(c.learnBefore,undefined);assert.match(c.message,/No learning result/);
    c.result(after);assert.match(c.message,/No learning result/);
    c.disconnectedCallback();
});
test('a result received during service acknowledgement is observed; command failure clears the attempt',async()=>{
    const c=learner();c.learnBefore=undefined;c.learnArmed=true;c.result(before);
    c._hass.callService=async()=>c.result(after,'result_received','7');
    await c.learn();assert.equal(c.message,'Room learning finished with code 7.');assert.equal(c.learnBefore,undefined);
    c.learnArmed=true;c._hass.callService=async()=>{throw new Error('Offline');};
    await c.learn();assert.equal(c.learnBefore,undefined);assert.equal(c.message,'Offline');
    c.disconnectedCallback();
});
// F11: the second press of a double-click (within 0.5 s) never skips the question, and the question goes when it expires.
test('a double-click only asks; a deliberate second press starts learning (F11)',async(t)=>{
    t.mock.timers.enable({apis:['setTimeout','Date']});
    const c=learner();c.learnBefore=undefined;let presses=0;c._hass.callService=async()=>{presses++;};
    await c.learn();assert.equal(c.learnArmed,true);assert.match(c.message,/^Leave the room empty/);
    t.mock.timers.tick(200);await c.learn();
    assert.equal(presses,0,'the second press of a double-click is ignored');assert.equal(c.learnArmed,true,'and the question stays');
    t.mock.timers.tick(400);await c.learn();
    assert.equal(presses,1,'a press after half a second starts learning');assert.notEqual(c.learnBefore,undefined);assert.equal(c.learnArmed,false);
    await c.learn();assert.equal(presses,1,'a press while it learns does nothing');
    c.disconnectedCallback();
});
test('the question goes away when its 8 s are up, but a newer message stays (F11)',async(t)=>{
    t.mock.timers.enable({apis:['setTimeout','Date']});
    const c=learner();c.learnBefore=undefined;
    c.shadowRoot={querySelector:s=>s==='#message'?{textContent:c.message}:{contains:()=>false}};
    await c.learn();assert.match(c.message,/^Leave the room empty/);
    t.mock.timers.tick(8000);assert.equal(c.learnArmed,false);assert.equal(c.message,'','the old question is cleared');
    await c.learn();c.notice('Saved: Sensitivity.','success');
    t.mock.timers.tick(8000);assert.equal(c.learnArmed,false);assert.equal(c.message,'Saved: Sensitivity.','a newer message is not cleared');
    c.disconnectedCallback();
});
test('a result code other than 0 is shown as a problem, 0 as success (F11)',async()=>{
    for(const [code,type,text] of [['7','error','Room learning finished with code 7.'],['0','success','Room learning finished.']]){
        const c=learner();c.result(after,'result_received',code);
        assert.equal(c.message,text);assert.equal(c.messageType,type,code);
    }
});
// F8: while learning runs, the button says so and is turned off; afterwards it is back.
test('the Learn button shows a turned-off "Learning…" while learning runs (F8)',async()=>{
    const c=learner(),el={contains:()=>false};c.learnBefore=undefined;c.mounted=true;c.panel='settings';c.renderSettings=FP400ZoneCard.prototype.renderSettings;
    c._hass.states['button.fp_spatial_learning']={state:'unknown'};
    c.shadowRoot={querySelector:s=>s==='#settings'?el:{contains:()=>false}};
    const button=()=>/<button[^>]*data-action="learn"[^>]*>.*?<\/button>/.exec(el.innerHTML)[0];
    c.learnArmed=true;let resolve;c._hass.callService=()=>new Promise(r=>{resolve=r;});
    const running=c.learn();
    assert.match(button(),/disabled/);assert.match(button(),/Learning…/);
    resolve();await running;assert.match(button(),/disabled/,'still learning until the sensor reports');
    c.result(after);assert.doesNotMatch(button(),/disabled/);assert.match(button(),/Learn the empty room/);
    c.disconnectedCallback();
});
// F12: 'Read settings from the sensor' asks once per click, however fast the clicks come.
test('Read settings rests for a moment after a press, so a double-click asks only once (F12)',async(t)=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const c=learner(),sent=[];c._hass.callService=async(domain,service,data)=>{sent.push(`${domain}.${service} ${data.entity_id}`);};
    const first=c.refresh();const second=c.refresh();await second;
    assert.deepEqual(sent,['button.press button.fp_refresh_configuration'],'the second click asks nothing');assert.equal(c.refreshing,true);
    t.mock.timers.tick(1499);await Promise.resolve();assert.equal(c.refreshing,true,'it rests for 1.5 s');
    t.mock.timers.tick(1);await first;assert.equal(c.refreshing,false);assert.equal(c.message,'Asked the sensor for its current settings and areas.');
    const third=c.refresh();t.mock.timers.tick(1500);await third;
    assert.equal(sent.length,2,'a later click asks again');
});
// Review 12-24: a half-done Learn does not survive the card leaving the page, so a later single press only asks again.
test('leaving the page forgets a Learn that was asked but not confirmed',async()=>{
    const c=learner();c.learnBefore=undefined;
    await c.learn();assert.equal(c.learnArmed,true);
    c.disconnectedCallback();assert.equal(c.learnArmed,false);
});
