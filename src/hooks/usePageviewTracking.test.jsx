// @vitest-environment jsdom
import '../test/renderTestSetup.js';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { isAnalyticsEnabled, trackEvent } from '../lib/analytics';
import { usePageviewTracking } from './usePageviewTracking';

vi.mock('../lib/analytics', () => ({
  isAnalyticsEnabled: vi.fn(),
  pauseReplayOnPrivateRoute: vi.fn(),
  trackEvent: vi.fn(),
  trackPageview: vi.fn(),
}));

function TestForm() {
  usePageviewTracking();
  return (
    <form data-analytics-form="quote">
      <label>Имя <input name="name" /></label>
      <label>Телефон <input type="tel" name="phone" /></label>
      <label>Способ связи <select name="preferredChannel" defaultValue="phone">
        <option value="phone">Телефон</option>
        <option value="email">Почта</option>
        <option value="buyer@example.com">Неподдерживаемое значение</option>
      </select></label>
      <div aria-hidden="true"><input data-testid="honeypot" /></div>
    </form>
  );
}

it('учитывает первое заполнение формы с согласием, без содержимого полей', () => {
  isAnalyticsEnabled.mockReturnValue(false);
  render(<MemoryRouter><TestForm /></MemoryRouter>);
  fireEvent.input(screen.getByLabelText('Имя'), { target: { value: 'Иван' } });
  isAnalyticsEnabled.mockReturnValue(true);
  fireEvent.input(screen.getByTestId('honeypot'), { target: { value: 'bot' } });
  expect(trackEvent).not.toHaveBeenCalled();

  fireEvent.input(screen.getByLabelText('Телефон'), { target: { value: '+79001234567' } });
  fireEvent.input(screen.getByLabelText('Имя'), { target: { value: 'Пётр' } });
  fireEvent.input(screen.getByLabelText('Имя'), { target: { value: 'Иван' } });
  fireEvent.input(screen.getByLabelText('Способ связи'), { target: { value: 'email' } });
  fireEvent.input(screen.getByLabelText('Способ связи'), { target: { value: 'buyer@example.com' } });
  expect(trackEvent.mock.calls).toEqual([
    ['form-start', { operation: 'quote' }],
    ['form-field', { operation: 'quote', field: 'phone', choice: undefined }],
    ['form-field', { operation: 'quote', field: 'name', choice: undefined }],
    ['form-field', { operation: 'quote', field: 'contact-method', choice: 'email' }],
    ['form-field', { operation: 'quote', field: 'contact-method', choice: undefined }],
  ]);
});
