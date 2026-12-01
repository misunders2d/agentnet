import assert from 'node:assert/strict';
import { parseCsv, csvPreview, CSV_PREVIEW_LIMIT, CSV_ROWS, CSV_COLUMNS } from '../web/src/features/Message.files.csvparse.ts';
import { svgProblem, SVG_PICTURE_LIMIT } from '../web/src/features/Message.files.svg.ts';
const bytes = text => new TextEncoder().encode(text);

// RFC 4180: quotes, doubled quotes, CRLF, line breaks and commas inside quotes.
assert.deepEqual(parseCsv('a,b,c\r\n1,"two, 2","say ""hi"""\r\n"multi\r\nline",,x\r\n').rows,
  [['a', 'b', 'c'], ['1', 'two, 2', 'say "hi"'], ['multi\r\nline', '', 'x']]);
assert.deepEqual(parseCsv('a,b\n1,2').rows, [['a', 'b'], ['1', '2']], 'LF and no final newline');
assert.deepEqual(parseCsv('\ufeffname\nПривіт 🌍').rows, [['name'], ['Привіт 🌍']], 'BOM dropped, Unicode kept');
assert.deepEqual(parseCsv('a,\n,""\n""').rows, [['a', ''], ['', ''], ['']], 'empty and quoted empty fields');
assert.deepEqual(parseCsv('').rows, []);
for (const bad of ['a,"open\n1,2', 'a,"x"y', 'a,b"c']) assert.throws(() => parseCsv(bad), /quote/);
const many = Array.from({ length: CSV_ROWS + 6 }, (_, i) => i).join('\n');
const cut = parseCsv(many);
assert.equal(cut.rows.length, CSV_ROWS + 1, 'header and CSV_ROWS rows'); assert.equal(cut.moreRows, true);
assert.equal(parseCsv(Array.from({ length: CSV_ROWS + 1 }, (_, i) => i).join('\n') + '\n').moreRows, false, 'exactly the cap is not cut');
const wide = parseCsv(Array.from({ length: CSV_COLUMNS + 3 }, (_, i) => 'c' + i).join(','));
assert.equal(wide.rows[0].length, CSV_COLUMNS); assert.equal(wide.moreColumns, true); assert.equal(wide.columns, CSV_COLUMNS);

assert.deepEqual(csvPreview(bytes('x,y\n1,2')), { table: { rows: [['x', 'y'], ['1', '2']], moreRows: false, moreColumns: false, columns: 2 } });
const raw = csvPreview(bytes('a,"broken\n'));
assert.equal(raw.raw, 'a,"broken\n'); assert.match(raw.problem, /not closed/); assert.equal(raw.cut, false);
assert.throws(() => csvPreview(new Uint8Array([0xc3, 0x28])), /not UTF-8/);
assert.throws(() => csvPreview(bytes('a,b\0c')), /binary/);
assert.throws(() => csvPreview(new Uint8Array(CSV_PREVIEW_LIMIT + 1)), /too large/);

// SVG: bounded UTF-8 text whose root is <svg>.
assert.equal(svgProblem(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')), '');
assert.equal(svgProblem(bytes('\ufeff<?xml version="1.0"?>\n<!-- c -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">\n<svg viewBox="0 0 1 1"></svg>')), '');
assert.match(svgProblem(bytes('<html><svg/></html>')), /not an SVG/);
assert.match(svgProblem(bytes('\x89PNG\r\n\x1a\n')), /binary|not an SVG/);
assert.match(svgProblem(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x20, 0xff])), /not UTF-8/);
assert.match(svgProblem(new Uint8Array(SVG_PICTURE_LIMIT + 1)), /too large/);
console.log('file viewers check PASS');
