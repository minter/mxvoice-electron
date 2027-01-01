/**
 * Controls Module
 * 
 * Handles UI control functions including font size adjustments, waveform display,
 * and advanced search toggles.
 * 
 * @module controls
 */

import { stepSongFontSize } from './song-font-size.js';
import Dom from '../dom-utils/index.js';
import { animateCSS, scaleScrollable } from '../utils/index.js';
import sharedState from '../shared-state.js';

// Import debug logger
let debugLog = null;
try {
  // Try to get debug logger from global scope
  if (window.debugLog) {
    debugLog = window.debugLog;
  }
} catch (_error) {
  // Debug logger not available
}

/**
 * Initialize the Controls module
 * @param {Object} options - Configuration options
 * @param {Object} options.electronAPI - Electron API reference
 * @returns {Object} Controls interface
 */
function initializeControls(options = {}) {
  const { electronAPI } = options;
  /** View > Increase Font Size: every song row, now and later (ui/song-font-size.js) */
  function increaseFontSize() {
    return stepSongFontSize(1, electronAPI);
  }

  /** View > Decrease Font Size */
  function decreaseFontSize() {
    return stepSongFontSize(-1, electronAPI);
  }

  /**
   * Toggle waveform display
   */
  function toggleWaveform() {
    if (!Dom.$('#waveform')) return;
    if (!Dom.hasClass('#waveform_button', 'active')) {
      Dom.removeClass('#waveform', 'hidden');
      Dom.addClass('#waveform_button', 'active');
      window.secureElectronAPI?.analytics?.trackEvent?.('waveform_viewed');
      animateCSS('#waveform', 'fadeInUp').then(completed => {
        if (!completed) return;
        // Create WaveSurfer when waveform becomes visible
        sharedState.get('createWaveSurfer')?.();
      });
    } else {
      Dom.removeClass('#waveform_button', 'active');
      animateCSS('#waveform', 'fadeOutDown').then(completed => {
        if (completed) Dom.addClass('#waveform', 'hidden');
      });
    }
  }
  
  /**
   * Toggle advanced search display
   */
  function toggleAdvancedSearch() {
    try {
      debugLog?.info("toggleAdvancedSearch called", { module: 'ui-controls', function: 'toggleAdvancedSearch' });
  
      const panel = Dom.$('#advanced-search');         // panel container
      const btn   = Dom.$('#advanced_search_button');  // the button
      const icon  = btn ? btn.querySelector('i') : null; // the FA icon INSIDE the button
  
      if (!panel) return;
  
      const isOpen = btn ? btn.getAttribute('aria-expanded') === 'true' : Dom.isVisible('#advanced-search');
  
      if (isOpen) {
        debugLog?.info("Hiding advanced search", { module: 'ui-controls', function: 'toggleAdvancedSearch' });
  
        // Icon: set to PLUS when closed
        if (icon) {
          Dom.removeClass(icon, 'fa-minus');
          Dom.addClass(icon,   'fa-plus');
        }
        if (btn) btn.setAttribute('aria-expanded', 'false');
  
        Dom.hide('#title-search');
        Dom.show('#omni_search');
        Dom.$('#omni_search')?.focus();
  
        // Animate out, then hide
        animateCSS('#advanced-search', 'fadeOutUp').then(completed => {
          if (!completed) return;
          Dom.hide('#advanced-search');
          scaleScrollable();
        });
      } else {
        debugLog?.info("Showing advanced search", { module: 'ui-controls', function: 'toggleAdvancedSearch' });
  
        // Icon: set to MINUS when open
        if (icon) {
          Dom.removeClass(icon, 'fa-plus');
          Dom.addClass(icon,   'fa-minus');
        }
        if (btn) btn.setAttribute('aria-expanded', 'true');
  
        Dom.show('#advanced-search');
        Dom.show('#title-search');
        Dom.$('#title-search')?.focus();
        Dom.hide('#omni_search');
  
        scaleScrollable();
        animateCSS('#advanced-search', 'fadeInDown');
      }
    } catch (error) {
      debugLog?.error("Error in toggleAdvancedSearch", { module: 'ui-controls', function: 'toggleAdvancedSearch', error });
    }
  }
  
  
  return {
    increaseFontSize,
    decreaseFontSize,
    toggleWaveform,
    toggleAdvancedSearch
  };
}

export {
  initializeControls
};

// Default export for module loading
export default initializeControls;
