/** Server-owned demonstration workload. Candidate isolates receive args only. */
export const OWNED_WORKLOAD = Object.freeze({
  id:'owned-js-module-v1',version:1,
  fixtures:{exportName:'normalizeTag',
    development:[
      {id:'empty',args:[''],expected:''},
      {id:'trim',args:['  Hello  '],expected:'hello'},
      {id:'spaces',args:['One   Two'],expected:'one-two'},
      {id:'tabs',args:['A\tB'],expected:'a-b'},
      {id:'newline',args:[' A\nB '],expected:'a-b'},
      {id:'digits',args:[123],expected:'123'},
      {id:'case',args:['MiXeD'],expected:'mixed'},
      {id:'punctuation',args:['a/b.c'],expected:'a/b.c'},
    ],
    holdout:[
      {id:'unicode-case',args:[' ÉCOLE '],expected:'école'},
      {id:'unicode-space',args:['north\u00a0south'],expected:'north-south'},
      {id:'many-space-types',args:['\t One \n Two \r '],expected:'one-two'},
      {id:'already-normal',args:['research-ready'],expected:'research-ready'},
    ],
  },
});

export const OWNED_BASELINE_SOURCE = `export function normalizeTag(value) {
  const input = String(value).trim();
  const output = [];
  let whitespacePending = false;
  for (const character of input) {
    if (/\\s/.test(character)) {
      whitespacePending = output.length > 0;
    } else {
      if (whitespacePending) {
        output.push('-');
        whitespacePending = false;
      }
      output.push(character.toLowerCase());
    }
  }
  return output.join('');
}\n`;
export const OWNED_IMPROVEMENT_SOURCE = `export function normalizeTag(value) { return String(value).trim().toLowerCase().replace(/\\s+/g, '-'); }\n`;
export const OWNED_REGRESSION_SOURCE = `export function normalizeTag(value) { return String(value).trim().replace(/\\s+/g, '-'); }\n`;

export const OWNED_REPOSITORY_FILES = Object.freeze([
  {path:'src/normalize-tag.js',mode:'100644',content:OWNED_BASELINE_SOURCE},
  {path:'README.md',mode:'100644',content:'# Owned repository execution example\n\nNormalize a tag while preserving the independent required inventory. This is a real small JavaScript repository used to verify repository execution; its results do not establish performance on other repositories.\n'},
  {path:'tests/required-inventory.json',mode:'100644',content:JSON.stringify({workload:OWNED_WORKLOAD.id,development:OWNED_WORKLOAD.fixtures.development.map(row=>row.id),holdout:OWNED_WORKLOAD.fixtures.holdout.map(row=>row.id)},null,2)+'\n'},
]);
