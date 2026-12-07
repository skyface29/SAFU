'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = path.join(__dirname, '../app/src/main/java/ru/student/safuhub');
const screen = fs.readFileSync(path.join(src, 'feature/web/WebScreen.kt'), 'utf8');
const home = fs.readFileSync(path.join(src, 'screens/home/HomeScreen.kt'), 'utf8');
assert.doesNotMatch(screen, /addJavascriptInterface|safuLogin|input\[type=["']?password|CredentialStore|fillPasswordNow/);
assert.match(screen, /AndroidView\(\{ model\.webView/);
assert.doesNotMatch(home, /CredentialStore|Share\.copy\(c\.pass/);
assert.match(home, /WebLauncher\.open\(ctx, r\)/);
console.log('Android browser has a normal WebView and no app-managed password bridge.');
