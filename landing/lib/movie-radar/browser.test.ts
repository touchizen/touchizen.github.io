import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('keeps lookbehind out of the radar page runtime imports', () => {
  const visited = new Set<string>();
  function scan(file: string) {
    if (visited.has(file)) return;
    visited.add(file);
    const source = readFileSync(file, 'utf8');
    expect(source, file).not.toMatch(/\(\?<[=!]/);
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    for (const statement of ast.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const clause = statement.importClause;
      if (clause?.isTypeOnly) continue;
      if (clause && !clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings)
        && clause.namedBindings.elements.every(element => element.isTypeOnly)) continue;
      const name = statement.moduleSpecifier.text;
      if (!name.startsWith('.') && !name.startsWith('@/')) continue;
      const base = name.startsWith('@/') ? resolve(name.slice(2)) : resolve(dirname(file), name);
      const target = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map(ext => base + ext).find(candidate => existsSync(candidate));
      if (target && /\.tsx?$/.test(target)) scan(target);
    }
  }
  scan(resolve('app/(main)/[lang]/movie-radar/page.tsx'));
});
