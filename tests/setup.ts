// Vitest global setup: jest-dom matchers for renderer component tests.
import '@testing-library/jest-dom';
import { vi } from 'vitest';

// Importing the real package can start concurrent downloads in clean test workers.
// Suites that use Electron APIs supply their own mocks. E2E runs the real app.
vi.mock('electron', () => ({}));
