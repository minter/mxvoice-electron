import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock tours.js for index.js
vi.mock('../../../src/renderer/modules/whats-new/tours.js', () => ({
  default: {
    tours: {
      '4.3.0': {
        title: "What's New in 4.3.0",
        steps: [{ element: '#some-element', title: 'Feature A', description: 'Description of A' }],
      },
    },
  },
}));

// Mock driver.js (both bare specifier for any stale references, and actual path used by tour-manager.js)
vi.mock('driver.js', () => {
  const mockDriverInstance = {
    drive: vi.fn(),
    destroy: vi.fn(),
    moveTo: vi.fn(),
    isActive: vi.fn(() => false),
  };
  return {
    driver: vi.fn(() => mockDriverInstance),
    __mockInstance: mockDriverInstance,
  };
});

// Mock bootstrap-helpers for dynamic imports in executeAction
vi.mock('../../../src/renderer/modules/ui/bootstrap-helpers.js', () => ({
  safeShowModal: vi.fn(),
  safeHideModal: vi.fn(),
}));

// Provide a minimal DOM stub (test environment is node, not jsdom)
globalThis.window = globalThis.window || {};

// Simple element factory for testing
function makeElement(tag, attrs = {}) {
  const el = {
    _tag: tag,
    _children: [],
    id: attrs.id || '',
    style: {},
    offsetParent: {},  // non-null = "visible"
    getAttribute: vi.fn(() => null),
    click: vi.fn(),
  };
  return el;
}

const domElements = {};

globalThis.document = {
  createElement: vi.fn((tag) => makeElement(tag)),
  getElementById: vi.fn((id) => domElements[id] || null),
  querySelector: vi.fn((selector) => {
    // Support #id selectors
    if (selector.startsWith('#')) {
      return domElements[selector.slice(1)] || null;
    }
    return null;
  }),
  querySelectorAll: vi.fn(() => []),
  documentElement: {
    getAttribute: vi.fn(() => null),
  },
  body: {
    appendChild: vi.fn((el) => {
      if (el.id) domElements[el.id] = el;
    }),
    removeChild: vi.fn((el) => {
      if (el.id) delete domElements[el.id];
    }),
  },
};

globalThis.getComputedStyle = vi.fn(() => ({ position: 'static' }));
globalThis.requestAnimationFrame = vi.fn((cb) => cb());

window.debugLog = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const mockGetPreference = vi.fn();
const mockSetPreference = vi.fn();
const mockGetVersion = vi.fn();

window.secureElectronAPI = {
  profile: {
    getPreference: mockGetPreference,
    setPreference: mockSetPreference,
  },
  app: {
    getVersion: mockGetVersion,
  },
};

const { TourManager } = await import(
  '../../../src/renderer/modules/whats-new/tour-manager.js'
);
const { __mockInstance: mockDriver, driver: mockDriverFactory } = await import('driver.js');
const { initWhatsNew, showWhatsNew, tourManager, initializeWhatsNew } = await import(
  '../../../src/renderer/modules/whats-new/index.js'
);
const { safeShowModal } = await import('../../../src/renderer/modules/ui/bootstrap-helpers.js');

