import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readRequirements } from '../scripts/documents.mjs';
import { approvals, approve, EMPTY, fingerprint, ownPull, parse, render, versionOf } from '../scripts/record.mjs';

const RECORD = {
  state: { ...EMPTY, type: 'fix', branch: 'fix/REQ-12-x', blocked: 'a --> b <i>' },
  request: 'The e-mail can change.', requirements: '## Requirements\n\n- REQ-12-1 The size "one".', design: '---\nsize: normal\n---\n\n```html\n<!-- a comment -->\n```', summary: null,
};
const approved = (record, ...documents) => approve(record, documents, '2026-12-27T10:15:00Z');

test('a record survives being written and read', () => {
  assert.deepEqual(parse(render(RECORD)), RECORD);
  const fresh = { state: EMPTY, request: 'x', requirements: null, design: null, summary: null };
  assert.deepEqual(parse(render(fresh)), fresh);
  assert.deepEqual(parse(render({ ...RECORD, summary: 'Done.' })), { ...RECORD, summary: 'Done.' });
  // The state stays out of sight on github.com, whatever it holds.
  assert.match(render(RECORD), /^<!-- agent-workflow:state [^>]* -->\n/);
});

test('an edit on github.com with other line endings keeps the approval', () => {
  const record = approved(RECORD, 'requirements', 'design');
  assert.deepEqual(approvals(record), { requirements: true, design: true });
  const edited = render(record).replaceAll('\n', '\r\n').replace('## Requirements', '## Requirements  ');
  assert.deepEqual(approvals(parse(edited)), { requirements: true, design: true });
  assert.equal(fingerprint('\uFEFFa \r\nb\r\n\r\n'), fingerprint('a\nb'));
});

test('the two documents together have a name that every change of the text changes', () => {
  const { requirements, design } = RECORD;
  const version = versionOf(RECORD);
  assert.match(version, /^[0-9a-f]{12}$/);
  assert.equal(versionOf({ requirements: `${requirements.replaceAll('\n', '\r\n')}\n`, design }), version);
  const others = [{ requirements: `${requirements}.`, design }, { requirements, design: `${design}.` }, { requirements: design, design: requirements }, { requirements: `${requirements}\n${design}`, design: '' }].map(versionOf);
  assert.equal(new Set([version, ...others]).size, 5);
  for (const missing of [{ requirements, design: null }, { requirements: undefined, design }]) assert.equal(versionOf(missing), null);
});

test('any other change of the text ends it', () => {
  const record = approved(RECORD, 'requirements');
  assert.deepEqual(approvals(RECORD), { requirements: false, design: false });
  assert.deepEqual(approvals(record), { requirements: true, design: false });
  for (const text of ['## Requirements\n\n- REQ-12-1 The size "two".', '## Requirements\n- REQ-12-1 The size "one".', null]) assert.equal(approvals({ ...record, requirements: text }).requirements, false);
});

test('a changed requirement also ends the approval of the design', () => {
  const record = approved(RECORD, 'requirements', 'design');
  assert.deepEqual(approvals({ ...record, design: 'other' }), { requirements: true, design: false });
  const changed = { ...record, requirements: 'other' };
  assert.deepEqual(approvals(changed), { requirements: false, design: false });
  // The design was made for the old requirements, so approving the new ones does not bring it back.
  assert.deepEqual(approvals(approved(changed, 'requirements')), { requirements: true, design: false });
});

test('anything unknown or damaged is no record', () => {
  const body = render(RECORD);
  for (const damaged of [
    null, '', 'An ordinary issue.', `Quoted:\n${body}`, body.replace(/"v":\d+/, '"v":99'), body.replace('{"v"', '{v'), body.replace('"runs":[]', '"runs":null'), body.replace('"approvals":{}', '"approvals":[]'), body.replace('"approvals":{}', '"approvals":null'), body.replace(/state .* -->/, 'state null -->'),
    body.replace('<!-- /agent-workflow:requirements -->', ''), body.replace('<!-- agent-workflow:design -->', ''), `${body}\n<!-- agent-workflow:design -->\nx\n<!-- /agent-workflow:design -->`,
    body.replaceAll('agent-workflow:requirements', 'agent-workflow:other'),
  ]) assert.equal(parse(damaged), null, damaged);
});

test('the version of a record says in which form its documents are', () => {
  // Written out on purpose. When this fails because the headings or marks of the documents have changed, `v` in record.mjs has to change as well:
  // otherwise a reader of the other version finds no criteria in an approved document and takes it for done.
  const body = [
    '<!-- agent-workflow:state {"v":2,"type":"feature","branch":null,"approvals":{},"runs":[],"retried":{},"blocked":null} -->', '<!-- agent-workflow:requirements -->', '## Requirements', '- REQ-12-1 The e-mail can change.',
    '## Acceptance criteria', '- AC-12-1 (REQ-12-1) [test] One', '- AC-12-2 (REQ-12-1) [post-merge] Two', '- AC-12-3 (REQ-12-1) [manual] Three', '<!-- /agent-workflow:requirements -->',
  ].join('\n');
  assert.equal(EMPTY.v, 2);
  assert.deepEqual(readRequirements(parse(body).requirements, 12).criteria.map(({ id, marks }) => [id, ...marks]), [['AC-12-1', 'test'], ['AC-12-2', 'post-merge'], ['AC-12-3', 'manual']]);
  // The documents of version 1 had Turkish headings.
  assert.equal(parse(body.replace('"v":2', '"v":1')), null);
});

test('a document with our own marks is refused', () => {
  for (const mark of ['<!-- agent-workflow:design -->', '  <!-- /agent-workflow:requirements -->', '<!-- agent-workflow:state {} -->']) assert.throws(() => render({ ...RECORD, requirements: `a\n${mark}\nb` }), /agent-workflow/);
  assert.throws(() => render({ ...RECORD, design: 'x'.repeat(66_000) }), /Split the item/);
});

test('the pull request of an item is one that came after it got its branch', () => {
  const pull = (number, state, more) => ({ number, state, merged_at: null, ...more });
  const merged = (number) => pull(number, 'closed', { merged_at: 'then' });
  const found = (pulls, earlier) => { const [one, other] = [pulls, [...pulls].reverse()].map((list) => ownPull({ state: { ...EMPTY, earlier } }, list)?.number); assert.equal(one, other); return one; };
  assert.equal(found([]), undefined);
  assert.equal(found([pull(5, 'closed'), pull(8, 'closed')]), 8);
  assert.equal(found([pull(5, 'closed'), pull(6, 'open'), pull(8, 'closed')]), 6);
  // Whatever came after the merge belongs to the next item.
  assert.equal(found([pull(4, 'closed'), merged(5), merged(7), pull(9, 'open')]), 5);
  assert.equal(found([pull(4, 'closed'), merged(5), merged(7), pull(9, 'open')], { pull: 7 }), 9);
  assert.equal(found([merged(5), merged(7)], { pull: 7 }), undefined);
});
