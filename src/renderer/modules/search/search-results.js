import sharedState from '../shared-state.js';
import { songDrag } from '../drag-drop/drag-drop-functions.js';
import { appendPlayedPill } from '../shows/played-pills.js';
import { formatDuration } from '../ui/song-label.js';

export function getCachedCategories() {
  return sharedState.get('categories') || {};
}

export function getCategoryName(code, categories = getCachedCategories()) {
  return code ? categories[code] || code : '';
}

export function renderResults(tbody, rows, fontSize) {
  if (!tbody) return;
  const categories = getCachedCategories();
  const fragment = document.createDocumentFragment();
  rows.forEach((row) => {
    const categoryName = getCategoryName(row.category, categories);
    const tr = document.createElement('tr');
    tr.className = 'song unselectable context-menu';
    tr.draggable = true;
    tr.style.fontSize = `${fontSize}px`;
    tr.setAttribute('songid', String(row.id));
    tr.addEventListener('dragstart', songDrag);

    const tdCategory = document.createElement('td');
    tdCategory.className = 'hide-1';
    if (categoryName) {
      const tag = document.createElement('span');
      tag.className = 'category-tag';
      tag.textContent = categoryName;
      tag.title = categoryName;
      tdCategory.appendChild(tag);
    }
    tr.appendChild(tdCategory);

    const tdInfo = document.createElement('td');
    tdInfo.className = 'hide-2';
    tdInfo.textContent = row.info || '';
    tr.appendChild(tdInfo);

    const tdTitle = document.createElement('td');
    tdTitle.className = 'song-title-cell';
    const titleText = document.createElement('span');
    titleText.className = 'song-title-text';
    titleText.textContent = row.title || '';
    titleText.title = row.title || '';
    tdTitle.appendChild(titleText);
    appendPlayedPill(tdTitle, row.id);
    tr.appendChild(tdTitle);

    const tdArtist = document.createElement('td');
    tdArtist.className = 'song-artist-cell';
    tdArtist.textContent = row.artist || '';
    tr.appendChild(tdArtist);

    const tdTime = document.createElement('td');
    tdTime.className = 'song-time-cell';
    tdTime.textContent = formatDuration(row.time || '');
    tr.appendChild(tdTime);

    fragment.appendChild(tr);
  });
  tbody.replaceChildren(fragment);
}
