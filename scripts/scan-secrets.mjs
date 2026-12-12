import {execFileSync} from 'node:child_process';
import {readFileSync,lstatSync} from 'node:fs';
// Fast high-confidence guard; complements GitHub secret scanning, not a complete DLP system.
const files=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const patterns=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/\b(?:sk_live_|sk_test_|whsec_)[A-Za-z0-9]{24,}/,/\bgh[pousr]_[A-Za-z0-9]{30,}/,/\bgithub_pat_[A-Za-z0-9_]{40,}/,/\bAKIA[A-Z0-9]{16}\b/,/\bGOCSPX-[A-Za-z0-9_-]{20,}/];
const forbidden=/(?:^|\/)(?:\.env(?:\..*)?|\.dev\.vars.*|credentials.*\.json|service-account.*\.json)$|\.(?:key|pem|p12|pfx|dump|sqlite3?)$/i;
const bad=[];
for(const path of files){if(path==='scripts/scan-secrets.mjs')continue;if(!lstatSync(path).isFile()){bad.push(path);continue;}if(forbidden.test(path)&&!path.endsWith('.env.example')){bad.push(path);continue;}const bytes=readFileSync(path);if(bytes.includes(0))continue;const text=bytes.toString('utf8');if(patterns.some(pattern=>pattern.test(text)))bad.push(path);}
if(bad.length){console.error('Possible secret or private artifact found. Inspect these paths; values are never printed:');for(const path of bad)console.error(path);process.exit(1);}console.log(`Secret guard passed (${files.length} source files).`);
