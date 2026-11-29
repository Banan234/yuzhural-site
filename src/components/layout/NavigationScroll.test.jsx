// @vitest-environment jsdom
import '../../test/renderTestSetup.js';
import { render, fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, Link } from 'react-router-dom';
import { it, expect, vi } from 'vitest';
import NavigationScroll from './NavigationScroll';

it('opens each homepage category at the top', () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const paths = ['silovoy-kabel', 'kontrolnyy-kabel', 'montazhnyy-kabel', 'provoda', 'kabeli-peredachi-dannykh', 'importnye-kabeli'];
  render(<MemoryRouter><NavigationScroll /><Link to="/">Главная</Link>{paths.map(path => <Link key={path} to={`/catalog/${path}`}>{path}</Link>)}</MemoryRouter>);
  expect(scroll).not.toHaveBeenCalled();
  for (const path of paths) {
    fireEvent.click(screen.getByRole('link', { name: path }));
    expect(scroll).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: 'instant' });
    fireEvent.click(screen.getByRole('link', { name: 'Главная' }));
  }
  expect(scroll).toHaveBeenCalledTimes(12);
  scroll.mockRestore();
});

it('scrolls to the top between general pages and preserves same-page navigation', () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  try {
    render(
      <MemoryRouter initialEntries={['/contacts/']}>
        <NavigationScroll />
        <Link to="/delivery/">Доставка</Link>
        <Link to="/delivery/?source=menu">Параметры</Link>
        <Link to="/about/#documents">Документы</Link>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('link', { name: 'Доставка' }));
    expect(scroll).toHaveBeenCalledExactlyOnceWith({
      top: 0,
      left: 0,
      behavior: 'instant',
    });

    fireEvent.click(screen.getByRole('link', { name: 'Параметры' }));
    fireEvent.click(screen.getByRole('link', { name: 'Документы' }));
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    scroll.mockRestore();
  }
});
