import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from '../frontend/node_modules/typescript/lib/typescript.js';
import { Converter } from '../frontend/node_modules/opencc-js/dist/esm/t2cn.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const simplify = Converter({ from: 'tw', to: 'cn' });
const catalogPath = path.join(root, 'backend/app/locales/en.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
const pending = new Map();
const backendPending = new Map();
function scan(directory) {
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, item.name);
    if (item.isDirectory()) { if (item.name !== 'i18n') scan(filename); continue; }
    if (!/\.tsx?$/.test(filename) || filename.includes('.test.')) continue;
    const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
    function visit(node) {
      if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)) && /[\u3400-\u9fff]/.test(node.text)) {
        const text = simplify(node.text).trim();
        if (!catalog[text]) {
          const locations = pending.get(text) ?? new Set();
          locations.add(path.relative(root, filename).replaceAll('\\', '/'));
          pending.set(text, locations);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
scan(path.join(root, 'frontend/src'));
function scanBackend(directory) {
  for (const item of fs.readdirSync(directory, {withFileTypes:true})) {
    const filename=path.join(directory,item.name);
    if(item.isDirectory()){scanBackend(filename);continue;}
    if(!/\.(py|html)$/.test(filename))continue;
    for(const match of fs.readFileSync(filename,'utf8').matchAll(/\b(?:t|translate|fail)\(\s*(['"])([^'"\r\n]+)\1/g)) {
      const text=simplify(match[2]);
      if(!/[\u3400-\u9fff]/.test(text)||catalog[text]||catalog[text.trim()])continue;
      const files=backendPending.get(text)??new Set();
      files.add(path.relative(root,filename).replaceAll('\\','/'));backendPending.set(text,files);
    }
  }
}
scanBackend(path.join(root,'backend/app'));
const report = {
  catalogEntries: Object.keys(catalog).length,
  // Candidates include import aliases and persisted domain values; review before migration.
  untranslatedLiteralCandidates: [...pending].map(([text, files]) => ({ text, files: [...files] })),
  untranslatedBackendMessages: [...backendPending].map(([text, files]) => ({text,files:[...files]})),
};
const output = path.join(root, 'outputs/i18n-coverage.json');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(`Catalog: ${report.catalogEntries}; frontend literal candidates: ${pending.size}; backend literal messages: ${backendPending.size}; report: ${output}`);
if(process.argv.includes('--check')&&(pending.size||backendPending.size))process.exitCode=1;