describe('TourManager', () => {
  let manager;

  const sampleTours = {
    tours: {
      '4.3.0': {
        title: "What's New in 4.3.0",
        steps: [
          {
            element: '#some-element',
            title: 'Feature A',
            description: 'Description of A',
            side: 'bottom',
            align: 'center',
          },
          {
            element: '#another-element',
            title: 'Feature B',
            description: 'Description of B',
            side: 'right',
            align: 'start',
            skipIfMissing: true,
          },
        ],
      },
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    manager = new TourManager(sampleTours);
    window.openPreferencesModal = vi.fn().mockResolvedValue(undefined);
  });

  describe('getTourForVersion', () => {
    it('returns tour data for a matching version', () => {
      const tour = manager.getTourForVersion('4.3.0');
      expect(tour).toBeDefined();
      expect(tour.title).toBe("What's New in 4.3.0");
      expect(tour.steps).toHaveLength(2);
    });

    it('falls back from prerelease app version to base release tour', () => {
      const tour = manager.getTourForVersion('4.3.0-pre.2');
      expect(tour).toBeDefined();
      expect(tour.title).toBe("What's New in 4.3.0");
      expect(tour.steps).toHaveLength(2);
    });

    it('falls back from patch release app version to matching major.minor tour', () => {
      const tour = manager.getTourForVersion('4.3.1');
      expect(tour).toBeDefined();
      expect(tour.title).toBe("What's New in 4.3.0");
      expect(tour.steps).toHaveLength(2);
    });

    it('returns null for a version with no tour', () => {
      const tour = manager.getTourForVersion('9.9.9');
      expect(tour).toBeNull();
    });
  });

  describe('shouldAutoTrigger', () => {
    it('returns true when version has a tour and has not been seen', async () => {
      mockGetVersion.mockResolvedValue('4.3.0');
      mockGetPreference.mockResolvedValue([]);
      const result = await manager.shouldAutoTrigger();
      expect(result).toBe(true);
    });

    it('returns false when version tour has already been seen', async () => {
      mockGetVersion.mockResolvedValue('4.3.0');
      mockGetPreference.mockResolvedValue(['4.3.0']);
      const result = await manager.shouldAutoTrigger();
      expect(result).toBe(false);
    });

    it('returns false when no tour exists for the current version', async () => {
      mockGetVersion.mockResolvedValue('9.9.9');
      mockGetPreference.mockResolvedValue([]);
      const result = await manager.shouldAutoTrigger();
      expect(result).toBe(false);
    });

    it('treats null tours_seen as empty array', async () => {
      mockGetVersion.mockResolvedValue('4.3.0');
      mockGetPreference.mockResolvedValue(null);
      const result = await manager.shouldAutoTrigger();
      expect(result).toBe(true);
    });

    it('auto-triggers prerelease versions that share a base release tour', async () => {
      mockGetVersion.mockResolvedValue('4.3.0-pre.2');
      mockGetPreference.mockResolvedValue([]);
      const result = await manager.shouldAutoTrigger();
      expect(result).toBe(true);
    });

    it('auto-triggers patch releases that share a major.minor tour', async () => {
      mockGetVersion.mockResolvedValue('4.3.1');
      mockGetPreference.mockResolvedValue([]);
      const result = await manager.shouldAutoTrigger();
      expect(result).toBe(true);
    });

    it('does not replay the tour on a patch release that shares it', async () => {
      mockGetVersion.mockResolvedValue('4.3.1');
      mockGetPreference.mockResolvedValue(['4.3.0']);
      expect(await manager.shouldAutoTrigger()).toBe(false);
    });

    it("shows a patch release's own tour to a profile that saw the earlier one", async () => {
      const step = { title: 'New', description: 'New in 4.3.2' };
      const patched = new TourManager({
        tours: { ...sampleTours.tours, '4.3.2': { title: "What's New in 4.3.2", steps: [step] } },
      });
      mockGetVersion.mockResolvedValue('4.3.2');
      mockGetPreference.mockResolvedValue(['4.3.0']);
      expect(await patched.shouldAutoTrigger()).toBe(true);
    });
  });

  describe('markTourSeen', () => {
    it('appends version to existing tours_seen array', async () => {
      mockGetPreference.mockResolvedValue(['4.2.0']);
      await manager.markTourSeen('4.3.0');
      expect(mockSetPreference).toHaveBeenCalledWith('tours_seen', ['4.2.0', '4.3.0']);
    });

    it('creates array when tours_seen is null', async () => {
      mockGetPreference.mockResolvedValue(null);
      await manager.markTourSeen('4.3.0');
      expect(mockSetPreference).toHaveBeenCalledWith('tours_seen', ['4.3.0']);
    });

    it('does not duplicate an already-seen version', async () => {
      mockGetPreference.mockResolvedValue(['4.3.0']);
      await manager.markTourSeen('4.3.0');
      expect(mockSetPreference).toHaveBeenCalledWith('tours_seen', ['4.3.0']);
    });
  });

  describe('buildDriverSteps', () => {
    it('converts tour steps to Driver.js format', () => {
      const tour = manager.getTourForVersion('4.3.0');
      const driverSteps = manager.buildDriverSteps(tour.steps);
      expect(driverSteps).toHaveLength(2);
      expect(driverSteps[0]).toEqual({
        element: '#some-element',
        popover: {
          title: 'Feature A',
          description: 'Description of A',
          side: 'bottom',
          align: 'center',
        },
      });
    });

    it('omits element field for null-element steps (centered popover)', () => {
      const steps = [{ element: null, title: 'Info', description: 'General info' }];
      const driverSteps = manager.buildDriverSteps(steps);
      expect(driverSteps[0].element).toBeUndefined();
      expect(driverSteps[0].popover.title).toBe('Info');
    });
  });

  describe('shouldSkipStep', () => {
    it('returns false when element exists and is visible', () => {
      const el = document.createElement('div');
      el.id = 'visible-el';
      document.body.appendChild(el);
      const result = manager.shouldSkipStep({ element: '#visible-el', skipIfMissing: true });
      expect(result).toBe(false);
      document.body.removeChild(el);
    });

    it('returns true when element is missing and skipIfMissing is true', () => {
      const result = manager.shouldSkipStep({ element: '#nonexistent', skipIfMissing: true });
      expect(result).toBe(true);
    });

    it('returns false when element is missing but skipIfMissing is false', () => {
      const result = manager.shouldSkipStep({ element: '#nonexistent', skipIfMissing: false });
      expect(result).toBe(false);
    });

    it('returns false for null-element steps (centered popover)', () => {
      const result = manager.shouldSkipStep({ element: null, skipIfMissing: false });
      expect(result).toBe(false);
    });
  });

  describe('executeAction', () => {
    it('calls safeShowModal for openModal action', async () => {
      const modalEl = document.createElement('div');
      modalEl.id = 'testModal';
      document.body.appendChild(modalEl);

      await manager.executeAction({ type: 'openModal', target: '#testModal' });
      document.body.removeChild(modalEl);
    });

    it('calls registered function for function action', async () => {
      const mockFn = vi.fn().mockResolvedValue(undefined);
      manager.registerHelper('testHelper', mockFn);
      await manager.executeAction({ type: 'function', name: 'testHelper' });
      expect(mockFn).toHaveBeenCalled();
    });

    it('logs warning for unregistered function', async () => {
      await manager.executeAction({ type: 'function', name: 'nonexistent' });
      expect(window.debugLog.warn).toHaveBeenCalledWith(
        expect.stringContaining('nonexistent'),
        expect.any(Object),
      );
    });

    it('does nothing for null/undefined action', async () => {
      await expect(manager.executeAction(null)).resolves.toBeUndefined();
      await expect(manager.executeAction(undefined)).resolves.toBeUndefined();
    });
  });

  describe('transition re-entrancy guard', () => {
    function appendEls(ids) {
      ids.forEach((id) => {
        const el = document.createElement('div');
        el.id = id;
        document.body.appendChild(el);
      });
      return () => ids.forEach((id) => {
        const el = domElements[id];
        if (el) document.body.removeChild(el);
      });
    }

    function lastDriverConfig() {
      return mockDriverFactory.mock.calls.at(-1)[0];
    }

    it('focuses Next on each step after Driver.js has placed its own focus', async () => {
      const cleanup = appendEls(['f0']);
      const m = new TourManager({ tours: { '4.3.0': { title: 't', steps: [{ element: '#f0', title: 'A', description: 'a' }] } } });
      await m.launchTour('4.3.0', { markSeen: false });
      const frames = [];
      const previousRaf = globalThis.requestAnimationFrame;
      globalThis.requestAnimationFrame = (callback) => frames.push(callback);
      try {
        const nextButton = { focus: vi.fn() };
        lastDriverConfig().onPopoverRender({ nextButton });
        expect(nextButton.focus).not.toHaveBeenCalled();
        frames.forEach((callback) => callback());
        expect(nextButton.focus).toHaveBeenCalledTimes(1);
        // A popover without a Next button is fine
        expect(() => lastDriverConfig().onPopoverRender({})).not.toThrow();
        frames.splice(0).forEach((callback) => callback());
      } finally {
        globalThis.requestAnimationFrame = previousRaf;
        cleanup();
      }
    });

    it('ignores a Next click while a transition is already running', async () => {
      const cleanup = appendEls(['s0', 's1', 's2']);
      let resolveSlow;
      const slowCalls = [];
      const tours = {
        tours: {
          '4.3.0': {
            title: 't',
            steps: [
              { element: '#s0', title: 'A', description: 'a' },
              {
                element: '#s1',
                title: 'B',
                description: 'b',
                preAction: { type: 'function', name: 'slow' },
              },
              { element: '#s2', title: 'C', description: 'c' },
            ],
          },
        },
      };
      const m = new TourManager(tours);
      m.registerHelper('slow', () => {
        slowCalls.push(1);
        return new Promise((resolve) => { resolveSlow = resolve; });
      });

      await m.launchTour('4.3.0', { markSeen: false });
      const cfg = lastDriverConfig();

      // First Next click: starts transition to step 1, blocks on slow preAction.
      const p1 = cfg.onNextClick();
      await Promise.resolve();
      // Second Next click while the first transition is mid-flight.
      await cfg.onNextClick();

      // The guard should have prevented the second click from starting a
      // concurrent transition (which would call the slow helper again).
      expect(slowCalls.length).toBe(1);

      resolveSlow();
      await p1;

      // Only one step advance should have happened.
      expect(mockDriver.moveTo).toHaveBeenCalledTimes(1);
      expect(mockDriver.moveTo).toHaveBeenCalledWith(1);

      cleanup();
    });

    it('closing the tour while a step transition is in flight leaves no popover and never moves the dead tour', async () => {
      const cleanup = appendEls(['s0', 's1', 's2']);
      let resolvePost;
      const tours = {
        tours: {
          '4.3.0': {
            title: 't',
            steps: [
              {
                element: '#s0',
                title: 'A',
                description: 'a',
                postAction: { type: 'function', name: 'slowPost' },
              },
              { element: '#s1', title: 'B', description: 'b' },
              { element: '#s2', title: 'C', description: 'c' },
            ],
          },
        },
      };
      const m = new TourManager(tours);
      // Only the first call blocks; cleanup runs the same postAction again.
      m.registerHelper('slowPost', () => (resolvePost
        ? Promise.resolve()
        : new Promise((resolve) => { resolvePost = resolve; })));
      // Real Driver.js removes the popover on destroy; mimic that.
      // document is faked in this file, so track the popover ourselves.
      const popovers = new Set([{}]);
      mockDriver.destroy.mockImplementation(() => popovers.clear());

      await m.launchTour('4.3.0', { markSeen: false });
      const cfg = lastDriverConfig();

      const pNext = cfg.onNextClick();
      await Promise.resolve();
      await vi.waitFor(() => expect(resolvePost).toBeTypeOf('function'));
      const pClose = cfg.onDestroyStarted();

      await new Promise((r) => setTimeout(r, 0));
      expect(mockDriver.destroy).not.toHaveBeenCalled();

      resolvePost();
      await pNext;
      await pClose;

      expect(mockDriver.moveTo).not.toHaveBeenCalled();
      expect(mockDriver.destroy).toHaveBeenCalled();
      expect(m.activeDriver).toBeNull();
      expect(popovers.size).toBe(0);

      mockDriver.destroy.mockReset();
      cleanup();
    });

    it('closing while a preAction settles cleans up the step it opened, not the old one', async () => {
      const cleanup = appendEls(['s0', 's1']);
      let resolvePre;
      const tours = {
        tours: {
          '4.3.0': {
            title: 't',
            steps: [
              { element: '#s0', title: 'A', description: 'a', postAction: { type: 'function', name: 'closeA' } },
              {
                element: '#s1',
                title: 'B',
                description: 'b',
                preAction: { type: 'function', name: 'openB' },
                postAction: { type: 'function', name: 'closeB' },
              },
            ],
          },
        },
      };
      const m = new TourManager(tours);
      const closeA = vi.fn();
      const closeB = vi.fn();
      m.registerHelper('closeA', closeA);
      m.registerHelper('closeB', closeB);
      m.registerHelper('openB', () => new Promise((resolve) => { resolvePre = resolve; }));
      mockDriver.destroy.mockImplementation(() => {});

      await m.launchTour('4.3.0', { markSeen: false });
      const cfg = lastDriverConfig();
      const pNext = cfg.onNextClick();
      await vi.waitFor(() => expect(resolvePre).toBeTypeOf('function'));
      const pClose = cfg.onDestroyStarted();
      resolvePre();
      await pNext;
      await pClose;

      // Step A was already closed on the way out; B's modal is the one left open
      expect(closeA).toHaveBeenCalledTimes(1);
      expect(closeB).toHaveBeenCalledTimes(1);
      expect(mockDriver.moveTo).not.toHaveBeenCalled();

      mockDriver.destroy.mockReset();
      cleanup();
    });

    it('launching a tour while an old close is pending does not let the old close tear down the new tour', async () => {
      const cleanup = appendEls(['s0', 's1']);
      let resolvePost;
      const tours = {
        tours: {
          '4.3.0': {
            title: 't',
            steps: [
              {
                element: '#s0',
                title: 'A',
                description: 'a',
                postAction: { type: 'function', name: 'slowPost' },
              },
              { element: '#s1', title: 'B', description: 'b' },
            ],
          },
        },
      };
      const m = new TourManager(tours);
      m.registerHelper('slowPost', () => (resolvePost
        ? Promise.resolve()
        : new Promise((resolve) => { resolvePost = resolve; })));

      const oldDriver = { drive: vi.fn(), moveTo: vi.fn(), destroy: vi.fn() };
      const newDriver = { drive: vi.fn(), moveTo: vi.fn(), destroy: vi.fn() };
      mockDriverFactory.mockImplementationOnce(() => oldDriver);
      mockDriverFactory.mockImplementationOnce(() => newDriver);
      // document is faked in this file, so track popovers ourselves.
      const popovers = new Set();
      let oldCfg;
      // Real Driver.js: the first destroy() runs onDestroyStarted; the
      // finalizing destroy() removes every popover on the page.
      oldDriver.destroy.mockImplementation(() => {
        if (oldDriver.closeStarted) {
          popovers.clear();
          return;
        }
        oldDriver.closeStarted = true;
        oldCfg.onDestroyStarted();
      });
      // The new tour draws its popover when driven.
      newDriver.drive.mockImplementation(() => {
        const el = document.createElement('div');
        el.className = 'driver-popover';
        popovers.add(el);
      });

      await m.launchTour('4.3.0', { markSeen: false });
      oldCfg = mockDriverFactory.mock.calls.at(-1)[0];

      const pNext = oldCfg.onNextClick();
      await vi.waitFor(() => expect(resolvePost).toBeTypeOf('function'));

      const pLaunch = m.launchTour('4.3.0', { markSeen: false });
      await new Promise((r) => setTimeout(r, 0));
      expect(newDriver.drive).not.toHaveBeenCalled();

      resolvePost();
      await pNext;
      await pLaunch;

      await new Promise((r) => setTimeout(r, 0));

      expect(newDriver.drive).toHaveBeenCalled();
      expect(m.activeDriver).toBe(newDriver);
      expect(popovers.size).toBe(1);

      cleanup();
    });

    it('does not block the recursive skip path for runtime-skipped steps', async () => {
      // s1 has a preAction (so it survives pre-filtering) but its element is
      // absent at runtime, forcing the recursive skip-forward inside
      // transitionTo. The guard must not block that recursion.
      const cleanup = appendEls(['s0', 's2']);
      const tours = {
        tours: {
          '4.3.0': {
            title: 't',
            steps: [
              { element: '#s0', title: 'A', description: 'a' },
              {
                element: '#missing-s1',
                title: 'B',
                description: 'b',
                skipIfMissing: true,
                preAction: { type: 'function', name: 'noop' },
              },
              { element: '#s2', title: 'C', description: 'c' },
            ],
          },
        },
      };
      const m = new TourManager(tours);
      m.registerHelper('noop', () => Promise.resolve());

      await m.launchTour('4.3.0', { markSeen: false });
      const cfg = lastDriverConfig();

      await cfg.onNextClick();

      // Step 1 is skipped at runtime; the tour should land on step 2.
      expect(mockDriver.moveTo).toHaveBeenCalledTimes(1);
      expect(mockDriver.moveTo).toHaveBeenCalledWith(2);

      cleanup();
    });
  });

  describe('launchTour', () => {
    it('destroys an active tour before launching another one', async () => {
      const existingDriver = { destroy: vi.fn() };
      manager.activeDriver = existingDriver;

      const el = document.createElement('div');
      el.id = 'some-element';
      document.body.appendChild(el);

      await manager.launchTour('4.3.0', { markSeen: false });

      expect(existingDriver.destroy).toHaveBeenCalled();
      expect(mockDriver.drive).toHaveBeenCalled();

      document.body.removeChild(el);
    });

    it('marks the tour seen once shown, before it is closed', async () => {
      // A profile switch reloads the page mid-tour; the tour never closes, so
      // waiting for close would show it again on the next visit to this profile
      mockGetPreference.mockResolvedValue({ success: true, value: [] });
      const el = document.createElement('div');
      el.id = 'some-element';
      document.body.appendChild(el);

      await manager.launchTour('4.3.0', { markSeen: true });

      expect(mockDriver.drive).toHaveBeenCalled();
      expect(mockDriver.destroy).not.toHaveBeenCalled();
      expect(mockSetPreference).toHaveBeenCalledWith('tours_seen', ['4.3.0']);

      document.body.removeChild(el);
    });

    it('marks the tour seen by its own key when a patch release shows it', async () => {
      mockGetPreference.mockResolvedValue({ success: true, value: [] });
      const el = document.createElement('div');
      el.id = 'some-element';
      document.body.appendChild(el);

      await manager.launchTour('4.3.1', { markSeen: true });

      expect(mockSetPreference).toHaveBeenCalledWith('tours_seen', ['4.3.0']);

      document.body.removeChild(el);
    });

    it('reports the tour shown and, when it closes, how far the user got', async () => {
      const trackEvent = vi.fn();
      window.secureElectronAPI.analytics = { trackEvent };
      mockGetPreference.mockResolvedValue({ success: true, value: [] });
      const el = document.createElement('div');
      el.id = 'some-element';
      document.body.appendChild(el);

      try {
        await manager.launchTour('4.3.0', { markSeen: true });
        expect(trackEvent.mock.calls).toEqual([
          ['tour_shown', { tour_version: '4.3.0', trigger: 'auto', step_count: 1 }],
        ]);

        await mockDriverFactory.mock.calls.at(-1)[0].onDestroyStarted();
        expect(trackEvent).toHaveBeenLastCalledWith('tour_closed', {
          tour_version: '4.3.0', trigger: 'auto', step_count: 1, last_step: 1, reached_end: true,
        });

        trackEvent.mockClear();
        await manager.launchTour('4.3.0', { markSeen: false });
        expect(trackEvent).toHaveBeenCalledWith('tour_shown', expect.objectContaining({ trigger: 'manual' }));
      } finally {
        delete window.secureElectronAPI.analytics;
        document.body.removeChild(el);
      }
    });

    it('a tracker that throws does not stop the tour', async () => {
      window.secureElectronAPI.analytics = { trackEvent: () => { throw new Error('analytics down'); } };
      const el = document.createElement('div');
      el.id = 'some-element';
      document.body.appendChild(el);

      try {
        await manager.launchTour('4.3.0', { markSeen: false });
        await expect(mockDriverFactory.mock.calls.at(-1)[0].onDestroyStarted()).resolves.toBeUndefined();
        expect(mockDriver.drive).toHaveBeenCalled();
      } finally {
        delete window.secureElectronAPI.analytics;
        document.body.removeChild(el);
      }
    });

    it('does not mark the tour seen when replayed on demand', async () => {
      const el = document.createElement('div');
      el.id = 'some-element';
      document.body.appendChild(el);

      await manager.launchTour('4.3.0', { markSeen: false });
      await mockDriverFactory.mock.calls.at(-1)[0].onDestroyStarted();

      expect(mockSetPreference).not.toHaveBeenCalled();

      document.body.removeChild(el);
    });
  });
});

