// @vitest-environment jsdom
import '../../test/renderTestSetup.js';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import HomeHeroCarousel from './HomeHeroCarousel';

function setup() {
  return render(
    <MemoryRouter>
      <HomeHeroCarousel />
    </MemoryRouter>
  );
}

describe('HomeHeroCarousel', () => {
  it('автоматически переключается через шесть секунд даже при наведении', () => {
    vi.useFakeTimers();
    const view = setup();
    try {
      const hero = document.querySelector('.home-concept__hero');
      const counter = () =>
        document.querySelector('.home-concept__hero-counter').textContent;
      act(() => vi.advanceTimersByTime(5999));
      expect(counter()).toContain('01 / 04');
      act(() => vi.advanceTimersByTime(1));
      expect(counter()).toContain('02 / 04');
      fireEvent.mouseEnter(hero);
      act(() => vi.advanceTimersByTime(6000));
      expect(counter()).toContain('03 / 04');
      act(() => vi.advanceTimersByTime(6000));
      expect(counter()).toContain('04 / 04');
      act(() => vi.advanceTimersByTime(6000));
      expect(counter()).toContain('01 / 04');
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it('не переключает слайды автоматически при уменьшенном движении', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
    const view = setup();
    try {
      act(() => vi.advanceTimersByTime(18000));
      expect(document.querySelector('.home-concept__hero-counter')).toHaveTextContent('01 / 04');
    } finally {
      view.unmount();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('начинает с основного предложения и циклически листает стрелками', () => {
    setup();
    expect(screen.getByRole('heading', { level: 1 })).toHaveAttribute(
      'id',
      'home-hero-title'
    );
    expect(
      screen.getByRole('button', { name: /Отправить заявку/ })
    ).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Получение заказа',
      })
    );
    expect(
      screen.getByRole('link', { name: /Получение заказа/ })
    ).toHaveAttribute('href', '/delivery/');
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Кабель и провод',
      })
    );
    expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
  });
  it('переключается по индикатору и оставляет только текущий слайд доступным', () => {
    setup();
    fireEvent.click(
      screen.getByRole('button', { name: 'Подбор под задачу' })
    );
    expect(
      screen.getByRole('link', { name: /Подобрать кабель/ })
    ).toHaveAttribute('href', '/services/application/');
    expect(
      screen.getByRole('link', { name: 'Рассчитать сечение' })
    ).toHaveAttribute('href', '/calculator/section/');
    expect(
      screen.queryByRole('button', { name: /Отправить заявку/ })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Подбор под задачу' })
    ).toHaveAttribute('aria-current', 'true');
    expect(
      document.querySelectorAll('.home-concept__hero-slide[inert]')
    ).toHaveLength(3);
  });
  it('поддерживает клавиатуру без перехвата сочетаний с модификаторами', () => {
    setup();
    const next = screen.getByRole('button', {
      name: 'Кабель и провод',
    });
    fireEvent.keyDown(next, { key: 'ArrowRight', ctrlKey: true });
    expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
    fireEvent.keyDown(next, { key: 'ArrowRight' });
    expect(
      screen.getByRole('link', { name: 'Рассчитать сечение' })
    ).toBeVisible();
    fireEvent.keyDown(next, { key: 'ArrowLeft' });
    expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
