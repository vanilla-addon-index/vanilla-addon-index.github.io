import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notifyAdmin } from '../../scripts/notify-admin.mjs';

function run(counts,title,labelError) {
 const calls=[];
 notifyAdmin({repo:'example/repo',tell:'admin',counts},args=>{
  calls.push(args);
  if(args[0]==='api' && labelError) throw labelError;
  return args[0]==='issue' && args[1]==='list' ? JSON.stringify(title?[{number:12,title}]:[]) : '';
 });
 return calls;
}
const has=(calls,action)=>calls.some(args=>args[0]==='issue'&&args[1]===action);

test('imports alone create an assigned issue with a direct queue link',()=>{
 const calls=run({reports:0,suggestions:0,imports:2});
 const create=calls.find(args=>args[1]==='create'&&args[0]==='issue');
 assert.ok(create);assert.ok(create.includes('admin'));
 assert.ok(create.includes('Waiting for an admin: 0 reports, 0 suggestions, 2 imports'));
 assert.match(create[create.indexOf('--body')+1],/https:\/\/vanilla-addon-index.github.io\/admin\/import/);
 assert.deepEqual(calls.map(args=>args[0]==='api'?'api':args.slice(0,2).join(' ')),['issue list','api','issue create']);
});

test('only a missing label is created before opening an issue',()=>{
 const counts={reports:0,suggestions:0,imports:1};
 const missing=Object.assign(new Error('gh api failed'),{stderr:'gh: Not Found (HTTP 404)\n'});
 const calls=run(counts,undefined,missing);
 assert.deepEqual(calls[1],['api','repos/example/repo/labels/needs-admin']);
 assert.deepEqual(calls[2],['label','create','needs-admin','--color','d93f0b','--description','Something on the site is waiting for an admin','--repo','example/repo']);
 assert.equal(calls[3][1],'create');
 const unavailable=Object.assign(new Error('gh api failed'),{stderr:'gh: Internal Server Error (HTTP 500)\n'});
 assert.throws(()=>run(counts,undefined,unavailable),error=>error===unavailable);
});

test('unchanged counts stay quiet; decreases update without notifying',()=>{
 const title='Waiting for an admin: 1 reports, 2 suggestions, 3 imports';
 const unchanged=run({reports:1,suggestions:2,imports:3},title);
 assert.deepEqual(unchanged.map(args=>args.slice(0,2)),[['issue','list']]);
 const calls=run({reports:0,suggestions:1,imports:2},title);
 assert.equal(has(calls,'edit'),true);assert.equal(has(calls,'comment'),false);
});

test('new imports notify even when the overall total falls, and old titles remain compatible',()=>{
 for(const title of ['Waiting for an admin: 9 reports, 0 suggestions, 1 imports','Waiting for an admin: 9 reports, 0 suggestions']) {
  assert.equal(has(run({reports:0,suggestions:0,imports:2},title),'comment'),true);
 }
});

test('empty queues close the issue and missing counts cannot accidentally close it',()=>{
 assert.equal(has(run({reports:0,suggestions:0,imports:0},'Waiting for an admin: 0 reports, 0 suggestions, 1 imports'),'close'),true);
 assert.deepEqual(run({reports:0,suggestions:0,imports:0}).map(args=>args.slice(0,2)),[['issue','list']]);
 assert.throws(()=>run({reports:0,suggestions:0}),/Missing or invalid imports/);
});
