import { describe, expect, it, vi } from 'vitest';
globalThis.window={debugLog:{info:vi.fn(),error:vi.fn()}};
const {KeyboardManager}=await import('../../../src/renderer/modules/keyboard-manager/index.js');
describe('keyboard manager orchestration',()=>{
it('initializes components in order and records default shortcuts',async()=>{const manager=new KeyboardManager({debugLog:window.debugLog});manager.shortcutRegistry.initialize=vi.fn(()=>true);manager.hotkeyBindings.initialize=vi.fn(()=>true);manager.navigationShortcuts.initialize=vi.fn(()=>true);manager.registerDefaultShortcuts=vi.fn(async()=>{});await expect(manager.init({})).resolves.toBe(true);expect(manager.shortcutRegistry.initialize).toHaveBeenCalledBefore(manager.hotkeyBindings.initialize);expect(manager.hotkeyBindings.initialize).toHaveBeenCalledBefore(manager.navigationShortcuts.initialize);expect(manager.registerDefaultShortcuts).toHaveBeenCalled();});
it('stops initialization when a component fails',async()=>{const manager=new KeyboardManager({debugLog:window.debugLog});manager.shortcutRegistry.initialize=vi.fn(()=>true);manager.hotkeyBindings.initialize=vi.fn(()=>false);manager.navigationShortcuts.initialize=vi.fn();await expect(manager.init({})).resolves.toBe(false);expect(manager.navigationShortcuts.initialize).not.toHaveBeenCalled();});});

describe('native keyboard events', () => {
  async function setup() {
    const playSongFromHotkey = vi.fn();
    const switchToHotkeyTab = vi.fn();
    const moduleRegistry = { hotkeys: { playSongFromHotkey, switchToHotkeyTab } };
    const manager = new KeyboardManager({ debugLog: window.debugLog, moduleRegistry });
    const doc = Object.assign(new EventTarget(), {
      querySelector: () => null,
      getElementById: id => id === 'omni_search' ? doc : null
    });
    globalThis.document = doc;
    const press = (key, options = {}) => {
      const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...options });
      doc.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(await manager.init()).toBe(true);
    return { manager, doc, press, playSongFromHotkey, switchToHotkeyTab };
  }

  it('plays F1 exactly once in search across cleanup and repeated initialization', async () => {
    const { manager, doc, press, playSongFromHotkey } = await setup();
    Object.assign(doc, { tagName: 'INPUT', id: 'omni_search' });
    expect(press('F1')).toBe(true);
    expect(playSongFromHotkey).toHaveBeenCalledExactlyOnceWith('f1');
    manager.cleanup();
    expect(press('F1')).toBe(false);
    expect(playSongFromHotkey).toHaveBeenCalledTimes(1);
    await manager.init();
    await manager.init();
    press('F1');
    expect(playSongFromHotkey).toHaveBeenCalledTimes(2);
  });

  it('routes exact modifiers and respects input, composition and overlay guards', async () => {
    const { doc, press, switchToHotkeyTab, playSongFromHotkey } = await setup();
    press('2', { metaKey: true });
    press('2', { metaKey: true, shiftKey: true });
    press('2', { metaKey: true, isComposing: true });
    doc.tagName = 'INPUT';
    press('F2');
    doc.tagName = 'BUTTON';
    doc.querySelector = () => ({});
    press('2', { metaKey: true });
    press('F2');
    expect(switchToHotkeyTab).toHaveBeenCalledExactlyOnceWith(2);
    expect(playSongFromHotkey).toHaveBeenCalledExactlyOnceWith('f2');
  });
});
