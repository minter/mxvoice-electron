// The search panel owns one scrollport. The table header stays in place and
// CSS table rows reserve space above and below the mounted songs.
const VIRTUAL_THRESHOLD = 100;
const OVERSCAN = 10;
// Even the smallest supported font plus cell padding exceeds this height.
const MIN_HEIGHT = 16;
const ESTIMATE = 26;
let active;

// Prefix offsets let a scrollbar jump land on a song without mounting all
// the preceding rows. Replace estimates as wrapped titles are measured.
export class RowOffsets {
  constructor(count) {
    this.heights = new Float64Array(count).fill(ESTIMATE);
    this.offsets = new Float64Array(count + 1);
    this.rebuild(0);
  }

  rebuild(start) {
    for (let i = start; i < this.heights.length; i++) {
      this.offsets[i + 1] = this.offsets[i] + this.heights[i];
    }
  }

  indexAt(y) {
    let low = 0;
    let high = this.heights.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.offsets[mid + 1] <= y) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  remove(index) {
    this.heights.copyWithin(index, index + 1);
    this.heights = this.heights.subarray(0, -1);
    this.offsets = this.offsets.subarray(0, -1);
    this.rebuild(index);
  }

  measure(start, nodes) {
    let changed = false;
    for (const [i, node] of nodes.entries()) {
      const height = node.getBoundingClientRect().height;
      if (height && height !== this.heights[start + i]) {
        this.heights[start + i] = height;
        changed = true;
      }
    }
    if (changed) this.rebuild(start);
  }
}

export function disposeResults() {
  active?.dispose();
  active = null;
}

export function firstResult() {
  return active ? active.reveal(0) : document.querySelector('#search_results tbody tr.song');
}

export function moveResultSelection(current, step) {
  if (!active || current.parentElement !== active.body) return false;
  const index = Number(current.dataset.index) + step;
  current.removeAttribute('id');
  const next = active.reveal(index);
  if (next) next.id = 'selected_row';
  return true;
}

export function removeResult(songId) {
  active?.remove(songId);
}

export function mountResults(body, rows, createRow) {
  disposeResults();
  if (rows.length <= VIRTUAL_THRESHOLD) {
    const fragment = document.createDocumentFragment();
    for (const row of rows) fragment.appendChild(createRow(row));
    body.replaceChildren(fragment);
    return;
  }

  const table = body.parentElement;
  const viewport = table.parentElement;
  const mounted = new Map();
  let sizes = new RowOffsets(rows.length);
  let start = 0;
  let end = 0;
  let width = viewport.clientWidth;
  let font = getComputedStyle(body).getPropertyValue('--song-font-size');
  table.classList.add('virtual-results');
  body.replaceChildren();
  viewport.scrollTop = 0;

  function updateMetadata() {
    table.setAttribute('aria-rowcount', rows.length + 1);
    table.classList.toggle('has-info', rows.some(row => row.info));
  }

  function update(force = false) {
    if (!rows.length) return;
    const top = viewport.scrollTop;
    const height = viewport.clientHeight;
    const anchor = sizes.indexAt(top);
    const last = sizes.indexAt(top + height);
    if (!force && (start === 0 || anchor >= start + 3) &&
        (end === rows.length || last < end - 3)) return;

    const bottom = top > 0 && top + height >= viewport.scrollHeight - 1;
    const offset = top - sizes.offsets[anchor];
    start = Math.max(0, anchor - OVERSCAN);
    end = Math.min(rows.length, anchor + Math.ceil(height / MIN_HEIGHT) + OVERSCAN);
    for (const [index, node] of mounted) {
      if (index >= start && index < end) continue;
      // Existing playback, hotkey and edit actions target #selected_row.
      if (node.id === 'selected_row') node.hidden = true;
      else {
        node.remove();
        mounted.delete(index);
      }
    }

    const visible = [];
    let previous = null;
    for (let i = start; i < end; i++) {
      let node = mounted.get(i);
      if (!node) {
        node = createRow(rows[i]);
        node.dataset.index = i;
        node.setAttribute('aria-rowindex', i + 2);
        mounted.set(i, node);
      }
      if (node.hidden) node.hidden = false;
      const position = previous ? previous.nextElementSibling : body.firstElementChild;
      if (position !== node) body.insertBefore(node, position);
      visible.push(node);
      previous = node;
    }
    sizes.measure(start, visible);
    const offsets = sizes.offsets;
    body.style.setProperty('--above', offsets[start] + 'px');
    body.style.setProperty('--below', (offsets[rows.length] - offsets[end]) + 'px');
    viewport.scrollTop = bottom && end === rows.length ? viewport.scrollHeight : offsets[anchor] + offset;
  }

  function reveal(index) {
    if (index < 0 || index >= rows.length) return null;
    const top = sizes.offsets[index];
    const height = viewport.clientHeight - table.tHead.offsetHeight;
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (sizes.offsets[index + 1] > viewport.scrollTop + height) {
      viewport.scrollTop = sizes.offsets[index + 1] - height;
    }
    update();
    const node = mounted.get(index);
    node.scrollIntoView({ block: 'nearest' });
    return node;
  }

  function remove(id) {
    const index = rows.findIndex(row => String(row.id) === String(id));
    if (index < 0) return;
    rows.splice(index, 1);
    sizes.remove(index);
    mounted.get(index)?.remove();
    mounted.delete(index);
    // Re-key a snapshot so a retained selection keeps its DOM identity.
    const shifted = [...mounted].filter(([i]) => i > index);
    for (const [i] of shifted) mounted.delete(i);
    for (const [i, node] of shifted) {
      node.dataset.index = i - 1;
      node.setAttribute('aria-rowindex', i + 1);
      mounted.set(i - 1, node);
    }
    updateMetadata();
    update(true);
  }

  const onScroll = () => update();
  const observer = new ResizeObserver(() => {
    const newFont = getComputedStyle(body).getPropertyValue('--song-font-size');
    if (width !== viewport.clientWidth || font !== newFont) {
      const anchor = sizes.indexAt(viewport.scrollTop);
      width = viewport.clientWidth;
      font = newFont;
      sizes = new RowOffsets(rows.length);
      viewport.scrollTop = sizes.offsets[anchor];
    }
    update(true);
  });
  active = {
    body, reveal, remove,
    dispose() {
      observer.disconnect();
      viewport.removeEventListener('scroll', onScroll);
      table.classList.remove('virtual-results', 'has-info');
      table.removeAttribute('aria-rowcount');
      body.style.removeProperty('--above');
      body.style.removeProperty('--below');
    }
  };
  updateMetadata();
  update(true);
  viewport.addEventListener('scroll', onScroll);
  observer.observe(viewport);
  observer.observe(body);
}
