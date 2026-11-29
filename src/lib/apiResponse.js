import { captureException } from './errorTracking.js';
// Файл нормализует клиентскую обработку API-ответов и ошибок fetch-запросов.

const DEFAULT_API_ERROR_MESSAGE = 'Сервис временно недоступен';

function createApiError(response, result, fallbackMessage) {
  const error = new Error(result.message || fallbackMessage);
  error.status = Number(response?.status) || 0;
  error.isNotFound = error.status === 404;
  return error;
}

export async function readApiJson(response, fallbackMessage) {
  const message = fallbackMessage || DEFAULT_API_ERROR_MESSAGE;

  if (typeof response.text !== 'function') {
    try {
      const parsed = await response.json();
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      throw new Error(message);
    }
  }

  let text = '';

  try {
    text = await response.text();
  } catch {
    throw new Error(message);
  }

  if (!text) return {};

  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw new Error(message);
  }
}

export async function expectOkApiJson(response, fallbackMessage) {
  const message = fallbackMessage || DEFAULT_API_ERROR_MESSAGE;
  let result;
  let error;
  try {
    result = await readApiJson(response, message);
    if (!response.ok || !result.ok) error = createApiError(response, result, message);
  } catch (parseError) {
    error = parseError;
    error.status = response.status;
  }
  if (error) {
    if (response.status >= 500) {
      const requestId = response.headers?.get('X-Request-Id');
      const endpoint = String(response.url || '').split(/[?#]/, 1)[0];
      const operation = endpoint.match(/\/api\/([a-z-]+)/)?.[1] || 'api';
      const technicalError = new Error(`API ${operation} returned ${response.status}`);
      captureException(technicalError, {
        operation,
        status: response.status,
        request_id: requestId,
      });
      error.status = response.status;
      error.reportedByApi = true;
    }
    throw error;
  }

  return result;
}
