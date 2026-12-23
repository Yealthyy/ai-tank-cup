// 生成 坦克赛场.html 和英文版 arena-en.html（单文件，双击即玩）。用法：node build.cjs
// Builds both pages: 坦克赛场.html (Chinese) and arena-en.html (English). Usage: node build.cjs
process.chdir(__dirname);const fs=require('fs'),rd=f=>fs.readFileSync(f,'utf8');
const s35=rd('src/r1/worker/scripts35.cjs'),a=s35.indexOf('function referee(_forecast)'),b=s35.indexOf('\n}\n',a)+2;const referee='const Referee='+s35.slice(a,b)+';';
let rules=rd('src/r1/rules/rules35.cjs').replace(/^const assert=require.*$/m,'').replace(/^const Arena=require.*$/m,'const R=Race;').replace(/^const crypto=require.*$/m,'').replace("const hash=x=>crypto.createHash('sha256').update(x).digest('hex');","const hash=x=>x.length;");
if(/require\(/.test(rules))throw Error('规则里还有 require');
rules="const Rules35=(()=>{const module={exports:{}};const assert=Object.assign((v,m)=>{if(!v)throw Error(m||'规则检查未通过')},{equal:(x,y)=>{if(x!==y)throw Error('规则检查未通过')}});"+rules+"\nreturn module.exports})();";
// 字体不随仓库分发，页面使用系统字体
const code=(ui)=>[rd('arena/engine.js'),rd('arena/race.js'),rules,referee,ui('viewer/broadcast.js','broadcast'),ui('viewer/kernel.js','kernel'),'const FONT4="",FONT7="";',ui('viewer/app.js','app').replace('.finally(()=>{size();setup()})','.catch(()=>{}).finally(()=>{size();setup()})')].join('\n;\n').replace(/<\/script/gi,'<\\/script');
const bots=JSON.stringify([...Array(8)].map((_,i)=>rd('seats/'+i+'.js')+(i===6?rd('viewer/hy4fast.js'):''))).replace(/</g,'\\u003c');
const EN=require('./viewer/en.cjs'),zh=f=>rd(f),en=(f,k)=>EN[k].reduce((s,[a,b])=>{if(!s.includes(a))throw Error('词表对不上源码 / word list out of date: '+a);return s.split(a).join(b)},rd(f));
for(const [out,ui] of [['坦克赛场.html',zh],['arena-en.html',en]]){fs.writeFileSync(out,ui('viewer/page.html','page').replace('/*BOTS*/',()=>bots).replace('/*CODE*/',()=>code(ui)));console.log(out,(fs.statSync(out).size/1e6).toFixed(2)+'MB')}
