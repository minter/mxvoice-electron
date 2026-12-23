import { driver } from '../../../../node_modules/driver.js/dist/driver.js.mjs';

/**
 * Manages "What's New" guided tours using Driver.js.
 * Loads tour data, checks profile preferences, executes pre/post actions,
 * and drives the tour UI.
 */
/**
 * Unwrap IPC response objects that return { success, data/value }.
 */
function unwrap(result) {
  if (result && typeof result === 'object') {
    if ('data' in result) return result.data;
    if ('value' in result) return result.value;
  }
  return result;
}

function parseVersion(version) {
  const [major = 0, minor = 0, patch = 0] = String(version || '')
    .split('-')[0]
    .split('.')
    .map((part) => parseInt(part, 10) || 0);
  return { major, minor, patch };
}

export class TourManager {
  constructor(tourData) {
    this.tourData = tourData;
    this.helpers = {};
    this.activeDriver = null;
    this.currentSteps = null;
    // Re-entrancy guard: true while a step transition (async pre/post actions
    // + Driver.js move) is in flight. Prevents fast/double Next/Prev clicks
    // from running transitions concurrently and overshooting steps.
    this._transitioning = false;
  }

  /**
   * The key of the tour an app version shows, or null. A patch release without
   * a tour of its own shares its major.minor's, so the key can differ from the
   * version. `tours_seen` holds these keys: a shared tour is shown only once.
   */
  getTourKeyForVersion(version) {
    if (!version) return null;

    if (this.tourData.tours[version]) return version;

    const baseVersion = String(version).split('-')[0];
    if (baseVersion && baseVersion !== version) {
      return this.tourData.tours[baseVersion] ? baseVersion : null;
    }

    const requested = parseVersion(baseVersion);
    const compatibleTours = Object.entries(this.tourData.tours)
      .filter(([tourVersion]) => {
        const candidate = parseVersion(tourVersion);
        return candidate.major === requested.major && candidate.minor === requested.minor;
      })
      .sort((a, b) => parseVersion(b[0]).patch - parseVersion(a[0]).patch);

    if (compatibleTours.length > 0) {
      return compatibleTours[0][0];
    }

    return null;
  }

  getTourForVersion(version) {
    const key = this.getTourKeyForVersion(version);
    return key ? this.tourData.tours[key] : null;
  }

  async getAppVersion() {
    return unwrap(await window.secureElectronAPI.app.getVersion());
  }

  async shouldAutoTrigger() {
    // Suppress in E2E — the Driver.js overlay intercepts pointer events
    // and would block test interactions.
    if (window.electronTest?.isE2E) return false;

    const version = await this.getAppVersion();
    const tourKey = this.getTourKeyForVersion(version);
    if (!tourKey) return false;

    const toursSeen = unwrap(await window.secureElectronAPI.profile.getPreference('tours_seen'));
    const seen = Array.isArray(toursSeen) ? toursSeen : [];
    return !seen.includes(tourKey);
  }

  async markTourSeen(tourKey) {
    const toursSeen = unwrap(await window.secureElectronAPI.profile.getPreference('tours_seen'));
    const seen = Array.isArray(toursSeen) ? toursSeen : [];
    if (!seen.includes(tourKey)) {
      seen.push(tourKey);
    }
    await window.secureElectronAPI.profile.setPreference('tours_seen', seen);
  }

  buildDriverSteps(steps) {
    return steps.map((step) => {
      const driverStep = {
        popover: {
          title: step.title,
          description: step.description,
          side: step.side || 'bottom',
          align: step.align || 'center',
        },
      };
      if (step.element) {
        driverStep.element = step.element;
      }
      return driverStep;
    });
  }

  shouldSkipStep(step) {
    if (!step.element) return false;
    if (!step.skipIfMissing) return false;
    const el = document.querySelector(step.element);
    if (!el) return true;
    return el.offsetParent === null && getComputedStyle(el).position !== 'fixed';
  }

  registerHelper(name, fn) {
    this.helpers[name] = fn;
  }

  async executeAction(action) {
    if (!action) return;

    switch (action.type) {
      case 'openModal': {
        const { safeShowModal } = await import('../ui/bootstrap-helpers.js');
        await safeShowModal(action.target, { module: 'whats-new', function: 'executeAction' });
        break;
      }
      case 'closeModal': {
        const { safeHideModal } = await import('../ui/bootstrap-helpers.js');
        await safeHideModal(action.target, { module: 'whats-new', function: 'executeAction' });
        break;
      }
      case 'click': {
        const el = document.querySelector(action.target);
        if (el) el.click();
        break;
      }
      case 'function': {
        const fn = this.helpers[action.name];
        if (fn) {
          await fn();
        } else {
          window.debugLog?.warn(`Tour helper function "${action.name}" not registered`, {
            module: 'whats-new',
            function: 'executeAction',
          });
        }
        break;
      }
      case 'hide': {
        const el = document.querySelector(action.target);
        if (el) el.style.display = 'none';
        break;
      }
      default:
        window.debugLog?.warn(`Unknown tour action type: ${action.type}`, {
          module: 'whats-new',
          function: 'executeAction',
        });
    }
  }

