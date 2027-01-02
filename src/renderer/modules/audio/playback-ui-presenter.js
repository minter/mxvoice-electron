import { setWaveformTrack } from './waveform.js';

function showActivePlayback({ songId, row, documentTarget = document }) {
  const title = row?.title || '';
  const artist = row?.artist ? `by ${row.artist}` : '';
  const nowPlaying = documentTarget.getElementById('song_now_playing');
  if (nowPlaying) {
    nowPlaying.textContent = '';
    const icon = documentTarget.createElement('i');
    icon.id = 'song_spinner';
    icon.className = 'fas fa-volume-up';
    nowPlaying.appendChild(icon);
    nowPlaying.appendChild(documentTarget.createTextNode(` ${title} ${artist}`));
    nowPlaying.style.display = '';
    nowPlaying.setAttribute('songid', String(songId));
  }

  const playButton = documentTarget.getElementById('play_button');
  if (playButton) {
    playButton.classList.add('d-none');
    playButton.removeAttribute('disabled');
  }
  documentTarget.getElementById('pause_button')?.classList.remove('d-none');
  documentTarget.getElementById('stop_button')?.removeAttribute('disabled');
}

function presentPlaybackStarted({ songId, row, source, documentTarget = document }) {
  setWaveformTrack({ source, row });
  showActivePlayback({ songId, row, documentTarget });
}

export { presentPlaybackStarted, showActivePlayback };
