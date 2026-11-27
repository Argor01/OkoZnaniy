import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/userSearch.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
const { matchesUserSearch } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const user = { id: 217, username: 'legacy_login', display_username: 'user2972',
  email: 'tester@example.invalid', first_name: 'Anna', last_name: 'Petrova' };
for (const term of ['user2972', '@user2972', '2972', ' @USER2972 ', '#2972', 'user29',
  'legacy', '@legacy_login', '217', 'anna petrova', 'tester@example.invalid', '', ' ']) {
  assert.equal(matchesUserSearch(user, term), true, term);
}
for (const term of ['user29720', '@user0000', '9876', 'missing', '9'.repeat(200)]) {
  assert.equal(matchesUserSearch(user, term), false, term);
}
assert.equal(matchesUserSearch({ id: 2972, display_username: 'user9876' }, 'user2972'), false);
assert.equal(matchesUserSearch({ id: 2972, display_username: 'user9876' }, '2972'), true);
assert.equal(matchesUserSearch({ username: 'CustomName', display_username: 'CustomName' }, '@customname'), true);
assert.equal(matchesUserSearch({ username: null, display_username: null }, '2972'), false);
for (const component of ['UserRolesSection', 'BlockingSection', 'BlockedUsersSection']) {
  const text = readFileSync(new URL(`../src/features/admin/components/Sections/${component}.tsx`, import.meta.url), 'utf8');
  assert.ok(text.includes('matchesUserSearch(user, searchText)'), component);
}
console.log('PASS: user search formats, normalization, legacy fields, nulls, IDs and all three admin consumers');
