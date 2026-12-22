// Translations (#31): every translated line must still be one the card shows, keep its {name} parts and markup, and
// Italian must cover every line. Other languages may be partial: missing lines show in English and are listed here.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TRANSLATIONS,AREAS,KINDS,SETTINGS,pickLanguage,useLanguage,tr,trn,normalizeZone} from '../dist/fp400-zone-card.js';

const source=readFileSync(new URL('../dist/fp400-zone-card.js',import.meta.url),'utf8');
const literal=String.raw`'((?:[^'\\]|\\.)*)'`,unquote=s=>s.replace(/\\(.)/g,'$1');
// Every line the card can show: the fixed texts it hands to tr() and trn(), and the texts in its tables.
const used=new Set([
    ...[...source.matchAll(new RegExp(String.raw`\btr\(`+literal,'g'))].map(m=>unquote(m[1])),
    ...[...source.matchAll(new RegExp(String.raw`\btrn\([^']*`+literal+String.raw`\s*,\s*`+literal,'g'))].flatMap(m=>[unquote(m[1]),unquote(m[2])]),
    ...Object.values(AREAS).flatMap(a=>[a.label,a.name,a.hint]),
    ...Object.values(KINDS).flat(),
    ...SETTINGS.flatMap(([title,items])=>[title,...items.flatMap(([domain,,label,extra])=>[label,...(domain==='select'?Object.values(extra):[extra?.hint])])]),
].filter(Boolean));
const parts=line=>[...line.matchAll(/\{\w+\}|<[^>]+>/g)].map(m=>m[0]).sort();

test('the card speaks the Home Assistant language when it has it, and English otherwise',()=>{
    for(const [code,expected] of [[undefined,'en'],['','en'],['en','en'],['en-GB','en'],['it','it'],['it-IT','it'],['pt-BR','en'],['xx','en']])
        assert.equal(pickLanguage(code),expected,String(code));
});

test('texts are handed over as they are, so every one of them can be found and translated',()=>{
    assert.doesNotMatch(source,/\btrn?\(`/,'a text built with ${} can never match a translation: use {name} parts');
    assert.ok(used.has('Room zones')&&used.has('{n} cells')&&used.has('Sensitivity')&&used.has('ignore spot'),'the card\'s lines are found');
});

for(const [language,lines] of Object.entries(TRANSLATIONS)){
    test(`${language}: every line is still used by the card and keeps its {name} parts and markup`,()=>{
        for(const [english,line] of Object.entries(lines)){
            assert.ok(used.has(english),`${language}: the card no longer shows "${english}"`);
            assert.ok(typeof line==='string'&&line.trim(),`${language}: "${english}" is empty`);
            assert.deepEqual(parts(line),parts(english),`${language}: "${english}"`);
            // Some lines go inside an HTML attribute written with double quotes.
            if(!english.includes('"'))assert.ok(!line.includes('"'),`${language}: use ' or « » instead of " in "${line}"`);
        }
    });
    test(`${language}: lines still missing`,t=>{
        const missing=[...used].filter(english=>!Object.hasOwn(lines,english));
        if(language==='it')assert.deepEqual(missing,[],'Italian covers every line');
        else t.diagnostic(`${missing.length} of ${used.size} lines show in English: ${missing.join(' | ')}`);
    });
}

test('a line fills in its values, picks the right form for a number, and falls back to English',()=>{
    try{
        useLanguage('it');
        assert.equal(tr('Zone {id} was saved after all.',{id:3}),'La zona 3 è stata salvata comunque.');
        assert.equal(trn(1,'{n} cell','{n} cells'),'1 cella');
        assert.equal(trn(0,'{n} cell','{n} cells'),'0 celle');
        assert.equal(trn(2,'{n} zone with unsaved changes.','{n} zones with unsaved changes.'),'2 zone con modifiche non salvate.');
        assert.equal(tr('A line nobody translated, {name}.',{name:'Desk'}),'A line nobody translated, Desk.');
        assert.throws(()=>normalizeZone({name:'',x_min:0,x_max:100,y_min:0,y_max:100}),/^Error: Dai un nome alla zona/);
        useLanguage('en-GB');
        assert.equal(trn(0,'{n} cell','{n} cells'),'0 cells');
        assert.equal(trn(1,'{n} cell','{n} cells'),'1 cell');
        assert.equal(tr('Zone {id} was saved after all.',{id:3}),'Zone 3 was saved after all.');
    }finally{useLanguage('en');}
});