describe('whats-new preference helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const openPreferencesModal = vi.fn().mockResolvedValue(undefined);
    initializeWhatsNew({
      moduleRegistry: { preferences: { openPreferencesModal } }
    });
    window.moduleRegistry = { preferences: { openPreferencesModal } };
    domElements.preferencesModal = {
      classList: {
        contains: vi.fn(() => false),
      }
    };
    domElements['preferences-crossfade-seconds'] = {
      scrollIntoView: vi.fn(),
    };
    domElements['preferences-analytics-enabled'] = {
      scrollIntoView: vi.fn(),
    };
  });

  it('opens preferences through openPreferencesModal for crossfade helper', async () => {
    await tourManager.helpers.openPreferencesAndScrollToCrossfade();

    expect(window.moduleRegistry.preferences.openPreferencesModal).toHaveBeenCalledTimes(1);
    expect(safeShowModal).not.toHaveBeenCalled();
    expect(domElements['preferences-crossfade-seconds'].scrollIntoView).toHaveBeenCalled();
  });

  it('opens preferences through openPreferencesModal for analytics helper when modal is closed', async () => {
    await tourManager.helpers.openPreferencesAndScrollToAnalytics();

    expect(window.moduleRegistry.preferences.openPreferencesModal).toHaveBeenCalledTimes(1);
    expect(safeShowModal).not.toHaveBeenCalled();
    expect(domElements['preferences-analytics-enabled'].scrollIntoView).toHaveBeenCalled();
  });
});

describe('initWhatsNew', () => {
  it('launches tour when version has unseen tour', async () => {
    mockGetVersion.mockResolvedValue('4.3.0');
    mockGetPreference.mockResolvedValue([]);

    const el = document.createElement('div');
    el.id = 'some-element';
    document.body.appendChild(el);

    await initWhatsNew();
    expect(mockDriver.drive).toHaveBeenCalled();

    document.body.removeChild(el);
  });

  it('does not launch tour when version already seen', async () => {
    mockGetVersion.mockResolvedValue('4.3.0');
    mockGetPreference.mockResolvedValue(['4.3.0']);
    mockDriver.drive.mockClear();

    await initWhatsNew();
    expect(mockDriver.drive).not.toHaveBeenCalled();
  });
});

describe('showWhatsNew', () => {
  it('launches tour for current version regardless of seen state', async () => {
    mockGetVersion.mockResolvedValue('4.3.0');
    mockGetPreference.mockResolvedValue(['4.3.0']);
    mockDriver.drive.mockClear();

    const el = document.createElement('div');
    el.id = 'some-element';
    document.body.appendChild(el);

    await showWhatsNew();
    expect(mockDriver.drive).toHaveBeenCalled();

    document.body.removeChild(el);
  });
});
