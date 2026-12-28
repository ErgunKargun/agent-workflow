import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reaches } from '../scripts/globs.mjs';

test('a rule reaches into a folder when it names a place there', () => {
  for (const [rule, folder, expected] of [
    ['secrets/key.json', 'secrets/', true],
    ['/Secrets/key.json', 'secrets/', true],
    ['secrets/key.json', 'out/', false],
    ['*/key.json', 'out/', true],
    ['a/*/key.json', 'a/b/', true],
    ['a/b/c/key.json', 'a/', true],
    ['a/b/key.json', 'a/c/', false],
    // The last part is the file.
    ['a/b', 'a/b/', false],
    ['a/b', 'a/b/c/', false],
    ['a/**', 'a/b/c/', true],
    ['a/**/key.json', 'a/b/c/', true],
    ['a/**/key.json', 'b/', false],
    ['a/b**', 'a/x/', true],
    // These apply in every folder.
    ['key.json', 'secrets/', false],
    ['key**', 'secrets/', false],
    ['**/key.json', 'secrets/', false],
    ['**/secrets/key.json', 'secrets/', false],
  ]) assert.equal(reaches(rule, folder), expected, `${rule} in ${folder}`);
});