  waitForDomSettle() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 300));
    });
  }

  async cleanupFromStep(steps, currentIndex) {
    const step = steps[currentIndex];
    if (step && step.postAction) {
      await this.executeAction(step.postAction);
    }
  }

  getThemeClass() {
    const html = document.documentElement;
    const theme = html.getAttribute('data-bs-theme');
    return theme === 'dark' ? 'driver-popover-dark' : 'driver-popover-light';
  }

  async launchTour(version, { markSeen = true } = {}) {
    // A tour that is still closing (waiting out a transition, running cleanup)
    // must finish first, or its late teardown would remove this new popover.
    if (this._closingPromise) await this._closingPromise.catch(() => {});
    if (this.activeDriver) {
      const previousDriver = this.activeDriver;
      previousDriver.destroy();
      // destroy() may start a close that waits on an in-flight transition;
      // let it finish so its late teardown cannot hit the new tour.
      if (this._closingPromise) await this._closingPromise.catch(() => {});
      await this.waitForDomSettle();
      if (this.activeDriver === previousDriver) {
        this.activeDriver = null;
        this.currentSteps = null;
      }
    }

    const tour = this.getTourForVersion(version);
    if (!tour) {
      window.debugLog?.info(`No tour found for version ${version}`, {
        module: 'whats-new',
        function: 'launchTour',
      });
      return;
    }

    // Only pre-filter steps that have NO preAction — steps with preActions
    // may create/show their target elements, so defer skip checks to runtime.
    const activeSteps = tour.steps.filter(
      (step) => step.preAction || !this.shouldSkipStep(step),
    );
    if (activeSteps.length === 0) {
      window.debugLog?.info('All tour steps skipped (elements missing)', {
        module: 'whats-new',
        function: 'launchTour',
      });
      if (markSeen) await this.markTourSeen(this.getTourKeyForVersion(version));
      return;
    }

    this.currentSteps = activeSteps;
    let currentStepIndex = 0;
    // The step whose preAction is in effect (a modal it opened, say), or
    // null once its postAction has run. It runs ahead of currentStepIndex
    // while a transition is in flight, so closing then cleans up the step
    // whose actions actually ran.
    let effectStepIndex = 0;

    const driverSteps = this.buildDriverSteps(activeSteps);
    const themeClass = this.getThemeClass();

    const onComplete = async () => {
      this.activeDriver = null;
      this.currentSteps = null;
    };

    // Analytics: how the tour was opened, and how far the user got when it closed
    const trigger = markSeen ? 'auto' : 'manual';
    const track = (name, properties) => {
      try {
        window.secureElectronAPI?.analytics?.trackEvent?.(name, properties);
      } catch (_error) {
        // analytics never affects the tour
      }
    };

    /**
     * Transition to a step: run postAction on current, preAction on target,
     * then move Driver.js. This ensures async actions complete before
     * Driver.js positions the popover.
     *
     * Optimization: if the current step's postAction closes a modal and the
     * target step's preAction reopens the same modal, skip both to avoid
     * a visible close/reopen flicker.
     */
    const performTransition = async (targetIndex) => {
      // The driver this transition belongs to. If the tour is closed (or
      // replaced) while an action is awaited, bail before touching Driver.js,
      // otherwise moveTo would draw a popover on a destroyed tour.
      const startDriver = this.activeDriver;
      const isStale = () => this._tourClosing || this.activeDriver !== startDriver;
      // Mark a transition as in flight. Nested recursive calls (the skip path
      // below) see wasTransitioning === true and must NOT clear the flag when
      // they finish — only the outermost call clears it.
      const wasTransitioning = this._transitioning;
      this._transitioning = true;
      try {
        const currentStep = activeSteps[currentStepIndex];
        const targetStep = activeSteps[targetIndex];

        // Check if post/pre actions cancel out (e.g., close then reopen same modal)
        const postAction = currentStep?.postAction;
        const preAction = targetStep?.preAction;
        const actionsRedundant = postAction && preAction
          && postAction.type === 'closeModal' && preAction.type === 'openModal'
          && postAction.target === preAction.target;
        // Also check function-based: same named helper on consecutive steps
        const sameFunctionHelper = postAction && preAction
          && preAction.type === 'function' && currentStep?.preAction?.type === 'function'
          && preAction.name === currentStep.preAction.name;
        const skipBoth = actionsRedundant || sameFunctionHelper;

        // PostAction for current step (unless redundant with next preAction)
        if (currentStep && postAction && !skipBoth) {
          await this.executeAction(postAction);
          effectStepIndex = null;
          await this.waitForDomSettle();
          if (isStale()) return;
        }

        // PreAction for target step (unless redundant with previous postAction)
        if (targetStep && preAction && !skipBoth) {
          await this.executeAction(preAction);
          effectStepIndex = targetIndex;
          await this.waitForDomSettle();
          if (isStale()) return;
        }

        // Runtime skip check after preAction
        if (targetStep && this.shouldSkipStep(targetStep)) {
          window.debugLog?.info(`Skipping tour step "${targetStep.title}" — element not found`, {
            module: 'whats-new',
            function: 'launchTour',
          });
          if (targetStep.postAction) {
            await this.executeAction(targetStep.postAction);
            effectStepIndex = null;
            await this.waitForDomSettle();
            if (isStale()) return;
          }
          // Skip forward or backward depending on direction. This recursive
          // call is intentionally not gated by the click guard — it continues
          // the same in-flight transition rather than starting a new one.
          const direction = targetIndex > currentStepIndex ? 1 : -1;
          const nextTarget = targetIndex + direction;
          if (nextTarget >= 0 && nextTarget < activeSteps.length) {
            await transitionTo(nextTarget);
          }
          return;
        }

        if (isStale()) return;
        currentStepIndex = targetIndex;
        effectStepIndex = targetIndex;
        startDriver.moveTo(targetIndex);
      } finally {
        if (!wasTransitioning) this._transitioning = false;
      }
    };

    // Tracks the outermost in-flight transition so closing the tour can wait
    // for it to finish or bail before cleaning up.
    let transitionInFlight = null;
    const transitionTo = (targetIndex) => {
      if (transitionInFlight) return performTransition(targetIndex);
      const run = performTransition(targetIndex).finally(() => {
        transitionInFlight = null;
      });
      transitionInFlight = run;
      return run;
    };

    this.activeDriver = driver({
      showProgress: true,
      steps: driverSteps,
      popoverClass: `whats-new-popover ${themeClass}`,
      nextBtnText: 'Next',
      prevBtnText: 'Previous',
      doneBtnText: 'Done',
      // Return takes the focused button, so focus Next (Done on the last
      // step), not Driver.js's default ×. Deferred: Driver.js focuses after render.
      onPopoverRender: (popover) => {
        requestAnimationFrame(() => popover?.nextButton?.focus?.());
      },
      // Intercept Next/Prev to run pre/post actions before Driver.js moves
      onNextClick: async () => {
        // Ignore clicks while a transition is mid-flight, otherwise a fast or
        // double click could overshoot steps or destroy the tour early.
        if (this._transitioning) return;
        const nextIndex = currentStepIndex + 1;
        if (nextIndex < activeSteps.length) {
          await transitionTo(nextIndex);
        } else {
          // Last step — trigger destroy; cleanup happens in onDestroyStarted.
          if (this.activeDriver) this.activeDriver.destroy();
        }
      },
      onPrevClick: async () => {
        if (this._transitioning) return;
        const prevIndex = currentStepIndex - 1;
        if (prevIndex >= 0) {
          await transitionTo(prevIndex);
        }
      },
      onDestroyStarted: async () => {
        // Driver.js calls this when destroy() begins (overlay click, Escape,
        // or our own programmatic destroy from the last step). The callback
        // prevents auto-teardown — we must call destroy() at the end to finalize
        // (remove overlay/popover). Re-entry is guarded so cleanup runs once.
        if (this._tourClosing) return;
        this._tourClosing = true;
        const driverRef = this.activeDriver;
        const closing = (async () => {
          try {
            // Let any in-flight step transition finish or bail first, so
            // cleanup runs for the step actually shown.
            if (transitionInFlight) {
              await transitionInFlight.catch(() => {});
            }
            if (effectStepIndex !== null) await this.cleanupFromStep(activeSteps, effectStepIndex);
            track('tour_closed', {
              tour_version: version,
              trigger,
              step_count: activeSteps.length,
              last_step: currentStepIndex + 1,
              reached_end: currentStepIndex >= activeSteps.length - 1,
            });
            await onComplete();
            if (driverRef) driverRef.destroy();
          } finally {
            this._tourClosing = false;
            this._closingPromise = null;
          }
        })();
        this._closingPromise = closing;
        await closing;
      },
    });

    // Run preAction for the first step BEFORE starting the tour. Guard it too
    // so any Next/Prev click that races first-step setup is ignored until the
    // step is displayed.
    const firstStep = activeSteps[0];
    if (firstStep && firstStep.preAction) {
      this._transitioning = true;
      try {
        await this.executeAction(firstStep.preAction);
        await this.waitForDomSettle();
      } finally {
        this._transitioning = false;
      }
    }

    this.activeDriver.drive();
    track('tour_shown', { tour_version: version, trigger, step_count: activeSteps.length });

    // Seen once shown, not once closed: a profile switch or quit mid-tour
    // reloads the page without closing it, and the tour would show again
    if (markSeen) await this.markTourSeen(this.getTourKeyForVersion(version));
  }
}
