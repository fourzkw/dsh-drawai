'use strict';

// A new document ID keeps the timelines of downloaded projects independent.
function downloadPoster(offer, highlighted = false) {
  const project = JSON.parse(document.getElementById('project').textContent);
  project.id = crypto.randomUUID();
  const node = project.pages[0].doc.nodes.find(n => n.id === 'offer');
  node.label = offer;
  node.style += highlighted
    ? 'fontSize=54;fontColor=#ac401a;fontStyle=1;'
    : 'fontSize=44;fontColor=#243f32;fontStyle=0;';
  const url = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '山野咖啡.drawai';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
