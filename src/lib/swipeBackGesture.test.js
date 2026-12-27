import { describe, expect, it } from 'vitest';
import {
  canAncestorScrollBack, canNavigateBack, createSwipeBackTracker, isHorizontalSwipeEvent,
  isIgnoredSwipeTarget, SWIPE_BACK_DISTANCE,
} from './swipeBackGesture';

const wheel = (deltaX, deltaY = 0, extra = {}) => ({ deltaX, deltaY, deltaMode: 0, ...extra });

describe('gesto de voltar pelo touchpad', () => {
  it('reconhece somente deslocamentos horizontais em pixels e sem teclas modificadoras', () => {
    expect(isHorizontalSwipeEvent(wheel(-30, 4))).toBe(true);
    expect(isHorizontalSwipeEvent(wheel(-30, 25))).toBe(false);
    expect(isHorizontalSwipeEvent(wheel(0, 40))).toBe(false);
    expect(isHorizontalSwipeEvent(wheel(-30, 0, { deltaMode: 1 }))).toBe(false);
    for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) expect(isHorizontalSwipeEvent(wheel(-30, 0, { [key]: true }))).toBe(false);
    expect(isHorizontalSwipeEvent(null)).toBe(false);
  });

  it('volta uma única vez ao atingir a distância, mesmo com a inércia do touchpad', () => {
    const tracker = createSwipeBackTracker();
    const steps = Array.from({ length: 30 }, () => tracker.push(-30));
    expect(steps.filter(step => step.triggered)).toHaveLength(1);
    expect(steps.findIndex(step => step.triggered)).toBe(Math.ceil(SWIPE_BACK_DISTANCE / 30) - 1);
    expect(tracker.locked).toBe(true);
    tracker.reset();
    expect(tracker.active).toBe(false);
    expect(tracker.push(-30)).toEqual({ progress: 30 / SWIPE_BACK_DISTANCE, triggered: false });
  });

  it('deslizar no sentido contrário reduz o progresso sem voltar de página', () => {
    const tracker = createSwipeBackTracker({ distance: 100 });
    tracker.push(-60);
    expect(tracker.push(40)).toEqual({ progress: 0.2, triggered: false });
    expect(tracker.push(80)).toEqual({ progress: 0, triggered: false });
    expect(tracker.active).toBe(false);
  });

  it('preserva a rolagem horizontal de tabelas e quadros que ainda podem andar para a esquerda', () => {
    const root = { nodeType: 1, scrollWidth: 100, clientWidth: 100, scrollLeft: 0, parentElement: null };
    const table = { nodeType: 1, scrollWidth: 900, clientWidth: 300, scrollLeft: 120, parentElement: root };
    const cell = { nodeType: 1, scrollWidth: 10, clientWidth: 10, scrollLeft: 0, parentElement: table };
    const style = node => ({ overflowX: node === table ? 'auto' : 'visible' });
    expect(canAncestorScrollBack(cell, root, style)).toBe(true);
    table.scrollLeft = 0;
    expect(canAncestorScrollBack(cell, root, style)).toBe(false);
    table.scrollLeft = 120;
    expect(canAncestorScrollBack(cell, root, () => ({ overflowX: 'hidden' }))).toBe(false);
  });

  it('não interfere em campos de texto nem em áreas que desligam o gesto', () => {
    document.body.innerHTML = '<div data-swipe-back="off"><span id="a"></span></div><input id="b"><p id="c"></p>';
    expect(isIgnoredSwipeTarget(document.getElementById('a'))).toBe(true);
    expect(isIgnoredSwipeTarget(document.getElementById('b'))).toBe(true);
    expect(isIgnoredSwipeTarget(document.getElementById('c'))).toBe(false);
  });

  it('só volta quando existe uma página anterior dentro do sistema', () => {
    expect(canNavigateBack({ idx: 2 })).toBe(true);
    expect(canNavigateBack({ idx: 0 })).toBe(false);
    expect(canNavigateBack(null)).toBe(false);
  });
});
