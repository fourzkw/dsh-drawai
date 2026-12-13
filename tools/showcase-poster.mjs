import { readFileSync } from 'node:fs';
import { styleWithSvgMarkup } from '../src/style-kernel.js';

export const illustration = readFileSync(new URL('../showcase/home/mountains.svg', import.meta.url), 'utf8').trim();

// Mirror the recorded poster. Embed the illustration in the document, so the
// download can be opened in a different workspace without a media directory.
const label = (id, text, y, h, size, bold = false) => ({
  id, label: text, x: 72, y, w: 456, h,
  style: 'text=1;html=0;fillColor=none;strokeColor=none;align=center;verticalAlign=middle;fontFamily=Microsoft YaHei;'
    + (size ? 'fontSize=' + size + ';fontColor=#243f32;fontStyle=' + Number(bold) + ';' : ''),
});
const nodes = [
  { id: 'paper', label: '', x: 60, y: 35, w: 480, h: 640, style: 'rounded=0;fillColor=#fbf1da;strokeColor=none;' },
  label('shop', '山野咖啡', 77, 96, 64, true),
  label('brand', 'M O U N T A I N   C O F F E E', 173, 40, 18, true),
  { id: 'landscape', label: '', x: 60, y: 227, w: 480, h: 248, style: styleWithSvgMarkup('', illustration) },
  label('date', '周六开业', 485, 50, 28),
  label('offer', '第二杯半价', 545, 88),
];
export const project = {
  format: 'dsh-drawai', schemaVersion: 1,
  pages: [{ id: 'poster', name: '山野咖啡', doc: { version: 2, meta: { layout: 'none' }, nodes, edges: [] } }],
};
