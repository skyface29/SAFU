const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const crypto = require("node:crypto");
globalThis.crypto ||= crypto.webcrypto;
const {http} = require("../otmetki-api/core.js");
const memory = require("../otmetki-api/store-mem.js")();
const html = fs.readFileSync("site/otmetki/index.html", "utf8");
const ctx = vm.createContext({crypto: crypto.webcrypto, TextEncoder, TextDecoder, btoa, atob, URLSearchParams});
vm.runInContext(html.match(/var CODE_ABC=.*?;/)[0] +
    html.slice(html.indexOf("var te=new TextEncoder()"), html.indexOf("/* ================= сервер ================= */")) +
    html.match(/function lessonKey\(date,l\)\{[^\n]+/)[0], ctx);
async function request(op, params, body) {
  const res = await http({
    httpMethod: body ? "POST" : "GET",
    queryStringParameters: {op, ...params},
    body: body && JSON.stringify(body),
  }, async () => memory);
  assert.equal(res.statusCode, 200);
  return JSON.parse(res.body);
}
function nativeDerive(secret, info, n) {
  return Buffer.from(crypto.hkdfSync("sha256", secret, "arktika-otmetki-v1", info, n));
}
function nativeEncrypt(key, data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([iv, c.update(JSON.stringify(data)), c.final(), c.getAuthTag()]).toString("base64url");
}
function nativeDecrypt(key, data) {
  const raw = Buffer.from(data, "base64url");
  const dec = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  dec.setAuthTag(raw.subarray(-16));
  return JSON.parse(Buffer.concat([dec.update(raw.subarray(12, -16)), dec.final()]));
}
(async () => {
  const testCode = "ABCD2EFGH3JKLM4";
  const g = await ctx.groupKeys(testCode);
  assert.equal(g.w, nativeDerive(testCode, "write", 24).toString("base64url"));
  assert.equal(g.gid, ctx.b32(nativeDerive(testCode, "gid", 10), 16));
  const key = nativeDerive(testCode, "key", 32);
  const member = {id: "student-one", n: "Тестовый студент", t: "synthetic-token"};
  const sk = await ctx.studentKeys(g.gid, member.t);
  const keyStudent = nativeDerive(g.gid + ":" + member.t, "skey", 32);
  const monthDate = new Date(Date.now() + 10800000).toISOString().slice(0, 10);
  const month = monthDate.slice(0, 7);
  const lesson = {d:monthDate, t:"10:10", e:"11:45", subj:"Тестовый предмет", kind:"Лекция", teacher:"", sub:"2"};
  const lessonKey = await ctx.lessonKey(monthDate, lesson);
  const meta = {name:"Тестовая группа", roster:[member], ruz: {num:"ТЕСТ",inst:1036}};
  assert.equal((await request("create",{}, {g:g.gid,w:g.w})).ok,1);
  assert.equal((await request("put",{}, {g:g.gid,w:g.w,items:[{k:"meta",d:await ctx.enc(g.key,meta)}]})).ok,1);
  assert.deepEqual(nativeDecrypt(key,(await request("get",{g:g.gid,k:"meta"})).d),meta);
  const writer = async (side, mark) => {
    const payload={...lesson, marks:{[member.id]:mark}, by:side, at:Date.now()};
    const part={d:lesson.d,t:lesson.t,subj:lesson.subj,kind:lesson.kind,m:mark};
    const web = side === "Веб";
    const gCipher=web ? await ctx.enc(g.key,payload) : nativeEncrypt(key,payload);
    const sCipher=web ? await ctx.enc(sk.key,part) : nativeEncrypt(keyStudent,part);
    const result=await request("put",{},{g:g.gid,w:g.w,items:[{k:lessonKey,d:JSON.stringify({g:gCipher,s:{[sk.tag]:sCipher}})}]});
    assert.deepEqual(result,{ok:1,n:1});
  };
  await writer("Веб","l");
  const webRecord = JSON.parse((await request("month",{g:g.gid,m:month})).items[lessonKey]);
  assert.deepEqual(Object.keys(webRecord).sort(), ["g","t"]);
  assert.equal(nativeDecrypt(key,webRecord.g).marks[member.id],"l");
  assert.equal(nativeDecrypt(keyStudent,(await request("student",{g:g.gid,t:sk.tag,m:month})).items[lessonKey]).m,"l");
  await writer("Приложение","r");
  const appRecord = JSON.parse((await request("month",{g:g.gid,m:month})).items[lessonKey]);
  assert.equal((await ctx.dec(g.key,appRecord.g)).marks[member.id],"r");
  assert.equal((await ctx.dec(sk.key,(await request("student",{g:g.gid,t:sk.tag,m:month})).items[lessonKey])).m,"r");
  assert.equal(Object.keys((await request("month",{g:g.gid,m:month})).items).length,1);
  assert.equal((await request("del",{},{g:g.gid,w:g.w,k:lessonKey})).ok,1);
  assert.deepEqual((await request("month",{g:g.gid,m:month})).items,{});
  assert.deepEqual((await request("student",{g:g.gid,t:sk.tag,m:month})).items,{});
  console.log("PASS: mock current API, web→native and native→web ciphertext, student visibility, single shared record, deletion propagation");
})().catch(err=>{console.error(err); process.exitCode=1;});
