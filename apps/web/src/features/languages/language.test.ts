import { describe, expect, it } from 'vitest';

import catalog from '../../../../../contracts/languages.json';
import { driverSkeleton, editorSyntax, sourceFileName } from './language';

describe('language metadata', () => {
  it.each(Object.entries(catalog.languages))(
    'derives %s highlighting and editor files from the catalog',
    (id, { files }) => {
      expect(sourceFileName(id, 'ACM')).toBe(files.driverFile);
      expect(sourceFileName(id, 'CORE')).toBe(files.solutionFile ?? 'solution.txt');
      if (!files.solutionFile) expect(driverSkeleton(id)).toBeUndefined();
      if (files.driverFile.endsWith('.cpp') || files.driverFile.endsWith('.c')) {
        expect(editorSyntax(id)).toBe('cpp');
        if (files.solutionFile) expect(driverSkeleton(id)).toContain(files.solutionFile);
      }
    },
  );
  it.each([
    ['c', 'Main.c', 'solution.c'],
    ['cpp', 'Main.cpp', 'solution.cpp'],
    ['pypy', 'Main.py', 'solution.py'],
    ['java', 'Main.java', 'Solution.java'],
  ])('exports %s using its ACM and CORE file names', (id, driver, solution) => {
    expect(sourceFileName(id, 'ACM')).toBe(driver);
    expect(sourceFileName(id, 'CORE')).toBe(solution);
  });

  it('keeps unknown languages usable as plain text without guessing a file extension', () => {
    expect(sourceFileName('future-language', 'ACM')).toBe('solution.txt');
    expect(editorSyntax('future-language')).toBe('plain');
    expect(editorSyntax('constructor')).toBe('plain');
    expect(driverSkeleton('constructor')).toBeUndefined();
    expect(editorSyntax('pypy')).toBe('python');
    expect(editorSyntax('java')).toBe('java');
  });
});
